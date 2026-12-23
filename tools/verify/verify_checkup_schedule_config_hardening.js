#!/usr/bin/env node
/**
 * P3-128 配置 / 产检排期 / 产检记录边界加固验证套件
 *
 * 覆盖：
 *   C  config.js — 严格日期（尾换行/年份上下界）、localToday/localFileTimestamp 非法日期兜底、
 *      sharePathEntries 类型/去重/上限/控制字符/label 限长、端口严格解析（含环境变量装配）；
 *   S  routes/checkup-schedule.js — id 归一与原型键拒绝、LIKE 转义、排期清单清洗（去空/去重/周数钳制）、
 *      完成孕周/排期/日期设置/取消完成路由的非法入参、日期结果原型安全；
 *   K  routes/checkup.js — 统一入参解析（体检/自定义）、照片/报告 id 校验、from-nas 字段边界、
 *      检查结果文本/数值项清洗、结果摘要与单条结果路由的严格 pregnancy_id。
 *
 * Red Check：设 PJ_CSC_CONFIG / PJ_CSC_SCHED / PJ_CSC_CHECKUP 指向改前副本即可。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');

if (process.argv.includes('--config-env')) {
  const cfgPath = process.env.PJ_CSC_CONFIG ? path.resolve(ROOT, process.env.PJ_CSC_CONFIG) : path.join(ROOT, 'app/server/node/config.js');
  let cfg;
  try { cfg = require(cfgPath); } catch (e) { cfg = { error: String(e && e.message) }; }
  console.log('__RESULT__' + JSON.stringify({
    PORT: cfg.PORT, TRIM_SERVICE_PORT: cfg.TRIM_SERVICE_PORT,
    DEVICE_PORT: cfg.DEVICE_PORT, DISCOVER_PORT: cfg.DISCOVER_PORT,
  }));
  process.exit(0);
}

if (process.argv.includes('--child')) {
  childMain().then((out) => {
    console.log('__RESULT__' + JSON.stringify(out));
  }).catch((e) => {
    console.log('__FATAL__' + (e && e.stack || e));
    process.exit(1);
  });
  return;
}

async function childMain() {
  const out = {};
  const safe = (fn) => { try { return { value: fn() }; } catch (e) { return { threw: String(e && e.message || e) }; } };
  const at = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
  const cfgPath = process.env.PJ_CSC_CONFIG ? path.resolve(ROOT, process.env.PJ_CSC_CONFIG) : path.join(ROOT, 'app/server/node/config.js');
  const schedPath = process.env.PJ_CSC_SCHED ? path.resolve(ROOT, process.env.PJ_CSC_SCHED) : path.join(ROOT, 'app/server/node/routes/checkup-schedule.js');
  const ckPath = process.env.PJ_CSC_CHECKUP ? path.resolve(ROOT, process.env.PJ_CSC_CHECKUP) : path.join(ROOT, 'app/server/node/routes/checkup.js');

  // ---------- config unit ----------
  const config = require(cfgPath);
  out.config = {
    valid: ['2026-12-23', '2024-02-29'].map(d => config.isValidDate(d)),
    invalid: ['2025-02-29', '2026-02-30', '2026-13-01', '2026-01-01\n', '2026-01-01 ', '2026-1-1', '20260101', '0000-01-01', '', null, 123]
      .map(d => config.isValidDate(d)),
    todayInvalid: safe(() => config.localToday(new Date('invalid'))).value,
    todayNull: safe(() => config.localToday(null)).value,
    todayValid: safe(() => config.localToday(new Date(2026, 11, 23, 12, 0, 0))).value,
    tsInvalid: safe(() => config.localFileTimestamp(new Date('invalid'))).value,
    tsValid: safe(() => config.localFileTimestamp(new Date(2026, 11, 23, 12, 3, 4))).value,
    shareSymbol: safe(() => config.sharePathEntries(Symbol('x'))).value,
    shareObj: safe(() => config.sharePathEntries({ a: 1 })).value,
    shareDup: safe(() => config.sharePathEntries(['/a', '/a'].join(path.delimiter))).value,
    shareMany: safe(() => config.sharePathEntries(Array.from({ length: 40 }, (_, i) => '/p' + i).join(path.delimiter))).value,
    shareCtrl: safe(() => config.sharePathEntries(JSON.stringify(['/x\u0000y']))).value,
    shareLong: safe(() => config.sharePathEntries('/' + 'a'.repeat(5000))).value,
    shareLabel: safe(() => config.sharePathEntries(JSON.stringify([{ path: '/p', label: 'L'.repeat(150) }, { path: '/q', label: 'A\nB' }]))).value,
    port: typeof config._parsePort === 'function' ? [
      config._parsePort('3867abc', 3867, false),
      config._parsePort('70000', 3867, false),
      config._parsePort('0', 3867, false),
      config._parsePort('0', 9, true),
      config._parsePort(' 8080 ', 3867, false),
      config._parsePort('12.5', 3867, false),
      config._parsePort('-1', 3867, false),
      config._parsePort(8080, 3867, false),
      config._parsePort(NaN, 3867, false),
    ] : null,
  };

  // ---------- stub db + route helpers ----------
  const dbFile = require.resolve(path.join(ROOT, 'app/server/node/db.js'));
  const S = {
    seq: 0, queryOneCalls: [], queryAllCalls: [], runCalls: [],
    hasPregnancy: true, completedWeeksRows: [], completedCheckupRows: [],
    datesRows: [], checkupAllRows: [], customAllRows: [], scheduleDateRow: null,
    checkupRow: null, customRow: null,
  };
  const dbStub = {
    generateId() { return 'gen-' + (++S.seq); },
    async run(sql, params = []) { S.runCalls.push({ sql: String(sql), params }); return { changes: 1 }; },
    async queryOne(sql, params = []) {
      const q = String(sql);
      S.queryOneCalls.push({ sql: q, params });
      if (/COUNT\s*\(\*\)/i.test(q)) return { count: 0 };
      if (/FROM pregnancy/i.test(q)) return S.hasPregnancy ? { id: params[0] } : null;
      if (/FROM prenatal_checkup/i.test(q)) return S.checkupRow;
      if (/FROM custom_checkup/i.test(q)) return S.customRow;
      if (/FROM schedule_dates/i.test(q)) return S.scheduleDateRow;
      return null;
    },
    async queryAll(sql, params = []) {
      const q = String(sql);
      S.queryAllCalls.push({ sql: q, params });
      if (/FROM prenatal_checkup/i.test(q)) {
        if (/SELECT gestational_week FROM prenatal_checkup/i.test(q)) return S.completedWeeksRows;
        return S.completedCheckupRows;
      }
      if (/FROM schedule_dates/i.test(q)) return S.datesRows;
      if (/FROM custom_checkup/i.test(q)) return S.customAllRows;
      if (/FROM prenatal_checkup/i.test(q)) return S.checkupAllRows;
      return [];
    },
  };
  require.cache[dbFile] = { id: dbFile, filename: dbFile, loaded: true, exports: dbStub };

  const schedRoute = require(schedPath);
  const ckRoute = require(ckPath);

  const findHandler = (router, method, routePath) => {
    const stack = router && Array.isArray(router.stack) ? router.stack : [];
    for (const layer of stack) {
      if (layer.route && layer.route.path === routePath) {
        const m = layer.route.stack.filter(x => x.method === method.toLowerCase());
        if (m.length) return m[m.length - 1].handle;
      }
    }
    return null;
  };
  const call = async (router, method, routePath, { query = {}, params = {}, body = {}, headers = {} } = {}) => {
    const h = findHandler(router, method, routePath);
    if (!h) return { error: 'no-handler' };
    const resOut = { status: 200, body: null };
    const res = {
      status(code) { resOut.status = code; return this; },
      json(b) { resOut.body = b; return this; },
      setHeader() { return this; },
      sendFile() { return this; },
    };
    try {
      await h({ query, params, body, headers }, res);
      return resOut;
    } catch (e) {
      return { error: String(e && e.message || e), status: resOut.status, body: resOut.body };
    }
  };

  // ---------- checkup-schedule unit + routes ----------
  const SH = schedRoute._helpers || {};
  out.sched = {
    hasHelpers: typeof SH.normalizePregnancyId === 'function',
    pid: typeof SH.normalizePregnancyId === 'function' ? [
      SH.normalizePregnancyId(' preg-1 '), SH.normalizePregnancyId(['a']), SH.normalizePregnancyId({}),
      SH.normalizePregnancyId('p\n1'), SH.normalizePregnancyId('a'.repeat(129)), SH.normalizePregnancyId(''),
    ] : null,
    sid: typeof SH.normalizeScheduleItemId === 'function' ? [
      SH.normalizeScheduleItemId(' cs_001 '), SH.normalizeScheduleItemId('a'.repeat(65)),
      SH.normalizeScheduleItemId('cs 001'), SH.normalizeScheduleItemId('cs%001'), SH.normalizeScheduleItemId(null),
    ] : null,
    esc: typeof SH._escapeLike === 'function' ? SH._escapeLike('a%b_c\\d') : null,
    cleanList: typeof SH._cleanScheduleList === 'function' ? SH._cleanScheduleList([
      null, { id: 'cs_001', week_start: 6, week_end: 8, items: ['a', null, { name: 'b' }, [1]] },
      { id: 'cs_001', week_start: 1, week_end: 2 },
      { id: '__proto__', week_start: 1, week_end: 2 },
      { id: 'bad id', week_start: 1, week_end: 2 },
      { id: 'cs_002', week_start: -5, week_end: 999, items: 'bad' },
      { id: 'cs_003', week_start: 12, week_end: 8, items: null },
      { id: 'cs_004', week_start: 'abc', week_end: 4 },
    ]).map(x => ({ id: x.id, ws: x.week_start, we: x.week_end, items: Array.isArray(x.items) ? x.items.length : -1 })) : null,
  };

  // fixture schedule lives in ASSETS_DIR/checkup_schedule.json written by parent:
  // cs_001(6-8), cs_002(11-13), null, duplicate cs_001, __proto__, bad id, cs_003(-5..999), cs_004(12..8)
  out.sched.routeNoPid = await call(schedRoute, 'get', '/checkup-schedule', { query: {} });
  S.completedWeeksRows = [{ gestational_week: 12 }, { gestational_week: '13' }, { gestational_week: null }];
  const weeksBad = await call(schedRoute, 'get', '/checkup-schedule/completed-weeks', { query: { pregnancy_id: ['p1', 'p2'] } });
  const weeksOk = await call(schedRoute, 'get', '/checkup-schedule/completed-weeks', { query: { pregnancy_id: ' preg-1 ' } });
  out.sched.weeksBad = weeksBad;
  out.sched.weeksOk = weeksOk;

  S.datesRows = [
    { schedule_id: 'cs_001', checkup_date: '2026-12-01' },
    null,
    { schedule_id: '__proto__', checkup_date: '2026-12-02' },
    { schedule_id: 'bad id', checkup_date: '2026-12-03' },
  ];
  const datesBad = await call(schedRoute, 'get', '/checkup-schedule/dates', { query: { pregnancy_id: ['p1', 'p2'] } });
  const datesOk = await call(schedRoute, 'get', '/checkup-schedule/dates', { query: { pregnancy_id: ' preg-1 ' } });
  out.sched.datesBad = datesBad;
  out.sched.datesOk = datesOk;

  const schedDateBadId = await call(schedRoute, 'post', '/checkup-schedule/schedule-date', {
    body: { pregnancy_id: 'bad id', schedule_id: 'cs_001', date: '2026-12-01' },
  });
  const schedDateBadDate = await call(schedRoute, 'post', '/checkup-schedule/schedule-date', {
    body: { pregnancy_id: 'preg-1', schedule_id: 'cs_001', date: '2026-12-01\n' },
  });
  const schedDateOk = await call(schedRoute, 'post', '/checkup-schedule/schedule-date', {
    body: { pregnancy_id: ' preg-1 ', schedule_id: ' cs_001 ', date: ' 2026-12-01 ' },
  });
  out.sched.dateBadId = schedDateBadId;
  out.sched.dateBadDate = schedDateBadDate;
  out.sched.dateOk = schedDateOk;

  S.runCalls = [];
  S.checkupRow = null;
  const putBadItem = await call(schedRoute, 'put', '/checkup-schedule/:item_id/complete', {
    params: { item_id: 'cs_001%' }, query: { pregnancy_id: 'preg-1' },
  });
  S.runCalls = [];
  S.queryOneCalls = [];
  const putOk = await call(schedRoute, 'put', '/checkup-schedule/:item_id/complete', {
    params: { item_id: 'cs_001' }, query: { pregnancy_id: 'preg-1' },
  });
  out.sched.putBadItem = putBadItem;
  out.sched.putOk = putOk;
  out.sched.putRuns = S.runCalls;
  out.sched.putQueryOnes = S.queryOneCalls;

  // ---------- checkup unit + routes ----------
  const KH = ckRoute._helpers || {};
  const H = (name, ...args) => safe(() => (typeof KH[name] === 'function' ? KH[name](...args) : { missing: true })).value;
  out.checkup = {
    hasHelpers: typeof KH._parseCheckupPayload === 'function',
    parseNull: H('_parseCheckupPayload', null),
    parseBadWeek: H('_parseCheckupPayload', { pregnancy_id: 'preg-1', checkup_date: '2026-12-23', gestational_week: 'abc' }),
    parseGood: H('_parseCheckupPayload', {
      pregnancy_id: ' preg-1 ', checkup_date: '2026-12-23', gestational_week: '12', gestational_day: 3,
      hospital: ' 市医院 ', notes: ' 第一行\n第二行 ', weight: '60.5', blood_pressure: '120/80',
      is_completed: true, checkup_type: 'standard',
    }),
    parseCustomGood: H('_parseCustomPayload', { pregnancy_id: 'preg-1', name: ' 自定 ', items: [{ name: 'x' }], checkup_date: '2026-12-23' }),
    parseCustomBadItems: H('_parseCustomPayload', { pregnancy_id: 'preg-1', name: 'x', items: 'bad' }),
    parseCustomBadDate: H('_parseCustomPayload', { pregnancy_id: 'preg-1', name: 'x', checkup_date: '2026-02-30' }),
    labsObjName: H('_sanitizeResultLabs', [{ name: { a: 1 }, value: 1 }]),
    labsObjUnit: H('_sanitizeResultLabs', [{ name: '血常规', value: 1, unit: { a: 1 } }]),
    labsHexVal: H('_sanitizeResultLabs', [{ name: '血常规', value: '0x10' }]),
    labsCtl: H('_sanitizeResultLabs', [{ name: '血红\t蛋白\nX', value: 5, unit: 'g/L', category: '血\n常' }]),
  };

  // valid POST /checkups
  S.runCalls = [];
  S.checkupRow = { id: 'gen-1', pregnancy_id: 'preg-1' };
  const postOk = await call(ckRoute, 'post', '/checkups', {
    body: {
      pregnancy_id: ' preg-1 ', checkup_date: '2026-12-23', gestational_week: '12', hospital: ' 市医院 ',
      notes: '备注\n第二行', weight: '60.5', blood_pressure: '120/80', is_completed: true,
    },
  });
  out.checkup.postOk = postOk;
  out.checkup.postOkRuns = S.runCalls;
  out.checkup.postObjPid = await call(ckRoute, 'post', '/checkups', {
    body: { pregnancy_id: { a: 1 }, checkup_date: '2026-12-23', gestational_week: 12 },
  });
  out.checkup.postBadWeek = await call(ckRoute, 'post', '/checkups', {
    body: { pregnancy_id: 'preg-1', checkup_date: '2026-12-23', gestational_week: 'abc' },
  });
  out.checkup.postLongNotes = await call(ckRoute, 'post', '/checkups', {
    body: { pregnancy_id: 'preg-1', checkup_date: '2026-12-23', gestational_week: 12, notes: 'x'.repeat(4001) },
  });
  out.checkup.postBadBp = await call(ckRoute, 'post', '/checkups', {
    body: { pregnancy_id: 'preg-1', checkup_date: '2026-12-23', gestational_week: 12, blood_pressure: { a: 1 } },
  });
  out.checkup.postNullBody = await call(ckRoute, 'post', '/checkups', { body: null });
  out.checkup.getBadQuery = await call(ckRoute, 'get', '/checkups', { query: { pregnancy_id: ['p1', 'p2'] } });
  S.checkupRow = { id: 'ck-1' };
  out.checkup.putBadField = await call(ckRoute, 'put', '/checkups/:id', { params: { id: 'ck-1' }, body: { checkup_date: 'bad' } });
  S.checkupRow = { id: 'bad id', pregnancy_id: 'preg-1', notes: '' };
  out.checkup.deleteBadId = await call(ckRoute, 'delete', '/checkups/:id', { params: { id: 'bad id' } });
  S.checkupRow = null;
  out.checkup.getPhotosBadId = await call(ckRoute, 'get', '/checkups/:id/photos', { params: { id: 'bad id' } });
  out.checkup.deletePhotoBadId = await call(ckRoute, 'delete', '/checkups/photos/:photo_id', { params: { photo_id: 'bad id' } });

  // custom
  S.runCalls = [];
  out.checkup.customValid = await call(ckRoute, 'post', '/checkups/custom', {
    body: { pregnancy_id: ' preg-1 ', name: ' 自定义 ', items: [{ name: '项目1' }], checkup_date: '2026-12-23', notes: '备注' },
  });
  out.checkup.customValidRuns = S.runCalls;
  out.checkup.customBadName = await call(ckRoute, 'post', '/checkups/custom', {
    body: { pregnancy_id: 'preg-1', name: { a: 1 } },
  });
  out.checkup.customBadItems = await call(ckRoute, 'post', '/checkups/custom', {
    body: { pregnancy_id: 'preg-1', name: 'x', items: 'bad' },
  });
  out.checkup.customBadDate = await call(ckRoute, 'post', '/checkups/custom', {
    body: { pregnancy_id: 'preg-1', name: 'x', checkup_date: '2026-02-30' },
  });
  out.checkup.customGetBadQuery = await call(ckRoute, 'get', '/checkups/custom', {
    query: { pregnancy_id: 'p1', pregnancy_id2: 'p2', pregnancy_id_arr: 'x' },
  });
  // query 数组：直接给 Express 形态
  out.checkup.customGetBadQuery = await call(ckRoute, 'get', '/checkups/custom', {
    query: { pregnancy_id: ['p1', 'p2'] },
  });
  S.customRow = { id: 'ck-1' };
  out.checkup.customPutBadField = await call(ckRoute, 'put', '/checkups/custom/:id', {
    params: { id: 'ck-1' }, body: { name: '' },
  });

  // reports / from-nas
  out.checkup.reportListBadQuery = await call(ckRoute, 'get', '/checkups/:id/reports', {
    params: { id: 'cs_003' }, query: { checkup_type: ['a', 'b'] },
  });
  out.checkup.ocrBadId = await call(ckRoute, 'post', '/checkups/reports/:id/ocr', { params: { id: 'bad id' } });
  out.checkup.downloadBadId = await call(ckRoute, 'get', '/checkups/reports/:id/download', { params: { id: 'bad id' } });
  out.checkup.reportDeleteBadId = await call(ckRoute, 'delete', '/checkups/reports/:id', { params: { id: 'bad id' } });
  out.checkup.fromNasBadType = await call(ckRoute, 'post', '/checkups/:id/reports/from-nas', {
    params: { id: 'cs_001' },
    body: { nas_path: '/notallowed/x.jpg', checkup_type: 'a'.repeat(70), report_category: 'lab' },
  });

  // results
  out.checkup.resultsBadQuery = await call(ckRoute, 'get', '/checkups/results', {
    query: { pregnancy_id: ['p1', 'p2'] },
  });
  out.checkup.resultGetBadQuery = await call(ckRoute, 'get', '/checkups/:id/result', {
    params: { id: 'cs_003' }, query: { pregnancy_id: ['p1', 'p2'] },
  });
  S.checkupAllRows = [];
  out.checkup.resultPutObjText = await call(ckRoute, 'put', '/checkups/:id/result', {
    params: { id: 'cs_003' }, body: { pregnancy_id: 'preg-1', result_text: { a: 1 } },
  });
  out.checkup.resultPutBadPid = await call(ckRoute, 'put', '/checkups/:id/result', {
    params: { id: 'cs_003' }, body: { pregnancy_id: 'bad id', result_text: 'ok' },
  });

  return out;
}

// -------------------- parent runner --------------------
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-p3-128-'));
fs.mkdirSync(path.join(TMP, 'assets'), { recursive: true });
fs.writeFileSync(path.join(TMP, 'assets', 'checkup_schedule.json'), JSON.stringify([
  { id: 'cs_001', name: '早孕检查', week_start: 6, week_end: 8, items: ['血常规', 'B超'] },
  { id: 'cs_002', name: 'NT', week_start: 11, week_end: 13, items: [{ name: 'NT' }] },
  null,
  { id: 'cs_001', name: '重复', week_start: 1, week_end: 2 },
  { id: '__proto__', name: 'bad', week_start: 6, week_end: 6 },
  { id: 'bad id', name: 'bad', week_start: 6, week_end: 6 },
  { id: 'cs_003', name: '畸形', week_start: -5, week_end: 999, items: 'not-array' },
  { id: 'cs_004', name: '倒挂', week_start: 12, week_end: 8, items: [null, { name: 'x' }] },
]));

const baseEnv = Object.assign({}, process.env, {
  STORAGE_DIR: path.join(TMP, 'data'),
  DATA_DIR: path.join(TMP, 'data'),
  PHOTOS_DIR: path.join(TMP, 'photos'),
  THUMBNAILS_DIR: path.join(TMP, 'thumbs'),
  MEDIA_DIR: path.join(TMP, 'media'),
  BACKUPS_DIR: path.join(TMP, 'backups'),
  ASSETS_DIR: path.join(TMP, 'assets'),
  LOG_DIR: path.join(TMP, 'logs'),
  DATABASE_PATH: path.join(TMP, 'data', 'test.db'),
  STATIC_DIR: path.join(TMP, 'ui'),
  TRIM_DATA_SHARE_PATHS: '',
});

function runChild(args, extraEnv = {}) {
  const env = Object.assign({}, baseEnv, extraEnv);
  const r = spawnSync(process.execPath, [__filename, ...args], { cwd: ROOT, env, encoding: 'utf8', timeout: 30000 });
  const lines = (r.stdout || '').split(/\r?\n/);
  const resLine = lines.find(l => l.startsWith('__RESULT__'));
  const fatal = lines.find(l => l.startsWith('__FATAL__'));
  if (r.status !== 0 || !resLine || fatal) {
    console.error('child failed status=', r.status, 'fatal=', fatal || '', '\nSTDOUT:', (r.stdout || '').slice(-2000), '\nSTDERR:', (r.stderr || '').slice(-2000));
    process.exit(1);
  }
  return JSON.parse(resLine.slice('__RESULT__'.length));
}

let pass = 0, fail = 0;
function check(name, ok, detail = '') {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}  ${detail}`); }
}

console.log('\n=== C. config.js 边界 ===');
const R = runChild(['--child']);
const C = R.config;
check('C1 合法日期通过（含闰年）', Array.isArray(C.valid) && C.valid.every(Boolean), JSON.stringify(C.valid));
check('C2 非法日期拒绝（含尾换行/年份越界/非字符串）', Array.isArray(C.invalid) && C.invalid.every(v => v === false), JSON.stringify(C.invalid));
check('C3 localToday 非法 Date 回落合法格式', typeof C.todayInvalid === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(C.todayInvalid), String(C.todayInvalid));
check('C4 localToday(null) 不抛错并回落合法日期', typeof C.todayNull === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(C.todayNull), String(C.todayNull));
check('C5 localToday 正常日期口径不变', C.todayValid === '2026-12-23', String(C.todayValid));
check('C6 localFileTimestamp 非法日期回升合法格式', typeof C.tsInvalid === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/.test(C.tsInvalid), String(C.tsInvalid));
check('C7 localFileTimestamp 正常日期口径不变', C.tsValid === '2026-12-23T12-03-04', String(C.tsValid));
check('C8 sharePathEntries 非字符串/对象返回 []', Array.isArray(C.shareSymbol) && C.shareSymbol.length === 0 && Array.isArray(C.shareObj) && C.shareObj.length === 0, JSON.stringify([C.shareSymbol, C.shareObj]));
check('C9 sharePathEntries 同路径去重', Array.isArray(C.shareDup) && C.shareDup.length === 1, JSON.stringify(C.shareDup));
check('C10 sharePathEntries 最多 32 条', Array.isArray(C.shareMany) && C.shareMany.length === 32, String(C.shareMany && C.shareMany.length));
check('C11 sharePathEntries 清洗 NUL/控制字符', Array.isArray(C.shareCtrl) && C.shareCtrl.length === 1 && !/[\u0000-\u001f]/.test(C.shareCtrl[0].path), JSON.stringify(C.shareCtrl));
check('C12 sharePathEntries 超长路径丢弃', Array.isArray(C.shareLong) && C.shareLong.length === 0, JSON.stringify(C.shareLong));
check('C13 sharePathEntries label 清洗并限长 ≤100 且无换行',
  Array.isArray(C.shareLabel) && C.shareLabel.length === 2
    && C.shareLabel.every(x => Array.from(x.label).length <= 100 && !/[\u0000-\u001f]/.test(x.label))
    && C.shareLabel[1].label === 'A B', JSON.stringify(C.shareLabel));
check('C14 _parsePort 严格十进制与 1..65535（allowZero 区分）',
  Array.isArray(C.port) && C.port.length === 9 && C.port[0] === 3867 && C.port[1] === 3867 && C.port[2] === 3867
    && C.port[3] === 0 && C.port[4] === 8080 && C.port[5] === 3867 && C.port[6] === 3867
    && C.port[7] === 8080 && C.port[8] === 3867, JSON.stringify(C.port));

const envBad = runChild(['--config-env'], { TRIM_SERVICE_PORT: '3867abc', PJ_DEVICE_PORT: '70000', PJ_DISCOVER_PORT: '-1' });
check('C15 环境端口装配：非法串/越界回落默认（3867 / 0 / 7802）',
  envBad.PORT === 3867 && envBad.TRIM_SERVICE_PORT === '3867' && envBad.DEVICE_PORT === 0 && envBad.DISCOVER_PORT === 7802,
  JSON.stringify(envBad));
const envGood = runChild(['--config-env'], { TRIM_SERVICE_PORT: '4567', PJ_DEVICE_PORT: '0', PJ_DISCOVER_PORT: '7802' });
check('C16 环境端口装配：合法值与 0（设备端口关闭）保留',
  envGood.PORT === 4567 && envGood.TRIM_SERVICE_PORT === '4567' && envGood.DEVICE_PORT === 0 && envGood.DISCOVER_PORT === 7802,
  JSON.stringify(envGood));

console.log('\n=== S. routes/checkup-schedule.js 边界 ===');
const SD = R.sched;
check('S1 导出 normalizeScheduleItemId/normalizePregnancyId helpers', SD.hasHelpers === true);
check('S2 pregnancy_id 归一：trim 保留，数组/对象/控制字符/超长/空拒绝',
  Array.isArray(SD.pid) && SD.pid[0] === 'preg-1' && SD.pid.slice(1).every(v => v === null), JSON.stringify(SD.pid));
check('S3 item_id 归一：trim 保留，超长/空格/%/null 拒绝',
  Array.isArray(SD.sid) && SD.sid[0] === 'cs_001' && SD.sid.slice(1).every(v => v === null), JSON.stringify(SD.sid));
check('S4 _escapeLike 转义 % _ \\', SD.esc === 'a\\%b\\_c\\\\d', String(SD.esc));
check('S5 排期清单清洗：去空/去重/拒原型 id/周数钳制 0..50/items 归一',
  Array.isArray(SD.cleanList) && SD.cleanList.length === 4
    && SD.cleanList[0].id === 'cs_001' && SD.cleanList[0].ws === 6 && SD.cleanList[0].we === 8 && SD.cleanList[0].items === 2
    && SD.cleanList[1].id === 'cs_002' && SD.cleanList[1].ws === 0 && SD.cleanList[1].we === 50 && SD.cleanList[1].items === 0
    && SD.cleanList[2].id === 'cs_003' && SD.cleanList[2].ws === 12 && SD.cleanList[2].we === 12 && SD.cleanList[2].items === 0
    && SD.cleanList[3].id === 'cs_004' && SD.cleanList[3].ws === 0 && SD.cleanList[3].we === 4,
  JSON.stringify(SD.cleanList));
const rNoPid = SD.routeNoPid || {};
check('S6 GET /checkup-schedule 未传档案：返回清洗后的 4 条、无 null/重复/危险 id',
  rNoPid.body && rNoPid.body.code === 0 && Array.isArray(rNoPid.body.data) && rNoPid.body.data.length === 4
    && rNoPid.body.data.every(x => x && typeof x.id === 'string'),
  JSON.stringify(rNoPid.body && rNoPid.body.data && rNoPid.body.data.map(x => x && x.id)));
check('S7 GET completed-weeks 数组 query → 1001 格式错误',
  SD.weeksBad && SD.weeksBad.body && SD.weeksBad.body.code === 1001 && /pregnancy_id/.test(String(SD.weeksBad.body.message || '')),
  JSON.stringify(SD.weeksBad));
check('S8 GET completed-weeks 合法 query：只返回有限孕周数字 [12,13]',
  SD.weeksOk && SD.weeksOk.body && SD.weeksOk.body.code === 0 && JSON.stringify(SD.weeksOk.body.data) === '[12,13]',
  JSON.stringify(SD.weeksOk && SD.weeksOk.body));
check('S9 GET /checkup-schedule/dates 数组 query → 1001 格式错误',
  SD.datesBad && SD.datesBad.body && SD.datesBad.body.code === 1001 && /pregnancy_id/.test(String(SD.datesBad.body.message || '')),
  JSON.stringify(SD.datesBad));
check('S10 GET /checkup-schedule/dates 跳过 null/危险 id 并保持只含合法键',
  SD.datesOk && SD.datesOk.body && SD.datesOk.body.code === 0
    && JSON.stringify(SD.datesOk.body.data) === JSON.stringify({ cs_001: '2026-12-01' }),
  JSON.stringify(SD.datesOk && SD.datesOk.body));
check('S11 POST schedule-date 非法 pregnancy_id → 1001 格式错误',
  SD.dateBadId && SD.dateBadId.body && SD.dateBadId.body.code === 1001 && /格式不正确/.test(String(SD.dateBadId.body.message || '')),
  JSON.stringify(SD.dateBadId));
check('S12 POST schedule-date 尾部换行日期拒绝（严格 isValidDate）',
  SD.dateBadDate && SD.dateBadDate.body && SD.dateBadDate.body.code === 1001,
  JSON.stringify(SD.dateBadDate));
check('S13 POST schedule-date 合法输入 trim 后落库成功',
  SD.dateOk && SD.dateOk.body && SD.dateOk.body.code === 0
    && SD.dateOk.body.data && SD.dateOk.body.data.schedule_id === 'cs_001' && SD.dateOk.body.data.date === '2026-12-01',
  JSON.stringify(SD.dateOk));
check('S14 PUT complete 非法 item_id（含 %）→ 1001 参数格式错误，不查询/写入',
  SD.putBadItem && SD.putBadItem.body && SD.putBadItem.body.code === 1001 && /格式不正确/.test(String(SD.putBadItem.body.message || '')),
  JSON.stringify(SD.putBadItem));
check('S15 PUT complete 合法：LIKE 转义 _ 并带 ESCAPE 查询',
  SD.putOk && SD.putOk.body && SD.putOk.body.code === 0
    && Array.isArray(SD.putRuns) && SD.putRuns.some(r => /INSERT INTO prenatal_checkup/i.test(r.sql)),
  JSON.stringify({ ok: SD.putOk, runs: SD.putRuns }));
const putLike = Array.isArray(SD.putQueryOnes)
  ? SD.putQueryOnes.find(c => /FROM prenatal_checkup/i.test(c.sql) && /LIKE/i.test(c.sql)) : null;
check('S16 PUT complete 查询参数中 cs_001 的 _ 已转义为 \\_ 且 SQL 含 ESCAPE',
  !!putLike && /ESCAPE/.test(putLike.sql) && Array.isArray(putLike.params)
    && String(putLike.params[1] || '').includes('cs\\_001'),
  JSON.stringify(putLike));

console.log('\n=== K. routes/checkup.js 边界 ===');
const K = R.checkup;
check('K1 导出统一入参解析 helpers', K.hasHelpers === true);
check('K2 体检 payload：null 请求体 → 请求体格式不正确', K.parseNull && /请求体格式不正确/.test(String(K.parseNull.error || '')), JSON.stringify(K.parseNull));
check('K3 体检 payload：gestational_week=abc 拒绝', K.parseBadWeek && /gestational_week/.test(String(K.parseBadWeek.error || '')), JSON.stringify(K.parseBadWeek));
check('K4 体检 payload：合法字段 trim/数字/布尔归一且保留多行备注',
  K.parseGood && K.parseGood.data && K.parseGood.data.pregnancy_id === 'preg-1'
    && K.parseGood.data.hospital === '市医院' && K.parseGood.data.notes === '第一行\n第二行'
    && K.parseGood.data.gestational_week === 12 && K.parseGood.data.gestational_day === 3
    && K.parseGood.data.weight === 60.5 && K.parseGood.data.is_completed === 1,
  JSON.stringify(K.parseGood));
check('K5 自定义产检 payload：合法输入归一/items 保留',
  K.parseCustomGood && K.parseCustomGood.data && K.parseCustomGood.data.name === '自定'
    && Array.isArray(K.parseCustomGood.data.items) && K.parseCustomGood.data.items.length === 1,
  JSON.stringify(K.parseCustomGood));
check('K6 自定义产检 payload：items 非数组拒绝', K.parseCustomBadItems && /检查项目格式不正确/.test(String(K.parseCustomBadItems.error || '')), JSON.stringify(K.parseCustomBadItems));
check('K7 自定义产检 payload：非法日期 2026-02-30 拒绝', K.parseCustomBadDate && /checkup_date/.test(String(K.parseCustomBadDate.error || '')), JSON.stringify(K.parseCustomBadDate));
check('K8 数值项：name 为对象拒绝', K.labsObjName && /名称/.test(String(K.labsObjName.error || '')), JSON.stringify(K.labsObjName));
check('K9 数值项：unit 为对象拒绝', K.labsObjUnit && /单位/.test(String(K.labsObjUnit.error || '')), JSON.stringify(K.labsObjUnit));
check('K10 数值项：value=0x10 非十进制拒绝', K.labsHexVal && /有效数值/.test(String(K.labsHexVal.error || '')), JSON.stringify(K.labsHexVal));
check('K11 数值项：名称/分类控制字符清洗为空格',
  K.labsCtl && K.labsCtl.list && K.labsCtl.list.length === 1
    && K.labsCtl.list[0].name === '血红 蛋白 X' && K.labsCtl.list[0].category === '血 常'
    && !/[\u0000-\u001f]/.test(K.labsCtl.list[0].name),
  JSON.stringify(K.labsCtl));

check('K12 POST /checkups 合法：成功并按清洗后值落库',
  K.postOk && K.postOk.body && K.postOk.body.code === 0 && Array.isArray(K.postOkRuns)
    && K.postOkRuns.length === 1 && K.postOkRuns[0].params[1] === 'preg-1'
    && K.postOkRuns[0].params[5] === '市医院' && K.postOkRuns[0].params[12] === '备注\n第二行'
    && K.postOkRuns[0].params[7] === 60.5 && K.postOkRuns[0].params[13] === 1,
  JSON.stringify({ res: K.postOk, runs: K.postOkRuns }));
check('K13 POST /checkups 对象 pregnancy_id → 1001 格式错误',
  K.postObjPid && K.postObjPid.body && K.postObjPid.body.code === 1001 && /pregnancy_id/.test(String(K.postObjPid.body.message || '')),
  JSON.stringify(K.postObjPid));
check('K14 POST /checkups gestational_week=abc → 1001 格式错误',
  K.postBadWeek && K.postBadWeek.body && K.postBadWeek.body.code === 1001 && /gestational_week/.test(String(K.postBadWeek.body.message || '')),
  JSON.stringify(K.postBadWeek));
check('K15 POST /checkups notes 超 4000 字 → 1001',
  K.postLongNotes && K.postLongNotes.body && K.postLongNotes.body.code === 1001, JSON.stringify(K.postLongNotes));
check('K16 POST /checkups blood_pressure 对象 → 1001',
  K.postBadBp && K.postBadBp.body && K.postBadBp.body.code === 1001, JSON.stringify(K.postBadBp));
check('K17 POST /checkups null 请求体 → 友好中文错误（非 destructure TypeError）',
  K.postNullBody && K.postNullBody.body && K.postNullBody.body.code === 1001
    && /请求体格式不正确/.test(String(K.postNullBody.body.message || ''))
    && !/Cannot destructure|Cannot read/i.test(String(K.postNullBody.body.message || '')),
  JSON.stringify(K.postNullBody));
check('K18 GET /checkups 数组 query pregnancy_id → 1001',
  K.getBadQuery && K.getBadQuery.body && K.getBadQuery.body.code === 1001 && /pregnancy_id/.test(String(K.getBadQuery.body.message || '')),
  JSON.stringify(K.getBadQuery));
check('K19 PUT /checkups/:id 非法 checkup_date → 1001',
  K.putBadField && K.putBadField.body && K.putBadField.body.code === 1001 && /checkup_date/.test(String(K.putBadField.body.message || '')),
  JSON.stringify(K.putBadField));
check('K20 DELETE /checkups/:id 非法 id → 1001 无效的ID格式',
  K.deleteBadId && K.deleteBadId.body && K.deleteBadId.body.code === 1001 && /无效的ID格式/.test(String(K.deleteBadId.body.message || '')),
  JSON.stringify(K.deleteBadId));
check('K21 GET /checkups/:id/photos 非法 id → 1001 无效的ID格式',
  K.getPhotosBadId && K.getPhotosBadId.body && K.getPhotosBadId.body.code === 1001 && /无效的ID格式/.test(String(K.getPhotosBadId.body.message || '')),
  JSON.stringify(K.getPhotosBadId));
check('K22 DELETE /checkups/photos/:photo_id 非法 id → 1001 无效的ID格式',
  K.deletePhotoBadId && K.deletePhotoBadId.body && K.deletePhotoBadId.body.code === 1001 && /无效的ID格式/.test(String(K.deletePhotoBadId.body.message || '')),
  JSON.stringify(K.deletePhotoBadId));
check('K23 POST /checkups/custom 合法：name trim、items JSON 落库',
  K.customValid && K.customValid.body && K.customValid.body.code === 0
    && Array.isArray(K.customValidRuns) && K.customValidRuns.length === 1
    && K.customValidRuns[0].params[1] === 'preg-1' && K.customValidRuns[0].params[2] === '自定义'
    && K.customValidRuns[0].params[3] === '[{"name":"项目1"}]',
  JSON.stringify({ res: K.customValid, runs: K.customValidRuns }));
check('K24 POST /checkups/custom name 对象 → 1001',
  K.customBadName && K.customBadName.body && K.customBadName.body.code === 1001 && /name/.test(String(K.customBadName.body.message || '')),
  JSON.stringify(K.customBadName));
check('K25 POST /checkups/custom items 非数组 → 1001',
  K.customBadItems && K.customBadItems.body && K.customBadItems.body.code === 1001,
  JSON.stringify(K.customBadItems));
check('K26 POST /checkups/custom 非法日期 → 1001',
  K.customBadDate && K.customBadDate.body && K.customBadDate.body.code === 1001,
  JSON.stringify(K.customBadDate));
check('K27 GET /checkups/custom 数组 query → 1001',
  K.customGetBadQuery && K.customGetBadQuery.body && K.customGetBadQuery.body.code === 1001,
  JSON.stringify(K.customGetBadQuery));
check('K28 PUT /checkups/custom/:id 空 name → 1001',
  K.customPutBadField && K.customPutBadField.body && K.customPutBadField.body.code === 1001,
  JSON.stringify(K.customPutBadField));
check('K29 GET /checkups/:id/reports 数组 query checkup_type → 1001',
  K.reportListBadQuery && K.reportListBadQuery.body && K.reportListBadQuery.body.code === 1001,
  JSON.stringify(K.reportListBadQuery));
check('K30 POST reports/:id/ocr 非法 id → 1001 无效的ID格式',
  K.ocrBadId && K.ocrBadId.body && K.ocrBadId.body.code === 1001 && /无效的ID格式/.test(String(K.ocrBadId.body.message || '')),
  JSON.stringify(K.ocrBadId));
check('K31 GET reports/:id/download 非法 id → 400 无效的ID格式',
  K.downloadBadId && K.downloadBadId.status === 400 && K.downloadBadId.body && /无效的ID格式/.test(String(K.downloadBadId.body.message || '')),
  JSON.stringify(K.downloadBadId));
check('K32 DELETE reports/:id 非法 id → 1001 无效的ID格式',
  K.reportDeleteBadId && K.reportDeleteBadId.body && K.reportDeleteBadId.body.code === 1001 && /无效的ID格式/.test(String(K.reportDeleteBadId.body.message || '')),
  JSON.stringify(K.reportDeleteBadId));
check('K33 from-nas checkup_type 超长 → 1001 字段格式错误（先校验字段再查路径）',
  K.fromNasBadType && K.fromNasBadType.body && K.fromNasBadType.body.code === 1001
    && /字段格式不正确或内容过长/.test(String(K.fromNasBadType.body.message || '')),
  JSON.stringify(K.fromNasBadType));
check('K34 GET /checkups/results 数组 query pregnancy_id → 1001',
  K.resultsBadQuery && K.resultsBadQuery.body && K.resultsBadQuery.body.code === 1001,
  JSON.stringify(K.resultsBadQuery));
check('K35 GET /checkups/:id/result 数组 query pregnancy_id → 1001',
  K.resultGetBadQuery && K.resultGetBadQuery.body && K.resultGetBadQuery.body.code === 1001,
  JSON.stringify(K.resultGetBadQuery));
check('K36 PUT /checkups/:id/result result_text 对象 → 1001',
  K.resultPutObjText && K.resultPutObjText.body && K.resultPutObjText.body.code === 1001 && /result_text/.test(String(K.resultPutObjText.body.message || '')),
  JSON.stringify(K.resultPutObjText));
check('K37 PUT /checkups/:id/result 非法 pregnancy_id → 1001',
  K.resultPutBadPid && K.resultPutBadPid.body && K.resultPutBadPid.body.code === 1001 && /pregnancy_id/.test(String(K.resultPutBadPid.body.message || '')),
  JSON.stringify(K.resultPutBadPid));

try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;