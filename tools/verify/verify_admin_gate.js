// B2 上架前加固回归：管理操作（整体性/破坏性）只限管理员。
//
// 覆盖范围：
//   · middleware/auth.js 的 requireAdmin 是否被路由真正挂上（源码 + 运行期双重断言）
//   · 三类路由在「网关普通用户 / 网关管理员 / dev 模式」三种身份下的真实响应
//       - 管理员专属（GET/DELETE /logs、改推送配置）→ 普通用户必须 403，管理员/dev 不能 403
//       - 日常操作（备份、单份 csv/日记pdf/相册pdf 导出、目录浏览、推送查询/测试）→ 普通用户也不能 403
//       - 🔴 会覆盖数据的恢复类 5 条 → **不再看身份**，改看恢复码（详细用例在
//         `verify_restore_code.js`；本套件只断言「它们已经不吃管理员闸门」，
//         否则「家人恢复不了自己的数据」这个老问题会悄悄回来）
//
// ⚠️ 反例自检（iron rule #11）：本套件**同时**断言「普通用户 403」与「管理员不 403」落在同一组路由上。
//    若 requireAdmin 没真正挂上（普通用户也会放行）→ 普通用户那条直接红；若 requireAdmin 写成恒 403
//    （管理员也被拦）→ 管理员那条红。两条必须同时绿，门禁才可信，杜绝「假绿」。
const path = require('path');
const http = require('http');
const fs = require('fs');

const SERVER_DIR = require('./_env').SERVER_DIR;
const TMP = path.join(require('./_env').TMP, 'tmp_admin');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');

const express = require('./_env').serverRequire('express');
const config = require(path.join(SERVER_DIR, 'config.js'));
const auth = require(path.join(SERVER_DIR, 'middleware', 'auth.js'));
const logsRouter = require(path.join(SERVER_DIR, 'routes', 'logs.js'));
const exportRouter = require(path.join(SERVER_DIR, 'routes', 'export.js'));
const db = require(path.join(SERVER_DIR, 'db.js'));
const { createChannelRouter } = require(path.join(SERVER_DIR, 'routes', 'push-channel-router.js'));

let PASS = 0, FAIL = 0;
function ok(cond, label, extra) {
  if (cond) { PASS++; console.log('  ✅ ' + label); }
  else { FAIL++; console.log('  🔴 ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}
function stripComments(src) { return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'); }

function call(port, method, p, headers = {}, body) {
  return new Promise((resolve) => {
    const h = { ...headers };
    if (body !== undefined) h['content-length'] = Buffer.byteLength(body);
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: h }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) {} resolve({ status: res.statusCode, raw: d, json: j }); });
    });
    r.on('error', e => resolve({ status: 0, raw: 'ERR ' + e.message, json: null }));
    r.end(body);
  });
}

// 伪造「网关来源」身份（模拟请求经 fnOS 统一网关进来，无真实 IP）
function fakeGateway(identity, ip) {
  return (req, res, next) => {
    Object.defineProperty(req, 'ip', { value: ip !== undefined ? ip : undefined, configurable: true });
    if (identity) {
      req.state = {
        user_id: identity.uid || '',
        username: identity.uid ? 'u' + identity.uid : '',
        is_admin: identity.isAdmin ? 'true' : 'false',
        auth_source: identity.uid ? 'gateway' : 'none',
      };
    }
    next();
  };
}

// 把全部被测路由挂到同一个 app（每个身份各建一个独立 app，避免 config.APP_MODE 互相污染）
function mountAll(app) {
  app.use(express.json());
  app.use('/api/v1', logsRouter);
  app.use('/api/v1', exportRouter);
  for (const k of ['wecom', 'feishu', 'dingtalk', 'bark']) app.use('/api/v1', createChannelRouter(k));
}
async function mkApp(mw) {
  const a = express();
  a.use(mw);
  mountAll(a);
  const s = a.listen(0, '127.0.0.1');
  await new Promise(r => s.once('listening', r));
  return { s, p: s.address().port };
}

// 管理员专属（普通用户必须 403）
// 🔴 口径（2026-12-07 定稿）：身份闸门只管「看日志 / 改推送密钥」这类系统级动作。
//    恢复、整库导入会覆盖记录，但它们改由**恢复码**把关（见 verify_restore_code.js）——
//    「谁都能恢复自己的家，但得先把码敲对」，比「只有管理员能恢复」更贴合实际。
const DESTRUCTIVE = [
  ['GET', '/api/v1/logs?lines=10'],
  ['DELETE', '/api/v1/logs'],
  ['GET', '/api/v1/logs/stats'],
  ['POST', '/api/v1/wecom/config'],
  ['POST', '/api/v1/feishu/config'],
  ['POST', '/api/v1/dingtalk/config'],
  ['POST', '/api/v1/bark/config'],
];
// 会覆盖数据的 5 条：不受管理员限制（恢复码在 verify_restore_code.js 里验）
const RESTORE_ROUTES = [
  ['POST', '/api/v1/export/import-json'],
  ['POST', '/api/v1/export/import-dir'],
  ['POST', '/api/v1/export/restore-db'],
  ['POST', '/api/v1/restore'],
  ['POST', '/api/v1/restore-latest'],
];
// 日常操作（任何已登录用户都不该被 403）：备份、导出、目录浏览都在这一类
const DAILY = [
  ['POST', '/api/v1/backup'],
  ['GET', '/api/v1/export/backups'],
  ['POST', '/api/v1/export/backup-db'],
  ['GET', '/api/v1/export/download-dir?sub=app'],
  ['GET', '/api/v1/export/csv?pregnancy_id=x'],
  ['GET', '/api/v1/export/diary-pdf?pregnancy_id=x'],
  ['GET', '/api/v1/export/album-pdf?pregnancy_id=x'],
  ['GET', '/api/v1/export/album-weekly-zip?pregnancy_id=x&check=1'],
  ['GET', '/api/v1/export/checkup-weekly-zip?check=1'],
  ['GET', '/api/v1/browse-dir?root=app'],
  ['POST', '/api/v1/trust-dir'],
  ['GET', '/api/v1/wecom/status'],
  ['GET', '/api/v1/wecom/config'],
  ['POST', '/api/v1/wecom/send-test'],
  ['GET', '/api/v1/feishu/status'],
  ['GET', '/api/v1/bark/config'],
];

(async () => {
  // ---------- 静态断言：requireAdmin 真被挂上 ----------
  console.log('=== S1：middleware/auth.js 导出 requireAdmin / isDirectLocal ===');
  ok(typeof auth.requireAdmin === 'function', 'auth.js 具名导出 requireAdmin');
  ok(typeof auth.isDirectLocal === 'function', 'auth.js 具名导出 isDirectLocal');

  console.log('=== S1b：auth.js 的闸门注释必须指向分档真源，且不得回写 2026-09-30 旧口径 ===');
  // 为什么单查注释：这一档的真源是 export.js 文件头 + 本套件 S3；注释若还写着
  // 「备份/整份导出也锁管理员」，下一个改闸门的人就会照注释把家人挡出去
  // —— 那版真的上线过，当天回滚（export.js 文件头「早先两版收口都试过」）。
  const authRaw = fs.readFileSync(path.join(SERVER_DIR, 'middleware', 'auth.js'), 'utf-8');
  const docBlockOf = src => (/\/\*\*[\s\S]*?function requireAdmin/.exec(src) || [''])[0];
  function auditPolicyDoc(src) {
    const blk = docBlockOf(src);
    return {
      size: blk.length,
      pointsToGuard: blk.includes('tools/verify/verify_admin_gate.js'),
      saysRestoreCode: blk.includes('恢复码'),
      threeMounts: blk.includes('只有 3 处'),
      staleClaim: /备份\/恢复\/导入\/整库覆盖、整份数据导出/.test(blk),
    };
  }
  const docA = auditPolicyDoc(authRaw);
  ok(docA.size > 0, 'auth.js 能找到 requireAdmin 的文档块', docA.size);
  ok(docA.pointsToGuard, '注释指名 tools/verify/verify_admin_gate.js（改档前必读的真源）');
  ok(docA.saysRestoreCode, '注释写明「会覆盖数据的接口走恢复码」而不是管理员闸门');
  ok(docA.threeMounts, '注释写明现役挂载点只有 3 处（logs★3 / push config / restore-code reset）');
  ok(!docA.staleClaim, '注释不再出现 2026-09-30 的旧口径（备份/整份导出也锁管理员）');
  // 反例：把旧口径原句塞回文档块，audit 必须变红 —— 证明上面那条不是"永远为真"
  const docMutated = authRaw.replace(
    ' * 【其余全归各自的口子】',
    ' *   备份/恢复/导入/整库覆盖、整份数据导出、目录浏览与下载。\n * 【其余全归各自的口子】');
  ok(auditPolicyDoc(docMutated).staleClaim, '反例：旧口径原句一旦回到注释，auditPolicyDoc 立刻判红');

  console.log('=== S2：logs.js 已抽离本地判定、三路由全挂 requireAdmin ===');
  const lgSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'logs.js'), 'utf-8'));
  ok(!/if \(!req\.ip \|\| req\.ip === 'unknown'\) return true;/.test(lgSrc), '删除了 `!req.ip` 旁路（线上恒真形同虚设）');
  ok(!/function checkAdmin/.test(lgSrc), 'logs.js 不再自写 checkAdmin（统一走 middleware）');
  ok(!/_isDirectLocal/.test(lgSrc), 'logs.js 不再自写 _isDirectLocal（唯一出处在 middleware）');
  ok(/const \{ requireAdmin \} = require\('\.\.\/middleware\/auth'\)/.test(lgSrc), 'logs.js 从 middleware 引入 requireAdmin');
  ok((lgSrc.match(/requireAdmin,/g) || []).length === 3, 'logs.js 三条路由（GET/DELETE /logs、/logs/stats）均挂 requireAdmin', (lgSrc.match(/requireAdmin,/g) || []).length);

  console.log('=== S3：export.js 只留一处管理员闸门（忘记恢复码的清空出口）；备份/导出/恢复各走各自的口子 ===');
  const exSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'export.js'), 'utf-8'));
  ok((exSrc.match(/requireAdmin/g) || []).length === 2,
    'export.js 里 requireAdmin 只出现 2 次 = 具名引入 1 次 + 重置恢复码 1 次（多一处=又回到身份闸门，少一处=忘了码就永远锁死）',
    (exSrc.match(/requireAdmin/g) || []).length);
  ok(/const \{ requireAdmin(, requireBrowserUser)? \} = require\('\.\.\/middleware\/auth'\)/.test(exSrc), 'export.js 以具名方式引入 requireAdmin');
  ok(/requireBrowserUser/.test(exSrc), 'export.js 引入 requireBrowserUser（恢复码面只接受网页网关身份）');
  ok(/router\.get\('\/restore-code\/status', requireBrowserUser/.test(exSrc), 'GET /restore-code/status 挂 requireBrowserUser（设备令牌不得探是否设过码）');
  ok(/router\.post\('\/restore-code', requireBrowserUser/.test(exSrc), 'POST /restore-code 挂 requireBrowserUser（设备令牌不能设/改恢复码）');
  ok(/router\.post\('\/restore-code\/reset', requireAdmin/.test(exSrc), 'POST /restore-code/reset 挂 requireAdmin（忘记码的唯一出路，仅管理员）');
  ok(/restoreCode\.clearCode\(/.test(exSrc), '重置写的是 clearCode（只清空，不写入任何码）');
  ok(/restoreCode\.checkOrMessage/.test(exSrc), 'export.js 引入并调用 restoreCode.checkOrMessage');
  ok((exSrc.match(/restoreCode\.checkOrMessage\(/g) || []).length === 6, '6 处调用恢复码校验 = 5 条恢复 + 1 条改码时验旧码（多一处=误挡只读接口，少一处=能裸恢复）', (exSrc.match(/restoreCode\.checkOrMessage\(/g) || []).length);
  for (const [m, r] of RESTORE_ROUTES) {
    const bare = r.replace('/api/v1', '');
    ok(new RegExp("router\\.(get|post)\\('" + bare.replace(/\//g, '\\/') + "', (verifyAuth|async)").test(exSrc), `${bare} 不再挂 requireAdmin`, bare);
  }
  // 备份 / 导出 / 目录浏览不动现有数据 ⇒ 任何登录用户可用
  // 🔴 2026-12-09 用户拍板「不要改成 403」：家人自己备份自己的家是日常功能，
  //    403 会让「想让老婆先存一份」这种最正常的动作变成求管理员。这三条钉住它。
  ok(DAILY.some(([, p]) => p === '/api/v1/backup'), 'POST /backup 留在 DAILY（非管理员不 403，用户拍板）');
  ok(!DESTRUCTIVE.some(([, p]) => p === '/api/v1/backup'), '/backup 不在管理员专属名单里（移进去等于翻掉拍板）');
  // 反例：把 backup 从 DAILY 挪进 DESTRUCTIVE 的副本里，上面两条谓词必须各自翻转
  {
    const moved = DAILY.filter(([, p]) => p !== '/api/v1/backup');
    const shifted = [...DESTRUCTIVE, ['POST', '/api/v1/backup']];
    ok(!moved.some(([, p]) => p === '/api/v1/backup') && shifted.some(([, p]) => p === '/api/v1/backup'),
      '反例：把 backup 挪进管理员名单，两个判据同时变红');
  }
  for (const r of ['/export/full', '/export/with-photos', '/export/download-dir', '/export/category',
    '/export/backup-db', '/export/backups', '/backup', '/trust-dir', '/browse-dir',
    '/export/csv', '/export/diary-pdf', '/export/album-pdf', '/export/album-weekly-zip',
    '/export/checkup-reports-pdf', '/export/checkup-weekly-zip', '/export/checkup-keepsake-pdf', '/export/checkup-reports-zip',
    '/storage-info', '/permission-status']) {
    ok(new RegExp("router\\.(get|post)\\('" + r.replace(/\//g, '\\/') + "', verifyAuth").test(exSrc), `${r} 走 verifyAuth（备份/导出/只读探测不锁）`);
  }

  console.log('=== S4：push-channel-router.js 只锁 POST /config 写入，读/测试不锁 ===');
  const pcSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'push-channel-router.js'), 'utf-8'));
  ok(/router\.post\(\`\$\{base\}\/config\`, requireAdmin/.test(pcSrc), 'POST ${base}/config 挂 requireAdmin（写共用密钥）');
  ok(!/router\.get\(\`\$\{base\}\/config\`, requireAdmin/.test(pcSrc), 'GET ${base}/config（只读脱敏）不锁');
  ok(!/router\.get\(\`\$\{base\}\/status\`, requireAdmin/.test(pcSrc), 'GET ${base}/status 不锁');
  ok(!/router\.post\(\`\$\{base\}\/send-test\`, requireAdmin/.test(pcSrc), 'POST ${base}/send-test 不锁');

  // ---------- 直接单元测试 requireAdmin（两端分支都逼出来）----------
  console.log('=== U1：requireAdmin 行为——dev 放行 / 网关管理员放行 / 网关普通 403 / 直连本机放行 / 其余 403 ===');
  function fakeRR(identity, ip) {
    const req = { headers: {} };
    if (identity) {
      req.state = { user_id: identity.uid || '', is_admin: identity.isAdmin ? 'true' : 'false', username: '', auth_source: identity.uid ? 'gateway' : 'none' };
    } else {
      req.state = { auth_source: 'none', user_id: '', is_admin: 'false', username: '' };
    }
    if (ip !== undefined) Object.defineProperty(req, 'ip', { value: ip, configurable: true });
    let statusCode = null, nextCalled = false;
    const res = { status(c) { statusCode = c; return this; }, json() { return this; } };
    return { req, res, next: () => { nextCalled = true; }, get: () => ({ statusCode, nextCalled }) };
  }
  // dev 模式：一律放行
  config.APP_MODE = 'dev';
  {
    const t = fakeRR({ uid: '9', isAdmin: false });
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(r.nextCalled && r.statusCode === null, 'dev 模式：普通用户也放行（next 调用、不置状态码）', r);
  }
  // fnos + 管理员
  config.APP_MODE = 'fnos';
  {
    const t = fakeRR({ uid: '1', isAdmin: true });
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(r.nextCalled && r.statusCode === null, '网关管理员：放行', r);
  }
  // fnos + 普通用户
  {
    const t = fakeRR({ uid: '1000', isAdmin: false });
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(!r.nextCalled && r.statusCode === 403, '网关普通用户：403 且不调用 next', r);
  }
  // fnos + 内网 IP 但**没有网关身份** ⇒ 必须 403。
  // 2026-12-06 起删除了「isDirectLocal 兜底放行」：那条路径在真实部署里不可达
  //（dev 在 requireAdmin 第一行就 return；fnos 无 Header 在 authMiddleware 已 401），
  // 而它等于「拿 IP 当管理员凭据」——一旦有人开 trust proxy 或前面加反代，
  // 伪造 X-Forwarded-For: 192.168.x 就是提权。管理员身份只认网关注入的 X-Trim-Isadmin。
  {
    const t = fakeRR(null, '192.168.1.20');
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(!r.nextCalled && r.statusCode === 403, '🔴 内网 IP 不再授予管理员权限（防伪造 IP 提权）', r);
  }
  // 连本机回环也一样：IP 不再是凭据
  {
    const t = fakeRR(null, '127.0.0.1');
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(!r.nextCalled && r.statusCode === 403, '🔴 127.0.0.1 也不再授管理员（同上）', r);
  }
  // fnos + 既非管理员又非直连（外部非网关来源）→ 403
  {
    const t = fakeRR(null, '203.0.113.5');
    auth.requireAdmin(t.req, t.res, t.next);
    const r = t.get();
    ok(!r.nextCalled && r.statusCode === 403, '外部非可信来源：403', r);
  }

  // ---------- 运行期功能验证 ----------
  config.APP_MODE = 'fnos';

  console.log('=== F1：网关普通用户 —— 整体性/破坏性操作一律 403 ===');
  {
    const { s, p } = await mkApp(fakeGateway({ uid: '1000', isAdmin: false }, undefined));
    for (const [m, u] of DESTRUCTIVE) {
      const r = await call(p, m, u);
      ok(r.status === 403, `普通用户 ${m} ${u} → 403`, r.status + ' ' + String(r.raw).slice(0, 60));
    }
    s.close();
  }

  console.log('=== F2：网关管理员 —— 同组操作不被 403（闸门放行，handler 内部成败不影响门禁判定）===');
  {
    const { s, p } = await mkApp(fakeGateway({ uid: '1', isAdmin: true }, undefined));
    for (const [m, u] of DESTRUCTIVE) {
      const r = await call(p, m, u);
      ok(r.status !== 403, `管理员 ${m} ${u} → 不 403（实际 ${r.status}）`, r.status + ' ' + String(r.raw).slice(0, 60));
    }
    s.close();
  }

  console.log('=== F3：日常操作 —— 普通用户也不该被 403 ===');
  {
    const { s, p } = await mkApp(fakeGateway({ uid: '1000', isAdmin: false }, undefined));
    for (const [m, u] of DAILY) {
      const r = await call(p, m, u);
      ok(r.status !== 403, `普通用户 ${m} ${u} → 不 403（实际 ${r.status}）`, r.status + ' ' + String(r.raw).slice(0, 60));
    }
    s.close();
  }

  console.log('=== F4：dev 模式 —— 破坏性操作仍放行（保留本地调试）===');
  {
    config.APP_MODE = 'dev';
    const { s, p } = await mkApp(fakeGateway(null, undefined));
    for (const [m, u] of DESTRUCTIVE) {
      const r = await call(p, m, u);
      ok(r.status !== 403, `dev ${m} ${u} → 不 403（实际 ${r.status}）`, r.status + ' ' + String(r.raw).slice(0, 60));
    }
    config.APP_MODE = 'fnos';
    s.close();
  }

  // 🔴 恢复码存在 app_config 里：F5/F6 都必须**先有库**。
  //    历史坑（2026-12-08 审出）：initDb 原本只在 F6 之前调用，于是 F5 那 5 条断言
  //    跑在「Database not initialized」上 —— checkOrMessage 走异常兜底，返回
  //    「恢复码校验失败，已取消恢复…」，里面同样含「恢复码」三个字，
  //    于是 `/恢复码/.test(msg)` 恒真、5 条全绿，而**「没设码必须 fail-closed」根本没被测到**。
  //    （restore-code.js 的 fail-closed 异常分支是刻意写的、行为正确；错的是护栏没区分这两条路径。）
  await db.initDb();

  console.log('=== F5：普通用户恢复 —— 不吃管理员闸门，但没设码必须 fail-closed ===');
  {
    const { s, p } = await mkApp(fakeGateway({ uid: '1000', isAdmin: false }, undefined));
    for (const [m, u] of RESTORE_ROUTES) {
      const r = await call(p, m, u, { 'content-type': 'application/json' });
      const msg = String((r.json && r.json.message) || '');
      // 🔴 必须断言到「还没有设置恢复码」这句具体文案，而不是「含恢复码」——
      //    后者会被异常兜底文案满足，断言就退化成「数据库在不在」的探测。
      ok(r.status === 403 && /还没有设置恢复码/.test(msg),
        `普通用户 ${m} ${u} → 403 且是「没设码」而非异常兜底（实际 ${r.status} ${msg.slice(0, 40)}）`,
        r.status + ' ' + msg.slice(0, 60));
      // 反向锚点：异常兜底文案一旦出现就是红灯（它意味着这条断言又退回假绿）
      ok(!/校验失败|查看应用日志/.test(msg),
        `普通用户 ${m} ${u} → 不是异常兜底（库必须已就绪）`, msg.slice(0, 60));
    }
    s.close();
  }

  console.log('=== F6：清空恢复码只给管理员（普通用户 403，管理员 200 且 has_code=false）===');
  {
    // 先由管理员设一个码，保证「清空」真的清了东西（否则测的是空操作）
    {
      const { s, p } = await mkApp(fakeGateway({ uid: '1000', isAdmin: true }, undefined));
      const set = await call(p, 'POST', '/api/v1/restore-code', { 'content-type': 'application/json' }, JSON.stringify({ code: 'resetpass' }));
      ok(set.status === 200 && set.json && set.json.code === 0, '管理员先设一个码（为 F6 准备数据）', set.status + ' ' + String(set.raw).slice(0, 60));
      s.close();
    }
    {
      const { s, p } = await mkApp(fakeGateway({ uid: '1001', isAdmin: false }, undefined));
      const r = await call(p, 'POST', '/api/v1/restore-code/reset', { 'content-type': 'application/json' }, '{}');
      ok(r.status === 403, `普通用户重置恢复码 → 403（实际 ${r.status}）`, r.status + ' ' + String(r.raw).slice(0, 60));
      const st = await call(p, 'GET', '/api/v1/restore-code/status');
      ok(st.json && st.json.data && st.json.data.has_code === true, '被 403 之后码仍在（没有半执行）', String(st.raw).slice(0, 60));
      s.close();
    }
    {
      const { s, p } = await mkApp(fakeGateway({ uid: '1000', isAdmin: true }, undefined));
      const r = await call(p, 'POST', '/api/v1/restore-code/reset', { 'content-type': 'application/json' }, '{}');
      ok(r.status === 200 && r.json && r.json.data && r.json.data.has_code === false, `管理员重置 → 200 且 has_code=false（实际 ${r.status}）`, r.status + ' ' + String(r.raw).slice(0, 80));
      // 清空 ≠ 放行：此时恢复必须仍然 403
      const rr = await call(p, 'POST', '/api/v1/restore-latest', { 'content-type': 'application/json' }, '{}');
      const msg = String((rr.json && rr.json.message) || '');
      ok(rr.status === 403 && /还没有设置恢复码/.test(msg), '清空后立刻恢复 → 仍 403（出口不解闸门）', rr.status + ' ' + msg.slice(0, 40));
      s.close();
    }
  }

  console.log('');
  console.log(`==== 结果：${PASS} 通过 / ${FAIL} 失败 ====`);
  process.exit(FAIL === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
