/**
 * WebSocket 硬化：upgrade / message 两条「不经过 Express」的用户输入通道
 *
 * 【守什么】2026-12-06 实测的三种打法，任一种都能让**整台应用退出**：
 *   1. `GET http://[::1 HTTP/1.1` + Upgrade 头 ⇒ `new URL()` 抛 TypeError。
 *      server.js 的 uncaughtException 会「补落盘后 process.exit(1)」；
 *   2. 非 WS 路径的 upgrade ⇒ 原来直接 `return`，没有第二个 upgrade 监听者，
 *      socket 永久挂住，攒够就是 fd 耗尽；
 *   3. 已连上的客户端发 4 字节 `null` ⇒ `JSON.parse('null')` 合法、payload=null，
 *      读 `.type` 抛 TypeError，同样打进全局异常处理器。
 * 这三条都是 EventEmitter 回调里的同步抛错，Express 的 error handler 一个都拦不住。
 *
 * 用法：node tools/verify/probe_websocket_hardening.js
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
const WS_SRC = path.join(NODE_DIR, 'websocket.js');
const WS_LIB = require(path.join(NODE_DIR, 'node_modules/ws'));
const T = path.join(os.tmpdir(), 'pj-ws-hardening');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENV = {
  ...process.env,
  LOG_DIR: path.join(T, 'logs'),
  LOG_LEVEL: 'WARN',
  DATA_DIR: T,
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
};

/** 子进程模式：起一个只挂了 websocket.js 的最小 HTTP Server，端口由 listen(0) 决定。 */
function serve() {
  const httpServer = http.createServer((q, r) => r.end('ok'));
  const { attachWebSocketServer } = require(WS_SRC);
  attachWebSocketServer(httpServer, '/ws');
  httpServer.listen(0, '127.0.0.1', () => console.log('PORT=' + httpServer.address().port));
  process.on('SIGTERM', () => { try { httpServer.close(); } catch (_) {} process.exit(0); });
}

function startServer(mode) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [__filename, 'server'], {
      env: { ...ENV, APP_MODE: mode }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let buf = '', done = false, stderr = '';
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.stdout.on('data', (d) => {
      buf += d.toString();
      const m = buf.match(/PORT=(\d+)/);
      if (m && !done) { done = true; resolve({ child, port: Number(m[1]) }); }
    });
    child.on('exit', (c) => { if (!done) { done = true; reject(new Error(`子进程退出 ${c}: ${stderr.slice(-400)}`)); } });
    setTimeout(() => { if (!done) { done = true; reject(new Error('服务启动超时: ' + stderr.slice(-400))); } }, 10000);
  });
}

function stopServer(s) {
  if (!s || !s.child) return;
  try { s.child.kill('SIGTERM'); } catch (_) {}
  setTimeout(() => { try { s.child.kill('SIGKILL'); } catch (_) {} }, 500).unref();
}

/** 裸 TCP 发一个 upgrade 请求，看响应首行与 socket 是否真的被关掉。 */
function rawUpgrade(port, target, headers = {}) {
  return new Promise((resolve) => {
    const c = net.connect(port, '127.0.0.1', () => {
      const extra = Object.entries(headers).map(([k, v]) => `${k}: ${v}\r\n`).join('');
      c.write(`${target}\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n`
        + 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n'
        + extra + '\r\n');
    });
    let data = '', done = false;
    const finish = (r) => { if (!done) { done = true; try { c.destroy(); } catch (_) {} resolve({ data, ...r }); } };
    c.on('data', (d) => { data += d.toString(); });
    c.on('close', () => finish({ closed: true }));
    c.on('error', (e) => finish({ closed: false, err: e.code }));
    setTimeout(() => finish({ closed: false, timeout: true }), 2500).unref();
  });
}

/** 真 WS 客户端：握手 → 收 hello → 逐条发测试报文 → 收集回复。 */
function wsSession(port, qs, messages, ms = 900) {
  return new Promise((resolve) => {
    const c = new WS_LIB(`ws://127.0.0.1:${port}${qs}`);
    const got = [];
    c.on('message', (d) => got.push(d.toString()));
    c.on('open', () => messages.forEach((m) => { try { c.send(m); } catch (_) {} }));
    c.on('error', () => {});
    setTimeout(() => { try { c.terminate(); } catch (_) {} resolve(got); }, ms).unref();
  });
}

function httpAlive(port) {
  return new Promise((resolve) => {
    const r = http.get({ host: '127.0.0.1', port, path: '/', timeout: 2500 }, (res) => {
      res.resume(); res.on('end', () => resolve(res.statusCode === 200));
    });
    r.on('timeout', () => { r.destroy(); resolve(false); });
    r.on('error', () => resolve(false));
  });
}

// ---------------- 静态契约 + 反例注入（铁律 #11） ----------------
const MUST = [
  ['no-url-guard', "      let url;\n      try { url = new URL(request.url, 'http://localhost'); }",
    'upgrade 目标解析必须自带 try/catch'],
  ['no-reject-helper', 'function rejectUpgrade(socket, status)', '统一回 HTTP 再关 socket 的辅助函数'],
  ['no-bad-url-400', "return rejectUpgrade(socket, '400 Bad Request');\n      }", '畸形目标回 400'],
  ['no-close-other-path', "return rejectUpgrade(socket, '404 Not Found');", '非 WS 路径必须关 socket'],
  ['no-close-auth', "return rejectUpgrade(socket, '401 Unauthorized');", 'fnos 拒绝连接必须关 socket'],
  ['no-upgrade-catch', "log.warn('WebSocket', `upgrade 处理异常：${e.message}`);", 'upgrade 处理器整体兜底'],
  ['no-null-message-guard', "if (!payload || typeof payload !== 'object')", 'JSON.parse 得 null/标量要降成 raw'],
  ['no-message-catch', "log.warn('WebSocket', `消息处理异常 [${id}] ${e.message}`);", 'message 回调整体兜底'],
  ['no-type-whitelist', 'const type = ALLOWED_TYPES.has(rawType) ? rawType : \'main\';', '通道类型白名单归一'],
  ['no-heartbeat-guard', '// 定时器回调必须自保：抛出即 uncaughtException → process.exit(1)', '心跳定时器自保'],
];

function audit(src) {
  return MUST.filter(([, needle]) => !src.includes(needle)).map(([code]) => code);
}

function staticChecks() {
  const src = fs.readFileSync(WS_SRC, 'utf8');
  console.log('— 静态契约 —');
  const codes = audit(src);
  check('合规源码静态审计无红', codes.length === 0, codes.join(','));
  check('maxPayload 上限仍在（1MB）', /maxPayload:\s*1\s*\*\s*1024\s*\*\s*1024/.test(src));
  check('两条网关路径都认', /url\.pathname !== '\/ws' && url\.pathname !== '\/app\/pregnancyjournal\/ws'/.test(src));
  for (const [code, needle, why] of MUST) {
    const broken = src.replace(needle, '');
    check(`[自检] 反例「${why}」注入锚点命中`, broken !== src);
    check(`[反例] ${why} ⇒ ${code}`, broken !== src && audit(broken).includes(code), audit(broken).join(','));
  }
}

async function run() {
  staticChecks();
  fs.mkdirSync(T, { recursive: true });
  console.log('\n— dev 模式：畸形 upgrade / 非 WS 路径 / 报文 —');
  const dev = await startServer('dev');
  try {
    const bad = await rawUpgrade(dev.port, 'GET http://[::1 HTTP/1.1');
    check('畸形 upgrade 返回 400', /^HTTP\/1\.1 400 Bad Request/.test(bad.data), JSON.stringify(bad.data.slice(0, 80)));
    check('畸形 upgrade socket 被关闭（不泄漏 fd）', bad.closed === true, JSON.stringify(bad));
    check('畸形 upgrade 后进程存活', await httpAlive(dev.port));

    const other = await rawUpgrade(dev.port, 'GET /other HTTP/1.1');
    check('非 WS 路径返回 404', /^HTTP\/1\.1 404 Not Found/.test(other.data), JSON.stringify(other.data.slice(0, 80)));
    check('非 WS 路径 socket 被关闭', other.closed === true, JSON.stringify(other));

    // 连发 20 个非 WS upgrade，全部要被关；留一个不关就是 fd 泄漏
    const many = await Promise.all(Array.from({ length: 20 }, () => rawUpgrade(dev.port, 'GET /nope HTTP/1.1')));
    check('20 个非 WS upgrade 全部关闭且带 404',
      many.every((r) => r.closed && /404 Not Found/.test(r.data)),
      String(many.filter((r) => !r.closed).length) + ' 个未关闭');
    check('批量 upgrade 后进程仍存活', await httpAlive(dev.port));

    const got = await wsSession(dev.port, '/ws?type=main', [
      'null', '0', '"abc"', 'true', '{bad json', '{"type":"ping"}', '{"action":"ping"}',
    ]);
    let hello = null;
    try { hello = JSON.parse(got[0] || '{}'); } catch (_) {}
    check('正常握手收到 hello', hello && hello.type === 'hello' && hello.app === 'pregnancyjournal', got[0]);
    const pongs = got.filter((m) => { try { return JSON.parse(m).type === 'pong'; } catch (_) { return false; } });
    check('两种 ping 形态各回一个 pong', pongs.length === 2, String(pongs.length));
    check('null / 数字 / 字符串 / 坏 JSON 之后进程仍存活', await httpAlive(dev.port));
    const devStderr = '';
    check('以上报文没有触发 uncaughtException（进程活着即证）', await httpAlive(dev.port), devStderr);

    const prefixed = await rawUpgrade(dev.port, 'GET /app/pregnancyjournal/ws?type=timer HTTP/1.1');
    check('网关前缀路径进入握手（101）', /^HTTP\/1\.1 101/.test(prefixed.data), JSON.stringify(prefixed.data.slice(0, 80)));
  } finally { stopServer(dev); }

  console.log('\n— fnos 模式：无身份拒绝 / 有身份放行 —');
  const fnos = await startServer('fnos');
  try {
    const noAuth = await rawUpgrade(fnos.port, 'GET /ws HTTP/1.1');
    check('缺 X-Trim-Userid ⇒ 401', /^HTTP\/1\.1 401 Unauthorized/.test(noAuth.data), JSON.stringify(noAuth.data.slice(0, 80)));
    check('401 的 socket 也被关闭', noAuth.closed === true, JSON.stringify(noAuth));
    const withAuth = await rawUpgrade(fnos.port, 'GET /ws HTTP/1.1', { 'X-Trim-Userid': '9' });
    check('带网关身份 ⇒ 101 握手', /^HTTP\/1\.1 101/.test(withAuth.data), JSON.stringify(withAuth.data.slice(0, 80)));
    check('fnos 模式全程进程存活', await httpAlive(fnos.port));
  } finally { stopServer(fnos); }
  await sleep(200);
}

(async () => {
  if (process.argv[2] === 'server') { serve(); return; }
  await run();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
