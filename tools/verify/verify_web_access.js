/**
 * 0.0.41 独立 Web 访问（公网反代支持）+ 家庭访问密码鉴权 + 免责声明 + 内部安全 回归套件
 *
 * 覆盖：
 *  P. 纯策略：密码强度/公网地址归一/同源与 Sec-Fetch-Site/可信代理真实 IP/协议/Cookie 属性/权限矩阵（正反例）
 *  E. 真 server.js（tcp_shim + 临时库）端到端：
 *     E1 默认关闭、未设密码 fail-closed、通用 app-config 保留键隔离
 *     E2 密码策略（LAN 8 位 / 公网 10 位 / 常见弱口令拒绝）与开关注入、监听失败回滚
 *     E3 局域网模式：登录/错误限流/HttpOnly Cookie/会话持久化/CSRF/同源/权限矩阵/踢出/退出/改密失效
 *     E4 公网反代模式：强制 HTTPS、可信代理 XFP、HSTS、Secure __Host- Cookie、配置 Origin 校验、免责声明确认
 *     E5 数据库恢复后 Web 会话失效并保持监听；关闭开关后端口停止且会话清空
 *     E6 日志/审计/响应/文件不泄漏密码与 Cookie 原文；WebSocket 升级在 Web 口被拒；体积前置闸门
 *  F. 前端静态契约：登录页/设置卡片/免责声明入口/隐藏维护面/CSRF 注入/PWA manifest 与图标
 *
 * 用法：node tools/verify/verify_web_access.js
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');
const ENV = require('./_env');

const TMP = path.join(ENV.TMP, 'web_access');
const TMP_FAIL = path.join(ENV.TMP, 'web_access_fail');
fs.rmSync(TMP, { recursive: true, force: true });
fs.rmSync(TMP_FAIL, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
fs.mkdirSync(TMP_FAIL, { recursive: true });

// 父进程纯函数单测所需的隔离环境（不落任何真实数据）
process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.LOG_DIR = path.join(TMP, 'parent-logs');
process.env.DATABASE_PATH = path.join(TMP, 'parent.db');

const webAccess = require(path.join(ENV.SERVER_DIR, 'services', 'web-access.js'));
const webGuard = require(path.join(ENV.SERVER_DIR, 'services', 'web-guard.js'));
const webChannel = require(path.join(ENV.SERVER_DIR, 'services', 'web-channel.js'));
const webGate = require(path.join(ENV.SERVER_DIR, 'middleware', 'web-gate.js'));
const disclaimer = require(path.join(ENV.SERVER_DIR, 'services', 'web-disclaimer.js'));

let PASS = 0, FAIL = 0;
const FAILURES = [];
function ok(cond, label, extra) {
  if (cond) { PASS++; console.log('  PASS ' + label); }
  else {
    FAIL++; FAILURES.push(label + (extra !== undefined ? ' :: ' + String(extra).slice(0, 400) : ''));
    console.log('  FAIL ' + label + (extra !== undefined ? ' :: ' + String(extra).slice(0, 600) : ''));
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function httpReq(port, method, reqPath, opts = {}) {
  return new Promise((resolve) => {
    const headers = { ...(opts.headers || {}) };
    let body = opts.body;
    if (body !== undefined && body !== null && !Buffer.isBuffer(body) && typeof body !== 'string') {
      body = JSON.stringify(body);
      if (!headers['Content-Type'] && !headers['content-type']) headers['Content-Type'] = 'application/json';
    }
    if (body !== undefined && body !== null) {
      if (!Buffer.isBuffer(body)) body = Buffer.from(String(body));
      if (!opts.chunked && headers['Content-Length'] === undefined && headers['content-length'] === undefined) {
        headers['Content-Length'] = body.length;
      }
    }
    if (opts.cookie) headers.Cookie = opts.cookie;
    const r = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers, timeout: opts.timeout || 45000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        const text = raw.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, raw, text, json });
      });
    });
    r.on('timeout', () => { try { r.destroy(new Error('timeout')); } catch (e) { /* ignore */ } });
    r.on('error', (e) => resolve({ status: 0, headers: {}, raw: Buffer.alloc(0), text: 'ERR ' + e.message, json: null, error: e }));
    if (body !== undefined && body !== null) r.write(body);
    r.end();
  });
}

function setCookieList(res) {
  const v = res.headers && res.headers['set-cookie'];
  if (!v) return [];
  return Array.isArray(v) ? v : [v];
}
function cookiePairFrom(res, name) {
  const hit = setCookieList(res).find((s) => s.startsWith(name + '='));
  if (!hit) return '';
  return hit.split(';')[0];
}
function headerHas(res, name, re) {
  const h = setCookieList(res).find((s) => s.startsWith(name + '=')) || '';
  return re.test(h);
}

function makeEnv(dir, mainPort, webPortEnv = '0', extra = {}) {
  return {
    ...process.env,
    APP_MODE: 'dev',
    FNOS_SOCKET_PATH: path.join(dir, 'a.sock'),
    PJ_TCP_PORT: String(mainPort),
    PJ_WEB_PORT: String(webPortEnv),
    PJ_WEB_HOST: '127.0.0.1',
    PJ_DEVICE_PORT: '0',
    PJ_DISCOVER_PORT: '0',
    PJ_SCHED_BACKUP_TICK_MS: '0',
    STORAGE_DIR: dir,
    DATA_DIR: dir,
    DATABASE_PATH: path.join(dir, 'pj.db'),
    PHOTOS_DIR: path.join(dir, 'photos'),
    MEDIA_DIR: path.join(dir, 'media'),
    THUMBNAILS_DIR: path.join(dir, 'thumbnails'),
    BACKUPS_DIR: path.join(dir, 'backups'),
    LOG_DIR: path.join(dir, 'logs'),
    STATIC_DIR: ENV.UI_DIR,
    TRIM_DATA_ACCESSIBLE_PATHS: path.join(dir, 'none'),
    ...extra,
  };
}

async function startServer(env, mainPort) {
  const logs = [];
  const child = spawn(process.execPath, ['-r', path.join(ENV.VERIFY_DIR, 'tcp_shim.js'), path.join(ENV.SERVER_DIR, 'server.js')], {
    cwd: ENV.SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));
  let up = false;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) break;
    try {
      const h = await httpReq(mainPort, 'GET', '/api/health', { timeout: 2000 });
      if (h.json && h.json.status) { up = true; break; }
    } catch (e) { /* retry */ }
    await sleep(250);
  }
  if (!up) {
    try { child.kill(); } catch (e) { /* ignore */ }
    throw new Error('server 未起来: ' + logs.join('').slice(-1500));
  }
  return { child, logs };
}
function stopServer(srv) {
  return new Promise((resolve) => {
    if (!srv || !srv.child || srv.child.exitCode !== null) return resolve();
    const done = () => resolve();
    srv.child.once('exit', done);
    try { srv.child.kill(); } catch (e) { /* ignore */ }
    setTimeout(() => { try { srv.child.kill('SIGKILL'); } catch (e) { /* ignore */ } resolve(); }, 3000);
  });
}
function portClosed(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(false); });
    s.once('error', () => resolve(true));
    setTimeout(() => { try { s.destroy(); } catch (e) { /* ignore */ } resolve(true); }, 800);
  });
}

function scanFiles(dir, needles, skipNames = new Set()) {
  const hits = [];
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch (e) { return; }
    for (const ent of entries) {
      const p = path.join(d, ent.name);
      if (ent.isDirectory()) { walk(p); continue; }
      if (skipNames.has(ent.name)) continue;
      let buf;
      try { buf = fs.readFileSync(p); } catch (e) { continue; }
      for (const [label, byteBuf] of needles) {
        if (byteBuf.length && buf.includes(byteBuf)) hits.push({ file: p, needle: label });
      }
    }
  };
  walk(dir);
  return hits;
}

(async () => {
  // ======================================================================
  // P. 纯策略 / 权限矩阵
  // ======================================================================
  console.log('\n[P] 权限矩阵（web-guard）');
  {
    const allowDaily = [
      ['GET', '/api/v1/pregnancies'], ['POST', '/api/v1/daily-records'], ['PUT', '/api/v1/diaries/x'],
      ['POST', '/api/v1/photos'], ['GET', '/api/v1/photos/abc/file'], ['POST', '/api/v1/checkups'],
      ['POST', '/api/v1/checkups/reports/abc/ocr'], ['GET', '/api/v1/checkups/reports/abc/download'],
      ['POST', '/api/v1/checkups/abc/reports'], ['GET', '/api/v1/web-auth/status'], ['POST', '/api/v1/web-auth/logout'],
      ['GET', '/api/v1/dose-today'], ['POST', '/api/v1/contractions/sessions'],
    ];
    for (const [m, p] of allowDaily) {
      const r = webGuard.checkWebPermission(m, p);
      ok(r.allowed === true, `允许日常 ${m} ${p}`, JSON.stringify(r));
    }
    const allowExports = [...webGuard.WEB_EXPORT_ALLOWED];
    for (const p of allowExports) {
      for (const m of ['GET', 'HEAD']) {
        const r = webGuard.checkWebPermission(m, p);
        ok(r.allowed === true, `允许页面导出 ${m} ${p}`, JSON.stringify(r));
      }
      const rp = webGuard.checkWebPermission('POST', p);
      ok(rp.allowed === false, `禁止 POST 导出接口 ${p}`, JSON.stringify(rp));
    }
    ok(webGuard.WEB_EXPORT_ALLOWED.size === 8, '导出白名单恰好 8 条', webGuard.WEB_EXPORT_ALLOWED.size);

    const forbidden = [
      ['GET', '/api/v1/export/full'], ['POST', '/api/v1/export/full'], ['POST', '/api/v1/export/with-photos'],
      ['POST', '/api/v1/export/category'], ['POST', '/api/v1/export/backup-db'], ['POST', '/api/v1/export/restore-db'],
      ['POST', '/api/v1/export/import-json'], ['POST', '/api/v1/export/import-dir'], ['GET', '/api/v1/export/download-dir'],
      ['GET', '/api/v1/export/backups'], ['POST', '/api/v1/backup'], ['GET', '/api/v1/backup/schedule'],
      ['PUT', '/api/v1/backup/schedule'], ['POST', '/api/v1/backup/schedule/run-now'],
      ['GET', '/api/v1/restore-code/status'], ['POST', '/api/v1/restore-code'], ['POST', '/api/v1/restore-code/reset'],
      ['GET', '/api/v1/restore/preview'], ['POST', '/api/v1/restore'], ['POST', '/api/v1/restore-latest'],
      ['GET', '/api/v1/browse-dir'], ['POST', '/api/v1/trust-dir'], ['GET', '/api/v1/storage-info'],
      ['GET', '/api/v1/permission-status'], ['GET', '/api/v1/app-config'], ['POST', '/api/v1/app-config'],
      ['POST', '/api/v1/app-config/setup'], ['POST', '/api/v1/app-config/check-path'],
      ['GET', '/api/v1/logs'], ['DELETE', '/api/v1/logs'], ['GET', '/api/v1/logs/stats'],
      ['GET', '/api/v1/devices'], ['POST', '/api/v1/devices/pair-code'], ['POST', '/api/v1/devices/pair'],
      ['POST', '/api/v1/devices/revoke-all'], ['POST', '/api/v1/devices/channel'],
      ['POST', '/api/v1/sync/push'], ['GET', '/api/v1/sync/pull'], ['GET', '/api/v1/sync/audit'],
      ['POST', '/api/v1/sync/audit/fix'], ['POST', '/api/v1/sync/audit/restore'],
      ['GET', '/api/v1/push/channels'], ['GET', '/api/v1/push/logs'], ['POST', '/api/v1/push/test/wecom'],
      ['GET', '/api/v1/push/custom'], ['POST', '/api/v1/push/custom'], ['GET', '/api/v1/wecom/status'],
      ['GET', '/api/v1/feishu/config'], ['GET', '/api/v1/dingtalk/config'], ['GET', '/api/v1/bark/config'],
      ['POST', '/api/v1/uploads'], ['GET', '/api/v1/uploads/abc'],
      ['GET', '/api/v1/web-access/config'], ['POST', '/api/v1/web-access/config'], ['POST', '/api/v1/web-access/password'],
      ['POST', '/api/v1/web-access/sessions/revoke-all'], ['POST', '/api/v1/web-access/sessions/abcdef12/revoke'],
      ['GET', '/api/v1/files/browse'], ['GET', '/api/v1/photos/nas/browse'], ['POST', '/api/v1/photos/from-nas'],
      ['POST', '/api/v1/checkups/abc/reports/from-nas'], ['POST', '/API/V1/Backup'], ['GET', '/api/v1/logs/'],
    ];
    for (const [m, p] of forbidden) {
      const r = webGuard.checkWebPermission(m, p);
      ok(r.allowed === false, `禁止维护/高风险 ${m} ${p}`, JSON.stringify(r));
    }
    ok(webGuard.checkWebPermission('GET', '/api/v1/export/csv/').allowed === true, '导出白名单容忍尾斜杠');
    ok(webGuard.checkWebPermission('GET', '/API/V1/EXPORT/CSV').allowed === true, '导出白名单大小写不敏感（与 Express 行为一致）');
    for (const ep of ['/api/v1/%62ackup', '/api/v1/web-access/%63onfig', '/api/v1/logs%2f', '/api/v1/foo/../backup', '/api/v1/x/./../../logs']) {
      const r = webGuard.checkWebPermission('GET', ep);
      ok(r.allowed === false, `路径规范化拒绝绕过 ${ep}`, JSON.stringify(r));
    }
    ok(webGuard.normalizePathForGate('/pair%2ehtml').ok === true && webGuard.normalizePathForGate('/pair%2ehtml').path === '/pair.html', '规范路径解码 %2e 并归一为 /pair.html');
    ok(webGuard.normalizePathForGate('/%zz').ok === false, '非法百分号编码路径被拒绝');
    ok(webGuard.normalizePathForGate('/a/../b').ok === false, '含 .. 段的路径被拒绝');
    for (const np of ['/pair.html.', '/pair.html%2e', '/config.', '/pair.html%20', '/pair.html::$DATA', '/config%3a%3a%24DATA']) {
      ok(webGuard.normalizePathForGate(np).ok === false, `Windows 等价畸形路径被拒绝 ${np}`);
    }
    for (const bp of ['/pair.html', '/pair%2ehtml', '/%70air.html', '/./pair.html', '//pair.js', '/docs%2f', '/openapi%2ejson', '/redoc%2f']) {
      ok(webGate._blockedStatic(bp) === true, `静态屏蔽覆盖等价路径 ${bp}`);
    }
    const lanUrls = webChannel._buildLanUrls('0.0.0.0', 7803, {
      lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }],
      docker0: [{ family: 'IPv4', address: '172.17.0.1', internal: false }],
      eth0: [{ family: 'IPv4', address: '192.168.1.131', internal: false }],
      wlan0: [{ family: 'IPv4', address: '10.0.0.8', internal: false }],
      unused: [{ family: 'IPv4', address: '169.254.3.4', internal: false }],
      'br-1234abcd': [{ family: 'IPv4', address: '172.18.0.1', internal: false }],
      'VMware Network Adapter VMnet8': [{ family: 'IPv4', address: '192.168.116.1', internal: false }],
      'vEthernet (WSL)': [{ family: 'IPv4', address: '172.19.240.1', internal: false }],
    });
    ok(lanUrls.length === 2 && lanUrls[0] === 'http://192.168.1.131:7803/app/pregnancyjournal/' && lanUrls[1] === 'http://10.0.0.8:7803/app/pregnancyjournal/', '局域网真实地址优先 192.168 并过滤回环/Docker/VMware/WSL/链路本地', JSON.stringify(lanUrls));
    const br0Urls = webChannel._buildLanUrls('0.0.0.0', 7803, { br0: [{ family: 'IPv4', address: '192.168.2.20', internal: false }] });
    ok(br0Urls.length === 1 && br0Urls[0] === 'http://192.168.2.20:7803/app/pregnancyjournal/', '真实 LAN 网桥 br0 不被当虚拟网卡过滤', JSON.stringify(br0Urls));
    ok(webChannel._buildLanUrls('0.0.0.0', 7803, { lo: [{ family: 'IPv4', address: '127.0.0.1', internal: true }] }).length === 0, '无可用网卡时局域网地址为空');
    ok(webChannel._buildLanUrls('127.0.0.1', 7803, { eth0: [{ family: 'IPv4', address: '192.168.1.131', internal: false }] }).length === 0, '仅监听回环时不生成局域网访问地址');
    ok(webChannel._buildLanUrls('192.168.1.131', 7803, { eth0: [{ family: 'IPv4', address: '192.168.1.131', internal: false }] })[0] === 'http://192.168.1.131:7803/app/pregnancyjournal/', '绑定指定局域网 IP 时生成对应地址');
  }

  // ======================================================================
  // P. Web 通道启停竞态 / 幽灵端口（父进程内直接驱动 webChannel）
  // ======================================================================
  console.log('\n[P] Web 通道启停竞态 / 重启');
  {
    const config = require(path.join(ENV.SERVER_DIR, 'config.js'));
    const webAudit = require(path.join(ENV.SERVER_DIR, 'services', 'web-audit.js'));
    const orig = {
      read: webAccess.readSetting,
      run: webAccess.isRunnableSetting,
      audit: webAudit.record,
      port: config.WEB_PORT,
      host: config.WEB_HOST,
    };
    let stub = { enabled: false, public_mode: false, public_origin: '' };
    webAccess.readSetting = () => stub;
    webAccess.isRunnableSetting = () => true;
    webAudit.record = () => {};
    config.WEB_HOST = '127.0.0.1';
    try {
      try { fs.mkdirSync(process.env.LOG_DIR, { recursive: true }); } catch (e) { /* ignore */ }
      webChannel.stopListener();
      webChannel.attach((req, res) => { res.statusCode = 200; res.end('ok'); });
      stub = { enabled: true, public_mode: false, public_origin: '' };

      const PORT1 = await freePort();
      config.WEB_PORT = PORT1;
      const s1 = await webChannel.startListener();
      ok(s1.ok === true && s1.port === PORT1, 'Web 通道启动成功并回传实际端口', JSON.stringify(s1));
      ok(webChannel.status().listening === true && webChannel.status().port === PORT1, '启动后状态如实显示 listening/port');
      let rr = await httpReq(PORT1, 'GET', '/');
      ok(rr.status === 200 && rr.text === 'ok', '启动后可访问 Web 端口', rr.status + ' ' + rr.text.slice(0, 20));
      webChannel.stopListener();
      await sleep(80);
      ok((await portClosed(PORT1)) === true, 'stopListener 后端口关闭');
      ok(webChannel.status().listening === false, '停止后状态 listening=false');

      // 启动 → 立即停止（同步取消，覆盖 listen 回调迟到分支）
      const PORT2 = await freePort();
      config.WEB_PORT = PORT2;
      const p2 = webChannel.startListener();
      webChannel.stopListener();
      const r2 = await p2;
      await sleep(120);
      ok(r2.ok === false && r2.reason === 'stopped', '启动中途立即停止时 startListener 明确返回 stopped', JSON.stringify(r2));
      ok(webChannel.status().listening === false, '中途停止后状态 listening=false');
      ok((await portClosed(PORT2)) === true, '中途停止后端口不残留监听（无幽灵端口）');

      // 主机名监听（『localhost』走 DNS 解析，listen 回调异步）中途取消
      const PORT_HOST = await freePort();
      config.WEB_PORT = PORT_HOST;
      config.WEB_HOST = 'localhost';
      const pHost = webChannel.startListener();
      webChannel.stopListener();
      const rHost = await pHost;
      await sleep(160);
      ok(rHost.ok === false && rHost.reason === 'stopped', '主机名异步监听中途取消返回 stopped', JSON.stringify(rHost));
      ok((await portClosed(PORT_HOST)) === true, '主机名异步监听中途取消后无幽灵端口');
      config.WEB_HOST = '127.0.0.1';

      // 同端口连续 3 轮：启动 → 停止 → 立即重启
      const PORT3 = await freePort();
      config.WEB_PORT = PORT3;
      let loopOk = true;
      for (let i = 0; i < 3; i++) {
        const si = await webChannel.startListener();
        if (!si.ok || si.port !== PORT3) { loopOk = false; break; }
        webChannel.stopListener();
        await sleep(60);
        if (!(await portClosed(PORT3))) { loopOk = false; break; }
      }
      ok(loopOk, '同端口连续 3 轮启动→停止均成功且端口及时释放');

      // 端口被占失败 → 释放后重启成功并清空 last_error
      const occPort = await freePort();
      const occ = net.createServer();
      await new Promise((res, rej) => { occ.once('error', rej); occ.listen(occPort, '127.0.0.1', res); });
      try {
        config.WEB_PORT = occPort;
        const fail = await webChannel.startListener();
        ok(fail.ok === false && fail.reason === 'listen-failed', '端口被占时 startListener 返回 listen-failed', JSON.stringify(fail));
        ok(!!webChannel.status().last_error, '端口被占记录 last_error', webChannel.status().last_error);
      } finally {
        await new Promise((res) => occ.close(res));
      }
      config.WEB_PORT = await freePort();
      const rec = await webChannel.startListener();
      ok(rec.ok === true && webChannel.status().last_error === null, '释放端口后重启成功并清空 last_error');
      webChannel.stopListener();
      await sleep(60);
    } catch (e) {
      ok(false, 'Web 通道启停竞态测试异常', e && e.stack || e);
    } finally {
      try { webChannel.stopListener(); } catch (e) { /* ignore */ }
      webAccess.readSetting = orig.read;
      webAccess.isRunnableSetting = orig.run;
      webAudit.record = orig.audit;
      config.WEB_PORT = orig.port;
      config.WEB_HOST = orig.host;
    }
  }

  console.log('\n[P] 密码策略 / 公网地址归一');
  {
    const vp = (p, pub) => webAccess.validatePassword(p, { publicMode: !!pub });
    ok(vp('Yp8#kLm2').ok === true, 'LAN 8 位强密码接受');
    ok(vp('Yp8#kLm').ok === false, 'LAN 7 位拒绝');
    ok(vp('Yp8#kLm2xQ', true).ok === true, '公网 10 位强密码接受');
    ok(vp('Yp8#kLm2x', true).ok === false, '公网 9 位拒绝');
    ok(vp('password123').ok === false, '常见弱口令 password123 拒绝（LAN）');
    ok(vp('password123', true).ok === false, '常见弱口令 password123 拒绝（公网）');
    ok(vp('Password123!').ok === false, '常见口令加符号仍被识别拒绝');
    ok(vp('Admin@123456').ok === false, 'admin 变形弱口令拒绝');
    ok(vp('MyPregnancy2026!').ok === false, '含应用主题词的弱口令拒绝');
    ok(vp('Yp8#kLm2xQ', true).ok === true, '10 位随机混合强密码接受（回归）');
    ok(vp('aaaaaaaaaa').ok === false, '纯重复字符拒绝');
    ok(vp('1234567890').ok === false, '连续数字序列拒绝');
    ok(vp('abcdefghij').ok === false, '连续字母序列拒绝');
    ok(vp('abcd1234').ok === true, '普通混合弱结构但不在黑名单（8位）按策略接受');
    ok(vp('Good Pass 2026!').ok === true, '含空格的长口令接受');
    ok(vp('        ').ok === false, '全空白拒绝');
    ok(vp('Abcd1234\u200b', true).ok === false, '零宽字符拒绝');
    ok(vp('Abcd\n1234', true).ok === false, '控制字符拒绝');
    ok(vp('a'.repeat(129), true).ok === false, '超过 128 位拒绝');
    ok(vp('', true).ok === false, '空密码拒绝');
    ok(vp(null, true).ok === false, '非字符串拒绝');
  }
  console.log('\n[P] 损坏密码哈希 / 公网存储口径 fail-closed');
  {
    const db = require(path.join(ENV.SERVER_DIR, 'db.js'));
    const origQ = db.queryOne;
    const goodHash = 'scrypt$16384$8$1$' + Buffer.alloc(16, 7).toString('base64') + '$' + Buffer.alloc(32, 9).toString('base64');
    let storedHash = goodHash;
    db.queryOne = (sql, params) => {
      if (params && params[0] === 'web_access_password_hash') return { value: storedHash };
      return origQ.apply(db, [sql, params]);
    };
    try {
      ok(webAccess.hasPassword() === true, '完整 scrypt 哈希识别为已设密码');
      storedHash = 'scrypt$16384$8$1$broken';
      ok(webAccess.hasPassword() === false, '损坏/半截 scrypt 哈希按未设密码处理（fail-closed）');
      storedHash = 'scrypt$16384$4$1$' + Buffer.alloc(16, 7).toString('base64') + '$' + Buffer.alloc(32, 9).toString('base64');
      ok(webAccess.hasPassword() === false, '参数被改写的 scrypt 哈希按未设密码处理');
      storedHash = goodHash;
      const goodPub = {
        enabled: true, public_mode: true, public_origin: 'https://pj.example.com/app/pregnancyjournal/',
        password_public_grade: true, disclaimer_ack: { version: disclaimer.DISCLAIMER_VERSION },
      };
      ok(webAccess.isRunnableSetting(goodPub) === true, '合法公网配置可运行');
      ok(webAccess.isRunnableSetting({ ...goodPub, public_origin: 'https://pj.example.com/other/' }) === false,
        '存储的公网地址路径不在 /app/pregnancyjournal/ 下时 fail-closed 不监听');
      ok(webAccess.isRunnableSetting({ ...goodPub, public_origin: 'http://pj.example.com/app/pregnancyjournal/' }) === false,
        '存储的公网地址非 https 时 fail-closed 不监听');
      storedHash = 'scrypt$garbage';
      ok(webAccess.isRunnableSetting(goodPub) === false, '密码哈希损坏时 isRunnableSetting 不放行');
    } finally {
      db.queryOne = origQ;
    }
  }
  console.log('\n[P] 登录 scrypt 并发槽位');
  {
    webAccess.resetLimiters();
    const a = webAccess.acquireLoginSlot('203.0.113.77');
    const b = webAccess.acquireLoginSlot('203.0.113.77');
    const c = webAccess.acquireLoginSlot('203.0.113.77');
    ok(a.ok === true && b.ok === true && c.ok === false && c.scope === 'ip' && c.retryAfterSec === 1, '同 IP 第 3 个并发登录槽位被拒（scope=ip, retryAfterSec=1）', JSON.stringify({ a: a.ok, b: b.ok, c }));
    const o1 = webAccess.acquireLoginSlot('198.51.100.21');
    const o2 = webAccess.acquireLoginSlot('198.51.100.22');
    const o3 = webAccess.acquireLoginSlot('198.51.100.23');
    ok(o1.ok === true && o2.ok === true && o3.ok === false && o3.scope === 'global' && o3.retryAfterSec === 1, '全局限 4 个在途校验，第 5 个被拒（scope=global）', JSON.stringify({ o1: o1.ok, o2: o2.ok, o3 }));
    ok(webAccess.loginSlotsInFlight().total === 4 && webAccess.loginSlotsInFlight().ips === 3, '在途槽位统计准确（4 个 / 3 个 IP）', JSON.stringify(webAccess.loginSlotsInFlight()));
    a.release(); a.release();
    ok(webAccess.loginSlotsInFlight().total === 3, '槽位 release 幂等，重复释放不会多扣', JSON.stringify(webAccess.loginSlotsInFlight()));
    const a2 = webAccess.acquireLoginSlot('203.0.113.77');
    ok(a2.ok === true && webAccess.loginSlotsInFlight().total === 4, '释放后同 IP 可重新获取槽位', JSON.stringify(webAccess.loginSlotsInFlight()));
    b.release(); o1.release(); o2.release(); a2.release();
    ok(webAccess.loginSlotsInFlight().total === 0 && webAccess.loginSlotsInFlight().ips === 0, '全部释放后在途计数归零', JSON.stringify(webAccess.loginSlotsInFlight()));
    webAccess.resetLimiters();
  }
  {
    const n = (s) => webAccess.normalizePublicOrigin(s);
    let r = n('https://pj.example.com/');
    ok(r.ok && r.value === 'https://pj.example.com/app/pregnancyjournal/' && r.origin === 'https://pj.example.com', '纯域名自动补应用前缀', JSON.stringify(r));
    r = n('https://pj.example.com');
    ok(r.ok && r.value === 'https://pj.example.com/app/pregnancyjournal/', '无路径域名自动补前缀', JSON.stringify(r));
    r = n('https://pj.example.com/app/pregnancyjournal');
    ok(r.ok && r.value === 'https://pj.example.com/app/pregnancyjournal/', '前缀缺尾斜杠自动补齐', JSON.stringify(r));
    r = n('https://pj.example.com/app/pregnancyjournal/');
    ok(r.ok && r.value === 'https://pj.example.com/app/pregnancyjournal/', '规范地址接受', JSON.stringify(r));
    r = n('https://pj.example.com:8443/');
    ok(r.ok && r.value === 'https://pj.example.com:8443/app/pregnancyjournal/' && r.origin === 'https://pj.example.com:8443', '保留显式端口', JSON.stringify(r));
    r = n('http://pj.example.com/');
    ok(!r.ok && /https/.test(r.message), 'http 拒绝', JSON.stringify(r));
    r = n('https://u:p@pj.example.com/');
    ok(!r.ok, '带 userinfo 拒绝', JSON.stringify(r));
    r = n('https://pj.example.com/?a=1');
    ok(!r.ok, '带查询串拒绝', JSON.stringify(r));
    r = n('https://pj.example.com/#x');
    ok(!r.ok, '带 hash 拒绝', JSON.stringify(r));
    r = n('https://pj.example.com/other/');
    ok(!r.ok && /前缀/.test(r.message), '非应用前缀拒绝', JSON.stringify(r));
    r = n('https://pj.example.com/app/pregnancyjournal/../x');
    ok(!r.ok, '路径穿越拒绝', JSON.stringify(r));
    r = n('https://pj.example.com/app/pregnancyjournal//x');
    ok(!r.ok, '重复斜杠拒绝', JSON.stringify(r));
    r = n('');
    ok(!r.ok, '空地址拒绝', JSON.stringify(r));
    r = n(123);
    ok(!r.ok, '非字符串拒绝', JSON.stringify(r));
  }

  console.log('\n[P] 同源校验 / 可信代理 IP / 协议 / Cookie');
  {
    const pubSetting = { public_mode: true, public_origin: 'https://pj.example.com/app/pregnancyjournal/' };
    const lanSetting = { public_mode: false, public_origin: '' };
    const same = (headers, setting, host) => webAccess.isSameOriginRequest({ headers: { host: host || '127.0.0.1:7803', ...headers } }, setting);
    ok(same({ origin: 'https://pj.example.com', 'sec-fetch-site': 'same-origin' }, pubSetting) === true, '公网同源 Origin=配置公网 origin 通过');
    ok(same({ origin: 'https://pj.example.com' }, pubSetting) === true, '公网无 Sec-Fetch-Site 但 Origin 正确通过');
    ok(same({ origin: 'http://pj.example.com' }, pubSetting) === false, '公网 http Origin 拒绝');
    ok(same({ origin: 'https://evil.example.com' }, pubSetting) === false, '公网其他 Origin 拒绝');
    ok(same({ origin: 'https://pj.example.com:8443' }, pubSetting) === false, '公网端口不匹配拒绝');
    ok(same({ origin: 'https://pj.example.com', 'sec-fetch-site': 'cross-site' }, pubSetting) === false, 'Sec-Fetch-Site cross-site 一律拒绝（即使 Origin 正确）');
    ok(same({}, pubSetting) === true, '无 Origin 无 SFS（curl 等）放行');
    ok(same({ 'sec-fetch-site': 'none' }, pubSetting) === true, '无 Origin + SFS none 放行');
    ok(same({ 'sec-fetch-site': 'cross-site' }, pubSetting) === false, '无 Origin + SFS cross-site 拒绝');
    ok(same({ origin: 'http://127.0.0.1:7803', 'sec-fetch-site': 'same-origin' }, lanSetting) === true, 'LAN 同 Host Origin 通过');
    ok(same({ origin: 'http://127.0.0.1:9999' }, lanSetting) === false, 'LAN 不同 Origin host 拒绝');
    ok(same({ origin: 'https://127.0.0.1:7803' }, lanSetting) === true, 'LAN 反代改写到同 Host 的 https Origin 仍按 Host 比对（协议由反代决定）');
    ok(same({ origin: 'null' }, lanSetting) === false, 'Origin: null 拒绝');
    ok(same({ origin: 'not-a-url' }, lanSetting) === false, '非法 Origin 拒绝');
  }
  {
    const getIp = (remote, xff, envProxies) => {
      const old = process.env.PJ_WEB_TRUSTED_PROXIES;
      if (envProxies !== undefined) process.env.PJ_WEB_TRUSTED_PROXIES = envProxies;
      else delete process.env.PJ_WEB_TRUSTED_PROXIES;
      const req = { socket: { remoteAddress: remote }, headers: xff === undefined ? {} : { 'x-forwarded-for': xff } };
      const ip = webAccess.getClientIp(req);
      if (old === undefined) delete process.env.PJ_WEB_TRUSTED_PROXIES; else process.env.PJ_WEB_TRUSTED_PROXIES = old;
      return ip;
    };
    ok(getIp('203.0.113.5', '1.1.1.1') === '203.0.113.5', '非可信来源忽略 XFF');
    ok(getIp('::ffff:203.0.113.5', '1.1.1.1') === '203.0.113.5', 'IPv4-mapped IPv6 归一');
    ok(getIp('127.0.0.1', '198.51.100.7') === '198.51.100.7', '可信回环读取 XFF');
    ok(getIp('::1', '198.51.100.8') === '198.51.100.8', '可信 ::1 读取 XFF');
    ok(getIp('127.0.0.1', 'spoof, 198.51.100.9, 127.0.0.1') === '198.51.100.9', 'XFF 从右往左跳过可信代理与非法段');
    ok(getIp('127.0.0.1', 'not-an-ip') === '127.0.0.1', 'XFF 全非法回退 socket 地址');
    ok(getIp('127.0.0.1', '127.0.0.1') === '127.0.0.1', 'XFF 全是可信代理回退 socket');
    ok(getIp('10.1.2.3', '198.51.100.10', '127.0.0.1,10.0.0.0/8') === '198.51.100.10', 'CIDR 可信代理生效');
    ok(getIp('10.1.2.3', '198.51.100.10', '127.0.0.1') === '10.1.2.3', '未列入可信代理时不读 XFF');
    const getProto = (remote, xfp) => {
      const old = process.env.PJ_WEB_TRUSTED_PROXIES; delete process.env.PJ_WEB_TRUSTED_PROXIES;
      const p = webAccess.getClientProto({ socket: { remoteAddress: remote }, headers: xfp === undefined ? {} : { 'x-forwarded-proto': xfp } });
      if (old !== undefined) process.env.PJ_WEB_TRUSTED_PROXIES = old;
      return p;
    };
    ok(getProto('127.0.0.1', 'https') === 'https', '可信代理 XFP=https 识别为 HTTPS');
    ok(getProto('127.0.0.1', 'https,http') === 'https', 'XFP 多段取首段');
    ok(getProto('127.0.0.1', 'http') === 'http', '可信代理 XFP=http');
    ok(getProto('127.0.0.1', undefined) === 'http', '可信代理无 XFP 默认 http');
    ok(getProto('203.0.113.5', 'https') === 'http', '非可信来源伪造 XFP=https 无效');
    ok(getProto('127.0.0.1', undefined) === 'http', '无 XFP 默认 http');
  }
  {
    const lan = webAccess.buildSessionCookie('tok123', { secure: false });
    ok(lan.startsWith('pj_web_sid=tok123; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000') && !/;\s*Secure/i.test(lan), 'LAN Cookie 属性正确且不带 Secure', lan);
    const sec = webAccess.buildSessionCookie('tok123', { secure: true });
    ok(sec.startsWith('__Host-pj_web_sid=tok123; Path=/; HttpOnly; SameSite=Lax; Max-Age=7776000; Secure'), 'HTTPS Cookie 使用 __Host- 前缀 + Secure', sec);
    ok(!/Domain=/i.test(sec), '__Host Cookie 不带 Domain');
    const clr = webAccess.buildClearCookie({ secure: true });
    ok(clr.startsWith('__Host-pj_web_sid=;') && /Max-Age=0/.test(clr) && /Secure/.test(clr), 'HTTPS 清除 Cookie 属性一致', clr);
    ok(webAccess.sessionCookieName(true) === '__Host-pj_web_sid' && webAccess.sessionCookieName(false) === 'pj_web_sid', 'Cookie 名按协议切换');
    const bothClear = webAccess.buildClearCookies();
    ok(Array.isArray(bothClear) && bothClear.length === 2 && bothClear.some((c) => c.startsWith('__Host-pj_web_sid=;')) && bothClear.some((c) => c.startsWith('pj_web_sid=;')), '退出/失效同时清除 LAN 与 Secure 两个 Cookie 名');
    const bothTokens = webAccess.getSessionTokensFromRequest({ headers: { cookie: 'pj_web_sid=tokA; __Host-pj_web_sid=tokB; other=1' } });
    ok(bothTokens.length === 2 && bothTokens.includes('tokA') && bothTokens.includes('tokB'), '会话轮换/退出可同时识别两个 Cookie 名中的令牌', JSON.stringify(bothTokens));
  }
  ok(disclaimer.DISCLAIMER_VERSION === '2026-12-26-v2', '免责声明版本号存在且为当前版本', disclaimer.DISCLAIMER_VERSION);
  {
    const d = disclaimer.getDisclaimer();
    ok(d.sections.length >= 8, '免责声明含 8 段正文', d.sections.length);
    const full = d.sections.map((s) => s.title + s.paragraphs.join('')).join('\n');
    for (const kw of ['公网', '反向代理', '防火墙', '敏感', '零上云', '医疗', '现状', '合法授权', '离线备份', '泄露', '缓存']) {
      ok(full.includes(kw), `免责声明覆盖关键点：${kw}`);
    }
    ok(/不构成医疗/.test(d.short) && /立即就医/.test(d.short), '登录页短提示含医疗免责与就医提示');
  }

  // ======================================================================
  // E. 真 server.js 端到端
  // ======================================================================
  const MAIN_PORT = await freePort();
  const env = makeEnv(TMP, MAIN_PORT, '0');
  const srv = await startServer(env, MAIN_PORT);
  const PW_LAN = 'Yp8#kLm2';
  const PW_PUB = 'Qx7#mP2!vR9z';
  let webPort = 0;
  let auditSecrets = []; // 收集绝不应落盘的明文密钥

  try {
    console.log('\n[E1] 默认关闭 / 未设密码 fail-closed / 保留键隔离');
    let r = await httpReq(MAIN_PORT, 'GET', '/api/v1/web-access/config');
    ok(r.status === 200 && r.json && r.json.code === 0, '网关管理员读取 Web 配置成功', r.text.slice(0, 200));
    let cfg = r.json && r.json.data || {};
    ok(cfg.enabled === false && cfg.listening === false && cfg.runnable === false, '默认关闭且未监听', JSON.stringify({ e: cfg.enabled, l: cfg.listening, r: cfg.runnable }));
    ok(cfg.has_password === false, '默认未设访问密码');
    ok(cfg.disclaimer_version === disclaimer.DISCLAIMER_VERSION && cfg.disclaimer_ack_ok === false, '默认未确认免责声明');
    ok(Array.isArray(cfg.audit) && !/scrypt\$|token_hash|password_hash/.test(r.text), '状态响应不含密码哈希/会话哈希');
    ok(cfg.sessions_count === 0 && Array.isArray(cfg.sessions), '初始无 Web 会话');

    r = await httpReq(MAIN_PORT, 'GET', '/api/v1/web-auth/status');
    ok(r.status === 200 && r.json.data.channel === 'gateway', '网关通道 status 返回 channel=gateway', r.text.slice(0, 200));
    ok(r.headers['referrer-policy'] === 'same-origin', '网关通道保持 Referrer-Policy: same-origin', r.headers['referrer-policy'] || '(empty)');
    ok(r.json.data.can_manage_web === true && r.json.data.is_admin === true, 'dev 网关管理员可管理 Web 访问');
    ok(r.json.data.csrf_token === null, '网关通道不返回 csrf_token');

    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-auth/login', { body: { password: PW_LAN } });
    ok(r.status === 403, '网关端口不接受 Web 登录接口', r.status);

    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true } });
    ok(r.status === 409 && r.json && r.json.code === 1003, '未设密码时开启被拒（code 1003）', r.text.slice(0, 200));
    r = await httpReq(MAIN_PORT, 'GET', '/api/v1/web-access/config');
    ok(r.json.data.enabled === false && r.json.data.listening === false, '失败后配置保持关闭');

    // 通用 app-config 读写不得触碰 web_access_*
    r = await httpReq(MAIN_PORT, 'GET', '/api/v1/app-config');
    ok(r.status === 200 && !/web_access_/.test(r.text), '通用 GET /app-config 不暴露 web_access_* 键');
    r = await httpReq(MAIN_PORT, 'GET', '/api/v1/app-config/web_access_password_hash');
    ok(r.status !== 200 || !/scrypt\$/.test(r.text), '通用单键读取拿不到密码哈希（不返回 200 哈希）', r.status + ' ' + r.text.slice(0, 120));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/app-config', { body: { key: 'web_access_password_hash', value: 'tampered' } });
    ok(r.json && r.json.code !== 0, '通用 POST /app-config 拒绝写 web_access_* 保留键', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/app-config', { body: { key: 'web_access_setting', value: '{"enabled":true}' } });
    ok(r.json && r.json.code !== 0, '通用 POST /app-config 拒绝写 web_access_setting', r.text.slice(0, 160));

    console.log('\n[E2] 密码策略 / 开启局域网 Web 访问');
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: 'short' } });
    ok(r.status === 400 && /至少需要 8 位/.test(r.json && r.json.message || ''), 'LAN 密码不足 8 位被拒', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: 'password123' } });
    ok(r.status === 400 && /常见/.test(r.json && r.json.message || ''), '常见弱口令被拒', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_LAN, public_mode: 'yes' } });
    ok(r.status === 400 && /布尔/.test(r.json && r.json.message || ''), 'public_mode 非布尔值被拒', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_LAN, public_mode: true } });
    ok(r.status === 400 && /至少需要 10 位/.test(r.json && r.json.message || ''), '界面选择公网模式时 8 位密码按公网强度提前拒绝', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_PUB, public_mode: true } });
    ok(r.status === 200 && r.json.code === 0 && r.json.data.password_public_grade === true, '界面选择公网模式时直接设置 10 位强密码成功并标记满强度', r.text.slice(0, 160));
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_LAN } });
    ok(r.status === 200 && r.json.code === 0, 'LAN 8 位强密码设置成功', r.text.slice(0, 200));
    cfg = r.json.data || {};
    ok(cfg.has_password === true && cfg.password_public_grade === false, '密码已保存但仅局域网强度', JSON.stringify({ h: cfg.has_password, g: cfg.password_public_grade }));
    ok(!r.text.includes(PW_LAN) && !/scrypt\$/.test(r.text), '设置密码响应不回显明文/哈希');
    ok((cfg.audit || []).some((a) => a.action === 'password_set'), '密码设置写入审计');

    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true } });
    ok(r.status === 200 && r.json.code === 0, '开启局域网 Web 访问成功', r.text.slice(0, 240));
    cfg = r.json.data || {};
    webPort = Number(cfg.port);
    ok(cfg.enabled === true && cfg.listening === true && cfg.runnable === true && webPort > 0, '监听已启动且端口有效', JSON.stringify({ e: cfg.enabled, l: cfg.listening, p: cfg.port }));
    ok(cfg.public_mode === false && cfg.public_url === '', '当前为局域网模式');
    ok(Array.isArray(cfg.lan_urls) && cfg.lan_urls.length === 0, '仅监听回环地址时不返回局域网访问地址');
    ok(typeof cfg.host_warning === 'string' && /回环|局域网/.test(cfg.host_warning), '局域网模式下监听回环地址会给出明确告警', cfg.host_warning);
    ok((cfg.audit || []).some((a) => a.action === 'enable' && a.port === webPort), '开启写入审计含实际端口');
    ok(!r.text.includes(PW_LAN) && !/scrypt\$|token_hash/.test(r.text), '开启响应不含密钥/哈希');
    const P = webPort;

    console.log('\n[E3] 局域网模式：匿名面 / 登录 / Cookie / CSRF / 权限矩阵');
    // 静态与匿名面
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/');
    ok(r.status === 200 && /<!DOCTYPE html>|<html/i.test(r.text), '匿名可打开 Web 登录页静态入口', r.status);
    ok(/default-src 'self'/.test(r.headers['content-security-policy'] || ''), 'Web 静态入口带 CSP');
    ok(r.headers['referrer-policy'] === 'no-referrer', 'Web 通道 Referrer-Policy 保持 no-referrer（不被基础安全头覆盖）', r.headers['referrer-policy'] || '(empty)');
    ok(r.headers['cross-origin-resource-policy'] === 'same-origin' && r.headers['cross-origin-opener-policy'] === 'same-origin', 'Web 响应带 CORP/COOP（本机回环上下文）');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/', { headers: { Host: `192.168.1.131:${P}` } });
    ok(r.status === 200 && r.headers['cross-origin-resource-policy'] === 'same-origin' && r.headers['cross-origin-opener-policy'] === undefined, '纯 HTTP 局域网 IP 不下发 COOP（浏览器会忽略并打 console error）', String(r.headers['cross-origin-opener-policy']));
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/', { headers: { Host: `192.168.1.131:${P}`, 'X-Forwarded-Proto': 'https' } });
    ok(r.status === 200 && r.headers['cross-origin-opener-policy'] === 'same-origin', '可信 HTTPS 反代上下文下发 COOP', String(r.headers['cross-origin-opener-policy']));
    ok(/noindex/i.test(r.headers['x-robots-tag'] || '') && r.headers['x-permitted-cross-domain-policies'] === 'none', 'Web 响应带禁止索引/跨域策略头');
    ok(r.headers['x-powered-by'] === undefined, '不暴露 X-Powered-By 框架指纹');
    for (const blocked of ['/app/pregnancyjournal/pair.html', '/app/pregnancyjournal/pair.js', '/app/pregnancyjournal/docs', '/app/pregnancyjournal/openapi.json', '/app/pregnancyjournal/redoc', '/app/pregnancyjournal/ws', '/app/pregnancyjournal/config']) {
      r = await httpReq(P, 'GET', blocked);
      ok(r.status === 404, `Web 端口屏蔽 ${blocked}`, r.status);
    }
    for (const blockedEq of ['/app/pregnancyjournal/pair%2ehtml', '/app/pregnancyjournal/%70air.html', '/app/pregnancyjournal/./pair.html', '/app/pregnancyjournal/%2e/pair.html', '/app/pregnancyjournal//pair.js', '/app/pregnancyjournal/docs%2f', '/app/pregnancyjournal/openapi%2ejson']) {
      r = await httpReq(P, 'GET', blockedEq);
      ok(r.status === 404, `Web 端口屏蔽等价路径 ${blockedEq}`, r.status);
    }
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/%zz');
    ok(r.status === 400, 'Web 端口畸形编码路径返回 400', r.status);
    for (const malformed of ['/app/pregnancyjournal/pair.html%2e', '/app/pregnancyjournal/config%2e', '/app/pregnancyjournal/pair.html%20', '/app/pregnancyjournal/pair.html::$DATA']) {
      r = await httpReq(P, 'GET', malformed);
      ok(r.status === 400, `Web 端口拒绝 Windows 等价畸形路径 ${malformed}`, r.status);
    }
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/pair');
    ok(r.status === 404, 'Web 端口屏蔽 /pair', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/');
    ok(r.status === 404, 'Web 端口静态路径拒绝 POST', r.status);

    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/health');
    ok(r.status === 200 && r.json && r.json.status === 'ok', 'Web 匿名健康检查可用', r.text.slice(0, 160));
    ok(r.json && !('pid' in r.json) && !('routes' in r.json) && !('memory' in r.json) && !('db' in r.json), '匿名 health 仅最小字段（无 pid/routes/memory/db）', Object.keys(r.json || {}).join(','));
    ok(!/D:\\|pregnancyjournal|\.db/.test(r.text), '匿名 health 不泄漏路径');

    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status');
    ok(r.status === 200 && r.json.data.channel === 'web' && r.json.data.authenticated === false, 'Web 匿名 status 返回未登录', r.text.slice(0, 200));
    ok(r.json.data.can_manage_web === false && r.json.data.csrf_token === null && r.json.data.is_admin === false, 'Web 匿名身份无管理权/无 CSRF');
    ok(/no-store/i.test(r.headers['cache-control'] || ''), 'status 响应 no-store');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/web-auth/disclaimer');
    ok(r.status === 200 && r.json.data && r.json.data.version === disclaimer.DISCLAIMER_VERSION && Array.isArray(r.json.data.sections), '免责声明公开全文可读', r.text.slice(0, 160));

    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies');
    ok(r.status === 401 && r.json.code === 401, '未登录访问业务 API 返回 401', r.status);
    r = await httpReq(P, 'OPTIONS', '/app/pregnancyjournal/api/v1/pregnancies');
    ok(r.status === 401, 'Web 匿名 OPTIONS 预检不再绕过鉴权返回通用 204', r.status);
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/web-access/config');
    ok(r.status === 401, '未登录访问 Web 管理 API 返回 401（不泄漏配置）', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/logout');
    ok(r.status === 401, '未登录 logout 返回 401', r.status);

    // 伪造网关/设备头
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Trim-Userid': '1', 'X-Trim-Isadmin': 'true', 'X-Trim-Username': 'admin' } });
    ok(r.status === 401, 'Web 端口伪造 X-Trim-* 网关头无效', r.status);
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { Authorization: 'Bearer pj_fake_token' } });
    ok(r.status === 401, 'Web 端口不接受设备令牌', r.status);

    // 登录来源校验 & 错误密码
    const lanOrigin = `http://127.0.0.1:${P}`;
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { Origin: 'http://evil.example' }, body: { password: PW_LAN } });
    ok(r.status === 403 && /来源/.test(r.json && r.json.message || ''), '登录拒绝跨源 Origin', r.text.slice(0, 160));
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { Origin: lanOrigin, 'Sec-Fetch-Site': 'cross-site' }, body: { password: PW_LAN } });
    ok(r.status === 403, '登录拒绝 Sec-Fetch-Site: cross-site', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { Origin: lanOrigin }, body: {} });
    ok(r.status === 400, '登录缺密码返回 400', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { Origin: lanOrigin }, body: { password: 'wrong-password' } });
    ok(r.status === 401 && /密码不正确/.test(r.json && r.json.message || ''), '错误密码返回 401', r.text.slice(0, 160));

    // 正常登录
    const login = async (password, extraHeaders = {}) => {
      const rr = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', {
        headers: { Origin: lanOrigin, 'Sec-Fetch-Site': 'same-origin', ...extraHeaders },
        body: { password },
      });
      const name = /__Host-pj_web_sid/.test((rr.headers['set-cookie'] || []).join(';')) ? '__Host-pj_web_sid' : 'pj_web_sid';
      const cookie = cookiePairFrom(rr, name);
      return { rr, cookie, name, csrf: rr.json && rr.json.data && rr.json.data.csrf_token, token: cookie ? cookie.slice(cookie.indexOf('=') + 1) : '' };
    };
    let L1 = await login(PW_LAN);
    r = L1.rr;
    ok(r.status === 200 && r.json.code === 0 && r.json.data.authenticated === true, '正确密码登录成功', r.text.slice(0, 200));
    ok(L1.name === 'pj_web_sid' && !!L1.cookie, 'LAN 登录下发 pj_web_sid Cookie', L1.name);
    ok(headerHas(r, 'pj_web_sid', /HttpOnly/i) && headerHas(r, 'pj_web_sid', /SameSite=Lax/i) && headerHas(r, 'pj_web_sid', /Path=\//i) && headerHas(r, 'pj_web_sid', /Max-Age=7776000/i) && !headerHas(r, 'pj_web_sid', /;\s*Secure/i), 'LAN Cookie 属性 HttpOnly/SameSite=Lax/Path=/Max-Age 且无 Secure');
    ok(typeof L1.csrf === 'string' && L1.csrf.length >= 32 && typeof r.json.data.session_id === 'string', '登录返回会话级 csrf_token 与 session_id');
    ok(!/scrypt\$|token_hash/.test(r.text) && r.text.indexOf(L1.token) === -1, '登录响应不回显密码哈希/会话令牌/令牌哈希');
    ok(r.json.data.status === undefined && !/trusted_proxies|login_fail|user_agent|audit-web-access/.test(r.text), '登录响应不泄漏管理状态/全部会话列表/审计记录（最小权限）', r.text.slice(0, 260));
    ok(/no-store/i.test(r.headers['cache-control'] || ''), '登录响应 no-store');
    const cookie1 = L1.cookie, csrf1 = L1.csrf, token1 = L1.token;
    auditSecrets = [...auditSecrets, { label: 'PW_LAN', buf: Buffer.from(PW_LAN) }, { label: 'cookie1', buf: Buffer.from(token1) }];

    // 已登录 status / health
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { cookie: cookie1 });
    if (process.env.PJ_WEB_DEBUG) console.log('DEBUG status:', r.status, 'cookie1=', cookie1.slice(0, 24), 'csrf1=', String(csrf1).slice(0, 8), r.text.slice(0, 320));
    ok(r.status === 200 && r.json.data.authenticated === true && r.json.data.csrf_token === csrf1, '已登录 status 返回当前会话 csrf');
    ok(r.json.data.can_manage_web === false && r.json.data.is_admin === false && r.json.data.username === '家庭访问', 'Web 会话非管理员/非网关管理');
    ok(JSON.stringify(r.json.data).indexOf(token1) === -1, 'status 不回显会话令牌');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/health', { cookie: cookie1 });
    ok(r.status === 200 && r.json.db && typeof r.json.db.ok === 'boolean', '已登录 Web health 返回脱敏 db 摘要', r.text.slice(0, 220));
    ok(!('pid' in r.json) && !('routes' in r.json) && !('memory' in r.json) && !/D:\\/.test(r.text), '已登录 Web health 不含进程/路径/内存');

    // 日常读取允许
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: cookie1 });
    ok(r.status === 200 && r.json && r.json.code === 0, 'Web 会话允许日常读取（/pregnancies）', r.text.slice(0, 200));
    ok(/no-store/i.test(r.headers['cache-control'] || ''), 'Web 会话日常 API 响应带 no-store（带网关前缀的路径也不漏缓存头）', r.headers['cache-control'] || '(empty)');

    // CSRF 与同源
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cookie1, headers: { Origin: lanOrigin }, body: {} });
    ok(r.status === 403 && /CSRF/.test(r.json && r.json.message || ''), '写请求缺 X-PJ-CSRF 被拒', r.text.slice(0, 160));
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cookie1, headers: { Origin: lanOrigin, 'X-PJ-CSRF': 'wrong' }, body: {} });
    ok(r.status === 403, '写请求错误 X-PJ-CSRF 被拒', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cookie1, headers: { Origin: 'http://evil.example', 'X-PJ-CSRF': csrf1 }, body: {} });
    ok(r.status === 403 && /来源/.test(r.json && r.json.message || ''), '写请求跨源 Origin 被拒（即使 CSRF 正确）', r.text.slice(0, 160));
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cookie1, headers: { Origin: lanOrigin, 'X-PJ-CSRF': csrf1 }, body: { pregnancy_id: 'not-exist-for-gate-test' } });
    ok(r.status === 200 && r.json && r.json.code === 1004, '同源 + 正确 CSRF 的日常写入通过安全闸门（业务校验先于缺数据返回 1004，而非 403）', r.text.slice(0, 200));

    // 权限矩阵实测（已登录 Web 会话）
    const blockedApis = [
      ['GET', '/api/v1/web-access/config'], ['POST', '/api/v1/web-access/config'],
      ['POST', '/api/v1/web-access/password'], ['POST', '/api/v1/web-access/sessions/revoke-all'],
      ['GET', '/api/v1/logs'], ['DELETE', '/api/v1/logs'], ['GET', '/api/v1/app-config'],
      ['POST', '/api/v1/app-config'], ['POST', '/api/v1/app-config/setup'],
      ['POST', '/api/v1/backup'], ['GET', '/api/v1/backup/schedule'], ['GET', '/api/v1/restore-code/status'],
      ['GET', '/api/v1/browse-dir'], ['POST', '/api/v1/trust-dir'], ['GET', '/api/v1/storage-info'],
      ['GET', '/api/v1/permission-status'], ['GET', '/api/v1/devices'], ['POST', '/api/v1/devices/pair-code'],
      ['GET', '/api/v1/sync/audit'], ['GET', '/api/v1/sync/state'], ['GET', '/api/v1/push/channels'],
      ['GET', '/api/v1/push/custom'], ['GET', '/api/v1/wecom/status'], ['GET', '/api/v1/feishu/config'],
      ['GET', '/api/v1/dingtalk/config'], ['GET', '/api/v1/bark/config'], ['POST', '/api/v1/uploads'],
      ['GET', '/api/v1/export/backups'], ['GET', '/api/v1/export/full'], ['POST', '/api/v1/export/full'],
      ['POST', '/api/v1/export/csv'], ['GET', '/api/v1/export/download-dir'],
      ['GET', '/api/v1/files/browse'], ['GET', '/api/v1/photos/nas/browse'], ['POST', '/api/v1/photos/from-nas'],
      ['POST', '/api/v1/checkups/abc/reports/from-nas'], ['POST', '/api/v1/restore-latest'],
    ];
    for (const [m, p] of blockedApis) {
      const rr = await httpReq(P, m, '/app/pregnancyjournal' + p, {
        cookie: cookie1, headers: { Origin: lanOrigin, 'X-PJ-CSRF': csrf1, 'Content-Type': 'application/json' },
        body: m === 'GET' || m === 'DELETE' ? undefined : {},
      });
      ok(rr.status === 403 && rr.json && rr.json.code === 403, `Web 会话被拒 ${m} ${p}`, rr.status + ' ' + rr.text.slice(0, 100));
    }
    ok(webPort > 0 && P > 0, 'Web 实际端口有效');
    // 页面级导出允许：用不存在孕期验证不是 403（可能 200 空 CSV 或 404/业务码）
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/export/csv?pregnancy_id=not-exist', { cookie: cookie1 });
    ok(r.status !== 403 && (r.status === 200 || r.status === 404 || (r.json && r.json.code !== 403)), 'Web 会话允许页面级 CSV 导出（不返回 403）', r.status + ' ' + r.text.slice(0, 140));
    ok(/no-store/i.test(r.headers['cache-control'] || ''), 'Web 会话页面级导出响应带 no-store（避免公网反代缓存导出数据）', r.headers['cache-control'] || '(empty)');

    // 伪造 X-Trim 头 + 会话：仍是 Web 身份，不能变管理员
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/logs', { cookie: cookie1, headers: { 'X-Trim-Userid': '1', 'X-Trim-Isadmin': 'true' } });
    ok(r.status === 403, '带伪造管理员头 + 有效 Web Cookie 访问 /logs 仍 403', r.status);

    // 会话列表与单会话踢出；登录轮换
    r = await httpReq(MAIN_PORT, 'GET', '/api/v1/web-access/config');
    cfg = r.json.data;
    ok(cfg.sessions_count === 1 && cfg.sessions.length === 1 && cfg.sessions[0].current === false, '网关管理员看到 1 个活跃 Web 会话', JSON.stringify(cfg.sessions));
    const sess1 = cfg.sessions[0];
    ok(sess1 && /^[0-9a-f]{8,32}$/.test(sess1.id) && typeof sess1.ip === 'string' && sess1.csrf === undefined && sess1.token_hash === undefined && sess1.token === undefined, '会话列表只暴露元数据（无 csrf/哈希/令牌）', JSON.stringify(sess1));
    ok(!r.text.includes(csrf1) && !r.text.includes(token1) && !r.text.includes(csrf1.slice(0, 12)), '网关状态响应不含任何会话 csrf/令牌');

    // 第二会话 + 用第一会话 token 配第二会话 csrf → 403
    const L2 = await login(PW_LAN);
    ok(L2.rr.status === 200 && L2.cookie !== cookie1 && L2.csrf !== csrf1, '第二次登录生成独立会话与 csrf');
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cookie1, headers: { Origin: lanOrigin, 'X-PJ-CSRF': L2.csrf }, body: {} });
    ok(r.status === 403, '跨会话 CSRF 令牌不通用（会话1 Cookie + 会话2 CSRF 被拒）', r.status);

    // 登录轮换：带着旧 cookie1 再登录应吊销旧会话
    const L3 = await login(PW_LAN, { Cookie: cookie1 });
    ok(L3.rr.status === 200 && L3.cookie !== cookie1, '带旧 Cookie 再登录换发新会话');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: cookie1 });
    ok(r.status === 401, '登录轮换后旧会话 Cookie 立即失效（业务接口 401）', r.status);
    ok(headerHas(r, 'pj_web_sid', /Max-Age=0/i), '无效 Cookie 的 401 响应带清除 Cookie');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { cookie: cookie1 });
    ok(r.status === 200 && r.json.data.authenticated === false, '旧会话查 status 返回 authenticated:false（前端回登录页）', r.status + ' ' + r.text.slice(0, 140));

    // 踢出 L3 与 L2
    r = await httpReq(MAIN_PORT, 'POST', `/api/v1/web-access/sessions/${L3.rr.json.data.session_id}/revoke`);
    ok(r.status === 200 && r.json.code === 0, '管理员踢出指定会话成功', r.text.slice(0, 160));
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: L3.cookie });
    ok(r.status === 401, '被踢出会话立刻失效（业务接口 401）');
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/sessions/not-a-session/revoke');
    ok(r.status === 400, '非法会话 id 拒绝', r.status);
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/sessions/deadbeef/revoke');
    ok(r.status === 404, '不存在的会话返回 404', r.status);
    r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/sessions/revoke-all');
    ok(r.status === 200 && r.json.code === 0 && r.json.data.sessions_count === 0, '管理员一键踢出全部会话', r.text.slice(0, 180));
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: L2.cookie });
    ok(r.status === 401, '全部踢出后旧会话失效（业务接口 401）');

    // 退出登录
    const L4 = await login(PW_LAN);
    ok(L4.rr.status === 200, '重新登录成功（准备测试退出）');
    auditSecrets.push({ label: 'cookie4', buf: Buffer.from(L4.token) });
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/logout', { cookie: L4.cookie, headers: { Origin: lanOrigin }, body: {} });
    ok(r.status === 403, '退出登录缺 CSRF 被拒', r.status);
    r = await httpReq(P, 'POST', '/app/pregnancyjournal/api/v1/web-auth/logout', { cookie: L4.cookie, headers: { Origin: lanOrigin, 'X-PJ-CSRF': L4.csrf }, body: {} });
    ok(r.status === 200 && r.json.data && r.json.data.logged_out === true, '携带 CSRF 退出登录成功', r.text.slice(0, 160));
    ok(headerHas(r, 'pj_web_sid', /Max-Age=0/i), '退出响应用 Max-Age=0 清除 Cookie');
    ok(headerHas(r, '__Host-pj_web_sid', /Max-Age=0/i), '退出响应同时清除 Secure 名 Cookie');
    r = await httpReq(P, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: L4.cookie });
    ok(r.status === 401, '退出后旧 Cookie 失效（业务接口 401）');

    console.log('\n[E3b] 会话持久化文件 / 无敏感明文泄漏');
    const sessFile = path.join(TMP, 'web-sessions.json');
    ok(fs.existsSync(sessFile), '登录后生成 web-sessions.json');
    let sf = fs.readFileSync(sessFile, 'utf8');
    ok(!sf.includes(token1) && !sf.includes(L4.token) && !sf.includes(PW_LAN) && !/scrypt\$/.test(sf), 'web-sessions.json 不含 Cookie 原文/密码/密码哈希（仅存 token 哈希）');
    let sj = null; try { sj = JSON.parse(sf); } catch (e) { /* ignore */ }
    ok(sj && sj.version === 1 && Array.isArray(sj.sessions), 'web-sessions.json 结构有效');
    if (fs.existsSync(path.join(TMP, 'audit-web-access.log'))) {
      const auditTxt = fs.readFileSync(path.join(TMP, 'audit-web-access.log'), 'utf8');
      ok(!auditTxt.includes(PW_LAN) && !auditTxt.includes(token1), '审计日志不含密码/Cookie 原文');
      const actions = auditTxt.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l).action; } catch (e) { return ''; } });
      for (const a of ['password_set', 'enable', 'login_success', 'login_fail', 'csrf_fail', 'kick', 'revoke_all', 'logout']) {
        ok(actions.includes(a), `审计记录包含动作 ${a}`);
      }
    } else ok(false, 'audit-web-access.log 应存在');

    // 会话跨重启持久化
    await stopServer(srv);
    const srv2 = await startServer(env, MAIN_PORT);
    try {
      r = await httpReq(MAIN_PORT, 'GET', '/api/v1/web-access/config');
      cfg = r.json && r.json.data || {};
      ok(cfg.enabled === true && cfg.listening === true && Number(cfg.port) > 0, '重启后按已保存开关自动恢复 Web 监听', JSON.stringify({ e: cfg.enabled, l: cfg.listening, p: cfg.port }));
      const P2 = Number(cfg.port);
      const L5 = await loginOn(P2, PW_LAN);
      ok(L5.rr.status === 200, '重启后原密码仍可登录（设置与哈希已持久化）', L5.rr.text.slice(0, 120));
      // 重启后之前保存的旧会话也应还在（如果有）：当前先验证新会话正常
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: L5.cookie });
      ok(r.status === 200, '重启后新会话可正常访问日常接口');
      // 改密使全部会话失效
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_PUB } });
      ok(r.status === 200 && r.json.code === 0 && r.json.data.password_public_grade === true, '改为 10 位以上强密码成功且达到公网强度', r.text.slice(0, 160));
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: L5.cookie });
      ok(r.status === 401, '改密后全部旧 Web 会话立即失效（业务接口 401）', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { Origin: `http://127.0.0.1:${P2}` }, body: { password: PW_LAN } });
      ok(r.status === 401, '改密后旧密码不能登录', r.status);
      const L6 = await loginOn(P2, PW_PUB);
      ok(L6.rr.status === 200 && L6.name === 'pj_web_sid', '改密后新密码登录成功');
      const cookie6 = L6.cookie, csrf6 = L6.csrf, token6 = L6.token;
      auditSecrets.push({ label: 'PW_PUB', buf: Buffer.from(PW_PUB) }, { label: 'cookie6', buf: Buffer.from(token6) });

      // 改密 / 登录竞态：旧密码的 scrypt 校验在途时管理员改密并吊销全部会话，
      // 旧密码登录绝不能在校验完成后又补发一个改密后仍有效的会话（两轮后密码回到 PW_PUB）。
      let curPw = PW_PUB;
      for (let i = 0; i < 2; i++) {
        const nextPw = i === 0 ? PW_LAN : PW_PUB;
        const changeP = httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/password', { body: { password: nextPw } });
        await sleep(25);
        const loginP = httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', {
          headers: { Origin: `http://127.0.0.1:${P2}`, 'Sec-Fetch-Site': 'same-origin' },
          body: { password: curPw },
        });
        const [chRes, lgRes] = await Promise.all([changeP, loginP]);
        ok(chRes.status === 200 && chRes.json && chRes.json.code === 0, `改密竞态第 ${i + 1} 轮：管理员改密成功`, chRes.status + ' ' + chRes.text.slice(0, 120));
        if (lgRes.status === 200) {
          const ck = cookiePairFrom(lgRes, 'pj_web_sid');
          const probe = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: ck });
          ok(probe.status === 401, `改密竞态第 ${i + 1} 轮：登录即使赶在改密前成功，最终也不能留下有效会话（被改密吊销）`, `login=200 probe=${probe.status}`);
        } else {
          ok(lgRes.status === 401, `改密竞态第 ${i + 1} 轮：改密在途时旧密码登录被拒（401）`, lgRes.status + ' ' + lgRes.text.slice(0, 120));
        }
        curPw = nextPw;
      }

      console.log('\n[E4] 公网反代模式：免责声明同意 / 强制 HTTPS / Secure Cookie / 配置 Origin');
      // 无免责声明确认 → 拒绝
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true, public_mode: true, public_origin: 'https://pj.example.com/' } });
      ok(r.status === 400 && /免责声明/.test(r.json && r.json.message || ''), '公网模式未确认免责声明被拒', r.text.slice(0, 160));
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true, public_mode: true, public_origin: 'http://pj.example.com/', disclaimer_accepted: true } });
      ok(r.status === 400 && /https/.test(r.json && r.json.message || ''), '公网模式拒绝 http 地址', r.text.slice(0, 160));
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true, public_mode: true, public_origin: 'https://pj.example.com/wrong/', disclaimer_accepted: true } });
      ok(r.status === 400 && /前缀/.test(r.json && r.json.message || ''), '公网模式拒绝非 /app/pregnancyjournal/ 前缀', r.text.slice(0, 160));
      // 开启公网（P2 是上次重启后的 Web 端口）
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true, public_mode: true, public_origin: 'https://pj.example.com/', disclaimer_accepted: true } });
      ok(r.status === 200 && r.json.code === 0, '确认免责声明后开启公网反代模式成功', r.text.slice(0, 200));
      cfg = r.json.data || {};
      ok(cfg.public_mode === true && cfg.public_url === 'https://pj.example.com/app/pregnancyjournal/', '公网地址已归一为 https://domain/app/pregnancyjournal/', cfg.public_url);
      ok(cfg.disclaimer_ack_ok === true && cfg.disclaimer_ack && cfg.disclaimer_ack.version === disclaimer.DISCLAIMER_VERSION, '记录免责声明的版本/时间/确认人', JSON.stringify(cfg.disclaimer_ack));
      ok(cfg.sessions_count === 0, '切换公网模式后旧会话全部清空');
      ok(cfg.host_warning === null, 'PJ_WEB_HOST=127.0.0.1 时无监听所有网卡的警告');

      // 切换模式后旧会话失效
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { cookie: cookie6, headers: { 'X-Forwarded-Proto': 'https' } });
      ok(r.status === 401, '模式切换后旧 LAN 会话在公网模式失效', r.status);

      // 公网模式非 HTTPS 强制
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status');
      ok(r.status === 403 && /HTTPS/.test(r.json && r.json.message || ''), '公网模式非 HTTPS API 请求 403', r.text.slice(0, 160));
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/');
      ok(r.status === 302 && String(r.headers.location || '') === 'https://pj.example.com/app/pregnancyjournal/', '公网模式非 HTTPS 页面跳转到公网地址', r.status + ' ' + r.headers.location);
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/health');
      ok(r.status === 200 && r.json.status, '公网模式非 HTTPS 仍保留最小 health 探活', r.status);
      r = await httpReq(P2, 'OPTIONS', '/app/pregnancyjournal/api/v1/web-auth/login');
      ok(r.status === 403 && /HTTPS/.test(r.json && r.json.message || ''), '公网模式非 HTTPS 的 OPTIONS 预检也被 HTTPS 强制拒绝（不再被通用 204 绕过）', r.status + ' ' + r.text.slice(0, 120));

      // HTTPS（可信代理 XFP）访问
      const pubHeaders = { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com' };
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/', { headers: { 'X-Forwarded-Proto': 'https' } });
      ok(r.status === 200 && r.text.length > 0, 'HTTPS 页面可访问');
      ok(/max-age=31536000/i.test(r.headers['strict-transport-security'] || ''), 'HTTPS 响应带 HSTS', r.headers['strict-transport-security']);
      ok(r.headers['x-powered-by'] === undefined && /noindex/i.test(r.headers['x-robots-tag'] || ''), '公网 HTTPS 响应无框架指纹且禁止索引');
      ok(/default-src 'self'/.test(r.headers['content-security-policy'] || ''), '公网 HTTPS 响应带 CSP');
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { headers: { 'X-Forwarded-Proto': 'https' } });
      ok(r.status === 200 && r.json.data.channel === 'web' && r.json.data.authenticated === false, 'HTTPS 匿名 status 正常');
      // 登录 Origin 必须严格匹配公网 origin
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://evil.example' }, body: { password: PW_PUB } });
      ok(r.status === 403 && /来源/.test(r.json && r.json.message || ''), '公网登录拒绝其他 Origin', r.text.slice(0, 160));
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'http://pj.example.com' }, body: { password: PW_PUB } });
      ok(r.status === 403, '公网登录拒绝 http Origin', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com:8443' }, body: { password: PW_PUB } });
      ok(r.status === 403, '公网登录拒绝端口不匹配 Origin', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin' }, body: { password: PW_PUB } });
      ok(r.status === 200 && r.json.code === 0, '公网 HTTPS + 正确 Origin 登录成功', r.text.slice(0, 180));
      const cname = cookiePairFrom(r, '__Host-pj_web_sid');
      ok(!!cname && cname.startsWith('__Host-pj_web_sid='), 'HTTPS 登录下发 __Host-pj_web_sid Cookie', cname.slice(0, 30));
      ok(headerHas(r, '__Host-pj_web_sid', /;\s*Secure/i) && headerHas(r, '__Host-pj_web_sid', /HttpOnly/i) && headerHas(r, '__Host-pj_web_sid', /SameSite=Lax/i) && headerHas(r, '__Host-pj_web_sid', /Path=\//i) && !/Domain=/i.test(setCookieList(r).join(';')), 'Secure Cookie 属性完整且无 Domain');
      ok(/;\s*Secure/i.test(setCookieList(r).join(';')) && /HttpOnly/i.test(setCookieList(r).join(';')), 'Secure Cookie 属性完整');
      const csrfP = r.json.data.csrf_token;
      const tokP = cname.slice(cname.indexOf('=') + 1);
      auditSecrets.push({ label: 'cookieP', buf: Buffer.from(tokP) });
      // 非 Secure 名字携带同一令牌应无效
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: 'pj_web_sid=' + tokP });
      ok(r.status === 401, '公网 HTTPS 不认非 __Host- 名称的旧 Cookie（业务接口 401）', r.status);
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cname });
      if (process.env.PJ_WEB_DEBUG) console.log('DEBUG pub status:', r.status, 'csrfP=', String(csrfP).slice(0, 8), r.text.slice(0, 360));
      ok(r.status === 200 && r.json.data.authenticated === true && r.json.data.csrf_token === csrfP, '公网 Secure Cookie 会话有效（status 识别登录态并返回同会话 csrf）', r.text.slice(0, 220));
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cname });
      ok(r.status === 200 && r.json && r.json.code === 0, '公网 Secure Cookie 可访问日常业务接口', r.status);
      // 公网写请求 Origin / CSRF
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cname, headers: { 'X-Forwarded-Proto': 'https', Origin: 'http://pj.example.com', 'X-PJ-CSRF': csrfP }, body: {} });
      ok(r.status === 403 && /来源/.test(r.json && r.json.message || ''), '公网写请求 http Origin 被拒', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cname, headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'cross-site', 'X-PJ-CSRF': csrfP }, body: {} });
      ok(r.status === 403, '公网写请求 Sec-Fetch-Site: cross-site 被拒', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/checklists/ensure-defaults', { cookie: cname, headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'X-PJ-CSRF': csrfP }, body: { pregnancy_id: 'not-exist-for-gate-test' } });
      ok(r.status === 200 && r.json && r.json.code === 1004, '公网 HTTPS 同源 + CSRF 日常写入通过安全闸门（业务校验返回 1004 而非 403）', r.text.slice(0, 140));
      r = await httpReq(P2, 'GET', '/app/pregnancyjournal/api/v1/web-access/config', { cookie: cname, headers: { 'X-Forwarded-Proto': 'https' } });
      ok(r.status === 403, '公网 Web 会话也不能访问 Web 管理配置', r.status);

      // 体积前置闸门
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'x'.repeat(5000) }) });
      ok(r.status === 413, 'Web 登录请求体超过 4KB 返回 413（未进鉴权）', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/daily-records', { headers: { 'X-Forwarded-Proto': 'https', 'Content-Type': 'application/json' }, body: JSON.stringify({ note: 'x'.repeat(20000) }) });
      ok(r.status === 413, 'Web 匿名业务 JSON 超过 16KB 返回 413', r.status);
      r = await httpReq(P2, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Content-Type': 'application/json' }, chunked: true, body: JSON.stringify({ password: PW_PUB }) });
      ok(r.status === 413, 'Web 登录 chunked JSON 请求被 413 拒绝', r.status);

      // WebSocket upgrade 必须直接断开
      const wsRes = await new Promise((resolve) => {
        const sock = net.connect({ host: '127.0.0.1', port: P2 }, () => {
          sock.write('GET /app/pregnancyjournal/ws HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n');
        });
        let buf = '';
        sock.on('data', (c) => { buf += c.toString(); });
        sock.on('close', () => resolve(buf));
        sock.on('error', () => resolve(buf));
        setTimeout(() => { try { sock.destroy(); } catch (e) { /* ignore */ } resolve(buf); }, 1500);
      });
      ok(!/101 Switching Protocols/i.test(wsRes), 'Web 端口拒绝 WebSocket upgrade（无 101）', wsRes.slice(0, 80));

      console.log('\n[E4b] 关闭开关 / 端口停止 / 会话失效');
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: false } });
      ok(r.status === 200 && r.json.code === 0 && r.json.data.enabled === false && r.json.data.listening === false, '关闭 Web 访问成功', r.text.slice(0, 180));
      ok(r.json.data.sessions_count === 0, '关闭后会话清空');
      await sleep(300);
      ok(await portClosed(P2), '关闭后 Web 端口停止监听（连接被拒）', P2);

      // 关闭状态下 Web 会话已失效：重新开启看旧 cookie 不行（公网模式需要免责声明已确认 + 公网密码）
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true, public_mode: true, public_origin: 'https://pj.example.com/', disclaimer_accepted: true } });
      ok(r.status === 200 && r.json.data && r.json.data.listening === true, '重新开启公网模式成功', r.text.slice(0, 160));
      const P3 = Number(r.json.data.port);
      r = await httpReq(P3, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cname });
      ok(r.status === 401, '关闭再开启后旧会话仍无效（业务接口 401）', r.status);
      ok(r.json && r.json.data === null && /请先登录/.test(r.json.message || ''), '失效会话返回 401 提示重新登录', r.text.slice(0, 120));
      r = await httpReq(P3, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cname });
      ok(r.status === 200 && r.json.data.authenticated === false && r.json.data.csrf_token === null, '旧会话查 status 为未登录（不再泄露 csrf）', r.status + ' ' + r.text.slice(0, 160));

      console.log('\n[E5] 数据库恢复后 Web 会话失效且服务稳定');
      // 以新密码登录拿到有效会话
      let rp = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin' }, body: { password: PW_PUB } });
      ok(rp.status === 200, '恢复前公网登录成功', rp.text.slice(0, 140));
      const cRestore = cookiePairFrom(rp, '__Host-pj_web_sid');
      // 设置恢复码
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/restore-code', { body: { code: '739251' } });
      ok(r.json && r.json.code === 0, '测试前设置恢复码成功', r.text.slice(0, 160));
      // 创建备份
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/backup', { body: {} });
      ok(r.status === 200 && r.json && r.json.code === 0, '创建全量备份成功', r.text.slice(0, 180));
      // 恢复最新备份
      r = await httpReq(MAIN_PORT, 'POST', '/api/v1/restore-latest', { body: { restore_code: '739251' } });
      ok(r.status === 200 && r.json && r.json.code === 0, '一键恢复备份成功', r.text.slice(0, 200));
      // 恢复后原 Web 会话必须失效
      r = await httpReq(P3, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cRestore });
      ok(r.status === 401, '数据库恢复后原 Web 会话失效（业务接口 401，需重新登录）', r.status);
      r = await httpReq(P3, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cRestore });
      ok(r.status === 200 && r.json.data.authenticated === false, '数据库恢复后 status 返回未登录状态', r.status + ' ' + r.text.slice(0, 140));
      // Web 监听仍然可用（恢复后 reconcile），且新登录可用
      let relog = null;
      for (let i = 0; i < 10; i++) {
        relog = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin' }, body: { password: PW_PUB } });
        if (relog.status === 200) break;
        await sleep(300);
      }
      ok(relog && relog.status === 200, '恢复后 Web 端口仍可重新登录', relog && relog.text.slice(0, 160));
      r = await httpReq(MAIN_PORT, 'GET', '/api/health');
      ok(r.json && r.json.status === 'ok', '恢复后主服务健康检查 ok', r.text.slice(0, 160));

      console.log('\n[E6] 登录失败限流（单 IP / 全局）');
      // 单 IP 5 次失败锁定（用 XFF 模拟独立客户端，避免污染其他用例）
      const bad = 'WrongPass#2026';
      let r429 = null;
      for (let i = 1; i <= 5; i++) {
        r = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.50' }, body: { password: bad } });
        if (i < 5) ok(r.status === 401, `单 IP 第 ${i} 次错误密码返回 401`, r.status);
        else { r429 = r; ok(r.status === 429, '单 IP 第 5 次失败触发 429', r.status + ' ' + r.text.slice(0, 120)); }
      }
      ok(r429 && r429.headers['retry-after'] && Number(r429.headers['retry-after']) > 0, '429 带 Retry-After', r429 && r429.headers['retry-after']);
      r = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.50' }, body: { password: PW_PUB } });
      ok(r.status === 429, '被锁 IP 即使密码正确也被 429', r.status);
      r = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.51' }, body: { password: PW_PUB } });
      ok(r.status === 200, '其他 IP 不受单 IP 锁影响（可正常登录）', r.status);
      const cLast = cookiePairFrom(r, '__Host-pj_web_sid');

      // 登录 scrypt 并发槽位：同 IP 8 个并发正确密码登录，最多 2 个进入校验，其余立即 429（防止并发绕过失败计数）
      const burst = await Promise.all(Array.from({ length: 8 }, () => httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', {
        headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.60' },
        body: { password: PW_PUB },
      })));
      const burst200 = burst.filter((x) => x.status === 200).length;
      const burst429 = burst.filter((x) => x.status === 429);
      ok(burst200 >= 1 && burst200 <= 2 && burst429.length === 8 - burst200 && burst.every((x) => x.status === 200 || x.status === 429), '并发登录受 scrypt 槽位闸门限制（最多 2 个成功，其余 429）', JSON.stringify(burst.map((x) => x.status)));
      ok(burst429.length > 0 && burst429.every((x) => String(x.headers['retry-after']) === '1' && x.json && x.json.data && x.json.data.retry_after_s === 1 && /过于频繁/.test(x.json.message || '')), '并发闸门 429 带 Retry-After: 1 与 retry_after_s: 1 及可读提示', burst429[0] && (burst429[0].headers['retry-after'] + ' ' + burst429[0].text.slice(0, 140)));
      r = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.61' }, body: { password: PW_PUB } });
      ok(r.status === 200, '并发闸门槽位全部释放后新 IP 登录正常（不残留占用）', r.status + ' ' + r.text.slice(0, 120));

      // 全局 30 次失败锁：换 6 个 IP，每个 5 次，累计 30 次；第 30 次后全局锁 5 分钟
      let last = null;
      for (let g = 0; g < 6; g++) {
        const ip = `198.51.100.${10 + g}`;
        for (let k = 0; k < 5; k++) {
          last = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': ip }, body: { password: bad } });
        }
        if (last.status === 429 && g < 5) {
          // 单IP锁只影响自己；如果提前出现全局锁会因为同一 IP 第 5 次本来也 429，不能区分，继续用下一个 IP
        }
      }
      // 第 30 次失败刚好触发全局锁；换一个全新 IP 且用正确密码应被全局 429
      r = await httpReq(P3, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', { headers: { 'X-Forwarded-Proto': 'https', Origin: 'https://pj.example.com', 'Sec-Fetch-Site': 'same-origin', 'X-Forwarded-For': '203.0.113.99' }, body: { password: PW_PUB } });
      ok(r.status === 429 && /分钟后再试/.test(r.json && r.json.message || ''), '全局失败达到 30 次后新 IP + 正确密码也被 429 锁定', r.status + ' ' + r.text.slice(0, 120));
      ok(r.headers['retry-after'] && Number(r.headers['retry-after']) > 0, '全局锁定响应带 Retry-After', r.headers['retry-after']);
      // 已登录会话不受登录限流影响
      r = await httpReq(P3, 'GET', '/app/pregnancyjournal/api/v1/pregnancies', { headers: { 'X-Forwarded-Proto': 'https' }, cookie: cLast });
      ok(r.status === 200, '登录限流不影响既有已登录会话的日常访问', r.status);
    } finally {
      await stopServer(srv2);
    }

    console.log('\n[E7] 敏感信息全盘扫描（日志/审计/DB/会话文件不得含明文密码与 Cookie 原文）');
    const pairs = auditSecrets.filter((n) => n.buf && n.buf.length > 0).map((n) => [n.label, n.buf]);
    pairs.push(['csrf1', Buffer.from(csrf1)], ['token1', Buffer.from(token1)]);
    const hits = scanFiles(TMP, pairs);
    ok(hits.length === 0, '临时数据目录全部文件扫描：无明文密码/Cookie 原文/CSRF 泄漏', JSON.stringify(hits.slice(0, 8)));
  } catch (e) {
    ok(false, 'E2E 主流程未捕获异常', e && e.stack || e);
  } finally {
    await stopServer(srv);
  }

  // ======================================================================
  // E8. 端口被占用：监听失败必须回滚设置、返回 409/1004，且不拖垮主服务
  // ======================================================================
  console.log('\n[E8] 端口占用稳定性（独立实例）');
  {
    const occPort = await freePort();
    const occ = net.createServer();
    await new Promise((res, rej) => { occ.once('error', rej); occ.listen(occPort, '127.0.0.1', res); });
    const FPORT = await freePort();
    const envFail = makeEnv(TMP_FAIL, FPORT, String(occPort));
    let srvFail = await startServer(envFail, FPORT);
    try {
      let r = await httpReq(FPORT, 'POST', '/api/v1/web-access/password', { body: { password: PW_LAN } });
      ok(r.status === 200, '端口占用实例：设置密码成功');
      r = await httpReq(FPORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true } });
      ok(r.status === 409 && r.json && r.json.code === 1004 && /占用|失败/.test(r.json.message || ''), '端口被占：开启返回 409/1004 且说明原因', r.status + ' ' + r.text.slice(0, 200));
      r = await httpReq(FPORT, 'GET', '/api/v1/web-access/config');
      const fc = r.json && r.json.data || {};
      ok(fc.enabled === false && fc.listening === false, '端口被占失败后配置已回滚为关闭', JSON.stringify({ e: fc.enabled, l: fc.listening, err: fc.last_error }));
      ok(!!fc.last_error, '记录 last_error 便于管理员排查', fc.last_error);
      r = await httpReq(FPORT, 'GET', '/api/health');
      ok(r.status === 200 && r.json && r.json.status === 'ok', '监听失败不影响主网关健康');
      // 释放占用后再开应成功
      await new Promise((res) => occ.close(res));
      r = await httpReq(FPORT, 'POST', '/api/v1/web-access/config', { body: { enabled: true } });
      ok(r.status === 200 && r.json.code === 0 && r.json.data.listening === true, '端口释放后重试开启成功', r.text.slice(0, 160));
      const okPort = Number(r.json.data.port);
      r = await httpReq(okPort, 'GET', '/app/pregnancyjournal/api/v1/web-auth/status');
      ok(r.status === 200 && r.json.data.channel === 'web', '重试开启后的 Web 端口可访问');
    } catch (e) {
      ok(false, 'E8 端口占用测试异常', e && e.stack || e);
    } finally {
      try { occ.close(); } catch (e) { /* ignore */ }
      await stopServer(srvFail);
    }
  }

  // ======================================================================
  // F. 前端静态契约 + PWA
  // ======================================================================
  console.log('\n[F] 前端静态契约 / PWA manifest 与图标');
  {
    const read = (rel) => fs.readFileSync(path.join(ENV.REPO, rel), 'utf8');
    const settings = read('frontend/src/views/SettingsView.vue');
    const networkView = read('frontend/src/views/SettingsNetworkView.vue');
    const routerTs = read('frontend/src/router/index.ts');
    const card = read('frontend/src/components/web/WebAccessCard.vue');
    const loginView = read('frontend/src/views/WebLoginView.vue');
    const appVue = read('frontend/src/App.vue');
    const clientTs = read('frontend/src/api/client.ts');
    const indexHtml = read('frontend/index.html');
    const serverSrc = read('app/server/node/server.js');
    const prefixAt = serverSrc.indexOf("const GW_PREFIX = '/app/pregnancyjournal'");
    const cacheAt = serverSrc.indexOf("app.use('/api/', (req, res, next) => {");
    ok(prefixAt > 0 && cacheAt > prefixAt && serverSrc.slice(cacheAt, cacheAt + 500).includes("no-store, no-cache, must-revalidate, proxy-revalidate"), 'server.js 将 API no-store 中间件挂在网关前缀剥离之后（带 /app/pregnancyjournal 前缀的 Web/网关请求也命中缓存头）');
    ok(/if \(!res\.getHeader\('Referrer-Policy'\)\) res\.setHeader\('Referrer-Policy', 'same-origin'\)/.test(serverSrc), 'server.js 基础 Referrer-Policy 仅在未设置时兜底，不覆盖 Web 通道的 no-referrer');
    ok(/if \(req\.method !== 'OPTIONS' \|\| req\._webChannel\) return next\(\)/.test(serverSrc), 'server.js 通用 OPTIONS 预检不再绕过 Web 通道闸门（公网 HTTPS/鉴权生效）');
    const webAuthSrc = read('app/server/node/routes/web-auth.js');
    ok(/getPasswordRevision\(\)/.test(webAuthSrc) && /freshSetting/.test(webAuthSrc) && /state_changed/.test(webAuthSrc) && /isSameOriginRequest\(req, freshSetting\)/.test(webAuthSrc), '登录 scrypt 完成后重读设置/密码修订指纹并重校验 Origin/HTTPS，堵住改密在途补发旧密码会话');
    const webAccessRouteSrc = read('app/server/node/routes/web-access.js');
    ok(/if \(nextEnabled\) return \{ error: \{ status: 400/.test(webAccessRouteSrc) && /nextOrigin = '';/.test(webAccessRouteSrc), '关闭 Web 访问时不再被历史损坏的公网地址卡死（仍会清理坏值）');
    const gateSrc = read('app/server/node/middleware/web-gate.js');
    ok(/normalizePublicOrigin\(setting\.public_origin\)/.test(gateSrc) && !/setting\.public_origin\.startsWith\('https:\/\/'\) \? setting\.public_origin : '\/'/.test(gateSrc), '公网模式 HTTP 跳转只用校验通过的归一地址，配置损坏不会跳回 / 死循环');
    ok(/退出登录失败，请检查网络后重试/.test(settings) && /if \(!webAuthState\.authenticated\) return/.test(settings), 'SettingsView 退出登录失败保留登录态并提示，不出现「假退出后刷新又自动登录」');
    const webAccessSvcSrc = read('app/server/node/services/web-access.js');
    ok(/function getPasswordRevision\(\)/.test(webAccessSvcSrc) && /const ownTx = !db\.inTransaction\(\)/.test(webAccessSvcSrc) && /db\.rollbackTransaction\(\)/.test(webAccessSvcSrc), '密码哈希与强度标记/更新时间同事务写入，失败整体回滚；提供不泄露原文的密码修订指纹');
    const saveDbAt = webAccessSvcSrc.indexOf('db.saveDb();', webAccessSvcSrc.indexOf('async function setPassword'));
    const revokeAt = webAccessSvcSrc.indexOf("revokeAllSessions('password_changed'", webAccessSvcSrc.indexOf('async function setPassword'));
    ok(saveDbAt > 0 && revokeAt > saveDbAt, '改密在吊销会话/返回成功前同步落盘，进程随后被强杀也不会回退成旧密码');
    ok(/if \(!fileRev \|\| !curRev \|\| fileRev !== curRev\)/.test(webAccessSvcSrc), '会话文件缺少密码修订指纹也一律作废（阻断旧格式/伪造会话文件回滚）');
    const cfgSaveAt = webAccessRouteSrc.indexOf('db.saveDb();', webAccessRouteSrc.indexOf('webAccess.writeSetting(next);'));
    ok(cfgSaveAt > 0 && /try \{ webAccess\.writeSetting\(prev\); db\.saveDb\(\); \}/.test(webAccessRouteSrc), 'Web 访问开关/模式/公网地址配置返回前同步落盘，监听失败回滚也同步落盘');
    ok(/if \(!prev\.enabled \|\| modeChanged \|\| originChanged\)/.test(webAccessRouteSrc), '从关闭状态重新开启 Web 访问也会清空遗留会话');
    ok(/WebAccessCard/.test(networkView) && /settings-web-access-section/.test(networkView), '设置二级页挂载 WebAccessCard 且仅管理端显示');
    ok(/settings-network-entry/.test(settings) && /\/settings\/network/.test(settings), 'SettingsView 主页面提供组网与 Web 访问二级页入口');
    ok(/settings\/network/.test(routerTs) && /SettingsNetworkView/.test(routerTs), '路由注册 /settings/network 设置二级页');
    ok(/isWebSession/.test(networkView) && /settings-network-web-limited/.test(networkView), 'Web 会话直达设置二级页显示受限提示且不请求管理员接口');
    ok(/手机客户端/.test(networkView) && /AuditCard/.test(networkView) && /ConflictResolveDialog/.test(networkView), '设置二级页收拢手机配对、同步冲突与数据对账');
    const devicesTs = read('frontend/src/api/devices.ts');
    ok(/@\/api\/devices/.test(networkView) && /devicesApi/.test(networkView), '设置二级页通过 devices API 读取手机通道与设备');
    ok(/['"]\/devices['"]/.test(devicesTs) && /\/devices\/channel/.test(devicesTs) && /\/devices\/pair-code/.test(devicesTs) && /revoke-all/.test(devicesTs), 'devices API 覆盖通道状态、配对码与设备撤销接口');
    ok(/settings-network-overview/.test(networkView) && /mobile-status-badge/.test(networkView) && /mobile-addresses/.test(networkView), '设置二级页展示连接状态总览、手机通道状态与局域网/组网地址');
    ok(/mobile-devices/.test(networkView) && /mobile-generate-code/.test(networkView) && /mobile-revoke-device/.test(networkView), '设置二级页支持查看已配对设备、生成配对码与撤销设备');
    ok(/visibilitychange/.test(networkView) && /mobile-error|mobile-status-error/.test(networkView) && /mobile-devices-error/.test(networkView), '设置二级页支持回到页面自动刷新与状态读取失败重试');
    ok(/status-change/.test(card) && /defineExpose/.test(card) && /status-change/.test(networkView), 'WebAccessCard 向二级页同步只读状态并支持外部刷新');
    const clipboardTs = read('frontend/src/utils/clipboard.ts');
    ok(/copyTextToClipboard/.test(clipboardTs) && /execCommand\('copy'\)/.test(clipboardTs), '共享复制工具包含 Clipboard API 超时兜底 + execCommand 回落');
    ok(/utils\/clipboard/.test(networkView) && /utils\/clipboard/.test(card) && !/function copyText\(/.test(networkView), '设置二级页与 Web 访问卡共用复制工具（不重复实现）');
    ok(/parseServerTime/.test(networkView) && /parseServerTime/.test(card) && !/new Date\(normalized\)/.test(networkView), '设备与 Web 会话时间统一走 parseServerTime（CS-15）');
    ok(/conflictError/.test(networkView) && /读取失败/.test(networkView), '同步冲突读取失败如实展示读取失败，不伪装成无待处理');
    ok(/:show-refresh="false"/.test(networkView) && /showRefresh/.test(card) && /props\.showRefresh/.test(card), '二级页不再显示 Web 卡内重复刷新按钮（统一走顶栏刷新）');
    ok(/devicesError/.test(networkView) && /v-else-if="!devicesLoaded"/.test(networkView) && /deviceLabel/.test(networkView), '设备读取失败隐藏过期行并支持重试，同名设备补尾号区分');
    ok(/mobileError/.test(networkView) && /v-else-if="!channel"/.test(networkView) && /mobile-status-loading/.test(networkView), '手机通道读取失败隐藏旧详情并展示错误/加载状态');
    ok(/v-else-if="!loaded"/.test(card) && /web-access-retry/.test(card) && !/v-else-if="!loaded"[\s\S]{0,400}web-access-save/.test(card), 'Web 配置首次读取失败只显示错误重试，不展示默认配置表单');
    ok(/revoked === false/.test(networkView) && /revoked_at: revokedAt/.test(networkView), '撤销成功后本地先标记已撤销，避免静默刷新失败残留旧设备行');
    const conflictBadgeShows = networkView.match(/:show="conflictCount > 0[^"]*"/g) || [];
    ok(conflictBadgeShows.length === 2 && conflictBadgeShows.every(s => s.includes('!conflictError')), '冲突读取失败时两处冲突按钮徽标都不展示过期数量');
    ok(/syncChannelDeviceCount/.test(networkView) && /device_count: devices\.value\.filter/.test(networkView) && !/if \(!silent\) \{\s*mobileError\.value = ''/.test(networkView) && /重试中…/.test(networkView), '撤销后本地同步通道设备数；重试期间保留错误态并显示重试中，不提前露出旧通道');
    // ---- 第五轮打磨：静默刷新清错 / 概览读取失败优先 / 竞态防护 / 免责声明门禁 ----
    ok(/if \(webStatusError\.value\) return '读取失败'/.test(networkView) && /if \(webStatusError\.value\) return 'danger'/.test(networkView), 'Web 概览读取失败优先于旧快照，且状态色为 danger');
    ok(/loaded\.value = true\s*\/\/[^\n]*\n\s*error\.value = ''/.test(card), 'Web 配置静默刷新成功后清除上一次读取失败的错误提示');
    ok(/if \(webStatusError\.value\) return '读取失败'/.test(networkView) && !/if \(!webStatus\.value\) return webStatusError\.value/.test(networkView), 'Web 概览不再只在无快照时才显示读取失败');
    ok(/let conflictReqSeq = 0/.test(networkView) && !/async function refreshConflictCount\(\): Promise<void> \{\s*conflictError\.value = false/.test(networkView) && /conflictError\.value = false\s*\n/.test(networkView), '冲突重试期间不提前清错误态（成功后才清），并带请求序号防乱序覆盖');
    ok(/let mobileEpoch = 0/.test(networkView) && /let mobileReqSeq = 0/.test(networkView) && /mobileInFlight && mobileInFlight\.epoch === mobileEpoch/.test(networkView) && (networkView.match(/mobileEpoch\+\+/g) || []).length >= 4 && (networkView.match(/void refreshMobile\(true\)/g) || []).length >= 2 && /if \(epoch !== mobileEpoch \|\| seq !== mobileReqSeq\) return/.test(networkView) && /if \(seq === mobileReqSeq\)/.test(networkView) && /mobileInFlight = \{ epoch, seq, promise: run \}/.test(networkView), '撤销开始/成功都作废旧读取并立即发起新读取，失败时重建读取，旧请求收尾不误清新加载态');
    ok(/let readSeq = 0/.test(card) && /let loadPromiseSeq = -1/.test(card) && /if \(loadPromise && loadPromiseSeq === readSeq\) return loadPromise/.test(card) && /let writeEpoch = 0/.test(card) && (card.match(/beginWrite\(\)/g) || []).length >= 6 && (card.match(/endWrite\(\)/g) || []).length >= 6 && /epochAtStart !== writeEpoch/.test(card) && /waitForWrites\(\)/.test(card) && /!loaded\.value \|\| !isFormDirty\(\)/.test(card) && /baselineMode = mode\.value/.test(card) && /baselineOrigin = originInput\.value/.test(card), 'Web 配置读写并发受代次保护：失效旧 Promise 不复用、写入期间旧快照丢弃后重读、刷新不覆盖未保存编辑');
    ok(/canAcceptDisclaimer/.test(card) && /:disabled="!canAcceptDisclaimer \|\| saving"/.test(card) && /:disabled="!canAcceptDisclaimer \|\| !disclaimerChecked \|\| saving"/.test(card) && /if \(!canAcceptDisclaimer\.value \|\| !disclaimerChecked\.value\) return/.test(card), '免责声明正文未加载成功时禁止勾选与提交同意（不可绕过）');
    ok(/web-access-disclaimer-retry/.test(card) && /web-access-disclaimer-error/.test(card) && /web-access-disclaimer-save-error/.test(card) && /web-access-disclaimer-gate-hint/.test(card), '免责声明加载失败可重试，保存失败在弹窗内展示错误');
    ok(/const msg = e\?\.message \|\| '开启失败，请稍后重试'\s*\n\s*\/\/[^\n]*\n\s*error\.value = msg\s*\n\s*disclaimerSaveError\.value = msg/.test(card) && !/关闭弹窗把错误展示在卡片上/.test(card), '公网开启失败保留弹窗与已勾选状态，允许原地重试');
    ok(/function publicOriginError\(raw: string\): string/.test(card) && /只接受 https:\/\/ 地址/.test(card) && /const originErr = publicOriginError\(originInput\.value\)[\s\S]{0,160}const needAccept/.test(card), '公网地址格式在弹免责声明前本地预校验（与后端同口径）');
    ok(/copyUrl\(cfg\.public_url \|\| cfg\.url_hint\)/.test(card) && /const fallback = cfg\.value\.public_mode\s*\n\s*\? \(cfg\.value\.public_url \|\| cfg\.value\.url_hint\)/.test(card), '公网访问入口复制在 public_url 缺失时回落到 url_hint');
    ok(/disclaimerPaused: cfg\.value\.enabled && cfg\.value\.public_mode && !cfg\.value\.disclaimer_ack_ok/.test(card) && /已暂停（待确认）/.test(card) && /if \(s\.disclaimerPaused\) return '已暂停（待确认）'/.test(networkView), '免责声明待重新确认导致暂停时，卡片徽标与概览如实显示已暂停（待确认）');
    ok(/\.mobile-actions\s*\{\s*flex-direction: column;/.test(networkView) && /\.mobile-actions :deep\(\.n-button\)\s*\{\s*width: 100%;/.test(networkView), '窄屏下手机区块操作按钮纵向铺满，避免挤压换行');
    ok(/onModalKeydown/.test(card) && /e\.key === 'Escape'/.test(card) && /document\.addEventListener\('keydown', onModalKeydown\)/.test(card) && /removeEventListener\('keydown', onModalKeydown\)/.test(card), '免责声明弹窗支持 Esc 关闭并在卸载时移除监听');
    ok(/disclaimerReqVer/.test(card) && /verStale/.test(card) && /disclaimerChecked\.value = false[\s\S]{0,160}loadDisclaimerDoc\(\)/.test(card) && /doc\.version !== wantVer/.test(card), '免责声明版本变化时旧正文、旧勾选与在途旧请求失效并重取，接口正文版本不一致时 fail-closed');
    ok(/访问密码至少需要 8 位/.test(card) && /!requirePublicPassword\.value && !pwChecks\.value\.lan/.test(card), '局域网密码不足 8 位在发请求前本地拦下');
    ok(/devicesApi/.test(networkView) && /if \(isWebSession\.value\) return/.test(networkView) && !/pair-code/.test(settings), '设置二级页新增手机管理能力仍受 Web 会话限制保护');
    ok(/isWebSession/.test(settings) && /settings-web-limited-note/.test(settings), 'SettingsView 对 Web 会话显示受限提示');
    ok(/settings-disclaimer-open/.test(settings) && /settings-web-logout/.test(settings), 'SettingsView 提供免责声明入口与退出家庭访问');
    ok(/!isWebSession/.test(settings) && /备份/.test(settings), 'SettingsView 维护区（备份/恢复/推送/日志）按 !isWebSession 隐藏');
    const albumView = read('frontend/src/views/AlbumView.vue');
    const checkupView = read('frontend/src/views/CheckupScheduleView.vue');
    const dashboardView = read('frontend/src/views/DashboardView.vue');
    ok(/webAuthState/.test(albumView) && /isWebSession/.test(albumView) && /v-if="!isWebSession" class="nas-pick-row"/.test(albumView) && /if \(isWebSession\.value \|\| uploading\.value\) return/.test(albumView) && /if \(isWebSession\.value\) \{\s*nasEntries\.value = \[\]/.test(albumView) && /if \(isWebSession\.value\) \{ message\.warning\('家庭 Web 访问不支持从 NAS 导入/.test(albumView), '相册对 Web 会话隐藏「从 NAS 选择」，打开/浏览/导入函数也有程序化 Web 守卫（对应服务端 /photos/nas* 403）');
    ok(/webAuthState/.test(checkupView) && /isWebSession/.test(checkupView) && /v-if="!isWebSession" class="upload-link nas-upload"/.test(checkupView), '产检报告主按钮对 Web 会话隐藏「NAS选择」（对应服务端 /files/browse 与 from-nas 403）');
    ok(/<span v-if="!isWebSession" class="sub-item-nas-btn"/.test(checkupView) && (checkupView.match(/if \(isWebSession\.value\) return/g) || []).length >= 3 && /if \(isWebSession\.value\) \{\s*nasEntries\.value = \[\]/.test(checkupView), '产检子项行 NAS 图标对 Web 会话隐藏，子项/主入口/文件选择/目录浏览均有程序化 Web 守卫');
    const photoRoute = read('app/server/node/routes/photo.js');
    const checkupRoute = read('app/server/node/routes/checkup.js');
    ok(/req\._webChannel \? 'private, no-store' : 'private, max-age=86400'/.test(photoRoute) && /req\._webChannel \? 'private, no-store' : 'no-cache'/.test(photoRoute) && /req\._webChannel \? 'private, no-store' : 'private, max-age=3600'/.test(checkupRoute), 'Web 会话照片原图/缩略图与产检报告均不落浏览器缓存（踢出/改密后不可从缓存继续看），网关/桌面端保持原策略');
    ok(/AbortController/.test(loginView) && /登录请求超时/.test(loginView) && /signal: controller\?\.signal/.test(loginView), 'Web 登录请求带 20 秒超时中止，网络卡住不会永久停留在提交中');
    ok(/web-login-disclaimer-retry/.test(loginView) && /onModalKeydown/.test(loginView) && /e\.key === 'Escape'/.test(loginView) && /if \(seq !== disclaimerSeq\) return/.test(loginView), '登录页免责声明读取失败可重试、支持 Esc 关闭且并发读取不被旧响应覆盖');
    const disclaimerUtil = read('frontend/src/utils/web-disclaimer.ts');
    ok(/AbortController/.test(disclaimerUtil) && /读取免责声明超时/.test(disclaimerUtil) && /signal: controller\?\.signal/.test(disclaimerUtil), '免责声明读取带 15 秒超时中止并返回可读错误供重试');
    const webAuthUtil = read('frontend/src/utils/web-auth.ts');
    ok(/AbortController/.test(webAuthUtil) && /检查访问状态超时/.test(webAuthUtil) && /signal: controller\?\.signal/.test(webAuthUtil) && /clearCsrfToken\(\)/.test(webAuthUtil), '启动/重试的 Web 状态检查带 15 秒超时中止，网络失败时清除 CSRF 暂存');
    ok(/webAuthState/.test(dashboardView) && /webAuthState\.channel !== 'web'/.test(dashboardView), '看板对 Web 会话隐藏「推送消息」（对应服务端 /push 403）');
    for (const kw of ['web-access-mode-lan', 'web-access-mode-public', 'web-access-origin-input', 'web-access-password-input', 'web-access-disclaimer-check', 'web-access-sessions-list', 'web-access-revoke-all', 'web-access-lan-url', 'web-access-pw-toggle', 'web-access-pw-checks', 'web-access-reack-warning']) {
      ok(card.includes(kw), `WebAccessCard 含关键交互 ${kw}`);
    }
    ok(/lan_urls/.test(card) && /public_mode: requirePublicPassword\.value/.test(card), 'WebAccessCard 使用真实局域网地址并按选中模式传公网密码强度意图');
    ok(/https:\/\//.test(card) && /免责声明/.test(card), 'WebAccessCard 提示 https 公网地址并含免责声明确认流程');
    for (const kw of ['web-login-password', 'web-login-submit', 'web-login-disclaimer-open', 'web-login-error', 'web-login-notice', 'web-login-retry-countdown', 'web-login-caps']) {
      ok(loginView.includes(kw), `WebLoginView 含关键交互 ${kw}`);
    }
    ok(/retry-after/.test(loginView) && /startRetryCountdown/.test(loginView) && /getModifierState/.test(loginView), 'WebLoginView 支持 429 倒计时与 Caps Lock 提示');
    ok(/refreshWebAuthStatus/.test(appVue) && /WebLoginView/.test(appVue) && /pj-web-auth-expired/.test(appVue), 'App.vue 启动查询 Web 状态/未登录渲染登录页/监听过期事件');
    ok(/X-PJ-CSRF/.test(clientTs) || /X-Pj-Csrf/i.test(clientTs), 'api/client.ts 写请求附加会话级 CSRF 请求头');
    ok(/web-auth\/status/.test(clientTs) && /expireWebAuthSession/.test(clientTs), 'api/client.ts 401 时通知 Web 会话过期');
    ok(/manifest\.webmanifest/.test(indexHtml) && /theme-color/.test(indexHtml) && /apple-touch-icon/.test(indexHtml), 'index.html 接入 manifest/theme-color/apple-touch-icon');
    const man = JSON.parse(read('frontend/public/manifest.webmanifest'));
    ok(man.name && man.short_name && man.start_url === '/app/pregnancyjournal/' && man.scope === '/app/pregnancyjournal/' && man.display === 'standalone', 'manifest 基本字段正确（start_url/scope/display）');
    ok(Array.isArray(man.icons) && man.icons.length >= 3 && man.icons.some((i) => i.purpose === 'maskable'), 'manifest 含 192/512/maskable 图标');
    for (const ic of man.icons) {
      const p = path.join(ENV.REPO, 'frontend/public', ic.src);
      ok(fs.existsSync(p) && fs.statSync(p).size > 500, `manifest 图标存在：${ic.src} (${fs.existsSync(p) ? fs.statSync(p).size : 0} bytes)`);
    }
    ok(fs.existsSync(path.join(ENV.REPO, 'frontend/public/icons/icon-180.png')), 'apple-touch-icon 180 存在');
    // 无 Service Worker（轻量 PWA 不做离线数据缓存）
    ok(!/serviceWorker\.register/.test(indexHtml) && !fs.existsSync(path.join(ENV.REPO, 'frontend/public/sw.js')), '轻量 PWA 不注册 Service Worker / 不缓存离线数据');
    // ---- 0.0.41 审查补丁：监听启停竞态 / 幽灵端口 / 文案一致 ----
    const channelSrc = read('app/server/node/services/web-channel.js');
    ok(/_closeServerQuietly/.test(channelSrc)
      && /srv\.listen\(port, host, \(\) => \{\s*if \(_srv !== srv\) \{[\s\S]{0,280}_closeServerQuietly\(srv\);/.test(channelSrc),
      'Web 通道 listen 迟到回调会关闭新 Server（防已关闭却仍在监听的幽灵端口）');
    ok(/srv\.on\('error', \(e\) => \{[\s\S]{0,360}if \(_srv !== srv\)[\s\S]{0,180}return;[\s\S]{0,140}const msg =/.test(channelSrc),
      'Web 通道旧 Server 迟到 error 在写 last_error/审计前被拦截');
    ok(loginView.includes('设置 → 组网与 Web 访问') && !loginView.includes('设置 → Web 访问')
      && channelSrc.includes('设置 → 组网与 Web 访问') && !channelSrc.includes('设置 → Web 访问'),
      'Web 登录页与启动日志的设置路径统一为「设置 → 组网与 Web 访问」');
    ok(card.includes('proxy_set_header Host $host;') && read('docs/v0.0.41-web-access.md').includes('proxy_set_header Host $host;'),
      'Web 设置卡片反代示例与文档一致带上 proxy_set_header Host $host');
    ok(read('frontend/public/pair.html').includes('设置 → 组网与 Web 访问')
      && read('wizard/install').includes('设置 → 组网与 Web 访问')
      && read('docs/mobile-sync-protocol.md').includes('设置 → 组网与 Web 访问'),
      '配对页/安装向导/协议文档同步二级页入口名称');
  }

  console.log(`\n===== 汇总：${PASS} 通过 / ${FAIL} 失败 =====`);
  if (FAIL > 0) {
    console.log('失败清单：');
    for (const f of FAILURES) console.log('  - ' + f);
    process.exit(1);
  }
})();

// 在 E3 重启后（端口变化）登录辅助
async function loginOn(port, password) {
  const rr = await httpReq(port, 'POST', '/app/pregnancyjournal/api/v1/web-auth/login', {
    headers: { Origin: `http://127.0.0.1:${port}`, 'Sec-Fetch-Site': 'same-origin' },
    body: { password },
  });
  const cookie = cookiePairFrom(rr, 'pj_web_sid');
  return { rr, cookie, name: cookie ? 'pj_web_sid' : '', csrf: rr.json && rr.json.data && rr.json.data.csrf_token, token: cookie ? cookie.slice(cookie.indexOf('=') + 1) : '' };
}