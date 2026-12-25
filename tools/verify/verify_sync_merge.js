/**
 * 增量同步（手机端数据合并）端到端回归
 *
 * 【为什么必须有这套】
 * 这段代码是"手机离线记录 → 联网回传"的唯一入口，出错的样子都很安静：
 *   · 幂等坏了 ⇒ 地铁里重发 5 次，库里 5 条同样的体重；
 *   · 冲突判定坏了 ⇒ 家人刚改的那笔被静默覆盖，谁也不知道；
 *   · 删除留痕坏了 ⇒ 网页上删掉的记录在手机上一直显示，改了再推回来就"复活"；
 *   · 恢复后没换代次 ⇒ 手机拿着旧游标，永远补不齐恢复丢掉的记录。
 * 这些都不是崩溃，而是**错得很像正常**，所以要用真进程 + 真请求验一遍。
 *
 * 【怎么跑】独立数据目录 + 独立命名管道（模拟飞牛网关）+ 独立设备端口 + 独立服务进程。
 * ⚠️ 绝不在本进程里 require 服务端 db.js：那会和跑着的应用共用同一个 sqlite 文件。
 * ⚠️ 端口不要写死：先向系统要一个空闲端口，再交给服务进程。
 *
 * 跑法：node verify_sync_merge.js
 */
'use strict';

const { spawn, spawnSync } = require('child_process');
const http = require('http');
const net = require('net');
const dgram = require('dgram');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { SERVER_DIR } = require('./_env');
const DATA_DIR = path.join(os.tmpdir(), `pj-sync-suite-${process.pid}`);
const PIPE = process.platform === 'win32'
  ? `\\\\.\\pipe\\pj-sync-suite-${process.pid}`
  : path.join(os.tmpdir(), `pj-sync-suite-${process.pid}.sock`);

let pass = 0;
let fail = 0;
const lines = [];
function ok(name, cond, extra) {
  if (cond) { pass++; lines.push(`  ✔ ${name}`); }
  else { fail++; lines.push(`  ✘ ${name}${extra === undefined ? '' : ' —— ' + JSON.stringify(extra)}`); }
}

function httpReq(opts, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      let buf = '';
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(buf); } catch (e) { /* 非 JSON 原样返回 */ }
        resolve({ status: res.statusCode, body: json, raw: buf, hdr: res.headers });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

/** 模拟飞牛统一网关（Unix socket + X-Trim-* 头）；opts.headers 可追加 Origin/Host/Sec-Fetch-Site 等 */
const gw = (base, method, p, body, opts) => httpReq({
  socketPath: PIPE,
  path: `${base}${p}`,
  method,
  headers: Object.assign({
    'content-type': 'application/json',
    'x-trim-userid': '1000', 'x-trim-isadmin': 'true', 'x-trim-username': 'admin',
  }, (opts && opts.headers) || {}),
}, body);

/** 模拟自建 App（独立端口 + 设备令牌 + 请求签名） */
let signKey = null; // 配对响应里拿到，之后每个请求都要用它算 HMAC

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/**
 * 照着 services/device-sign.js 的签名串算一份签名。
 * 这里刻意**不复用服务端模块**：套件要与客户端同一个视角，抄错了就该红。
 */
function makeSign(method, fullPath, bodyStr, opts) {
  const ts = String(opts && opts.ts !== undefined ? opts.ts : Math.floor(Date.now() / 1000));
  const nonce = (opts && opts.nonce) || crypto.randomBytes(16).toString('hex');
  // opts.digest：multipart 上传用（`multipart:<长度>:<文件 sha256>`），其它情况按 body 字节算
  const digest = (opts && opts.digest) || sha256Hex(Buffer.from(bodyStr || '', 'utf8'));
  const text = `${ts}\n${nonce}\n${method.toUpperCase()}\n${fullPath}\n${digest}`;
  const sign = crypto.createHmac('sha256', signKey).update(text).digest('hex');
  return { ts, nonce, sign: (opts && opts.badSign) ? sign.replace(/^./, (c) => (c === '0' ? '1' : '0')) : sign };
}

/** 发原始字节（multipart 用），返回结构与 httpReq 一致 */
function rawReq(opts, buf) {
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      let s = '';
      res.on('data', (d) => { s += d; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(s); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, body: json, raw: s });
      });
    });
    req.on('error', reject);
    if (buf) req.write(buf);
    req.end();
  });
}

/** 拼一个单文件 multipart 请求体 */
function buildMultipart(fields, fileField, filename, mime, bytes) {
  const boundary = '----pj' + crypto.randomBytes(8).toString('hex');
  const parts = [];
  for (const [k, v] of Object.entries(fields || {})) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`, 'utf8'));
  }
  parts.push(Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\n`
    + `Content-Type: ${mime}\r\n\r\n`, 'utf8'));
  parts.push(bytes);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'));
  return { boundary, body: Buffer.concat(parts) };
}

/**
 * 以设备身份上传一个文件。
 * @param {{declaredSha?:string|null, signWithSha?:boolean, fields?:object}} o
 *   declaredSha  实际写进 X-PJ-File-Sha256 的值（null = 完全不带头）
 *   signWithSha  false ⇒ 签名串里不含 sha（模拟"头改了但签名没重算"）
 */
function devUpload(port, p, filename, mime, bytes, token, o) {
  const opt = o || {};
  const mp = buildMultipart(opt.fields, 'file', filename, mime, bytes);
  const fullPath = `/api/v1${p}`;
  const realSha = sha256Hex(bytes);
  const declared = opt.declaredSha === null ? null : (opt.declaredSha || realSha);
  const digestSha = opt.signWithSha === false ? '' : (declared || '');
  const s = makeSign('POST', fullPath, '', { digest: `multipart:${mp.body.length}:${digestSha}` });
  const headers = {
    'content-type': `multipart/form-data; boundary=${mp.boundary}`,
    'content-length': String(mp.body.length),
    authorization: `Bearer ${token}`,
    'x-pj-ts': String(s.ts), 'x-pj-nonce': s.nonce, 'x-pj-sign': s.sign,
  };
  if (declared) headers['x-pj-file-sha256'] = declared;
  return rawReq({ host: '127.0.0.1', port, path: fullPath, method: 'POST', headers }, mp.body);
}

const dev = (port, method, p, body, token, opts) => {
  const fullPath = `/api/v1${p}`;
  const payload = body ? JSON.stringify(body) : '';
  const headers = Object.assign({ 'content-type': 'application/json' }, token ? { authorization: `Bearer ${token}` } : {});
  if (token && signKey && !(opts && opts.noSign)) {
    const s = makeSign(method, fullPath, payload, opts);
    headers['x-pj-ts'] = String(s.ts);
    headers['x-pj-nonce'] = s.nonce;
    headers['x-pj-sign'] = s.sign;
  }
  // opts.host：失败限流是按来源 IP 记的，测封禁时要换一个 127/8 里的地址，
  // 别把主流程那条 127.0.0.1 一起封掉（Windows 上 127.0.0.0/8 全在 loopback）。
  const host = (opts && opts.host) || '127.0.0.1';
  return httpReq({ host, port, path: fullPath, method, headers }, body);
};

/** 分块上传：发一块原始字节（PUT /uploads/:id?offset=N，content-type: application/octet-stream） */
function devChunk(port, uploadId, offset, buf, token) {
  const fullPath = `/api/v1/uploads/${uploadId}?offset=${offset}`;
  const s = makeSign('PUT', fullPath, '', { digest: sha256Hex(buf) });
  return rawReq({
    host: '127.0.0.1', port, path: fullPath, method: 'PUT',
    headers: {
      'content-type': 'application/octet-stream',
      'content-length': String(buf.length),
      authorization: `Bearer ${token}`,
      'x-pj-ts': String(s.ts), 'x-pj-nonce': s.nonce, 'x-pj-sign': s.sign,
    },
  }, buf);
}

/** 分块收尾：带 X-PJ-Staged-Upload 调原来的上传接口（业务字段放 JSON 体，文件不重传） */
function devStaged(port, p, uploadId, token, body) {
  const fullPath = `/api/v1${p}`;
  const payload = body ? JSON.stringify(body) : '';
  const s = makeSign('POST', fullPath, payload);
  return rawReq({
    host: '127.0.0.1', port, path: fullPath, method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'x-pj-ts': String(s.ts), 'x-pj-nonce': s.nonce, 'x-pj-sign': s.sign,
      'x-pj-staged-upload': uploadId,
    },
  }, payload ? Buffer.from(payload, 'utf8') : null);
}

/** 按设备通道读回一个文件的原始字节（GET /photos/:id/file，签名覆盖空体） */
function devGetBytes(port, p, token) {
  const fullPath = `/api/v1${p}`;
  const s = makeSign('GET', fullPath, '');
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: fullPath, method: 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        'x-pj-ts': String(s.ts), 'x-pj-nonce': s.nonce, 'x-pj-sign': s.sign,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

/** 带自定义请求头的签名 GET，拿回原始字节 + 响应头（测 API 响应压缩用；不解压，调用方自己 gunzip） */
function devRawBuf(port, p, token, extraHeaders) {
  const fullPath = `/api/v1${p}`;
  const s = makeSign('GET', fullPath, '');
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port, path: fullPath, method: 'GET',
      headers: Object.assign({
        authorization: `Bearer ${token}`,
        'x-pj-ts': String(s.ts), 'x-pj-nonce': s.nonce, 'x-pj-sign': s.sign,
      }, extraHeaders || {}),
    }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, bytes: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const p = srv.address().port;
      srv.close(() => resolve(p));
    });
  });
}

// 局域网自动发现走的是 UDP，端口要单独准备一个。
// ⚠️ 这里**不**用 dgram 试占再释放来"找空闲端口"：Windows 上这么做过之后，
//    服务端再按 0.0.0.0 绑同一端口不报错，却收不到发往 127.0.0.1 的包
//    （现象是"服务端说在监听、探测却没回音"，本次真踩了一遍）。
//    改为从 TCP 空闲端口推一个邻近的 UDP 端口：TCP 占用不影响 UDP，干净。
function freeUdpPortNear(tcpPort) {
  const p = Number(tcpPort) + 1;
  return p > 65000 ? Number(tcpPort) - 1000 : p;
}

/**
 * 在同一个 UDP 端口上发一句探询，等回包。
 * 注意：必须绑定在 0.0.0.0 之外的本机地址才能收到单播回包，
 * 这里绑 127.0.0.1 —— 服务端的来源判定把它算作 loopback（允许），
 * 正好也验证了「本机/内网能发现，公网不能」里的前半段。
 */
function udpProbe(port, payload, waitMs) {
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    let done = false;
    let timer = null;
    let beat = null;
    const finish = (val) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      if (beat) clearInterval(beat);
      try { s.close(); } catch (e) { /* ignore */ }
      resolve(val);
    };
    s.on('message', (msg) => {
      let parsed = null;
      try { parsed = JSON.parse(msg.toString('utf8')); } catch (e) { parsed = null; }
      finish({ got: true, raw: msg.toString('utf8'), json: parsed });
    });
    s.on('error', () => finish({ got: false }));
    s.bind(0, '127.0.0.1', () => {
      const buf = Buffer.from(payload, 'utf8');
      const shoot = () => { try { s.send(buf, port, '127.0.0.1'); } catch (e) { /* ignore */ } };
      shoot();
      // 反复发：UDP 没有"连上"的概念，第一包正好赶上服务端还没 bind 就会丢，
      // 客户端真实的做法也是隔一会儿再喊一声。只发一次会让这条用例偶发假红。
      beat = setInterval(shoot, 250);
    });
    timer = setTimeout(() => finish({ got: false }), waitMs || 600);
  });
}

async function waitUp(base) {
  for (let i = 0; i < 120; i++) {
    try {
      const r = await gw(base, 'GET', '/api/health');
      if (r.body) return true;
    } catch (e) { /* 还没起来 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

(async () => {
  // ---------- 地址清单的纯函数（不需要起服务） ----------
  // 排序错了的表现很隐蔽：手机在家却先连一个连不通的网段，每次都白等一次超时，
  // 用户只会觉得"这个 App 很慢"，不会想到是地址顺序。
  const lanInfo = require(path.join(SERVER_DIR, 'services', 'lan-info.js'));
  const ordered = lanInfo.orderForSource(['10.1.1.5', '192.168.9.7'], '192.168.9.20');
  ok('同网段地址排到最前', ordered[0] === '192.168.9.7', ordered);
  const untouched = lanInfo.orderForSource(['10.1.1.5', '192.168.9.7'], '100.64.7.5');
  ok('组网来源时不乱排（没有同段就不动）', untouched[0] === '10.1.1.5', untouched);
  ok('来源分类：内网 → lan', lanInfo.preferredForSource('192.168.1.190') === 'lan');
  ok('来源分类：组网 → tailnet', lanInfo.preferredForSource('100.64.7.5') === 'tailnet');
  ok('来源分类：公网 → null', lanInfo.preferredForSource('125.84.148.81') === null);
  ok('来源分类：169.254 自编地址不给默认路线（null）', lanInfo.preferredForSource('169.254.3.3') === null);
  const snap = lanInfo.snapshot();
  // 169.254/16 是"没拿到 DHCP 时系统自己编的地址"，推给手机只会让它去连一个谁都不在的网段
  ok('地址清单里没有 169.254 自编地址', !snap.lan.some((ip) => ip.startsWith('169.254.')), snap.lan);
  // 开发机上这条会真咬人：VMware 的 VMnet1/VMnet8 是 192.168.x，以前按"名字以 vmnet 开头"
  // 匹配漏掉了它们，手机拿着 192.168.116.1 去连，每次都白等几秒。现在改成"名字里含"。
  ok('地址清单里没有 VMware 虚拟网段', !snap.lan.some((ip) => /^192\.168\.(116|95)\./.test(ip)), snap.lan);

  // ---------- 组网地址（100.64/10）不能按网卡名被过滤掉（P3-20） ----------
  // 2026-12-21：VIRTUAL_NAME 含 `tailscale`，而 Tailscale 的隧道网卡本身就叫 tailscale0（Linux）
  // / Tailscale（Windows）。以前过滤条件套在循环最外层 ⇒ tailnet 恒为 []：配对响应、/sync/state
  // 的 endpoints、UDP 发现都发不出 100.x，安卓 Endpoints.absorb 永远学不到 tailnetBase。
  // 用网卡桩重建模块来钉：同一份逻辑在开发机（可能没装 Tailscale）也能红。
  {
    const realIfaces = os.networkInterfaces;
    const lanInfoPath = require.resolve(path.join(SERVER_DIR, 'services', 'lan-info.js'));
    // snapshot() 是惰性取网卡（调用时才 os.networkInterfaces()），所以桩要在 fn 执行期间一直挂着，
    // 不能 require 完就还原 —— 否则测到的是本机真实网卡，断言看着绿其实没验证到桩。
    const withIfaces = (ifaces, fn) => {
      os.networkInterfaces = () => ifaces;
      delete require.cache[lanInfoPath];
      try {
        return fn(require(lanInfoPath));
      } finally {
        os.networkInterfaces = realIfaces;
        delete require.cache[lanInfoPath];
      }
    };
    try {
      const u = withIfaces({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        eth0: [{ address: '192.168.1.131', family: 'IPv4', internal: false }],
        docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
        'VMware Network Adapter VMnet8': [{ address: '192.168.116.1', family: 'IPv4', internal: false }],
        tailscale0: [{ address: '100.64.9.91', family: 'IPv4', internal: false }],
      }, (m) => m.urls(7801, '192.168.1.190'));
      ok('组网地址进 tailnet（Linux tailscale0 不被网卡名过滤掉）',
        u.tailnet.includes('http://100.64.9.91:7801'), u);
      ok('tailnet 里没有局域网/虚拟网卡地址',
        !u.tailnet.some((x) => /192\.168\.|172\.17\./.test(x)), u.tailnet);
      ok('lan 仍排除容器/虚拟网卡，只留真实内网',
        u.lan.length === 1 && u.lan[0] === 'http://192.168.1.131:7801', u.lan);

      // P3-109：VIRTUAL_NAME 里 `\bcni\b` / `\bzt\b` 的单词边界匹配不到真实网卡名 ——
      // CNI 网桥叫 cni0，ZeroTier 在 Linux 上叫 zt+8 位（ztabcdef12 / zthnhhqofq）、Windows 上叫
      // 「ZeroTier One [网络ID]」。它们拿 10.x/172.x，会被当成 lan 候选下发（配对响应 /sync/state /
      // UDP 发现），手机不在那个网络里，连过去只能白等超时（蜂窝下就是多出来的 3~8s 尾巴）。
      const uv = withIfaces({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        'ens33-ovs': [{ address: '192.168.1.131', family: 'IPv4', internal: false }],
        ztabcdef12: [{ address: '10.147.17.21', family: 'IPv4', internal: false }],
        cni0: [{ address: '10.88.0.1', family: 'IPv4', internal: false }],
        'ZeroTier One [8056c2e21c000001]': [{ address: '10.147.17.22', family: 'IPv4', internal: false }],
        tailscale0: [{ address: '100.64.9.91', family: 'IPv4', internal: false }],
      }, (m) => m.urls(7801, '192.168.1.190'));
      ok('lan 不混入 ZeroTier 网卡（Linux zt+8 位 / Windows「ZeroTier One […]」）',
        !uv.lan.some((x) => /10\.147\.17\./.test(x)), uv.lan);
      ok('lan 不混入 CNI 网桥 cni0（旧 \\bcni\\b 匹配不到）',
        !uv.lan.some((x) => /10\.88\.0\./.test(x)), uv.lan);
      ok('虚拟网卡过滤不误伤真实网卡与组网地址（ens33-ovs 仍在 lan，tailscale0 仍在 tailnet）',
        uv.lan.length === 1 && uv.lan[0] === 'http://192.168.1.131:7801'
          && uv.tailnet.length === 1 && uv.tailnet[0] === 'http://100.64.9.91:7801', uv);

      const uw = withIfaces({
        'Tailscale': [{ address: '100.64.7.5', family: 'IPv4', internal: false }],
        '以太网': [{ address: '192.168.9.7', family: 'IPv4', internal: false }],
      }, (m) => m.urls(7801, '192.168.9.20'));
      ok('组网地址进 tailnet（Windows 网卡名 Tailscale 同样不被过滤）',
        uw.tailnet.includes('http://100.64.7.5:7801'), uw);

      // P3-50：本机回环来源（127.0.0.1 / ::1）没有"来源网段"可判，preferred 必须指向**真有地址的那条路**。
      // 以前固定回 'lan'：本机一个局域网地址都没有（只装了组网 / 网卡全被 VIRTUAL_NAME 滤掉）时
      // preferred=lan 而 lan 清单为空 —— 客户端照 preferred 选路只能拿到空清单、得自己兜底。
      const uOnlyTailnet = withIfaces({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        tailscale0: [{ address: '100.64.9.91', family: 'IPv4', internal: false }],
      }, (m) => ({
        pref4: m.preferredForSource('127.0.0.1'),
        pref6: m.preferredForSource('::1'),
        urls: m.urls(7801, '127.0.0.1'),
      }));
      ok('只有组网地址时：本机回环来源 preferred 落回 tailnet（不谎报 lan；lan 清单为空却不指向空路）',
        uOnlyTailnet.pref4 === 'tailnet' && uOnlyTailnet.urls.lan.length === 0
          && uOnlyTailnet.urls.tailnet.length === 1, uOnlyTailnet);
      ok('::1 回环来源与 127.0.0.1 同口径（preferred=tailnet，以前是 null）',
        uOnlyTailnet.pref6 === 'tailnet', uOnlyTailnet.pref6);
      const uNoAddr = withIfaces({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
      }, (m) => ({
        pref4: m.preferredForSource('127.0.0.1'),
        pref6: m.preferredForSource('::1'),
        urls: m.urls(7801, '127.0.0.1'),
      }));
      ok('一条可下发地址都没有时：本机回环来源 preferred=null（不指向空清单）',
        uNoAddr.pref4 === null && uNoAddr.pref6 === null
          && uNoAddr.urls.lan.length === 0 && uNoAddr.urls.tailnet.length === 0, uNoAddr);
      const uLan = withIfaces({
        lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        eth0: [{ address: '192.168.1.131', family: 'IPv4', internal: false }],
      }, (m) => ({ pref4: m.preferredForSource('127.0.0.1'), pref6: m.preferredForSource('::1') }));
      ok('有局域网地址时：本机回环来源仍 preferred=lan（常态不变）',
        uLan.pref4 === 'lan' && uLan.pref6 === 'lan', uLan);
    } finally {
      os.networkInterfaces = realIfaces;
      delete require.cache[lanInfoPath];
    }
  }

  // ---------- UDP 自动发现：端口被占时 start() 不再谎报、status 带 last_error（P3-52） ----------
  // 2026-12-22：与 device-channel 的 P3-44 同一类病 —— bind 是异步的，旧版 start() 同步回
  // {ok:true, port}（不看 listening / error），status() 只有 {listening:!!_sock, port}：
  //   · 刚调用 start() 的那一瞬 _sock 已赋值 ⇒ status().listening 是 true（其实还没绑上）；
  //   · UDP 端口被别的程序占着 ⇒ 下一拍 error 事件悄悄把 _sock 摘掉，接口里只剩 listening:false，
  //     没有 last_error（只有服务日志里一行 WARN），pair.html 还写着「点自动发现」。
  // 子进程 + 独立 STORAGE_DIR：不在本进程 require config，不碰仓库 data 目录。
  {
    const ldPath = path.join(SERVER_DIR, 'services', 'lan-discovery.js');
    const runLd = (udpPort) => {
      const ldData = path.join(os.tmpdir(), `pj-ld-probe-${process.pid}-${udpPort}`);
      const stub = [
        `const m = require(${JSON.stringify(ldPath)});`,
        "const p = m.start();",
        "const s0 = m.status();",
        "Promise.resolve(p).then((r) => {",
        "  const s1 = m.status();",
        "  m.stop();",
        "  const s2 = m.status();",
        "  console.log(JSON.stringify({ r, s0, s1, s2 }));",
        "  process.exit(0);",
        "});",
      ].join('\n');
      const rr = spawnSync(process.execPath, ['-e', stub], {
        env: Object.assign({}, process.env, {
          PJ_DEVICE_PORT: '7801', PJ_DISCOVER_PORT: String(udpPort), STORAGE_DIR: ldData,
        }),
        encoding: 'utf8', timeout: 15000,
      });
      try { fs.rmSync(ldData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      let parsed = null;
      try { parsed = JSON.parse(String(rr.stdout || '').trim().split('\n').pop()); } catch (e) { /* 断言里报 */ }
      return { rr, parsed };
    };

    // ① UDP 端口被占：另一进程（reuseAddr:false）先占住
    const occPort = await freePort();
    const occUdp = freeUdpPortNear(occPort);
    const blocker = dgram.createSocket({ type: 'udp4', reuseAddr: false });
    await new Promise((resolve, reject) => { blocker.once('error', reject); blocker.bind(occUdp, '0.0.0.0', resolve); });
    const a = runLd(occUdp);
    try { blocker.close(); } catch (e) { /* ignore */ }
    ok('发现子进程跑通（UDP 端口被占）', a.rr.status === 0 && !!a.parsed,
      { status: a.rr.status, out: String(a.rr.stdout || '').slice(-300), err: String(a.rr.stderr || '').slice(-300) });
    ok('UDP 端口被占：start() 等 bind 结果，resolve 为 ok:false + reason=bind-failed（不再同步回 ok:true）',
      !!a.parsed && a.parsed.r && a.parsed.r.ok === false && a.parsed.r.reason === 'bind-failed', a.parsed && a.parsed.r);
    ok('bind 结果回来前 status().listening 不谎报 true（调用后同步读到的就是 false）',
      !!a.parsed && a.parsed.s0 && a.parsed.s0.listening === false, a.parsed && a.parsed.s0);
    ok('bind 失败后 status() 带 last_error 与端口（不再只有日志里知道）',
      !!a.parsed && a.parsed.s1 && a.parsed.s1.listening === false && typeof a.parsed.s1.last_error === 'string'
        && a.parsed.s1.last_error.length > 0 && a.parsed.s1.port === occUdp, a.parsed && a.parsed.s1);
    ok('stop() 后 status() 清掉 last_error（通道关了不残留旧错）',
      !!a.parsed && a.parsed.s2 && a.parsed.s2.listening === false && a.parsed.s2.last_error === null, a.parsed && a.parsed.s2);

    // ② 空闲端口：正常路径口径一致（bind 前 false → listening 后 true）
    const freeTcp = await freePort();
    const freeUdp = freeUdpPortNear(freeTcp);
    const b = runLd(freeUdp);
    ok('空闲端口：start() 返回 Promise，await 后 ok:true + port',
      !!b.parsed && b.parsed.r && b.parsed.r.ok === true && b.parsed.r.port === freeUdp, b.parsed && b.parsed.r);
    ok('空闲端口：bind 结果回来前 listening 也是 false，listening 后为 true 且 last_error 为 null',
      !!b.parsed && b.parsed.s0 && b.parsed.s0.listening === false && b.parsed.s1 && b.parsed.s1.listening === true
        && b.parsed.s1.last_error === null, b.parsed && { s0: b.parsed && b.parsed.s0, s1: b.parsed && b.parsed.s1 });
    ok('空闲端口：stop() 后 listening 回 false', !!b.parsed && b.parsed.s2 && b.parsed.s2.listening === false, b.parsed && b.parsed.s2);
  }

  // ---------- UDP 发现：回包 send 必须带回调 —— 失败不许静默，也不许把监听带走（2026-12-23） ----------
  // 复现：lan-discovery.js 里 `sock.send(...)` 原本不带回调。Node 22 dgram 的 doSend 只在
  // `if (err && callback)` 时把发送失败交给回调，没回调就既不上报也不 emit 'error' ⇒ 回包失败
  // （多网卡 / 容器网桥的 NAS 上 ENETUNREACH 之类）在日志里一个字都没有，排障无从谈起。
  // 带回调后：错误只进回调、走限频 WARN（「回包失败」），socket 照常 listening，下一包照常能回。
  {
    const ldPath = path.join(SERVER_DIR, 'services', 'lan-discovery.js');
    const logPath = path.join(SERVER_DIR, 'logger.js');
    const sndTcp = await freePort();
    const sndUdp = freeUdpPortNear(sndTcp);
    const sndData = path.join(os.tmpdir(), `pj-ld-senderr-${process.pid}-${sndUdp}`);
    const stub = [
      "const dgram = require('dgram');",
      'const realCreate = dgram.createSocket.bind(dgram);',
      'const st = { sends: 0, withCb: 0, injected: 0, warns: [] };',
      `const log = require(${JSON.stringify(logPath)});`,
      'const origWarn = log.warn.bind(log);',
      'log.warn = (cat, msg) => { st.warns.push(String(cat) + " " + String(msg)); return origWarn(cat, msg); };',
      'let failNext = true;',
      'dgram.createSocket = (...args) => {',
      '  const s = realCreate(...args);',
      '  const orig = s.send.bind(s);',
      '  s.send = (msg, port, addr, cb) => {',
      '    st.sends += 1;',
      "    if (typeof cb === 'function') st.withCb += 1;",
      '    if (failNext) {',
      '      failNext = false; st.injected += 1;',
      "      if (typeof cb === 'function') process.nextTick(() => cb(Object.assign(new Error('send ENETUNREACH 10.9.9.9'), { code: 'ENETUNREACH' })));",
      '      return 0;',
      '    }',
      '    return orig(msg, port, addr, cb);',
      '  };',
      '  return s;',
      '};',
      `const m = require(${JSON.stringify(ldPath)});`,
      'Promise.resolve(m.start()).then((r) => {',
      '  setTimeout(() => {',
      '    const out = { r, st, status: m.status() };',
      '    m.stop();',
      '    console.log(JSON.stringify(out));',
      '    process.exit(0);',
      '  }, 4800);',
      '});',
    ].join('\n');
    const child = spawn(process.execPath, ['-e', stub], {
      env: Object.assign({}, process.env, {
        PJ_DEVICE_PORT: '7801', PJ_DISCOVER_PORT: String(sndUdp), STORAGE_DIR: sndData,
      }),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let childOut = '';
    child.stdout.on('data', (d) => { childOut += d; });
    child.stderr.on('data', () => {});
    const udp = dgram.createSocket('udp4');
    const ask = (payload, waitMs) => new Promise((resolve) => {
      let done = false;
      let timer = null;
      const onMsg = (buf) => { finish({ ok: true, body: buf.toString('utf8') }); };
      const finish = (v) => { if (!done) { done = true; clearTimeout(timer); udp.removeListener('message', onMsg); resolve(v); } };
      timer = setTimeout(() => finish({ ok: false }), waitMs);
      udp.on('message', onMsg);
      udp.send(payload, sndUdp, '127.0.0.1');
    });
    await new Promise((r) => setTimeout(r, 900));        // 等子进程 bind + listening
    const first = await ask(Buffer.from('PJ?1'), 700);     // 第 1 包：子进程注入 send 失败（不会回包）
    await new Promise((r) => setTimeout(r, 1100));        // 过掉同 IP 1s 限速窗
    const second = await ask(Buffer.from('PJ?1'), 1300);   // 第 2 包：应拿到真实回包
    // 时间线：0.9s 第 1 包 → 1.6s 超时 → 2.7s 第 2 包 → ≤4.0s 出结果；子进程 4.8s 收尾。
    try { udp.close(); } catch (e) { /* ignore */ }
    await new Promise((resolve) => {
      let settled = false;
      const fin = () => { if (!settled) { settled = true; resolve(); } };
      child.on('exit', fin);
      setTimeout(() => { try { child.kill(); } catch (e) { /* ignore */ } fin(); }, 4000);
    });
    try { fs.rmSync(sndData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    let sp = null;
    try { sp = JSON.parse(childOut.trim().split('\n').pop()); } catch (e) { /* 断言里报 */ }
    let sj = null;
    try { sj = JSON.parse(second.body); } catch (e) { /* 断言里报 */ }
    ok('发现子进程跑通（回包失败注入）', !!sp && !!sp.r && sp.r.ok === true, { out: childOut.slice(-300) });
    ok('发现回包 sock.send 带回调（无回调时 Node dgram 会静默吞掉发送失败）',
      !!sp && sp.st && sp.st.sends >= 1 && sp.st.withCb === sp.st.sends, sp && sp.st && { sends: sp.st.sends, withCb: sp.st.withCb });
    ok('注入的 send 失败进了回调并被记为「回包失败」WARN（不再静默）',
      !!sp && sp.st && sp.st.injected === 1 && sp.st.warns.some((w) => w.indexOf('回包失败') >= 0 && w.indexOf('ENETUNREACH') >= 0), sp && sp.st && sp.st.warns);
    ok('回包失败后监听仍在（listening:true、last_error:null，没被错误带走）',
      !!sp && sp.status && sp.status.listening === true && sp.status.last_error === null, sp && sp.status);
    ok('回包失败后下一包照常拿到发现响应（app/v/discover_port 正确）',
      !!second.ok && !!sj && sj.app === 'pregnancyjournal' && sj.v === 1 && sj.discover_port === sndUdp,
      { first: first.ok, second: second.ok, body: String(second.body || '').slice(0, 120) });
  }

  // ---------- 通道开关：开启还在途时点关闭，不卡死 _starting / 不谎报已开启（P3-65） ----------
  // 复现（2026-12-22）：enable() 刚调用 srv.listen()（异步 bind）、用户立刻点关闭 ⇒ stopListener()
  // 在 listening 事件回来之前 close() 掉：listen 回调永远不来、'close' 也没有接收者 ⇒ 等 startListener
  // 的 Promise 永远挂着；_starting 卡在已 resolve 不了的那一个 ⇒ 之后每次「开启」都挂死直到重启。
  // 子进程 + 独立 STORAGE_DIR：不在本进程 require db/config，不碰仓库 data 目录。
  {
    const dcPath = path.join(SERVER_DIR, 'services', 'device-channel.js');
    const dbPath = path.join(SERVER_DIR, 'db.js');
    const dcTcp = await freePort();
    const dcUdp = freeUdpPortNear(dcTcp);
    const dcData = path.join(os.tmpdir(), `pj-dc-race-${process.pid}-${dcTcp}`);
    const stub = [
      `const db = require(${JSON.stringify(dbPath)});`,
      `const dc = require(${JSON.stringify(dcPath)});`,
      "(async () => {",
      "  await db.initDb();",
      "  dc.attach((req, res) => { res.end('ok'); });",
      "  const pick = () => { const s = dc.status(); return { enabled: s.enabled, listening: s.listening, discover: { listening: s.discover.listening, last_error: s.discover.last_error }, last_error: s.last_error }; };",
      "  const race = (p) => Promise.race([p, new Promise((r) => setTimeout(() => r({ ok: false, reason: 'timeout' }), 1500))]);",
      "  const p = dc.enable({ by: 'probe', consent: true });",
      "  dc.disable({ by: 'probe' });",
      "  const first = await race(p);",
      "  const s1 = pick();",
      "  const second = await race(dc.enable({ by: 'probe2', consent: true }));",
      "  const s2 = pick();",
      "  dc.disable({ by: 'probe2' });",
      "  const s3 = pick();",
      "  console.log(JSON.stringify({ first, s1, second, s2, s3 }));",
      "  process.exit(0);",
      "})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });",
    ].join('\n');
    const rr = spawnSync(process.execPath, ['-e', stub], {
      env: Object.assign({}, process.env, {
        STORAGE_DIR: dcData, PJ_DEVICE_PORT: String(dcTcp), PJ_DISCOVER_PORT: String(dcUdp),
      }),
      encoding: 'utf8', timeout: 20000,
    });
    try { fs.rmSync(dcData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    let dcr = null;
    try { dcr = JSON.parse(String(rr.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop()); } catch (e) { /* 断言里报 */ }
    ok('通道竞态子进程跑通', rr.status === 0 && !!dcr,
      { status: rr.status, out: String(rr.stdout || '').slice(-300), err: String(rr.stderr || '').slice(-300) });
    ok('开启还在 bind 时立刻关闭：enable() 不再挂死，resolve 为 ok:false + reason=stopped',
      !!dcr && dcr.first && dcr.first.ok === false && dcr.first.reason === 'stopped', dcr && dcr.first);
    ok('被取消后状态如实：enabled=false、端口未监听、UDP 发现未监听',
      !!dcr && dcr.s1 && dcr.s1.enabled === false && dcr.s1.listening === false
        && dcr.s1.discover && dcr.s1.discover.listening === false, dcr && dcr.s1);
    ok('取消后再次「开启」能正常成功（_starting 没卡死），端口与发现都真在听',
      !!dcr && dcr.second && dcr.second.ok === true && dcr.s2 && dcr.s2.enabled === true
        && dcr.s2.listening === true && dcr.s2.discover && dcr.s2.discover.listening === true,
      dcr && { second: dcr.second, s2: dcr.s2 });
    ok('收尾关闭后状态回到 enabled=false / listening=false',
      !!dcr && dcr.s3 && dcr.s3.enabled === false && dcr.s3.listening === false, dcr && dcr.s3);
  }

  // ---------- 分块上传清理：按「最后活动」算 TTL + 每小时定时清（P3-21） ----------
  // 2026-12-21：prune() 原来只看会话目录 mtime（= 建会话 / 写 meta 的时刻）：传了 23 小时、
  // 刚续上一块也会被当成过期删掉；而且 server.js 只在启动时调一次 prune()，NAS 长跑几个月
  // 不重启 ⇒ 断在 80% 的会话（最大 500MB）和没入库的暂存照片会一直留在 DATA_DIR。
  // 子进程 + 独立 STORAGE_DIR：不在本进程 require config/db，不碰仓库 data 目录。
  {
    const PRUNE_DIR = path.join(os.tmpdir(), `pj-chunk-prune-${process.pid}`);
    fs.rmSync(PRUNE_DIR, { recursive: true, force: true });
    const cuPath = path.join(SERVER_DIR, 'services', 'chunked-upload.js');
    const stub = [
      "const fs = require('fs');",
      "const path = require('path');",
      "const crypto = require('crypto');",
      `const cu = require(${JSON.stringify(cuPath)});`,
      "const DEV = 'dev-prune-test';",
      "const now = Date.now();",
      "const H = 3600 * 1000;",
      "const sha = crypto.createHash('sha256').update(Buffer.from('0123456789')).digest('hex');",
      "function setT(p, ms) { const t = new Date(now - ms); fs.utimesSync(p, t, t); }",
      "const a = cu.create({ deviceId: DEV, filename: 'a.png', mime: 'image/png', size: 10, sha256: sha });",
      "cu.append(a.upload_id, DEV, 0, Buffer.from('0123456789'));",
      "const dirA = path.join(cu._roots.SESSION_ROOT, a.upload_id);",
      "setT(path.join(dirA, 'part'), 2 * H);",
      "setT(dirA, 25 * H);",
      "const b = cu.create({ deviceId: DEV, filename: 'b.png', mime: 'image/png', size: 10, sha256: sha });",
      "const dirB = path.join(cu._roots.SESSION_ROOT, b.upload_id);",
      "setT(path.join(dirB, 'part'), 25 * H);",
      "setT(dirB, 25 * H);",
      "const oldStage = path.join(cu._roots.STAGING_ROOT, 'old.bin');",
      "const newStage = path.join(cu._roots.STAGING_ROOT, 'new.bin');",
      "fs.writeFileSync(oldStage, 'x'); fs.writeFileSync(newStage, 'x');",
      "setT(oldStage, 7 * H); setT(newStage, 1 * H);",
      "const removed = cu.prune(now);",
      "const c = cu.create({ deviceId: DEV, filename: 'c.png', mime: 'image/png', size: 10, sha256: sha });",
      "const dirC = path.join(cu._roots.SESSION_ROOT, c.upload_id);",
      "setT(path.join(dirC, 'part'), 25 * H); setT(dirC, 25 * H);",
      "cu.stopPruneTimer();",
      "cu.startPruneTimer(25);",
      "setTimeout(() => {",
      "  const out = { removed, activeKept: fs.existsSync(dirA), idleGone: !fs.existsSync(dirB),",
      "    oldStageGone: !fs.existsSync(oldStage), newStageKept: fs.existsSync(newStage),",
      "    timerCleaned: !fs.existsSync(dirC) };",
      "  cu.stopPruneTimer();",
      "  console.log(JSON.stringify(out));",
      "  process.exit(0);",
      "}, 250);",
    ].join('\n');
    const rr = spawnSync(process.execPath, ['-e', stub], {
      env: Object.assign({}, process.env, { STORAGE_DIR: PRUNE_DIR }),
      encoding: 'utf8', timeout: 15000,
    });
    let pr = null;
    try { pr = JSON.parse(String(rr.stdout || '').trim().split('\n').pop()); } catch (e) { /* 断言里报 */ }
    ok('清理子进程跑通', rr.status === 0 && !!pr,
      { status: rr.status, out: String(rr.stdout || '').slice(-300), err: String(rr.stderr || '').slice(-300) });
    ok('活跃会话不算过期（目录 25h 但 part 2h 前刚追加）', !!pr && pr.activeKept === true, pr);
    ok('闲置会话（part 与目录都 25h）被清掉', !!pr && pr.idleGone === true, pr);
    ok('暂存文件：7h 前清掉，1h 前保留', !!pr && pr.oldStageGone === true && pr.newStageKept === true, pr);
    ok('每小时定时清理真的会跑（25ms 短间隔实测清掉过期会话）', !!pr && pr.timerCleaned === true, pr);
    fs.rmSync(PRUNE_DIR, { recursive: true, force: true });
  }

  fs.rmSync(DATA_DIR, { recursive: true, force: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const port = await freePort();
  const udpPort = freeUdpPortNear(port);
  const BASE = '/app/pregnancyjournal';
  const spawnServer = () => spawn(process.execPath, ['server.js'], {
    cwd: SERVER_DIR,
    env: Object.assign({}, process.env, {
      APP_MODE: 'fnos',
      FNOS_SOCKET_PATH: PIPE,
      PJ_DEVICE_PORT: String(port),
      PJ_DISCOVER_PORT: String(udpPort),
      STORAGE_DIR: DATA_DIR,
    }),
    stdio: 'ignore',
  });
  let child = spawnServer();

  try {
    ok('服务进程起来了', await waitUp(BASE));

    // ---------- 通道开关：默认关闭、缺同意拒绝 ----------
    const ch0 = await gw(BASE, 'GET', '/api/v1/devices/channel');
    ok('通道默认关闭', ch0.body && ch0.body.code === 0 && ch0.body.data.enabled === false, ch0.body && ch0.body.data);

    const chNoConsent = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true });
    ok('缺同意不能开通道（1003）', chNoConsent.body && chNoConsent.body.code === 1003, chNoConsent.body);

    // ---------- 网关鉴权闸门：API 路径判定不区分大小写（P3-36） ----------
    // Express 默认大小写不敏感地匹配路由：`app.use('/api/v1', router)` 同样命中 `/API/V1/pregnancies`，
    // 而 req.path 保留原始大小写。authMiddleware 若用区分大小写的 startsWith('/api/') 判"这不是 API"，
    // 大写路径就被当静态资源放行 —— fnos 模式下不带任何网关 Header 也能 200 拿到妊娠数据。
    // 这里直接往网关管道发（不带 X-Trim-*）：API 路径必须一律 401。
    const gwNoHdr = (p) => httpReq({ socketPath: PIPE, path: `${BASE}${p}`, method: 'GET', headers: {} });
    const nhLower = await gwNoHdr('/api/v1/pregnancies');
    ok('网关缺头：小写 /api/v1/pregnancies → 401（对照）', nhLower.status === 401, nhLower.status);
    const nhUpper = await gwNoHdr('/API/V1/pregnancies');
    ok('网关缺头：大写 /API/V1/pregnancies → 401（不再放行到业务路由）',
      nhUpper.status === 401 && nhUpper.body && nhUpper.body.code === 401,
      { status: nhUpper.status, code: nhUpper.body && nhUpper.body.code });
    const nhMixed = await gwNoHdr('/Api/V1/sync/state');
    ok('网关缺头：混合大小写 /Api/V1/sync/state → 401', nhMixed.status === 401, nhMixed.status);
    const nhChannel = await gwNoHdr('/API/V1/devices/channel');
    ok('网关缺头：/API/V1/devices/channel → 401（认证之前不落到路由的 403）',
      nhChannel.status === 401, { status: nhChannel.status, message: nhChannel.body && nhChannel.body.message });
    const nhHealth = await gwNoHdr('/API/health');
    ok('白名单 /API/health 大小写变体仍放行（200）',
      nhHealth.status === 200 && nhHealth.body && nhHealth.body.status === 'ok', nhHealth.status);
    const hdrUpper = await gw(BASE, 'GET', '/API/V1/devices/channel');
    ok('带网关头的大写路径照常路由（大小写不敏感路由行为不变）',
      hdrUpper.status === 200 && hdrUpper.body && hdrUpper.body.code === 0, hdrUpper.body && hdrUpper.body.code);

    // ---------- 同源（CSRF）闸门：跨站/跨主机拦，同主机跨端口的网关嵌套放行 ----------
    // fnOS 网关反代用 Host $host（剥端口）转发，浏览器 Origin 仍带访问端口（控制台 :5666 内嵌应用）。
    // 这三条都不带同意，过了闸门会落到业务层 1003，落不到闸门才是 403。
    const crossSite = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true }, {
      headers: { origin: 'http://192.168.1.131:5666', host: '192.168.1.131', 'sec-fetch-site': 'cross-site' },
    });
    ok('Sec-Fetch-Site: cross-site → 403 拒绝跨站',
      crossSite.status === 403 && crossSite.body && crossSite.body.code === 403, crossSite.body);

    const crossHost = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true }, {
      headers: { origin: 'http://evil.example.com:5666', host: '192.168.1.131' },
    });
    ok('跨主机 Origin → 403 拒绝异源',
      crossHost.status === 403 && crossHost.body && crossHost.body.code === 403, crossHost.body);

    const sameHostDiffPort = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true }, {
      headers: { origin: 'http://192.168.1.131:5666', host: '192.168.1.131' },
    });
    ok('同主机不同端口（网关嵌套）放行，落到业务层 1003 而非 403',
      sameHostDiffPort.body && sameHostDiffPort.body.code === 1003, sameHostDiffPort.body);

    // 🔴 2026-12-22 真机（用户截图 + NAS app.jsonl 403）：飞牛远程访问
    // https://nas-remote.example.com:8443/app/pregnancyjournal/pair.html 上点「生成配对码 / 关闭通道」全被拒
    // 「拒绝异源请求」（日志 origin 记的是 example 域名）。浏览器看到的源没变（Origin 仍是 example 域名），
    // 但请求经远程访问隧道进应用时 Host 已被改写成内网地址 —— 拿 Origin 主机名和 Host 比永远对不上。
    // Sec-Fetch-Site 是浏览器按「页面自己的源」算的禁改头（脚本改不了）：same-origin 就该放行。
    const remoteSameOrigin = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {}, {
      headers: { origin: 'https://nas-remote.example.com:8443', host: '127.0.0.1:5666', 'sec-fetch-site': 'same-origin' },
    });
    ok('远程访问（Host 被隧道改写）：Sec-Fetch-Site: same-origin 的配对码请求放行（不再 403 拒绝异源请求）',
      remoteSameOrigin.status === 200 && remoteSameOrigin.body && remoteSameOrigin.body.code === 0, remoteSameOrigin.body);
    const remoteChannel = await gw(BASE, 'POST', '/api/v1/devices/channel', { allow_public: false }, {
      headers: { origin: 'https://nas-remote.example.com:8443', host: '127.0.0.1:5666', 'sec-fetch-site': 'same-origin' },
    });
    ok('远程访问（Host 被隧道改写）：Sec-Fetch-Site: same-origin 的通道开关请求放行',
      remoteChannel.status === 200 && remoteChannel.body && remoteChannel.body.code === 0, remoteChannel.body);
    const remoteSameSite = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {}, {
      headers: { origin: 'https://evil.example.com:8443', host: '127.0.0.1:5666', 'sec-fetch-site': 'same-site' },
    });
    ok('同站不同主机（Sec-Fetch-Site: same-site 且 Origin≠Host）仍 403',
      remoteSameSite.status === 403 && remoteSameSite.body && remoteSameSite.body.code === 403, remoteSameSite.body);
    const remoteNoSfs = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {}, {
      headers: { origin: 'https://nas-remote.example.com:8443', host: '127.0.0.1:5666' },
    });
    ok('不带 Sec-Fetch-Site（老浏览器）仍按 Origin vs Host 兜底：跨主机 403',
      remoteNoSfs.status === 403 && remoteNoSfs.body && remoteNoSfs.body.code === 403, remoteNoSfs.body);

    // ---------- 局域网自动发现 ----------
    // 顺序讲究：先"开启 → 能发现"，再"关闭 → 一声不响"。
    // 别反过来先探一次再开 —— Windows 上先往一个没人监听的 UDP 端口发过包之后，
    // 同一端口再被服务端绑上就收不到回包（试占过端口也一样），
    // 会让"能发现"这条假红。真机是 Linux，没有这个怪癖。
    const ch1 = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true, consent: true });
    // P3-44：开启接口等 listen 结果回来再回话，成功时响应里的 listening 必须已经是 true
    ok('勾同意后开启（响应里 listening 已为 true）',
      ch1.body && ch1.body.code === 0 && !!ch1.body.data && ch1.body.data.listening === true, ch1.body);
    // P3-52：同样等 UDP 发现的 bind 结果回来再回话（响应里 discover.listening 必须已经是 true）
    ok('勾同意后开启（响应里 discover.listening 也已为 true —— 等 UDP bind 回来才回话）',
      ch1.body && ch1.body.code === 0 && !!ch1.body.data && !!ch1.body.data.discover
        && ch1.body.data.discover.listening === true && ch1.body.data.discover.last_error === null,
      ch1.body && ch1.body.data && ch1.body.data.discover);

    const probeOn = await udpProbe(udpPort, 'PJ?1', 1500);
    ok('通道开启后能发现本机',
      probeOn.got && probeOn.json && probeOn.json.app === 'pregnancyjournal', probeOn);
    ok('发现响应里没有秘密（无 token / sign_key）',
      probeOn.got && probeOn.json && !/token|sign_key|sk_|pj_/i.test(probeOn.raw), probeOn.raw);
    ok('发现响应带设备端口',
      probeOn.got && probeOn.json && probeOn.json.device_port === port, probeOn.got && probeOn.json);

    // "默认用局域网"的服务端一半：明确回一句 preferred，客户端不用自己猜来源类型
    ok('发现响应带 preferred=lan（本机探测）',
      probeOn.got && probeOn.json && probeOn.json.preferred === 'lan', probeOn.got && probeOn.json);

    const probeJunk = await udpProbe(udpPort, 'hello', 500);
    ok('不含 PJ 的探测包不回（不做通用信息透露）', probeJunk.got === false, probeJunk);

    // ---------- 地址清单：服务端主动告诉客户端"现在连哪个" ----------
    const chState = await gw(BASE, 'GET', '/api/v1/devices/channel');
    ok('通道状态里带地址清单',
      chState.body && chState.body.data.addresses && Array.isArray(chState.body.data.addresses.lan)
        && Array.isArray(chState.body.data.addresses.tailnet), chState.body && chState.body.data.addresses);
    ok('通道状态里带发现端口',
      chState.body && chState.body.data.discover && chState.body.data.discover.listening === true,
      chState.body && chState.body.data.discover);

    // ---------- 关掉之后网络里不该还有人应答 ----------
    // 这条比"能发现"更重要：开关默认关，关着的时候不该有任何人能探到这台 NAS
    const chOff = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: false });
    ok('能关闭通道', chOff.body && chOff.body.code === 0, chOff.body);
    const probeOff = await udpProbe(udpPort, 'PJ?1', 800);
    ok('通道关闭后 UDP 发现不再回包', probeOff.got === false, probeOff);

    // ---------- 端口被占用时不能谎报「已开启」（P3-44） ----------
    // 以前 enable() 同步返回 {ok:true}：listen 的 EADDRINUSE 是异步 error 事件，HTTP 响应早已写完
    // code:0 + listening:true ⇒ pair.html 显示「已开启 · 端口正在监听」，实际一个字节都没在听；
    // routes/devices.js 里「开启失败：端口可能已被占用」的 1004 分支对真实占端口场景不可达。
    const blocker = net.createServer();
    await new Promise((resolve, reject) => {
      blocker.once('error', reject);
      blocker.listen(port, '0.0.0.0', resolve);
    });
    const chBusy = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true, consent: true });
    ok('端口被占用：开启如实回 1004（不再 code 0 + listening:true 谎报）',
      !!chBusy.body && chBusy.body.code === 1004 && !!chBusy.body.data && chBusy.body.data.listening === false,
      chBusy.body && { code: chBusy.body.code, enabled: chBusy.body.data && chBusy.body.data.enabled,
        listening: chBusy.body.data && chBusy.body.data.listening });
    ok('端口被占用：文案点明端口可能被占用，并带上 last_error',
      /端口可能已被占用/.test(String(chBusy.body && chBusy.body.message))
        && !!(chBusy.body && chBusy.body.data && chBusy.body.data.last_error),
      chBusy.body && { message: chBusy.body.message, last_error: chBusy.body.data && chBusy.body.data.last_error });
    const chBusyProbe = await udpProbe(udpPort, 'PJ?1', 500);
    ok('端口被占用时 UDP 发现也没开（没在听就不该回包）', chBusyProbe.got === false, chBusyProbe);
    await new Promise((resolve) => blocker.close(resolve));

    // 后面的用例还要用设备端口，重新开回来
    const chAgain = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true, consent: true });
    ok('能重新开启通道（响应里 listening 已为 true）',
      chAgain.body && chAgain.body.code === 0 && !!chAgain.body.data && chAgain.body.data.listening === true, chAgain.body);

    // ---------- 配对 ----------
    const codeRes = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {});
    const pairCode = codeRes.body && codeRes.body.data && codeRes.body.data.code;
    ok('能签发一次性配对码', !!pairCode, codeRes.body);

    // 错的配对码：只报"无效或已过期"，不区分"码不存在"和"码已用过"
    const wrongCode = pairCode === '000000' ? '000001' : '000000';
    const wrongPair = await dev(port, 'POST', '/devices/pair', { code: wrongCode, name: '猜码的' });
    ok('配对码不对 → 1002', wrongPair.body && wrongPair.body.code === 1002, wrongPair.body);
    ok('配对码不对时口径统一（不透露码是否真的存在）',
      /无效或已过期/.test(String((wrongPair.body || {}).message || ''))
      && !/不存在/.test(String((wrongPair.body || {}).message || '')),
      wrongPair.body && wrongPair.body.message);

    const paired = await dev(port, 'POST', '/devices/pair', { code: pairCode, name: '回归测试机' });
    const token = paired.body && paired.body.data && paired.body.data.token;
    ok('配对换到设备令牌', !!token && String(token).startsWith('pj_'), paired.body);

    // 一次性是真的：同一个码第二次用必须被拒（走 not_found 的统一口径，不透露「已用过」）
    const reused = await dev(port, 'POST', '/devices/pair', { code: pairCode, name: '拿旧码再配一台' });
    ok('配对码用过一次即作废：同一码再配 → 1002',
      reused.body && reused.body.code === 1002 && /无效或已过期/.test(String(reused.body.message || '')),
      reused.body);

    // 防回归（静态）：单码没有「试错次数」这种东西 —— 错码在 `!rec` 就返回了，任何 rec.tries 计数分支
    // 都是永远走不到的死代码；真正的防线是 5 分钟 + 一次性 + pairRateLimit + device-guard（错码也计入）。
    // 判据只看**去掉注释后的代码**（文件头会解释历史，不能把说明文字当成残留代码）。
    const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
    const deviceAuthCode = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'services/device-auth.js'), 'utf8'));
    const devicesRouteCode = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes/devices.js'), 'utf8'));
    const deadTries = /PAIR_MAX_TRIES|\.tries\b/.test(deviceAuthCode);
    const guardHook = /device-guard'\)\.fail\(req\.ip, 'pair-code'\)/.test(devicesRouteCode);
    ok('配对码防线口径：无「每码试错次数」死代码，错码计入 device-guard pair-code',
      !deadTries && guardHook && deviceAuthCode.includes('consumePairCode') && devicesRouteCode.includes('consumePairCode'),
      { deadTries, guardHook });

    signKey = paired.body && paired.body.data && paired.body.data.sign_key;
    ok('配对同时下发签名密钥', !!signKey && String(signKey).startsWith('sk_'), paired.body && paired.body.data && { keys: Object.keys(paired.body.data) });

    // 配对时顺带下发"现在能连哪些地址"：手机换了网络不用重新配对
    const srvInfo = paired.body && paired.body.data && paired.body.data.server;
    ok('配对响应带地址清单', !!srvInfo && Array.isArray(srvInfo.lan) && Array.isArray(srvInfo.tailnet)
      && srvInfo.device_port === port, srvInfo);
    ok('配对响应带 preferred', !!srvInfo && srvInfo.preferred === 'lan', srvInfo && srvInfo.preferred);

    // 每次同步也能取回最新地址（DHCP 换了 IP 之后靠这个自愈）
    const stEndpoints = await dev(port, 'GET', '/sync/state', null, token);
    ok('同步状态里带最新地址',
      stEndpoints.body && stEndpoints.body.data.endpoints && Array.isArray(stEndpoints.body.data.endpoints.lan)
        && stEndpoints.body.data.endpoints.device_port === port,
      stEndpoints.body && stEndpoints.body.data && stEndpoints.body.data.endpoints);
    ok('同步状态里带 preferred',
      stEndpoints.body && stEndpoints.body.data.endpoints
        && stEndpoints.body.data.endpoints.preferred === 'lan',
      stEndpoints.body && stEndpoints.body.data && stEndpoints.body.data.endpoints);

    // 设备端口（services/device-channel.js）自己的闸门只服务小写 /api/ 前缀（fail-closed → 404），
    // 进了 express 的路径大小写变体照常要令牌（→ 401）；两条都不给无令牌请求任何落脚点。
    const devUpper = await httpReq({ host: '127.0.0.1', port, path: '/API/V1/sync/state', method: 'GET', headers: {} });
    ok('设备端口：大写 /API/ 前缀不进 express → 404', devUpper.status === 404, devUpper.status);
    const devMixed = await httpReq({ host: '127.0.0.1', port, path: '/api/v1/SYNC/state', method: 'GET', headers: {} });
    ok('设备端口：路径大小写变体同样要令牌 → 401', devMixed.status === 401, devMixed.status);

    const badToken = await dev(port, 'GET', '/sync/state', null, 'pj_ffffffffffffffffffffffffffffffffffffffffffffffff');
    ok('伪造令牌 401', badToken.status === 401, badToken.status);

    // ---------- 请求签名（防篡改 / 防重放） ----------
    const noSig = await dev(port, 'GET', '/sync/state', null, token, { noSign: true });
    ok('不带签名 401', noSig.status === 401, { status: noSig.status, msg: noSig.body && noSig.body.message });

    const badSig = await dev(port, 'GET', '/sync/state', null, token, { badSign: true });
    ok('签名不对 401', badSig.status === 401, { status: badSig.status, msg: badSig.body && badSig.body.message });

    const staleTs = await dev(port, 'GET', '/sync/state', null, token, { ts: Math.floor(Date.now() / 1000) - 3600 });
    ok('时间戳过旧 401', staleTs.status === 401, { status: staleTs.status, msg: staleTs.body && staleTs.body.message });

    const fixed = { ts: Math.floor(Date.now() / 1000), nonce: crypto.randomBytes(16).toString('hex') };
    const first = await dev(port, 'GET', '/sync/state', null, token, fixed);
    const replay = await dev(port, 'GET', '/sync/state', null, token, fixed);
    ok('同一 nonce 重放被拒', first.status === 200 && replay.status === 401,
      { first: first.status, replay: replay.status, msg: replay.body && replay.body.message });

    // 篡改：用一套签名，但发另一份 body —— 摘要对不上必须被拒
    const goodSigForA = makeSign('POST', '/api/v1/sync/push', JSON.stringify({ ops: [] }));
    const tampered = await httpReq({
      host: '127.0.0.1', port, path: '/api/v1/sync/push', method: 'POST',
      headers: {
        'content-type': 'application/json', authorization: `Bearer ${token}`,
        'x-pj-ts': String(goodSigForA.ts), 'x-pj-nonce': goodSigForA.nonce, 'x-pj-sign': goodSigForA.sign,
      },
    }, { ops: [{ op_id: 'op-tamper', table: 'pregnancy', id: 'preg-tamper', data: { id: 'preg-tamper' } }] });
    ok('请求体被改过 401', tampered.status === 401, { status: tampered.status, msg: tampered.body && tampered.body.message });

    // ---------- 写入 + 幂等 ----------
    const pregId = 'preg-suite-1';
    const p1 = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-preg', table: 'pregnancy', id: pregId,
        data: { id: pregId, last_period_date: '2026-08-01', due_date: '2027-05-08' } }],
    }, token);
    ok('孕期写入 applied', p1.body && p1.body.data.applied.length === 1, p1.body);

    const p1again = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-preg', table: 'pregnancy', id: pregId,
        data: { id: pregId, last_period_date: '2026-08-01', due_date: '2027-05-08' } }],
    }, token);
    ok('同 op_id 重发不写第二遍', p1again.body && p1again.body.data.duplicates.includes('op-preg')
      && p1again.body.data.applied.length === 0, p1again.body);

    const diaryId = 'diary-suite-1';
    const p2 = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-diary', table: 'diary_entry', id: diaryId,
        data: { id: diaryId, pregnancy_id: pregId, entry_date: '2026-12-13', content: '第一版' } }],
    }, token);
    ok('日记新建 applied', p2.body && p2.body.data.applied.length === 1, p2.body);

    // ---------- 拉取：代次 / 删除 ----------
    const pull1 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    ok('拉取返回数据代次 epoch', pull1.body && pull1.body.data.epoch === 1, pull1.body && pull1.body.data);
    ok('首次拉取没有删除', pull1.body && pull1.body.data.deletions.length === 0, pull1.body && pull1.body.data.deletions);
    const diaryRow = (pull1.body.data.tables.diary_entry || []).find((r) => r.id === diaryId);
    ok('新建的日记能拉到', !!diaryRow, null);

    // ---------- API 响应压缩：设备端口 gzip JSON（2026-12-23）----------
    // 手机经 7801 直连，sync/pull 的 JSON 是 NAS↔手机最大的一股文本流量（真机 limit=500 实测
    // 49,376 B → gzip 8,421 B）。服务端只在设备端口入口（services/device-channel.js 的 _handler）
    // 包 res.end，不影响网关/网页端；安卓端目前显式发 Accept-Encoding: identity（台账 P3-122），
    // 放开后即可吃到这份压缩（客户端何时发 gzip 就何时被压，不发的照旧原样）。
    const bigText = '孕期记录同步压缩回归。'.repeat(220); // ~4.8KB 文本 → 响应必超 1KB 阈值
    const pushBig = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-big-diary', table: 'diary_entry', id: 'diary-big-1',
        data: { id: 'diary-big-1', pregnancy_id: pregId, entry_date: '2026-12-14', content: bigText } }],
    }, token);
    ok('压缩用例：写入一篇长日记（数据源）',
      pushBig.body && pushBig.body.data && pushBig.body.data.applied.length === 1, pushBig.body);
    const gzPath = '/sync/pull?since=1970-01-01%2000:00:00&tables=diary_entry';
    const gzPull = await devRawBuf(port, gzPath, token, { 'accept-encoding': 'gzip' });
    ok('设备端口：带 Accept-Encoding: gzip → Content-Encoding: gzip 且 Vary 带 Accept-Encoding',
      gzPull.status === 200 && gzPull.headers['content-encoding'] === 'gzip'
        && /accept-encoding/i.test(String(gzPull.headers.vary || '')),
      { status: gzPull.status, enc: gzPull.headers['content-encoding'], vary: gzPull.headers.vary });
    let gzJson = null;
    let gzPlainLen = null;
    try {
      const plain = zlib.gunzipSync(gzPull.bytes);
      gzPlainLen = plain.length;
      gzJson = JSON.parse(plain.toString('utf8'));
    } catch (e) { /* 解压/解析失败保持 null，下面断言判红 */ }
    ok('设备端口：gzip 响应解压后是同一份 JSON（长日记在），内容比原文小且 Content-Length 对得上',
      !!gzJson && gzJson.code === 0
        && (gzJson.data.tables.diary_entry || []).some((r) => r.id === 'diary-big-1' && r.content === bigText)
        && Number(gzPull.headers['content-length']) === gzPull.bytes.length
        && gzPull.bytes.length < gzPlainLen,
      { gz: gzPull.bytes.length, plain: gzPlainLen, cl: gzPull.headers['content-length'] });
    const idPull = await devRawBuf(port, gzPath, token, {});
    let idJson = null;
    try { idJson = JSON.parse(idPull.bytes.toString('utf8')); } catch (e) { /* ignore */ }
    ok('设备端口：不带 Accept-Encoding → 原样 JSON，无 Content-Encoding',
      idPull.status === 200 && !idPull.headers['content-encoding']
        && !!idJson && idJson.code === 0 && idPull.bytes.length === gzPlainLen,
      { status: idPull.status, enc: idPull.headers['content-encoding'], len: idPull.bytes.length });
    const q0Pull = await devRawBuf(port, gzPath, token, { 'accept-encoding': 'gzip;q=0' });
    ok('设备端口：Accept-Encoding: gzip;q=0 → 明说不压就不压',
      q0Pull.status === 200 && !q0Pull.headers['content-encoding'], q0Pull.headers['content-encoding']);
    const smallPull = await devRawBuf(port, '/sync/conflicts', token, { 'accept-encoding': 'gzip' });
    ok('设备端口：小响应（< 1KB）不压缩（压了反而更大）',
      smallPull.status === 200 && !smallPull.headers['content-encoding'] && smallPull.bytes.length < 1024,
      { status: smallPull.status, len: smallPull.bytes.length, enc: smallPull.headers['content-encoding'] });
    const devGzErr = await httpReq({ host: '127.0.0.1', port, path: '/api/v1/sync/state', method: 'GET',
      headers: { 'accept-encoding': 'gzip' } });
    ok('设备端口：401 无令牌错误页不压缩（照旧可读 JSON）',
      devGzErr.status === 401 && !devGzErr.hdr['content-encoding'], { status: devGzErr.status, enc: devGzErr.hdr['content-encoding'] });

    // ---------- 网页端「初始化向导」改已有孕期档案也必须碰 updated_at（增量同步才拉得到）----------
    // POST /app-config/setup 在库里已有 pregnancy 行时走 UPDATE 分支（原实现只推 baby_name/
    // last_period_date/due_date，漏了 updated_at）。手机端按 updated_at >= since 增量拉取，
    // 不碰 updated_at 时这次改档案永远拉不到；更糟的是手机随后拿旧的 base_updated_at 推回
    // 旧预产期，服务端看「行没改过」直接接受 ⇒ 把网页端的修改静默覆盖回去。
    const pregBeforeSetup = (await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00&tables=pregnancy', null, token))
      .body.data.tables.pregnancy.find((r) => r.id === pregId);
    await new Promise((r) => setTimeout(r, 1100)); // updated_at 是秒级精度，跨一秒才分得出新旧
    const setupRes = await gw(BASE, 'POST', '/api/v1/app-config/setup', {
      stage: 'pregnancy', baby_name: '同步改名', due_date: '2027-05-20',
    });
    ok('向导接口（已有档案时走 UPDATE）提交成功', setupRes.body && setupRes.body.code === 0, setupRes.body);
    const pullAfterSetup = await dev(port, 'GET',
      `/sync/pull?since=${encodeURIComponent(pregBeforeSetup.updated_at)}&tables=pregnancy`, null, token);
    const pregAfterSetup = (pullAfterSetup.body.data.tables.pregnancy || []).find((r) => r.id === pregId);
    ok('向导改过的孕期档案能按旧游标增量拉到（updated_at 被碰过）',
      !!pregAfterSetup && pregAfterSetup.updated_at > pregBeforeSetup.updated_at
      && pregAfterSetup.baby_name === '同步改名' && pregAfterSetup.due_date === '2027-05-20',
      { before: pregBeforeSetup, after: pregAfterSetup });

    const st = await dev(port, 'GET', '/sync/state', null, token);
    ok('state 声明支持删除同步', st.body && st.body.data.supports_delete === true
      && st.body.data.tombstone_keep_days > 0, st.body && st.body.data);
    ok('state 告诉客户端照片/日记走哪个上传口', !!(st.body && st.body.data.upload
      && st.body.data.upload.photos && st.body.data.upload.diary_image), st.body && st.body.data.upload);
    // 各口子声明的体积上限必须与路由真实闸门一致（photo 500 / 日记 5 / 报告 50 MB），
    // 否则客户端照着错的上限传，到收尾才被拒（弱网白传一张大图）。
    const up = st.body && st.body.data.upload;
    ok('上传口声明的体积上限与路由闸门一致',
      !!up && up.photos.max_mb === 500 && up.diary_image.max_mb === 5 && up.checkup_report.max_mb === 50,
      up && { photos: up.photos.max_mb, diary_image: up.diary_image.max_mb, checkup_report: up.checkup_report.max_mb });
    ok('state 广播了分块上传（客户端据此决定大文件怎么传）',
      !!(st.body && st.body.data.upload && st.body.data.upload.chunked
        && st.body.data.upload.chunked.chunk_size > 0
        && st.body.data.upload.chunked.max_mb === 500),
      st.body && st.body.data.upload && st.body.data.upload.chunked);

    // ---------- 文件引用：路径不得自造 ----------
    // 推一条 file_path 指向数据库的照片、再在网页上点「删除照片」，就会把库删了。
    const photosDir = path.join(DATA_DIR, 'photos', 'album', '2026', '12');
    fs.mkdirSync(photosDir, { recursive: true });
    const realPhoto = path.join(photosDir, 'ok.jpg');
    fs.writeFileSync(realPhoto, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const evilPhoto = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-photo-evil', table: 'pregnancy_photo', id: 'ph-evil',
        data: { id: 'ph-evil', pregnancy_id: pregId, photo_type: 'belly', file_path: path.join(DATA_DIR, 'pj.db') } }],
    }, token);
    ok('路径越界的照片记录被拒', evilPhoto.body && evilPhoto.body.data.rejected.length === 1
      && evilPhoto.body.data.applied.length === 0, evilPhoto.body && evilPhoto.body.data);

    const missingPhoto = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-photo-missing', table: 'pregnancy_photo', id: 'ph-missing',
        data: { id: 'ph-missing', pregnancy_id: pregId, photo_type: 'belly', file_path: path.join(photosDir, 'no-such.jpg') } }],
    }, token);
    ok('指向不存在文件的照片记录被拒', missingPhoto.body && missingPhoto.body.data.rejected.length === 1,
      missingPhoto.body && missingPhoto.body.data);

    const goodPhoto = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-photo-ok', table: 'pregnancy_photo', id: 'ph-ok',
        data: { id: 'ph-ok', pregnancy_id: pregId, photo_type: 'belly', file_path: realPhoto, thumbnail_path: realPhoto } }],
    }, token);
    ok('上传接口给出的真实路径可以写入', goodPhoto.body && goodPhoto.body.data.applied.includes('op-photo-ok'),
      goodPhoto.body && goodPhoto.body.data);

    const evilDiary = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-diary-evil', table: 'diary_entry', id: 'diary-evil',
        data: { id: 'diary-evil', pregnancy_id: pregId, entry_date: '2026-12-13', content: '外链',
          image_urls: JSON.stringify(['https://evil.example/x.jpg']) } }],
    }, token);
    ok('日记插图用外链被拒', evilDiary.body && evilDiary.body.data.rejected.length === 1,
      evilDiary.body && evilDiary.body.data);

    const evilDiary2 = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-diary-evil2', table: 'diary_entry', id: 'diary-evil2',
        data: { id: 'diary-evil2', pregnancy_id: pregId, entry_date: '2026-12-13',
          content: '<p>看图</p><img src="/static/other.png">' } }],
    }, token);
    ok('正文里的非上传地址被拒', evilDiary2.body && evilDiary2.body.data.rejected.length === 1,
      evilDiary2.body && evilDiary2.body.data);

    const goodDiaryImg = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-diary-img-ok', table: 'diary_entry', id: 'diary-img-ok',
        data: { id: 'diary-img-ok', pregnancy_id: pregId, entry_date: '2026-12-13',
          content: '<p>看图</p><img src="/api/v1/daily-records/diary/abc123.jpg">',
          image_urls: JSON.stringify(['/api/v1/daily-records/diary/abc123.jpg']) } }],
    }, token);
    ok('上传接口返回的日记插图地址可以写入', goodDiaryImg.body && goodDiaryImg.body.data.applied.includes('op-diary-img-ok'),
      goodDiaryImg.body && goodDiaryImg.body.data);

    // ---------- 待产清单条目（0.0.39 才补上 updated_at 的表）----------
    // 这张表原来没有 updated_at，手机勾一个就只能是「整表覆盖」；补列后要能判冲突，
    // 老库还得靠 db.js 的 migrateDb 用 created_at 回填（否则首拉看不到任何条目）。
    await gw(BASE, 'POST', '/api/v1/checklists/ensure-defaults', { pregnancy_id: pregId });
    const pullCl = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00&tables=checklist_item', null, token);
    const item = (pullCl.body.data.tables.checklist_item || [])[0];
    ok('待产清单条目能拉到且带 updated_at', !!item && !!item.updated_at, item);

    // updated_at 是秒级精度：同一秒里两次写的 timestamp 相同，第二笔会被当成"还是那一版"。
    // 这是已知口径（见 docs/mobile-sync-protocol.md 第九节），所以先跨过秒边界再验。
    await new Promise((r) => setTimeout(r, 1100));

    const checkCl = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-cl-check', table: 'checklist_item', id: item.id,
        base_updated_at: item.updated_at, data: { is_checked: 1 } }],
    }, token);
    ok('清单勾选状态能写回', checkCl.body && checkCl.body.data.applied.includes('op-cl-check'), checkCl.body && checkCl.body.data);

    // updated_at 是秒级精度：同一秒里两次写的 timestamp 相同，第二笔会被当成"还是那一版"。
    // 这是已知口径（见 docs/mobile-sync-protocol.md 第九节），测试里先跨过秒边界再验冲突。
    await new Promise((r) => setTimeout(r, 1100));
    const staleCl = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-cl-stale', table: 'checklist_item', id: item.id,
        base_updated_at: item.updated_at, data: { is_checked: 0 } }],
    }, token);
    ok('拿旧版本再改一笔 → 转冲突，不覆盖刚勾的', staleCl.body && staleCl.body.data.conflicts.length === 1,
      staleCl.body && staleCl.body.data);

    const pullCl2 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00&tables=checklist_item', null, token);
    const item2 = (pullCl2.body.data.tables.checklist_item || []).find((r) => r.id === item.id);
    const delCl = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-cl-del', op: 'delete', table: 'checklist_item', id: item.id, base_updated_at: item2.updated_at }],
    }, token);
    ok('清单条目删除 applied', delCl.body && delCl.body.data.applied.includes('op-cl-del'), delCl.body && delCl.body.data);

    // ---------- 冲突：不覆盖 ----------
    const badBase = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-diary-bad', table: 'diary_entry', id: diaryId,
        base_updated_at: '2000-01-01 00:00:00', data: { content: '被别人抢先改的版本' } }],
    }, token);
    ok('错误 base 的修改转冲突', badBase.body && badBase.body.data.conflicts.length === 1, badBase.body);

    const pull2 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    const stillDiary = (pull2.body.data.tables.diary_entry || []).find((r) => r.id === diaryId);
    ok('冲突时服务器那份没被覆盖', !!stillDiary && stillDiary.content === '第一版', stillDiary && stillDiary.content);

    const conflicts = await gw(BASE, 'GET', '/api/v1/sync/conflicts');
    const cDel = (conflicts.body.data || []).find((c) => c.row_id === diaryId);
    ok('冲突列表带服务器当前行与差异字段', !!cDel && cDel.server_exists === true
      && Array.isArray(cDel.changed_fields) && cDel.changed_fields.includes('content'), cDel && cDel.changed_fields);
    ok('冲突列表带中文表名', !!cDel && cDel.table_label === '日记', cDel && cDel.table_label);

    // ---------- 删除同步 ----------
    const delBad = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-del-bad', op: 'delete', table: 'diary_entry', id: diaryId,
        base_updated_at: '2000-01-01 00:00:00' }],
    }, token);
    ok('错误 base 的删除也转冲突（不替人删）', delBad.body && delBad.body.data.conflicts.length === 1
      && delBad.body.data.conflicts[0].op === 'delete', delBad.body);

    const drId = 'dr-suite-1';
    await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-dr', table: 'daily_record', id: drId,
        data: { id: drId, pregnancy_id: pregId, record_date: '2026-12-01', weight: 60 } }],
    }, token);
    const pull3 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    const drRow = (pull3.body.data.tables.daily_record || []).find((r) => r.id === drId);
    ok('每日记录写入', !!drRow, null);

    const delOk = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-del-dr', op: 'delete', table: 'daily_record', id: drId, base_updated_at: drRow.updated_at }],
    }, token);
    ok('正确 base 的删除 applied', delOk.body && delOk.body.data.applied.includes('op-del-dr'), delOk.body);

    const pull4 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    ok('删掉的行不在拉取结果里', !(pull4.body.data.tables.daily_record || []).some((r) => r.id === drId), null);
    ok('删除留痕随拉取下发', pull4.body.data.deletions.some((d) => d.id === drId && d.table === 'daily_record'),
      pull4.body.data.deletions);

    const delAgain = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-del-dr-2', op: 'delete', table: 'daily_record', id: drId, base_updated_at: drRow.updated_at }],
    }, token);
    ok('重复删除幂等（算 applied）', delAgain.body && delAgain.body.data.applied.includes('op-del-dr-2'), delAgain.body);

    // 同一 id 又写回来：留痕必须抹掉，否则客户端刚写的数据会被自己的删除通知删掉
    await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-dr-again', table: 'daily_record', id: drId,
        data: { id: drId, pregnancy_id: pregId, record_date: '2026-12-02', weight: 61 } }],
    }, token);
    const pull5 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    ok('写回同一 id 后删除留痕被清除', !pull5.body.data.deletions.some((d) => d.id === drId), pull5.body.data.deletions);

    // ---------- 上传：声明 sha256 + 落盘复核 ----------
    // 签名对 multipart 只能锁大小，文件内容靠「声明 sha256（进签名）+ 落盘后复核」兜住。
    const upPreg = 'preg-upload-1';
    await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-up-preg', table: 'pregnancy', id: upPreg,
        data: { id: upPreg, last_period_date: '2026-09-01', due_date: '2027-06-08' } }],
    }, token);
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64');

    const upOk = await devUpload(port, '/photos', 'a.png', 'image/png', PNG, token,
      { fields: { pregnancy_id: upPreg, photo_type: 'belly' } });
    ok('声明 sha256 一致 → 上传成功', upOk.body && upOk.body.code === 0, upOk.body && upOk.body.message);

    const upBad = await devUpload(port, '/photos', 'b.png', 'image/png', PNG, token,
      { declaredSha: 'a'.repeat(64), fields: { pregnancy_id: upPreg, photo_type: 'belly' } });
    ok('声明值与文件不符 → 400/1005 丢弃', upBad.status === 400 && upBad.body && upBad.body.code === 1005,
      { status: upBad.status, code: upBad.body && upBad.body.code });

    const upNoSha = await devUpload(port, '/photos', 'c.png', 'image/png', PNG, token,
      { declaredSha: null, fields: { pregnancy_id: upPreg, photo_type: 'belly' } });
    ok('上传没带 X-PJ-File-Sha256 → 401', upNoSha.status === 401,
      { status: upNoSha.status, msg: upNoSha.body && upNoSha.body.message });

    const upNotSigned = await devUpload(port, '/photos', 'd.png', 'image/png', PNG, token,
      { signWithSha: false, fields: { pregnancy_id: upPreg, photo_type: 'belly' } });
    ok('sha 头没进签名 → 401', upNotSigned.status === 401,
      { status: upNotSigned.status, msg: upNotSigned.body && upNotSigned.body.message });

    const stateUp = await dev(port, 'GET', '/sync/state', null, token);
    ok('state 广播了上传签名要求',
      !!(stateUp.body && stateUp.body.data.upload && stateUp.body.data.upload.signature
        && stateUp.body.data.upload.signature.header === 'X-PJ-File-Sha256'),
      stateUp.body && stateUp.body.data && stateUp.body.data.upload && stateUp.body.data.upload.signature);

    // ---------- 分块上传 / 断点续传 ----------
    // 手机在 4G 上一次 POST 传 30MB 断了就得从头来。四步链：init → chunk → complete → staged 入库。
    const BIG = Buffer.concat(Array.from({ length: 40 }, () => crypto.randomBytes(1024))); // 40KB，切成 3 块
    const bigSha = sha256Hex(BIG);

    const init1 = await dev(port, 'POST', '/uploads', {
      filename: 'big.png', mime: 'image/png', size: BIG.length, sha256: bigSha,
    }, token);
    const uploadId = init1.body && init1.body.data && init1.body.data.upload_id;
    ok('分块：建会话拿到 upload_id 与块大小',
      !!uploadId && init1.body.data.chunk_size > 0 && init1.body.data.offset === 0, init1.body);

    const st0 = await dev(port, 'GET', `/uploads/${uploadId}`, null, token);
    ok('分块：一开始 offset=0', st0.body && st0.body.data.offset === 0, st0.body && st0.body.data);

    const c1 = await devChunk(port, uploadId, 0, BIG.subarray(0, 16000), token);
    ok('分块：第一块收下并回报 offset', c1.body && c1.body.code === 0 && c1.body.data.offset === 16000, c1.body);

    // 断线重连后客户端不知道传到哪了：错 offset 必须回 409 + 当前 offset（而不是静默丢弃/从头覆盖）
    const wrongOffset = await devChunk(port, uploadId, 0, BIG.subarray(0, 16000), token);
    ok('分块：offset 不对 → 409 并告知已收到多少',
      wrongOffset.status === 409 && wrongOffset.body && wrongOffset.body.data
      && wrongOffset.body.data.offset === 16000, { status: wrongOffset.status, body: wrongOffset.body });

    const st1 = await dev(port, 'GET', `/uploads/${uploadId}`, null, token);
    ok('分块：状态查询给出续传点', st1.body && st1.body.data.offset === 16000, st1.body && st1.body.data);

    const completeTooEarly = await dev(port, 'POST', `/uploads/${uploadId}/complete`, {}, token);
    ok('分块：没收完就 complete → 409 + offset',
      completeTooEarly.status === 409 && completeTooEarly.body.data
      && completeTooEarly.body.data.offset === 16000, { status: completeTooEarly.status, body: completeTooEarly.body });

    const c2 = await devChunk(port, uploadId, 16000, BIG.subarray(16000), token);
    ok('分块：续传剩下的字节', c2.body && c2.body.data.offset === BIG.length, c2.body);

    const done1 = await dev(port, 'POST', `/uploads/${uploadId}/complete`, {}, token);
    ok('分块：complete 通过 sha256 校验', done1.body && done1.body.code === 0 && done1.body.data.ready === true,
      done1.body);

    const stagedOk = await devStaged(port, '/photos', uploadId, token, {});
    // /photos 要 pregnancy_id / photo_type —— 缺了必须被业务层挡下（说明确实走到了 /photos）
    ok('分块：staged 请求缺业务字段被业务层挡下（说明确实走到了 /photos）',
      stagedOk.body && stagedOk.body.code === 1001, stagedOk.body && stagedOk.body.message);

    // 正路：业务字段照旧放 JSON 体里
    const init2 = await dev(port, 'POST', '/uploads', {
      filename: 'big2.png', mime: 'image/png', size: BIG.length, sha256: bigSha,
    }, token);
    const uploadId2 = init2.body.data.upload_id;
    await devChunk(port, uploadId2, 0, BIG, token);
    await dev(port, 'POST', `/uploads/${uploadId2}/complete`, {}, token);
    const staged2 = await devStaged(port, '/photos', uploadId2, token, { pregnancy_id: upPreg, photo_type: 'belly' });
    ok('分块：staged 消费 → 走原有 /photos 入库', staged2.body && staged2.body.code === 0, staged2.body);
    const newPhotoId = staged2.body && staged2.body.data && staged2.body.data.id;

    const reConsume = await devStaged(port, '/photos', uploadId2, token, { pregnancy_id: upPreg, photo_type: 'belly' });
    ok('分块：同一个 upload_id 不能消费第二次', reConsume.status === 404,
      { status: reConsume.status, body: reConsume.body });

    if (newPhotoId) {
      const back = await devGetBytes(port, `/photos/${newPhotoId}/file`, token);
      ok('分块：入库那张图的字节与本地一致（断点续传没拼错）',
        back.status === 200 && sha256Hex(back.bytes) === bigSha,
        { status: back.status, len: back.bytes.length });
    } else {
      ok('分块：入库那张图的字节与本地一致（断点续传没拼错）', false, '没有拿到 photo id');
    }

    // 内容与声明不符：complete 必须拒，且会话作废（别让人对着坏文件反复续传）
    const BAD = Buffer.from('this is not the file you declared');
    const init3 = await dev(port, 'POST', '/uploads', {
      filename: 'bad.png', mime: 'image/png', size: BAD.length, sha256: 'b'.repeat(64),
    }, token);
    const uploadId3 = init3.body.data.upload_id;
    await devChunk(port, uploadId3, 0, BAD, token);
    const badComplete = await dev(port, 'POST', `/uploads/${uploadId3}/complete`, {}, token);
    ok('分块：sha256 不符 → 400 并作废会话', badComplete.status === 400
      && (await dev(port, 'GET', `/uploads/${uploadId3}`, null, token)).status === 404,
      { status: badComplete.status, body: badComplete.body });

    // 会话绑设备：另一台配对设备拿到 upload_id 也用不了
    const code2 = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {});
    const key1 = signKey;
    const paired2 = await dev(port, 'POST', '/devices/pair', { code: code2.body.data.code, name: '第二台' });
    const token2 = paired2.body.data.token;
    const key2 = paired2.body.data.sign_key;
    const init4 = await dev(port, 'POST', '/uploads', {
      filename: 'k.png', mime: 'image/png', size: PNG.length, sha256: sha256Hex(PNG),
    }, token);
    const uploadId4 = init4.body.data.upload_id;
    signKey = key2;
    const otherStat = await dev(port, 'GET', `/uploads/${uploadId4}`, null, token2);
    const otherComplete = await dev(port, 'POST', `/uploads/${uploadId4}/complete`, {}, token2);
    signKey = key1;
    ok('分块：别的设备看不到也用不了这个会话',
      otherStat.status === 404 && otherComplete.status === 404,
      { stat: otherStat.status, complete: otherComplete.status });

    // 网关（网页端）不许用分块通道
    const gwUpload = await gw(BASE, 'POST', '/api/v1/uploads', { filename: 'x.png', size: 10, sha256: 'c'.repeat(64) });
    ok('分块：网关请求 403（只给已配对客户端）', gwUpload.status === 403, gwUpload.status);

    // 体积闸门：声明 501MB / 单块超限
    const tooBig = await dev(port, 'POST', '/uploads', {
      filename: 'huge.bin', mime: 'application/octet-stream', size: 501 * 1024 * 1024, sha256: 'd'.repeat(64),
    }, token);
    ok('分块：超过 500MB 直接拒', tooBig.status === 413, tooBig.status);
    const init5 = await dev(port, 'POST', '/uploads', {
      filename: 'huge2.bin', mime: 'application/octet-stream', size: 90 * 1024 * 1024, sha256: 'e'.repeat(64),
    }, token);
    const hugeChunk = await devChunk(port, init5.body.data.upload_id, 0, Buffer.alloc(9 * 1024 * 1024, 1), token);
    ok('分块：单块超过 8MB 拒绝', hugeChunk.status === 413, hugeChunk.status);

    // ---------- 分块入参契约：size 只收 JSON 正整数、offset 只收十进制非负整数（P3-40） ----------
    // 旧实现用 `Number(size)` 隐式转换：true→1、[5]→5、"100"→100 都能建出会话；1.5 更糟 ——
    // append 只能按整字节加、complete 要求 got === meta.size，这个会话永远凑不齐，只能等 24h TTL。
    const countSess = () => { try { return fs.readdirSync(path.join(DATA_DIR, '.upload-sessions')).length; } catch (e) { return 0; } };
    const sessBefore = countSess();
    const BAD_SIZES = [
      ['true（布尔）', true],
      ['[5]（数组）', [5]],
      ['"100"（数字字符串）', '100'],
      ['1.5（小数）', 1.5],
    ];
    for (const [label, bad] of BAD_SIZES) {
      const r = await dev(port, 'POST', '/uploads', {
        filename: 'x.png', mime: 'image/png', size: bad, sha256: 'f'.repeat(64),
      }, token);
      ok(`分块：size=${label} 被 400 拒（必须是 JSON 正整数）`,
        r.status === 400 && r.body && r.body.code === 1001 && /正整数/.test(String(r.body.message || '')),
        { status: r.status, body: r.body });
    }
    ok('分块：被拒的 init 不在 .upload-sessions 里留会话目录', countSess() === sessBefore,
      { before: sessBefore, after: countSess() });

    // 最小合法值 size=1 仍收；随后用 1 字节会话验 offset 的字面量口径
    const ONE_BYTE = Buffer.from([7]);
    const initOne = await dev(port, 'POST', '/uploads', {
      filename: 'one.bin', mime: 'application/octet-stream', size: 1, sha256: sha256Hex(ONE_BYTE),
    }, token);
    const oneId = initOne.body && initOne.body.data && initOne.body.data.upload_id;
    ok('分块：size=1（最小正整数）照常建会话', !!oneId, initOne.body);
    if (oneId) {
      const offEmpty = await devChunk(port, oneId, '', ONE_BYTE, token);
      ok('分块：offset 空串（?offset=）→ 400，不当成 0 收下', offEmpty.status === 400,
        { status: offEmpty.status, body: offEmpty.body });
      const offHex = await devChunk(port, oneId, '0x0', ONE_BYTE, token);
      ok('分块：offset 十六进制（?offset=0x0）→ 400', offHex.status === 400,
        { status: offHex.status, body: offHex.body });
      const offFloat = await devChunk(port, oneId, '0.0', ONE_BYTE, token);
      ok('分块：offset 小数写法（?offset=0.0）→ 400', offFloat.status === 400,
        { status: offFloat.status, body: offFloat.body });
      const offOk = await devChunk(port, oneId, 0, ONE_BYTE, token);
      ok('分块：纯十进制 offset=0 正常收下（对照）', offOk.body && offOk.body.code === 0 && offOk.body.data.offset === 1,
        offOk.body);
      const oneDone = await dev(port, 'POST', `/uploads/${oneId}/complete`, {}, token);
      ok('分块：1 字节会话 complete 通过（size=1 真能收完）',
        oneDone.body && oneDone.body.code === 0 && oneDone.body.data.ready === true, oneDone.body);
      await dev(port, 'DELETE', `/uploads/${oneId}`, null, token);
      ok('分块：1 字节会话删除后 .upload-sessions 计数回到初值', countSess() === sessBefore,
        { before: sessBefore, after: countSess() });
    }

    // ---------- 分块 fs 异常归一：会话被并发清掉 → 404，存储写失败 → 500 人话 + retryable，不透 DATA_DIR 路径（P3-42） ----------
    // 旧实现里 fs 报错原文（`ENOENT: ... rename '<repo>\.upload-sessions\<id>\part' -> ...`）从服务层裸冒到
    // routes/uploads.js 的 _fail → 400 + e.message：fnos 模式被出口脱敏整句换成通用「操作失败，请稍后重试」，
    // 客户端分不清「会话没了、重新 init」与「NAS 暂时写不进、字节先留着」；dev 模式还会把 DATA_DIR 绝对路径吐出去。
    {
      const sessDirOf = (id) => path.join(DATA_DIR, '.upload-sessions', id);

      // (a) complete 之后 part 被并发清掉（meta 还在、state=ready）：带 X-PJ-Staged-Upload 收尾应回 404/1006 + 业务文案，并清掉空壳会话
      const beforeA = countSess();
      const initGone = await dev(port, 'POST', '/uploads', {
        filename: 'gone.png', mime: 'image/png', size: ONE_BYTE.length, sha256: sha256Hex(ONE_BYTE),
      }, token);
      const goneId = initGone.body && initGone.body.data && initGone.body.data.upload_id;
      await devChunk(port, goneId, 0, ONE_BYTE, token);
      await dev(port, 'POST', `/uploads/${goneId}/complete`, {}, token);
      fs.rmSync(path.join(sessDirOf(goneId), 'part'), { force: true });
      const stagedGone = await devStaged(port, '/photos', goneId, token, { pregnancy_id: upPreg, photo_type: 'belly' });
      ok('分块：收尾时 part 被并发清掉 → 404 + code 1006 + 业务文案「上传会话不存在或已过期」（不是 400 + 通用脱敏文案）',
        stagedGone.status === 404 && stagedGone.body && stagedGone.body.code === 1006
        && stagedGone.body.message === '上传会话不存在或已过期',
        { status: stagedGone.status, body: stagedGone.body });
      ok('分块：并发 ENOENT 后空壳会话目录被清掉（.upload-sessions 计数回初值）',
        !fs.existsSync(sessDirOf(goneId)) && countSess() === beforeA,
        { dirExists: fs.existsSync(sessDirOf(goneId)), before: beforeA, after: countSess() });

      // (b) append 写盘遇到非 ENOENT 的 fs 错误（part 位置被占成目录 → EISDIR）：500 + 固定人话，不透 errno / 路径
      const initDir = await dev(port, 'POST', '/uploads', {
        filename: 'isdir.png', mime: 'image/png', size: 65536, sha256: 'e'.repeat(64),
      }, token);
      const dirId = initDir.body && initDir.body.data && initDir.body.data.upload_id;
      fs.rmSync(path.join(sessDirOf(dirId), 'part'), { force: true });
      fs.mkdirSync(path.join(sessDirOf(dirId), 'part'));
      const statDir = await dev(port, 'GET', `/uploads/${dirId}`, null, token);
      const dirOffset = statDir.body && statDir.body.data && statDir.body.data.offset;
      const chunkOnDir = await devChunk(port, dirId, dirOffset, ONE_BYTE, token);
      ok('分块：append 遇到 fs 写错误（part 被占成目录）→ 500 + 固定人话，不透 errno / 路径',
        chunkOnDir.status === 500 && chunkOnDir.body && chunkOnDir.body.code === 1001
        && chunkOnDir.body.message === '上传暂存写入失败，请稍后重试'
        && chunkOnDir.body.retryable === undefined,
        { status: chunkOnDir.status, body: chunkOnDir.body });
      const delDir = await dev(port, 'DELETE', `/uploads/${dirId}`, null, token);
      ok('分块：fs 写错误后会话仍可 DELETE 清理，计数回初值',
        delDir.status === 200 && countSess() === beforeA,
        { status: delDir.status, after: countSess(), before: beforeA });

      // (c) 服务层逐类 errno 故障注入（子进程 + 临时 STORAGE_DIR，不碰仓库 data 目录）
      const FSERR_DIR = path.join(os.tmpdir(), `pj-chunk-fserr-${process.pid}`);
      fs.rmSync(FSERR_DIR, { recursive: true, force: true });
      const stubFs = [
        "const fs = require('fs');",
        "const path = require('path');",
        "const crypto = require('crypto');",
        "const { EventEmitter } = require('events');",
        `const SERVER_DIR = ${JSON.stringify(SERVER_DIR)};`,
        "const cu = require(path.join(SERVER_DIR, 'services', 'chunked-upload.js'));",
        "const DEV = 'dev-fserr-test';",
        "const sha = crypto.createHash('sha256').update(Buffer.from('0123456789')).digest('hex');",
        "const realAppend = fs.appendFileSync, realRead = fs.createReadStream, realMkdir = fs.mkdirSync, realRename = fs.renameSync, realWrite = fs.writeFileSync;",
        "function mkErr(code, msg) { const e = new Error(msg); e.code = code; return e; }",
        "function grab(fn) { try { fn(); return { ok: true }; } catch (e) { return { status: e.status, message: e.message, retryable: e.retryable === true }; } }",
        "(async () => {",
        "  const out = {};",
        "  const a = cu.create({ deviceId: DEV, filename: 'a.png', mime: 'image/png', size: 10, sha256: sha });",
        "  const partA = path.join(cu._roots.SESSION_ROOT, a.upload_id, 'part');",
        "  fs.appendFileSync = () => { throw mkErr('ENOSPC', \"ENOSPC: no space left on device, write '\" + partA + \"'\"); };",
        "  out.enospc = grab(() => cu.append(a.upload_id, DEV, 0, Buffer.from('0123456789')));",
        "  fs.appendFileSync = () => { throw mkErr('EACCES', \"EACCES: permission denied, open '\" + partA + \"'\"); };",
        "  out.eacces = grab(() => cu.append(a.upload_id, DEV, 0, Buffer.from('0123456789')));",
        "  fs.appendFileSync = () => { throw mkErr('ENOENT', \"ENOENT: no such file or directory, open '\" + partA + \"'\"); };",
        "  out.enoentAppend = grab(() => cu.append(a.upload_id, DEV, 0, Buffer.from('0123456789')));",
        "  fs.appendFileSync = realAppend;",
        "  cu.append(a.upload_id, DEV, 0, Buffer.from('0123456789'));",
        "  const b = cu.create({ deviceId: DEV, filename: 'b.png', mime: 'image/png', size: 10, sha256: sha });",
        "  cu.append(b.upload_id, DEV, 0, Buffer.from('0123456789'));",
        "  fs.createReadStream = () => { const ee = new EventEmitter(); process.nextTick(() => ee.emit('error', mkErr('ENOENT', \"ENOENT: no such file or directory, open '\" + path.join(cu._roots.SESSION_ROOT, b.upload_id, 'part') + \"'\"))); return ee; };",
        "  try { await cu.complete(b.upload_id, DEV); out.enoentComplete = { ok: true }; } catch (e) { out.enoentComplete = { status: e.status, message: e.message, retryable: e.retryable === true }; }",
        "  fs.createReadStream = realRead;",
        "  const c = cu.create({ deviceId: DEV, filename: 'c.png', mime: 'image/png', size: 10, sha256: sha });",
        "  cu.append(c.upload_id, DEV, 0, Buffer.from('0123456789'));",
        "  fs.renameSync = () => { throw mkErr('EACCES', \"EACCES: permission denied, rename '/x/meta.json.tmp' -> '/x/meta.json'\"); };",
        "  try { await cu.complete(c.upload_id, DEV); out.eaccesMeta = { ok: true }; } catch (e) { out.eaccesMeta = { status: e.status, message: e.message, retryable: e.retryable === true }; }",
        "  fs.renameSync = realRename;",
        "  const d = cu.create({ deviceId: DEV, filename: 'd.png', mime: 'image/png', size: 10, sha256: sha });",
        "  cu.append(d.upload_id, DEV, 0, Buffer.from('0123456789'));",
        "  await cu.complete(d.upload_id, DEV);",
        "  fs.renameSync = () => { throw mkErr('ENOENT', \"ENOENT: no such file or directory, rename '\" + path.join(cu._roots.SESSION_ROOT, d.upload_id, 'part') + \"'\"); };",
        "  out.enoentConsume = grab(() => cu.consume(d.upload_id, DEV));",
        "  fs.renameSync = realRename;",
        "  const e2 = cu.create({ deviceId: DEV, filename: 'e.png', mime: 'image/png', size: 10, sha256: sha });",
        "  cu.append(e2.upload_id, DEV, 0, Buffer.from('0123456789'));",
        "  await cu.complete(e2.upload_id, DEV);",
        "  fs.rmSync(path.join(cu._roots.SESSION_ROOT, e2.upload_id, 'part'), { force: true });",
        "  out.missingPartConsume = grab(() => cu.consume(e2.upload_id, DEV));",
        "  out.missingPartDirGone = !fs.existsSync(path.join(cu._roots.SESSION_ROOT, e2.upload_id));",
        "  const nBefore = fs.readdirSync(cu._roots.SESSION_ROOT).length;",
        "  fs.writeFileSync = () => { throw mkErr('ENOSPC', \"ENOSPC: no space left on device, write '\" + path.join(cu._roots.SESSION_ROOT, 'x', 'part') + \"'\"); };",
        "  out.enospcCreate = grab(() => cu.create({ deviceId: DEV, filename: 'f.png', mime: 'image/png', size: 10, sha256: sha }));",
        "  out.enospcCreateLeak = fs.readdirSync(cu._roots.SESSION_ROOT).length - nBefore;",
        "  fs.writeFileSync = () => { throw mkErr('ENOENT', \"ENOENT: no such file or directory, open '/vol1/data/.upload-sessions/x/part'\"); };",
        "  const nBefore2 = fs.readdirSync(cu._roots.SESSION_ROOT).length;",
        "  out.enoentCreate = grab(() => cu.create({ deviceId: DEV, filename: 'g2.png', mime: 'image/png', size: 10, sha256: sha }));",
        "  out.enoentCreateLeak = fs.readdirSync(cu._roots.SESSION_ROOT).length - nBefore2;",
        "  fs.writeFileSync = realWrite;",
        "  fs.mkdirSync = () => { throw mkErr('EROFS', \"EROFS: read-only file system, mkdir '/vol1/x'\"); };",
        "  out.erofsCreate = grab(() => cu.create({ deviceId: DEV, filename: 'g.png', mime: 'image/png', size: 10, sha256: sha }));",
        "  fs.mkdirSync = realMkdir;",
        "  cu.stopPruneTimer();",
        "  console.log('FSERR_OUT ' + JSON.stringify(out));",
        "  process.exit(0);",
        "})();",
      ].join('\n');
      const rrFs = spawnSync(process.execPath, ['-e', stubFs], {
        env: Object.assign({}, process.env, { STORAGE_DIR: FSERR_DIR, DATA_DIR: FSERR_DIR, TRIM_PKGVAR: FSERR_DIR }),
        encoding: 'utf8', timeout: 15000,
      });
      let fsr = null;
      try { fsr = JSON.parse(String(rrFs.stdout || '').split('FSERR_OUT ').pop().trim().split('\n')[0]); } catch (e) { /* 断言里报 */ }
      ok('fs 异常归一子进程跑通', rrFs.status === 0 && !!fsr,
        { status: rrFs.status, out: String(rrFs.stdout || '').slice(-400), err: String(rrFs.stderr || '').slice(-400) });
      const noPathLeak = (m) => typeof m === 'string'
        && !/upload-sessions|upload-staging|[A-Za-z]:[\\/]|ENOENT|EACCES|EROFS|ENOSPC|EISDIR/.test(m);
      ok('fs：append 遇 ENOSPC → 500 +「NAS 磁盘空间不足…」+ retryable:true，不透路径',
        !!fsr && fsr.enospc.status === 500 && fsr.enospc.message === 'NAS 磁盘空间不足，上传暂存没有写进去'
        && fsr.enospc.retryable === true && noPathLeak(fsr.enospc.message), fsr && fsr.enospc);
      ok('fs：append 遇 EACCES → 500 +「NAS 上的上传暂存目录暂时不能写入…」+ retryable:true',
        !!fsr && fsr.eacces.status === 500 && fsr.eacces.message === 'NAS 上的上传暂存目录暂时不能写入（权限或只读）'
        && fsr.eacces.retryable === true && noPathLeak(fsr.eacces.message), fsr && fsr.eacces);
      ok('fs：append 遇 ENOENT → 404「上传会话不存在或已过期」（不是 400 + 路径原文）',
        !!fsr && fsr.enoentAppend.status === 404 && fsr.enoentAppend.message === '上传会话不存在或已过期'
        && noPathLeak(fsr.enoentAppend.message), fsr && fsr.enoentAppend);
      ok('fs：complete 校验时 part 被清掉（sha256File ENOENT）→ 404 会话不存在',
        !!fsr && fsr.enoentComplete.status === 404 && fsr.enoentComplete.message === '上传会话不存在或已过期',
        fsr && fsr.enoentComplete);
      ok('fs：complete 写 meta 遇 EACCES → 500 + 只读/权限人话 + retryable:true',
        !!fsr && fsr.eaccesMeta.status === 500 && fsr.eaccesMeta.message === 'NAS 上的上传暂存目录暂时不能写入（权限或只读）'
        && fsr.eaccesMeta.retryable === true, fsr && fsr.eaccesMeta);
      ok('fs：consume 时 rename ENOENT → 404（part 还在不误删会话）',
        !!fsr && fsr.enoentConsume.status === 404 && fsr.enoentConsume.message === '上传会话不存在或已过期',
        fsr && fsr.enoentConsume);
      ok('fs：consume 时 part 真没了 → 404 且空壳会话目录清掉',
        !!fsr && fsr.missingPartConsume.status === 404 && fsr.missingPartDirGone === true,
        fsr && { r: fsr.missingPartConsume, gone: fsr.missingPartDirGone });
      ok('fs：create 写 part 遇 ENOSPC → 500 磁盘满人话 + retryable:true，且不留半截会话目录',
        !!fsr && fsr.enospcCreate.status === 500 && fsr.enospcCreate.message === 'NAS 磁盘空间不足，上传暂存没有写进去'
        && fsr.enospcCreate.retryable === true && fsr.enospcCreateLeak === 0,
        fsr && { r: fsr.enospcCreate, leak: fsr.enospcCreateLeak });
      ok('fs：create 遇 ENOENT（存储根目录不可用）→ 500 通用文案而不是 404 会话不存在，且不留半截会话目录',
        !!fsr && fsr.enoentCreate.status === 500 && fsr.enoentCreate.message === '上传暂存写入失败，请稍后重试'
        && fsr.enoentCreate.retryable === false && fsr.enoentCreateLeak === 0,
        fsr && { r: fsr.enoentCreate, leak: fsr.enoentCreateLeak });
      ok('fs：create 遇 EROFS → 500 只读/权限人话 + retryable:true',
        !!fsr && fsr.erofsCreate.status === 500 && fsr.erofsCreate.message === 'NAS 上的上传暂存目录暂时不能写入（权限或只读）'
        && fsr.erofsCreate.retryable === true, fsr && fsr.erofsCreate);
      fs.rmSync(FSERR_DIR, { recursive: true, force: true });

      // (d) routes/uploads.js：服务层抛出无 status 的未预期异常 → 固定 500 不透原文/路径；带 retryable 的存储错误把 retryable 透给客户端
      const stubRoute = [
        "const path = require('path');",
        `const SERVER_DIR = ${JSON.stringify(SERVER_DIR)};`,
        "const cuPath = require.resolve(path.join(SERVER_DIR, 'services', 'chunked-upload.js'));",
        "let mode = 'unexpected';",
        "require.cache[cuPath] = { id: cuPath, filename: cuPath, loaded: true, exports: {",
        "  create() {",
        "    if (mode === 'unexpected') throw new TypeError(\"Cannot read properties of undefined (reading 'x') at D:\\\\secret\\\\chunked.js\");",
        "    if (mode === 'retryable') throw Object.assign(new Error('NAS 磁盘空间不足，上传暂存没有写进去'), { status: 500, retryable: true });",
        "    throw Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });",
        "  },",
        "} };",
        "const router = require(path.join(SERVER_DIR, 'routes', 'uploads.js'));",
        "function postHandler() {",
        "  const layer = router.stack.find((l) => l.route && l.route.path === '/uploads' && l.route.methods && l.route.methods.post);",
        "  const hs = layer.route.stack; return hs[hs.length - 1].handle;",
        "}",
        "function call(m) {",
        "  mode = m;",
        "  const res = { code: 0, body: null, status(s) { this.code = s; return this; }, json(b) { this.body = b; return this; } };",
        "  postHandler()({ _deviceChannel: true, state: { device_id: 'dev-x' }, body: { filename: 'a.png', mime: 'image/png', size: 1, sha256: 'a'.repeat(64) }, ip: '127.0.0.1' }, res);",
        "  return { status: res.code, body: res.body };",
        "}",
        "const out = { unexpected: call('unexpected'), retryable: call('retryable'), gone: call('gone') };",
        "console.log('ROUTE_OUT ' + JSON.stringify(out));",
        "process.exit(0);",
      ].join('\n');
      const rrRoute = spawnSync(process.execPath, ['-e', stubRoute], {
        env: Object.assign({}, process.env, { STORAGE_DIR: FSERR_DIR, DATA_DIR: FSERR_DIR, TRIM_PKGVAR: FSERR_DIR }),
        encoding: 'utf8', timeout: 15000,
      });
      let rtr = null;
      try { rtr = JSON.parse(String(rrRoute.stdout || '').split('ROUTE_OUT ').pop().trim().split('\n')[0]); } catch (e) { /* 断言里报 */ }
      ok('routes/uploads 未预期异常子进程跑通', rrRoute.status === 0 && !!rtr,
        { status: rrRoute.status, out: String(rrRoute.stdout || '').slice(-400), err: String(rrRoute.stderr || '').slice(-400) });
      ok('routes：服务层抛出无 status 的 TypeError → 500 + 固定文案，不透原文/路径',
        !!rtr && rtr.unexpected.status === 500 && rtr.unexpected.body.code === 1001
        && rtr.unexpected.body.message === '上传服务暂时不可用，请稍后重试'
        && !/Cannot read|secret|D:/.test(JSON.stringify(rtr.unexpected.body)), rtr && rtr.unexpected);
      ok('routes：存储类可重试错误 → 500 + body.retryable=true 透传给客户端',
        !!rtr && rtr.retryable.status === 500 && rtr.retryable.body.retryable === true
        && rtr.retryable.body.message === 'NAS 磁盘空间不足，上传暂存没有写进去', rtr && rtr.retryable);
      ok('routes：404 业务错误 → code 1006 照旧',
        !!rtr && rtr.gone.status === 404 && rtr.gone.body.code === 1006
        && rtr.gone.body.message === '上传会话不存在或已过期', rtr && rtr.gone);
    }

    // 目标口子上限：init 在传字节之前就按真实闸门拒掉（fail-fast，别把注定被收尾驳回的大块白传）
    const MB = 1024 * 1024;
    const diaryBig = await dev(port, 'POST', '/uploads', {
      filename: 'note.jpg', mime: 'image/jpeg', size: 6 * MB, sha256: 'f'.repeat(64), target: 'diary_image',
    }, token);
    ok('分块：日记插图 6MB 超 5MB 闸门，init 即拒', diaryBig.status === 413, diaryBig.status);

    const reportBig = await dev(port, 'POST', '/uploads', {
      filename: 'report.pdf', mime: 'application/pdf', size: 60 * MB, sha256: 'f'.repeat(64), target: 'checkup_report',
    }, token);
    ok('分块：检查单报告 60MB 超 50MB 闸门，init 即拒', reportBig.status === 413, reportBig.status);

    const photoBig = await dev(port, 'POST', '/uploads', {
      filename: 'big.mp4', mime: 'video/mp4', size: 501 * MB, sha256: 'a'.repeat(64), target: 'photo',
    }, token);
    ok('分块：相册照片/视频 501MB 超 500MB 闸门，init 即拒', photoBig.status === 413, photoBig.status);

    const photoOk = await dev(port, 'POST', '/uploads', {
      filename: 'big.png', mime: 'image/png', size: 60 * MB, sha256: 'a'.repeat(64), target: 'photo',
    }, token);
    ok('分块：相册照片 60MB 在 500MB 内放行，max_bytes 对应相册口子',
      photoOk.body && photoOk.body.code === 0 && photoOk.body.data.max_bytes === 500 * MB, photoOk.body);
    if (photoOk.body && photoOk.body.data && photoOk.body.data.upload_id) {
      await dev(port, 'DELETE', `/uploads/${photoOk.body.data.upload_id}`, null, token);
    }

    const diaryOk = await dev(port, 'POST', '/uploads', {
      filename: 'note.jpg', mime: 'image/jpeg', size: 4 * MB, sha256: 'b'.repeat(64), target: 'diary_image',
    }, token);
    ok('分块：日记插图 4MB 在 5MB 内放行，max_bytes 对应日记口子',
      diaryOk.body && diaryOk.body.code === 0 && diaryOk.body.data.max_bytes === 5 * MB, diaryOk.body);
    if (diaryOk.body && diaryOk.body.data && diaryOk.body.data.upload_id) {
      await dev(port, 'DELETE', `/uploads/${diaryOk.body.data.upload_id}`, null, token);
    }

    const unknownTarget = await dev(port, 'POST', '/uploads', {
      filename: 'x.bin', mime: 'application/octet-stream', size: 60 * MB, sha256: 'c'.repeat(64), target: 'weird',
    }, token);
    ok('分块：认不出的目标回退通用 500MB 上限',
      unknownTarget.body && unknownTarget.body.code === 0 && unknownTarget.body.data.max_bytes === 500 * MB, unknownTarget.body);
    if (unknownTarget.body && unknownTarget.body.data && unknownTarget.body.data.upload_id) {
      await dev(port, 'DELETE', `/uploads/${unknownTarget.body.data.upload_id}`, null, token);
    }

    // ---------- 冲突结案（采纳客户端的删除） ----------
    const delConflict = (await gw(BASE, 'GET', '/api/v1/sync/conflicts')).body.data
      .find((c) => c.row_id === diaryId && c.client_is_delete);
    ok('删除类冲突被标记', !!delConflict, null);
    const resolved = await gw(BASE, 'POST', `/api/v1/sync/conflicts/${delConflict.id}/resolve`, { resolution: 'client' });
    ok('采纳客户端删除成功', resolved.body && resolved.body.code === 0, resolved.body);

    const pull6 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    ok('日记已被真的删掉', !(pull6.body.data.tables.diary_entry || []).some((r) => r.id === diaryId), null);
    ok('删除日记也留了痕', pull6.body.data.deletions.some((d) => d.id === diaryId), pull6.body.data.deletions);

    // ---------- 级联删除也要留痕 ----------
    const pregNow = (pull6.body.data.tables.pregnancy || []).find((r) => r.id === pregId);
    const delPreg = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-del-preg', op: 'delete', table: 'pregnancy', id: pregId, base_updated_at: pregNow.updated_at }],
    }, token);
    ok('删除孕期 applied', delPreg.body && delPreg.body.data.applied.includes('op-del-preg'), delPreg.body);
    const pull7 = await dev(port, 'GET', '/sync/pull?since=1970-01-01%2000:00:00', null, token);
    ok('子表随级联删除也留痕', pull7.body.data.deletions.some((d) => d.id === drId && d.table === 'daily_record'),
      pull7.body.data.deletions);

    // ---------- 白名单 / 上限 ----------
    const forbidden = await dev(port, 'POST', '/sync/push', {
      ops: [{ op_id: 'op-dev', table: 'device', id: 'x', data: { id: 'x', name: 'evil' } }],
    }, token);
    ok('凭据表拒收', forbidden.body && forbidden.body.data.rejected.length === 1, forbidden.body);

    const tooMany = Array.from({ length: 201 }, (_, i) => ({
      op_id: `bulk-${i}`, table: 'daily_record', id: `bulk-${i}`,
      data: { id: `bulk-${i}`, pregnancy_id: pregId, record_date: '2026-12-03' },
    }));
    const bulk = await dev(port, 'POST', '/sync/push', { ops: tooMany }, token);
    ok('超过 200 条整批拒绝', bulk.status === 400, bulk.status);

    // ---------- nonce 落库：进程重启后仍然挡得住重放 ----------
    // 内存去重表重启就没了。升级 / 崩溃 / NAS 重启是常态，攻击者只要抓一个窗口内的包
    // 等重启后重发就能重放一次。这里真的重启一次进程，再用同一个 nonce 重发。
    const rn = crypto.randomBytes(16).toString('hex');
    const rnTs = Math.floor(Date.now() / 1000);
    const beforeRestart = await dev(port, 'GET', '/sync/state', null, token, { nonce: rn, ts: rnTs });
    ok('重启前这条请求是通的', beforeRestart.status === 200, beforeRestart.status);

    child.kill();
    await new Promise((r) => setTimeout(r, 800));
    child = spawnServer();
    ok('服务进程重启后恢复', await waitUp(BASE));

    const replayAfterRestart = await dev(port, 'GET', '/sync/state', null, token, { nonce: rn, ts: rnTs });
    ok('重启后同一个 nonce 重放仍被拒（nonce 已落库）',
      replayAfterRestart.status === 401
      && /已经处理过/.test(String((replayAfterRestart.body || {}).message || '')),
      { status: replayAfterRestart.status, msg: replayAfterRestart.body && replayAfterRestart.body.message });

    // 重启后签名密钥、令牌都还在（备份里带 sign_key 的理由）：新 nonce 照常能用
    const afterRestart = await dev(port, 'GET', '/sync/state', null, token);
    ok('重启后新请求照常通过', afterRestart.status === 200, afterRestart.status);

    // ---------- 失败限流（按来源 IP 封 15 分钟） ----------
    // 放在最后：这一步会把一个来源 IP 封掉，前面的用例都还得能通。
    // 为什么不用 127.0.0.2 当"另一个来源"：Windows 的 loopback 会把所有 127/8 都报成
    // 127.0.0.1（实测），两边共用一个计数就测不出「互不牵连」。
    // 改成连本机的局域网地址：那样 socket 的来源地址就是 192.168.x.x，是真正不同的 key。
    const selfLan = (() => {
      for (const list of Object.values(os.networkInterfaces())) {
        for (const a of list || []) {
          if (a.family === 'IPv4' && !a.internal) return a.address;
        }
      }
      return null;
    })();
    const ATTACKER = selfLan || '127.0.0.1';
    const VICTIM = selfLan ? '127.0.0.1' : null;
    const codes = [];
    for (let i = 0; i < 8; i++) {
      const r = await dev(port, 'GET', '/sync/state', null, 'pj_' + 'a'.repeat(48), { host: ATTACKER });
      codes.push(r.status);
    }
    ok('伪造令牌先一律 401（8 次）', codes.every((c) => c === 401), { host: ATTACKER, codes });

    const blocked = await dev(port, 'GET', '/sync/state', null, 'pj_' + 'a'.repeat(48), { host: ATTACKER });
    ok('8 次失败后该来源被封 → 429', blocked.status === 429,
      { status: blocked.status, body: blocked.body });
    ok('429 带 retry_after 提示', !!(blocked.body && blocked.body.data && blocked.body.data.retry_after_s > 0),
      blocked.body && blocked.body.data);

    // 封禁是 IP 级的：这时**正确令牌**从被封来源来也得吃 429（否则等于没封）
    const goodButBlocked = await dev(port, 'GET', '/sync/state', null, token, { host: ATTACKER });
    ok('封禁期内正确令牌也进不来（IP 级闸门）', goodButBlocked.status === 429, goodButBlocked.status);

    if (VICTIM) {
      // 别的来源完全不受影响 —— 封禁不能变成"一个人试错，全家断网"
      const otherIp = await dev(port, 'GET', '/sync/state', null, token, { host: VICTIM });
      ok('别的来源不受牵连', otherIp.status === 200, otherIp.status);

      // 正常请求成功会清掉失败计数：抖一下不该被越攒越多
      const threeFails = [];
      for (let i = 0; i < 3; i++) {
        const r = await dev(port, 'GET', '/sync/state', null, 'pj_' + 'b'.repeat(48), { host: VICTIM });
        threeFails.push(r.status);
      }
      await dev(port, 'GET', '/sync/state', null, token, { host: VICTIM });
      for (let i = 0; i < 5; i++) {
        await dev(port, 'GET', '/sync/state', null, 'pj_' + 'b'.repeat(48), { host: VICTIM });
      }
      const stillOk = await dev(port, 'GET', '/sync/state', null, token, { host: VICTIM });
      ok('中途成功过就重新计数（不会攒到封禁）', threeFails.every((c) => c === 401) && stillOk.status === 200,
        { fails: threeFails, after: stillOk.status });
    } else {
      lines.push('  - 跳过「别的来源不受牵连」：本机没有非回环网卡可用（Not run）');
    }

    // 网页端能看到限流现场，但看不到完整 IP 列表
    const chGuard = await gw(BASE, 'GET', '/api/v1/devices/channel');
    const g = chGuard.body && chGuard.body.data && chGuard.body.data.guard;
    ok('通道状态里带限流摘要', !!g && g.blocked_total >= 1 && g.blocked_now >= 1, g);
    ok('限流摘要最多只露 3 条来源', !!g && Array.isArray(g.recent_blocks) && g.recent_blocks.length <= 3, g && g.recent_blocks);

    // ---------- 审计日志 ----------
    const auditPath = path.join(DATA_DIR, 'audit-device.log');
    ok('审计日志已落盘', fs.existsSync(auditPath), auditPath);
    let auditRaw = '';
    try { auditRaw = fs.readFileSync(auditPath, 'utf8'); } catch (e) { /* ignore */ }
    const auditLines = auditRaw.split('\n').filter(Boolean).map((l) => {
      try { return JSON.parse(l); } catch (e) { return null; }
    }).filter(Boolean);
    const actions = auditLines.map((x) => x.action);
    ok('审计记下了配对成功', actions.includes('pair'), actions);
    ok('审计记下了配对失败', actions.includes('pair_fail'), actions);
    ok('审计记下了上传完成', actions.includes('upload'), actions);
    ok('审计记下了开通道', actions.includes('channel_on'), actions);
    ok('审计记下了封禁', actions.includes('guard_block'), actions);
    // 审计里绝不能出现凭据本身：日志是给人看的，泄露一次就永久泄露
    ok('审计不含令牌明文', !auditRaw.includes(String(token)), null);
    ok('审计不含签名密钥明文', !auditRaw.includes(String(signKey)), null);
    ok('审计不含配对码', !auditRaw.includes(String(pairCode)), null);

    // ---------- 配对接口的 IP 限流（10 分钟最多 10 次，含成功） ----------
    // 放在最后：会把 127.0.0.1 的配对配额用完。进程重启过 ⇒ 内存里的 _pairHits 是空的；
    // 每次都签一张新码去配（设计口径是「含成功」），第 11 次必须 429。
    // 429 的形态要与 device-guard 封禁对齐：HTTP 429 + Retry-After 头 + data.retry_after_s
    // （协议 §429 客户端必读；安卓 ApiClient.callOnce 取头与 body 的较大者作 retryAfterSec）。
    if (VICTIM) {
      let pairThrottled = null;
      let pairTries = 0;
      for (let i = 0; i < 12 && !pairThrottled; i++) {
        const c = await gw(BASE, 'POST', '/api/v1/devices/pair-code', {});
        const one = c.body && c.body.data && c.body.data.code;
        const r = await dev(port, 'POST', '/devices/pair', { code: one, name: `限流计数-${i + 1}` });
        pairTries += 1;
        if (r.status === 429) pairThrottled = r;
      }
      ok('同一来源 10 分钟内配对第 11 次 → HTTP 429', !!pairThrottled && pairTries === 11,
        { pairTries, status: pairThrottled && pairThrottled.status });
      const pairRetryHeader = pairThrottled ? Number((pairThrottled.hdr || {})['retry-after']) : 0;
      const pairRetryBody = pairThrottled && pairThrottled.body && pairThrottled.body.data
        ? pairThrottled.body.data.retry_after_s : 0;
      ok('配对 429 带 Retry-After 头与 data.retry_after_s（与 device-guard 429 同形）',
        pairRetryHeader > 0 && pairRetryHeader <= 600 && pairRetryBody === pairRetryHeader,
        { retryAfter: pairRetryHeader, retryAfterBody: pairRetryBody, body: pairThrottled && pairThrottled.body });
      ok('配对 429 文案的分钟数按剩余时间算（不再写死 10 分钟）',
        !!pairThrottled && !!pairThrottled.body
          && pairThrottled.body.message === `尝试过于频繁，请 ${Math.ceil(pairRetryHeader / 60)} 分钟后再试`,
        pairThrottled && pairThrottled.body && pairThrottled.body.message);
    } else {
      lines.push('  - 跳过「配对接口 IP 限流 429 形态」：无独立来源 IP 可用，ATTACKER 退化为 127.0.0.1 已封禁（Not run）');
    }

    // ---------- 错码配对的来源封禁（P3-48） ----------
    // 收口 P3-26 行里留的「错码封禁的行为级断言未加」：错码与坏令牌同走 device-guard
    // （routes/devices.js 错码分支 fail(req.ip, 'pair-code')），8 次 / 5 分钟 → 封 15 分钟；
    // 第 9 次在设备端口入口就被 429 拦下（device-channel._handler 进 express 之前判，
    // 形态与坏令牌封禁同一个：Retry-After 头 + data.retry_after_s）。
    // P3-46 把 pairRateLimit 的 429 形态修齐后两处阈值可分开观测：pairRateLimit 10 次/10 分钟 >
    // 封禁阈值 8 次 ⇒ 第 9 次错码命中的是 device-guard 而不是限流。前面已把 127.0.0.1 的配对配额
    // 用完、ATTACKER 也还在封禁期，这里再重启一次进程（内存里的 _pairHits 与 guard 状态都清零），
    // 从 127.0.0.1 重新数。
    if (VICTIM) {
      child.kill();
      await new Promise((r) => setTimeout(r, 800));
      child = spawnServer();
      const upForWrongCode = await waitUp(BASE);
      const wrong = [];
      for (let i = 0; i < 8; i++) {
        const r = await dev(port, 'POST', '/devices/pair', { code: '000000', name: `错码-${i + 1}` });
        wrong.push({ status: r.status, code: r.body && r.body.code });
      }
      ok('错码配对前 8 次：HTTP 200 + 业务码 1002（逐次计入 device-guard，不提前封）',
        upForWrongCode && wrong.length === 8 && wrong.every((x) => x.status === 200 && x.code === 1002), wrong);
      const wrongBlocked = await dev(port, 'POST', '/devices/pair', { code: '000000', name: '错码-9' });
      ok('同一来源第 9 次错码配对 → HTTP 429（device-guard 封禁先于 pairRateLimit 10 次）',
        wrongBlocked.status === 429, { status: wrongBlocked.status, body: wrongBlocked.body });
      const wbHeader = Number((wrongBlocked.hdr || {})['retry-after']);
      const wbBody = wrongBlocked.body && wrongBlocked.body.data ? wrongBlocked.body.data.retry_after_s : 0;
      ok('错码封禁 429 带 Retry-After 头与 data.retry_after_s（封 15 分钟：840 < s <= 900）',
        wbHeader > 840 && wbHeader <= 900 && wbBody === wbHeader, { retryAfter: wbHeader, retryAfterBody: wbBody });
      ok('错码封禁 429 文案按剩余时间算分钟数（来源认证失败次数过多…15 分钟后再试）',
        !!wrongBlocked.body && wrongBlocked.body.message === `来源认证失败次数过多，已临时限制；${Math.ceil(wbHeader / 60)} 分钟后再试`,
        wrongBlocked.body && wrongBlocked.body.message);
      let auditAfter = '';
      try { auditAfter = fs.readFileSync(path.join(DATA_DIR, 'audit-device.log'), 'utf8'); } catch (e) { /* ignore */ }
      const gbKinds = auditAfter.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch (e) { return null; } })
        .filter((x) => x && x.action === 'guard_block').map((x) => x.kind);
      ok('审计 guard_block 记下 kind=pair-code（错码配对触发封禁，不是只靠坏令牌）', gbKinds.includes('pair-code'), gbKinds);
    } else {
      lines.push('  - 跳过「错码配对 8 次触发 device-guard 封禁」：无独立来源 IP 可用（Not run）');
    }

    // ---------- UDP 发现端口被占：设备通道照常可用，discover 如实说「没起来、为什么」（P3-52） ----------
    // 场景：NAS 上 UDP 7802 被别的程序占着（或两个实例）。TCP 设备端口 7801 照常能听（手输地址仍可配对），
    // 但局域网自动发现起不来。旧版：开启响应 / status() 里 discover 只有 {port, listening:false}，
    // 没有原因（顶层 last_error 只记 TCP）；要等「关闭再开启」才会再试一次发现。
    // 现在：等 UDP bind 结果回来才回话，discover.last_error 带真实原因；再点「开启」顺带重试一次发现。
    child.kill();
    await new Promise((r) => setTimeout(r, 800));
    const bindUdpBlocker = async (p) => {
      for (let i = 0; i < 20; i++) {
        const s = dgram.createSocket({ type: 'udp4', reuseAddr: false });
        try {
          await new Promise((resolve, reject) => {
            s.once('error', reject);
            s.bind(p, '0.0.0.0', () => { s.removeListener('error', reject); resolve(); });
          });
          return s;
        } catch (e) {
          try { s.close(); } catch (_) { /* ignore */ }
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      return null;
    };
    const udpBlocker = await bindUdpBlocker(udpPort);
    ok('能占住 UDP 发现端口（模拟被别的程序占用）', !!udpBlocker, { udpPort });
    child = spawnServer();
    const upUdpBusy = await waitUp(BASE);
    // 上一步通道是 enabled 状态：进程重启后 attach() 按已保存的开关把 TCP 端口拉起；
    // enable 的响应等这次发现 bind 结果回来（attach 那次还在飞就等同一条 Promise，不会抢跑）
    const chUdpBusy = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true, consent: true });
    const cbu = chUdpBusy.body && chUdpBusy.body.data ? chUdpBusy.body.data : {};
    const discBusy = cbu.discover || {};
    ok('UDP 端口被占：设备通道照常开启（code:0、TCP listening:true），discover.listening:false',
      upUdpBusy && !!chUdpBusy.body && chUdpBusy.body.code === 0 && cbu.listening === true
        && discBusy.listening === false && discBusy.port === udpPort,
      { code: chUdpBusy.body && chUdpBusy.body.code, listening: cbu.listening, discover: discBusy });
    ok('UDP 端口被占：discover.last_error 带真实原因（不再只有日志里一行 WARN）',
      typeof discBusy.last_error === 'string' && discBusy.last_error.length > 0, discBusy);
    ok('UDP 端口被占：顶层 last_error 仍为 null（TCP 没坏，两件事不混成一个字段）',
      cbu.last_error === null, cbu.last_error);
    const stUdpBusy = await gw(BASE, 'GET', '/api/v1/devices/channel');
    const dUdpBusy = stUdpBusy.body && stUdpBusy.body.data ? stUdpBusy.body.data : {};
    ok('UDP 端口被占：GET 读回一致（discover.listening:false + last_error 与开启响应相同）',
      !!dUdpBusy.discover && dUdpBusy.discover.listening === false && typeof dUdpBusy.discover.last_error === 'string'
        && dUdpBusy.discover.last_error.length > 0 && dUdpBusy.discover.last_error === discBusy.last_error,
      dUdpBusy.discover);
    const devWhileUdpBusy = await dev(port, 'GET', '/sync/state');
    ok('UDP 起不来不影响设备端口：无令牌请求照常走到鉴权（HTTP 401，不是连接被拒）',
      devWhileUdpBusy.status === 401, { status: devWhileUdpBusy.status });
    // 释放 UDP 端口后，不关通道、直接再点一次「开启」→ 顺带重试发现并自愈
    try { udpBlocker.close(); } catch (e) { /* ignore */ }
    await new Promise((r) => setTimeout(r, 150));
    const chUdpHeal = await gw(BASE, 'POST', '/api/v1/devices/channel', { enabled: true, consent: true });
    const cuh = chUdpHeal.body && chUdpHeal.body.data ? chUdpHeal.body.data : {};
    ok('UDP 端口释放后再点开启：discover 自愈（listening:true，last_error 清空），不用先关通道',
      !!chUdpHeal.body && chUdpHeal.body.code === 0 && cuh.listening === true
        && !!cuh.discover && cuh.discover.listening === true && cuh.discover.last_error === null,
      { code: chUdpHeal.body && chUdpHeal.body.code, discover: cuh.discover });
    const probeHeal = await udpProbe(udpPort, 'PJ?1', 1500);
    ok('UDP 端口释放后自动发现恢复应答（探询能发现本机）',
      probeHeal.got && probeHeal.json && probeHeal.json.app === 'pregnancyjournal', probeHeal);
  } catch (e) {
    fail++;
    lines.push('  ✘ 异常: ' + e.message);
    lines.push(e.stack || '');
  } finally {
    try { child.kill(); } catch (e) { /* ignore */ }
    await new Promise((r) => setTimeout(r, 600));
    try { fs.rmSync(DATA_DIR, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }

  console.log(lines.join('\n'));
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail === 0 ? 0 : 1);
})();