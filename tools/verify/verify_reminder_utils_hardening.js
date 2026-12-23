#!/usr/bin/env node
/**
 * 提醒接口 / 路径守卫 / 报告元数据 / 相册标签 / CSV / 静态压缩 边界加固套件（P3-121）
 *
 * 覆盖：
 *   A. services/reminder-rules.js 与 routes/reminder.js：
 *      标题/日期/时间/优先级/布尔/备注校验，真实接口落库与回读，days 严格解析，
 *      固定中文错误文案（不吐内部异常原文）；
 *   B. services/path-guard.js：NUL/控制字符拒绝、非数组 dirs fail-closed、
 *      不存在路径仅 ENOENT/ENOTDIR 放行、大小写折叠只在 Windows/macOS；
 *   C. services/report-meta.js：孤立代理项不炸响应头、文件名长度/不可见字符、
 *      reportFileSize 严格数值、decodeUploadFilename 不二次破坏正常中文、
 *      buildStoredName 按码点截断 emoji；
 *   D. services/photo-tags.js：对象/布尔数组项丢弃、数组元素内分隔符拆分、
 *      码点截断、零宽/双向/C1 剔除、原始长度与片段数封顶；
 *   E. services/csv.js：前导空白/BOM/零宽后的公式前缀、换行/制表前缀、
 *      数字负数例外不被误伤；
 *   F. services/http-compress.js：Accept-Encoding q=0 / x-gzip / * 解析、
 *      If-None-Match 列表与弱校验、304、缓存与 notWorth 上限。
 *
 * 环境变量可指向反例/突变副本做 Red / Break：
 *   PJ_RU_RULES / PJ_RU_ROUTE / PJ_RU_PATH / PJ_RU_META / PJ_RU_TAGS / PJ_RU_CSV / PJ_RU_GZIP
 *
 * 用法：node tools/verify/verify_reminder_utils_hardening.js
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(REPO, 'app/server/node');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-ru-'));
process.env.APP_MODE = 'dev';
process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.THUMBNAILS_DIR = path.join(TMP, 'thumbs');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.BACKUPS_DIR = path.join(TMP, 'backups');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');
fs.mkdirSync(process.env.PHOTOS_DIR, { recursive: true });

// db.initDb 会挂 30s 落盘 / 6h 自动备份两个 setInterval；套件用 exitCode 收尾，
// 不 unref 的话进程会一直挂着等定时器。这里统一收集并 unref，结束时 clear。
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
const RULES_PATH = pick('PJ_RU_RULES', 'app', 'server', 'node', 'services', 'reminder-rules.js');
const ROUTE_PATH = pick('PJ_RU_ROUTE', 'app', 'server', 'node', 'routes', 'reminder.js');
const PATH_GUARD_PATH = pick('PJ_RU_PATH', 'app', 'server', 'node', 'services', 'path-guard.js');
const REPORT_META_PATH = pick('PJ_RU_META', 'app', 'server', 'node', 'services', 'report-meta.js');
const PHOTO_TAGS_PATH = pick('PJ_RU_TAGS', 'app', 'server', 'node', 'services', 'photo-tags.js');
const CSV_PATH = pick('PJ_RU_CSV', 'app', 'server', 'node', 'services', 'csv.js');
const HTTP_COMPRESS_PATH = pick('PJ_RU_GZIP', 'app', 'server', 'node', 'services', 'http-compress.js');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  ✔ ' + name);
  } else {
    fail++;
    const line = name + (extra !== undefined ? ' ← ' + String(extra).slice(0, 240) : '');
    failures.push(line);
    console.log('  ✘ ' + line);
  }
}
function load(p, label) {
  try { return { mod: require(p), err: '' }; }
  catch (e) { return { mod: null, err: `${label} 加载失败: ${e.message}` }; }
}
function safe(fn) {
  try { return { val: fn() }; } catch (e) { return { err: e }; }
}
function hasLoneSurrogate(s) {
  return /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
}

(async () => {
  // =========================================================================
  console.log('\nA. 提醒规则与路由（reminder-rules.js / routes/reminder.js）');
  // =========================================================================
  const R = load(RULES_PATH, 'reminder-rules');
  check('A0 reminder-rules 可加载', !!R.mod, R.err);
  const rules = R.mod || {};

  if (R.mod) {
    const base = { pregnancy_id: 'p-1', title: '  产检提醒  ' };
    const c1 = rules.validateCreate(base);
    check('A1 正常创建：标题去首尾空白，默认 priority=medium / reminder_type=custom / is_enabled=1',
      c1.ok && c1.value.title === '产检提醒' && c1.value.priority === 'medium'
      && c1.value.reminder_type === 'custom' && c1.value.is_enabled === 1
      && c1.value.trigger_date === null && c1.value.trigger_time === null, JSON.stringify(c1));

    const whitespace = rules.validateCreate({ pregnancy_id: 'p-1', title: '   ' });
    check('A2 空白标题拒绝', whitespace.ok === false && /title/.test(whitespace.message), JSON.stringify(whitespace));

    const objTitle = rules.validateCreate({ pregnancy_id: 'p-1', title: { a: 1 } });
    check('A3 对象标题拒绝（不再变成 [object Object]）', objTitle.ok === false, JSON.stringify(objTitle));

    const longTitle = rules.validateCreate({ pregnancy_id: 'p-1', title: '孕'.repeat(201) });
    check('A4 标题超过 200 字拒绝', longTitle.ok === false, JSON.stringify(longTitle));

    const emojiTitle = rules.validateCreate({ pregnancy_id: 'p-1', title: '😀'.repeat(200) });
    check('A5 标题 200 个 emoji 按码点算合法（不按 UTF-16 误杀）', emojiTitle.ok === true, JSON.stringify(emojiTitle));

    const ctrlTitle = rules.validateCreate({ pregnancy_id: 'p-1', title: '产检\u0007提醒' });
    check('A6 标题含控制字符拒绝', ctrlTitle.ok === false, JSON.stringify(ctrlTitle));

    const bidiTitle = rules.validateCreate({ pregnancy_id: 'p-1', title: '产检\u202e提醒' });
    check('A7 标题含双向控制符拒绝', bidiTitle.ok === false, JSON.stringify(bidiTitle));

    const badDate = rules.validateCreate({ ...base, trigger_date: '2026-02-30' });
    check('A8 trigger_date=2026-02-30 拒绝（不滚到 3 月）', badDate.ok === false, JSON.stringify(badDate));

    const badLeap = rules.validateCreate({ ...base, trigger_date: '2025-02-29' });
    check('A9 非闰年 2 月 29 日拒绝', badLeap.ok === false, JSON.stringify(badLeap));

    const goodLeap = rules.validateCreate({ ...base, trigger_date: '2024-02-29' });
    check('A10 闰年 2 月 29 日接受', goodLeap.ok === true && goodLeap.value.trigger_date === '2024-02-29', JSON.stringify(goodLeap));

    const looseDate = rules.validateCreate({ ...base, trigger_date: '2026-2-3' });
    check('A11 非补零日期 2026-2-3 拒绝', looseDate.ok === false, JSON.stringify(looseDate));

    const dateObj = rules.validateCreate({ ...base, trigger_date: 20261223 });
    check('A12 数字日期拒绝', dateObj.ok === false, JSON.stringify(dateObj));

    const time24 = rules.validateCreate({ ...base, trigger_time: '24:00' });
    const timeMin = rules.validateCreate({ ...base, trigger_time: '9:00' });
    const timeGood = rules.validateCreate({ ...base, trigger_time: '23:59:59' });
    check('A13 时间 24:00 / 9:00 拒绝，23:59:59 接受',
      time24.ok === false && timeMin.ok === false && timeGood.ok === true, JSON.stringify([time24, timeMin, timeGood]));

    const prioBad = rules.validateCreate({ ...base, priority: 'urgent' });
    check('A14 priority=urgent 拒绝', prioBad.ok === false, JSON.stringify(prioBad));

    const boolBad = rules.validateCreate({ ...base, is_enabled: 'false' });
    const boolZero = rules.validateCreate({ ...base, is_enabled: '0' });
    check('A15 is_enabled="false" 拒绝，is_enabled="0" 归一为 0',
      boolBad.ok === false && boolZero.ok === true && boolZero.value.is_enabled === 0,
      JSON.stringify([boolBad, boolZero]));

    const notesObj = rules.validateCreate({ ...base, notes: { x: 1 } });
    const notesLong = rules.validateCreate({ ...base, notes: '字'.repeat(5001) });
    check('A16 notes 对象 / 超 5000 字拒绝', notesObj.ok === false && notesLong.ok === false, JSON.stringify([notesObj, notesLong]));

    const tokenBad = rules.validateCreate({ ...base, reminder_type: 'Plan; DROP' });
    check('A17 reminder_type 非法 token 拒绝', tokenBad.ok === false, JSON.stringify(tokenBad));

    const sidBad = rules.validateCreate({ ...base, source_id: { x: 1 } });
    check('A18 source_id 对象拒绝', sidBad.ok === false, JSON.stringify(sidBad));

    const arrBody = [];
    arrBody.pregnancy_id = 'p-1';
    arrBody.title = '伪数组';
    const arrRes = rules.validateCreate(arrBody);
    check('A19 带属性的数组请求体拒绝（只认普通对象）', arrRes.ok === false && /请求体格式无效/.test(arrRes.message), JSON.stringify(arrRes));

    check('A20 parseUpcomingDays：undefined/abc/1e2/数组 → 7，0 → 1，0003 → 3，366/超长 → 365',
      rules.parseUpcomingDays(undefined) === 7 && rules.parseUpcomingDays('abc') === 7
      && rules.parseUpcomingDays('1e2') === 7 && rules.parseUpcomingDays(['3']) === 7
      && rules.parseUpcomingDays('0') === 1 && rules.parseUpcomingDays('0003') === 3
      && rules.parseUpcomingDays('366') === 365 && rules.parseUpcomingDays('9'.repeat(400)) === 365,
      [rules.parseUpcomingDays(undefined), rules.parseUpcomingDays('0'), rules.parseUpcomingDays('366')].join(','));

    const u1 = rules.validateUpdate({ title: ' 改标题 ', priority: 'low', is_enabled: false, trigger_date: null });
    check('A21 更新：标题去空白、is_enabled=false→0、null 清空日期',
      u1.ok && u1.value.title === '改标题' && u1.value.priority === 'low'
      && u1.value.is_enabled === 0 && u1.value.trigger_date === null && !('trigger_time' in u1.value),
      JSON.stringify(u1));

    const u2 = rules.validateUpdate({ title: '' });
    const u3 = rules.validateUpdate({ priority: 'P0' });
    const u4 = rules.validateUpdate({ is_enabled: 'false' });
    const u5 = rules.validateUpdate({ trigger_time: '25:00' });
    check('A22 更新：空标题 / 非法优先级 / "false" / 25:00 均拒绝',
      !u2.ok && !u3.ok && !u4.ok && !u5.ok, JSON.stringify([u2, u3, u4, u5]));

    const u6 = rules.validateUpdate({ pregnancy_id: 'hack', unknown: 1 });
    check('A23 更新：非白名单字段不更新（无可更字段报错）', u6.ok === false, JSON.stringify(u6));
  }

  // ---- 真接口：临时 DB + express ----
  const db = require(path.join(SERVER_DIR, 'db.js'));
  await db.initDb();
  db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)',
    ['p-test', '2026-01-01', '2026-10-08']);
  const express = require(path.join(SERVER_DIR, 'node_modules/express'));
  const routeMod = load(ROUTE_PATH, 'routes/reminder');
  check('A24 routes/reminder 可加载', !!routeMod.mod, routeMod.err);
  let server = null;
  let baseUrl = '';
  if (routeMod.mod) {
    const app = express();
    app.use(express.json({ limit: '1mb' }));
    app.use('/api/v1', routeMod.mod);
    server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1`;
  }
  const call = (method, url, body) => new Promise((resolve, reject) => {
    const http = require('http');
    const data = body === undefined ? null : JSON.stringify(body);
    const req = http.request(baseUrl + url, {
      method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, (res) => {
      let b = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { b += c; });
      res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({ raw: b }); } });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });

  if (routeMod.mod) {
    const create = (extra) => call('POST', '/reminders', Object.assign({ pregnancy_id: 'p-test', title: '  基线提醒  ' }, extra));

    const cOk = await create({ trigger_date: '2026-12-25', trigger_time: '09:30', priority: 'high' });
    const rid = cOk && cOk.data && cOk.data.id;
    check('A25 POST 正常落库：标题去空白、priority=high、日期时间原样保存',
      cOk && cOk.code === 0 && cOk.data && cOk.data.title === '基线提醒'
      && cOk.data.priority === 'high' && cOk.data.trigger_date === '2026-12-25'
      && cOk.data.trigger_time === '09:30' && cOk.data.is_enabled === 1, JSON.stringify(cOk));

    const cBadDate = await create({ trigger_date: '2026-02-30' });
    const cBadPrio = await create({ priority: 'urgent' });
    const cBadTitle = await create({ title: { x: 1 } });
    const cBadBool = await create({ is_enabled: 'false' });
    check('A26 POST 非法日期/优先级/标题/布尔均 code 1001 且不落库',
      [cBadDate, cBadPrio, cBadTitle, cBadBool].every((r) => r && r.code === 1001),
      JSON.stringify([cBadDate.code, cBadPrio.code, cBadTitle.code, cBadBool.code]));

    const cNoPreg = await create({ pregnancy_id: 'p-not-exist' });
    check('A27 POST 不存在的孕期档案回「孕期档案不存在」', cNoPreg && cNoPreg.code === 1001
      && cNoPreg.message === '孕期档案不存在', JSON.stringify(cNoPreg));

    const cArr = await call('POST', '/reminders', []);
    check('A28 POST 数组请求体 code 1001（不是 500 / 内部报错）', cArr && cArr.code === 1001, JSON.stringify(cArr));

    const gMiss = await call('GET', '/reminders');
    const gArr = await call('GET', '/reminders?pregnancy_id=a&pregnancy_id=b');
    check('A29 GET 列表：缺 pregnancy_id / 数组参数均 code 1001 且给出明确中文',
      gMiss && gMiss.code === 1001 && gMiss.message === 'pregnancy_id 为必填项'
      && gArr && gArr.code === 1001 && gArr.message === 'pregnancy_id 必须是字符串',
      JSON.stringify([gMiss, gArr]));

    const gOne = await call('GET', '/reminders?pregnancy_id=p-test');
    check('A30 GET 列表能读回刚创建的提醒',
      gOne && gOne.code === 0 && Array.isArray(gOne.data) && gOne.data.some((r) => r.id === rid), JSON.stringify(gOne).slice(0, 200));

    // 三天后 / 五天后 / 三十天后（按本地日期，与 upcoming 的 localToday 同源）
    const fmtLocal = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const dayOffset = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return fmtLocal(d); };
    await create({ title: '三天后', trigger_date: dayOffset(3) });
    await create({ title: '五天后', trigger_date: dayOffset(5) });
    await create({ title: '三十天后', trigger_date: dayOffset(30) });

    const upDefault = await call('GET', '/reminders/upcoming?pregnancy_id=p-test');
    const titlesOf = (r) => (r && Array.isArray(r.data) ? r.data.map((x) => x.title) : []);
    check('A31 upcoming 默认 7 天：含三天后/五天后，不含三十天后',
      upDefault && upDefault.code === 0 && titlesOf(upDefault).includes('三天后')
      && titlesOf(upDefault).includes('五天后') && !titlesOf(upDefault).includes('三十天后'),
      JSON.stringify(titlesOf(upDefault)));

    const up3abc = await call('GET', '/reminders/upcoming?pregnancy_id=p-test&days=3abc');
    check('A32 days=3abc 退回默认 7 天（不会按 parseInt 截成 3 天漏掉五天后）',
      titlesOf(up3abc).includes('五天后') && !titlesOf(up3abc).includes('三十天后'), JSON.stringify(titlesOf(up3abc)));

    const upSci = await call('GET', '/reminders/upcoming?pregnancy_id=p-test&days=1e2');
    check('A33 days=1e2 退回默认 7 天（含五天后）', titlesOf(upSci).includes('五天后'), JSON.stringify(titlesOf(upSci)));

    const upZero = await call('GET', '/reminders/upcoming?pregnancy_id=p-test&days=0');
    check('A34 days=0 夹到 1 天（不含三天后；旧实现会回落 7 天把三天后带出来）',
      !titlesOf(upZero).includes('三天后'), JSON.stringify(titlesOf(upZero)));

    const up2 = await call('GET', '/reminders/upcoming?pregnancy_id=p-test&days=2');
    check('A35 days=2 不含三天后', !titlesOf(up2).includes('三天后'), JSON.stringify(titlesOf(up2)));

    const upHuge = await call('GET', '/reminders/upcoming?pregnancy_id=p-test&days=99999999');
    check('A36 days 超大夹到 365（三条未来提醒都在）',
      ['三天后', '五天后', '三十天后'].every((t) => titlesOf(upHuge).includes(t)), JSON.stringify(titlesOf(upHuge)));

    const pOk = await call('PUT', `/reminders/${rid}`, { title: '  改后的提醒 ', priority: 'low', is_enabled: false, trigger_date: null });
    check('A37 PUT 更新：标题去空白、priority=low、is_enabled=0、日期清空',
      pOk && pOk.code === 0 && pOk.data.title === '改后的提醒' && pOk.data.priority === 'low'
      && pOk.data.is_enabled === 0 && pOk.data.trigger_date === null, JSON.stringify(pOk));

    const pBad1 = await call('PUT', `/reminders/${rid}`, { priority: 'P0' });
    const pBad2 = await call('PUT', `/reminders/${rid}`, { title: '   ' });
    const pBad3 = await call('PUT', `/reminders/${rid}`, { is_enabled: 'false' });
    const pBad4 = await call('PUT', `/reminders/${rid}`, { trigger_date: '2026-02-30' });
    const pBad5 = await call('PUT', `/reminders/${rid}`, { unknown: 1 });
    check('A38 PUT 非法优先级/空标题/"false"/坏日期/无可更字段均 code 1001',
      [pBad1, pBad2, pBad3, pBad4, pBad5].every((r) => r && r.code === 1001),
      JSON.stringify([pBad1.code, pBad2.code, pBad3.code, pBad4.code, pBad5.code]));

    const pMissing = await call('PUT', '/reminders/no-such-id', { title: 'x' });
    check('A39 PUT 不存在 id 回「提醒不存在」', pMissing && pMissing.code === 1001 && pMissing.message === '提醒不存在', JSON.stringify(pMissing));

    const dOk = await call('DELETE', `/reminders/${rid}`);
    const dAgain = await call('DELETE', `/reminders/${rid}`);
    check('A40 DELETE 正常删除；重复删回「提醒不存在」',
      dOk && dOk.code === 0 && dAgain && dAgain.code === 1001 && dAgain.message === '提醒不存在', JSON.stringify([dOk, dAgain]));

    const routeSrc = fs.readFileSync(ROUTE_PATH, 'utf8');
    check('A41 路由固定中文失败出口：不读取 e.message / error.message 拼响应',
      !/\be(?:rror)?\.message\b/.test(routeSrc), '');
    check('A42 路由 6 个 catch 全部走 fail(res, 固定中文, e)，且含 6 类动作文案',
      (routeSrc.match(/fail\(res, '/g) || []).length >= 6
      && ['保存提醒', '获取提醒列表', '获取即将到来的提醒', '获取提醒', '更新提醒', '删除提醒']
        .every((a) => routeSrc.includes(`fail(res, '${a}'`)), '');
  }
  if (server) {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  for (const t of _intervals) { try { clearInterval(t); } catch (e) { /* ignore */ } }

  // =========================================================================
  console.log('\nB. 路径守卫（path-guard.js）');
  // =========================================================================
  const PG = load(PATH_GUARD_PATH, 'path-guard');
  check('B0 path-guard 可加载', !!PG.mod, PG.err);
  if (PG.mod) {
    const pg = PG.mod;
    const insideFile = path.join(process.env.PHOTOS_DIR, 'ok-b.txt');
    fs.writeFileSync(insideFile, 'ok');
    const outsideFile = path.join(TMP, 'outside-b.txt');
    fs.writeFileSync(outsideFile, 'secret');

    check('B1 允许目录内文件 / 越界文件 / 不存在越界路径判定不变',
      pg.isAllowed(insideFile) === true && pg.isAllowed(outsideFile) === false
      && pg.isAllowed(path.join(TMP, 'nope-b.txt')) === false, '');
    // 同前缀兄弟目录（photos-evil）不能靠 startsWith 前缀绕过
    check('B1b 同前缀兄弟目录（photos-evil）不被误放行',
      pg.isAllowed(path.join(TMP, 'photos-evil', 'x.txt')) === false
      && pg.isAllowedUnder(path.join(TMP, 'photos-evil', 'x.txt'), [process.env.PHOTOS_DIR]) === false, '');
    check('B2 允许目录本身不算文件（仍拒绝）', pg.isAllowed(process.env.PHOTOS_DIR) === false, '');
    check('B3 允许目录内不存在的文件仍放行（删除记录时文件早已不在）',
      pg.isAllowed(path.join(process.env.PHOTOS_DIR, 'missing-b.txt')) === true, '');

    const nulInside = path.join(process.env.PHOTOS_DIR, 'evil\u0000-b.txt');
    const nlInside = path.join(process.env.PHOTOS_DIR, 'evil\n-b.txt');
    check('B4 允许目录内带 NUL / 换行的路径拒绝（旧实现 realpath 抛错后被 catch 当合法放行）',
      pg.isAllowed(nulInside) === false && pg.isAllowed(nlInside) === false, String(pg.isAllowed(nulInside)));

    const nonArr = safe(() => pg.isAllowedUnder(insideFile, 'not-an-array'));
    check('B5 dirs 非数组不抛 TypeError（fail-closed）', !nonArr.err && nonArr.val === false, JSON.stringify(nonArr));
    check('B6 dirs 数组含 null / 数字 / 空串时安全过滤',
      (() => {
        const withGood = safe(() => pg.isAllowedUnder(insideFile, [null, 123, '', process.env.PHOTOS_DIR]));
        const withoutGood = safe(() => pg.isAllowedUnder(insideFile, [null, 123, '']));
        return !withGood.err && withGood.val === true && !withoutGood.err && withoutGood.val === false;
      })(), '');
    check('B7 非字符串路径 / 空白路径返回 false',
      pg.isAllowed(null) === false && pg.isAllowed(123) === false && pg.isAllowed('   ') === false, '');

    const pgSrc = fs.readFileSync(PATH_GUARD_PATH, 'utf8');
    check('B8 大小写折叠只在 Windows/macOS（Linux 大小写敏感不无条件 toLowerCase）',
      /CASE_INSENSITIVE\s*=\s*process\.platform === 'win32' \|\| process\.platform === 'darwin'/.test(pgSrc)
      && /function _fold\(p\)[\s\S]{0,120}CASE_INSENSITIVE \? p\.toLowerCase\(\) : p/.test(pgSrc)
      && !/return r\.toLowerCase\(\)/.test(pgSrc), '');
    check('B9 realpath 失败只放行 ENOENT / ENOTDIR（不从 catch 无条件 return true）',
      /MISSING_CODES\s*=\s*new Set\(\['ENOENT', 'ENOTDIR'\]\)/.test(pgSrc)
      && !/catch \(e\) \{[\s\S]{0,120}return true;[\s\S]{0,20}\}/.test(pgSrc), '');
  }

  // =========================================================================
  console.log('\nC. 报告元数据（report-meta.js）');
  // =========================================================================
  const M = load(REPORT_META_PATH, 'report-meta');
  check('C0 report-meta 可加载', !!M.mod, M.err);
  if (M.mod) {
    const meta = M.mod;
    const lone = safe(() => meta.contentDisposition('bad\uD800.pdf', false));
    check('C1 孤立代理项不炸响应头（旧实现 encodeURIComponent 抛 URIError）', !lone.err && typeof lone.val === 'string', lone.err && lone.err.message);
    const cdEmoji = meta.contentDisposition('血\u202e常规\u200b报告.pdf', false);
    check('C2 响应头剔除双向符/零宽字符后仍可解码回干净名',
      !/[\u202a-\u202e\u200b-\u200f\r\n]/.test(cdEmoji)
      && decodeURIComponent(cdEmoji.split("filename*=UTF-8''")[1]) === '血常规报告.pdf', cdEmoji);
    check('C3 safeFilename：".." / "." / 空 → report；反斜杠路径只留末段',
      meta.safeFilename('..') === 'report' && meta.safeFilename('.') === 'report'
      && meta.safeFilename('') === 'report' && meta.safeFilename('..\\..\\secret.pdf') === 'secret.pdf',
      meta.safeFilename('..\\..\\secret.pdf'));
    const longSafe = meta.safeFilename('报'.repeat(400) + '.pdf');
    check('C4 safeFilename 超长截断有界且保留扩展名',
      Array.from(longSafe).length <= 120 && /\.pdf$/.test(longSafe), Array.from(longSafe).length);
    const evilCd = meta.contentDisposition('a\r\nX-Evil: 1\u0000\u009f.pdf', false);
    const cdDecoded = decodeURIComponent(evilCd.split("filename*=UTF-8''")[1] || '');
    const asciiName = (/filename="([^"]*)"/.exec(evilCd) || [])[1] || '';
    check('C5 Content-Disposition 头与解码后的文件名均不含 CR/LF/NUL/C1/引号',
      !/[\r\n\u0000-\u001f\u007f-\u009f]/.test(evilCd)
      && !/[\r\n\u0000-\u001f\u007f-\u009f"\\]/.test(cdDecoded)
      && !/[\r\n\u0000-\u001f\u007f-\u009f]/.test(asciiName), JSON.stringify({ cdDecoded, asciiName }));

    check('C6 reportFileSize 只认有限正数/纯十进制串：true / 0x10 / 1e20 / 负数均不认',
      meta.reportFileSize({ file_size: true, file_path: '' }) === 0
      && meta.reportFileSize({ file_size: '0x10', file_path: '' }) === 0
      && meta.reportFileSize({ file_size: '1e20', file_path: '' }) === 0
      && meta.reportFileSize({ file_size: -5, file_path: '' }) === 0
      && meta.reportFileSize({ file_size: 123, file_path: '' }) === 123
      && meta.reportFileSize({ file_size: '456', file_path: '' }) === 456, '');

    const zh = '血常规 复查.pdf';
    const mojibake = Buffer.from(zh, 'utf8').toString('latin1');
    // \u01e4\u00b8\u00ad 的 latin1 低 8 位恰好是 UTF-8 的「中」（E4 B8 AD）：旧实现会把正常名字二次破坏成「中.pdf」
    const tricky = '\u01e4\u00b8\u00ad.pdf';
    check('C7 decodeUploadFilename：latin1 乱码还原；正常中文/含 >0xFF 混合名不被二次破坏',
      meta.decodeUploadFilename(mojibake) === zh
      && meta.decodeUploadFilename(zh) === zh
      && meta.decodeUploadFilename(tricky) === tricky,
      meta.decodeUploadFilename(tricky));

    const storedEmoji = meta.buildStoredName('a' + '😀'.repeat(30) + '.png', '😀'.repeat(20), '.png');
    check('C8 buildStoredName 按码点截断 emoji（不产生孤立代理项）',
      !hasLoneSurrogate(storedEmoji), storedEmoji);
    const storedDots = meta.buildStoredName('...', '...', '.png');
    check('C9 buildStoredName 全点号项目名/原名回落「报告」/「image」',
      storedDots.startsWith('报告_') && storedDots.includes('_image_'), storedDots);

    const convBack = meta.displayNameAfterConvert('..\\evil\\report.HEIC', '.jpg');
    const convDots = meta.displayNameAfterConvert('...', '.jpg');
    check('C10 displayNameAfterConvert 处理反斜杠路径与全点号名',
      convBack === 'report.jpg' && convDots === 'image.jpg', `${convBack} / ${convDots}`);

    const cls = meta.classifyReport({ file_type: '.JPG' });
    const clsArr = safe(() => meta.classifyReport([]));
    check('C11 classifyReport：file_type=".JPG" 认成图片；数组输入不抛错',
      cls.isImage === true && cls.mime === 'image/jpeg' && !clsArr.err, JSON.stringify(cls));
  }

  // =========================================================================
  console.log('\nD. 相册标签（photo-tags.js）');
  // =========================================================================
  const T = load(PHOTO_TAGS_PATH, 'photo-tags');
  check('D0 photo-tags 可加载', !!T.mod, T.err);
  if (T.mod) {
    const tags = T.mod;
    const arrObj = tags.normalizeTags(['ok', {}, true, ['x'], null, 42]);
    check('D1 数组项只收字符串/数字：对象/布尔/嵌套数组丢弃，不再出现 [object Object]',
      arrObj.join('|') === 'ok|42', JSON.stringify(arrObj));
    const arrComma = tags.splitTags(['a,b', 'c']);
    check('D2 数组元素内的逗号也拆开（避免入库后逗号串歧义）',
      arrComma.join('|') === 'a|b|c', JSON.stringify(arrComma));
    check('D3 顶层对象 / 布尔不再被 String 成标签',
      tags.normalizeTags({ a: 1 }).length === 0 && tags.normalizeTags(true).length === 0, '');
    const throwing = safe(() => tags.normalizeTags({ toString() { throw new Error('boom'); } }));
    check('D4 带恶意 toString 的对象不抛异常', !throwing.err, throwing.err && throwing.err.message);
    check('D5 零宽 / 双向 / BOM / C1 控制符剔除',
      tags.normalizeTags('\u200b孕\u202e肚\ufeff\u0085').join('|') === '孕肚', '');
    const emojiTag = tags.normalizeTags('a' + '😀'.repeat(16))[0];
    check('D6 按码点截到 16 字（a + 15 emoji，不劈开代理对）',
      Array.from(emojiTag).length === 16 && !hasLoneSurrogate(emojiTag), emojiTag);
    const many = tags.splitTags(Array.from({ length: 100 }, (_, i) => 't' + i));
    check('D7 原始片段最多拆 64 段（防超长输入一次 split 拖住事件循环）', many.length === 64, many.length);
    const hugeRaw = tags.splitTags('a'.repeat(5000));
    check('D8 单段超长文本按码点封顶 4096', Array.from(hugeRaw[0] || '').length === 4096, Array.from(hugeRaw[0] || '').length);
    check('D9 既有口径不回归：中文分隔、去重、最多 8 个、空存 null',
      tags.normalizeTags('孕肚，胎心、四维；第一次').join('|') === '孕肚|胎心|四维|第一次'
      && tags.normalizeTags('B超,b超').length === 1
      && tags.normalizeTags(Array.from({ length: 12 }, (_, i) => 't' + i)).length === 8
      && tags.serializeTags('  ') === null, '');
  }

  // =========================================================================
  console.log('\nE. CSV 公式注入（csv.js）');
  // =========================================================================
  const C = load(CSV_PATH, 'csv');
  check('E0 csv 可加载', !!C.mod, C.err);
  if (C.mod) {
    const esc = C.mod.escapeCsv;
    check('E1 前导空格 + = / + / @ 仍被前置单引号',
      esc(' =1+1') === "' =1+1" && esc(' +1+1') === "' +1+1" && esc(' @SUM(A1)') === "' @SUM(A1)",
      `${esc(' =1+1')} / ${esc(' +1+1')} / ${esc(' @SUM(A1)')}`);
    check('E2 前导不间断空格 / BOM / 零宽后的公式也被防护',
      esc('\u00a0+1').startsWith("'") && esc('\ufeff@SUM(A1)').startsWith("'")
      && esc('\u200b-1+cmd').startsWith("'"), `${esc('\u00a0+1')} / ${esc('\ufeff@SUM(A1)')}`);
    check('E3 前导换行 / 制表符前缀防护（换行单元格同时按 CSV 规则加引号）',
      esc('\tfoo') === "'\tfoo" && esc('\n=1') === "\"'\n=1\"",
      JSON.stringify([esc('\tfoo'), esc('\n=1')]));
    check('E4 数字负数例外不被误伤： -1.5 / -12 / " -1.5" 保持原样',
      esc('-1.5') === '-1.5' && esc('-12') === '-12' && esc(' -1.5') === ' -1.5', esc(' -1.5'));
    check('E5 非十进制负数 -1e3 / -0x10 / -1. 按可疑处理',
      esc('-1e3').startsWith("'") && esc('-0x10').startsWith("'") && esc('-1.').startsWith("'"),
      `${esc('-1e3')} / ${esc('-0x10')} / ${esc('-1.')}`);
    check('E6 既有基线不回归：公式/逗号/引号/换行/null',
      esc('=1+1') === "'=1+1" && esc('=HYPERLINK("x")') === `"'=HYPERLINK(""x"")"`
      && esc('a,b') === '"a,b"' && esc('a"b') === '"a""b"'
      && esc('a\nb') === '"a\nb"' && esc(null) === '' && esc(undefined) === '', '');
  }

  // =========================================================================
  console.log('\nF. 静态资源压缩（http-compress.js）');
  // =========================================================================
  const G = load(HTTP_COMPRESS_PATH, 'http-compress');
  check('F0 http-compress 可加载', !!G.mod, G.err);
  if (G.mod) {
    const gz = G.mod;
    const acceptsGzip = typeof gz.acceptsGzip === 'function' ? gz.acceptsGzip : () => false;
    const etagMatches = typeof gz.etagMatches === 'function' ? gz.etagMatches : () => false;
    check('F1 acceptsGzip：gzip / deflate,gzip / q=0.5 / 大写 / x-gzip / * 接受',
      acceptsGzip('gzip') === true && acceptsGzip('deflate, gzip') === true
      && acceptsGzip('gzip;q=0.5') === true && acceptsGzip('GZIP') === true
      && acceptsGzip('x-gzip') === true && acceptsGzip('deflate, *;q=0.5') === true, '');
    check('F2 acceptsGzip：gzip;q=0 / *;q=0 / identity / 空 / 畸形 q 拒绝',
      acceptsGzip('gzip; q=0') === false && acceptsGzip('gzip;q=0.000') === false
      && acceptsGzip('*;q=0') === false && acceptsGzip('identity') === false
      && acceptsGzip('') === false && acceptsGzip(null) === false
      && acceptsGzip('gzip;q=abc') === false && acceptsGzip('gzip;q=1.5') === false, '');
    check('F3 显式 gzip;q=0 优先于 *;q=1（不把 q=0 当接受）',
      acceptsGzip('br, gzip;q=0, *;q=1') === false, '');
    check('F4 etagMatches：精确 / 弱校验器 / 列表 / * 命中，其它不命中',
      etagMatches('W/"a-1"', 'W/"a-1"') === true
      && etagMatches('"a-1"', 'W/"a-1"') === true
      && etagMatches('"x", W/"a-1"', 'W/"a-1"') === true
      && etagMatches('*', 'W/"a-1"') === true
      && etagMatches('"other"', 'W/"a-1"') === false
      && etagMatches('', 'W/"a-1"') === false && etagMatches(null, 'W/"a-1"') === false, '');

    const gzDir = path.join(TMP, 'gz');
    fs.mkdirSync(gzDir, { recursive: true });
    const bigJs = path.join(gzDir, 'app.js');
    fs.writeFileSync(bigJs, 'console.log("hello");\n'.repeat(400));

    function runMw(filePath, { method = 'GET', accept = 'gzip', inm } = {}) {
      const headers = {};
      const req = { method, headers: {}, _staticFilePath: filePath };
      if (accept !== undefined && accept !== null) req.headers['accept-encoding'] = accept;
      if (inm !== undefined) req.headers['if-none-match'] = inm;
      let nextCalled = false;
      let statusCode = 200;
      let body;
      const res = {
        set(k, v) { headers[k.toLowerCase()] = v; return this; },
        status(n) { statusCode = n; return this; },
        end(b) { body = b; return this; },
      };
      gz.gzipStatic({ cacheControlFor: () => 'public, max-age=60' })(req, res, () => { nextCalled = true; });
      return { nextCalled, statusCode, headers, body };
    }

    const r1 = runMw(bigJs);
    const unzipped = r1.body ? require('zlib').gunzipSync(r1.body).toString('utf8') : '';
    check('F5 正常 gzip 响应：Content-Encoding=gzip、Vary 存在、解压回原文、Cache-Control 设置',
      !r1.nextCalled && r1.headers['content-encoding'] === 'gzip'
      && /Accept-Encoding/i.test(r1.headers['vary'] || '')
      && r1.headers['cache-control'] === 'public, max-age=60'
      && unzipped === fs.readFileSync(bigJs, 'utf8'), JSON.stringify(r1.headers));

    const r2 = runMw(bigJs, { accept: 'gzip;q=0' });
    check('F6 Accept-Encoding: gzip;q=0 → 不压缩（next 放行）且 identity 响应也带 Vary',
      r2.nextCalled === true && !r2.headers['content-encoding']
      && /Accept-Encoding/i.test(r2.headers['vary'] || ''), JSON.stringify(r2.headers));

    const r3 = runMw(bigJs, { method: 'HEAD' });
    check('F7 HEAD 请求：设置 gzip 头与 Content-Length 但不发响应体',
      r3.headers['content-encoding'] === 'gzip' && r3.headers['content-length']
      && r3.body === undefined, JSON.stringify(r3.headers));

    const r4 = runMw(bigJs, { inm: '"other", W/"' + 'x' + '"' });
    check('F8 If-None-Match 不匹配 → 正常 200 返回压缩体', r4.statusCode === 200 && r4.body, r4.statusCode);
    const firstEtag = runMw(bigJs).headers['etag'];
    const r5 = runMw(bigJs, { inm: `"other", ${firstEtag}` });
    check('F9 If-None-Match 列表包含当前 ETag → 304 且无响应体',
      r5.statusCode === 304 && r5.body === undefined, `${r5.statusCode} ${firstEtag}`);

    const tiny = path.join(gzDir, 'tiny.js');
    fs.writeFileSync(tiny, 'let a=1;');
    const r6 = runMw(tiny);
    check('F10 小于 1KB 文件不压缩（next 放行）', r6.nextCalled === true, '');

    // 已压缩随机字节：gzip 后更大 → notWorth 记录有上限
    const randDir = path.join(TMP, 'rand');
    fs.mkdirSync(randDir, { recursive: true });
    let randPath = '';
    for (let i = 0; i < 205; i++) {
      randPath = path.join(randDir, `r${i}.js`);
      fs.writeFileSync(randPath, crypto.randomBytes(1500));
      runMw(randPath);
    }
    const st = gz.stats();
    check('F11 notWorth 记录有上限（≤200，不随路径数无限增长）', st.not_worth <= 200 && st.not_worth === 200, JSON.stringify(st));

    // 重建同一路径：从「不值得压」变成可压缩内容 → key 变化后必须重新压缩，不能沿用旧结论
    const randomFile = path.join(randDir, 'rebuild.js');
    fs.writeFileSync(randomFile, crypto.randomBytes(1500));
    const rb1 = runMw(randomFile);
    fs.writeFileSync(randomFile, 'console.log("rebuilt");\n'.repeat(200));
    const rb2 = runMw(randomFile);
    check('F13 文件重建后旧 notWorth 结论自动失效（新内容可压缩时能正常 gzip）',
      rb1.nextCalled === true && rb2.nextCalled === false && rb2.headers['content-encoding'] === 'gzip',
      JSON.stringify({ firstNext: rb1.nextCalled, secondNext: rb2.nextCalled, enc: rb2.headers['content-encoding'] }));

    // 压缩缓存条目有上限：灌 205 个可压缩文件，entries 不超过 200
    const compDir = path.join(TMP, 'comp');
    fs.mkdirSync(compDir, { recursive: true });
    for (let i = 0; i < 205; i++) {
      const p = path.join(compDir, `c${i}.js`);
      fs.writeFileSync(p, `console.log("compressible-${i}");\n`.repeat(150));
      runMw(p);
    }
    const st2 = gz.stats();
    check('F12 压缩缓存条目有上限（≤200）', st2.entries <= 200 && st2.max === 200, JSON.stringify(st2));
  }

  // =========================================================================
  console.log('\n================ 结果 ================');
  console.log(`合计: ${pass} 通过 / ${fail} 失败`);
  if (failures.length) {
    console.log('失败项:');
    for (const f of failures) console.log(' - ' + f);
  }
  // 不删 TMP：db 的 markDirty 异步落盘可能在进程退出前一刻写盘，删目录只会多打一条 ENOENT 噪音
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('套件未捕获异常:', e && e.stack || e);
  process.exitCode = 1;
});