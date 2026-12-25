#!/usr/bin/env node
/**
 * P3-124 基础设施服务边界加固回归（open-api / lan-info / lan-discovery / restore-code /
 * export-write-gate / fs-move / data-perms / write-queue）。
 *
 * 环境变量覆写（Red / Break Check 用）：
 *   PJ_IH_OPENAPI / PJ_IH_LANINFO / PJ_IH_LANDEV / PJ_IH_RESTORE /
 *   PJ_IH_GATE / PJ_IH_FSMOVE / PJ_IH_PERMS / PJ_IH_WQUEUE
 *
 * 只读/纯函数优先；restore-code 用 os.tmpdir 临时 DATA_DIR/STORAGE_DIR 建临时库，不动仓库 data。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(REPO, 'app/server/node');
const TMP = path.join(os.tmpdir(), `pj-infra-hardening-${process.pid}`);
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
process.env.APP_MODE = 'dev';
process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');

// 收集并 unref 定时器，避免 DB 后台定时器拖住退出
const realSetInterval = global.setInterval;
const createdTimers = [];
global.setInterval = function (fn, ms, ...args) {
  const t = realSetInterval(fn, ms, ...args);
  if (t && typeof t.unref === 'function') t.unref();
  createdTimers.push(t);
  return t;
};

const modPath = (envKey, rel) => process.env[envKey] || path.join(SERVER_DIR, rel);

let openApi, lanInfo, lanDev, restoreCode, gate, fsMove, perms, wq, db;
const loadErrors = [];
try { openApi = require(modPath('PJ_IH_OPENAPI', 'services/open-api.js')); } catch (e) { loadErrors.push('open-api: ' + e.message); }
try { lanInfo = require(modPath('PJ_IH_LANINFO', 'services/lan-info.js')); } catch (e) { loadErrors.push('lan-info: ' + e.message); }
try { lanDev = require(modPath('PJ_IH_LANDEV', 'services/lan-discovery.js')); } catch (e) { loadErrors.push('lan-discovery: ' + e.message); }
try { db = require(path.join(SERVER_DIR, 'db.js')); } catch (e) { loadErrors.push('db: ' + e.message); }
try { restoreCode = require(modPath('PJ_IH_RESTORE', 'services/restore-code.js')); } catch (e) { loadErrors.push('restore-code: ' + e.message); }
try { gate = require(modPath('PJ_IH_GATE', 'services/export-write-gate.js')); } catch (e) { loadErrors.push('gate: ' + e.message); }
try { fsMove = require(modPath('PJ_IH_FSMOVE', 'services/fs-move.js')); } catch (e) { loadErrors.push('fs-move: ' + e.message); }
try { perms = require(modPath('PJ_IH_PERMS', 'services/data-perms.js')); } catch (e) { loadErrors.push('data-perms: ' + e.message); }
try { wq = require(modPath('PJ_IH_WQUEUE', 'services/write-queue.js')); } catch (e) { loadErrors.push('write-queue: ' + e.message); }

let pass = 0, fail = 0;
function ok(label, cond, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra !== undefined ? ' —— ' + JSON.stringify(extra) : '')); }
}
function callOr(obj, name, ...args) {
  try {
    if (!obj || typeof obj[name] !== 'function') return undefined;
    return obj[name](...args);
  } catch (e) { return { __threw: String(e && e.message || e) }; }
}
async function asyncCallOr(obj, name, ...args) {
  try {
    if (!obj || typeof obj[name] !== 'function') return undefined;
    return await obj[name](...args);
  } catch (e) { return { __threw: String(e && e.message || e) }; }
}
const BAD = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/;

(async () => {
  if (loadErrors.length) {
    for (const e of loadErrors) ok('模块加载: ' + e, false);
  }

  // ================= A. open-api =================
  console.log('\nA. open-api 输入/回包/响应体边界');
  {
    const st = callOr(openApi, '_safeText', 'A\u0007B\u200bC\u202eD\ufeffE', 20);
    ok('A1 _safeText 剔除控制/零宽/双向/BOM 并保留可读字符', typeof st === 'string' && !BAD.test(st) && st.includes('A') && st.includes('E'), st);
    ok('A2 _safeText 按 Unicode 码点截断（不劈开 emoji）', callOr(openApi, '_safeText', '😀😀😀😀', 2) === '😀😀', callOr(openApi, '_safeText', '😀😀😀😀', 2));
    const defCap = callOr(openApi, '_safeText', 'x'.repeat(400));
    ok('A2b _safeText 默认截断上限为 300 码点', typeof defCap === 'string' && Array.from(defCap).length === 300, typeof defCap === 'string' ? defCap.length : defCap);
    ok('A3 _safeText 非标量（对象/数组/布尔/NaN）回空串', callOr(openApi, '_safeText', {}, 10) === '' && callOr(openApi, '_safeText', [], 10) === '' && callOr(openApi, '_safeText', true, 10) === '' && callOr(openApi, '_safeText', NaN, 10) === '');

    ok('A4 _sanitizeAppName 合法名保留，非法/控制/路径/超长回落 pregnancyjournal',
      callOr(openApi, '_sanitizeAppName', 'my-app_1.2') === 'my-app_1.2'
      && callOr(openApi, '_sanitizeAppName', '../etc') === 'pregnancyjournal'
      && callOr(openApi, '_sanitizeAppName', 'a b') === 'pregnancyjournal'
      && callOr(openApi, '_sanitizeAppName', 'a'.repeat(65)) === 'pregnancyjournal'
      && callOr(openApi, '_sanitizeAppName', 'x\u0000y') === 'pregnancyjournal'
      && callOr(openApi, '_sanitizeAppName', null) === 'pregnancyjournal',
      callOr(openApi, '_sanitizeAppName', '../etc'));

    ok('A5 _normalizeTimeout 非法/非数回落 2500，下限 50、上限 30000，小数向下取整',
      callOr(openApi, '_normalizeTimeout', NaN) === 2500
      && callOr(openApi, '_normalizeTimeout', Infinity) === 2500
      && callOr(openApi, '_normalizeTimeout', '1000') === 2500
      && callOr(openApi, '_normalizeTimeout', true) === 2500
      && callOr(openApi, '_normalizeTimeout', 0) === 50
      && callOr(openApi, '_normalizeTimeout', -10) === 50
      && callOr(openApi, '_normalizeTimeout', 999999) === 30000
      && callOr(openApi, '_normalizeTimeout', 1250.9) === 1250,
      callOr(openApi, '_normalizeTimeout', '1000'));

    ok('A6 _validReqName 只认字母数字._- 且 ≤120',
      callOr(openApi, '_validReqName', 'trim.file.checkUserACL') === true
      && callOr(openApi, '_validReqName', '') === false
      && callOr(openApi, '_validReqName', 'a/b') === false
      && callOr(openApi, '_validReqName', 'a b') === false
      && callOr(openApi, '_validReqName', {}) === false
      && callOr(openApi, '_validReqName', 'a'.repeat(121)) === false);

    ok('A7 _normalizeUid 只认正安全整数/规范十进制串，拒 bool/数组/对象/十六进制/空白/前导零/小数',
      callOr(openApi, '_normalizeUid', 1000) === 1000
      && callOr(openApi, '_normalizeUid', '1000') === 1000
      && callOr(openApi, '_normalizeUid', 0) === null
      && callOr(openApi, '_normalizeUid', -1) === null
      && callOr(openApi, '_normalizeUid', 1.5) === null
      && callOr(openApi, '_normalizeUid', true) === null
      && callOr(openApi, '_normalizeUid', null) === null
      && callOr(openApi, '_normalizeUid', []) === null
      && callOr(openApi, '_normalizeUid', {}) === null
      && callOr(openApi, '_normalizeUid', '0x10') === null
      && callOr(openApi, '_normalizeUid', ' 10 ') === null
      && callOr(openApi, '_normalizeUid', '010') === null
      && callOr(openApi, '_normalizeUid', NaN) === null,
      callOr(openApi, '_normalizeUid', true));

    const manyPaths = Array.from({ length: 70 }, (_, i) => `/vol1/dir${i}`);
    const normPaths = callOr(openApi, '_normalizePaths', ['/vol1/a', '/vol1/a', 'rel/path', 42, null, '/vol1/b\u0000x', '/vol1/\u200bc', ' /vol1/d ']);
    ok('A8 _normalizePaths 只收绝对路径、去重、去空白、过滤 NUL/控制符/非字符串',
      Array.isArray(normPaths) && normPaths.length === 2 && normPaths[0] === '/vol1/a' && normPaths[1] === '/vol1/d', normPaths);
    ok('A9 _normalizePaths 最多 64 条', Array.isArray(callOr(openApi, '_normalizePaths', manyPaths)) && callOr(openApi, '_normalizePaths', manyPaths).length === 64);
    const normSingle = callOr(openApi, '_normalizePaths', '/vol1/only');
    const normNull = callOr(openApi, '_normalizePaths', null);
    ok('A10 _normalizePaths 非数组单值也能处理、空值回 []', Array.isArray(normSingle) && normSingle.length === 1 && Array.isArray(normNull) && normNull.length === 0, [normSingle, normNull]);

    ok('A11 _strictCode 只认安全整数/规范十进制整数串，拒 null/true/数组/对象/hex/科学计数/小数',
      callOr(openApi, '_strictCode', 0) === 0
      && callOr(openApi, '_strictCode', '200001') === 200001
      && callOr(openApi, '_strictCode', '-1') === -1
      && callOr(openApi, '_strictCode', null) === null
      && callOr(openApi, '_strictCode', true) === null
      && callOr(openApi, '_strictCode', []) === null
      && callOr(openApi, '_strictCode', {}) === null
      && callOr(openApi, '_strictCode', '0x10') === null
      && callOr(openApi, '_strictCode', '1e3') === null
      && callOr(openApi, '_strictCode', 1.5) === null
      && callOr(openApi, '_strictCode', '') === null,
      callOr(openApi, '_strictCode', null));

    const pOk = callOr(openApi, '_parseApiResponse', 200, JSON.stringify({ code: 0, msg: 'ok', data: [1, 2] }));
    ok('A12 _parseApiResponse 正常 200 回包 ok=true/code=0/data 保留', !!pOk && pOk.ok === true && pOk.code === 0 && Array.isArray(pOk.data), pOk);
    const pNull = callOr(openApi, '_parseApiResponse', 200, '{"code":null,"data":{"x":1}}');
    ok('A13 _parseApiResponse code=null 不再被 Number(null)===0 当成功', !!pNull && pNull.ok === false && pNull.code === -3, pNull);
    const pBool = callOr(openApi, '_parseApiResponse', 200, '{"code":true}');
    const pArr = callOr(openApi, '_parseApiResponse', 200, '{"code":[]}');
    const pHex = callOr(openApi, '_parseApiResponse', 200, '{"code":"0x10"}');
    ok('A14 _parseApiResponse code 为 true/数组/0x 串一律失败', !!pBool && pBool.ok === false && !!pArr && pArr.ok === false && !!pHex && pHex.ok === false, [pBool, pArr, pHex]);
    const pBad = callOr(openApi, '_parseApiResponse', 200, 'not-json');
    ok('A15 _parseApiResponse 非 JSON 回 code=-2 且不抛', !!pBad && pBad.ok === false && pBad.code === -2 && /响应不是 JSON/.test(pBad.msg), pBad);
    const pNullBody = callOr(openApi, '_parseApiResponse', 200, 'null');
    const pArrBody = callOr(openApi, '_parseApiResponse', 200, '[]');
    const pNumBody = callOr(openApi, '_parseApiResponse', 200, '123');
    ok('A16 _parseApiResponse JSON 为 null/数组/数字时回 -3 不抛', !!pNullBody && pNullBody.ok === false && !!pArrBody && pArrBody.ok === false && !!pNumBody && pNumBody.ok === false);
    const p403 = callOr(openApi, '_parseApiResponse', 403, JSON.stringify({ code: 200004, msg: 'bad\u0000\u202etoken\u200b' + 'x'.repeat(600) }));
    ok('A17 _parseApiResponse 403/200004 翻人话且清洗控制符、按码点截 300',
      !!p403 && p403.ok === false && p403.code === 200004 && /token 无效/.test(p403.msg) && !BAD.test(p403.msg) && Array.from(p403.msg).length <= 300, p403 && p403.msg && p403.msg.length);
    const exObj = callOr(openApi, 'explain', 999, { toString() { throw new Error('x'); } }, 500);
    ok('A18 explain 对对象/恶意 toString 不抛也不输出 [object Object]', typeof exObj === 'string' && !/\[object/.test(exObj) && exObj.length <= 300, exObj);
    const exRaw = callOr(openApi, 'explain', 200001, 'bad\u0001\u202e' + 'y'.repeat(400));
    ok('A19 explain 原始信息剔除控制符并截断到 ≤300', typeof exRaw === 'string' && !BAD.test(exRaw) && Array.from(exRaw).length <= 300);

    const acc = { bytes: 0, chunks: [] };
    ok('A20 _appendBody 限额内累积、超 256KB 立即拒绝', callOr(openApi, '_appendBody', acc, Buffer.alloc(100)) === true
      && acc.bytes === 100
      && callOr(openApi, '_appendBody', acc, Buffer.alloc((callOr(openApi, '_parseApiResponse', 200, '{}') ? openApi.MAX_RESP_BYTES : 0) - 100)) === true
      && callOr(openApi, '_appendBody', acc, Buffer.alloc(1)) === false
      && acc.bytes === (openApi.MAX_RESP_BYTES || -1),
      { bytes: acc.bytes, max: openApi && openApi.MAX_RESP_BYTES });

    const cBadReq = await asyncCallOr(openApi, 'call', 'bad req/name', {});
    ok('A21 call 非法 req 名直接拒绝（不发起请求）', !!cBadReq && cBadReq.ok === false && /请求名无效/.test(cBadReq.msg), cBadReq);
    const circ = {}; circ.self = circ;
    const cCirc = await asyncCallOr(openApi, 'call', 'trim.file.checkUserACL', circ);
    ok('A22 call 循环引用 data 返回可序列化失败（不抛同步异常）', !!cCirc && cCirc.ok === false && /无法序列化/.test(cCirc.msg), cCirc);
    const cBig = await asyncCallOr(openApi, 'call', 'trim.file.checkUserACL', { blob: 'x'.repeat(70 * 1024) });
    ok('A23 call 请求体超过 64KB 直接拒绝', !!cBig && cBig.ok === false && /过大/.test(cBig.msg), cBig && cBig.msg);

    process.env.TRIM_API_TOKEN = 'tok-secret-p3-124';
    const stt = callOr(openApi, 'status');
    delete process.env.TRIM_API_TOKEN;
    ok('A24 status 不泄露 token，has_token 只报布尔', !!stt && JSON.stringify(stt).indexOf('tok-secret-p3-124') === -1 && stt.has_token === true && stt.app_name === 'pregnancyjournal', stt && { has: stt.has_token, app: stt.app_name });

    let threw18 = null; let r18 = null;
    try { r18 = await openApi.getSharedAccessibleFolders(null); } catch (e) { threw18 = e; }
    ok('A25 getSharedAccessibleFolders(null) 不抛、回落 []', !threw18 && Array.isArray(r18), threw18 ? threw18.message : r18);

    let threw19 = null; let r19 = null;
    try { r19 = await openApi.convertPaths([{}], 'zh-CN'); } catch (e) { threw19 = e; }
    ok('A26 convertPaths 全非法路径输入（对象）返回 {} 且不发请求', !threw19 && r19 && typeof r19 === 'object' && Object.keys(r19).length === 0, threw19 ? threw19.message : r19);
  }

  // ================= B. lan-info =================
  console.log('\nB. lan-info 地址分类/排序/缓存隔离');
  {
    ok('B1 _classify 拒绝前导零/空白/非字符串/越界段',
      callOr(lanInfo, '_classify', '192.168.1.131') === 'lan'
      && callOr(lanInfo, '_classify', '100.64.1.2') === 'tailnet'
      && callOr(lanInfo, '_classify', '010.0.0.1') === null
      && callOr(lanInfo, '_classify', '192.168.01.1') === null
      && callOr(lanInfo, '_classify', ' 192.168.1.1') === null
      && callOr(lanInfo, '_classify', '192.168.1.256') === null
      && callOr(lanInfo, '_classify', 42) === null
      && callOr(lanInfo, '_classify', {}) === null,
      callOr(lanInfo, '_classify', '010.0.0.1'));
    ok('B2 _canonicalIPv4 规范四段校验',
      callOr(lanInfo, '_canonicalIPv4', '192.168.1.1') === '192.168.1.1'
      && callOr(lanInfo, '_canonicalIPv4', '192.168.1') === null
      && callOr(lanInfo, '_canonicalIPv4', '192.168.1.1.1') === null
      && callOr(lanInfo, '_canonicalIPv4', '192.168.1.1\n') === null);

    const ord = callOr(lanInfo, 'orderForSource', ['10.1.1.5', null, 42, '', '192.168.9.7'], '192.168.9.20');
    ok('B3 orderForSource 过滤非字符串/空项且同网段优先（不再对 null 调 startsWith 抛错）',
      Array.isArray(ord) && ord.length === 2 && ord[0] === '192.168.9.7' && ord[1] === '10.1.1.5', ord);
    const ordBad = callOr(lanInfo, 'orderForSource', ['10.1.1.5', '192.168.9.7'], '010.9.9.9');
    ok('B4 orderForSource 非法来源（前导零）不乱序、不抛', Array.isArray(ordBad) && ordBad[0] === '10.1.1.5', ordBad);

    const prefArr = callOr(lanInfo, 'preferredForSource', ['192.168.1.1']);
    const prefObj = callOr(lanInfo, 'preferredForSource', {});
    ok('B5 preferredForSource 数组/对象来源不再被 String() 当 IP', prefArr === null && prefObj === null, { prefArr, prefObj });
    ok('B6 preferredForSource 既有口径：lan/tailnet/公网/169.254',
      lanInfo.preferredForSource('192.168.1.190') === 'lan'
      && lanInfo.preferredForSource('100.64.7.5') === 'tailnet'
      && lanInfo.preferredForSource('125.84.148.81') === null
      && lanInfo.preferredForSource('169.254.3.3') === null,
      lanInfo.preferredForSource('192.168.1.190'));

    ok('B7 urls 端口只认 1..65535 整数：true/"7801"/浮点/0/65536 返回空清单',
      Array.isArray(callOr(lanInfo, 'urls', true).lan) && callOr(lanInfo, 'urls', true).lan.length === 0
      && callOr(lanInfo, 'urls', '7801').lan.length === 0
      && callOr(lanInfo, 'urls', 7801.5).lan.length === 0
      && callOr(lanInfo, 'urls', 0).lan.length === 0
      && callOr(lanInfo, 'urls', 65536).lan.length === 0
      && callOr(lanInfo, '_validPort', 7801) === true
      && callOr(lanInfo, '_validPort', 0) === false
      && callOr(lanInfo, '_validPort', 65536) === false,
      callOr(lanInfo, 'urls', true));

    callOr(lanInfo, '_resetCache');
    const s1 = callOr(lanInfo, 'snapshot');
    if (s1 && Array.isArray(s1.lan)) s1.lan.push('evil-cache-poison');
    const s2 = callOr(lanInfo, 'snapshot');
    if (s2 && Array.isArray(s2.lan)) s2.lan.push('evil-cache-poison-hit');
    const s3 = callOr(lanInfo, 'snapshot');
    ok('B8 snapshot 每次返回副本：冷/热缓存下外部 push 都不污染缓存', !!s3 && Array.isArray(s3.lan) && !s3.lan.includes('evil-cache-poison') && !s3.lan.includes('evil-cache-poison-hit'), s3 && s3.lan);

    const realHostname = os.hostname;
    const realIfaces = os.networkInterfaces;
    let fakeSnap = null;
    try {
      os.hostname = () => 'nas\u0000名\u202e' + 'x'.repeat(80);
      os.networkInterfaces = () => ({
        eth0: [{ address: '192.168.1.131', family: 'IPv4', internal: false }],
        bad0: [null, { address: '010.0.0.1', family: 4, internal: false }, { address: 123, family: 4, internal: false }],
        tailscale0: [{ address: '100.64.1.2', family: 'IPv4', internal: false }],
      });
      callOr(lanInfo, '_resetCache');
      fakeSnap = callOr(lanInfo, 'snapshot');
    } finally {
      os.hostname = realHostname;
      os.networkInterfaces = realIfaces;
      callOr(lanInfo, '_resetCache');
    }
    ok('B9 snapshot 对畸形网卡项/主机名兜底：null 项不抛、前导零地址不进清单、主机名去控制且 ≤64 码点',
      !!fakeSnap && Array.isArray(fakeSnap.lan) && fakeSnap.lan.length === 1 && fakeSnap.lan[0] === '192.168.1.131'
      && Array.isArray(fakeSnap.tailnet) && fakeSnap.tailnet.includes('100.64.1.2')
      && typeof fakeSnap.hostname === 'string' && fakeSnap.hostname.length > 0
      && !BAD.test(fakeSnap.hostname) && Array.from(fakeSnap.hostname).length <= 64,
      fakeSnap);
  }

  // ================= C. lan-discovery =================
  console.log('\nC. lan-discovery 限速表上限/来源校验/报错清洗');
  {
    callOr(lanDev, '_resetRateState');
    const r1 = callOr(lanDev, '_rateOk', '10.1.1.1', 1000);
    const r2 = callOr(lanDev, '_rateOk', '10.1.1.1', 1500);
    const r3 = callOr(lanDev, '_rateOk', '10.1.1.1', 2000);
    ok('C1 _rateOk 同 IP 1 秒内限 1 次、满 1 秒恢复', r1 === true && r2 === false && r3 === true, { r1, r2, r3 });
    ok('C2 _rateOk 非法来源（空/对象/控制符）与非有限 now 一律拒绝',
      callOr(lanDev, '_rateOk', '', 3000) === false
      && callOr(lanDev, '_rateOk', {}, 3000) === false
      && callOr(lanDev, '_rateOk', '10.1.1.1\u0000', 3000) === false
      && callOr(lanDev, '_rateOk', '10.1.1.2', NaN) === false);

    callOr(lanDev, '_resetRateState');
    let allTrue = true;
    for (let i = 0; i < 300; i++) {
      const now = 1000 + Math.floor(i / 20) * 1200 + (i % 20) * 10;
      const r = callOr(lanDev, '_rateOk', `10.20.${Math.floor(i / 250)}.${i % 250}`, now);
      if (r !== true) allTrue = false;
    }
    const mapSize = lanDev && lanDev._lastReplyByIp && typeof lanDev._lastReplyByIp.size === 'number' ? lanDev._lastReplyByIp.size : -1;
    ok('C3 _rateOk 来源表硬上限 256（300 个不同来源在 60 秒内打完也不膨胀）', allTrue && mapSize <= 256 && mapSize === 256, { allTrue, mapSize });

    const payload = callOr(lanDev, '_payload', '192.168.1.190');
    let pj = null;
    try { pj = JSON.parse(Buffer.isBuffer(payload) ? payload.toString('utf8') : '{}'); } catch (e) { pj = null; }
    ok('C4 _payload 回包字段完整、无秘密字段、preferred 只可能是 lan/tailnet/null',
      !!pj && pj.app === 'pregnancyjournal' && pj.v === 1 && typeof pj.hostname === 'string'
      && Array.isArray(pj.lan) && Array.isArray(pj.tailnet) && pj.pairing_required === true
      && (pj.preferred === null || pj.preferred === 'lan' || pj.preferred === 'tailnet')
      && !('token' in pj) && !('sign_key' in pj) && !('devices' in pj),
      pj);

    const se = callOr(lanDev, '_safeErr', Object.assign(new Error('bad\u0000\u202e' + 'z'.repeat(500)), {}));
    ok('C5 _safeErr 剔除控制符/双向符并按码点截断 ≤300；非 Error 不抛',
      typeof se === 'string' && !BAD.test(se) && Array.from(se).length <= 300 && typeof callOr(lanDev, '_safeErr', null) === 'string', se);
    ok('C6 _validPort 只认 1..65535 安全整数',
      callOr(lanDev, '_validPort', 7802) === true
      && callOr(lanDev, '_validPort', '7802') === false
      && callOr(lanDev, '_validPort', 0) === false
      && callOr(lanDev, '_validPort', 65536) === false);
  }

  // ================= D. restore-code =================
  console.log('\nD. restore-code 输入类型/失败计数上限/哈希校验');
  {
    try { if (db && typeof db.initDb === 'function') await db.initDb(); } catch (e) { ok('D0 临时库初始化: ' + e.message, false); }
    try { await restoreCode.clearCode(); } catch (e) { /* ignore */ }

    ok('D1 normalize 只认字符串/有限数字：对象/数组/布尔/Symbol/BigInt/NaN 回空串',
      restoreCode.normalize({}) === ''
      && restoreCode.normalize([]) === ''
      && restoreCode.normalize(true) === ''
      && restoreCode.normalize(Symbol('x')) === ''
      && restoreCode.normalize(BigInt(123)) === ''
      && restoreCode.normalize(NaN) === ''
      && restoreCode.normalize(Infinity) === '',
      restoreCode.normalize({}));
    ok('D2 normalize 保留大小写/空白容错并按 64 截断',
      restoreCode.normalize(' ABCD 1234 ') === 'abcd1234'
      && restoreCode.normalize(1234) === '1234'
      && restoreCode.normalize('a'.repeat(100)).length === 64,
      restoreCode.normalize(' ABCD 1234 '));
    ok('D3 validate 拒对象/布尔/数组（旧实现把 true 当合法 4 位码）',
      restoreCode.validate({}) === '恢复码只能用字母和数字'
      && restoreCode.validate(true) === '恢复码只能用字母和数字'
      && restoreCode.validate(['abcd']) === '恢复码只能用字母和数字',
      restoreCode.validate(true));
    ok('D4 validate 既有格式口径不变：3 位/21 位/中文/合法码',
      restoreCode.validate('abc') === '恢复码至少 4 位'
      && restoreCode.validate('a'.repeat(21)) === '恢复码最多 20 位'
      && /字母和数字/.test(restoreCode.validate('中文码测试'))
      && restoreCode.validate('abcd1234') === null);

    let setEmptyErr = null;
    try { await restoreCode.setCode(''); } catch (e) { setEmptyErr = e; }
    ok('D5 setCode 自己拒绝空码/非法码（抛 ERESTORECODE），不落空哈希',
      !!setEmptyErr && setEmptyErr.code === 'ERESTORECODE' && (await restoreCode.hasCode()) === false, setEmptyErr && setEmptyErr.message);
    try { await restoreCode.clearCode(); } catch (e) { /* ignore */ }

    let setOkErr = null;
    try { await restoreCode.setCode('abcd1234'); } catch (e) { setOkErr = e; }
    ok('D6 合法码可设置，verify 大小写/空格容错且一次性拒绝非法输入',
      !setOkErr && (await restoreCode.verify('abcd1234')) === true
      && (await restoreCode.verify(' ABCD 1234 ')) === true
      && (await restoreCode.verify('abcd1235')) === false
      && (await restoreCode.verify({})) === false
      && (await restoreCode.verify('')) === false,
      setOkErr && setOkErr.message);
    const row = await db.queryOne('SELECT value FROM app_config WHERE key = ?', ['restore_code_hash']);
    ok('D7 落库仍是 64 位 sha256 且不含明文', !!row && /^[0-9a-f]{64}$/.test(row.value) && row.value !== 'abcd1234', row && row.value && row.value.length);

    let badHashErr = null;
    try { await restoreCode.setCodeHash('not-a-hash'); } catch (e) { badHashErr = e; }
    ok('D8 setCodeHash 只接受 64 位 hex：非法值抛 ERESTORECODE', !!badHashErr && badHashErr.code === 'ERESTORECODE', badHashErr && badHashErr.message);
    const snap = await restoreCode.snapshotForRestore();
    await restoreCode.reapplyAfterRestore('not-a-hash');
    ok('D9 reapplyAfterRestore 损坏快照按没设码处理（删除键、hasCode=false）',
      typeof snap === 'string' && /^[0-9a-f]{64}$/.test(snap) && (await restoreCode.hasCode()) === false,
      { snap: snap && snap.length, has: await restoreCode.hasCode() });
    await restoreCode.reapplyAfterRestore(snap);
    ok('D10 reapplyAfterRestore 合法快照可回写并恢复 verify', (await restoreCode.hasCode()) === true && (await restoreCode.verify('abcd1234')) === true);

    ok('D11 _uidKey 清洗/截断/非法 uid 归 anon',
      callOr(restoreCode, '_uidKey', {}) === 'anon'
      && callOr(restoreCode, '_uidKey', [1, 2]) === 'anon'
      && callOr(restoreCode, '_uidKey', 'u\u0000\u202e' + 'x'.repeat(200)) === ('u' + 'x'.repeat(127))
      && callOr(restoreCode, '_uidKey', 123) === '123'
      && callOr(restoreCode, '_uidKey', null) === 'anon',
      callOr(restoreCode, '_uidKey', 'u\u0000' + 'x'.repeat(200)));

    await restoreCode.clearCode();
    await restoreCode.setCode('abcd1234');
    for (let i = 0; i < 520; i++) {
      await restoreCode.checkOrMessage('wrongpass', `probe-uid-${i}`);
    }
    const bucketCount = callOr(restoreCode, '_bucketCount');
    ok('D12 失败计数桶数量硬上限 500（520 个不同 uid 试探后不超过上限）',
      restoreCode.MAX_TRACKED === 500 && typeof bucketCount === 'number' && bucketCount <= 500 && bucketCount > 0, { max: restoreCode.MAX_TRACKED, bucketCount });

    await restoreCode.clearCode();
    await restoreCode.setCode('abcd1234');
    const emptyObjMsg = await restoreCode.checkOrMessage({}, 'obj-uid-probe');
    ok('D13 checkOrMessage 对象码按空输入回「请输入恢复码」，不再把 [object Object] 记一次失败',
      typeof emptyObjMsg === 'string' && emptyObjMsg === '请输入恢复码', emptyObjMsg);
    await restoreCode.clearCode();
  }

  // ================= E. export-write-gate =================
  console.log('\nE. export-write-gate 严格布尔与深层祖先');
  {
    const rStr = callOr(gate, 'decideWriteGate', { explicit: 'yes', aclRow: { writable: false } });
    ok('E1 explicit 只认布尔 true：字符串 "yes" 不越权放行', !!rStr && rStr.allow === false && rStr.reason === 'denied', rStr);
    const r1 = callOr(gate, 'decideWriteGate', { explicit: true, aclRow: { writable: false } });
    const r2 = callOr(gate, 'decideWriteGate', { explicit: false, aclRow: null });
    const r3 = callOr(gate, 'decideWriteGate', { explicit: false, aclRow: { writable: false } });
    const r4 = callOr(gate, 'decideWriteGate', { explicit: false, aclRow: { writable: true } });
    ok('E2 既有四分支不变：授权内放行/查不到降级/明确不可写拒/明确可写放行',
      r1.allow === true && r1.reason === 'explicit' && r2.allow === true && r2.reason === 'degraded'
      && r3.allow === false && r3.reason === 'denied' && r4.allow === true && r4.reason === 'writable', [r1, r2, r3, r4]);
    const rArr = callOr(gate, 'decideWriteGate', { explicit: false, aclRow: [] });
    ok('E3 aclRow 非普通对象/数组按明确拒绝（不因缺字段放行）', rArr && rArr.allow === false && rArr.reason === 'denied', rArr);
    const g1 = callOr(gate, 'decideWriteGate', null);
    ok('E4 decideWriteGate(null)/无参不抛并走降级', g1 && g1.allow === true && g1.reason === 'degraded');

    ok('E5 nearestExisting 非法 target（null/对象/空串/NUL）返回 null 不抛',
      callOr(gate, 'nearestExisting', null) === null
      && callOr(gate, 'nearestExisting', {}) === null
      && callOr(gate, 'nearestExisting', '') === null
      && callOr(gate, 'nearestExisting', '/vol1/a\u0000b') === null,
      callOr(gate, 'nearestExisting', null));
    const deep = '/v1/a/b/c/d/e/f/g/h/i/j/k/l';
    const anc = callOr(gate, 'nearestExisting', deep, {
      existsSync: (p) => p === '/v1',
      dirname: path.posix.dirname,
      resolve: path.posix.resolve,
    });
    ok('E6 nearestExisting 向上回溯超过旧 8 层上限（12 层未建目录仍落到 /v1）', anc === '/v1', anc);
  }

  // ================= F. fs-move =================
  console.log('\nF. fs-move 非法路径与跨卷覆盖回滚');
  {
    let e1 = null;
    try { fsMove.moveFileSync(null, '/tmp/x'); } catch (e) { e1 = e; }
    let e2 = null;
    try { fsMove.moveFileSync('/tmp/x', {}); } catch (e) { e2 = e; }
    let e3 = null;
    try { fsMove.moveFileSync('/tmp/a\u0000b', '/tmp/c'); } catch (e) { e3 = e; }
    ok('F1 非法 src/dst（null/对象/NUL）抛 EINVAL 而不是裸 TypeError/意外路径',
      e1 && e1.code === 'EINVAL' && e2 && e2.code === 'EINVAL' && e3 && e3.code === 'EINVAL',
      [e1 && e1.code, e2 && e2.code, e3 && e3.code]);

    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-ih-move-'));
    const realRename = fs.renameSync;
    const realCopy = fs.copyFileSync;
    try {
      // F2 同卷 rename
      const sSame = path.join(box, 'same-src.txt'); const dSame = path.join(box, 'same-dst.txt');
      fs.writeFileSync(sSame, 'SAME');
      const mSame = fsMove.moveFileSync(sSame, dSame);
      ok('F2 同卷仍走原子 rename，内容正确且源消失', mSame && mSame.mode === 'rename' && fs.readFileSync(dSame, 'utf8') === 'SAME' && !fs.existsSync(sSame), mSame);

      // F3 跨卷复制成功
      const sCopy = path.join(box, 'copy-src.txt'); const dCopy = path.join(box, 'copy-dst.txt');
      fs.writeFileSync(sCopy, 'COPY-BODY');
      fs.renameSync = () => { const e = new Error('EXDEV'); e.code = 'EXDEV'; throw e; };
      let mCopy = null; let eCopy = null;
      try { mCopy = fsMove.moveFileSync(sCopy, dCopy); } catch (e) { eCopy = e; }
      fs.renameSync = realRename;
      ok('F3 注入 EXDEV 时降级复制+删源，字节数正确', !eCopy && mCopy && mCopy.mode === 'copy' && mCopy.bytes === 9 && fs.readFileSync(dCopy, 'utf8') === 'COPY-BODY' && !fs.existsSync(sCopy), eCopy && eCopy.message);

      // F4 目标已存在 + 复制中途失败：必须保留旧目标内容（不是 unlink 掉）
      const sOld = path.join(box, 'old-src.txt'); const dOld = path.join(box, 'old-dst.txt');
      fs.writeFileSync(sOld, 'NEWDATA'); fs.writeFileSync(dOld, 'OLDDATA');
      let firstRename = true;
      fs.renameSync = (...args) => {
        if (firstRename) { firstRename = false; const e = new Error('EXDEV'); e.code = 'EXDEV'; throw e; }
        return realRename(...args);
      };
      fs.copyFileSync = (a, b) => {
        if (path.resolve(a) === path.resolve(sOld) && path.resolve(b) === path.resolve(dOld)) {
          fs.writeFileSync(b, 'HALF');
          const e = new Error('ENOSPC: no space left'); e.code = 'ENOSPC'; throw e;
        }
        return realCopy(a, b);
      };
      let eOld = null;
      try { fsMove.moveFileSync(sOld, dOld); } catch (e) { eOld = e; }
      fs.renameSync = realRename; fs.copyFileSync = realCopy;
      const bakLeft = fs.readdirSync(box).filter((n) => n.includes('.pj-bak-'));
      ok('F4 目标原本存在且跨卷覆盖失败：恢复旧内容 OLDDATA、源保留、无备份残留',
        eOld && eOld.code === 'ENOSPC' && fs.existsSync(dOld) && fs.readFileSync(dOld, 'utf8') === 'OLDDATA'
        && fs.existsSync(sOld) && fs.readFileSync(sOld, 'utf8') === 'NEWDATA' && bakLeft.length === 0,
        { code: eOld && eOld.code, content: fs.existsSync(dOld) ? fs.readFileSync(dOld, 'utf8') : null, bakLeft });

      // F5 目标已存在 + 成功：覆盖为新内容并清掉备份
      const sOv = path.join(box, 'ov-src.txt'); const dOv = path.join(box, 'ov-dst.txt');
      fs.writeFileSync(sOv, 'NEW-OVER'); fs.writeFileSync(dOv, 'OLD-OVER');
      fs.renameSync = () => { const e = new Error('EXDEV'); e.code = 'EXDEV'; throw e; };
      let mOv = null; let eOv = null;
      try { mOv = fsMove.moveFileSync(sOv, dOv); } catch (e) { eOv = e; }
      fs.renameSync = realRename;
      const bakLeft2 = fs.readdirSync(box).filter((n) => n.includes('.pj-bak-'));
      ok('F5 目标已存在且跨卷覆盖成功：目标为新内容、源删除、备份清理',
        !eOv && mOv && mOv.mode === 'copy' && fs.readFileSync(dOv, 'utf8') === 'NEW-OVER' && !fs.existsSync(sOv) && bakLeft2.length === 0,
        { err: eOv && eOv.message, bakLeft2 });

      // F6 目标原本不存在 + 复制失败：回滚半成品，源保留
      const sNo = path.join(box, 'no-src.txt'); const dNo = path.join(box, 'no-dst.txt');
      fs.writeFileSync(sNo, 'SRC-DATA');
      fs.renameSync = () => { const e = new Error('EXDEV'); e.code = 'EXDEV'; throw e; };
      fs.copyFileSync = (a, b) => {
        if (path.resolve(a) === path.resolve(sNo) && path.resolve(b) === path.resolve(dNo)) {
          fs.writeFileSync(b, 'HALF');
          const e = new Error('ENOSPC: no space left'); e.code = 'ENOSPC'; throw e;
        }
        return realCopy(a, b);
      };
      let eNo = null;
      try { fsMove.moveFileSync(sNo, dNo); } catch (e) { eNo = e; }
      fs.renameSync = realRename; fs.copyFileSync = realCopy;
      ok('F6 目标原本不存在且复制失败：不留半个目标文件，源保留',
        eNo && eNo.code === 'ENOSPC' && !fs.existsSync(dNo) && fs.existsSync(sNo), { code: eNo && eNo.code, dstExists: fs.existsSync(dNo) });
    } finally {
      fs.renameSync = realRename;
      fs.copyFileSync = realCopy;
      try { fs.rmSync(box, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
  }

  // ================= G. data-perms =================
  console.log('\nG. data-perms 参数/版本/marker 边界');
  {
    const tmpRoot = path.join(TMP, 'perms-root');
    fs.mkdirSync(tmpRoot, { recursive: true });
    ok('G1 normalizeDataPerms(null/"x"/[]) 返回 skipped bad-options 不抛',
      callOr(perms, 'normalizeDataPerms', null) && callOr(perms, 'normalizeDataPerms', null).skipped === true && callOr(perms, 'normalizeDataPerms', null).reason === 'bad-options'
      && callOr(perms, 'normalizeDataPerms', 'x').reason === 'bad-options'
      && callOr(perms, 'normalizeDataPerms', []).reason === 'bad-options',
      callOr(perms, 'normalizeDataPerms', null));
    ok('G2 normalizeDataPerms 非法 root 返回 no-root；markerPath 非法返回 bad-marker',
      callOr(perms, 'normalizeDataPerms', { root: '' }).reason === 'no-root'
      && callOr(perms, 'normalizeDataPerms', { root: 123 }).reason === 'no-root'
      && callOr(perms, 'normalizeDataPerms', { root: tmpRoot, markerPath: 123 }).reason === 'bad-marker'
      && callOr(perms, 'normalizeDataPerms', { root: tmpRoot, markerPath: '' }).reason === 'bad-marker',
      callOr(perms, 'normalizeDataPerms', { root: tmpRoot, markerPath: 123 }));
    ok('G3 _refusedRoot 拒绝文件系统根/空/对象/NUL，普通目录放行；根 "/" 在平台判断前即被拒',
      callOr(perms, '_refusedRoot', '/') === 'refuse-root'
      && callOr(perms, '_refusedRoot', '') === 'bad-root'
      && callOr(perms, '_refusedRoot', {}) === 'bad-root'
      && callOr(perms, '_refusedRoot', '/vol1/a\u0000b') === 'bad-root'
      && callOr(perms, '_refusedRoot', tmpRoot) === null
      && (process.platform === 'linux' || (callOr(perms, 'normalizeDataPerms', { root: '/' }).reason === 'refuse-root')),
      callOr(perms, 'normalizeDataPerms', { root: '/' }));

    const v1 = callOr(perms, '_normalizeVersion', '\u0000v1\u202e\n' + 'x'.repeat(100));
    ok('G4 _normalizeVersion 剔除控制/零宽/双向并截 64 码点，非标量/空值回 0',
      typeof v1 === 'string' && !BAD.test(v1) && v1.startsWith('v1') && Array.from(v1).length <= 64
      && callOr(perms, '_normalizeVersion', {}) === '0'
      && callOr(perms, '_normalizeVersion', []) === '0'
      && callOr(perms, '_normalizeVersion', null) === '0'
      && callOr(perms, '_normalizeVersion', '') === '0'
      && callOr(perms, '_normalizeVersion', 12) === '12',
      v1);

    const normalFile = path.join(tmpRoot, 'normal.txt');
    fs.writeFileSync(normalFile, 'x');
    ok('G5 _markerIsSymlink 普通文件/不存在均 false，函数存在可调用',
      callOr(perms, '_markerIsSymlink', normalFile) === false
      && callOr(perms, '_markerIsSymlink', path.join(tmpRoot, 'nope')) === false);
    const linkPath = path.join(tmpRoot, 'link-marker');
    let linked = false;
    try { fs.symlinkSync(normalFile, linkPath, 'file'); linked = true; } catch (e) { linked = false; }
    if (linked) {
      ok('G6 _markerIsSymlink 识别符号链接', callOr(perms, '_markerIsSymlink', linkPath) === true, callOr(perms, '_markerIsSymlink', linkPath));
      try { fs.unlinkSync(linkPath); } catch (e) { /* ignore */ }
    }
    ok('G7 Windows/非 Linux 平台合法参数仍按原口径 skipped not-linux', process.platform === 'linux' || callOr(perms, 'normalizeDataPerms', { root: tmpRoot, version: '1.0' }).reason === 'not-linux', callOr(perms, 'normalizeDataPerms', { root: tmpRoot, version: '1.0' }));
  }

  // ================= H. write-queue =================
  console.log('\nH. write-queue serialize 入参校验与队列不坏');
  {
    let rejected = false;
    try { await wq.serialize(null); } catch (e) { rejected = e instanceof TypeError && /函数/.test(e.message); }
    ok('H1 serialize(null) 直接拒绝 TypeError（不再静默沿用上一任务结果）', rejected);
    let rejectedObj = false;
    try { await wq.serialize({}); } catch (e) { rejectedObj = e instanceof TypeError; }
    ok('H2 serialize({}) 直接拒绝 TypeError', rejectedObj);
    const v1 = await wq.serialize(async () => 42);
    ok('H3 正常任务返回值原样透传', v1 === 42, v1);
    let caught = null;
    try { await wq.serialize(() => { throw new Error('sync-boom'); }); } catch (e) { caught = e; }
    const after = await wq.serialize(() => 'still-alive');
    ok('H4 同步抛错任务只让自己的 Promise 拒绝，后续任务继续执行', caught && caught.message === 'sync-boom' && after === 'still-alive', after);
    const order = [];
    const p1 = wq.serialize(async () => { await new Promise((r) => setTimeout(r, 20)); order.push(1); return 1; });
    const p2 = wq.serialize(async () => { order.push(2); return 2; });
    const [q1, q2] = await Promise.all([p1, p2]);
    ok('H5 并发任务严格串行保序', q1 === 1 && q2 === 2 && order.join(',') === '1,2', order);
    const afterBad = await wq.serialize(() => 'after-invalid');
    ok('H6 非法入参拒绝不会污染后续队列', afterBad === 'after-invalid');
  }

  for (const t of createdTimers) { try { clearInterval(t); } catch (e) { /* ignore */ } }
  global.setInterval = realSetInterval;

  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})();