#!/usr/bin/env node
/**
 * 月子（产后 42 天）后端/日期口径加固核查（P3-116）
 *
 * 覆盖：
 *   · routes/postpartum.js 真实 HTTP（express + 内存 sql.js 假库）：
 *     严格数值解析拒绝 bool/数组/空白/十六进制/科学计数；备注只收文本；
 *     空对象不再插入全 NULL 幽灵记录；库里坏分娩日期不再写记录/倒计时不再出 NaN；
 *     分娩日期不得早于末次月经；pregnancy_id 类型校验；6 条路由错误响应不再透传 e.message；
 *   · utils/postpartum.ts 经 esbuild 打包执行：
 *     严格日历日期（拒 2/30、4/31、平年 2/29、0099 年回卷、前缀匹配带时间/后缀）；
 *     postpartumDaysLeft 拒 NaN/Infinity，未分娩日不显示超过 42 天；
 *   · docs/postpartum.md 口径同步。
 *
 * 支持环境变量指反例副本做 Red / Break：
 *   PJ_POSTPARTUM_ROUTE / PJ_POSTPARTUM_UTIL
 * 用法：node tools/verify/verify_postpartum_hardening.js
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

const ROUTE = pick('PJ_POSTPARTUM_ROUTE', 'app', 'server', 'node', 'routes', 'postpartum.js');
const UTIL = pick('PJ_POSTPARTUM_UTIL', 'frontend', 'src', 'utils', 'postpartum.ts');
const DOC = path.join(env.REPO, 'docs', 'postpartum.md');

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
}

const routeSrc = read(ROUTE);
const utilSrc = read(UTIL);
const docSrc = read(DOC);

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

const pad = (n) => String(n).padStart(2, '0');
function addDaysStr(s, n) {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

(async () => {
  console.log('== 0. 源码/文档可读 ==');
  check('routes/postpartum.js 非空', routeSrc.length > 500);
  check('utils/postpartum.ts 非空', utilSrc.length > 100);
  check('docs/postpartum.md 非空', docSrc.length > 300);

  // ================= 1. 静态护栏（防回归） =================
  console.log('\n== 1. 源码静态护栏 ==');
  check('路由使用严格数值解析 parseStrictNumber', /function parseStrictNumber\(/.test(routeSrc));
  check('数值校验不再用裸 Number(raw) 接 bool/数组/科学计数', !/const n = Number\(raw\)/.test(routeSrc));
  check('路由使用 parsePregnancyId 校验参数类型', /function parsePregnancyId\(/.test(routeSrc));
  check('shape 用 Number.isFinite 防 "Infinity" 变 Infinity', /Number\.isFinite\(n\)/.test(routeSrc));
  check('dayDiff 先校验日期合法性', /function dayDiff\(from, to\)[\s\S]{0,120}isValidDate\(from\)/.test(routeSrc));
  check('countdown 先校验 delivery_date/today 再计算', /function countdown\(pregnancy, today\)[\s\S]{0,420}isValidDate\(pregnancy\.delivery_date\)/.test(routeSrc));
  check('路由不再把 e.message 直接作为 fail 响应', !/fail\(res,\s*e\.message\)/.test(routeSrc));
  check('6 条路由都有固定错误文案', /获取月子概览失败，请稍后重试/.test(routeSrc)
    && /保存分娩信息失败，请稍后重试/.test(routeSrc)
    && /获取月子记录失败，请稍后重试/.test(routeSrc)
    && /保存月子记录失败，请稍后重试/.test(routeSrc)
    && /删除月子记录失败，请稍后重试/.test(routeSrc));
  check('前端 utcDayMs 用回读校验拒绝不存在的日期', /getUTCFullYear\(\)\s*!==\s*y/.test(utilSrc)
    && /getUTCMonth\(\)\s*!==\s*mo\s*-\s*1/.test(utilSrc)
    && /getUTCDate\(\)\s*!==\s*d/.test(utilSrc));
  check('前端 utcDayMs 正则锚定整串', /\\d\{2\}\)\$\//.test(utilSrc));
  check('前端 postpartumDaysLeft 校验 Number.isFinite', /Number\.isFinite\(dayIndex\)/.test(utilSrc));
  check('前端 postpartumDaysLeft 上限 42 天', /Math\.min\(POSTPARTUM_TOTAL_DAYS/.test(utilSrc));

  // ================= 2. 前端纯函数 =================
  console.log('\n== 2. utils/postpartum.ts 纯函数 ==');
  let util = null;
  let utilErr = '';
  try {
    const esbuild = require(path.join(env.REPO, 'frontend', 'node_modules', 'esbuild'));
    const built = esbuild.buildSync({
      entryPoints: [UTIL], bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
    });
    const mod = { exports: {} };
    new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
    util = mod.exports;
  } catch (e) {
    utilErr = e.message;
  }
  check('utils/postpartum.ts 可打包为 CJS 执行', !!util, utilErr);
  if (util) {
    const idx = util.postpartumDayIndex;
    const left = util.postpartumDaysLeft;
    check('总天数常量 42', util.POSTPARTUM_TOTAL_DAYS === 42);
    check('分娩当天 = 第 1 天', idx('2026-12-01', '2026-12-01') === 1);
    check('第 42 天计算正确', idx('2026-11-01', '2026-12-12') === 42);
    check('第 43 天计算正确', idx('2026-11-01', '2026-12-13') === 43);
    check('闰年 2/29 合法', idx('2028-02-29', '2028-02-29') === 1);
    check('不存在的 2/30 返回 null（旧实现滚成 3 月）', idx('2026-02-30', '2026-03-02') === null);
    check('不存在的 4/31 返回 null', idx('2026-04-31', '2026-05-01') === null);
    check('平年 2/29 返回 null', idx('2026-02-29', '2026-03-01') === null);
    check('带时间串 2026-12-01T00:00:00 返回 null（旧实现前缀匹配）', idx('2026-12-01T00:00:00', '2026-12-01') === null);
    check('带尾缀 2026-12-01xyz 返回 null', idx('2026-12-01xyz', '2026-12-01') === null);
    check('0099 年不因 Date.UTC 回卷成 1999 年', idx('0099-12-01', '0099-12-02') === null);
    check('缺 serverToday/date 时非法返回 null', idx('2026-12-01', 'bad') === null);
    check('缺分娩日期返回 null', idx(null, '2026-12-01') === null);
    check('postpartumDaysLeft(1)=41', left(1) === 41);
    check('postpartumDaysLeft(42)=0 / (43)=0', left(42) === 0 && left(43) === 0);
    check('postpartumDaysLeft(0)=42 / 未分娩负数不超 42', left(0) === 42 && left(-5) === 42);
    check('postpartumDaysLeft(NaN)=null', left(NaN) === null);
    check('postpartumDaysLeft(Infinity)=null', left(Infinity) === null);
    check('postpartumDaysLeft(-Infinity)=null', left(-Infinity) === null);
    check('postpartumDaysLeft(null)=null', left(null) === null);
  }

  // ================= 3. 路由真实 HTTP（express + 假库） =================
  console.log('\n== 3. routes/postpartum.js 真实 HTTP 行为 ==');
  const initSqlJs = require(path.join(env.SERVER_DIR, 'node_modules', 'sql.js'));
  const SQL = await initSqlJs();
  const raw = new SQL.Database();
  raw.run(`
    CREATE TABLE pregnancy (
      id TEXT PRIMARY KEY, baby_name TEXT, last_period_date TEXT, due_date TEXT,
      delivery_date TEXT, delivery_type TEXT, updated_at TEXT
    );
    CREATE TABLE postpartum_record (
      id TEXT PRIMARY KEY, pregnancy_id TEXT NOT NULL, record_date TEXT NOT NULL,
      lochia_amount TEXT, lochia_color TEXT, wound_pain NUMERIC, breast_condition TEXT,
      body_temperature NUMERIC, weight NUMERIC, sleep_hours NUMERIC, mood NUMERIC, note TEXT,
      created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now')),
      UNIQUE (pregnancy_id, record_date),
      FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
    );
  `);
  let idSeq = 0;
  const fakeDb = {
    queryAll(sql, params = []) {
      const stmt = raw.prepare(sql);
      try {
        stmt.bind(params);
        const rows = [];
        while (stmt.step()) rows.push(stmt.getAsObject());
        return rows;
      } finally { stmt.free(); }
    },
    queryOne(sql, params = []) {
      return fakeDb.queryAll(sql, params)[0] || null;
    },
    run(sql, params = []) {
      raw.run(sql, params);
      return { changes: raw.getRowsModified() };
    },
    generateId: () => `pp-${++idSeq}`,
    _raw: raw,
  };
  const dbPath = require.resolve(path.join(env.SERVER_DIR, 'db.js'));
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: fakeDb };
  const loggerPath = require.resolve(path.join(env.SERVER_DIR, 'logger.js'));
  require.cache[loggerPath] = {
    id: loggerPath, filename: loggerPath, loaded: true,
    exports: { error() {}, warn() {}, info() {}, debug() {} },
  };

  const config = require(path.join(env.SERVER_DIR, 'config'));
  const TODAY = config.localToday();
  const YESTERDAY = addDaysStr(TODAY, -1);
  const DELIVERY10 = addDaysStr(TODAY, -10);
  const DELIVERY3 = addDaysStr(TODAY, -3);

  fakeDb.run('INSERT INTO pregnancy (id, baby_name, last_period_date, due_date, delivery_date, delivery_type) VALUES (?,?,?,?,?,?)',
    ['pg-1', '小宝', addDaysStr(TODAY, -280), addDaysStr(TODAY, 0), DELIVERY10, '顺产']);
  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)',
    ['pg-no-delivery', addDaysStr(TODAY, -200), addDaysStr(TODAY, 80)]);
  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date, delivery_date) VALUES (?,?,?,?)',
    ['pg-bad-date', addDaysStr(TODAY, -200), null, '2026-02-30']);
  fakeDb.run('INSERT INTO pregnancy (id, last_period_date, due_date) VALUES (?,?,?)',
    ['pg-lmp', addDaysStr(TODAY, -5), null]);

  const express = require(path.join(env.SERVER_DIR, 'node_modules', 'express'));
  const app = express();
  app.use(express.json());
  app.use('/api/v1', require(ROUTE));
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}/api/v1`;
  async function req(method, url, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) {
      opts.headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    const res = await fetch(base + url, opts);
    let json = null;
    try { json = await res.json(); } catch (e) { /* ignore */ }
    return { status: res.status, json };
  }

  try {
    // --- 3.1 倒计时 / 坏日期 ---
    let r = await req('GET', '/postpartum/summary?pregnancy_id=pg-1');
    let d = r.json && r.json.data;
    check('正常倒计时：10 天前分娩 ⇒ 第 11 天 / 剩 31 天 / 26%', r.json && r.json.code === 0 && d
      && d.day_index === 11 && d.days_left === 31 && d.progress_percent === 26 && d.phase === 'confinement',
      JSON.stringify(r.json && r.json.message));

    r = await req('GET', '/postpartum/summary?pregnancy_id=pg-bad-date');
    d = r.json && r.json.data;
    check('库里坏分娩日期 → phase=unknown，不再出 NaN / 假进度', r.json && r.json.code === 0 && d
      && d.day_index === null && d.days_left === null && d.progress_percent === 0 && d.phase === 'unknown',
      JSON.stringify(d));

    r = await req('GET', '/postpartum/summary');
    check('缺 pregnancy_id → 明确 1001「缺少有效的 pregnancy_id」', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    r = await req('GET', '/postpartum/summary?pregnancy_id=pg-1&pregnancy_id=pg-1');
    check('重复 pregnancy_id（数组）→ 1001 而不是把数组丢给 db', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    r = await req('GET', '/postpartum/summary?pregnancy_id=missing-id');
    check('不存在的档案仍报「孕期档案不存在」', r.json && r.json.code === 1001
      && /孕期档案不存在/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    // --- 3.2 分娩信息校验 ---
    r = await req('PUT', '/postpartum/profile', { pregnancy_id: 'pg-lmp', delivery_date: addDaysStr(TODAY, -10) });
    check('分娩日期早于末次月经 → 1001 拦截', r.json && r.json.code === 1001
      && /不能早于末次月经日期/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));
    r = await req('PUT', '/postpartum/profile', { pregnancy_id: 'pg-lmp', delivery_date: DELIVERY3 });
    check('同一档案改合法分娩日期（晚于 LMP）→ 成功且第 4 天', r.json && r.json.code === 0
      && r.json.data && r.json.data.day_index === 4, JSON.stringify(r.json && r.json.message));

    r = await req('PUT', '/postpartum/profile', { pregnancy_id: 'pg-1', delivery_date: '2026-02-30' });
    check('分娩日期 2/30 仍被拒', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));
    r = await req('PUT', '/postpartum/profile', { pregnancy_id: 'pg-1', delivery_date: true });
    check('分娩日期传布尔 → 被拒', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));
    r = await req('PUT', '/postpartum/profile', { delivery_date: DELIVERY10 });
    check('profile 缺 pregnancy_id → 明确 1001', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    // --- 3.3 数值严格解析 ---
    const putRec = (date, payload) => req('PUT', `/postpartum/records/${date}`, payload);
    const badCases = [
      ['wound_pain=true（旧 Number(true)=1 → 通过）', { wound_pain: true }, /伤口疼痛/],
      ['wound_pain="0x5"（旧 Number=5 → 通过）', { wound_pain: '0x5' }, /伤口疼痛/],
      ['wound_pain=3.5 非整数', { wound_pain: 3.5 }, /伤口疼痛/],
      ['mood=false（旧 Number=false=0 落在 1–5 外已拒）', { mood: false }, /心情/],
      ['mood=[3]（旧 Number([3])=3 → 通过）', { mood: [3] }, /心情/],
      ['sleep_hours=" "（旧 Number(" ")=0 → 通过）', { sleep_hours: ' ' }, /睡眠时长/],
      ['sleep_hours=true（旧 Number(true)=1 → 通过）', { sleep_hours: true }, /睡眠时长/],
      ['sleep_hours="1e1"（旧 Number=10 → 通过）', { sleep_hours: '1e1' }, /睡眠时长/],
      ['body_temperature="3e1"（旧 Number=30 → 通过）', { body_temperature: '3e1' }, /体温/],
      ['weight="0x40"（旧 Number=64 → 通过）', { weight: '0x40' }, /体重/],
      ['note=123（旧 String(123)="123" → 通过）', { note: 123 }, /备注应为文本/],
      ['note={a:1}（旧 String→"[object Object]" → 通过）', { note: { a: 1 } }, /备注应为文本/],
    ];
    for (const [label, patch, re] of badCases) {
      r = await putRec(YESTERDAY, { pregnancy_id: 'pg-1', ...patch });
      check('拒绝 ' + label, r.json && r.json.code === 1001 && re.test(r.json.message || ''),
        JSON.stringify(r.json && r.json.message));
    }
    r = await putRec(YESTERDAY, { pregnancy_id: 'pg-1', wound_pain: '3', mood: '4', body_temperature: '36.7', weight: '60.9', sleep_hours: '6.5', note: '  ok  ' });
    check('合法十进制字符串仍正常写入并转成数字', r.json && r.json.code === 0 && r.json.data
      && r.json.data.wound_pain === 3 && r.json.data.mood === 4
      && Number(r.json.data.body_temperature) === 36.7 && Number(r.json.data.weight) === 60.9
      && Number(r.json.data.sleep_hours) === 6.5 && r.json.data.note === 'ok', JSON.stringify(r.json && r.json.message));

    // --- 3.4 空记录 / 坏档案日期闸门 ---
    const emptyDay = addDaysStr(TODAY, -2);
    r = await putRec(emptyDay, { pregnancy_id: 'pg-1' });
    check('新建空对象不再插全 NULL 幽灵记录', r.json && r.json.code === 1001
      && /至少填写一项/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));
    r = await putRec(emptyDay, { pregnancy_id: 'pg-1', foo: 'bar' });
    check('只有未知字段同样拒绝', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));
    r = await req('GET', `/postpartum/records/${emptyDay}?pregnancy_id=pg-1`);
    check('被拒后该日期仍无记录（data=null）', r.json && r.json.code === 0 && r.json.data === null,
      JSON.stringify(r.json && r.json.data));
    r = await putRec(emptyDay, { pregnancy_id: 'pg-1', weight: 60 });
    check('有字段时仍可正常新建', r.json && r.json.code === 0 && r.json.data && Number(r.json.data.weight) === 60,
      JSON.stringify(r.json && r.json.message));

    r = await putRec(TODAY, { pregnancy_id: 'pg-bad-date', mood: 3 });
    check('库里坏分娩日期 → 拒绝写月子记录', r.json && r.json.code === 1001
      && /分娩日期数据异常/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    r = await putRec(TODAY, { mood: 3 });
    check('写记录缺 pregnancy_id → 明确 1001', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    r = await req('GET', '/postpartum/records');
    check('记录列表缺 pregnancy_id → 明确 1001', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));
    r = await req('GET', `/postpartum/records/${TODAY}`);
    check('单日记录缺 pregnancy_id → 明确 1001', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));
    r = await req('DELETE', `/postpartum/records/${TODAY}`);
    check('删除缺 pregnancy_id → 明确 1001', r.json && r.json.code === 1001
      && /缺少有效的 pregnancy_id/.test(r.json.message || ''), JSON.stringify(r.json && r.json.message));

    // 原有部分更新语义保持：已有记录传空对象仍返回原记录
    r = await putRec(emptyDay, { pregnancy_id: 'pg-1' });
    check('已有记录传空对象仍 no-op 返回原记录（不破坏部分更新语义）', r.json && r.json.code === 0
      && r.json.data && Number(r.json.data.weight) === 60, JSON.stringify(r.json && r.json.message));

    // --- 3.5 shape 对脏 Infinity 字符串 ---
    fakeDb.run("INSERT INTO postpartum_record (id, pregnancy_id, record_date, wound_pain, weight) VALUES (?,?,?,?,?)",
      ['dirty-inf', 'pg-1', addDaysStr(TODAY, -3), '3', 'Infinity']);
    r = await req('GET', `/postpartum/records/${addDaysStr(TODAY, -3)}?pregnancy_id=pg-1`);
    check('shape 不把 "Infinity" 转成 Infinity（JSON 会变 null）；数字字段仍归一',
      r.json && r.json.code === 0 && r.json.data && r.json.data.wound_pain === 3
      && r.json.data.weight === 'Infinity', JSON.stringify(r.json && r.json.data));

    // --- 3.6 6 条路由 catch 不再透传内部错误 ---
    const origQueryOne = fakeDb.queryOne;
    const origQueryAll = fakeDb.queryAll;
    const leakCases = [
      ['GET /postpartum/summary', async () => req('GET', '/postpartum/summary?pregnancy_id=pg-1'), '获取月子概览失败，请稍后重试', () => { fakeDb.queryOne = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
      ['PUT /postpartum/profile', async () => req('PUT', '/postpartum/profile', { pregnancy_id: 'pg-1', delivery_type: '顺产' }), '保存分娩信息失败，请稍后重试', () => { fakeDb.queryOne = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
      ['GET /postpartum/records', async () => req('GET', '/postpartum/records?pregnancy_id=pg-1'), '获取月子记录失败，请稍后重试', () => { fakeDb.queryAll = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
      ['GET /postpartum/records/:date', async () => req('GET', `/postpartum/records/${TODAY}?pregnancy_id=pg-1`), '获取月子记录失败，请稍后重试', () => { fakeDb.queryOne = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
      ['PUT /postpartum/records/:date', async () => req('PUT', `/postpartum/records/${TODAY}`, { pregnancy_id: 'pg-1', mood: 3 }), '保存月子记录失败，请稍后重试', () => { fakeDb.queryOne = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
      ['DELETE /postpartum/records/:date', async () => req('DELETE', `/postpartum/records/${TODAY}?pregnancy_id=pg-1`), '删除月子记录失败，请稍后重试', () => { fakeDb.queryOne = () => { throw new Error('SQLITE_ERROR secret-internal'); }; }],
    ];
    for (const [label, call, expectMsg, arm] of leakCases) {
      fakeDb.queryOne = origQueryOne;
      fakeDb.queryAll = origQueryAll;
      arm();
      r = await call();
      check(label + ' catch 脱敏固定文案，不泄露内部错误', r.json && r.json.code === 1001
        && r.json.message === expectMsg && !/secret-internal|SQLITE_ERROR/.test(r.json.message || ''),
        JSON.stringify(r.json && r.json.message));
      fakeDb.queryOne = origQueryOne;
      fakeDb.queryAll = origQueryAll;
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // ================= 4. 文档口径同步 =================
  console.log('\n== 4. docs/postpartum.md 口径记录 ==');
  check('文档记录严格数值/文本校验边界', /严格数值/.test(docSrc) && /Infinity/.test(docSrc));
  check('文档记录空记录不再落库', /至少填写一项/.test(docSrc));
  check('文档记录分娩日期不得早于末次月经', /末次月经/.test(docSrc));
  check('文档记录坏分娩日期读取兜底', /坏日期/.test(docSrc) || /数据异常/.test(docSrc));
  check('文档记录前端严格日历校验', /回读比对/.test(docSrc) || /2026-02-30/.test(docSrc));

  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  if (fail) {
    console.log('失败项：');
    failures.forEach((f) => console.log('  - ' + f));
  }
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('套件异常:', (e && e.stack) || e);
  process.exitCode = 2;
});