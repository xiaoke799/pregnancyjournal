#!/usr/bin/env node
/**
 * 用药 / 补充计划 + 今日打卡组件族核查（P3-115）
 *
 * 覆盖：
 *   · services/dose-plan-service.js：严格日期/时间/星期校验、非法日期不再被 when 0 当「今天」、
 *     隔天方案无有效锚点不再退化成每天提醒、未知频率/脏孕周约束不再放行、
 *     LMP 缺失但预产期合法时反推孕周、weekdays 归一；buildTodayList 输出归一；
 *   · routes/dose-plan.js：真实 HTTP 路由（express + 内存 sql.js 假库）：
 *     非法日历日期、混合非法提醒时间、浮点/越界 weekdays、is_enabled 字符串、隔天自动锚点与
 *     结束日期冲突、部分 PUT 跨字段区间校验、PUT {} 不再偷改锚点、今日/打卡/撤销日期非法不再静默
 *     回落今天、非当 due 方案拒绝打卡、删除不存在方案被拒、重复打卡按日期给文案；
 *   · utils/dose.ts：未知种类/未知频率兜底、星期列表、副标题与读屏文案纯函数；
 *   · DoseTodayCard.vue：加载/失败/重试三态、请求序号、数组响应校验、aria/进度条/禁用防重入、
 *     44px 触控与焦点环、减少动效、字号与换行、SFC 编译；
 *
 * 纯源码静态断言 + 真实模块/路由行为抽测，支持环境变量指反例副本做 Red / Break：
 *   PJ_DOSE_CARD / PJ_DOSE_UTIL / PJ_DOSE_ROUTE / PJ_DOSE_SERVICE
 * 用法：node tools/verify/verify_dose_family.js
 */
'use strict';

process.env.TZ = 'Asia/Shanghai';

const fs = require('fs');
const path = require('path');
const env = require('./_env');

function pick(envName, ...parts) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(env.REPO, ...parts);
}

const CARD = pick('PJ_DOSE_CARD', 'frontend', 'src', 'components', 'dose', 'DoseTodayCard.vue');
const UTIL = pick('PJ_DOSE_UTIL', 'frontend', 'src', 'utils', 'dose.ts');
const ROUTE = pick('PJ_DOSE_ROUTE', 'app', 'server', 'node', 'routes', 'dose-plan.js');
const SERVICE = pick('PJ_DOSE_SERVICE', 'app', 'server', 'node', 'services', 'dose-plan-service.js');
const PLAN_VIEW = pick('PJ_DOSE_PLAN_VIEW', 'frontend', 'src', 'views', 'DosePlanView.vue');

function read(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (e) {
    return '';
  }
}

const cardSrc = read(CARD);
const utilSrc = read(UTIL);
const routeSrc = read(ROUTE);
const serviceSrc = read(SERVICE);
const planViewSrc = read(PLAN_VIEW);
const tpl = (/<template>([\s\S]*)<\/template>/.exec(cardSrc) || [])[1] || '';
const style = (/<style[^>]*>([\s\S]*?)<\/style>/.exec(cardSrc) || [])[1] || '';

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log('  ✔ ' + name);
  } else {
    fail++;
    failures.push(name + (extra ? ' ← ' + extra : ''));
    console.log('  ✘ ' + name + (extra ? '  ← ' + extra : ''));
  }
}
function has(src, needle, label) {
  check(label || `包含 ${needle.slice(0, 46)}`, src.includes(needle));
}
function lacks(src, needle, label) {
  check(label || `不再出现 ${needle.slice(0, 46)}`, !src.includes(needle));
}

const pad = (n) => String(n).padStart(2, '0');
const fmtLocal = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDaysStr = (s, n) => {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
const isoWeekday = (s) => {
  const d = new Date(s + 'T00:00:00Z').getUTCDay();
  return d === 0 ? 7 : d;
};

(async () => {
  console.log('== 0. 源码可读（反例路径不存在时判失败，不静默） ==');
  check('DoseTodayCard.vue 非空', cardSrc.length > 500);
  check('utils/dose.ts 非空', utilSrc.length > 100);
  check('routes/dose-plan.js 非空', routeSrc.length > 500);
  check('services/dose-plan-service.js 非空', serviceSrc.length > 500);

  // ---- 准备内存假库（sql.js，真实 SQL 行为；注到 require.cache 避免碰真实 db.js） ----
  const initSqlJs = require(path.join(env.SERVER_DIR, 'node_modules', 'sql.js'));
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run(`
    CREATE TABLE pregnancy (id TEXT PRIMARY KEY, last_period_date TEXT, due_date TEXT);
    CREATE TABLE dose_plan (
      id TEXT PRIMARY KEY, pregnancy_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'medication',
      name TEXT NOT NULL, dosage TEXT, reminder_times TEXT, checkin_mode TEXT DEFAULT 'daily', frequency TEXT DEFAULT 'daily',
      weekdays TEXT, start_date TEXT, end_date TEXT, start_week INTEGER, end_week INTEGER,
      note TEXT, is_enabled INTEGER DEFAULT 1, sort_order INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
    );
    CREATE TABLE dose_checkin (
      id TEXT PRIMARY KEY, pregnancy_id TEXT NOT NULL, plan_id TEXT NOT NULL, date TEXT NOT NULL,
      scheduled_time TEXT, name_snapshot TEXT, dosage_snapshot TEXT,
      taken_at TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
    );
  `);
  raw.run('PRAGMA foreign_keys = ON');
  let idSeq = 0;
  const fakeDb = {
    queryAll(sql, params = []) {
      const stmt = raw.prepare(sql);
      try {
        stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally {
        stmt.free();
      }
    },
    queryOne(sql, params = []) {
      return fakeDb.queryAll(sql, params)[0] || null;
    },
    run(sql, params = []) {
      raw.run(sql, params);
      return { changes: raw.getRowsModified() };
    },
    generateId: () => `fake-${++idSeq}`,
    beginTransaction() { raw.run('BEGIN'); },
    commitTransaction() { raw.run('COMMIT'); },
    rollbackTransaction() { try { raw.run('ROLLBACK'); } catch (e) { /* 无事务时忽略 */ } },
    _raw: raw,
  };
  const dbPath = require.resolve(path.join(env.SERVER_DIR, 'db.js'));
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };

  const config = require(path.join(env.SERVER_DIR, 'config'));
  const svc = require(SERVICE);
  const today = config.localToday();
  const lmp20 = addDaysStr(today, -140);
  const due20 = addDaysStr(today, 140);
  const yesterday = addDaysStr(today, -1);

  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)', ['pg-1', lmp20, due20]);
  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)', ['pg-due-only', null, due20]);
  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)', ['pg-bad', 'abc', 'not-date']);

  // ================= 1. service 纯函数 =================
  console.log('\n== 1. service 校验器 / 日期换算 ==');
  check('isValidDateStr 接受合法日期', svc.isValidDateStr && svc.isValidDateStr('2026-02-28') === true);
  check('isValidDateStr 接受闰年 2/29', svc.isValidDateStr && svc.isValidDateStr('2028-02-29') === true);
  check('isValidDateStr 拒绝平年 2/29', svc.isValidDateStr && svc.isValidDateStr('2027-02-29') === false);
  check('isValidDateStr 拒绝 2 月 30 日', svc.isValidDateStr && svc.isValidDateStr('2026-02-30') === false);
  check('isValidDateStr 拒绝 13 月', svc.isValidDateStr && svc.isValidDateStr('2026-13-01') === false);
  check('isValidDateStr 拒绝带时间的串', svc.isValidDateStr && svc.isValidDateStr('2026-09-30T00:00:00') === false);
  check('isValidTimeStr 接受 00:00 / 23:59', svc.isValidTimeStr && svc.isValidTimeStr('00:00') && svc.isValidTimeStr('23:59'));
  check('isValidTimeStr 拒绝 24:00 / 8:00 / 25:99', svc.isValidTimeStr && !svc.isValidTimeStr('24:00') && !svc.isValidTimeStr('8:00') && !svc.isValidTimeStr('25:99'));
  check('parseWeekday 只接受 1~7 整数', svc.parseWeekday && svc.parseWeekday(1) === 1 && svc.parseWeekday('7') === 7
    && svc.parseWeekday(1.5) === null && svc.parseWeekday(0) === null && svc.parseWeekday(8) === null && svc.parseWeekday(true) === null);
  const wdNorm = svc.normalizeWeekdayList ? svc.normalizeWeekdayList('[3,1,3,1.5,0,8,"2"]') : null;
  check('normalizeWeekdayList 过滤小数/越界/布尔并去重排序', Array.isArray(wdNorm) && wdNorm.join(',') === '1,2,3', JSON.stringify(wdNorm));
  check('normalizeWeekdayList 非法 JSON 返回空数组', svc.normalizeWeekdayList && svc.normalizeWeekdayList('{坏值').length === 0);
  const timesNorm = svc.planTimes ? svc.planTimes({ reminder_times: '["20:00","08:00","20:00","25:00"]' }) : [];
  check('planTimes 过滤非法并去重排序', timesNorm.join(',') === '08:00,20:00', JSON.stringify(timesNorm));
  check('planTimes 无有效值回退 08:00', svc.planTimes && svc.planTimes({ reminder_times: 'bad' }).join(',') === '08:00');
  check('toPlainArray 解析 JSON 数组，拒绝非数组', svc.toPlainArray && Array.isArray(svc.toPlainArray('["a"]'))
    && svc.toPlainArray('"x"') === null && svc.toPlainArray('08:00') === null);
  check('toPlainArray 空值返回空数组', svc.toPlainArray && Array.isArray(svc.toPlainArray(null)) && svc.toPlainArray(null).length === 0);

  check('localDateOf：UTC 23:37 换算成本地次日', svc.localDateOf('2026-09-29 23:37:00') === '2026-09-30');
  check('localDateOf：带 Z 的 UTC 时间戳正确换算', svc.localDateOf('2026-09-30T23:37:00Z') === '2026-10-01');
  check('localDateOf：带 +08:00 的时间戳按本地日期', svc.localDateOf('2026-09-30T07:37:00+08:00') === '2026-09-30');
  check('localDateOf：合法纯日期原样返回', svc.localDateOf('2026-09-30') === '2026-09-30');
  check('localDateOf：非法纯日期返回空串', svc.localDateOf('2026-02-30') === '');
  check('daysBetween：跨月/闰年正确', svc.daysBetween('2026-09-30', '2026-10-01') === 1
    && svc.daysBetween('2028-02-28', '2028-03-01') === 2);
  check('daysBetween：非法日期返回 null（不再返回 0）', svc.daysBetween('2026-02-30', '2026-03-01') === null);

  console.log('\n== 2. service isPlanDueOn 边界 ==');
  const BASE = {
    kind: 'supplement', name: 'x', frequency: 'daily', weekdays: '[]',
    start_date: null, end_date: null, created_at: '2026-09-30 01:00:00', is_enabled: 1, note: '',
  };
  const due = (plan, date, week = 20) => svc.isPlanDueOn(plan, date, week);
  check('daily 正常日期 due', due(BASE, '2026-09-30') === true);
  check('非法日期不 due（旧实现直接 true）', due(BASE, '2026-02-30') === false);
  check('start_date 为非法日历日期时不 due', due({ ...BASE, start_date: '2026-02-30' }, '2026-03-05') === false);
  check('end_date 为非法日历日期时不 due', due({ ...BASE, end_date: '2026-13-40' }, '2026-03-05') === false);
  check('start_week 非数值时不 due', due({ ...BASE, start_week: 'abc' }, '2026-09-30') === false);
  check('未知 frequency 不冒充每天', due({ ...BASE, frequency: 'monthly' }, '2026-09-30') === false);
  check('空 frequency 按默认 daily', due({ ...BASE, frequency: '' }, '2026-09-30') === true);
  check('隔天无锚无 created_at 不 due（旧实现 || date 每天 due）',
    due({ ...BASE, frequency: 'interval2', start_date: null, created_at: 'not-a-date' }, '2026-09-30') === false);
  check('隔天 created_at 为空也不 due',
    due({ ...BASE, frequency: 'interval2', start_date: null, created_at: '' }, '2026-09-30') === false);
  check('隔天 created_at UTC 跨日仍按本地锚点（1010101）', ['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03']
    .map((d) => (due({ ...BASE, frequency: 'interval2', start_date: null, created_at: '2026-09-29 23:37:00' }, d) ? '1' : '0')).join('') === '1010');
  check('隔天非法 start_date 不 due',
    due({ ...BASE, frequency: 'interval2', start_date: '2026-02-30', created_at: '2026-09-30 01:00:00' }, '2026-09-30') === false);
  check('每周指定空数组不 due', due({ ...BASE, frequency: 'weekdays', weekdays: '[]' }, '2026-10-05') === false);
  check('每周指定 [1] 周一 due / 周二不 due',
    due({ ...BASE, frequency: 'weekdays', weekdays: '[1]' }, '2026-10-05') === true
    && due({ ...BASE, frequency: 'weekdays', weekdays: '[1]' }, '2026-10-06') === false);
  check('每周指定 [0,8] 归一为空 → 不 due',
    due({ ...BASE, frequency: 'weekdays', weekdays: '[0,8]' }, '2026-10-05') === false);
  check('start_week / end_week 边界：20 周当天含两端',
    due({ ...BASE, start_week: 20, end_week: 20 }, '2026-09-30', 20) === true
    && due({ ...BASE, start_week: 20 }, '2026-09-30', 19) === false
    && due({ ...BASE, end_week: 20 }, '2026-09-30', 21) === false);
  check('week=null 时孕周约束视为不生效（保持原设计）',
    due({ ...BASE, start_week: 30 }, '2026-09-30', null) === true);
  check('is_enabled=0 / "0" 不 due', due({ ...BASE, is_enabled: 0 }, '2026-09-30') === false
    && due({ ...BASE, is_enabled: '0' }, '2026-09-30') === false);

  console.log('\n== 3. 孕周反推与 buildTodayList ==');
  check('gestationalWeekOn：LMP 正常算 20 周', svc.gestationalWeekOn('pg-1', today) === 20);
  check('gestationalWeekOn：LMP 缺失用预产期反推 20 周', svc.gestationalWeekOn('pg-due-only', today) === 20);
  check('gestationalWeekOn：非法 LMP 返回 null 而不是 0 周', svc.gestationalWeekOn('pg-bad', today) === null);
  check('gestationalWeekOn：档案不存在返回 null', svc.gestationalWeekOn('pg-missing', today) === null);
  check('gestationalWeekOn：非法 date 返回 null', svc.gestationalWeekOn('pg-1', '2026-02-30') === null);

  // 直插脏 weekdays 方案验证 buildTodayList 归一与兜底（不依赖路由）
  const tdIso = isoWeekday(today);
  fakeDb.run(
    `INSERT INTO dose_plan (id, pregnancy_id, kind, name, dosage, reminder_times, frequency, weekdays, start_date, end_date, note, is_enabled, sort_order, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ['svc-dirty', 'pg-1', 'other', '未知种类', '', 'bad', 'weekdays', `[1,${tdIso},${tdIso},1.5,0,8]`, null, null, '', 1, 0, today + ' 00:00:00', today + ' 00:00:00']
  );
  const todayList = svc.buildTodayList('pg-1', today);
  const dirtyItem = todayList.find((i) => i.id === 'svc-dirty');
  check('buildTodayList 包含脏 weekdays 方案（当天命中）', !!dirtyItem);
  check('buildTodayList 输出 weekdays 归一（整数去重排序）',
    dirtyItem && Array.isArray(dirtyItem.weekdays) && dirtyItem.weekdays.join(',') === [1, tdIso].filter((v, i, a) => a.indexOf(v) === i).sort((a, b) => a - b).join(','),
    JSON.stringify(dirtyItem && dirtyItem.weekdays));
  check('buildTodayList 未知 kind 兜底「其它」', dirtyItem && dirtyItem.kind_label === '其它');
  check('buildTodayList 脏 reminder_times 兜底 08:00', dirtyItem && dirtyItem.reminder_times.join(',') === '08:00');

  // ================= 4. 路由真实 HTTP（express + 假库） =================
  console.log('\n== 4. 路由 HTTP 行为 ==');
  const express = require(path.join(env.SERVER_DIR, 'node_modules', 'express'));
  const app = express();
  app.use(express.json());
  app.use('/api/v1', require(ROUTE));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  async function call(method, url, body) {
    const r = await fetch(base + url, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await r.text();
    try { return JSON.parse(text); } catch (e) { return { raw: text }; }
  }
  const postPlan = (body) => call('POST', '/dose-plans', { pregnancy_id: 'pg-1', ...body });
  const putPlan = (id, body) => call('PUT', `/dose-plans/${id}`, body);
  const listPlans = async () => (await call('GET', '/dose-plans?pregnancy_id=pg-1')).data || [];
  const getRow = (id) => fakeDb.queryOne('SELECT * FROM dose_plan WHERE id = ?', [id]);

  const pOk = await postPlan({ kind: 'medication', name: '每日药', reminder_times: ['08:00'] });
  check('POST 合法方案 code 0', pOk.code === 0, JSON.stringify(pOk));
  const pOkId = pOk.data && pOk.data.id;
  check('POST 合法方案落库可读回', !!getRow(pOkId) && getRow(pOkId).name === '每日药');

  const badDates = ['2026-02-30', '2026-13-01', '2026-09-30T00:00:00', '2026/09/30'];
  for (const d of badDates) {
    const r = await postPlan({ kind: 'medication', name: '坏日期', start_date: d });
    check(`POST 拒绝非法日期 ${d}`, r.code === 1001, JSON.stringify(r));
  }
  const leapOk = await postPlan({ kind: 'medication', name: '闰年药', start_date: '2028-02-29' });
  check('POST 接受合法闰日 2028-02-29', leapOk.code === 0, JSON.stringify(leapOk));

  const mixTimes = await postPlan({ kind: 'medication', name: '混时间', reminder_times: ['08:00', '25:99'] });
  check('POST 混合非法提醒时间整体拒绝（不再静默丢项）', mixTimes.code === 1001, JSON.stringify(mixTimes));
  const strTimes = await postPlan({ kind: 'medication', name: '串时间', reminder_times: '08:00' });
  check('POST 非数组提醒时间拒绝', strTimes.code === 1001, JSON.stringify(strTimes));
  const timesPlan = await postPlan({ kind: 'medication', name: '多时间', reminder_times: ['20:00', '08:00', '20:00'] });
  const timesRow = timesPlan.data && getRow(timesPlan.data.id);
  check('POST 提醒时间去重排序后落库', timesPlan.code === 0 && timesRow
    && JSON.parse(timesRow.reminder_times).join(',') === '08:00,20:00', timesRow && timesRow.reminder_times);

  for (const wd of [[1, 1.5], [1, 8], ['x']]) {
    const r = await postPlan({ kind: 'medication', name: '坏星期', frequency: 'weekdays', weekdays: wd });
    check(`POST 拒绝非法 weekdays ${JSON.stringify(wd)}`, r.code === 1001, JSON.stringify(r));
  }
  const badWdStr = await postPlan({ kind: 'medication', name: '坏星期串', frequency: 'weekdays', weekdays: 'not-json' });
  check('POST 非数组 weekdays 拒绝并说明 weekdays', badWdStr.code === 1001 && /weekdays/.test(badWdStr.message || ''), JSON.stringify(badWdStr));
  const wdPlan = await postPlan({ kind: 'medication', name: '每周药', frequency: 'weekdays', weekdays: [3, 1, 3] });
  const wdRow = wdPlan.data && getRow(wdPlan.data.id);
  check('POST 合法 weekdays 落库去重排序', wdPlan.code === 0 && wdRow && wdRow.weekdays === '[1,3]', wdRow && wdRow.weekdays);
  const emptyWd = await postPlan({ kind: 'medication', name: '空星期', frequency: 'weekdays', weekdays: [] });
  check('POST 每周指定空数组仍被拒', emptyWd.code === 1001);

  const disStr = await postPlan({ kind: 'medication', name: '停用药0', is_enabled: '0' });
  const disRow = disStr.data && getRow(disStr.data.id);
  check('POST is_enabled="0" 存为 0（旧实现当 truthy 存 1）', disStr.code === 0 && disRow && Number(disRow.is_enabled) === 0, disRow && disRow.is_enabled);
  const disBad = await postPlan({ kind: 'medication', name: '坏启用', is_enabled: 'abc' });
  check('POST 非法 is_enabled 拒绝', disBad.code === 1001, JSON.stringify(disBad));

  const intBadEnd = await postPlan({ kind: 'supplement', name: '隔天过期', frequency: 'interval2', end_date: yesterday });
  check('POST 隔天自动锚点晚于 end_date 被拒', intBadEnd.code === 1001, JSON.stringify(intBadEnd));
  const intOk = await postPlan({ kind: 'supplement', name: '隔天正常', frequency: 'interval2' });
  const intRow = intOk.data && getRow(intOk.data.id);
  check('POST 隔天自动锚点为今天', intOk.code === 0 && intRow && intRow.start_date === today, intRow && intRow.start_date);

  // PUT 跨字段区间
  const rangePlan = await postPlan({
    kind: 'medication', name: '区间药', start_date: '2026-10-10', end_date: '2026-10-20', start_week: 10, end_week: 20,
  });
  const rangeId = rangePlan.data && rangePlan.data.id;
  check('POST 合法区间方案创建成功', rangePlan.code === 0);
  const putBadEnd = await putPlan(rangeId, { end_date: '2026-10-01' });
  check('PUT 仅改 end_date 早于旧 start_date 被拒', putBadEnd.code === 1001, JSON.stringify(putBadEnd));
  const putBadStart = await putPlan(rangeId, { start_date: '2026-10-25' });
  check('PUT 仅改 start_date 晚于旧 end_date 被拒', putBadStart.code === 1001, JSON.stringify(putBadStart));
  const putBadSw = await putPlan(rangeId, { start_week: 25 });
  check('PUT 仅改 start_week 高于旧 end_week 被拒', putBadSw.code === 1001, JSON.stringify(putBadSw));
  const putBadEw = await putPlan(rangeId, { end_week: 5 });
  check('PUT 仅改 end_week 低于旧 start_week 被拒', putBadEw.code === 1001, JSON.stringify(putBadEw));
  const putClear = await putPlan(rangeId, { end_date: null, end_week: null });
  const cleared = getRow(rangeId);
  check('PUT 允许清空结束约束', putClear.code === 0 && cleared.end_date === null && cleared.end_week === null, JSON.stringify(putClear));

  // 隔天无锚旧数据：PUT {} 不能偷改 start_date
  fakeDb.run(
    `INSERT INTO dose_plan (id, pregnancy_id, kind, name, frequency, start_date, end_date, is_enabled, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['legacy-int', 'pg-1', 'medication', '旧隔天', 'interval2', null, yesterday, 1, 'bad-date', 'bad-date']
  );
  const putEmpty = await putPlan('legacy-int', {});
  const legacyAfterEmpty = getRow('legacy-int');
  check('PUT {} 被拒且不偷写 start_date', putEmpty.code === 1001 && legacyAfterEmpty.start_date === null,
    `${JSON.stringify(putEmpty)} start_date=${legacyAfterEmpty.start_date}`);
  const putNoteConflict = await putPlan('legacy-int', { note: '改备注' });
  check('PUT 给无锚隔天补锚后与旧 end_date 冲突被拒', putNoteConflict.code === 1001, JSON.stringify(putNoteConflict));

  fakeDb.run(
    `INSERT INTO dose_plan (id, pregnancy_id, kind, name, frequency, start_date, end_date, is_enabled, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['legacy-int2', 'pg-1', 'medication', '旧隔天2', 'interval2', null, null, 1, 'bad-date', 'bad-date']
  );
  const putNoteOk = await putPlan('legacy-int2', { note: '仅改备注' });
  const legacy2 = getRow('legacy-int2');
  check('PUT 无锚隔天改备注会补锚今天且落库', putNoteOk.code === 0 && legacy2.start_date === today && legacy2.note === '仅改备注',
    JSON.stringify(putNoteOk));

  // 无冲突的旧隔天（无 start_date、无 end_date）PUT {} 必须仍被拒，不能借补锚偷写 start_date
  fakeDb.run(
    `INSERT INTO dose_plan (id, pregnancy_id, kind, name, frequency, start_date, end_date, is_enabled, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    ['legacy-int3', 'pg-1', 'medication', '旧隔天3', 'interval2', null, null, 1, 'bad-date', 'bad-date']
  );
  const putEmptyClean = await putPlan('legacy-int3', {});
  const legacy3 = getRow('legacy-int3');
  check('PUT {} 在无区间冲突的旧隔天方案上也被拒且不写锚点',
    putEmptyClean.code === 1001 && legacy3.start_date === null,
    `${JSON.stringify(putEmptyClean)} start_date=${legacy3.start_date}`);

  // 今日待办日期参数
  const badToday1 = await call('GET', '/dose-today?pregnancy_id=pg-1&date=2026-02-30');
  check('GET /dose-today 非法日历日期被拒（不回落今天）', badToday1.code === 1001, JSON.stringify(badToday1));
  const badToday2 = await call('GET', '/dose-today?pregnancy_id=pg-1&date=2026-13-40');
  check('GET /dose-today 13 月 40 日被拒', badToday2.code === 1001, JSON.stringify(badToday2));
  const goodToday = await call('GET', '/dose-today?pregnancy_id=pg-1&date=2026-09-30');
  check('GET /dose-today 合法日期正常返回 date', goodToday.code === 0 && goodToday.data.date === '2026-09-30', JSON.stringify(goodToday));
  const defaultToday = await call('GET', '/dose-today?pregnancy_id=pg-1');
  check('GET /dose-today 不传 date 返回本地今天', defaultToday.code === 0 && defaultToday.data.date === today);

  // 打卡 / 撤销
  const dailyPlan = await postPlan({ kind: 'medication', name: '打卡药', reminder_times: ['08:00'] });
  const dailyId = dailyPlan.data && dailyPlan.data.id;
  const ckBadDate = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: dailyId, date: '2026-02-30' });
  check('POST 打卡非法日期被拒（不回落今天）', ckBadDate.code === 1001, JSON.stringify(ckBadDate));
  const week30Plan = await postPlan({ kind: 'medication', name: '孕30周药', start_week: 30 });
  const ckNotDue = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: week30Plan.data.id });
  check('POST 打卡非当天 due 方案被拒', ckNotDue.code === 1001 && /不在服药计划内/.test(ckNotDue.message || ''), JSON.stringify(ckNotDue));
  const dueOnlyPlan = await postPlan({ pregnancy_id: 'pg-due-only', kind: 'medication', name: '只填预产期药', start_week: 21 });
  const ckDueOnlyNotDue = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-due-only', plan_id: dueOnlyPlan.data.id });
  check('POST 打卡按预产期反推孕周后拒绝未到孕周', ckDueOnlyNotDue.code === 1001, JSON.stringify(ckDueOnlyNotDue));

  const ckToday = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: dailyId });
  check('POST 今日打卡成功', ckToday.code === 0 && ckToday.data && ckToday.data.id, JSON.stringify(ckToday));
  const ckDup = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: dailyId });
  check('POST 今日重复打卡幂等且文案为今天', ckDup.code === 0 && ckDup.data.duplicated === true && ckDup.message === '今天已经打过卡了', JSON.stringify(ckDup));

  const customDate = '2026-09-30';
  const ckCustom = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: dailyId, date: customDate });
  check('POST 自定义日期打卡成功', ckCustom.code === 0, JSON.stringify(ckCustom));
  const ckCustomDup = await call('POST', '/dose-checkins', { pregnancy_id: 'pg-1', plan_id: dailyId, date: customDate });
  check('POST 自定义日期重复打卡文案不再说「今天」', ckCustomDup.code === 0 && ckCustomDup.message === '该日期已经打过卡了', JSON.stringify(ckCustomDup));

  const delBadDate = await call('DELETE', `/dose-checkins?plan_id=${dailyId}&date=2026-02-30`);
  check('DELETE 撤销非法日期被拒（不误删今天）', delBadDate.code === 1001, JSON.stringify(delBadDate));
  const delNope = await call('DELETE', '/dose-checkins?plan_id=no-such-plan');
  check('DELETE 撤销不存在方案被拒', delNope.code === 1001, JSON.stringify(delNope));
  const delCustom = await call('DELETE', `/dose-checkins?plan_id=${dailyId}&date=${customDate}`);
  check('DELETE 按自定义日期撤销成功', delCustom.code === 0 && delCustom.data.date === customDate, JSON.stringify(delCustom));
  const delToday = await call('DELETE', `/dose-checkins?plan_id=${dailyId}`);
  check('DELETE 不传 date 撤销今天成功', delToday.code === 0 && delToday.data.date === today, JSON.stringify(delToday));
  const afterDel = await call('GET', `/dose-today?pregnancy_id=pg-1&date=${today}`);
  const dailyAfter = (afterDel.data.items || []).find((i) => i.id === dailyId);
  check('撤销后今日列表 taken=false', dailyAfter && dailyAfter.taken === false);

  // 病态 weekdays 列表读回归一
  fakeDb.run(
    `INSERT INTO dose_plan (id, pregnancy_id, kind, name, frequency, weekdays, is_enabled, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    ['legacy-wd', 'pg-1', 'supplement', '脏星期', 'weekdays', '[3,1,3,1.5]', 1, today + ' 00:00:00', today + ' 00:00:00']
  );
  const all = await listPlans();
  const legacyWd = all.find((p) => p.id === 'legacy-wd');
  check('GET /dose-plans 读回归一 weekdays（去重/整数/排序）',
    legacyWd && Array.isArray(legacyWd.weekdays) && legacyWd.weekdays.join(',') === '1,3',
    JSON.stringify(legacyWd && legacyWd.weekdays));

  try {
    fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)', ['pg-slots', lmp20, due20]);
    await postPlan({ pregnancy_id: 'pg-slots', name: '分次交互探针', reminder_times: ['08:00'] });
    await require('./_dose_view')({ base, view: PLAN_VIEW, check, today, yesterday });
  } catch (e) {
    check('挂载用药页并走通实际交互', false, e.stack || e.message);
  } finally {
    await new Promise((r) => server.close(r));
  }

  // ================= 5. 前端 utils/dose.ts 行为 =================
  console.log('\n== 5. utils/dose.ts 纯函数 ==');
  let doseUtil = null;
  let doseErr = '';
  try {
    const esbuild = require(path.join(env.REPO, 'frontend', 'node_modules', 'esbuild'));
    const built = esbuild.buildSync({
      entryPoints: [UTIL], bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
    });
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
    doseUtil = mod.exports;
  } catch (e) {
    doseErr = e.message;
  }
  check('utils/dose.ts 可打包为 CJS 执行', !!doseUtil, doseErr);
  if (doseUtil) {
    const stamp = new Date(2026, 2, 15, 7, 5).toISOString().slice(0, 19).replace('T', ' ');
    check('SQLite UTC 时间转换为本地时间', doseUtil.checkinClock(stamp, '2026-03-15') === '07:05');
    check('跨日补记显示真实打卡日期', doseUtil.checkinClock(stamp, '2026-03-14') === '2026-03-15 07:05');
    check('旧打卡时间缺失不猜测', doseUtil.checkinClock(null, '2026-03-15') === '');
    check('分次读屏指明当前时段及动作', doseUtil.doseItemAriaLabel({ name: '示例', checkin_mode: 'per_time', reminder_times: ['08:00', '20:00'] }, { scheduled_time: '20:00', taken: false }).includes('计划 20:00，待服'));
    check('kindLabel 合法种类', doseUtil.kindLabel('medication') === '药品' && doseUtil.kindLabel('supplement') === '营养补充');
    check('kindLabel 未知种类兜底「其它」（不再冒充营养补充）', doseUtil.kindLabel('other') === '其它', doseUtil.kindLabel('other'));
    const nw = doseUtil.normalizeWeekdays ? doseUtil.normalizeWeekdays([3, 1, 3, 1.5, 0, 8, '2', true, '']) : null;
    check('normalizeWeekdays 过滤非法并去重排序', Array.isArray(nw) && nw.join(',') === '1,2,3', JSON.stringify(nw));
    check('weekdaysLabel 输出周一到周日中文', doseUtil.weekdaysLabel && doseUtil.weekdaysLabel([3, 1, 3]) === '周一、周三');
    check('frequencyLabel 每天/隔天', doseUtil.frequencyLabel('daily') === '每天' && doseUtil.frequencyLabel('interval2') === '隔天');
    check('frequencyLabel 每周指定带具体星期', doseUtil.frequencyLabel('weekdays', [1, 3, 5]) === '每周一、周三、周五');
    check('frequencyLabel 每周指定无星期退回每周指定', doseUtil.frequencyLabel('weekdays') === '每周指定');
    check('frequencyLabel 未知频率显示按医嘱（不再冒充每天）', doseUtil.frequencyLabel('monthly') === '按医嘱', doseUtil.frequencyLabel('monthly'));
    check('frequencyLabel 空频率默认每天', doseUtil.frequencyLabel('') === '每天');
    check('doseScheduleText 组合时间/每周/备注',
      typeof doseUtil.doseScheduleText === 'function'
      && doseUtil.doseScheduleText({ reminder_times: ['08:00', '20:00'], frequency: 'weekdays', weekdays: [1, 3], note: '饭后' })
        === '08:00 · 20:00 · 每周一、周三 · 饭后');
    check('doseScheduleText 空提醒时间不留下孤立点',
      typeof doseUtil.doseScheduleText === 'function'
      && doseUtil.doseScheduleText({ reminder_times: [], frequency: 'daily', note: '' }) === '未设置提醒时间');
    check('doseScheduleText 未知频率显示按医嘱',
      typeof doseUtil.doseScheduleText === 'function'
      && doseUtil.doseScheduleText({ reminder_times: ['08:00'], frequency: 'monthly' }) === '08:00 · 按医嘱');
    const ariaTodo = typeof doseUtil.doseItemAriaLabel === 'function' ? doseUtil.doseItemAriaLabel({
      kind: 'medication', kind_label: '药品', name: '优甲乐', dosage: '50μg', reminder_times: ['08:00'], frequency: 'daily', taken: false,
    }) : '';
    const ariaDone = typeof doseUtil.doseItemAriaLabel === 'function' ? doseUtil.doseItemAriaLabel({
      kind: 'supplement', name: '叶酸', reminder_times: ['08:00'], frequency: 'daily', taken: true,
    }) : '';
    check('doseItemAriaLabel 含种类/名称/剂量/待服动作',
      ariaTodo.includes('药品 优甲乐 50μg') && ariaTodo.includes('08:00') && ariaTodo.includes('待服，点击打卡'), ariaTodo);
    check('doseItemAriaLabel 已打卡含撤销动作且未知种类兜底',
      ariaDone.includes('营养补充 叶酸') && ariaDone.includes('已打卡，点击撤销'), ariaDone);
  }

  // ================= 6. DoseTodayCard.vue 静态 + SFC 编译 =================
  console.log('\n== 6. DoseTodayCard.vue 交互/无障碍/样式 ==');
  has(tpl, 'v-if="hasProfile"', '根卡片有档案才显示（不再用 loaded 隐藏整卡）');
  lacks(tpl, 'v-if="loaded"', '根卡片不再用 loaded 隐藏整卡');
  has(tpl, 'aria-labelledby="dose-card-title"', 'section 用 h3 作标题');
  has(tpl, '<h3 id="dose-card-title">', '标题带 id');
  has(tpl, 'class="dose-head-icon" aria-hidden="true"', '装饰图标对读屏隐藏');
  has(tpl, 'role="progressbar"', '进度条有 progressbar 语义');
  has(tpl, ':aria-valuemin="0"', '进度条 aria-valuemin');
  has(tpl, ':aria-valuemax="total"', '进度条 aria-valuemax 按次数');
  has(cardSrc, 'items.value.flatMap(it => it.slots)', '总进度由时段组成');
  has(cardSrc, 'slots.value.filter(s => s.taken).length', '已完成统计逐次而非整项');
  has(tpl, 'v-for="slot in it.slots"', '每个计划时段单独操作');
  has(tpl, 'checkinClock(slot.taken_at, recordDay)', '打卡显示实际时间');
  has(tpl, '<DoseHistory v-if="historyOpen"', '今日卡片接上记录查询');
  has(planViewSrc, 'checkin_mode: form.checkin_mode', '保存用户选择的打卡方式');
  has(tpl, ':aria-valuenow="taken"', '进度条 aria-valuenow');
  has(tpl, 'aria-label="今日用药与补充完成进度"', '进度条有可读 label');
  has(tpl, ':aria-label="`今日已完成 ${taken} / ${total} 次`"', '计数有读屏文案');
  has(tpl, 'role="status"', '加载中有 status 语义');
  has(tpl, '正在读取今日用药', '加载中有可见文案');
  has(tpl, 'v-else-if="loadError"', '错误态优先于空态');
  has(tpl, 'role="alert"', '加载失败有 alert 语义');
  has(tpl, 'class="dose-retry"', '失败态有重试按钮');
  has(tpl, 'type="button" class="dose-retry"', '重试按钮 type=button');
  has(tpl, '@click="load"', '重试按钮真的重新 load');
  has(tpl, 'v-else-if="!items.length"', '空态在错误态之后');
  has(tpl, ':disabled="loading || !!busy[it.id]"', '读取和写入期间禁用打卡防重入');
  has(tpl, ':aria-busy="!!busy[it.id]"', '打卡中 aria-busy');
  has(tpl, ':aria-pressed="slot.taken"', '打卡按钮按时段呈现 aria-pressed');
  has(tpl, ':aria-label="doseItemAriaLabel(it, slot, !!it.unassigned)"', '打卡按钮包含时段与归属动作');
  has(cardSrc, 'dosePlanApi.checkin(id, it.id, recordDay.value, slot.scheduled_time, it.unassigned?.id)', '打卡带上记录日期和计划时段');
  has(cardSrc, 'dosePlanApi.uncheck(id, it.id, recordDay.value, slot.scheduled_time, slot.checkin_id', '撤销核对时段及原记录身份');
  has(cardSrc, 'if (!writing.value) await load()', '写入后回读服务端进度');
  has(tpl, '{{ doseScheduleText(it) }}', '副标题走 doseScheduleText');
  has(tpl, '{{ it.kind_label || kindLabel(it.kind) }}', '种类标签有兜底');

  const script = (/<script[^>]*>([\s\S]*?)<\/script>/.exec(cardSrc) || [])[1] || '';
  has(script, 'hasProfile', '脚本维护 hasProfile（无档案隐藏）');
  has(script, 'let loadSeq = 0', '加载有请求序号');
  has(script, 'if (seq !== loadSeq) return', '过期响应被丢弃');
  check('load 成功分支的过期 guard 在写 items 之前', /if \(seq !== loadSeq\) return\s*\n\s*const raw = res\?\.data\?\.items/.test(script));
  check('toggle 捕获与清理都按同一 seq 生效', /const seq = loadSeq/.test(script) && (script.match(/if \(seq === loadSeq\)/g) || []).length >= 2);
  has(script, 'Array.isArray(raw)', '校验 items 必须是数组');
  has(script, 'throw new Error', '畸形响应走加载失败而非空态');
  has(script, 'onBeforeUnmount', '卸载时作废在途请求');
  has(script, 'const fallback = next ?', '失败文案保留通用兜底');
  has(script, '失败：${reason}', '失败时展示服务端可读原因');
  has(tpl, 'class="dose-item"', '保留打卡按钮结构');
  has(script, 'function toggle(it', '保留 toggle 交互入口');
  lacks(script, 'if (!p || !p.id) {\n    items.value = []\n    loaded.value = false\n    return', '无档案分支不再只清空不重置状态');

  has(style, '.dose-item:focus-visible', '打卡项有焦点环');
  has(style, '.dose-manage:focus-visible', '管理链接有焦点环');
  has(style, '.dose-empty-link:focus-visible', '空态链接有焦点环');
  has(style, '.dose-retry:focus-visible', '重试按钮有焦点环');
  has(style, 'min-height: 44px', '关键链接/按钮/条目触控 ≥44px');
  // 共享样式按选择器逐个查，不拿声明行数冒充命中的按钮数。
  function touchTargets(css) {
    const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g));
    return ['.dose-item', '.dose-manage', '.dose-empty-link', '.dose-retry', '.pending button'].every(selector =>
      rules.some(([, list, body]) => list.split(',').some(s => s.trim() === selector) && /min-height:\s*44px/.test(body)));
  }
  check('时段、管理、空态、重试、撤销旧记录都具备 44px 触控', touchTargets(style));
  check('反例：从共享规则去掉重试按钮就会失败', !touchTargets(style.replaceAll('.dose-retry', '.missing-retry')));
  has(style, 'font-size: 12px', '徽章字号 ≥12px');
  has(style, '@media (prefers-reduced-motion: reduce)', '尊重减少动效');
  has(style, 'overflow-wrap: anywhere', '长备注会换行不撑破卡片');
  has(style, 'font-variant-numeric: tabular-nums', '计数用等宽数字');

  let sfcOk = false;
  let sfcErr = '';
  try {
    const { parse, compileScript, compileTemplate } = require(path.join(env.REPO, 'frontend', 'node_modules', '@vue', 'compiler-sfc'));
    const parsed = parse(cardSrc, { filename: CARD });
    if (parsed.errors.length) throw new Error(parsed.errors.map((e) => String(e)).join('; '));
    const compiled = compileScript(parsed.descriptor, { id: 'dose-card' });
    const templ = compileTemplate({
      source: parsed.descriptor.template.content, filename: CARD, id: 'dose-card',
      compilerOptions: { bindingMetadata: compiled.bindings },
    });
    if (templ.errors.length) throw new Error(templ.errors.map((e) => String(e)).join('; '));
    sfcOk = true;
  } catch (e) {
    sfcErr = e.message;
  }
  check('DoseTodayCard.vue @vue/compiler-sfc parse/compile 通过', sfcOk, sfcErr);

  // 2026-12-30 真机复现：0.0.41 起 App.vue 把档案预取推迟到 Web 访问状态探测之后且不 await，
  // 冷加载 #/dose-plan 时 onMounted(loadPlans) 早于档案就绪直接 return → 永远「还没有方案」。
  // 守：DosePlanView 必须监听 currentPregnancy.id 补拉，不能只靠 onMounted 一次。
  check('DosePlanView 引入 watch', /import\s*\{[^}]*\bwatch\b[^}]*\}\s*from\s*'vue'/.test(planViewSrc));
  check('DosePlanView 监听怀孕档案就绪后补拉方案',
    /watch\(\s*\(\)\s*=>\s*pregnancyStore\.currentPregnancy\?\.id\s*,[\s\S]{0,160}loadPlans\(\)/.test(planViewSrc));

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  if (fail) {
    console.log('失败项：');
    for (const f of failures) console.log('  - ' + f);
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('套件执行异常:', e && (e.stack || e.message));
  process.exit(1);
});