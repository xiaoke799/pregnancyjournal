#!/usr/bin/env node
/**
 * device-sign 直接单测 —— 请求签名 / 防篡改 / 防重放 / nonce 存储的边界语义
 *
 * 【为什么还要一套直接单测】
 * `verify_sync_merge.js` 已用真进程 + 真 HTTP 验过主干：不带签名 401、签名不对 401、
 * 同一 nonce 重放被拒、请求体被改 401、multipart 的 sha 头没进签名 401、重启后同一 nonce
 * 仍被拒。但 HTTP 层**拨不动时钟**、也看不到模块内部状态，下面这些只有把模块本身拉出来才能验：
 *   · ±300 秒时间窗的**边界**（恰好 300 秒放行 / 301 秒拒）；越界请求不占 nonce 表；
 *   · nonce 长度边界（15 拒 / 16 放行）、TTL 边界（到期前 1ms 仍拒 / 恰好满 10 分钟按过期算）；
 *   · nonce 字符集与上限（P3-34）：只允许字母数字与 `. _ ~ + / = -`、16–128 字符 ——
 *     带 `\t` 的 nonce 会把 `.sign-nonce` 的 TSV 行写成四段，重启重载后被截断成另一个 nonce，
 *     原请求的 nonce 没被记住、10 分钟内重启后可重放；上万字符的长 nonce 能把追加文件撑到几百 MB；
 *   · 签名错误的请求**不占用 nonce**（否则谁都能把去重表刷满，把正常请求挤成重放）；
 *   · nonce 去重按设备隔离（同一 nonce 换台设备不互相挡）；
 *   · 篡改请求体 / 路径 / 查询串 / 方法 / 用错 sign_key 全部拒；
 *   · multipart 摘要 = `multipart:<Content-Length>:<小写 sha256>`（缺 sha 头 / 非 64 位 hex 拒，
 *     大写 64 位 hex 归一后可用；原始字节不进摘要，这是文件头写明的取舍）；
 *   · 签名串逐字复刻协议（ts\nnonce\nMETHOD\npathWithQuery\nbodyDigest，method 大写、保留
 *     originalUrl 的查询串、缺 originalUrl 退回 url）；
 *   · `.sign-nonce` 落盘格式、重启重载后仍拒旧 nonce、坏行 / 过期行跳过；
 *   · `_pruneNonces` 的 512 条常规清理与 5000 条超额腾位（先清过期、再腾到 3/4 水位）；
 *     被腾出内存的**未过期** nonce 仍在 `.sign-nonce` 里：内存未命中时回查磁盘挡下重放，
 *     整理也不会顺手删掉它们（P3-32：原实现只删内存、整理从内存重建文件 ⇒ 被腾的未过期
 *     nonce 盘上也消失，抓包者可在 ±300 秒窗口内重放成功）；
 *   · **文件行数超过 COMPACT_AT 触发原子整理**（去过期 + 去重）—— 2026-12-21 发现原实现的
 *     阈值判的是 `_nonces.size > COMPACT_AT`，而内存表被 NONCE_MAX=5000 封顶永远到不了 20000，
 *     整理分支不可达、`.sign-nonce` 只追加不收缩（P3-30）。本段先设 19999 行（2 条重复有效行 +
 *     19997 条过期行）验证「恰好 20000 行不整理、20001 行整理成 3 行且去重」。
 *
 * 【不落真数据目录】
 * `device-sign.js` 在 require 时用 config.DATA_DIR 拼出 `.sign-nonce` 路径，所以本套件在
 * require 被测模块**之前**把 DATA_DIR / STORAGE_DIR 指到系统临时目录，跑完删掉，不碰仓库 data/。
 * 时间用覆盖 `Date.now` 的假时钟推进（套件是独立进程，不影响别人）。
 *
 * 用法：node tools/verify/verify_device_sign.js
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENV = require('./_env');
const SERVER_DIR = ENV.SERVER_DIR || path.resolve(__dirname, '..', '..', 'app', 'server', 'node');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else {
    fail++;
    const d = detail === undefined ? '' : ' —— ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
    console.log(`  ✗ ${name}${d}`);
  }
}

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-device-sign-'));
process.env.DATA_DIR = TMP_DATA;
process.env.STORAGE_DIR = TMP_DATA;

const NONCE_FILE = path.join(TMP_DATA, '.sign-nonce');
const T0_MS = 1_800_000_000_000;
const T0_SEC = Math.floor(T0_MS / 1000);
const TTL = 10 * 60 * 1000;
const SKEW = 300;
const EMPTY_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';
const A1_SHA = '015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862';
const OPS_SHA = 'b2f0effc1a37cecc88986e93381ca24c017e5b7a288ea14a9462ae9b4c466f0c';
const HMAC_VECTOR = 'f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8';

// 种子文件：load 解析要能容忍坏行、跳过过期行、保留未过期行
fs.writeFileSync(NONCE_FILE, [
  `seed-dev\tseed-good-nonce-0001\t${T0_MS + TTL}`,
  `seed-dev\tseed-expired-nonce-0002\t${T0_MS - 1}`,
  `seed-dev\tseed-badexp-nonce-0003\tabc`,
  `seed-dev\t\t${T0_MS + TTL}`,
  `\tseed-nodev-nonce-0004\t${T0_MS + TTL}`,
  `garbage-line-without-tabs`,
  `seed-dev\tseed-still-expired-0006\t${T0_MS - 1}`,
].join('\n') + '\n');

// ---------------------------------------------------------------------------
// 独立复刻的协议实现（刻意不复用被测模块，抄错了就该红）
// ---------------------------------------------------------------------------
function mkReq(o) {
  o = o || {};
  return {
    method: o.method || 'GET',
    originalUrl: o.url !== undefined ? o.url : '/api/v1/sync/state',
    headers: Object.assign({}, o.headers || {}),
    _rawBody: o.body !== undefined ? o.body : undefined,
  };
}
function indepDigest(req) {
  const ct = String((req.headers && req.headers['content-type']) || '').toLowerCase();
  if (ct.startsWith('multipart/form-data')) {
    const sha = String((req.headers && req.headers['x-pj-file-sha256']) || '').trim().toLowerCase();
    return `multipart:${(req.headers && req.headers['content-length']) || 0}:${sha}`;
  }
  const raw = req._rawBody;
  return crypto.createHash('sha256').update(raw && raw.length ? raw : Buffer.alloc(0)).digest('hex');
}
function indepCanonical(req, ts, nonce) {
  return `${ts}\n${nonce}\n${String(req.method || '').toUpperCase()}\n${req.originalUrl || req.url || ''}\n${indepDigest(req)}`;
}
function indepSign(key, req, ts, nonce) {
  return crypto.createHmac('sha256', String(key)).update(indepCanonical(req, ts, nonce)).digest('hex');
}
function signedHeaders(dev, req, ts, nonce, signOverride) {
  const sign = signOverride || indepSign(dev.sign_key, req, ts, nonce);
  return Object.assign({}, req.headers, { 'x-pj-ts': String(ts), 'x-pj-nonce': nonce, 'x-pj-sign': sign });
}
function withHeaders(req, headers) {
  return Object.assign({}, req, { headers });
}
let seq = 0;
function nn(tag) {
  seq += 1;
  return `${tag || 'nonce'}-${String(seq).padStart(4, '0')}-nonce-abcdef`;
}
function claim(sgn, dev, req, ts, nonce, signOverride) {
  const headers = signedHeaders(dev, req, ts, nonce, signOverride);
  return { r: sgn.verifyRequest(withHeaders(req, headers), dev), headers };
}

const realDateNow = Date.now;
let fakeNow = T0_MS;
Date.now = () => fakeNow;

let sgn = null;
try {
  const signPath = require.resolve(path.join(SERVER_DIR, 'services', 'device-sign.js'));
  sgn = require(signPath);

  // ---- A. 常量与导出 ----
  console.log('\nA. 常量与导出');
  ok('TS_SKEW_SEC=300 / NONCE_TTL_MS=10 分钟 / NONCE_MAX=5000',
    sgn.TS_SKEW_SEC === SKEW && sgn.NONCE_TTL_MS === TTL && sgn.NONCE_MAX === 5000,
    { TS_SKEW_SEC: sgn.TS_SKEW_SEC, NONCE_TTL_MS: sgn.NONCE_TTL_MS, NONCE_MAX: sgn.NONCE_MAX });
  ok('导出 verifyRequest / canonicalString / bodyDigest / hmacHex / _claimNonce / _nonces(Map)',
    typeof sgn.verifyRequest === 'function' && typeof sgn.canonicalString === 'function'
    && typeof sgn.bodyDigest === 'function' && typeof sgn.hmacHex === 'function'
    && typeof sgn._claimNonce === 'function' && sgn._nonces instanceof Map, null);

  // ---- B. 签名串 / HMAC / 摘要（独立复刻 + 已知向量） ----
  console.log('\nB. 签名串 / HMAC / 摘要');
  ok('hmacHex 已知向量：HMAC-SHA256("key", "The quick brown fox…")',
    sgn.hmacHex('key', 'The quick brown fox jumps over the lazy dog') === HMAC_VECTOR,
    sgn.hmacHex('key', 'The quick brown fox jumps over the lazy dog'));
  ok('bodyDigest 无请求体 = sha256("")', sgn.bodyDigest(mkReq({})) === EMPTY_SHA, sgn.bodyDigest(mkReq({})));
  ok('bodyDigest 空 Buffer = sha256("")',
    sgn.bodyDigest({ method: 'POST', headers: {}, _rawBody: Buffer.alloc(0) }) === EMPTY_SHA);
  ok('bodyDigest 普通请求 = sha256(原始字节)',
    sgn.bodyDigest(mkReq({ method: 'POST', body: Buffer.from('{"a":1}') })) === A1_SHA,
    sgn.bodyDigest(mkReq({ method: 'POST', body: Buffer.from('{"a":1}') })));

  const upperSha = 'AB'.repeat(32);
  const mpReq = {
    method: 'POST', originalUrl: '/api/v1/photos', _rawBody: Buffer.from('raw-bytes-not-read'),
    headers: {
      'content-type': 'Multipart/Form-Data; boundary=----pj',
      'content-length': '4096',
      'x-pj-file-sha256': '  ' + upperSha + '  ',
    },
  };
  ok('bodyDigest multipart = multipart:<Content-Length>:<小写 sha256>（头去空白、大小写归一）',
    sgn.bodyDigest(mpReq) === 'multipart:4096:' + upperSha.toLowerCase(), sgn.bodyDigest(mpReq));
  ok('bodyDigest multipart 缺 Content-Length 时长度按 0',
    sgn.bodyDigest({ method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=x', 'x-pj-file-sha256': upperSha } })
      === 'multipart:0:' + upperSha.toLowerCase());
  ok('multipart 摘要不读原始字节（只锁长度 + 声明 sha，字节完整性交上传复核）',
    sgn.bodyDigest(Object.assign({}, mpReq, { _rawBody: Buffer.from('completely different bytes') }))
      === 'multipart:4096:' + upperSha.toLowerCase());

  const postReq = mkReq({
    method: 'post', url: '/api/v1/sync/push?since=1&x=a%20b',
    headers: { 'content-type': 'application/json' }, body: Buffer.from('{"ops":[]}'),
  });
  const canon = sgn.canonicalString(postReq, String(T0_SEC), 'abcdefghijklmnop');
  const expectCanon = `${T0_SEC}\nabcdefghijklmnop\nPOST\n/api/v1/sync/push?since=1&x=a%20b\n${OPS_SHA}`;
  ok('签名串 = ts\\nnonce\\nMETHOD\\npathWithQuery\\nbodyDigest（method 大写、保留 /api/v1 前缀与查询串）',
    canon === expectCanon, canon);
  ok('canonicalString 与按协议文档独立复刻的串逐字一致',
    canon === indepCanonical(postReq, String(T0_SEC), 'abcdefghijklmnop'));
  const urlOnly = { method: 'get', url: '/api/v1/ping?x=1', headers: {} };
  ok('canonicalString：无 originalUrl 退回 req.url，method 小写也转大写',
    sgn.canonicalString(urlOnly, '1800000000', 'abcdefghijklmnop')
      === `1800000000\nabcdefghijklmnop\nGET\n/api/v1/ping?x=1\n${EMPTY_SHA}`,
    sgn.canonicalString(urlOnly, '1800000000', 'abcdefghijklmnop'));
  ok('canonicalString：path 全缺时为空串而非 undefined',
    sgn.canonicalString({ method: 'GET', headers: {} }, '1800000000', 'abcdefghijklmnop')
      === `1800000000\nabcdefghijklmnop\nGET\n\n${EMPTY_SHA}`);

  // ---- C. 前置校验：旧凭据 / 缺头 / nonce 长度 / multipart sha / ts 格式 ----
  console.log('\nC. 前置校验');
  const devA = { id: 'dev-a', sign_key: 'sk_test_key_aaaaaaaaaaaaaaaa' };
  const devB = { id: 'dev-b', sign_key: 'sk_test_key_bbbbbbbbbbbbbbbb' };
  for (const [label, dev] of [['null 设备', null], ['空 sign_key', { id: 'dev-old', sign_key: '' }], ['缺 sign_key', { id: 'dev-old' }]]) {
    const r = sgn.verifyRequest(mkReq({}), dev);
    ok(`无 sign_key 拒签（${label}，文案提示凭据过旧重新配对）`,
      r.ok === false && /凭据过旧/.test(r.message || ''), r);
  }
  const fullHeaders = signedHeaders(devA, mkReq({}), T0_SEC, nn('miss'));
  for (const h of ['x-pj-ts', 'x-pj-nonce', 'x-pj-sign']) {
    const hs = Object.assign({}, fullHeaders);
    delete hs[h];
    const r = sgn.verifyRequest(withHeaders(mkReq({}), hs), devA);
    ok(`缺 ${h} → 拒，文案「缺少请求签名」`, r.ok === false && /缺少请求签名/.test(r.message || ''), r);
  }
  const shortNonce = 'a'.repeat(15);
  const rShort = claim(sgn, devA, mkReq({}), T0_SEC, shortNonce).r;
  ok('nonce 长度 15 → 拒（至少 16 字符）', rShort.ok === false && /太短/.test(rShort.message || ''), rShort);
  ok('被拒的短 nonce 不进去重表', !sgn._nonces.has('dev-a:' + shortNonce));
  const n16 = 'b'.repeat(16);
  const r16 = claim(sgn, devA, mkReq({}), T0_SEC, n16).r;
  ok('nonce 恰好 16 字符放行（长度边界）', r16.ok === true, r16);

  // P3-34：nonce 原来只验「≥16 字符」，不验字符集也不设上限。
  // 带 \t 的合法签名请求会把 .sign-nonce 的一行写成 `dev\tnonce前段\texp伪造值\t真实exp`，
  // 重启重载按前三段解析成「另一个 nonce」⇒ 原 nonce 没被记住，10 分钟内重启后同一请求可重放；
  // 上万字符的长 nonce 则每题一行占十几 KB，追加文件在 COMPACT_AT 前能涨到几百 MB。
  const tabNonce = 'aaaaaaaaaaaaaaaa\t9999999999999';
  const rTab = claim(sgn, devA, mkReq({}), T0_SEC, tabNonce).r;
  ok('nonce 含制表符 \\t → 拒（不支持的字符），不进去重表、不落盘',
    rTab.ok === false && /不支持的字符/.test(rTab.message || '')
    && !sgn._nonces.has('dev-a:' + tabNonce)
    && !sgn._nonces.has('dev-a:aaaaaaaaaaaaaaaa')
    && !fs.readFileSync(NONCE_FILE, 'utf8').includes(tabNonce),
    rTab);
  const spaceNonce = 'aaaaaaaaaaaaaaaa bbbbbbbb';
  const rSpace = claim(sgn, devA, mkReq({}), T0_SEC, spaceNonce).r;
  ok('nonce 含空格 → 拒', rSpace.ok === false && /不支持的字符/.test(rSpace.message || ''), rSpace);
  const colonNonce = 'aaaaaaaaaaaaaaaa:bbbbbbbb';
  const rColon = claim(sgn, devA, mkReq({}), T0_SEC, colonNonce).r;
  ok('nonce 含冒号 → 拒（内存键 deviceId:nonce 不以冒号当可注入分隔符）',
    rColon.ok === false && /不支持的字符/.test(rColon.message || ''), rColon);
  const nonce128 = 'A1._~+/=-'.repeat(16).slice(0, 128);
  const r128 = claim(sgn, devA, mkReq({}), T0_SEC, nonce128).r;
  ok('nonce 恰好 128 字符且用满允许字符集（字母数字 . _ ~ + / = -）放行',
    nonce128.length === 128 && r128.ok === true, r128);
  const nonce129 = 'a'.repeat(129);
  const r129 = claim(sgn, devA, mkReq({}), T0_SEC, nonce129).r;
  ok('nonce 129 字符 → 拒（上限 128），不进去重表、不落盘',
    r129.ok === false && /太长/.test(r129.message || '')
    && !sgn._nonces.has('dev-a:' + nonce129)
    && !fs.readFileSync(NONCE_FILE, 'utf8').includes(nonce129),
    r129);

  const mpBase = () => mkReq({
    method: 'POST', url: '/api/v1/photos', body: Buffer.from('raw-bytes-not-read'),
    headers: { 'content-type': 'multipart/form-data; boundary=----pj', 'content-length': '1234' },
  });
  const rMpNoSha = claim(sgn, devA, mpBase(), T0_SEC, nn('mp')).r;
  ok('multipart 缺 X-PJ-File-Sha256 → 拒', rMpNoSha.ok === false && /X-PJ-File-Sha256/.test(rMpNoSha.message || ''), rMpNoSha);
  const bad63 = mpBase(); bad63.headers['x-pj-file-sha256'] = 'a'.repeat(63);
  const rMp63 = claim(sgn, devA, bad63, T0_SEC, nn('mp')).r;
  ok('multipart sha 只有 63 位 → 拒', rMp63.ok === false && /X-PJ-File-Sha256/.test(rMp63.message || ''), rMp63);
  const badHex = mpBase(); badHex.headers['x-pj-file-sha256'] = 'g'.repeat(64);
  const rMpHex = claim(sgn, devA, badHex, T0_SEC, nn('mp')).r;
  ok('multipart sha 含非十六进制字符 → 拒', rMpHex.ok === false && /X-PJ-File-Sha256/.test(rMpHex.message || ''), rMpHex);
  const upMp = mpBase(); upMp.headers['x-pj-file-sha256'] = upperSha;
  const rMpUpper = claim(sgn, devA, upMp, T0_SEC, nn('mp')).r;
  ok('multipart sha 大写 64 位 hex 可接受（摘要按小写归一后验签通过）', rMpUpper.ok === true, rMpUpper);

  const rTsAbc = claim(sgn, devA, mkReq({}), 'abc', nn('ts')).r;
  ok('X-PJ-Ts 非数字 → 拒（必须是 Unix 秒）', rTsAbc.ok === false && /Unix 秒/.test(rTsAbc.message || ''), rTsAbc);
  const rTsInf = claim(sgn, devA, mkReq({}), 'Infinity', nn('ts')).r;
  ok('X-PJ-Ts=Infinity → 拒', rTsInf.ok === false && /Unix 秒/.test(rTsInf.message || ''), rTsInf);

  // ---- D. 时间窗边界（假时钟） ----
  console.log('\nD. 时间窗边界 ±300 秒');
  fakeNow = T0_MS;
  const rM300 = claim(sgn, devA, mkReq({}), T0_SEC - 300, nn('skew')).r;
  ok('ts = now - 300 秒（恰好 5 分钟）放行', rM300.ok === true, rM300);
  const rP300 = claim(sgn, devA, mkReq({}), T0_SEC + 300, nn('skew')).r;
  ok('ts = now + 300 秒（恰好 5 分钟）放行', rP300.ok === true, rP300);
  const rM301 = claim(sgn, devA, mkReq({}), T0_SEC - 301, nn('skew')).r;
  ok('ts = now - 301 秒拒，文案提示偏差过大且检查手机时间',
    rM301.ok === false && /偏差过大/.test(rM301.message || '') && /手机时间/.test(rM301.message || ''), rM301);
  const rP301 = claim(sgn, devA, mkReq({}), T0_SEC + 301, nn('skew')).r;
  ok('ts = now + 301 秒拒', rP301.ok === false && /偏差过大/.test(rP301.message || ''), rP301);
  const skewNonce = nn('skewreuse');
  const rSkewRej = claim(sgn, devA, mkReq({}), T0_SEC + 500, skewNonce).r;
  ok('越界被拒且不占 nonce 表',
    rSkewRej.ok === false && !sgn._nonces.has('dev-a:' + skewNonce), { r: rSkewRej, has: sgn._nonces.has('dev-a:' + skewNonce) });
  const rSkewReuse = claim(sgn, devA, mkReq({}), T0_SEC, skewNonce).r;
  ok('同一 nonce 换成合法时间戳后可用（越界请求未污染去重表）', rSkewReuse.ok === true, rSkewReuse);

  // ---- E. nonce 生命周期 / 重放 / 篡改 ----
  console.log('\nE. nonce 生命周期 / 重放 / 篡改');
  fakeNow = T0_MS;
  const replayNonce = nn('replay');
  const first = claim(sgn, devA, mkReq({}), T0_SEC, replayNonce);
  ok('首次合法签名请求通过', first.r.ok === true, first.r);
  ok('nonce 表记录 dev-a:<nonce> 且到期 = now + 10 分钟',
    sgn._nonces.get('dev-a:' + replayNonce) === T0_MS + TTL, sgn._nonces.get('dev-a:' + replayNonce));
  const replay = sgn.verifyRequest(withHeaders(mkReq({}), first.headers), devA);
  ok('同一请求立即重放（同 nonce / 同 ts）被拒，文案「已经处理过」',
    replay.ok === false && /已经处理过/.test(replay.message || ''), replay);
  const rOtherDev = claim(sgn, devB, mkReq({}), T0_SEC, replayNonce).r;
  ok('同一 nonce 换一台设备不互相挡（去重键含 deviceId）', rOtherDev.ok === true, rOtherDev);

  const freeNonce = nn('badsign');
  const badSign = claim(sgn, devA, mkReq({}), T0_SEC, freeNonce, 'deadbeef'.repeat(8)).r;
  ok('签名错误 → 拒，文案「签名不正确」', badSign.ok === false && /签名不正确/.test(badSign.message || ''), badSign);
  ok('签名错误的请求不占用 nonce（防把去重表刷满）', !sgn._nonces.has('dev-a:' + freeNonce));
  const afterBadSign = claim(sgn, devA, mkReq({}), T0_SEC, freeNonce).r;
  ok('同一 nonce 随后用正确签名可以通过', afterBadSign.ok === true, afterBadSign);

  const jsonReq = () => mkReq({
    method: 'POST', url: '/api/v1/sync/push',
    headers: { 'content-type': 'application/json' }, body: Buffer.from('{"ops":[]}'),
  });
  function tamperCase(label, signReq, sendReq) {
    const nonce = nn('tamper');
    const hs = signedHeaders(devA, signReq, T0_SEC, nonce);
    const r = sgn.verifyRequest(withHeaders(sendReq, Object.assign({}, sendReq.headers, hs)), devA);
    ok(label, r.ok === false && /签名不正确/.test(r.message || '') && !sgn._nonces.has('dev-a:' + nonce), r);
  }
  tamperCase('篡改请求体（签名照旧）→ 拒且不占 nonce',
    jsonReq(), (() => { const r = jsonReq(); r._rawBody = Buffer.from('{"ops":[{"op":"delete"}]}'); return r; })());
  tamperCase('篡改路径 → 拒',
    jsonReq(), (() => { const r = jsonReq(); r.originalUrl = '/api/v1/sync/pull'; return r; })());
  tamperCase('篡改查询串 → 拒',
    jsonReq(), (() => { const r = jsonReq(); r.originalUrl = '/api/v1/sync/push?x=1'; return r; })());
  tamperCase('篡改方法（POST→DELETE）→ 拒',
    jsonReq(), (() => { const r = jsonReq(); r.method = 'DELETE'; return r; })());
  const wrongKeyHeaders = signedHeaders(devB, jsonReq(), T0_SEC, nn('wrongkey'));
  const rWrongKey = sgn.verifyRequest(withHeaders(jsonReq(), wrongKeyHeaders), devA);
  ok('用别的设备 sign_key 签名 → 拒', rWrongKey.ok === false && /签名不正确/.test(rWrongKey.message || ''), rWrongKey);

  const n63 = nn('shortsign');
  const h63 = signedHeaders(devA, mkReq({}), T0_SEC, n63);
  h63['x-pj-sign'] = h63['x-pj-sign'].slice(0, 63);
  const r63 = sgn.verifyRequest(withHeaders(mkReq({}), h63), devA);
  ok('签名长度不符（63 位）→ 拒且不抛错（safeEqual 长度短路）',
    r63.ok === false && /签名不正确/.test(r63.message || ''), r63);
  const nUp = nn('upper');
  const hUp = signedHeaders(devA, mkReq({}), T0_SEC, nUp);
  hUp['x-pj-sign'] = '  ' + hUp['x-pj-sign'].toUpperCase() + '  ';
  const rUp = sgn.verifyRequest(withHeaders(mkReq({}), hUp), devA);
  ok('签名头大小写 / 首尾空白归一后验签通过', rUp.ok === true, rUp);

  const ttlNonce = nn('ttl');
  const ttlFirst = claim(sgn, devA, mkReq({}), T0_SEC, ttlNonce).r;
  ok('TTL 起点：T0 签名通过，到期时刻 = T0 + 10 分钟',
    ttlFirst.ok === true && sgn._nonces.get('dev-a:' + ttlNonce) === T0_MS + TTL,
    { r: ttlFirst, exp: sgn._nonces.get('dev-a:' + ttlNonce) });
  fakeNow = T0_MS + TTL - 1;
  const ttlNearSec = Math.floor(fakeNow / 1000);
  const ttlNear = claim(sgn, devA, mkReq({}), ttlNearSec, ttlNonce).r;
  ok('10 分钟到期前 1ms 重放仍被拒（新 ts 也不能复用）',
    ttlNear.ok === false && /已经处理过/.test(ttlNear.message || ''), ttlNear);
  fakeNow = T0_MS + TTL;
  const ttlExpSec = Math.floor(fakeNow / 1000);
  const ttlExp = claim(sgn, devA, mkReq({}), ttlExpSec, ttlNonce).r;
  ok('恰好满 10 分钟（hit === now）按过期算，可重新占用并刷新到期',
    ttlExp.ok === true && sgn._nonces.get('dev-a:' + ttlNonce) === fakeNow + TTL,
    { r: ttlExp, exp: sgn._nonces.get('dev-a:' + ttlNonce) });

  // ---- F. 落盘 / 重启重载 ----
  console.log('\nF. .sign-nonce 落盘与重启重载');
  fakeNow = T0_MS;
  ok('_loadStore 读回未过期种子行：seed-good 重放被拒',
    sgn._claimNonce('seed-dev', 'seed-good-nonce-0001', T0_MS) === false);
  ok('_loadStore 跳过已过期种子行：seed-expired 可重新占用',
    sgn._claimNonce('seed-dev', 'seed-expired-nonce-0002', T0_MS) === true);
  ok('_loadStore 跳过到期时间非数字的坏行：seed-badexp 可占用',
    sgn._claimNonce('seed-dev', 'seed-badexp-nonce-0003', T0_MS) === true);
  ok('_loadStore 跳过缺字段坏行且不抛错：seed-nodev 可占用',
    sgn._claimNonce('seed-dev', 'seed-nodev-nonce-0004', T0_MS) === true);
  const fileBeforeRestart = fs.readFileSync(NONCE_FILE, 'utf8').split('\n').filter(Boolean);
  ok('文件每行格式为 deviceId\\tnonce\\t到期毫秒（replayNonce 行逐字匹配）',
    fileBeforeRestart.includes(`dev-a\t${replayNonce}\t${T0_MS + TTL}`),
    fileBeforeRestart.filter((l) => l.includes(replayNonce)));

  delete require.cache[signPath];
  const sign2 = require(signPath);
  ok('重载模块后内存表为空（模拟进程重启）',
    sign2._nonces instanceof Map && sign2._nonces.size === 0, sign2._nonces && sign2._nonces.size);
  ok('重启后首次占用触发 _loadStore：上次用过的 nonce 重放仍被拒（replayNonce）',
    sign2._claimNonce('dev-a', replayNonce, T0_MS) === false);
  ok('重启加载：未过期历史 nonce 进内存表，已过期行 seed-still-expired 不载入',
    sign2._nonces.has('dev-a:' + replayNonce)
    && sign2._nonces.has('seed-dev:seed-good-nonce-0001')
    && !sign2._nonces.has('seed-dev:seed-still-expired-0006'),
    { size: sign2._nonces.size, stillExpired: sign2._nonces.has('seed-dev:seed-still-expired-0006') });
  ok('重启后新 nonce 可正常占用并落盘',
    sign2._claimNonce('dev-a', 'restart-fresh-nonce-0001', T0_MS) === true
    && fs.readFileSync(NONCE_FILE, 'utf8').includes('restart-fresh-nonce-0001'));
  sgn = sign2;

  // ---- G. 容量：过期清理、超额腾位、被腾出的未过期 nonce 仍拒重放（P3-32） ----
  console.log('\nG. 内存表容量与超额腾位（磁盘回查）');
  fakeNow = T0_MS;
  const beforePrune = sgn._nonces.size;
  for (let i = 0; i < 300; i++) sgn._nonces.set(`expired:old-${i}`, fakeNow - 1);
  for (let i = 0; i < 300; i++) sgn._nonces.set(`keep:keep-nonce-${String(i).padStart(4, '0')}`, fakeNow + 60000);
  const pruneClaim = sgn._claimNonce('prune-dev', 'prune-new-nonce-0001', fakeNow);
  ok('_pruneNonces 常规清理：≥512 条时剔除全部过期条目、保留未过期的',
    pruneClaim === true && sgn._nonces.size === beforePrune + 300 + 1,
    { beforePrune, after: sgn._nonces.size, expect: beforePrune + 301 });
  ok('常规清理后过期 key 已删、未过期 key 仍在',
    !sgn._nonces.has('expired:old-0') && !sgn._nonces.has('expired:old-299')
    && sgn._nonces.has('keep:keep-nonce-0000') && sgn._nonces.has('keep:keep-nonce-0299'));

  // 超额：内存里塞 5200 条未过期（模拟 10 分钟内有 > NONCE_MAX 个合法签名请求）
  const bulkKey = (i) => 'bulk:bulk-nonce-' + String(i).padStart(4, '0');
  const BULK = 5200;
  const FLOOR = Math.floor(sgn.NONCE_MAX * 3 / 4);
  for (let i = 0; i < BULK; i++) sgn._nonces.set(bulkKey(i), fakeNow + 60000);
  const totalBeforeCap = sgn._nonces.size;
  const capClaim = sgn._claimNonce('bulk-dev', 'bulk-new-nonce-0001', fakeNow);
  ok('_pruneNonces 超额（>5000）：先清过期再按插入顺序腾到 3/4 水位（3750），内存仍有界',
    capClaim === true && sgn._nonces.size === FLOOR + 1,
    { totalBeforeCap, expect: FLOOR + 1, actual: sgn._nonces.size });
  ok('超额腾掉最早的条目、保留最新条目与新 nonce',
    !sgn._nonces.has(bulkKey(0)) && !sgn._nonces.has(bulkKey(1))
    && sgn._nonces.has(bulkKey(BULK - 1)) && sgn._nonces.has('bulk-dev:bulk-new-nonce-0001'),
    { first: sgn._nonces.has(bulkKey(0)), last: sgn._nonces.has(bulkKey(BULK - 1)) });

  // 被腾出的「未过期」nonce 不能当新 nonce 放行：真实落盘后再触发腾位 + 整理
  fakeNow = T0_MS;
  const CAP_LIVE = 19990; // + 10 条过期行 = 20000 行（恰好 == COMPACT_AT）
  const capLines = [];
  for (let i = 0; i < CAP_LIVE; i++) capLines.push(`cap-ev\tlive-nonce-${String(i).padStart(5, '0')}\t${fakeNow + TTL}`);
  for (let i = 0; i < 10; i++) capLines.push(`cap-ev\tdead-nonce-${String(i).padStart(5, '0')}\t${fakeNow - 1}`);
  fs.writeFileSync(NONCE_FILE, capLines.join('\n') + '\n');
  delete require.cache[signPath];
  sgn = require(signPath);
  const devCap = { id: 'cap-ev', sign_key: 'sk_test_key_capcapcapcapcapcap' };
  const capFresh = claim(sgn, devCap, mkReq({}), T0_SEC, 'fresh-after-cap-nonce-0001');
  ok('载入 19990 条未过期记录后首次占用：内存腾到 3750 水位（+1 新 nonce）且有界',
    capFresh.r.ok === true && sgn._nonces.size === FLOOR + 1,
    { r: capFresh.r, size: sgn._nonces.size, expect: FLOOR + 1 });
  // 此刻磁盘被追加到 20001 行 > COMPACT_AT 已触发整理：被腾出的未过期条目必须仍在文件里
  const capFileLines = fs.readFileSync(NONCE_FILE, 'utf8').split('\n').filter(Boolean);
  ok('腾位后追加触发整理：被内存腾出的未过期 nonce 仍保留在 .sign-nonce（不随整理消失）',
    capFileLines.length === CAP_LIVE + 1
    && capFileLines.includes(`cap-ev\tlive-nonce-00000\t${fakeNow + TTL}`)
    && !capFileLines.some((l) => l.includes('dead-nonce-')),
    { lines: capFileLines.length, expect: CAP_LIVE + 1, has0: capFileLines.some((l) => l.startsWith('cap-ev\tlive-nonce-00000\t')) });
  ok('被腾出内存的未过期 nonce（live-nonce-00000）确实不在内存表里（前提成立）',
    !sgn._nonces.has('cap-ev:live-nonce-00000'));
  const evictedReplay = claim(sgn, devCap, mkReq({}), T0_SEC, 'live-nonce-00000');
  ok('被腾出内存的未过期 nonce 重放仍被拒（内存未命中 → 回查磁盘挡下，文案「已经处理过」）',
    evictedReplay.r.ok === false && /已经处理过/.test(evictedReplay.r.message || '')
    && !sgn._nonces.has('cap-ev:live-nonce-00000'),
    evictedReplay.r);
  const capFresh2 = claim(sgn, devCap, mkReq({}), T0_SEC, 'fresh-after-cap-nonce-0002');
  ok('回查磁盘只挡用过的 nonce：全新的 nonce 照常放行（不误伤）', capFresh2.r.ok === true, capFresh2.r);
  fakeNow = T0_MS + TTL;
  const evictedExpiredSec = Math.floor(fakeNow / 1000);
  const evictedExpired = claim(sgn, devCap, mkReq({}), evictedExpiredSec, 'live-nonce-00000');
  ok('满 10 分钟过期后同一 nonce 可重新占用（磁盘回查只认未过期行）',
    evictedExpired.r.ok === true, evictedExpired.r);

  // ---- H. .sign-nonce 整理：按文件行数触发（P3-30） ----
  console.log('\nH. .sign-nonce 文件整理（COMPACT_AT 按文件行数触发）');
  fakeNow = T0_MS;
  const EXPIRED_N = 19997; // + 2 条重复有效行 = 恰好 19999 行
  const bigLines = [];
  for (let i = 0; i < EXPIRED_N; i++) bigLines.push(`old-dev\told-nonce-${String(i).padStart(5, '0')}\t${fakeNow - 1}`);
  bigLines.push(`old-dev\told-valid-nonce-0001\t${fakeNow + 60000}`);
  bigLines.push(`old-dev\told-valid-nonce-0001\t${fakeNow + 60000}`); // 重复写过的同一 nonce
  fs.writeFileSync(NONCE_FILE, bigLines.join('\n') + '\n');
  delete require.cache[signPath];
  const sign3 = require(signPath);
  sgn = sign3;
  const seedReplay = sgn._claimNonce('old-dev', 'old-valid-nonce-0001', fakeNow);
  ok('19999 行文件只载入 1 条未过期记录（重复行去重，过期行不进内存表）',
    seedReplay === false && sgn._nonces.size === 1, { seedReplay, size: sgn._nonces.size });

  const claimA = sgn._claimNonce('compact-dev', 'compact-nonce-a-0001', fakeNow);
  const linesAfterA = fs.readFileSync(NONCE_FILE, 'utf8').split('\n').filter(Boolean).length;
  ok('文件恰好 20000 行（== COMPACT_AT）时不整理：仍追加不重写',
    claimA === true && linesAfterA === 20000 && sgn._nonces.size === 2
    && !fs.existsSync(NONCE_FILE + '.tmp'),
    { claimA, linesAfterA, size: sgn._nonces.size, tmp: fs.existsSync(NONCE_FILE + '.tmp') });

  const claimB = sgn._claimNonce('compact-dev', 'compact-nonce-b-0001', fakeNow);
  const finalLines = fs.readFileSync(NONCE_FILE, 'utf8').split('\n').filter(Boolean);
  ok('文件行数到 20001（> COMPACT_AT）触发原子整理：重写为 3 行、不残留 .tmp',
    claimB === true && finalLines.length === 3 && sgn._nonces.size === 3
    && !fs.existsSync(NONCE_FILE + '.tmp'),
    { claimB, lines: finalLines.length, size: sgn._nonces.size, tmp: fs.existsSync(NONCE_FILE + '.tmp') });
  ok('整理结果：保留未过期旧记录与新记录，过期行全清，重复行去重为 1 条',
    finalLines.filter((l) => l.startsWith('old-dev\told-valid-nonce-0001\t')).length === 1
    && finalLines.some((l) => l.startsWith('compact-dev\tcompact-nonce-a-0001\t'))
    && finalLines.some((l) => l.startsWith('compact-dev\tcompact-nonce-b-0001\t'))
    && !finalLines.some((l) => l.includes('old-nonce-')),
    { lines: finalLines.length, sample: finalLines.slice(0, 4) });
} catch (e) {
  fail++;
  console.log('  ✗ 异常: ' + (e && e.stack || e));
} finally {
  Date.now = realDateNow;
  try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);