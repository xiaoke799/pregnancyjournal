#!/usr/bin/env node
/**
 * P3-122 设备通道 + 分块上传 + 上传校验边界加固验证套件
 *
 * 覆盖 9 个文件：
 *   services/device-auth.js / device-sign.js / device-guard.js / device-audit.js
 *   services/upload-verify.js / chunked-upload.js
 *   routes/devices.js / routes/uploads.js / middleware/auth.js
 *
 * 全部用临时 DATA_DIR / STORAGE_DIR，不碰仓库 data/；db 定时器统一 unref，结尾用 exitCode。
 * 支持 PJ_DU_* 环境变量指向改前/突变副本做 Red / Break Check。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');

const REPO = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(REPO, 'app/server/node');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-device-upload-'));
process.env.DATA_DIR = TMP;
process.env.STORAGE_DIR = TMP;
process.env.APP_MODE = 'dev';

const _intervals = [];
const _nativeSetInterval = global.setInterval;
global.setInterval = function patchedSetInterval(fn, ms, ...args) {
  const t = _nativeSetInterval(fn, ms, ...args);
  if (t && typeof t.unref === 'function') t.unref();
  _intervals.push(t);
  return t;
};

function pick(envName, ...parts) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(REPO, ...parts);
}
const P = {
  auth: pick('PJ_DU_AUTH', 'app', 'server', 'node', 'services', 'device-auth.js'),
  sign: pick('PJ_DU_SIGN', 'app', 'server', 'node', 'services', 'device-sign.js'),
  guard: pick('PJ_DU_GUARD', 'app', 'server', 'node', 'services', 'device-guard.js'),
  audit: pick('PJ_DU_AUDIT', 'app', 'server', 'node', 'services', 'device-audit.js'),
  chunk: pick('PJ_DU_CHUNK', 'app', 'server', 'node', 'services', 'chunked-upload.js'),
  verify: pick('PJ_DU_VERIFY', 'app', 'server', 'node', 'services', 'upload-verify.js'),
  routesDev: pick('PJ_DU_ROUTES_DEV', 'app', 'server', 'node', 'routes', 'devices.js'),
  routesUp: pick('PJ_DU_ROUTES_UP', 'app', 'server', 'node', 'routes', 'uploads.js'),
  authMw: pick('PJ_DU_AUTHMW', 'app', 'server', 'node', 'middleware', 'auth.js'),
};

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  ✓ ' + name);
  } else {
    fail++;
    console.log('  ✗ ' + name + (extra !== undefined ? ' —— ' + String(typeof extra === 'string' ? extra : JSON.stringify(extra)).slice(0, 300) : ''));
  }
}
function safe(fn) {
  try { return { val: fn(), err: null }; } catch (e) { return { val: undefined, err: e }; }
}
async function safeAsync(fn) {
  try { return { val: await fn(), err: null }; } catch (e) { return { val: undefined, err: e }; }
}
function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

function reqJson(base, method, p, body, headers) {
  return new Promise((resolve) => {
    const url = new URL(base + p);
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const h = Object.assign({}, headers || {});
    if (payload) { h['content-type'] = 'application/json'; h['content-length'] = payload.length; }
    const r = http.request({
      hostname: url.hostname, port: url.port, path: url.pathname + url.search, method, headers: h,
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch (e) { /* ignore */ }
        resolve({ status: res.statusCode, headers: res.headers, json });
      });
    });
    r.on('error', (e) => resolve({ status: 0, error: e.message }));
    if (payload) r.write(payload);
    r.end();
  });
}

function fakeRes() {
  const out = { statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, set(k, v) { this.headers[k] = v; return this; }, json(b) { this.body = b; return this; } };
  return out;
}

(async () => {
  const db = require(path.join(SERVER_DIR, 'db.js'));
  await db.initDb();

  const auth = require(P.auth);
  const sgn = require(P.sign);
  const guard = require(P.guard);
  const audit = require(P.audit);
  const chunked = require(P.chunk);
  const verify = require(P.verify);
  const authMw = require(P.authMw);
  const devicesRoute = require(P.routesDev);
  const uploadsRoute = require(P.routesUp);
  const express = require(path.join(SERVER_DIR, 'node_modules/express'));
  const config = require(path.join(SERVER_DIR, 'config.js'));

  guard._setNow(() => Date.now());

  // ================= A. device-auth =================
  console.log('\nA. device-auth 配对码 / 设备名 / 令牌边界');
  {
    ok('A1 sanitizeDeviceName 导出且对象/数组/布尔回落未命名设备',
      typeof auth.sanitizeDeviceName === 'function'
      && auth.sanitizeDeviceName({ a: 1 }) === '未命名设备'
      && auth.sanitizeDeviceName(['x']) === '未命名设备'
      && auth.sanitizeDeviceName(true) === '未命名设备'
      && auth.sanitizeDeviceName('   ') === '未命名设备');
    const dirty = ' 小米\r\n13\tPro\u0000\u007f\u009f\u200b\u202e\ufeff ';
    const sanitize = typeof auth.sanitizeDeviceName === 'function' ? auth.sanitizeDeviceName : () => undefined;
    const clean = sanitize(dirty);
    ok('A2 设备名剔除 CR/LF/控制/C1/零宽/双向/BOM 并折叠空白',
      typeof clean === 'string' && !/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff]/.test(clean)
      && clean === '小米 13 Pro', clean);
    const emojiName = '😀'.repeat(45);
    const cut = sanitize(emojiName) || '';
    ok('A3 设备名按 Unicode 码点截 40，不劈开 emoji',
      Array.from(cut).length === 40 && cut === '😀'.repeat(40) && !/[\ud800-\udfff]/.test(cut.replace(/[\ud800-\udbff][\udc00-\udfff]/g, '')), cut);
    ok('A4 数字名可接受、超长截断', sanitize(12345) === '12345');

    // 配对码：撞码重抽 + 数组/非 6 位拒绝
    const realRandomInt = crypto.randomInt;
    let seq = [123456, 123456, 654321];
    crypto.randomInt = () => (seq.length ? seq.shift() : 111111);
    let c1 = null, c2 = null;
    try {
      c1 = auth.issuePairCode('u1');
      c2 = auth.issuePairCode('u2');
    } finally { crypto.randomInt = realRandomInt; }
    ok('A5 issuePairCode 返回 6 位码，撞上仍有效旧码会重抽而不是覆盖',
      c1 && c2 && /^\d{6}$/.test(c1.code) && c1.code === '123456' && c2.code === '654321',
      { c1, c2 });
    const arrConsume = auth.consumePairCode([c1.code]);
    const objConsume = auth.consumePairCode({ toString: () => c1.code });
    ok('A6 consumePairCode 拒绝数组/对象隐式转换（不消耗真码）',
      arrConsume.ok === false && arrConsume.reason === 'not_found'
      && objConsume.ok === false && objConsume.reason === 'not_found', { arrConsume, objConsume });
    ok('A7 consumePairCode 拒绝非 6 位（abc / 12345 / 1234567）',
      auth.consumePairCode('abc').ok === false && auth.consumePairCode('12345').ok === false && auth.consumePairCode('1234567').ok === false);
    const okConsume = auth.consumePairCode(' ' + c1.code + ' ');
    const reuseConsume = auth.consumePairCode(c1.code);
    ok('A8 真码可消费且一次性（数字类型 654321 也接受）',
      okConsume.ok === true && reuseConsume.ok === false && auth.consumePairCode(Number(c2.code)).ok === true,
      { okConsume, reuseConsume });

    ok('A9 verifyToken 拒绝非字符串 / 超长串（不进 DB 查询）',
      auth.verifyToken(null) === null && auth.verifyToken(123) === null && auth.verifyToken('x'.repeat(201)) === null);
    const created = auth.createDevice({ name: '茶几\r\n伪造\u200b', ip: '192.168.1.190\r\nX', createdBy: 'unit' });
    const row = auth.verifyToken(created.token);
    ok('A10 createDevice 净化名称并落库，verifyToken 可查回',
      created.name === '茶几 伪造' && row && row.id === created.id && row.sign_key === created.signKey,
      { name: created.name, row: row && row.id });
    ok('A11 令牌长度固定 51 字符（pj_ + 48 hex）', created.token.length === 51 && /^pj_[0-9a-f]{48}$/.test(created.token));
    ok('A12 revokeDevice 非字符串/空白返回 false', auth.revokeDevice(null) === false && auth.revokeDevice('   ') === false && auth.revokeDevice(['x']) === false);
    ok('A13 revokeDevice 可 trim 并撤销，verifyToken 立刻失效',
      auth.revokeDevice(' ' + created.id + ' ') === true && auth.verifyToken(created.token) === null);
    let touchThrew = false;
    try { auth.touchDevice(null, null); auth.touchDevice('  ', '1.2.3.4'); } catch (e) { touchThrew = true; }
    ok('A14 touchDevice 非法 id 不抛错', !touchThrew);
  }

  // ================= B. device-sign =================
  console.log('\nB. device-sign 时间戳 / 签名格式边界');
  {
    const T0 = 1_800_000_000_000;
    const T0Sec = Math.floor(T0 / 1000);
    const realNow = Date.now;
    let now = T0;
    Date.now = () => now;
    try {
      const dev = { id: 'du-dev', sign_key: 'sk_test_key_du_aaaaaaaaaaaaaaaa' };
      function signedReq(ts, nonce, signOverride) {
        const req = { method: 'GET', originalUrl: '/api/v1/ping', headers: {} };
        const sig = signOverride || sgn.hmacHex(dev.sign_key, sgn.canonicalString(req, ts, nonce));
        req.headers = { 'x-pj-ts': ts, 'x-pj-nonce': nonce, 'x-pj-sign': sig };
        return req;
      }
      let n = 0;
      const nn = () => `du-nonce-${String(++n).padStart(4, '0')}-abcdef`;
      const hexTs = '0x' + T0Sec.toString(16);
      const rHex = safe(() => sgn.verifyRequest(signedReq(hexTs, nn()), dev)).val;
      ok('B1 ts 十六进制写法（数值落在窗口内）被拒', rHex && rHex.ok === false && /Unix 秒/.test(rHex.message || ''), rHex);
      const rPlus = safe(() => sgn.verifyRequest(signedReq('+' + T0Sec, nn()), dev)).val;
      const rDot = safe(() => sgn.verifyRequest(signedReq(T0Sec + '.0', nn()), dev)).val;
      const rZero = safe(() => sgn.verifyRequest(signedReq('0' + T0Sec, nn()), dev)).val;
      const rExp = safe(() => sgn.verifyRequest(signedReq('1e9', nn()), dev)).val;
      const rFr = safe(() => sgn.verifyRequest(signedReq((T0Sec + 0.5).toString(), nn()), dev)).val;
      ok('B2 ts 非规范十进制（+ / 小数 / 前导零 / 科学计数）一律拒',
        [rPlus, rDot, rZero, rExp, rFr].every((r) => r && r.ok === false && /Unix 秒/.test(r.message || '')),
        [rPlus && rPlus.message, rDot && rDot.message, rZero && rZero.message, rExp && rExp.message]);
      const validTs = String(T0Sec);
      const rOk = safe(() => sgn.verifyRequest(signedReq(validTs, nn()), dev)).val;
      ok('B3 规范十进制 ts 正常通过', rOk && rOk.ok === true, rOk);
      const n63 = nn();
      const h63 = signedReq(validTs, n63, 'a'.repeat(63));
      const r63 = safe(() => sgn.verifyRequest(h63, dev)).val;
      ok('B4 签名 63 位 → 请求签名不正确', r63 && r63.ok === false && /签名不正确/.test(r63.message || ''), r63);
      const nG = nn();
      const rG = safe(() => sgn.verifyRequest(signedReq(validTs, nG, 'g'.repeat(64)), dev)).val;
      ok('B5 签名非 hex 64 位 → 请求签名不正确', rG && rG.ok === false && /签名不正确/.test(rG.message || ''), rG);
      const nUp = nn();
      const hsUp = signedReq(validTs, nUp);
      hsUp.headers['x-pj-sign'] = '  ' + hsUp.headers['x-pj-sign'].toUpperCase() + '  ';
      const rUp = safe(() => sgn.verifyRequest(hsUp, dev)).val;
      ok('B6 大写/首尾空白签名归一后仍通过', rUp && rUp.ok === true, rUp);
      const rNoId = safe(() => sgn.verifyRequest(signedReq(validTs, nn()), { sign_key: dev.sign_key })).val;
      ok('B7 dev.id 缺失 → 设备身份无效', rNoId && rNoId.ok === false && /设备身份无效/.test(rNoId.message || ''), rNoId);
    } finally { Date.now = realNow; }
  }

  // ================= C. device-guard =================
  console.log('\nC. device-guard 归一 / 封禁期 / 审计');
  {
    guard.reset();
    let clock = 1_700_000_000_000;
    guard._setNow(() => clock);
    for (let i = 0; i < 8; i++) guard.fail('::FFFF:10.9.9.9', 'bad-token');
    ok('C1 IPv4-mapped 地址归并到同一来源，封禁可被 IPv4 查到',
      guard.blockedRemain('10.9.9.9') > 0 && guard.blockedRemain('::ffff:10.9.9.9') > 0);
    const remBefore = guard.blockedRemain('10.9.9.9');
    for (let i = 0; i < 50; i++) guard.fail('10.9.9.9', 'bad-token');
    const stBlocked = guard.stats();
    ok('C2 封禁期内重复 fail 不累计 fails 数组（failing_now 保持 0，retryAfter 不变）',
      stBlocked.failing_now === 0 && stBlocked.blocked_now === 1 && guard.blockedRemain('10.9.9.9') === remBefore,
      stBlocked);
    guard.reset();
    const longIp = 'x'.repeat(300);
    for (let i = 0; i < 8; i++) guard.fail(longIp, 'bad-token');
    ok('C3 超长 IP 截到 64 字符，仍是有界桶', guard.blockedRemain('x'.repeat(64)) > 0, guard.stats());
    guard.reset();
    clock = 1_700_000_100_000;
    for (let i = 0; i < 8; i++) guard.fail('10.8.8.8', 'bad\nkind\u200b' + 'x'.repeat(40));
    const rows = audit.tail(5).filter((r) => r.action === 'guard_block' && r.ip === '10.8.8.8');
    ok('C4 guard_block 审计 kind 已清洗（无控制符且 ≤32 字符）',
      rows.length === 1 && rows[0].kind === 'badkind' + 'x'.repeat(25) && rows[0].kind.length === 32,
      rows[0]);
    guard.reset();
    guard._setNow(() => Date.now());
  }

  // ================= D. device-audit =================
  console.log('\nD. device-audit 字段清洗 / tail 边界');
  {
    const circ = { a: 1 };
    circ.self = circ;
    let threw = false;
    try {
      audit.record('du_test', {
        ok: true, n: 42, big: BigInt(7), long: '😀'.repeat(250), bad: 'a\nb\u200b',
        circ, arr: [1, 2], fn: () => 1, object: { x: 1 },
        token: 'secret', authorization: 'Bearer x', cookie: 'a=b', password: 'p',
        __proto__: { polluted: true }, constructor: 'x', prototype: 'y',
        ['__proto__']: { polluted: true }, ['constructor']: 'x', ['prototype']: 'y',
      });
      audit.record({ not: 'string' }, { a: 1 });
    } catch (e) { threw = true; }
    const lastRows = audit.tail(3);
    const row = lastRows.find((r) => r.action === 'du_test');
    ok('D1 record 遇循环对象/函数/数组/BigInt 不抛错且落盘', !threw && !!row, lastRows);
    ok('D2 只保留原始标量（字符串/有限数字/布尔/bigint 字符串），对象/数组/函数丢弃',
      row && row.ok === true && row.n === 42 && row.big === '7'
      && !('circ' in row) && !('arr' in row) && !('fn' in row) && !('object' in row),
      row && Object.keys(row));
    ok('D3 凭据键（token/authorization/cookie/password）与危险键不落盘',
      row && !('token' in row) && !('authorization' in row) && !('cookie' in row) && !('password' in row)
      && !Object.prototype.hasOwnProperty.call(row, '__proto__')
      && !Object.prototype.hasOwnProperty.call(row, 'constructor')
      && !Object.prototype.hasOwnProperty.call(row, 'prototype')
      && !('polluted' in row),
      row && Object.keys(row));
    ok('D4 字符串按码点截 200（不劈开 emoji）且剔除换行/零宽',
      row && Array.from(row.long).length === 200 && row.long === '😀'.repeat(200)
      && row.bad === 'a b', row && { len: row.long && Array.from(row.long).length, bad: row.bad });
    const badActionRow = lastRows.find((r) => r.action === 'unknown');
    ok('D5 非字符串 action 回落 unknown', !!badActionRow, lastRows.map((r) => r.action));
    // 直接追加坏行验证 tail 健壮性
    const auditFile = path.join(TMP, 'audit-device.log');
    fs.appendFileSync(auditFile, 'null\n[1,2,3]\n');
    fs.appendFileSync(auditFile, 'not-json-' + 'x'.repeat(700) + '\n');
    const rawRow = audit.tail(1)[0];
    ok('D6 tail 坏行/非对象行包成 raw 且截到 500 字符',
      rawRow && typeof rawRow.raw === 'string' && rawRow.raw.length <= 500, rawRow);
    let manyThrew = false;
    try { audit.tail('abc'); audit.tail(NaN); audit.tail(-5); audit.tail(999999); } catch (e) { manyThrew = true; }
    ok('D7 tail 非法参数不抛错且结果有界', !manyThrew && audit.tail(999999).length <= 500);
  }

  // ================= E. chunked-upload =================
  console.log('\nE. chunked-upload 元数据 / 附件名 / 清理边界');
  const DEV = 'du-device-owner';
  const ONE = Buffer.from('Z');
  const ONE_SHA = sha256(ONE);
  {
    ok('E1 capForTarget 不命中原型链函数，非法类型回退 500MB',
      chunked.capForTarget('toString') === chunked.MAX_BYTES
      && chunked.capForTarget('constructor') === chunked.MAX_BYTES
      && chunked.capForTarget({}) === chunked.MAX_BYTES
      && chunked.capForTarget('photo') === 500 * 1024 * 1024
      && chunked.capForTarget('diary_image') === 5 * 1024 * 1024);
    for (const bad of [123, {}, '', '  ']) {
      const r = safe(() => chunked.create({ deviceId: bad, filename: 'a.png', size: 1, sha256: ONE_SHA }));
      ok('E2 create 拒绝非法 deviceId: ' + JSON.stringify(bad), r.err && r.err.status === 403, r.err && r.err.message);
    }
    const longName = '前缀/..\\a' + '😀'.repeat(130) + '.png';
    const s1 = chunked.create({ deviceId: DEV, filename: longName, mime: { bad: 1 }, size: 1, sha256: ONE_SHA.toUpperCase(), target: 'toString' });
    const metaDir = path.join(chunked._roots.SESSION_ROOT, s1.upload_id);
    const meta1 = JSON.parse(fs.readFileSync(path.join(metaDir, 'meta.json'), 'utf8'));
    ok('E3 文件名去路径/按码点截 120 保扩展名，不劈开 emoji',
      Array.from(meta1.filename).length <= 120 && meta1.filename.endsWith('.png')
      && !meta1.filename.includes('/') && !meta1.filename.includes('\\')
      && !/[\ud800-\udfff]/.test(meta1.filename.replace(/[\ud800-\udbff][\udc00-\udfff]/g, '')),
      { len: Array.from(meta1.filename).length, name: meta1.filename.slice(0, 40) });
    ok('E4 mime 非法类型回落 octet-stream，sha 大写归一，未知 target 存 null',
      meta1.mime === 'application/octet-stream' && meta1.sha256 === ONE_SHA && meta1.target === null, meta1);
    const s2 = chunked.create({ deviceId: DEV, filename: '.', mime: 'image/png', size: 1, sha256: ONE_SHA, target: 'photo' });
    const meta2 = JSON.parse(fs.readFileSync(path.join(chunked._roots.SESSION_ROOT, s2.upload_id, 'meta.json'), 'utf8'));
    ok('E5 全点号文件名回落 upload.bin，合法 target 保留', meta2.filename === 'upload.bin' && meta2.target === 'photo', meta2);
    const s3 = chunked.create({ deviceId: DEV, filename: 'a.p\nng', mime: 'text/html\r\nX', size: 1, sha256: ONE_SHA });
    const meta3 = JSON.parse(fs.readFileSync(path.join(chunked._roots.SESSION_ROOT, s3.upload_id, 'meta.json'), 'utf8'));
    ok('E6 文件名/mime 控制字符（换行）被清掉，mime 非法回落',
      meta3.filename === 'a.png' && meta3.mime === 'application/octet-stream', { f: meta3.filename, m: meta3.mime });
    const dashId = '-'.repeat(36);
    ok('E7 非 UUID 的 36 位字符串会话 id 被严格拒绝', chunked.stat(dashId, DEV) === null);
    const dashDir = path.join(chunked._roots.SESSION_ROOT, dashId);
    fs.mkdirSync(dashDir, { recursive: true });
    fs.writeFileSync(path.join(dashDir, 'meta.json'), JSON.stringify({ device_id: DEV, filename: 'd.png', mime: 'image/png', target: null, size: 1, sha256: ONE_SHA, state: 'open' }));
    fs.writeFileSync(path.join(dashDir, 'part'), ONE);
    ok('E7b 盘上有 36 位非 UUID 目录和合法 meta，仍按非法 id 拒绝',
      chunked.stat(dashId, DEV) === null && chunked.abort(dashId, DEV) === false);
    ok('E8 deviceId 空白或非字符串查不到会话',
      chunked.stat(s1.upload_id, '   ') === null && chunked.stat(s1.upload_id, 123) === null);
    // 坏 meta
    const badMetaDir = path.join(chunked._roots.SESSION_ROOT, '00000000-0000-4000-8000-000000000001');
    fs.mkdirSync(badMetaDir, { recursive: true });
    fs.writeFileSync(path.join(badMetaDir, 'meta.json'), JSON.stringify({ device_id: DEV, size: -5, sha256: ONE_SHA, filename: 'a.png', mime: 'image/png', state: 'open' }));
    fs.writeFileSync(path.join(badMetaDir, 'part'), ONE);
    ok('E9 盘上坏 meta（size 非正整数）按会话不存在处理，不抛错',
      chunked.stat('00000000-0000-4000-8000-000000000001', DEV) === null);
    const sAppend = chunked.create({ deviceId: DEV, filename: 'ap.png', mime: 'image/png', size: 1, sha256: ONE_SHA });
    const badOffsets = ['0', true, -1, 0.5, NaN, null];
    const offResults = badOffsets.map((o) => safe(() => chunked.append(sAppend.upload_id, DEV, o, ONE)).err);
    ok('E10 append 只收非负安全整数 offset，字符串/布尔/负数/小数全 400',
      offResults.every((e) => e && e.status === 400), offResults.map((e) => e && e.status));
    const goodAppend = safe(() => chunked.append(sAppend.upload_id, DEV, 0, ONE));
    const comp = await safeAsync(() => chunked.complete(sAppend.upload_id, DEV));
    const compAgain = await safeAsync(() => chunked.complete(sAppend.upload_id, DEV));
    ok('E11 offset=0 正常追加并 complete 幂等返回 ready',
      !goodAppend.err && comp.val && comp.val.ready === true && compAgain.val && compAgain.val.ready === true,
      { a: goodAppend.err && goodAppend.err.message, c: comp.err && comp.err.message });
    const consumeFile = chunked.consume(sAppend.upload_id, DEV);
    ok('E12 consume 暂存扩展名合法且落在 STAGING_ROOT 内',
      path.dirname(consumeFile.path) === chunked._roots.STAGING_ROOT && consumeFile.path.endsWith('.png'),
      consumeFile.path);
    fs.unlinkSync(consumeFile.path);
    const sExt = chunked.create({ deviceId: DEV, filename: 'x.bad-ext!', mime: 'image/png', size: 1, sha256: ONE_SHA });
    safe(() => chunked.append(sExt.upload_id, DEV, 0, ONE));
    await safeAsync(() => chunked.complete(sExt.upload_id, DEV));
    const fExt = chunked.consume(sExt.upload_id, DEV);
    ok('E13 怪扩展名不会进入暂存路径（只保留 .[A-Za-z0-9]{1,11}）',
      path.dirname(fExt.path) === chunked._roots.STAGING_ROOT && !path.basename(fExt.path).includes('!'),
      path.basename(fExt.path));
    fs.unlinkSync(fExt.path);

    // attachStaged：maxBytes 非法回退、check 抛错删文件不泄露
    async function readySession(filename) {
      const s = chunked.create({ deviceId: DEV, filename, mime: 'image/png', size: 1, sha256: ONE_SHA });
      chunked.append(s.upload_id, DEV, 0, ONE);
      await chunked.complete(s.upload_id, DEV);
      return s.upload_id;
    }
    const attId1 = await readySession('att.png');
    const req1 = { headers: { 'x-pj-staged-upload': attId1 }, _deviceChannel: true, state: { device_id: DEV } };
    const res1 = fakeRes();
    let next1 = false;
    const raw1 = chunked.attachStaged(req1, res1, () => { next1 = true; }, { maxBytes: -1, check: () => ({ ok: true }) });
    ok('E14 attachStaged maxBytes 负数回退默认上限（不误判 413），check 通过放行',
      raw1 === true && next1 === true && res1.statusCode === 0 && req1.file && req1.file.originalname === 'att.png',
      { status: res1.statusCode, body: res1.body });
    if (req1.file) { try { fs.unlinkSync(req1.file.path); } catch (e) { /* ignore */ } }

    const attId2 = await readySession('throw.png');
    const req2 = { headers: { 'x-pj-staged-upload': [attId2] }, _deviceChannel: true, state: { device_id: DEV } };
    const res2 = fakeRes();
    let next2 = false;
    let capturedPath = null;
    let attachThrew = false;
    try {
      chunked.attachStaged(req2, res2, () => { next2 = true; }, {
        maxBytes: Infinity,
        check: (f) => { capturedPath = f.path; throw new Error('check boom'); },
      });
    } catch (e) { attachThrew = true; }
    ok('E15 attachStaged check 抛错被接住 → 500 固定文案、文件删除、不 next',
      !attachThrew && next2 === false && res2.statusCode === 500
      && res2.body && res2.body.message === '上传服务暂时不可用，请稍后重试'
      && !!capturedPath && !fs.existsSync(capturedPath),
      { threw: attachThrew, next: next2, res: res2.body, gone: capturedPath && !fs.existsSync(capturedPath) });

    const badAtt = { headers: { 'x-pj-staged-upload': 'not-a-uuid' }, _deviceChannel: true, state: { device_id: DEV } };
    const resBad = fakeRes();
    chunked.attachStaged(badAtt, resBad, () => {}, {});
    ok('E16 attachStaged 非法 id → 404 固定文案', resBad.statusCode === 404 && resBad.body.code === 1006, resBad.body);

    // prune：SESSION_ROOT 读失败不能连累 STAGING_ROOT 清理
    const oldStage = path.join(chunked._roots.STAGING_ROOT, 'old-root-fail.bin');
    fs.writeFileSync(oldStage, 'x');
    const oldTime = new Date(Date.now() - 2 * chunked.STAGING_TTL_MS);
    fs.utimesSync(oldStage, oldTime, oldTime);
    const sessionRootBak = chunked._roots.SESSION_ROOT + '.bak';
    let pruned = 0;
    let pruneThrew = false;
    try {
      fs.rmSync(sessionRootBak, { recursive: true, force: true });
      fs.renameSync(chunked._roots.SESSION_ROOT, sessionRootBak);
      pruned = chunked.prune(Date.now());
    } catch (e) { pruneThrew = true; } finally {
      try { fs.mkdirSync(chunked._roots.SESSION_ROOT, { recursive: true }); } catch (e) { /* ignore */ }
      try { fs.renameSync(sessionRootBak, chunked._roots.SESSION_ROOT); } catch (e) { /* ignore */ }
    }
    ok('E17 SESSION_ROOT 不可读时仍清理过期暂存文件（两个根解耦）',
      !pruneThrew && !fs.existsSync(oldStage) && pruned >= 1, { pruned, remains: fs.existsSync(oldStage) });

    chunked.stopPruneTimer();
    const timerInf = chunked.startPruneTimer(Infinity);
    const infMs = timerInf && timerInf._idleTimeout;
    chunked.stopPruneTimer();
    const timerNeg = chunked.startPruneTimer(-5);
    const negMs = timerNeg && timerNeg._idleTimeout;
    chunked.stopPruneTimer();
    const timerSmall = chunked.startPruneTimer(1);
    const smallMs = timerSmall && timerSmall._idleTimeout;
    chunked.stopPruneTimer();
    ok('E18 startPruneTimer 非法间隔（Infinity / 负数）回退默认、过小值按下限 10ms',
      infMs === chunked.PRUNE_INTERVAL_MS && negMs === chunked.PRUNE_INTERVAL_MS && smallMs === 10, { infMs, negMs, smallMs });
  }

  // ================= F. upload-verify =================
  console.log('\nF. upload-verify 摘要声明 / 文件收集');
  {
    const dirV = path.join(TMP, 'verify-files');
    fs.mkdirSync(dirV, { recursive: true });
    async function runVerify(req) {
      const res = fakeRes();
      let nextCalled = 0;
      await verify.verifyUploadedFile(req, res, () => { nextCalled++; });
      return { status: res.statusCode, body: res.body, next: nextCalled };
    }
    const f1 = path.join(dirV, 'a.bin'); fs.writeFileSync(f1, 'hello');
    const rMissing = await runVerify({ _deviceChannel: true, headers: {}, file: { path: f1 } });
    ok('F1 缺 sha 声明 → 400 code 1005 且删除临时文件',
      rMissing.status === 400 && rMissing.body.code === 1005 && /X-PJ-File-Sha256/.test(rMissing.body.message || '') && !fs.existsSync(f1),
      rMissing);
    const f2 = path.join(dirV, 'b.bin'); fs.writeFileSync(f2, 'hello');
    const rBad = await runVerify({ _deviceChannel: true, headers: { 'x-pj-file-sha256': 'z'.repeat(64) }, file: { path: f2 } });
    ok('F2 非 hex 声明 → 400 code 1005 且删除文件',
      rBad.status === 400 && rBad.body.code === 1005 && !fs.existsSync(f2), rBad);
    const f3 = path.join(dirV, 'c.bin'); fs.writeFileSync(f3, 'hello');
    const rGood = await runVerify({
      _deviceChannel: true,
      headers: { 'x-pj-file-sha256': '  ' + sha256(Buffer.from('hello')).toUpperCase() + '  ' },
      file: { path: f3 },
    });
    ok('F3 大写 sha + 首尾空白归一后通过，文件保留并 next',
      rGood.status === 0 && rGood.next === 1 && fs.existsSync(f3), rGood);
    fs.unlinkSync(f3);
    const f4 = path.join(dirV, 'd.bin'); fs.writeFileSync(f4, 'hello');
    const rDup = await runVerify({
      _deviceChannel: true,
      headers: { 'x-pj-file-sha256': sha256(Buffer.from('hello')) },
      file: { path: f4 },
      files: { photo: [{ path: f4 }, { path: 123 }, null] },
    });
    ok('F4 req.file 与 req.files 同路径去重计 1 个，非法 path 被忽略',
      rDup.status === 0 && rDup.next === 1, rDup);
    try { if (fs.existsSync(f4)) fs.unlinkSync(f4); } catch (e) { /* ignore */ }
    const invalidSha = await safeAsync(() => verify.sha256File(null));
    ok('F5 sha256File 非法路径 reject（EINVAL）而非同步抛错',
      invalidSha.err && invalidSha.err.code === 'EINVAL', invalidSha.err && invalidSha.err.code);
    const f6 = path.join(dirV, 'e1.bin'); const f7 = path.join(dirV, 'e2.bin');
    fs.writeFileSync(f6, 'a'); fs.writeFileSync(f7, 'b');
    const rMulti = await runVerify({
      _deviceChannel: true, headers: { 'x-pj-file-sha256': 'a'.repeat(64) },
      files: { a: [{ path: f6 }], b: [{ path: f7 }] },
    });
    ok('F6 两个不同文件 → 400 并全部删除', rMulti.status === 400 && !fs.existsSync(f6) && !fs.existsSync(f7), rMulti);
  }

  // ================= G. middleware/auth =================
  console.log('\nG. middleware/auth 头归一 / 白名单 / 本地判定');
  {
    // 直接调用中间件，伪造 req/res/next
    function runAuth(req) {
      const res = fakeRes();
      let next = false;
      try {
        authMw(req, res, () => { next = true; });
        return { next, status: res.statusCode, body: res.body, state: req.state, thrown: null };
      } catch (e) {
        return { next, status: res.statusCode, body: res.body, state: req.state, thrown: e };
      }
    }
    const rArr = runAuth({
      headers: { 'x-trim-userid': ['1001', '1002'], 'x-trim-username': ['阿花\u200b', 'x'] },
      path: '/api/v1/pregnancies', method: 'GET',
    });
    ok('G1 重复/数组化网关头不抛错，uid/username 取首值并清洗不可见字符',
      !rArr.thrown && rArr.state && rArr.state.user_id === '1001' && rArr.state.username === '阿花'
      && rArr.state.auth_source === 'gateway', rArr.thrown ? rArr.thrown.message : rArr.state);
    const savedMode = config.APP_MODE;
    config.APP_MODE = 'fnos';
    try {
      const rHealth1 = runAuth({ headers: {}, path: '/API/HEALTH', method: 'GET' });
      ok('G2 /api/health（大小写不敏感、精确匹配）匿名放行', rHealth1.next === true);
      const rHealth2 = runAuth({ headers: {}, path: '/api/health-admin', method: 'GET' });
      ok('G3 /api/health-admin 不再被 startsWith 白名单误放行（fnos 无头 401）',
        rHealth2.next === false && rHealth2.status === 401, { next: rHealth2.next, status: rHealth2.status });
      const rApi = runAuth({ headers: {}, path: '/API/V1/pregnancies', method: 'GET' });
      ok('G4 大写 API 路径仍走鉴权（不会当静态资源放行）', rApi.next === false && rApi.status === 401, rApi);
      const rHealth3 = runAuth({ headers: {}, path: '/api/health/sub', method: 'GET' });
      ok('G4b /api/health/sub 不在精确白名单内（fnos 401）', rHealth3.next === false && rHealth3.status === 401, rHealth3);
    } finally { config.APP_MODE = savedMode; }
    ok('G5 isDirectLocal 严格四段校验：拒绝伪造前缀',
      authMw.isDirectLocal({ ip: '192.168.evil' }) === false
      && authMw.isDirectLocal({ ip: '10.evil' }) === false
      && authMw.isDirectLocal({ ip: '192.168.1.190' }) === true
      && authMw.isDirectLocal({ ip: '::ffff:10.1.2.3' }) === true
      && authMw.isDirectLocal({ ip: '172.31.255.1' }) === true
      && authMw.isDirectLocal({ ip: '172.32.0.1' }) === false
      && authMw.isDirectLocal({ ip: '256.1.1.1' }) === false
      && authMw.isDirectLocal(null) === false);
  }

  // ================= H. 真 HTTP 路由：devices / uploads =================
  console.log('\nH. routes/devices + routes/uploads 真实 HTTP 边界');
  {
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use((req, res, next) => {
      req._deviceChannel = true;
      req.state = { device_id: DEV, auth_source: 'device', is_admin: 'false' };
      if (req.headers['x-test-ip']) {
        try { Object.defineProperty(req, 'ip', { value: String(req.headers['x-test-ip']), configurable: true }); } catch (e) { /* ignore */ }
      }
      next();
    });
    app.use('/api/v1', devicesRoute);
    app.use('/api/v1', uploadsRoute);
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
      const codeObj = auth.issuePairCode('test');
      const rPairArr = await reqJson(base, 'POST', '/api/v1/devices/pair', { code: [codeObj.code], name: '阵列码' }, { 'x-test-ip': '10.70.0.1' });
      ok('H1 配对接口收到数组码 → 1002 无效，不消耗真码',
        rPairArr.status === 200 && rPairArr.json && rPairArr.json.code === 1002, rPairArr.json);
      const rPairOk = await reqJson(base, 'POST', '/api/v1/devices/pair', { code: codeObj.code, name: '合法名🤖\r\n' }, { 'x-test-ip': '10.70.0.2' });
      ok('H2 真码随后仍可配对，返回 token/sign_key 且设备名已净化',
        rPairOk.status === 200 && rPairOk.json && rPairOk.json.code === 0
        && rPairOk.json.data && rPairOk.json.data.name === '合法名🤖', rPairOk.json);
      const rList = await reqJson(base, 'GET', '/api/v1/devices', undefined, { 'x-test-ip': '10.70.0.3' });
      ok('H3 GET /devices 返回已配对设备列表',
        rList.status === 200 && rList.json && rList.json.code === 0 && Array.isArray(rList.json.data)
        && rList.json.data.some((d) => d && rPairOk.json && rPairOk.json.data && d.id === rPairOk.json.data.device_id), rList.json && rList.json.code);
      const rChBool = await reqJson(base, 'POST', '/api/v1/devices/channel', { enabled: 'false', consent: true }, { 'x-test-ip': '10.70.0.4' });
      ok('H4 channel enabled 非布尔字符串 → 400 拒绝（不再把 "false" 当真开通）',
        rChBool.status === 400 && rChBool.json && rChBool.json.code === 1001, rChBool.json);
      const rChConsent = await reqJson(base, 'POST', '/api/v1/devices/channel', { enabled: true, consent: false }, { 'x-test-ip': '10.70.0.5' });
      ok('H5 channel 缺 consent 仍回 1003（不动真通道）',
        rChConsent.status === 200 && rChConsent.json && rChConsent.json.code === 1003, rChConsent.json);

      const rUpArr = await reqJson(base, 'POST', '/api/v1/uploads', [], { 'x-test-ip': '10.70.0.6' });
      ok('H6 POST /uploads 非对象请求体（数组）→ 400 明确提示 JSON 对象',
        rUpArr.status === 400 && rUpArr.json && rUpArr.json.code === 1001 && /JSON 对象/.test(rUpArr.json.message || ''), rUpArr.json);
      const rUpBad = await reqJson(base, 'GET', '/api/v1/uploads/not-a-uuid', undefined, { 'x-test-ip': '10.70.0.7' });
      ok('H7 GET /uploads 非法 id → 404 code 1006',
        rUpBad.status === 404 && rUpBad.json && rUpBad.json.code === 1006, rUpBad.json);
      const origCreate = chunked.create;
      chunked.create = () => { const e = new Error('内部路径 D:\\secret\\data'); e.status = 200; throw e; };
      let rUpWeird = null;
      try { rUpWeird = await reqJson(base, 'POST', '/api/v1/uploads', { filename: 'x.png', size: 1, sha256: ONE_SHA }, { 'x-test-ip': '10.70.0.8' }); }
      finally { chunked.create = origCreate; }
      ok('H8 服务层抛非法 status（200）→ 归一为 500 固定文案，不透内部路径',
        rUpWeird && rUpWeird.status === 500 && rUpWeird.json && rUpWeird.json.code === 1001
        && rUpWeird.json.message === '上传服务暂时不可用，请稍后重试'
        && !JSON.stringify(rUpWeird.json).includes('secret'), rUpWeird);
      const rUpOk = await reqJson(base, 'POST', '/api/v1/uploads', { filename: 'h.png', mime: 'image/png', size: 1, sha256: ONE_SHA }, { 'x-test-ip': '10.70.0.9' });
      ok('H9 POST /uploads 合法 JSON 正常建会话',
        rUpOk.status === 200 && rUpOk.json && rUpOk.json.code === 0 && rUpOk.json.data && rUpOk.json.data.upload_id,
        rUpOk.json && rUpOk.json.message);
      if (rUpOk.json && rUpOk.json.data && rUpOk.json.data.upload_id) {
        await reqJson(base, 'DELETE', '/api/v1/uploads/' + rUpOk.json.data.upload_id, undefined, { 'x-test-ip': '10.70.0.10' });
      }
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }

    // 配对限流：直接调中间件验证 429 + Map 上限 500
    if (typeof devicesRoute.pairRateLimit === 'function' && devicesRoute._pairHits instanceof Map) {
      devicesRoute._pairHits.clear();
      function hit(ip) {
        const res = fakeRes();
        let next = false;
        devicesRoute.pairRateLimit({ ip }, res, () => { next = true; });
        return { next, status: res.statusCode, body: res.body, headers: res.headers };
      }
      let last = null;
      for (let i = 0; i < 11; i++) last = hit('10.71.0.1');
      ok('H10 同一 IP 10 次内放行、第 11 次 429 带 Retry-After 与 retry_after_s',
        last && last.status === 429 && last.headers['Retry-After'] && last.body && last.body.data && last.body.data.retry_after_s > 0, last && last.body);
      devicesRoute._pairHits.clear();
      for (let i = 0; i < 620; i++) hit(`10.72.${Math.floor(i / 250)}.${(i % 250) + 1}`);
      ok('H11 配对限流 Map 有界（>500 个来源仍 ≤500 条）', devicesRoute._pairHits.size <= 500, devicesRoute._pairHits.size);
      devicesRoute._pairHits.clear();
    } else {
      ok('H10 配对限流导出 pairRateLimit / _pairHits 供测试', false);
      ok('H11 配对限流 Map 有界', false);
    }
  }

  // ================= I. 静态：catch 固定文案 / 不吐 e.message =================
  console.log('\nI. 路由失败出口静态检查');
  {
    const devSrc = fs.readFileSync(P.routesDev, 'utf8');
    const upSrc = fs.readFileSync(P.routesUp, 'utf8');
    ok('I1 routes/devices.js 不含 message: e.message', !/message:\s*e\.message/.test(devSrc));
    ok('I2 routes/devices.js 固定中文失败文案覆盖 7 处',
      ['读取设备列表失败，请稍后重试', '生成配对码失败，请稍后重试', '配对失败，请稍后重试',
        '撤销设备失败，请稍后重试', '读取通道状态失败，请稍后重试', '操作失败，请稍后重试']
        .every((s) => devSrc.includes(s)), null);
    ok('I3 routes/uploads.js 不含 message: e.message / 原样透传 e.message',
      !/message:\s*e\.message/.test(upSrc) && !/message:\s*e\.message\s*\|\|/.test(upSrc));
    ok('I4 routes/uploads.js _fail 校验 status 为 4xx-5xx 整数',
      /Number\.isInteger\(e\.status\)\s*&&\s*e\.status\s*>=\s*400\s*&&\s*e\.status\s*<=\s*599/.test(upSrc));
    const mwSrc = fs.readFileSync(P.authMw, 'utf8');
    ok('I5 middleware/auth.js 不再使用 startsWith 健康检查白名单',
      !/startsWith\('\/api\/health'\)/.test(mwSrc) && /whitelistExact/.test(mwSrc));
  }
})().catch((e) => {
  fail++;
  console.log('  ✗ 未捕获异常: ' + (e && e.stack || e));
}).finally(() => {
  try { require(P.guard).reset(); } catch (e) { /* ignore */ }
  try { require(P.chunk).stopPruneTimer(); } catch (e) { /* ignore */ }
  for (const t of _intervals) { try { clearInterval(t); } catch (e) { /* ignore */ } }
  global.setInterval = _nativeSetInterval;
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
});