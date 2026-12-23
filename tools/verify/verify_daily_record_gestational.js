#!/usr/bin/env node
/**
 * 日常记录 / 孕周预产期 / 分页边界加固套件（P3-120）
 *
 * 覆盖：
 *   A. services/daily-record-rules.js：严格数字、日期归一（禁 JS 滚动 / 时区跨天）、
 *      custom_records 原型键与不可见字符、pregnancy_id、写体预检；
 *   B. routes/daily-record.js 静态接线（helper 调用、catch 固定中文、旧静态锚点保留）；
 *   C. services/gestational-calculator.js：整天校验、派生日期多字段一致性、既有口径不回归；
 *   D. services/paging.js：null / 数组 / '12abc' / 超大页码夹取与 offset 安全。
 *
 * 支持环境变量指向反例副本做 Red / Break：
 *   PJ_DR_RULES / PJ_DR_ROUTE / PJ_DR_GEST / PJ_DR_PAGING
 *
 * 用法：node tools/verify/verify_daily_record_gestational.js
 */
'use strict';

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
function pick(envName, ...parts) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(REPO, ...parts);
}

const RULES_PATH = pick('PJ_DR_RULES', 'app', 'server', 'node', 'services', 'daily-record-rules.js');
const ROUTE_PATH = pick('PJ_DR_ROUTE', 'app', 'server', 'node', 'routes', 'daily-record.js');
const GEST_PATH = pick('PJ_DR_GEST', 'app', 'server', 'node', 'services', 'gestational-calculator.js');
const PAGING_PATH = pick('PJ_DR_PAGING', 'app', 'server', 'node', 'services', 'paging.js');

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
function load(p, label) {
  try {
    return { mod: require(p), err: '' };
  } catch (e) {
    return { mod: null, err: `${label} 加载失败: ${e.message}` };
  }
}
function tryCall(fn, ...args) {
  if (typeof fn !== 'function') return { __err: 'not a function' };
  try { return fn(...args); } catch (e) { return { __err: e.message }; }
}

const rulesLoad = load(RULES_PATH, 'daily-record-rules');
const R = rulesLoad.mod;
const gestLoad = load(GEST_PATH, 'gestational-calculator');
const G = gestLoad.mod;
const pagingLoad = load(PAGING_PATH, 'paging');
const PG = pagingLoad.mod;
let routeSrc = '';
try { routeSrc = fs.readFileSync(ROUTE_PATH, 'utf8'); } catch (e) { routeSrc = ''; }

console.log('='.repeat(60));
console.log('日常记录 / 孕周预产期 / 分页边界加固（P3-120）');
console.log('='.repeat(60));

console.log('\n【A】daily-record-rules 纯函数行为');
if (!R) {
  check('A0 daily-record-rules 可加载', false, rulesLoad.err);
} else {
  check('A1 isPlainObject 只认普通对象（含 null 原型），拒绝 null/数组/Date/标量',
    R.isPlainObject({}) && R.isPlainObject(Object.create(null))
    && !R.isPlainObject(null) && !R.isPlainObject([]) && !R.isPlainObject(new Date()) && !R.isPlainObject('x'));

  const pn = R.parseStrictNumber;
  check('A2 parseStrictNumber 严格十进制：合法串解析，十六进制/科学计数/Infinity/数组/布尔拒绝',
    pn('92') === 92 && pn(' 7.5 ') === 7.5 && pn('+3') === 3 && pn('.5') === 0.5 && pn('-0.25') === -0.25
    && pn('0x10') === null && pn('1e3') === null && pn('Infinity') === null && pn('NaN') === null
    && pn('') === null && pn(' ') === null && pn('1,000') === null && pn(true) === null
    && pn([]) === null && pn({}) === null && pn(Infinity) === null);

  const nr = R.normalizeNumericFields({ weight: ' 92 ', waist: '0x10', hip: '1e2', bust: 'Infinity', other: '7' },
    ['weight', 'waist', 'hip', 'bust']);
  check('A3 读侧数值归一：严格十进制串转 number，0x10 / 1e2 / Infinity 原样保留',
    nr.weight === 92 && typeof nr.weight === 'number'
    && nr.waist === '0x10' && nr.hip === '1e2' && nr.bust === 'Infinity' && nr.other === '7');

  const arrIn = [];
  const nullProto = Object.create(null); nullProto.weight = '60';
  check('A4 normalizeNumericFields 不碰数组/标量，null 原型对象也可归一',
    R.normalizeNumericFields(null, ['weight']) === null
    && R.normalizeNumericFields(arrIn, ['weight']) === arrIn
    && R.normalizeNumericFields(nullProto, ['weight']) === nullProto && nullProto.weight === 60);

  const good = R.sanitizeCustomRecords(JSON.stringify({ cr_a: 12.5, cr_b: '  胎教故事  ', cr_zero: 0 }));
  let goodObj = null; try { goodObj = JSON.parse(good); } catch (e) { /* */ }
  check('A5 custom_records：合法数值/字符串保留，字符串去空白，0 不丢',
    !!goodObj && goodObj.cr_a === 12.5 && goodObj.cr_b === '胎教故事' && goodObj.cr_zero === 0);

  const bads = [null, undefined, '', '[]', '1', 'not-json', {}, { cr_a: '' }, { cr_a: { x: 1 } }, { cr_a: [] }];
  check('A6 custom_records：空/坏 JSON/数组/标量/空对象/空串/嵌套值 → null',
    bads.every((b) => R.sanitizeCustomRecords(b) === null));

  const many = {};
  for (let i = 0; i < 65; i++) many['cr_' + i] = i;
  let manyObj = null; try { manyObj = JSON.parse(R.sanitizeCustomRecords(JSON.stringify(many))); } catch (e) { /* */ }
  check('A7 custom_records：最多保留 60 个键',
    !!manyObj && Object.keys(manyObj).length === 60);

  const protoRaw = '{"__proto__":{"x":1},"constructor":"c","prototype":"p","cr_ok":"yes"}';
  const protoOut = R.sanitizeCustomRecords(protoRaw);
  let protoObj = null; try { protoObj = JSON.parse(protoOut); } catch (e) { /* */ }
  check('A8 custom_records：拒绝 __proto__/constructor/prototype 键，防原型污染',
    !!protoObj && Object.keys(protoObj).length === 1 && protoObj.cr_ok === 'yes'
    && ({}).x === undefined && Object.prototype.x === undefined);

  const invis = R.sanitizeCustomRecords(JSON.stringify({
    cr_nul: 'a\u0000b', cr_zw: 'x\u200by', cr_bidi: 'p\u202eq', cr_bom: '\ufeffhi', cr_ok: '好',
  }));
  let invisObj = null; try { invisObj = JSON.parse(invis); } catch (e) { /* */ }
  check('A9 custom_records：拒绝控制字符/零宽/BOM/双向控制符字符串',
    !!invisObj && Object.keys(invisObj).length === 1 && invisObj.cr_ok === '好');

  const emoji500 = R.sanitizeCustomRecords(JSON.stringify({ cr_a: '😀'.repeat(500) }));
  const emoji501 = R.sanitizeCustomRecords(JSON.stringify({ cr_a: '😀'.repeat(501) }));
  let emojiObj = null; try { emojiObj = JSON.parse(emoji500); } catch (e) { /* */ }
  check('A10 custom_records：文本按 Unicode 码点计长，500 emoji 保留、501 丢弃',
    !!emojiObj && Array.from(emojiObj.cr_a).length === 500 && emoji501 === null);

  const bigNum = JSON.parse(R.sanitizeCustomRecords(JSON.stringify({ cr_ok: 1e9, cr_big: 1000000001 })));
  const directInf = R.sanitizeCustomRecords({ cr_ok: 5, cr_inf: Infinity, cr_nan: NaN });
  let directObj = null; try { directObj = JSON.parse(directInf); } catch (e) { /* */ }
  check('A11 custom_records：数值须有限且 |v| <= 1e9，Infinity/NaN/超界丢弃',
    !!bigNum && bigNum.cr_ok === 1e9 && bigNum.cr_big === undefined
    && !!directObj && directObj.cr_ok === 5 && Object.keys(directObj).length === 1);

  const hugeRaw = '{"cr_a":"' + 'x'.repeat(65536) + '"}';
  const padRaw = ' '.repeat(65536) + JSON.stringify({ cr_a: 'ok' });
  check('A12 custom_records：原文超过 64KB 直接丢弃（不解析巨型 JSON，哪怕本体合法）',
    hugeRaw.length > 64 * 1024 && R.sanitizeCustomRecords(hugeRaw) === null
    && padRaw.length > 64 * 1024 && R.sanitizeCustomRecords(padRaw) === null);

  const rr = R.resolveRecordDate;
  check('A13 record_date：缺失 / null / 空串 → 今天',
    rr(undefined, '2026-12-23').ok && rr(undefined, '2026-12-23').value === '2026-12-23'
    && rr(null, '2026-12-23').value === '2026-12-23'
    && rr('', '2026-12-23').value === '2026-12-23');

  check('A14 record_date：合法 YYYY-MM-DD 原样返回',
    rr('2026-03-05', '2026-12-23').ok && rr('2026-03-05', '2026-12-23').value === '2026-03-05'
    && rr('2026-03-05', '2026-12-23').repaired === false);

  check('A15 record_date：YYYY-M-D / YYYY/M/D 补零为规范日期',
    rr('2026-3-5', '2026-12-23').value === '2026-03-05'
    && rr('2026/03/05', '2026-12-23').value === '2026-03-05'
    && rr('2026-3-5', '2026-12-23').repaired === true);

  check('A16 record_date：2 月 30 日 / 13 月 / 非闰年 2 月 29 日拒绝，闰年 2 月 29 日接受（不滚动）',
    rr('2026-02-30', '2026-12-23').ok === false
    && rr('2026-13-01', '2026-12-23').ok === false
    && rr('2025-02-29', '2026-12-23').ok === false
    && rr('2024-02-29', '2026-12-23').ok === true && rr('2024-02-29', '2026-12-23').value === '2024-02-29');

  check('A17 record_date：带时区时间戳只取日历日，不按 UTC→本地跨到第二天',
    rr('2026-06-14T20:00:00Z', '2026-12-23').value === '2026-06-14'
    && rr('2026-06-14 23:59:59+08:00', '2026-12-23').value === '2026-06-14'
    && rr('2026-06-14t10:00', '2026-12-23').value === '2026-06-14');

  check('A18 record_date：非法时间 / 粘连后缀 / 文本拒绝',
    rr('2026-06-14T25:00:00', '2026-12-23').ok === false
    && rr('2026-06-14garbage', '2026-12-23').ok === false
    && rr('not-a-date', '2026-12-23').ok === false);

  check('A19 record_date：非字符串（数字/布尔/数组/对象）拒绝，不静默改今天',
    [123, true, [], {}].every((v) => rr(v, '2026-12-23').ok === false && rr(v, '2026-12-23').value === null));

  check('A20 record_date：首尾空白 trim 后合法且标记 repaired',
    rr(' 2026-06-14 ', '2026-12-23').ok && rr(' 2026-06-14 ', '2026-12-23').value === '2026-06-14'
    && rr(' 2026-06-14 ', '2026-12-23').repaired === true);

  const npi = R.normalizePregnancyId;
  check('A21 pregnancy_id：去空白、拒绝空白/数组/数字/控制字符/超 128',
    npi('  abc-123  ') === 'abc-123' && npi('   ') === null && npi(['a']) === null
    && npi(123) === null && npi('a\u0000b') === null && npi('x'.repeat(129)) === null);

  check('A22 prepareWriteBody：null / 数组 / 字符串请求体拒绝',
    !R.prepareWriteBody(null, []).ok && !R.prepareWriteBody([], []).ok && !R.prepareWriteBody('x', []).ok);

  const rawBody = { weight: '61.5', waist: null, hip: '', custom_records: { cr_a: 1 }, note: 'ok' };
  const prep = R.prepareWriteBody(rawBody, ['weight', 'waist', 'hip']);
  check('A23 prepareWriteBody：严格数字串转 number，null / 空串保留，custom_records 放行，原对象不被改',
    prep.ok && prep.body.weight === 61.5 && typeof prep.body.weight === 'number'
    && prep.body.waist === null && prep.body.hip === '' && prep.body.note === 'ok'
    && prep.body.custom_records === rawBody.custom_records && rawBody.weight === '61.5');

  check('A24 prepareWriteBody：负数 / 布尔 / 对象 / 数组一律拒绝；非十进制历史文本保留兼容',
    [-1, true, {}, []].every((v) => R.prepareWriteBody({ weight: v }, ['weight']).ok === false)
    && R.prepareWriteBody({ weight: '0x10' }, ['weight']).ok === true
    && R.prepareWriteBody({ weight: '0x10' }, ['weight']).body.weight === '0x10');

  check('A25 prepareWriteBody：文本列拒绝对象/数组/布尔/NUL，允许普通文本与数值',
    [ { note: { a: 1 } }, { note: ['a'] }, { note: true }, { note: 'a\u0000b' } ]
      .every((b) => R.prepareWriteBody(b, []).ok === false)
    && R.prepareWriteBody({ blood_pressure_systolic: 120, mood: '好' }, []).ok === true);
}

console.log('\n【B】daily-record.js 接线与静态锚点');
check('B0 daily-record.js 可读', routeSrc.length > 1000);
{
  check('B1 路由引入 daily-record-rules 并接入 prepareWriteBody / resolveRecordDate / normalizePregnancyId',
    routeSrc.includes("require('../services/daily-record-rules')")
    && routeSrc.includes('prepareWriteBody(req.body, NUMERIC_FIELDS)')
    && routeSrc.includes('resolveRecordDate(record_date, config.localToday())')
    && routeSrc.includes('normalizePregnancyId('));

  const exactCount = (routeSrc.match(/field === 'custom_records' \? sanitizeCustomRecords\(req\.body\[field\]\)/g) || []).length;
  check('B2 保留既有静态锚点：sanitizeCustomRecords 包装 / MAX_KEYS=60 / 三处归一接线',
    /function sanitizeCustomRecords\(raw\)/.test(routeSrc)
    && /const CUSTOM_RECORDS_MAX_KEYS = 60/.test(routeSrc)
    && exactCount === 2
    && /sanitizeCustomRecords\(req\.body\.custom_records\),/.test(routeSrc)
    && !/req\.body\.custom_records \|\| null/.test(routeSrc));

  check('B3 所有 catch 不回传内部 e.message，改用固定中文',
    !/message:\s*(?:e|error)\.message/.test(routeSrc)
    && ['保存记录失败，请稍后重试', '更新记录失败，请稍后重试', '删除记录失败，请稍后重试', '读取图片失败，请稍后重试']
      .every((m) => routeSrc.includes(m)));

  check('B4 日记插图文件名白名单：扩展名 + basename + 不可见字符',
    routeSrc.includes('DIARY_IMG_EXTS.includes(path.extname(filename).toLowerCase())')
    && routeSrc.includes('path.basename(filename) !== filename')
    && routeSrc.includes('\\u200b-\\u200f'));

  check('B5 POST 同一天记录查询取整行（无字段更新时响应不再只有 {id}）',
    (routeSrc.match(/SELECT \* FROM daily_record WHERE pregnancy_id = \? AND record_date = \?/g) || []).length >= 3
    && !routeSrc.includes('SELECT id FROM daily_record WHERE pregnancy_id = ? AND record_date = ?'));

  check('B6 session-detail 非法 date 明确报错，不再静默回落今天',
    !routeSrc.includes('date && config.isValidDate(date) ? date : config.localToday()')
    && routeSrc.includes("'date 格式无效，应为 YYYY-MM-DD'"));

  check('B7 by-date / :record_date 校验真实日历日期，列表拒绝 start_date > end_date',
    (routeSrc.match(/record_date 格式无效/g) || []).length >= 2
    && routeSrc.includes('start_date 不能晚于 end_date'));

  check('B8 shapeList 只收普通对象，列表 items/list 复用同一份归一结果',
    routeSrc.includes('records.filter(dailyRules.isPlainObject)')
    && routeSrc.includes('const items = shapeList(records)')
    && routeSrc.includes('{ items, list: items,'));

  check('B9 未知上传错误不回传 multer 内部英文，改固定中文兜底',
    /:\s*'图片上传失败，请稍后重试';/.test(routeSrc));
}

console.log('\n【C】gestational-calculator 日期派生与边界');
if (!G) {
  check('C0 gestational-calculator 可加载', false, gestLoad.err);
} else {
  check('C1 addDays / subtractDays 只接受整数天：1.5 / 字符串 / NaN 返回 null',
    tryCall(G.addDays, '2026-01-01', 1.5) === null && tryCall(G.addDays, '2026-01-01', '1') === null
    && tryCall(G.addDays, '2026-01-01', NaN) === null && tryCall(G.subtractDays, '2026-01-10', 0.5) === null);

  check('C2 整日推算口径不变：+28 天 / 预产期 -280 天',
    tryCall(G.addDays, '2026-01-01', 28) === '2026-01-29'
    && tryCall(G.subtractDays, '2026-10-08', 280) === '2026-01-01');

  check('C3 derivePregnancyDates 非普通对象（null/数组/字符串）返回错误而非抛 TypeError',
    ['null', 'array', 'string'].every((kind) => {
      try {
        const r = kind === 'null' ? G.derivePregnancyDates(null)
          : kind === 'array' ? G.derivePregnancyDates([]) : G.derivePregnancyDates('x');
        return r && typeof r.error === 'string' && r.error && r.lmp === null && r.due === null;
      } catch (e) { return false; }
    }));

  const onlyDue = G.derivePregnancyDates({ due_date: '2026-10-08' });
  const onlyLmp = G.derivePregnancyDates({ last_period_date: '2026-01-01' });
  check('C4 单字段派生口径不变：只预产期 / 只 LMP',
    !onlyDue.error && onlyDue.lmp === '2026-01-01' && onlyDue.due === '2026-10-08'
    && !onlyLmp.error && onlyLmp.lmp === '2026-01-01' && onlyLmp.due === '2026-10-08');

  const bothOk = G.derivePregnancyDates({ last_period_date: '2026-01-01', due_date: '2026-10-08' });
  check('C5 LMP + 预产期一致时通过并返回同一组日期',
    !bothOk.error && bothOk.lmp === '2026-01-01' && bothOk.due === '2026-10-08');

  const bothBad = G.derivePregnancyDates({ last_period_date: '2026-01-01', due_date: '2026-10-09' });
  check('C6 LMP + 预产期不一致时明确报错，不静默丢掉用户填的预产期',
    !!bothBad.error && bothBad.lmp === null && bothBad.due === null);

  const conDueOk = G.derivePregnancyDates({ conception_date: '2026-01-15', due_date: '2026-10-08' });
  check('C7 受孕日 + 预产期一致（266 天）时通过并回推 LMP',
    !conDueOk.error && conDueOk.lmp === '2026-01-01' && conDueOk.due === '2026-10-08');

  const conDueBad = G.derivePregnancyDates({ conception_date: '2026-01-16', due_date: '2026-10-08' });
  check('C8 受孕日 + 预产期不一致时报错', !!conDueBad.error && conDueBad.due === null);

  const lmpConOk = G.derivePregnancyDates({ last_period_date: '2026-01-01', conception_date: '2026-01-15' });
  check('C9 LMP + 受孕日一致（相差 14 天）时通过',
    !lmpConOk.error && lmpConOk.lmp === '2026-01-01' && lmpConOk.due === '2026-10-08');

  const lmpConBad = G.derivePregnancyDates({ last_period_date: '2026-01-01', conception_date: '2026-01-16' });
  check('C10 LMP + 受孕日不一致时报错', !!lmpConBad.error && lmpConBad.lmp === null);

  const invalid = G.derivePregnancyDates({ last_period_date: '2026-02-30' });
  check('C11 2 月 30 日仍被拒（错误点名字段）且不返回半截结果',
    !!invalid.error && invalid.error.includes('last_period_date')
    && invalid.lmp === null && invalid.due === null);

  const future = G.calculateGestationalAge('2026-12-31', '2026-01-01');
  check('C12 既有边界不回归：未来 LMP → totalDays 0 且 valid=true',
    future.totalDays === 0 && future.valid === true && future.weeks === 0);

  check('C13 既有产科分期口径不回归：13.9 早 / 14 中 / 27.9 中 / 28 晚 / NaN 早',
    G.getTrimester(13.9) === '孕早期' && G.getTrimester(14) === '孕中期'
    && G.getTrimester(27.9) === '孕中期' && G.getTrimester(28) === '孕晚期'
    && G.getTrimester(NaN) === '孕早期');

  check('C14 parseDate 仍拒绝不存在的日期', G.parseDate('2026-02-30') === null && G.parseDate('2024-02-29') instanceof Date);
}

console.log('\n【D】paging 分页参数边界');
if (!PG) {
  check('D0 paging 可加载', false, pagingLoad.err);
} else {
  const P = (...args) => tryCall(PG.paging, ...args);
  const pNull = P(null); const pArr = P([]);
  check('D1 null / 数组查询回落默认 1 / 20',
    pNull.page === 1 && pNull.limit === 20 && pNull.offset === 0
    && pArr.page === 1 && pArr.limit === 20);

  const abc = P({ page: '3abc', page_size: '20abc' });
  check('D2 带尾巴数字串不再被 parseInt 收下（3abc/20abc → 默认 1/20）',
    abc.page === 1 && abc.limit === 20 && abc.offset === 0);

  const weird = P({ page: '0x10', page_size: ['50'] });
  check('D3 十六进制串 / 数组 page_size 拒绝回落默认',
    weird.page === 1 && weird.limit === 20 && P({ page: ['3'] }).page === 1);

  const neg = P({ page: '0', page_size: '-1' });
  check('D4 page=0 / page_size=-1（SQLite LIMIT -1 会拉全表）回落 1 / 20',
    neg.page === 1 && neg.limit === 20 && neg.offset === 0);

  const hugePage = P({ page: '999999999999', page_size: '200' });
  check('D5 超大页码夹到 1e6，offset 保持安全整数',
    hugePage.page === 1000000 && Number.isSafeInteger(hugePage.offset) && hugePage.offset === (1000000 - 1) * 200);

  const hugeSize = P({ page_size: '1000000' });
  check('D6 超大 page_size 仍夹到上限 200', hugeSize.limit === 200);

  const custom = P({ page_size: '99' }, { defaultSize: 10, maxSize: 50 });
  const badOpts = P({ page_size: '300' }, { defaultSize: -1, maxSize: 0 });
  check('D7 自定义 maxSize 生效；非法 defaultSize/maxSize 选项回落 20/200',
    custom.limit === 50 && badOpts.limit === 200);

  const ok = P({ page: '3', page_size: '50' });
  const alias = P({ pageSize: '15' });
  const nums = P({ page: 2, page_size: 30 });
  check('D8 正常值（字符串 / camelCase / 数字）行为不变',
    ok.page === 3 && ok.limit === 50 && ok.offset === 100
    && alias.limit === 15 && alias.page === 1
    && nums.page === 2 && nums.limit === 30 && nums.offset === 30);
}

console.log('\n================ 结果 ================');
console.log(`合计: ${pass} 通过 / ${fail} 失败`);
if (fail) {
  console.log('失败项：');
  for (const f of failures) console.log('  - ' + f);
  process.exitCode = 1;
} else {
  process.exitCode = 0;
}