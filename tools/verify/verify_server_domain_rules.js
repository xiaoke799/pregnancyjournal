#!/usr/bin/env node
/**
 * 服务端口径三族加固（P3-119，2026-12-23）
 *
 * 覆盖：
 *   A. 产检「标记完成」身份判定（services/checkup-identity.js）
 *      — 严格周数解析、缺失周数不再 Number(null)=0 误杀早期数据、排期周区间缺失/非法/倒置不伪造命中、
 *        重复 tag 去重、异常行/排期条目不炸表、weeks 只记数值孕周（修正 "6" 与 6 的 Set 失配）
 *   B. 食谱「孕周 × 阶段」筛选（services/diet-filter.js + routes/diet.js）
 *      — weekToStage 非法输入返回 null 而非 nursing；matchesWeekStage 不再 coercion 脏 week；
 *        suitable_stage / suitable_weeks 坏数据 fail-closed；query/body week 严格整数解析；
 *        食物安全搜索非法 keyword 不 TypeError、英文别名大小写不敏感；错误响应不泄露内部 message
 *   C. 自定义记录项定义校验（services/custom-record-rules.js + routes/custom-record.js）
 *      — 字段类型严格、按码点计数、拒绝控制/零宽字符、选项类型报错、落库脏数据归一、
 *        同名忽略大小写、id cr_+12hex 查重、错误响应固定中文
 *
 * 支持环境变量注入反例副本（Red Check / Break Check）：
 *   PJ_IDENTITY_SVC / PJ_DIETFILTER_SVC / PJ_DIET_ROUTE /
 *   PJ_CUSTOM_RULES_SVC / PJ_CUSTOM_ROUTE / PJ_DOMAIN_DOC / PJ_FINDINGS_DOC
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SERVER = path.join(ROOT, 'app', 'server', 'node');
const p = (envName, fallback) => process.env[envName] || fallback;

const IDENTITY_PATH = p('PJ_IDENTITY_SVC', path.join(SERVER, 'services', 'checkup-identity.js'));
const DIETFILTER_PATH = p('PJ_DIETFILTER_SVC', path.join(SERVER, 'services', 'diet-filter.js'));
const DIET_ROUTE_PATH = p('PJ_DIET_ROUTE', path.join(SERVER, 'routes', 'diet.js'));
const CUSTOM_RULES_PATH = p('PJ_CUSTOM_RULES_SVC', path.join(SERVER, 'services', 'custom-record-rules.js'));
const CUSTOM_ROUTE_PATH = p('PJ_CUSTOM_ROUTE', path.join(SERVER, 'routes', 'custom-record.js'));
const DOMAIN_DOC_PATH = p('PJ_DOMAIN_DOC', path.join(ROOT, 'docs', 'server-domain-rules-hardening.md'));
const FINDINGS_PATH = p('PJ_FINDINGS_DOC', path.join(ROOT, 'docs', 'open-findings.md'));

function loadModule(file) {
  try { return require(file); } catch (e) { return { __loadError: e.message }; }
}
const identity = loadModule(IDENTITY_PATH);
const diet = loadModule(DIETFILTER_PATH);
const custom = loadModule(CUSTOM_RULES_PATH);

function readText(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
}
const dietRouteSrc = readText(DIET_ROUTE_PATH);
const customRouteSrc = readText(CUSTOM_ROUTE_PATH);
const domainDocSrc = readText(DOMAIN_DOC_PATH);
const findingsSrc = readText(FINDINGS_PATH);

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  (' + detail + ')' : '')); }
}
function noThrow(fn) {
  try { return { threw: false, value: fn() }; } catch (e) { return { threw: true, error: e.message }; }
}

const SCHEDULE = [
  { id: 'cs_001', name: '早孕检查（首次产检·建档）', week_start: 6, week_end: 8 },
  { id: 'cs_002', name: 'NT检查（早期唐筛）', week_start: 11, week_end: 13 },
  { id: 'cs_003', name: '中期唐筛/无创DNA', week_start: 15, week_end: 20 },
  { id: 'cs_004', name: '大排畸（系统超声）', week_start: 20, week_end: 24 },
  { id: 'cs_005', name: '糖耐量筛查(OGTT)', week_start: 24, week_end: 28 },
];
const MARK = '从产检时间表标记完成';
const row = (week, type, tag, day) => ({
  gestational_week: week,
  checkup_type: type,
  checkup_date: day || '',
  notes: `${MARK}: 子项 [${tag}]`,
});

// ================= A. checkup-identity =================
console.log('\n== A. 产检身份判定（checkup-identity.js） ==');
if (identity.__loadError) {
  ok('A 模块可加载', false, identity.__loadError);
} else {
  ok('A 模块可加载', !identity.__loadError && typeof identity.tagIsFresh === 'function',
    identity.__loadError || '');

  // A1 tag 去重 / 异常输入
  const dupTags = identity.tagIdsOf(`${MARK} [cs_002] [cs_002] [cs_003] [cs_002]`);
  ok('A1 重复 tag 去重且保持首次出现顺序', JSON.stringify(dupTags) === JSON.stringify(['cs_002', 'cs_003']), JSON.stringify(dupTags));
  const evilNotes = { toString() { throw new Error('boom'); } };
  const evilRes = noThrow(() => identity.tagIdsOf(evilNotes));
  ok('A2 异常 notes（toString 抛错）返回空数组不抛', !evilRes.threw && Array.isArray(evilRes.value) && evilRes.value.length === 0, JSON.stringify(evilRes));
  ok('A3 无 MARK 的普通备注不产生 tag', identity.tagIdsOf('[cs_001] 用户自填') .length === 0);
  ok('A4 notes=null/undefined/数字 不抛且返回空', noThrow(() => identity.tagIdsOf(null)).value.length === 0 &&
    noThrow(() => identity.tagIdsOf(undefined)).value.length === 0 && noThrow(() => identity.tagIdsOf(123)).value.length === 0);

  // A2 coreName 去括号（含前置 / 嵌套 / 落单）
  const cp = (s) => identity.coreName(s);
  ok('A5 coreName 支持前置括号（（建档）早孕检查 → 早孕检查）', cp('（建档）早孕检查') === '早孕检查', cp('（建档）早孕检查'));
  ok('A6 coreName 剥嵌套括号（NT检查（早期（唐筛）） → NT检查）', cp('NT检查（早期（唐筛））') === 'NT检查', cp('NT检查（早期（唐筛））'));
  ok('A7 coreName 清掉落单括号并合并空白', cp('NT检查（早期 唐筛') === 'NT检查 早期 唐筛', cp('NT检查（早期 唐筛'));
  ok('A8 coreName 非字符串返回空串', cp(null) === '' && cp(123) === '' && cp({}) === '');

  // A3 nameMatches 大小写/空白/非字符串
  ok('A9 名称比较忽略英文大小写与空白（NT 检查 vs nt检查）',
    identity.tagIsFresh(row(undefined, '  nt  检查 ', 'cs_002'), SCHEDULE[1]) === true);
  ok('A10 名称比较忽略大小写（b超 vs B超）',
    identity.tagIsFresh(row(undefined, 'b超检查', 'cs_001'), { id: 'cs_x', name: 'B超检查（胎心胎芽）', week_start: 6, week_end: 8 }) === true);
  ok('A11 非字符串 checkup_type 不参与名称认领（number 123 + 周数不符 → 拒绝）',
    identity.tagIsFresh({ gestational_week: 8, checkup_type: 123, notes: `${MARK} [cs_002]` }, SCHEDULE[1]) === false);
  const fakeType = { toString() { return 'NT检查'; } };
  ok('A11b 非字符串 checkup_type（toString 伪装成 NT检查）不再 String() 后认领',
    identity.tagIsFresh({ gestational_week: 8, checkup_type: fakeType, notes: `${MARK} [cs_002]` }, SCHEDULE[1]) === false);

  // A4/A5 严格周数解析（缺失/非法按没写，不再 Number(null)=0）
  const cs1 = SCHEDULE[0];
  const earlyNoSelf = (week) => ({ gestational_week: week, checkup_type: '', notes: `${MARK} [cs_001]` });
  ok('A12 缺失周数 null + 无类型 → 早期数据保守接受（不再 Number(null)=0 误杀）', identity.tagIsFresh(earlyNoSelf(null), cs1) === true);
  ok('A13 空串 / 空白周数 → 按没写处理，保守接受', identity.tagIsFresh(earlyNoSelf(''), cs1) === true && identity.tagIsFresh(earlyNoSelf('   '), cs1) === true);
  ok('A14 布尔 true → 按没写处理（不再 Number(true)=1 误杀）', identity.tagIsFresh(earlyNoSelf(true), cs1) === true);
  ok('A15 科学计数 1e1 → 不参与周数（不再 Number=10 误杀）', identity.tagIsFresh(earlyNoSelf('1e1'), cs1) === true);
  ok('A16 十六进制 0x0b / Infinity / 数组 [11] → 按没写处理', identity.tagIsFresh(earlyNoSelf('0x0b'), cs1) === true &&
    identity.tagIsFresh(earlyNoSelf('Infinity'), cs1) === true && identity.tagIsFresh(earlyNoSelf([11]), cs1) === true);
  ok('A17 合法数字字符串 "6" / "6.5" 仍命中原周区间', identity.tagIsFresh(earlyNoSelf('6'), cs1) === true && identity.tagIsFresh(earlyNoSelf('6.5'), cs1) === true);
  ok('A18 非法负数周数 -1 按没写处理；周数超区间仍判陈旧', identity.tagIsFresh(earlyNoSelf(-1), cs1) === true &&
    identity.tagIsFresh(earlyNoSelf(10), cs1) === false);

  // A6/A7 排期周区间严格校验
  const typeFalse = 'B超检查';
  ok('A19 排期 week_start/week_end 数字字符串仍可用', identity.tagIsFresh(row(6, typeFalse, 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: '6', week_end: '8' }) === true);
  ok('A20 排期 week_start=null 不再 Number(null)=0 伪造区间（无从判断 → 保守接受）',
    identity.tagIsFresh(row(10, '', 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: null, week_end: 8 }) === true);
  ok('A21 排期 week_end=0 不再 || start 伪造 6-6 命中（类型不符应拒）',
    identity.tagIsFresh(row(6, typeFalse, 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: 6, week_end: 0 }) === false);
  ok('A22 排期 week_end 非法串不再回落 start（类型不符应拒）',
    identity.tagIsFresh(row(6, typeFalse, 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: 6, week_end: 'abc' }) === false);
  ok('A23 排期起止倒置不再产生 7 周命中（类型不符应拒）',
    identity.tagIsFresh(row(7, typeFalse, 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: 8, week_end: 6 }) === false);
  ok('A24 排期 week_end 缺失仍按单周 week_start 处理（6 周命中 / 10 周不命中）',
    identity.tagIsFresh(row(6, '', 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: 6 }) === true &&
    identity.tagIsFresh(row(10, '', 'cs_001'), { id: 'cs_001', name: '早孕检查', week_start: 6 }) === false);

  // A8 无效 row/item 不再误接受
  ok('A25 row=null / 数组 / 非对象 → false（不再空自述一律接受）',
    identity.tagIsFresh(null, cs1) === false && identity.tagIsFresh([], cs1) === false && identity.tagIsFresh('x', cs1) === false);
  ok('A26 item=null / 字符串 / 数组 → false',
    identity.tagIsFresh(row(6, '', 'cs_001'), null) === false && identity.tagIsFresh(row(6, '', 'cs_001'), 'x') === false &&
    identity.tagIsFresh(row(6, '', 'cs_001'), []) === false);

  // A9 summarizeCompleted 健壮性与 weeks
  const badSchedule = noThrow(() => identity.summarizeCompleted([row(6, '早孕检查', 'cs_001', '2026-09-23')], [null, 'junk', [], { id: 123 }, SCHEDULE[0]]));
  ok('A27 排期数组混入 null/字符串/数组/数字 id 不炸，合法条目仍生效',
    !badSchedule.threw && badSchedule.value.ids.has('cs_001') && badSchedule.value.atById.cs_001 === '2026-09-23', JSON.stringify(badSchedule));
  const badRows = noThrow(() => identity.summarizeCompleted({}, SCHEDULE));
  ok('A28 completedRows 非数组（对象）不抛，返回空集合',
    !badRows.threw && badRows.value.ids.size === 0 && badRows.value.weeks.size === 0, JSON.stringify(badRows));
  const mixedRows = [
    { gestational_week: '6', notes: '', checkup_date: '' },
    { gestational_week: 'abc', notes: '', checkup_date: '' },
    { gestational_week: [7], notes: '', checkup_date: '' },
    { gestational_week: '0x08', notes: '', checkup_date: '' },
    { gestational_week: '1e1', notes: '', checkup_date: '' },
    { gestational_week: null, notes: '', checkup_date: '' },
    { gestational_week: -1, notes: '', checkup_date: '' },
    { gestational_week: 12.5, notes: '', checkup_date: '' },
  ];
  const mixedSum = identity.summarizeCompleted(mixedRows, SCHEDULE);
  const weeksArr = Array.from(mixedSum.weeks);
  ok('A29 weeks 只记有效数值孕周（"6"→6、12.5 保留；脏值/null/负数不入）',
    weeksArr.length === 2 && weeksArr.includes(6) && weeksArr.includes(12.5) && !weeksArr.includes('6'), JSON.stringify(weeksArr));
  ok('A30 weeks.has(6) 命中（修正字符串 "6" 与数字 6 的 Set 失配）', mixedSum.weeks.has(6) === true);
  const staleRow = row(8, 'B超检查胎心胎芽', 'cs_002', '2026-08-01');
  const freshRow = row(12, 'NT检查（早期唐筛）', 'cs_002', '2026-11-20');
  const staleSum = identity.summarizeCompleted([staleRow, freshRow, null, 'junk'], SCHEDULE);
  ok('A31 陈旧行不覆盖真完成日期，异常行被跳过',
    staleSum.ids.has('cs_002') && staleSum.atById.cs_002 === '2026-11-20', JSON.stringify(staleSum.atById));
}

// ================= B. diet-filter + diet route =================
console.log('\n== B. 食谱孕周筛选（diet-filter.js + routes/diet.js） ==');
if (diet.__loadError) {
  ok('B 模块可加载且导出 4 个函数', false, diet.__loadError);
} else {
  ok('B 模块可加载且导出 4 个函数', !diet.__loadError && typeof diet.weekToStage === 'function' &&
    typeof diet.matchesWeekStage === 'function' && typeof diet.parseWeekValue === 'function' &&
    typeof diet.pickSpinWeek === 'function', diet.__loadError || '');

  const wk = diet.weekToStage;
  ok('B1 weekToStage 边界保持（-1/0 preparing、13 early、14/27 mid、28/42 late、43/50 nursing）',
    wk(-1) === 'preparing' && wk(0) === 'preparing' && wk(13) === 'early' && wk(14) === 'mid' &&
    wk(27) === 'mid' && wk(28) === 'late' && wk(42) === 'late' && wk(43) === 'nursing' && wk(50) === 'nursing');
  ok('B2 weekToStage 非法输入返回 null（字符串/null/undefined/NaN/Infinity/布尔/数组/对象）',
    wk('12') === null && wk(null) === null && wk(undefined) === null && wk(NaN) === null &&
    wk(Infinity) === null && wk(-Infinity) === null && wk(true) === null && wk([]) === null &&
    wk({}) === null && wk('abc') === null);

  const mkRecipe = (weeks, stages) => ({ suitable_weeks: weeks, suitable_stage: stages });
  const m = diet.matchesWeekStage;
  ok('B3 正常配方仍按周窗×阶段双过滤（early 12 命中 / 15 不命中 / 0 不命中）',
    m(mkRecipe([6, 13], ['early']), 12) === true &&
    m(mkRecipe([6, 13], ['early']), 15) === false &&
    m(mkRecipe([6, 13], ['early']), 0) === false);
  ok('B4 正常产后配方仍不套周窗（nursing week=43/50 命中，42 不命中）',
    m(mkRecipe([0, 42], ['nursing']), 43) === true &&
    m(mkRecipe([0, 42], ['nursing']), 50) === true &&
    m(mkRecipe([0, 42], ['nursing']), 42) === false);
  ok('B5 非法 week 不再 coercion 成 0/1/12（空串/null/true/数组/十六进制/科学计数均不匹配）',
    m(mkRecipe([0, 42], ['preparing']), '') === false &&
    m(mkRecipe([0, 42], ['preparing']), null) === false &&
    m(mkRecipe([0, 42], ['early']), true) === false &&
    m(mkRecipe([0, 42], ['early']), [12]) === false &&
    m(mkRecipe([0, 42], ['early']), '0x0c') === false &&
    m(mkRecipe([0, 42], ['early']), '1e1') === false &&
    m(mkRecipe([0, 42], ['early']), '12') === false);
  ok('B6 合法 null/undefined suitable_weeks 仍走默认 [0,42]（不误伤缺字段的老菜）',
    m({ suitable_stage: ['early'] }, 12) === true && m({ suitable_weeks: null, suitable_stage: ['early'] }, 12) === true);
  ok('B7 suitable_stage 不是数组（字符串/对象）fail-closed，不再跳过阶段校验',
    m(mkRecipe([0, 42], 'early'), 12) === false && m(mkRecipe([0, 42], { 0: 'early' }), 12) === false);
  ok('B8 suitable_stage 为空数组/缺失 fail-closed', m(mkRecipe([0, 42], []), 12) === false && m({ suitable_weeks: [0, 42] }, 12) === false);
  ok('B9 suitable_weeks 非数组（字符串/对象/0/空串/false）fail-closed，不再无条件跳过周窗',
    m(mkRecipe('0-42', ['early']), 12) === false && m(mkRecipe({ 0: 0, 1: 42 }, ['early']), 12) === false &&
    m(mkRecipe(0, ['early']), 12) === false && m(mkRecipe('', ['early']), 12) === false && m(mkRecipe(false, ['early']), 12) === false);
  ok('B10 suitable_weeks 长度不为 2（[]/[0]/[0,42,99]）fail-closed',
    m(mkRecipe([], ['early']), 12) === false && m(mkRecipe([0], ['early']), 12) === false && m(mkRecipe([0, 42, 99], ['early']), 12) === false);
  ok('B11 suitable_weeks 元素非有限数字（字符串/NaN）fail-closed',
    m(mkRecipe(['0', 42], ['early']), 12) === false && m(mkRecipe([NaN, 42], ['early']), 12) === false);
  ok('B12 非对象/数组 recipe 返回 false', m(null, 12) === false && m('x', 12) === false && m([], 12) === false);
  ok('B12b suitable_weeks 起点为负 fail-closed（-5..10 不把 0 周放进来）',
    m(mkRecipe([-5, 10], ['preparing']), 0) === false);

  const pw = typeof diet.parseWeekValue === 'function' ? diet.parseWeekValue : () => NaN;
  ok('B13 parseWeekValue 保留合法整数（数字/字符串/前后空白/负数/+号/四位数）',
    pw(0) === 0 && pw(43) === 43 && pw('12') === 12 && pw(' 12 ') === 12 && pw('-1') === -1 &&
    pw('+12') === 12 && pw('9999') === 9999 && pw('-9999') === -9999);
  ok('B14 parseWeekValue 拒绝脏串/越界/非整数/非字符串对象，统一回落 0',
    pw('12abc') === 0 && pw('0x0a') === 0 && pw('1e1') === 0 && pw('12.5') === 0 &&
    pw('10000') === 0 && pw('-10000') === 0 && pw(10000) === 0 && pw(-10000) === 0 &&
    pw(12.5) === 0 && pw(Infinity) === 0 &&
    pw(true) === 0 && pw([12]) === 0 && pw({}) === 0 && pw(null) === 0 && pw(undefined) === 0);
  const ps = typeof diet.pickSpinWeek === 'function' ? diet.pickSpinWeek : () => NaN;
  ok('B15 pickSpinWeek 优先级：query 非空以 query 为准；query=0 不被 body 顶掉；脏 query 不回落 body',
    ps(undefined, '12') === 12 && ps('', '12') === 12 && ps('   ', '12') === 12 &&
    ps('0', '20') === 0 && ps(0, 20) === 0 && ps('43', '20') === 43 && ps('12abc', '20') === 0 &&
    ps(['12'], '20') === 0);

  ok('B16 diet.js 导入 parseWeekValue/pickSpinWeek 且 GET /recipes 用 parseWeekValue',
    /parseWeekValue,\s*pickSpinWeek,\s*weekToStage,\s*matchesWeekStage/.test(dietRouteSrc) &&
    /const week = parseWeekValue\(req\.query\.week\);/.test(dietRouteSrc));
  ok('B17 diet.js /diet/spin 用 pickSpinWeek，不再 parseInt(req.query.week) / parseInt(body.week)',
    /const week = pickSpinWeek\(req\.query\.week, body\.week\);/.test(dietRouteSrc) &&
    !/parseInt\(req\.query\.week\)/.test(dietRouteSrc) && !/parseInt\(body\.week\)/.test(dietRouteSrc));
  ok('B18 diet.js 四处路由错误响应不再回传内部 error.message（统一固定中文）',
    !/message:\s*error\.message/.test(dietRouteSrc) &&
    dietRouteSrc.includes("message: '获取食谱失败，请稍后重试'") &&
    dietRouteSrc.includes("message: '获取推荐食谱失败，请稍后重试'") &&
    dietRouteSrc.includes("message: '获取食材安全信息失败，请稍后重试'") &&
    dietRouteSrc.includes("message: '搜索食材失败，请稍后重试'"));
  ok('B19 食物安全搜索 keyword 只收字符串并忽略英文大小写（非字符串不 trim 炸错）',
    /typeof keywordRaw === 'string' \? keywordRaw\.trim\(\) : ''/.test(dietRouteSrc) &&
    /keyword\.toLowerCase\(\)/.test(dietRouteSrc) && /nameLower\.includes\(kw\)/.test(dietRouteSrc));
  ok('B20 食物安全分类 query 非字符串/空白直接回 1001 未找到该分类',
    /typeof categoryRaw !== 'string' \|\| !categoryRaw\.trim\(\)/.test(dietRouteSrc));
}

// ================= C. custom-record 定义校验 =================
console.log('\n== C. 自定义记录项定义（custom-record-rules.js + route） ==');
if (custom.__loadError) {
  ok('C 校验服务可加载且导出核心函数', false, custom.__loadError);
} else {
  ok('C 校验服务可加载且导出核心函数', !custom.__loadError && typeof custom.validatePayload === 'function' &&
    typeof custom.normalizeStoredTypes === 'function' && typeof custom.sameName === 'function' &&
    typeof custom.generateTypeId === 'function', custom.__loadError || '');

  const vp = custom.validatePayload;
  ok('C1 非普通对象 body（null/数组/字符串）明确拒绝', !!vp(null).error && !!vp([]).error && !!vp('x').error);
  ok('C2 名称非字符串（数字/布尔/对象）拒绝，不再 String() coercion',
    !!vp({ name: 123, kind: 'text' }).error && !!vp({ name: true, kind: 'text' }).error && !!vp({ name: {}, kind: 'text' }).error);
  ok('C3 kind 非字符串（数组 ["text"] / 数字）拒绝，不再 String(["text"]) 变 text',
    !!vp({ name: 'x', kind: ['text'] }).error && !!vp({ name: 'x', kind: 1 }).error);
  ok('C4 长度按 Unicode 码点：16 个 emoji 名称可过、17 个被拒（旧 length 32 误拒）',
    !vp({ name: '😀'.repeat(16), kind: 'text' }).error && !!vp({ name: '😀'.repeat(17), kind: 'text' }).error);
  ok('C5 单位按码点：10 个 emoji 可过、11 个被拒',
    !vp({ name: 'x', kind: 'number', unit: '😀'.repeat(10) }).error &&
    !!vp({ name: 'x', kind: 'number', unit: '😀'.repeat(11) }).error);
  ok('C6 选项按码点：20 个 emoji 可过、21 个被拒',
    !vp({ name: 'x', kind: 'option', options: ['😀'.repeat(20)] }).error &&
    !!vp({ name: 'x', kind: 'option', options: ['😀'.repeat(21)] }).error);
  ok('C7 名称/单位/选项/图标拒绝控制字符与零宽字符',
    !!vp({ name: '体\u0000重', kind: 'text' }).error && !!vp({ name: '体\u200b重', kind: 'text' }).error &&
    !!vp({ name: 'x', kind: 'number', unit: 'm\nl' }).error &&
    !!vp({ name: 'x', kind: 'option', options: ['a\u0000'] }).error &&
    !!vp({ name: 'x', kind: 'text', icon: '💧\u200b' }).error);
  ok('C8 单位/图标非字符串拒绝；文本/选项型 unit 仍忽略',
    !!vp({ name: 'x', kind: 'number', unit: 123 }).error && !!vp({ name: 'x', kind: 'text', icon: ['💧'] }).error &&
    !vp({ name: 'x', kind: 'text', unit: 123 }).error);
  ok('C9 选项非数组/字符串（数字/对象）拒绝，不再变成 "[object Object]" 选项',
    !!vp({ name: 'x', kind: 'option', options: 123 }).error && !!vp({ name: 'x', kind: 'option', options: { a: 1 } }).error);
  ok('C10 选项数组混入非字符串（数字/null）拒绝，不再静默转字符串',
    !!vp({ name: 'x', kind: 'option', options: ['a', 2] }).error && !!vp({ name: 'x', kind: 'option', options: ['a', null] }).error);
  const optStr = vp({ name: 'x', kind: 'option', options: '讲故事，听音乐、讲故事\n散步' });
  ok('C11 选项字符串拆分/去空白/去重（含换行分隔），顺序稳定',
    !optStr.error && JSON.stringify(optStr.value.options) === JSON.stringify(['讲故事', '听音乐', '散步']), JSON.stringify(optStr));
  const optArr = vp({ name: 'x', kind: 'option', options: ['  a ', '', 'a', 'b'] });
  ok('C12 选项数组去空白/空项/去重', !optArr.error && JSON.stringify(optArr.value.options) === JSON.stringify(['a', 'b']), JSON.stringify(optArr));
  ok('C13 选项为空/全空白仍返回至少 1 个选项错误', !!vp({ name: 'x', kind: 'option', options: ' , ，\n ' }).error && !!vp({ name: 'x', kind: 'option', options: [] }).error);
  ok('C14 选项数量上限 12（12 过 / 13 拒）',
    !vp({ name: 'x', kind: 'option', options: Array.from({ length: 12 }, (_, i) => 'o' + i) }).error &&
    !!vp({ name: 'x', kind: 'option', options: Array.from({ length: 13 }, (_, i) => 'o' + i) }).error);
  ok('C15 图标超过 4 个码点截断；缺省/空白回落默认 📝；纯空白名称仍拒',
    vp({ name: 'x', kind: 'text', icon: '💧💧💧💧💧' }).value.icon === '💧💧💧💧' &&
    vp({ name: 'x', kind: 'text', icon: '   ' }).value.icon === '📝' && !!vp({ name: '   ', kind: 'text' }).error);
  ok('C16 文本/选项型 unit 归一为空串；number 型 options 归一为空数组',
    vp({ name: 'x', kind: 'text', unit: 'ml' }).value.unit === '' &&
    vp({ name: 'x', kind: 'option', options: ['a'], unit: 'g' }).value.unit === '' &&
    vp({ name: 'x', kind: 'number', unit: ' kg ', options: ['a'] }).value.options.length === 0 &&
    vp({ name: 'x', kind: 'number', unit: ' kg ' }).value.unit === 'kg');

  const ns = custom.normalizeStoredTypes;
  ok('C17 非数组落库 JSON 归一为空数组', Array.isArray(ns(null)) && ns(null).length === 0 && ns({}) .length === 0 && ns('x').length === 0);
  const good = { id: 'cr_abc123', name: ' 喝水 ', kind: 'number', unit: ' ml ', icon: '💧', color: '#0ea5e9', createdAt: 't1', updatedAt: 't2' };
  const badList = [
    null, 'x', [],
    { id: 'bad', name: 'x', kind: 'text' },
    { id: 'cr_bad-id', name: 'x', kind: 'text' },
    { id: 123, name: 'x', kind: 'text' },
    { id: 'cr_noid', name: '   ', kind: 'text' },
    { id: 'cr_badkind', name: 'x', kind: 'banana' },
    { id: 'cr_ctrl', name: '体\u0000重', kind: 'text' },
    { id: 'cr_optempty', name: '空选项', kind: 'option', options: [] },
    { id: 'cr_optbad', name: '坏选项', kind: 'option', options: 'a,b' },
    good,
    { ...good, name: '重复 id 应丢' },
  ];
  const norm = ns(badList);
  ok('C18 落库脏项（非法 id/名字/kind/控制符/空选项/重复 id/非对象）被丢弃，合法项保留并归一',
    norm.length === 1 && norm[0].id === 'cr_abc123' && norm[0].name === '喝水' && norm[0].unit === 'ml' &&
    norm[0].kind === 'number' && norm[0].options.length === 0 && norm[0].icon === '💧' &&
    norm[0].color === '#0ea5e9' && norm[0].createdAt === 't1' && norm[0].updatedAt === 't2', JSON.stringify(norm));
  const norm2 = ns([
    { id: 'cr_n1', name: 'x'.repeat(30), kind: 'number', unit: 'u'.repeat(20), icon: '🌡️🌡️🌡️🌡️🌡️', color: 'red; background:url(x)', createdAt: 123 },
    { id: 'cr_o1', name: '选项', kind: 'option', options: [' ' + 'a'.repeat(25) + ' ', '  b ', 'b', 123, '', 'b'], unit: 'ignored', icon: null },
  ]);
  ok('C19 落库超长字段按码点截断；坏颜色回落默认色；非字符串时间归 null',
    norm2.length === 2 && Array.from(norm2[0].name).length === 16 && norm2[0].unit.length === 10 &&
    Array.from(norm2[0].icon).length === 4 && norm2[0].color === '#0ea5e9' && norm2[0].createdAt === null,
    JSON.stringify(norm2[0]));
  ok('C20 落库选项归一：trim / 去重 / 丢弃非字符串与空值 / 截断 20 码点 / 丢弃非 number 的 unit',
    norm2.length === 2 && norm2[1].unit === '' && norm2[1].options.length === 2 &&
    norm2[1].options[0].length === 20 && norm2[1].options[1] === 'b' && norm2[1].icon === '📝',
    JSON.stringify(norm2[1]));
  const many = Array.from({ length: 35 }, (_, i) => ({ id: 'cr_' + String(i).padStart(4, '0'), name: 'n' + i, kind: 'text' }));
  ok('C21 落库定义超过 30 条只保留前 30 条', ns(many).length === 30);
  ok('C22 落库颜色只认 6 位十六进制（大写/带空白可接受，脏串回退默认）',
    ns([{ ...good, color: ' #0EA5E9 ' }])[0].color === '#0EA5E9' &&
    ns([{ ...good, color: 'javascript:alert(1)' }])[0].color === '#0ea5e9');
  ok('C23 sameName 忽略首尾空白与英文大小写；空名不与空名算重名；非字符串不命中',
    custom.sameName('Weight', ' weight ') === true && custom.sameName('体重', ' 体重 ') === true &&
    custom.sameName('', '') === false && custom.sameName(123, '123') === false);
  const id1 = custom.generateTypeId([]);
  const ids = new Set(Array.from({ length: 50 }, () => custom.generateTypeId([])));
  const existing = id1 ? [{ id: id1 }] : [];
  const id2 = custom.generateTypeId(existing);
  ok('C24 generateTypeId 生成 cr_+12 位小写 hex 且查重（50 次无重复 / 不与已有 id 相同）',
    typeof id1 === 'string' && /^cr_[0-9a-f]{12}$/.test(id1) && ids.size === 50 && id2 !== id1 && /^cr_[0-9a-f]{12}$/.test(id2));

  ok('C25 custom-record.js 改为引用 custom-record-rules 服务并保留 CONFIG_KEY 字面量',
    /require\('\.\.\/services\/custom-record-rules'\)/.test(customRouteSrc) &&
    /CONFIG_KEY = 'custom_record_types'/.test(customRouteSrc));
  ok('C26 路由走 validatePayload/normalizeStoredTypes/sameName/generateTypeId（loadTypes 归一 + 新建/改名重名检查 + 新 id）',
    /validatePayload\(req\.body\)/.test(customRouteSrc) && /normalizeStoredTypes\(parsed\)/.test(customRouteSrc) &&
    (customRouteSrc.match(/sameName\(/g) || []).length >= 2 &&
    /const id = generateTypeId\(list\);/.test(customRouteSrc));
  ok('C27 路由错误响应不再回传内部 e.message（4 个 catch 固定中文）',
    !/message:\s*e\.message/.test(customRouteSrc) &&
    customRouteSrc.includes("message: '获取自定义记录项失败，请稍后重试'") &&
    (customRouteSrc.match(/message: '保存失败，请稍后重试'/g) || []).length >= 2 &&
    customRouteSrc.includes("message: '删除失败，请稍后重试'"));
  ok('C28 路由不再用 String(src.*) 做宽松 coercion（校验逻辑全在服务里）',
    !/String\(src\.(name|kind|unit|icon|options)/.test(customRouteSrc) && !/function validatePayload/.test(customRouteSrc));

  // 自定义症状（2026-12-25 用户需求）：复用 custom-record-rules 服务，校验/归一/路由逐一钉住
  const vs = custom.validateSymptomPayload;
  const nss = custom.normalizeStoredSymptoms;
  ok('C29 自定义症状校验/归一函数已导出（与自定义记录项同服务）',
    typeof vs === 'function' && typeof nss === 'function' && custom.MAX_SYMPTOMS === 30 && custom.MAX_SYMPTOM_LEN === 16);
  ok('C30 症状名：空/全空白/非字符串/数组/超长(17 码点)/斜杠/控制符拒绝，正常名 trim 放行，16 码点 emoji 可过',
    !!vs(null).error && !!vs([]).error && !!vs({ name: '   ' }).error && !!vs({ name: 123 }).error
    && !!vs({ name: 'a/b' }).error && !!vs({ name: 'a\\b' }).error && !!vs({ name: '恶\u0000心' }).error
    && !!vs({ name: '😀'.repeat(17) }).error
    && !vs({ name: '😀'.repeat(16) }).error
    && vs({ name: ' 孕吐 ' }).value.name === '孕吐');
  const nsyms = nss([' 孕吐 ', '孕吐', 123, '', 'a/b', null, '腰酸', 'YunTie', 'yuntie', '头晕']);
  ok('C31 落库症状归一：只收字符串、trim、去重（忽略大小写）、丢弃空值/非字符串/带斜杠',
    JSON.stringify(nsyms) === JSON.stringify(['孕吐', '腰酸', 'YunTie', '头晕']), JSON.stringify(nsyms));
  ok('C32 症状归一超 30 个只留前 30；超长单个截断到 16 码点；非数组落库 JSON 归一为空数组',
    nss(Array.from({ length: 35 }, (_, i) => 's' + i)).length === 30
    && Array.from(nss(['x'.repeat(25)])[0]).length === 16
    && nss(null).length === 0 && nss({}).length === 0 && nss('x').length === 0);
  ok('C33 custom-record.js 挂 /custom-symptoms GET/POST/DELETE，存 custom_symptoms，读写走校验/归一/serialize',
    /CONFIG_KEY_SYMPTOMS = 'custom_symptoms'/.test(customRouteSrc)
    && /router\.get\('\/custom-symptoms'/.test(customRouteSrc)
    && /router\.post\('\/custom-symptoms'/.test(customRouteSrc)
    && /router\.delete\('\/custom-symptoms\/:name'/.test(customRouteSrc)
    && /validateSymptomPayload\(req\.body\)/.test(customRouteSrc)
    && /normalizeStoredSymptoms\(parsed\)/.test(customRouteSrc)
    && (customRouteSrc.match(/serialize\(/g) || []).length >= 3);
}

// ================= D. 文档与台账 =================
console.log('\n== D. 文档与未落实台账 ==');
{
  ok('D1 新增 docs/server-domain-rules-hardening.md 并记录三族口径与 Not run',
    domainDocSrc.length > 500 && domainDocSrc.includes('P3-119') &&
    domainDocSrc.includes('checkup-identity') && domainDocSrc.includes('diet-filter') &&
    domainDocSrc.includes('custom-record-rules') && /Not run/.test(domainDocSrc));
  const ledgerLine = findingsSrc.split(/\r?\n/).find((line) => /^\| P3-119 \|/.test(line)) || '';
  const cells = ledgerLine.split('|');
  ok('D2 open-findings.md 有 P3-119 行且为 6 列（无裸 | 列错位）', cells.length === 8, `cells=${cells.length}`);
  ok('D3 P3-119 状态为 closed 且守护套件列非空', /\|\s*closed/.test(ledgerLine) && cells.length === 8 && cells[6].trim().length > 10);
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;