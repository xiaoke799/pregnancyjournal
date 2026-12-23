#!/usr/bin/env node
/**
 * P3-126 收尾三服务边界加固套件（设备通道 / 媒体回填 / OCR 引擎）
 *
 * 覆盖：
 *   D device-channel.js：来源判定严格 net.isIP（127.evil / 127.999 / fcnot-an-ip 不再放行）、
 *                        IPv4-mapped 前缀大小写不敏感、localhost 大小写、Ipv6 ULA/链路本地、
 *                        readSetting 严格布尔与脏 JSON 清洗、writeSetting 白名单清洗、
 *                        enable/disable/setAllowPublic 严格入参与空对象兜底、
 *                        端口非法（负数/越界/小数）回 no-port、status 文本清洗
 *   M media-backfill.js：启动延迟严格解析（abc/负数/1e3/Infinity/超大值）、临时目录只索引普通文件、
 *                        healPaths 脏行跳过 + 当前为目录时按真实文件自愈、
 *                        _collectHeicJobs 只收普通文件行、_convertOne 非对象结果/异常不崩、
 *                        _backfillThumbnails 脏行与生成异常不崩、healThumbPaths `..` 不越目录 +
 *                        目录不当缩略图 + 非字符串行跳过
 *   O ocr-engine.js：decodeImage 非字符串/不存在/目录/空文件统一中文口径、超长未知扩展不原样拼、
 *                    30MB 上限、PNG 正常解码；_readExifOrientation 大小端/坏段/XMP 在前；
 *                    _peekImageSize 扩展名大小写/坏头；_rotateRgba；_detectBoxes 非法入参 + 200 框上限；
 *                    _recTensor / _detTensor 非法入参；_ctcDecode 非法步长/NaN/单行长度上限；
 *                    recognize(null, null) 中文口径
 *
 * 支持 PJ_RH_DC / PJ_RH_MB / PJ_RH_OCR 指向改前副本做 Red Check（需放在 services 同目录，
 * 保证相对 require 可解析）。不写真实数据库；设备通道子进程用临时 STORAGE_DIR。
 */
'use strict';

process.env.TZ = 'Asia/Shanghai';
process.env.APP_MODE = process.env.APP_MODE || 'dev';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ENV = require('./_env');
const SERVER = ENV.SERVER_DIR;

function pick(envName, fileName) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(SERVER, 'services', fileName);
}

const DC_PATH = pick('PJ_RH_DC', 'device-channel.js');
const MB_PATH = pick('PJ_RH_MB', 'media-backfill.js');
const OCR_PATH = pick('PJ_RH_OCR', 'ocr-engine.js');

const dc = require(DC_PATH);
const config = require(path.join(SERVER, 'config'));
const mb = require(MB_PATH);
const mediaExec = require(path.join(SERVER, 'services', 'media-exec'));
const videoPoster = require(path.join(SERVER, 'services', 'video-poster'));
const logger = require(path.join(SERVER, 'logger'));
const ocr = require(OCR_PATH);

const T = path.join(os.tmpdir(), `pj-residual-hardening-${process.pid}`);
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    failures.push(name + (extra !== undefined ? ` ← ${extra}` : ''));
    console.log(`  ✗ ${name}${extra !== undefined ? ' ← ' + extra : ''}`);
  }
}
function safe(fn) {
  try { return { value: fn(), threw: false }; } catch (e) { return { threw: true, error: e }; }
}
async function safeAsync(fn) {
  try { return { value: await fn(), threw: false }; } catch (e) { return { threw: true, error: e }; }
}
const CTRL = /[\u0000-\u001f\u007f]/;
const DECODE_FAIL_MSG = '图片解码失败，请换一张图片或截图后重试';

(async () => {
  // =========================================================================
  // D. device-channel.js
  // =========================================================================
  console.log('\n[D] device-channel.js 来源判定 / 开关读写 / 入参边界');

  const srcCases = [
    ['127.0.0.1', true, 'loopback'],
    ['127.evil', false, 'public-v4'],
    ['127.999.999.999', false, 'public-v4'],
    ['::1', true, 'loopback'],
    ['LocalHost', true, 'loopback'],
    ['localhost', true, 'loopback'],
    ['10.0.0.5', true, 'private'],
    ['172.16.0.1', true, 'private'],
    ['172.32.0.1', false, 'public-v4'],
    ['100.64.1.1', true, 'private'],
    ['169.254.1.1', true, 'private'],
    ['8.8.8.8', false, 'public-v4'],
    ['::FFFF:10.0.0.1', true, 'private'],
    ['::ffff:192.168.1.5', true, 'private'],
    ['fcnot-an-ip', false, 'public-v4'],
    ['fc::zz', false, 'public-v6'],
    ['fe8x', false, 'public-v4'],
    ['fd7a:115c:a1e0::1', true, 'ula'],
    ['fe80::1%eth0', true, 'link-local'],
    ['2001:4860:4860::8888', false, 'public-v6'],
  ];
  const got = srcCases.map(([ip]) => {
    const r = safe(() => dc.checkSource(ip));
    return r.threw ? { threw: r.error.message } : r.value;
  });
  check('D1 来源判定矩阵 20 例全部符合（畸形 IPv4/IPv6 不再被当内网）',
    got.every((g, i) => g.allowed === srcCases[i][1] && g.reason === srcCases[i][2]),
    JSON.stringify(srcCases.map(([ip], i) => [ip, got[i]]).filter((x, i) => x[1].allowed !== srcCases[i][1] || x[1].reason !== srcCases[i][2])));
  const d2 = safe(() => [dc.checkSource(''), dc.checkSource(null), dc.checkSource(undefined), dc.checkSource(Symbol('x')), dc.checkSource('x'.repeat(500))]);
  check('D2 空值 / Symbol / 超长输入不抛错且均拒绝',
    !d2.threw && d2.value.every((r) => r.allowed === false),
    d2.error ? d2.error.message : JSON.stringify(d2.value));
  const d3 = safe(() => dc._normIp('::FFFF:10.0.0.1'));
  check('D3 _normIp 对 ::FFFF: 前缀大小写不敏感并归并为 IPv4',
    !d3.threw && d3.value === '10.0.0.1', d3.error ? d3.error.message : d3.value);
  const d4 = safe(() => dc._cleanText('a\nb\u0000c' + 'x'.repeat(300), 80));
  check('D4 _cleanText 去控制字符并截断（导出可测）',
    !d4.threw && !CTRL.test(d4.value) && d4.value.length <= 80 && d4.value === 'a b c' + 'x'.repeat(75),
    d4.error ? d4.error.message : JSON.stringify(d4.value && d4.value.slice(0, 30)));

  // ---- 子进程：临时 STORAGE_DIR，走真实 db.initDb + app_config ----
  const dataDir = path.join(T, 'dc-data');
  fs.mkdirSync(dataDir, { recursive: true });
  const dbPath = path.join(SERVER, 'db.js');
  const stub = [
    `const db = require(${JSON.stringify(dbPath)});`,
    `const dc = require(${JSON.stringify(DC_PATH)});`,
    `const config = require(${JSON.stringify(path.join(SERVER, 'config.js'))});`,
    "(async () => {",
    "  await db.initDb();",
    "  const out = {};",
    "  const readRow = () => { const r = db.queryOne('SELECT value FROM app_config WHERE key = ?', ['device_channel']); return r && r.value ? r.value : null; };",
    "  const writeDirty = (val) => { const r = db.queryOne('SELECT id FROM app_config WHERE key = ?', ['device_channel']); if (r) db.run('UPDATE app_config SET value = ? WHERE id = ?', [val, r.id]); else db.run(\"INSERT INTO app_config (id, key, value, description, created_at, updated_at) VALUES (?, 'device_channel', ?, 'x', datetime('now'), datetime('now'))\", [db.generateId(), val]); };",
    "  out.consentString = await dc.enable({ by: 'probe', consent: 'true' });",
    "  out.consentStringRow = readRow();",
    "  writeDirty(JSON.stringify({ enabled: true, consent_version: dc.CONSENT_VERSION, allow_public: 'false', consent_at: '2026-01-01T00:00:00Z\\n', enabled_at: 123, by: { x: 1 } }));",
    "  out.dirtyStatus = dc.status();",
    "  writeDirty(JSON.stringify({ enabled: 'true', allow_public: 'true', consent_version: dc.CONSENT_VERSION, enabled_at: '2026-01-01T00:00:00Z' }));",
    "  out.stringBoolStatus = dc.status();",
    "  out.weirdEnable = await dc.enable({ by: ' a\\nb\\u0000c ' + 'x'.repeat(200), consent: true, allowPublic: 'false' });",
    "  out.weirdRow = JSON.parse(readRow());",
    "  try { dc._writeSetting({ enabled: true, allow_public: 'true', by: 'z\\n\\u0000' + 'q'.repeat(200), consent_at: 123, enabled_at: 456 }); out.writeRow = JSON.parse(readRow()); } catch (e) { out.writeErr = e.message; }",
    "  out.allowFalseStr = dc.setAllowPublic('false', { by: 'y\\n' });",
    "  out.allowRow = JSON.parse(readRow());",
    "  try { out.disableNull = dc.disable(null); } catch (e) { out.disableNullErr = e.message; }",
    "  try { out.setNull = dc.setAllowPublic(false, null); } catch (e) { out.setNullErr = e.message; }",
    "  try { out.enableNull = await dc.enable(null); } catch (e) { out.enableNullErr = e.message; }",
    "  const savedPort = config.DEVICE_PORT;",
    "  out.portReasons = {};",
    "  for (const val of [-1, 70000, 1.5]) {",
    "    config.DEVICE_PORT = val;",
    "    try { const r = await dc.enable({ by: 'p', consent: true }); out.portReasons[String(val)] = r && r.reason; }",
    "    catch (e) { out.portReasons[String(val)] = 'throw:' + e.message; }",
    "    try { dc.disable({ by: 'p' }); } catch (e) { /* ignore */ }",
    "  }",
    "  out.lastError = dc.status().last_error;",
    "  config.DEVICE_PORT = savedPort;",
    "  try { dc.disable({ by: 'p' }); } catch (e) { /* ignore */ }",
    "  console.log(JSON.stringify(out));",
    "  process.exit(0);",
    "})().catch((e) => { console.error(e && e.stack || e); process.exit(2); });",
  ].join('\n');
  const rr = spawnSync(process.execPath, ['-e', stub], {
    env: Object.assign({}, process.env, {
      STORAGE_DIR: dataDir, PJ_DEVICE_PORT: '0', PJ_DISCOVER_PORT: '0',
    }),
    encoding: 'utf8', timeout: 25000,
  });
  let dcr = null;
  try { dcr = JSON.parse(String(rr.stdout || '').trim().split('\n').filter((l) => l.startsWith('{')).pop()); } catch (e) { /* 断言里报 */ }
  check('D5 设备通道子进程跑通（临时 STORAGE_DIR）', rr.status === 0 && !!dcr,
    { status: rr.status, err: String(rr.stderr || '').slice(-300), out: String(rr.stdout || '').slice(-200) });
  const D = dcr || {};
  check('D6 consent 传字符串 "true" 被拒为 no-consent 且不落 enabled',
    D.consentString && D.consentString.ok === false && D.consentString.reason === 'no-consent'
      && !(D.consentStringRow && JSON.parse(D.consentStringRow).enabled === true),
    { consentString: D.consentString, row: D.consentStringRow });
  const ds = D.dirtyStatus || {};
  check('D7 脏设置 allow_public:"false" 按 false（不再 !! 成 true 放开公网）',
    ds.enabled === true && ds.allow_public === false, { enabled: ds.enabled, allow_public: ds.allow_public });
  check('D8 脏设置 consent_at 换行被清洗、enabled_at 非字符串归 null',
    ds.consent_at === '2026-01-01T00:00:00Z' && ds.enabled_at === null,
    JSON.stringify({ consent_at: ds.consent_at, enabled_at: ds.enabled_at }));
  check('D8b 字符串布尔 "true" 在 enabled / allow_public 上均按 false（严格布尔）',
    D.stringBoolStatus && D.stringBoolStatus.enabled === false && D.stringBoolStatus.allow_public === false,
    JSON.stringify(D.stringBoolStatus && { enabled: D.stringBoolStatus.enabled, allow_public: D.stringBoolStatus.allow_public }));
  const we = D.weirdRow || {};
  check('D9 enable 的 by 清洗控制字符并截断 ≤80；字符串 allowPublic 不放开公网',
    typeof we.by === 'string' && we.by.length <= 80 && !CTRL.test(we.by) && we.allow_public === false,
    JSON.stringify({ byLen: we.by && we.by.length, allow_public: we.allow_public }));
  const wr = D.writeRow || {};
  check('D9b writeSetting 直接写脏对象：字段白名单 / 严格布尔 / by 清洗截断 / 非字符串时间归 null',
    !D.writeErr && wr.enabled === true && wr.allow_public === false
      && typeof wr.by === 'string' && wr.by.length <= 80 && !CTRL.test(wr.by)
      && wr.consent_at === null && wr.enabled_at === null,
    D.writeErr || JSON.stringify(wr && { allow_public: wr.allow_public, byLen: wr.by && wr.by.length, consent_at: wr.consent_at, enabled_at: wr.enabled_at }));
  check('D10 setAllowPublic("false") 保持 false，且 by 换行被清洗',
    D.allowRow && D.allowRow.allow_public === false && typeof D.allowRow.by === 'string' && !CTRL.test(D.allowRow.by),
    { allowRow: D.allowRow });
  check('D11 disable(null) 不抛错并返回 ok:true',
    !D.disableNullErr && D.disableNull && D.disableNull.ok === true, D.disableNullErr || D.disableNull);
  check('D12 setAllowPublic(false, null) 不抛错',
    !D.setNullErr && D.setNull && D.setNull.ok === true, D.setNullErr || D.setNull);
  check('D13 enable(null) 不抛错，按 no-consent 拒绝',
    !D.enableNullErr && D.enableNull && D.enableNull.ok === false && D.enableNull.reason === 'no-consent',
    D.enableNullErr || D.enableNull);
  check('D14 端口 -1 / 70000 / 1.5 一律回 no-port（不再抛异常或把脏端口交给 listen）',
    [-1, 70000, 1.5].every((v) => D.portReasons && D.portReasons[String(v)] === 'no-port'),
    D.portReasons);
  check('D15 端口非法时 last_error 为清洗后的中文提示（无原始 options.port / 控制字符）',
    typeof D.lastError === 'string' && D.lastError.includes('端口配置无效') && !CTRL.test(D.lastError),
    D.lastError);

  // =========================================================================
  // M. media-backfill.js
  // =========================================================================
  console.log('\n[M] media-backfill.js 延迟解析 / 目录索引 / 缩略图与路径自愈边界');

  const origPhotos = config.PHOTOS_DIR;
  const origMedia = config.MEDIA_DIR;
  const MT = path.join(T, 'media');
  const photosDir = path.join(MT, 'photos');
  const mediaDir = path.join(MT, 'media');
  const oldDir = path.join(MT, 'old');
  fs.mkdirSync(photosDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  fs.mkdirSync(oldDir, { recursive: true });
  config.PHOTOS_DIR = photosDir;
  config.MEDIA_DIR = mediaDir;

  // 延迟解析：直接测导出 helper（旧文件没有该导出）
  const dly = (v) => { const r = safe(() => mb._parseDelayMs(v)); return r.threw ? '__throw__' : r.value; };
  check('M1 _parseDelayMs 非法 / 负数 / 科学计数 / Infinity 回落 3000，合法值与上限正确',
    dly('abc') === 3000 && dly('-5') === 3000 && dly('1e3') === 3000 && dly(Infinity) === 3000
      && dly('') === 3000 && dly('0') === 0 && dly('500') === 500 && dly(1200) === 1200
      && dly('999999999') === 3600000,
    JSON.stringify([dly('abc'), dly('-5'), dly('1e3'), dly(Infinity), dly('0'), dly('500'), dly('999999999')]));

  // 行为层：截获 startMediaBackfill 传给 setTimeout 的延迟（不真正执行回调）
  function captureDelay(envVal) {
    const orig = global.setTimeout;
    let observed = '__none__';
    global.setTimeout = (fn, ms) => { observed = ms; return { unref() { /* fake */ } }; };
    try {
      process.env.PJ_BACKFILL_DELAY_MS = envVal;
      mb.startMediaBackfill({});
    } finally {
      global.setTimeout = orig;
      if (envVal === undefined) delete process.env.PJ_BACKFILL_DELAY_MS;
    }
    return observed;
  }
  const delays = [captureDelay('abc'), captureDelay('-3'), captureDelay('1e3'), captureDelay('Infinity'), captureDelay('0'), captureDelay('400')];
  check('M2 startMediaBackfill 对 abc/-3/1e3/Infinity 延迟回落 3000；0/400 保留',
    delays[0] === 3000 && delays[1] === 3000 && delays[2] === 3000 && delays[3] === 3000
      && delays[4] === 0 && delays[5] === 400,
    JSON.stringify(delays));

  const badBase = ['..', '.', '', 'a/b', 'a\\b', 'x\u0000y', 'x'.repeat(256)];
  const bb = safe(() => badBase.map((b) => mb._isSafeBasename(b)));
  check('M3 _isSafeBasename 拒绝 .. / . / 分隔符 / 控制字符 / 超长 basename',
    !bb.threw && bb.value.every((v) => v === false) && mb._isSafeBasename('poster_a.jpg') === true,
    bb.error ? bb.error.message : JSON.stringify(bb.value));

  // healPaths：当前指向目录但真实文件在 mediaDir；脏行（null / 数字 file_path）不能拖垮整轮
  fs.mkdirSync(path.join(photosDir, 'same.jpg'), { recursive: true });
  fs.writeFileSync(path.join(mediaDir, 'same.jpg'), Buffer.from('real-jpg'));
  fs.writeFileSync(path.join(mediaDir, 'found.jpg'), Buffer.from('found-jpg'));
  const hpUpdates = [];
  const fakeDbHeal = {
    queryAll(sql) {
      if (sql.includes('FROM pregnancy_photo')) {
        return [
          null,
          { id: 1, file_path: 123 },
          { id: 'dir', file_path: path.join(photosDir, 'same.jpg'), thumbnail_path: '' },
          { id: 'miss', file_path: path.join(oldDir, 'found.jpg'), thumbnail_path: '' },
        ];
      }
      return [];
    },
    run(sql, params) { hpUpdates.push({ sql, params }); },
  };
  const hp = await safeAsync(() => mb.healPaths(fakeDbHeal));
  check('M4 healPaths 跳过脏行不抛错；目录不算有效文件、按真实普通文件自愈 2 条',
    !hp.threw && hp.value && hp.value.fixed === 2 && hp.value.scanned >= 2,
    hp.threw ? hp.error.message : JSON.stringify(hp.value));
  check('M5 healPaths 自愈写库指向 mediaDir 下真实文件（含缩略图路径两列）',
    hpUpdates.some((u) => u.sql.includes('UPDATE pregnancy_photo SET file_path') && u.params[0] === path.join(mediaDir, 'same.jpg'))
      && hpUpdates.some((u) => u.sql.includes('UPDATE pregnancy_photo SET file_path') && u.params[0] === path.join(mediaDir, 'found.jpg'))
      && hpUpdates.filter((u) => u.sql.includes('thumbnail_path')).every((u) => u.sql.includes('thumbnail_path') && typeof u.params[0] === 'string'),
    JSON.stringify(hpUpdates.slice(0, 3)));

  // _collectHeicJobs：null 行 / 非字符串行 / 同名目录（.heic）都不能进任务
  const heicDir = path.join(photosDir, 'dir.heic');
  fs.mkdirSync(heicDir, { recursive: true });
  const goodHeic = path.join(photosDir, 'ok.heic');
  fs.writeFileSync(goodHeic, Buffer.from('fake-heic'));
  const fakeDbHeic = {
    queryAll(sql) {
      if (sql.includes('FROM pregnancy_photo')) {
        return [null, { id: 1, file_path: 123 }, { id: 2, file_path: heicDir }, { id: 3, file_path: goodHeic, thumbnail_path: '' }];
      }
      return [];
    },
  };
  const hc = await safeAsync(() => mb._collectHeicJobs(fakeDbHeic));
  check('M6 _collectHeicJobs 跳过 null/数字行，只收普通文件（.heic 目录不算）',
    !hc.threw && Array.isArray(hc.value) && hc.value.length === 1 && hc.value[0].row.id === 3,
    hc.threw ? hc.error.message : JSON.stringify(hc.value && hc.value.map((j) => j.row.id)));

  // _convertOne：转码返回 null / 缺 jpegPath / 非法 job 时不抛错
  const job = { target: { table: 'pregnancy_photo', pathCols: ['file_path', 'thumbnail_path'] }, row: { id: 'r1', file_path: goodHeic, thumbnail_path: null } };
  const origConvert = mediaExec.convertHeic;
  let conv;
  try {
    mediaExec.convertHeic = async () => null;
    const c1 = await safeAsync(() => mb._convertOne({ run() {} }, job));
    mediaExec.convertHeic = async () => ({ ok: true });
    let wrote = 0;
    const c2 = await safeAsync(() => mb._convertOne({ run() { wrote++; } }, job));
    conv = { c1, c2, wrote };
  } finally {
    mediaExec.convertHeic = origConvert;
  }
  check('M7 _convertOne 对 null 结果 / 缺 jpegPath 返回 false 且不写库、不抛错',
    !conv.c1.threw && conv.c1.value === false && !conv.c2.threw && conv.c2.value === false && conv.wrote === 0,
    JSON.stringify(conv.c1.threw ? conv.c1.error.message : conv.c1.value));
  const c3 = await safeAsync(() => mb._convertOne({ run() {} }, null));
  check('M8 _convertOne 非法 job 直接 false 不抛错', !c3.threw && c3.value === false,
    c3.threw ? c3.error.message : c3.value);

  // _backfillThumbnails：脏行不崩、生成器抛错不崩、视频 makePoster 返回 null 不崩
  const fb1 = await safeAsync(() => mb._backfillThumbnails({ queryAll: () => [null, { id: 1, file_path: 123 }] }, { delayMs: 0 }));
  check('M9 _backfillThumbnails 对 null / 数字 file_path 行跳过并正常返回零值',
    !fb1.threw && fb1.value && fb1.value.done === 0 && fb1.value.failed === 0,
    fb1.threw ? fb1.error.message : JSON.stringify(fb1.value));

  const goodJpg = path.join(photosDir, 'photo.jpg');
  fs.writeFileSync(goodJpg, Buffer.from('fake-jpg'));
  const thumbOut = path.join(photosDir, 'photo_thumb.jpg');
  const origMakeThumb = mediaExec.makeThumbnail;
  const origResolveFfmpeg = videoPoster.resolveFfmpeg;
  const origMakePoster = videoPoster.makePoster;
  const thumbRows = [{ id: 'p1', file_path: goodJpg, thumbnail_path: null, media_type: 'image' }];
  let fbThrow;
  try {
    mediaExec.makeThumbnail = async () => { throw new Error('boom\nthumb'); };
    fbThrow = await safeAsync(() => mb._backfillThumbnails({ queryAll: () => thumbRows, run() {} }, { delayMs: 0 }));
    let wrote = [];
    mediaExec.makeThumbnail = async () => thumbOut;
    const fbOk = await safeAsync(() => mb._backfillThumbnails({ queryAll: () => thumbRows, run(sql, p) { wrote.push(p); } }, { delayMs: 0 }));
    fbThrow.fbOk = fbOk;
    fbThrow.wrote = wrote;
  } finally {
    mediaExec.makeThumbnail = origMakeThumb;
  }
  check('M10 _backfillThumbnails 单张生成抛错记 failed 不拖垮整轮',
    !fbThrow.threw && fbThrow.value && fbThrow.value.failed === 1 && fbThrow.value.done === 0,
    fbThrow.threw ? fbThrow.error.message : JSON.stringify(fbThrow.value));
  check('M11 _backfillThumbnails 正常生成缩略图写库 done=1',
    !fbThrow.fbOk.threw && fbThrow.fbOk.value && fbThrow.fbOk.value.done === 1 && fbThrow.wrote.length === 1,
    fbThrow.fbOk.threw ? fbThrow.fbOk.error.message : JSON.stringify(fbThrow.fbOk.value));

  const mp4 = path.join(photosDir, 'clip.mp4');
  fs.writeFileSync(mp4, Buffer.from('fake-mp4'));
  const videoRows = [{ id: 'v1', file_path: mp4, thumbnail_path: null, media_type: 'video' }];
  let fbVideo;
  const vWarns = [];
  const origWarn = logger.warn;
  try {
    videoPoster.resolveFfmpeg = () => '/bin/ffmpeg';
    videoPoster.makePoster = () => null;
    logger.warn = (...a) => { vWarns.push(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
    fbVideo = await safeAsync(() => mb._backfillThumbnails({ queryAll: () => videoRows, run() {} }, { delayMs: 0 }));
  } finally {
    logger.warn = origWarn;
    videoPoster.resolveFfmpeg = origResolveFfmpeg;
    videoPoster.makePoster = origMakePoster;
  }
  check('M12 _backfillThumbnails 视频 makePoster 返回 null 走正常失败计数（不抛错、不记生成异常日志）',
    !fbVideo.threw && fbVideo.value && fbVideo.value.failed === 1 && fbVideo.value.done === 0
      && vWarns.every((w) => !w.includes('缩略图生成异常')),
    fbVideo.threw ? fbVideo.error.message : JSON.stringify({ value: fbVideo.value, warns: vWarns }));

  // healThumbPaths：.. 不得越出源文件目录；目录不当缩略图；非字符串脏行跳过
  const tpUpdates = [];
  const fakeDbTp = {
    queryAll: () => [
      null,
      { id: 'dirty', file_path: goodJpg, thumbnail_path: { x: 1 } },
      { id: 'dotdot', file_path: goodJpg, thumbnail_path: photosDir + path.sep + '..' },
    ],
    run(sql, p) { tpUpdates.push(p); },
  };
  const ht1 = await safeAsync(() => mb.healThumbPaths(fakeDbTp));
  check('M13 healThumbPaths 脏行不抛错；thumbnail_path 末尾 .. 不得把缩略图指到源目录外',
    !ht1.threw && ht1.value && ht1.value.fixed === 1 && tpUpdates.length === 1
      && tpUpdates[0][0] === goodJpg && tpUpdates[0][1] === 'dotdot',
    ht1.threw ? ht1.error.message : JSON.stringify({ value: ht1.value, updates: tpUpdates }));

  fs.mkdirSync(path.join(photosDir, 'asdir_thumb.jpg'), { recursive: true });
  const fakeDbTp2 = {
    queryAll: () => [{ id: 'dirthumb', file_path: goodJpg, thumbnail_path: path.join(photosDir, 'asdir_thumb.jpg') }],
    run(sql, p) { tpUpdates.push(p); },
  };
  const ht2 = await safeAsync(() => mb.healThumbPaths(fakeDbTp2));
  check('M14 healThumbPaths 缩略图路径是目录时不算有效缩略图，指回源文件等待重生成',
    !ht2.threw && ht2.value && ht2.value.fixed === 1 && tpUpdates.length === 2 && tpUpdates[1][0] === goodJpg,
    ht2.threw ? ht2.error.message : JSON.stringify({ value: ht2.value, last: tpUpdates[tpUpdates.length - 1] }));

  // _indexDir：超深目录不再递归（MAX_DIR_DEPTH=32），顶层文件正常入索引
  const deepRoot = path.join(MT, 'deep-root');
  fs.mkdirSync(deepRoot, { recursive: true });
  fs.writeFileSync(path.join(deepRoot, 'top.jpg'), Buffer.from('top'));
  let deepCur = deepRoot;
  for (let i = 0; i < 40; i++) {
    deepCur = path.join(deepCur, 'd' + i);
    fs.mkdirSync(deepCur);
  }
  fs.writeFileSync(path.join(deepCur, 'deep.jpg'), Buffer.from('deep'));
  const idx = new Map();
  const dirRes = await safeAsync(() => mb._indexDir(deepRoot, idx, { left: 100, nodes: 0 }));
  check('M15 _indexDir 正常索引顶层文件，超过 MAX_DIR_DEPTH 的深层目录不再下探',
    !dirRes.threw && idx.has('top.jpg') && !idx.has('deep.jpg'),
    dirRes.threw ? dirRes.error.message : JSON.stringify([...idx.keys()]));

  // =========================================================================
  // O. ocr-engine.js
  // =========================================================================
  console.log('\n[O] ocr-engine.js 解码守卫 / 前后处理边界');

  const pngjs = require(path.join(SERVER, 'node_modules', 'pngjs'));
  function makePng(w, h) {
    const png = new pngjs.PNG({ width: w, height: h });
    for (let i = 0; i < png.data.length; i += 4) { png.data[i] = 255; png.data[i + 1] = 0; png.data[i + 2] = 0; png.data[i + 3] = 255; }
    return pngjs.PNG.sync.write(png);
  }
  function exifSeg(orientation, endian = 'II') {
    const tiff = Buffer.alloc(26);
    const le = endian === 'II';
    if (le) { tiff.write('II', 0, 'ascii'); tiff.writeUInt16LE(42, 2); tiff.writeUInt32LE(8, 4); }
    else { tiff.write('MM', 0, 'ascii'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4); }
    const w16 = (o, v) => (le ? tiff.writeUInt16LE(v, o) : tiff.writeUInt16BE(v, o));
    w16(8, 1);              // 1 entry
    w16(10, 0x0112);        // Orientation
    w16(12, 3);             // SHORT
    if (le) tiff.writeUInt32LE(1, 14); else tiff.writeUInt32BE(1, 14);
    w16(18, orientation);
    const exif = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
    const seg = Buffer.alloc(4 + exif.length);
    seg[0] = 0xff; seg[1] = 0xe1; seg.writeUInt16BE(exif.length + 2, 2); exif.copy(seg, 4);
    return seg;
  }
  function exifJpeg(orientation, endian = 'II', withXmpFirst = false) {
    const parts = [Buffer.from([0xff, 0xd8])];
    if (withXmpFirst) {
      const payload = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>', 'binary');
      const xmp = Buffer.alloc(4 + payload.length);
      xmp[0] = 0xff; xmp[1] = 0xe1; xmp.writeUInt16BE(payload.length + 2, 2); payload.copy(xmp, 4);
      parts.push(xmp);
    }
    parts.push(exifSeg(orientation, endian), Buffer.from([0xff, 0xd9]));
    return Buffer.concat(parts);
  }

  const validPng = path.join(T, 'tiny.png');
  fs.writeFileSync(validPng, makePng(4, 4));
  const decOk = safe(() => ocr.decodeImage(validPng));
  check('O1 正常 4×4 PNG 解码仍返回 width/height/rgb',
    !decOk.threw && decOk.value.width === 4 && decOk.value.height === 4 && decOk.value.rgb.length === 4 * 4 * 3,
    decOk.threw ? decOk.error.message : JSON.stringify(decOk.value && { w: decOk.value.width, h: decOk.value.height }));

  const emptyFile = path.join(T, 'empty.png');
  fs.writeFileSync(emptyFile, Buffer.alloc(0));
  const dirPath = path.join(T, 'adir');
  fs.mkdirSync(dirPath, { recursive: true });
  const badInputs = [null, 123, '', 'a\0b.png', path.join(T, 'missing.png'), dirPath, emptyFile];
  const badMsgs = badInputs.map((p) => { const r = safe(() => ocr.decodeImage(p)); return r.threw ? r.error.message : '__no_throw__'; });
  check('O2 非字符串 / 空路径 / NUL / 不存在 / 目录 / 空文件统一中文解码失败口径',
    badMsgs.every((m) => m === DECODE_FAIL_MSG), JSON.stringify(badMsgs));

  // 读取阶段发生 I/O 错误（权限/坏盘）也统一成中文解码失败口径，不透出底层英文
  const origReadFileSync = fs.readFileSync;
  let readErrMsg = '';
  try {
    fs.readFileSync = function (p, ...rest) {
      if (p === validPng) { const e = new Error('EIO: boom read'); e.code = 'EIO'; throw e; }
      return origReadFileSync.call(fs, p, ...rest);
    };
    const r = safe(() => ocr.decodeImage(validPng));
    readErrMsg = r.threw ? r.error.message : '__no_throw__';
  } finally {
    fs.readFileSync = origReadFileSync;
  }
  check('O2b 读取文件阶段抛 I/O 错误也统一成中文解码失败口径',
    readErrMsg === DECODE_FAIL_MSG, readErrMsg);

  const bigFile = path.join(T, 'too-big.png');
  const fd = fs.openSync(bigFile, 'w');
  try { fs.ftruncateSync(fd, 30 * 1024 * 1024 + 8); } finally { fs.closeSync(fd); }
  const bigR = safe(() => ocr.decodeImage(bigFile));
  fs.rmSync(bigFile, { force: true });
  check('O3 超过 30MB 仍在解码前拒绝「图片超过 30MB，无法识别」',
    bigR.threw && /^图片超过 30MB/.test(bigR.error.message), bigR.error ? bigR.error.message : 'no throw');

  const longExt = path.join(T, 'pic.verylongext');
  fs.writeFileSync(longExt, Buffer.from('not-an-image'));
  const extR = safe(() => ocr.decodeImage(longExt));
  check('O4 超长未知扩展名不原样拼进提示（统一显示「未知」）',
    extR.threw && extR.error.message === '暂不支持该图片格式识别（未知），请上传 JPG / PNG 图片',
    extR.error ? extR.error.message : 'no throw');

  const webpFile = path.join(T, 'pic.webp');
  fs.writeFileSync(webpFile, Buffer.from('webp'));
  const webpR = safe(() => ocr.decodeImage(webpFile));
  check('O5 常见未知格式 webp 仍给出明确提示并保留扩展名',
    webpR.threw && webpR.error.message.includes('暂不支持该图片格式识别（.webp）'), webpR.error ? webpR.error.message : 'no throw');

  const recNull = await safeAsync(() => ocr.recognize(null, null));
  check('O6 recognize(非法路径, null) 不因 opts 解构抛 TypeError，按解码失败中文口径拒绝',
    recNull.threw && recNull.error.message === DECODE_FAIL_MSG,
    recNull.error ? recNull.error.message : 'no throw');

  const ex = safe(() => [
    ocr._readExifOrientation(exifJpeg(6, 'II')),
    ocr._readExifOrientation(exifJpeg(8, 'MM')),
    ocr._readExifOrientation(exifJpeg(3, 'II', true)),
    ocr._readExifOrientation(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x40, 1, 2])),
    ocr._readExifOrientation(null),
  ]);
  check('O7 _readExifOrientation 大小端 6/8、XMP 段在前仍找到 3、截断/空输入回落 1',
    !ex.threw && JSON.stringify(ex.value) === JSON.stringify([6, 8, 3, 1, 1]),
    ex.threw ? ex.error.message : JSON.stringify(ex.value));

  const pe = safe(() => [
    ocr._peekImageSize(fs.readFileSync(validPng), '.PNG'),
    ocr._peekImageSize(Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x20, 0x01, 0x01, 0x11, 0x00]), '.jpg'),
    ocr._peekImageSize(null, '.png'),
    ocr._peekImageSize(Buffer.from('xx'), '.png'),
  ]);
  check('O8 _peekImageSize 扩展名大小写均可、JPEG SOF 宽高正确、非法入参返回 null 不抛',
    !pe.threw && pe.value[0] && pe.value[0].w === 4 && pe.value[0].h === 4
      && pe.value[1] && pe.value[1].w === 32 && pe.value[1].h === 16
      && pe.value[2] === null && pe.value[3] === null,
    pe.threw ? pe.error.message : JSON.stringify(pe.value));

  const rotData = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255]);
  const rot = safe(() => [ocr._rotateRgba(rotData, 2, 1, 6), ocr._rotateRgba(null, 2, 1, 6)]);
  check('O9 _rotateRgba 方向 6 旋转并交换宽高；坏 data 不抛错',
    !rot.threw && rot.value[0].w === 1 && rot.value[0].h === 2
      && rot.value[0].data[0] === 255 && rot.value[0].data[1] === 0
      && rot.value[0].data[4] === 0 && rot.value[0].data[5] === 255
      && rot.value[1].w === 2 && rot.value[1].h === 1,
    rot.threw ? rot.error.message : JSON.stringify({ a: rot.value[0], b: rot.value[1] }));

  const dtPlain = safe(() => ocr._detTensor(new Uint8Array(4 * 3 * 3), 4, 3, 2, 2));
  const dtBad = safe(() => [ocr._detTensor(null, 4, 3, 2, 2), ocr._detTensor(new Uint8Array(3), 4, 3, 2, 2)]);
  check('O10 _detTensor 正常入参输出有限 CHW 张量；非法入参返回空数组不抛',
    !dtPlain.threw && dtPlain.value.length === 12 && dtPlain.value.every(Number.isFinite)
      && !dtBad.threw && dtBad.value[0].length === 0 && dtBad.value[1].length === 0,
    dtPlain.threw ? dtPlain.error.message : JSON.stringify(dtPlain.value && dtPlain.value.length));

  const dbBad = safe(() => [
    ocr._detectBoxes(null, 3, 3, 0.3),
    ocr._detectBoxes(new Float32Array(9), 0, 3, 0.3),
    ocr._detectBoxes(new Float32Array(4), 3, 3, 0.3),
  ]);
  check('O11 _detectBoxes 空概率图 / 非法宽高 / 长度不足返回空数组不抛',
    !dbBad.threw && dbBad.value.every((a) => Array.isArray(a) && a.length === 0),
    dbBad.threw ? dbBad.error.message : JSON.stringify(dbBad.value));

  const gridW = 320, gridH = 160;
  const grid = new Float32Array(gridW * gridH);
  for (let y = 0; y + 3 <= gridH; y += 4) {
    for (let x = 0; x + 3 <= gridW; x += 4) {
      for (let dy = 0; dy < 3; dy++) for (let dx = 0; dx < 3; dx++) grid[(y + dy) * gridW + x + dx] = 0.9;
    }
  }
  const gridBoxes = safe(() => ocr._detectBoxes(grid, gridW, gridH, NaN));
  const tinyProb = new Float32Array(81);
  for (let y = 3; y < 6; y++) for (let x = 3; x < 6; x++) tinyProb[y * 9 + x] = 0.9;
  const tinyBoxes = safe(() => ocr._detectBoxes(tinyProb, 9, 9, 0.3));
  check('O12 _detectBoxes 噪声框被 MAX_BOXES=200 截断；非有限阈值回落默认；单框照常输出',
    !gridBoxes.threw && gridBoxes.value.length === 200
      && !tinyBoxes.threw && tinyBoxes.value.length === 1 && tinyBoxes.value[0].x0 < tinyBoxes.value[0].x1,
    gridBoxes.threw ? gridBoxes.error.message : JSON.stringify({ grid: gridBoxes.value.length, tiny: tinyBoxes.value.length }));

  const rtOk = safe(() => ocr._recTensor(new Uint8Array(4 * 4 * 3), 4, 4, { x0: 0, y0: 0, x1: 4, y1: 4 }));
  const rtBad = safe(() => [
    ocr._recTensor(null, 4, 4, { x0: 0, y0: 0, x1: 4, y1: 4 }),
    ocr._recTensor(new Uint8Array(4 * 4 * 3), 4, 4, { x0: NaN, y0: 0, x1: 4, y1: 4 }),
    ocr._recTensor(new Uint8Array(4 * 4 * 3), 4, 4, null),
  ]);
  check('O13 _recTensor 正常框输出 [3×48×tw]；坏 rgb / NaN 框 / 空框返回 null 不抛',
    !rtOk.threw && rtOk.value && rtOk.value.width === 48 && rtOk.value.data.length === 3 * 48 * 48
      && !rtBad.threw && rtBad.value.every((v) => v === null),
    rtOk.threw ? rtOk.error.message : JSON.stringify({ w: rtOk.value && rtOk.value.width, bad: rtBad.value && rtBad.value.map((x) => x === null) }));

  const dict = ['', 'A', 'B'];
  const probs = new Float32Array([
    0.1, 0.9, 0,   // A
    0.1, 0.1, 0.8, // B
    0.1, 0.1, 0.8, // B（重复，贪心解码应折叠）
  ]);
  const ctc = safe(() => [
    ocr._ctcDecode(probs, 3, 3, dict),
    ocr._ctcDecode(null, 3, 3, dict),
    ocr._ctcDecode(probs, 0, 3, dict),
    ocr._ctcDecode(probs, 99, 3, dict),
    ocr._ctcDecode(new Float32Array([NaN, 0.8, 0]), 1, 3, dict),
  ]);
  check('O14 _ctcDecode 正常折叠重复字符；非法步长/越界返回空；首列 NaN 不吞掉后续有效字符',
    !ctc.threw && ctc.value[0].text === 'AB' && Math.abs(ctc.value[0].score - 0.85) < 1e-6 && ctc.value[0].nChar === 2
      && ctc.value[1].text === '' && ctc.value[2].text === '' && ctc.value[3].text === ''
      && ctc.value[4].text === 'A' && Math.abs(ctc.value[4].score - 0.8) < 1e-6,
    ctc.threw ? ctc.error.message : JSON.stringify(ctc.value));

  const longSteps = 5000;
  const longProbs = new Float32Array(longSteps * 3);
  for (let t = 0; t < longSteps; t++) longProbs[t * 3 + 1 + (t % 2)] = 0.9;
  const ctcLong = safe(() => ocr._ctcDecode(longProbs, longSteps, 3, ['', 'X', 'Y']));
  check('O15 _ctcDecode 单行输出受 MAX_LINE_CHARS=4096 上限约束',
    !ctcLong.threw && ctcLong.value.text.length === 4096 && ctcLong.value.nChar === 4096,
    ctcLong.threw ? ctcLong.error.message : JSON.stringify({ len: ctcLong.value && ctcLong.value.text.length, n: ctcLong.value && ctcLong.value.nChar }));

  const ocrExports = ['decodeImage', '_readExifOrientation', '_peekImageSize', '_rotateRgba', '_detTensor', '_detectBoxes', '_recTensor', '_ctcDecode'];
  check('O16 OCR 边界函数已导出供回归测试（旧版仅 4 个导出）',
    ocrExports.every((k) => typeof ocr[k] === 'function'));
  const ocrSrcNow = fs.readFileSync(OCR_PATH, 'utf8');
  check('O17 源码：recognize 的 detLimit 被夹取到 [32, DET_MAX_SIDE]',
    ocrSrcNow.includes('Math.min(DET_MAX_SIDE, Math.floor(parsedLimit))'));

  config.PHOTOS_DIR = origPhotos;
  config.MEDIA_DIR = origMedia;

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  if (fail) { console.log('失败项：'); for (const f of failures) console.log('  - ' + f); }
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('FATAL', e && e.stack ? e.stack : e);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(1);
});