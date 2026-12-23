#!/usr/bin/env node
/**
 * P3-127 配置 / 日志 / 推送路由 / 实时通道 / 存储迁移 边界加固套件
 *
 * 覆盖 7 个 clean 模块共 59 项断言：
 *   L logger.js：脏 level 归一、控制字符/超长清洗、循环 meta 不丢日志、meta 不能覆盖核心字段、
 *                request(null) 不抛、降级 JSON 用 cat/msg、本地时间戳非法 Date 兜底
 *   G routes/logs.js：lines 严格解析、过滤参数只收单值、RAW 行也过过滤、listLogFiles 单条坏文件跳过、
 *                     clear 只删轮转历史保留当前日志与非日志文件、stats levelCounts 原型安全、GET 数组 query 不炸
 *   A routes/app-config.js：key/value 严格归一、保留键/危险键隐藏、GET 单键名无效、POST setup 字段校验、
 *                           check-path 长度/控制字符/普通文件/探针清理/软链越界复判
 *   S storage-migrate.js：skip 列表、标识符引用、LIKE 转义、UPDATE 失败不落标记、目录内目标防递归复制
 *   P push-channel-router.js / push.js：limit/filter/query 字段/记录 id 严格解析、默认「产检」不再 undefined、
 *                                        config/body 非对象拒绝、结果与错误文案清洗限长
 *   W websocket.js：type 大小写归一、网关重复/空白身份拒绝、Server error 监听、close 卸载 upgrade 监听
 *
 * 支持 PJ_COH_LOGGER / PJ_COH_LOGS / PJ_COH_APP_CONFIG / PJ_COH_STORAGE /
 *      PJ_COH_PUSH_CHANNEL / PJ_COH_PUSH / PJ_COH_WS 指向改前副本做 Red Check
 *      （改前副本须临时放到原目录，保证相对 require 可解析，跑完即删）。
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

function pick(envName, relPath) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(SERVER, relPath);
}

const LOGGER_PATH = pick('PJ_COH_LOGGER', 'logger.js');
const LOGS_PATH = pick('PJ_COH_LOGS', 'routes/logs.js');
const APP_CONFIG_PATH = pick('PJ_COH_APP_CONFIG', 'routes/app-config.js');
const STORAGE_PATH = pick('PJ_COH_STORAGE', 'storage-migrate.js');
const PUSH_CHANNEL_PATH = pick('PJ_COH_PUSH_CHANNEL', 'routes/push-channel-router.js');
const PUSH_PATH = pick('PJ_COH_PUSH', 'routes/push.js');
const WS_PATH = pick('PJ_COH_WS', 'websocket.js');

const logsRouter = require(LOGS_PATH);
const appConfigRouter = require(APP_CONFIG_PATH);
const storageMigrate = require(STORAGE_PATH);

const T = path.join(os.tmpdir(), `pj-config-ops-${process.pid}`);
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
function runChild(name, code, envExtra, cwd) {
  const script = path.join(T, `${name}.js`);
  fs.writeFileSync(script, code, 'utf8');
  const rr = spawnSync(process.execPath, [script], {
    env: Object.assign({}, process.env, envExtra),
    cwd: cwd || process.cwd(),
    encoding: 'utf8',
    timeout: 40000,
  });
  const marker = '__RESULT__';
  let result = null;
  const lines = String(rr.stdout || '').split(/\r?\n/);
  for (const line of lines) {
    if (line.startsWith(marker)) {
      try { result = JSON.parse(line.slice(marker.length)); } catch (e) { /* 断言里报 */ }
    }
  }
  return { status: rr.status, result, stdout: String(rr.stdout || ''), stderr: String(rr.stderr || '') };
}

(async () => {
  // =========================================================================
  // L. logger.js（独立子进程 + 临时目录，避免全局 init 污染）
  // =========================================================================
  console.log('\n[L] logger.js 输入归一 / 循环 meta / 降级与封顶');

  const logDir = path.join(T, 'log-dir');
  const logResultFile = path.join(T, 'logger-result.json');
  const loggerChild = [
    `const fs = require('fs');`,
    `const path = require('path');`,
    `const logger = require(${JSON.stringify(LOGGER_PATH)});`,
    `const dir = ${JSON.stringify(logDir)};`,
    `logger.init(dir);`,
    `const out = {};`,
    `out.hasHelpers = typeof logger._normalizeLevel === 'function' && typeof logger._cleanLogText === 'function' && typeof logger._localTimestamp === 'function';`,
    `out.levelError = out.hasHelpers ? logger._normalizeLevel('error') : null;`,
    `out.levelBogus = out.hasHelpers ? logger._normalizeLevel('bogus') : null;`,
    `out.levelNull = out.hasHelpers ? logger._normalizeLevel(null) : null;`,
    `out.badTs = out.hasHelpers ? logger._localTimestamp(new Date('invalid')) : '';`,
    `out.cleanCat = out.hasHelpers ? logger._cleanLogText(' a\\n\\u0000b ' + 'x'.repeat(100), 60, 'app') : '';`,
    `let threw = null;`,
    `try {`,
    `  logger.info('测试', 'normal', { reqId: 'r1' });`,
    `  const circ = { a: 1 }; circ.self = circ;`,
    `  logger.info('测试', 'circular', circ);`,
    `  logger.request(null);`,
    `  const meta = JSON.parse('{"ts":"1999-01-01T00:00:00.000","level":"ERROR","cat":"EVIL","msg":"EVIL","__proto__":{"polluted":true},"keep":"v"}');`,
    `  logger.info(' 测\\n试 ', ' hi\\u0000there ', meta);`,
    `  logger.error('错误', 'bad');`,
    `} catch (e) { threw = e.message; }`,
    `out.threw = threw;`,
    `logger.flush();`,
    `setTimeout(() => { logger.flush(); setTimeout(() => {`,
    `  const appPath = path.join(dir, 'app.jsonl');`,
    `  const errPath = path.join(dir, 'error.jsonl');`,
    `  out.appLines = fs.existsSync(appPath) ? fs.readFileSync(appPath, 'utf8').split('\\n').filter(Boolean) : [];`,
    `  out.errLines = fs.existsSync(errPath) ? fs.readFileSync(errPath, 'utf8').split('\\n').filter(Boolean) : [];`,
    `  out.files = fs.readdirSync(dir);`,
    `  fs.writeFileSync(${JSON.stringify(logResultFile)}, JSON.stringify(out));`,
    `  process.exit(0);`,
    `}, 300); }, 250);`,
  ].join('\n');
  const lr = runChild('logger-child', loggerChild, {
    LOG_LEVEL: 'DEBUG', STORAGE_DIR: path.join(T, 'log-storage'),
  });
  let lres = lr.result;
  if (!lres && fs.existsSync(logResultFile)) {
    try { lres = JSON.parse(fs.readFileSync(logResultFile, 'utf8')); } catch (e) { /* 断言里报 */ }
  }
  check('L0 logger 子进程跑通（临时目录）', lr.status === 0 && !!lres,
    { status: lr.status, err: lr.stderr.slice(-300), out: lr.stdout.slice(-200) });
  const L = lres || {};
  check('L1 脏级别归一：error→ERROR / bogus→INFO / null→INFO',
    L.levelError === 'ERROR' && L.levelBogus === 'INFO' && L.levelNull === 'INFO',
    JSON.stringify({ e: L.levelError, b: L.levelBogus, n: L.levelNull }));
  check('L2 非法 Date 的本地时间戳回落当前时间（不输出 NaN）',
    typeof L.badTs === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/.test(L.badTs) && !L.badTs.includes('NaN'),
    L.badTs);
  check('L3 分类清洗去控制字符并按码点限长 60',
    typeof L.cleanCat === 'string' && L.cleanCat.length <= 60 && !/[\u0000-\u001f]/.test(L.cleanCat) && L.cleanCat.startsWith('a b'),
    JSON.stringify(L.cleanCat));
  check('L4 日志调用不因循环 meta / request(null) 抛异常', L.threw === null, L.threw);
  const appLines = Array.isArray(L.appLines) ? L.appLines : [];
  const parsedLines = appLines.map((l) => { try { return JSON.parse(l); } catch (e) { return null; } });
  check('L5 循环 meta 日志未丢失且降级行保留 cat/msg',
    parsedLines.some((e) => e && e.cat === '测试' && e.msg === 'circular'),
    JSON.stringify(parsedLines.map((e) => e && { cat: e.cat, msg: e.msg, category: e.category, message: e.message })));
  const overrideLine = parsedLines.find((e) => e && typeof e.msg === 'string' && e.msg.includes('hi there'));
  check('L6 meta 不能覆盖 ts/level/cat/msg，也不接受 __proto__ 污染',
    !!overrideLine && overrideLine.ts !== '1999-01-01T00:00:00.000' && overrideLine.level === 'INFO'
      && overrideLine.cat === '测 试' && overrideLine.msg === 'hi there' && overrideLine.keep === 'v'
      && Object.prototype.polluted === undefined,
    JSON.stringify(overrideLine));
  const reqLine = parsedLines.find((e) => e && e.cat === 'HTTP' && typeof e.msg === 'string' && e.msg.includes('→ 0'));
  check('L7 logger.request(null) 安全落一条 HTTP 日志（不崩、不丢）', !!reqLine, JSON.stringify(reqLine));
  const errLines = Array.isArray(L.errLines) ? L.errLines : [];
  check('L8 ERROR 日志同步写入 error.jsonl', errLines.some((l) => { try { return JSON.parse(l).msg === 'bad'; } catch (e) { return false; } }), errLines.length);
  check('L9 日志文件已创建（app.jsonl / error.jsonl）',
    Array.isArray(L.files) && L.files.includes('app.jsonl') && L.files.includes('error.jsonl'), JSON.stringify(L.files));

  // =========================================================================
  // G. routes/logs.js（纯 helper + GET 处理器 + 临时文件清理）
  // =========================================================================
  console.log('\n[G] routes/logs.js 查询解析 / RAW 过滤 / 清理保留当前日志');

  const parseLines = logsRouter._parseLines;
  const linesCases = [
    ['0', 1], ['-5', 200], ['abc', 200], ['10.5', 200], ['1e3', 200], ['0x10', 200],
    ['9'.repeat(400), 5000], ['99999', 5000], [' 25 ', 25], [['10'], 200], [10, 10], [0, 1], [-5, 200],
  ];
  const linesGot = linesCases.map(([v]) => {
    const r = safe(() => parseLines(v));
    return r.threw ? 'THREW' : r.value;
  });
  check('G1 lines 严格解析矩阵（数字/小数/科学计数/十六进制/数组/超长）',
    typeof parseLines === 'function' && linesGot.every((g, i) => g === linesCases[i][1]),
    JSON.stringify({ got: linesGot, expected: linesCases.map((x) => x[1]) }));

  const cleanFilter = logsRouter._cleanFilterText;
  const cf = safe(() => [
    cleanFilter(' error ', { maxLen: 20, upper: true }),
    cleanFilter('a\nb', { maxLen: 20 }),
    cleanFilter(['x'], { maxLen: 20 }),
    cleanFilter('x'.repeat(50), { maxLen: 10 }),
  ]);
  check('G2 过滤参数只收单值、去控制字符、按码点限长、数组归 null',
    !cf.threw && cf.value[0] === 'ERROR' && cf.value[1] === 'a b' && cf.value[2] === null && cf.value[3] === 'x'.repeat(10),
    cf.threw ? cf.error.message : JSON.stringify(cf.value));

  const parseSource = logsRouter._parseSource;
  const srcGot = safe(() => [parseSource('error'), parseSource(' ALL '), parseSource('bogus'), parseSource(['all'])]);
  check('G3 source 仅 app/error/all，其余回落 app（含数组）',
    !srcGot.threw && srcGot.value[0] === 'error' && srcGot.value[1] === 'all' && srcGot.value[2] === 'app' && srcGot.value[3] === 'app',
    srcGot.threw ? srcGot.error.message : JSON.stringify(srcGot.value));

  const jsonlFile = path.join(T, 'sample.jsonl');
  fs.writeFileSync(jsonlFile, [
    JSON.stringify({ ts: '2026-01-01T10:00:00.000', level: 'INFO', cat: '配置', msg: 'ok' }),
    JSON.stringify({ ts: '2026-01-01T10:00:01.000', level: 'ERROR', cat: '推送', msg: 'boom' }),
    'null',
    'broken line',
    JSON.stringify({ ts: '2026-01-01T10:00:02.000', level: 'INFO', msg: 'no-cat' }),
  ].join('\n') + '\n', 'utf8');
  const readJsonl = logsRouter._readJsonl;
  const errOnly = safe(() => readJsonl(jsonlFile, 50, { level: 'error' }));
  check('G4 level 过滤排除 RAW/null/缺 level 行，仅留匹配 ERROR 行',
    !errOnly.threw && Array.isArray(errOnly.value) && errOnly.value.length === 1 && errOnly.value[0].msg === 'boom',
    errOnly.threw ? errOnly.error.message : JSON.stringify(errOnly.value));
  const catOnly = safe(() => readJsonl(jsonlFile, 50, { category: '推送' }));
  check('G5 category 过滤排除 RAW/null/缺 cat 行，仅留「推送」分类',
    !catOnly.threw && Array.isArray(catOnly.value) && catOnly.value.length === 1 && catOnly.value[0].cat === '推送',
    catOnly.threw ? catOnly.error.message : JSON.stringify(catOnly.value));
  const searchRaw = safe(() => readJsonl(jsonlFile, 50, { search: 'broken' }));
  check('G6 RAW 行可被 search 命中且形状为 {level:"RAW"}；坏 JSON 不抛',
    !searchRaw.threw && Array.isArray(searchRaw.value) && searchRaw.value.length === 1
      && searchRaw.value[0].level === 'RAW' && String(searchRaw.value[0].msg).includes('broken'),
    searchRaw.threw ? searchRaw.error.message : JSON.stringify(searchRaw.value));
  const nonObj = safe(() => readJsonl(jsonlFile, 50, { search: 'null' }));
  check('G7 JSON 合法非对象（null）按 RAW 处理，不因 entry.level 读取抛错',
    !nonObj.threw && Array.isArray(nonObj.value) && nonObj.value.some((e) => e.level === 'RAW' && e.msg === 'null'),
    nonObj.threw ? nonObj.error.message : JSON.stringify(nonObj.value));
  const tail2 = safe(() => readJsonl(jsonlFile, 2, {}));
  check('G8 lineCount=2 只返回最后 2 条', !tail2.threw && Array.isArray(tail2.value) && tail2.value.length === 2
    && tail2.value[0].level === 'RAW' && tail2.value[1].msg === 'no-cat',
  tail2.threw ? tail2.error.message : JSON.stringify(tail2.value));
  const missing = safe(() => readJsonl(path.join(T, 'missing.jsonl'), 10, {}));
  const asDir = safe(() => readJsonl(T, 10, {}));
  check('G9 文件不存在 / 路径是目录时返回 [] 不抛',
    !missing.threw && Array.isArray(missing.value) && missing.value.length === 0
      && !asDir.threw && Array.isArray(asDir.value) && asDir.value.length === 0,
    JSON.stringify({ missing: missing.threw ? missing.error.message : missing.value, dir: asDir.threw ? asDir.error.message : asDir.value }));

  const listDir = path.join(T, 'list-logs');
  fs.mkdirSync(listDir, { recursive: true });
  fs.writeFileSync(path.join(listDir, 'app.jsonl'), '{}\n');
  fs.writeFileSync(path.join(listDir, 'error.jsonl'), '{}\n');
  fs.writeFileSync(path.join(listDir, 'notes.txt'), 'keep');
  fs.mkdirSync(path.join(listDir, 'weird.log'));
  const listed = safe(() => logsRouter._listLogFiles(listDir));
  check('G10 文件列表跳过目录型 .log、只回 .jsonl/.log 普通文件',
    !listed.threw && Array.isArray(listed.value) && listed.value.length === 2
      && listed.value.every((f) => f.name === 'app.jsonl' || f.name === 'error.jsonl'),
    listed.threw ? listed.error.message : JSON.stringify(listed.value));

  const isRot = logsRouter._isRotatedLogFile;
  const rotCases = [['app.1.jsonl', true], ['error.12.log', true], ['app.jsonl', false], ['error.jsonl', false],
    ['notes.txt', false], ['app.x.jsonl', false], [null, false]];
  const rotGot = rotCases.map(([v]) => { const r = safe(() => isRot(v)); return r.threw ? 'THREW' : r.value; });
  check('G11 轮转历史文件名判定矩阵（当前日志/非日志不动）',
    typeof isRot === 'function' && rotGot.every((g, i) => g === rotCases[i][1]),
    JSON.stringify({ got: rotGot, expected: rotCases.map((x) => x[1]) }));

  const clearDir = path.join(T, 'clear-logs');
  fs.mkdirSync(clearDir, { recursive: true });
  fs.writeFileSync(path.join(clearDir, 'app.jsonl'), 'old-app\n');
  fs.writeFileSync(path.join(clearDir, 'error.jsonl'), 'old-err\n');
  fs.writeFileSync(path.join(clearDir, 'app.1.jsonl'), 'old-1\n');
  fs.writeFileSync(path.join(clearDir, 'error.2.jsonl'), 'old-2\n');
  fs.writeFileSync(path.join(clearDir, 'app.3.log'), 'old-3\n');
  fs.writeFileSync(path.join(clearDir, 'notes.txt'), 'keep-me');
  const clearRes = safe(() => logsRouter._clearLogFiles({
    app: path.join(clearDir, 'app.jsonl'),
    error: path.join(clearDir, 'error.jsonl'),
  }, clearDir));
  check('G12 清空日志保留当前 app/error 文件（存在且为空），只删轮转历史',
    !clearRes.threw && fs.existsSync(path.join(clearDir, 'app.jsonl')) && fs.readFileSync(path.join(clearDir, 'app.jsonl'), 'utf8') === ''
      && fs.existsSync(path.join(clearDir, 'error.jsonl')) && fs.readFileSync(path.join(clearDir, 'error.jsonl'), 'utf8') === ''
      && !fs.existsSync(path.join(clearDir, 'app.1.jsonl')) && !fs.existsSync(path.join(clearDir, 'error.2.jsonl'))
      && !fs.existsSync(path.join(clearDir, 'app.3.log')),
    clearRes.threw ? clearRes.error.message : JSON.stringify(clearRes.value));
  check('G13 清理日志不动同目录非日志文件 notes.txt',
    fs.existsSync(path.join(clearDir, 'notes.txt')) && fs.readFileSync(path.join(clearDir, 'notes.txt'), 'utf8') === 'keep-me');

  const sum = logsRouter._summarizeLevels;
  const levels = safe(() => sum([
    '{"level":"INFO"}', '{"level":"INFO"}', '{"level":"ERROR"}', '{"level":"__proto__"}',
    '{"level":"constructor"}', '{"level":123}', 'null', 'broken',
  ]));
  check('G14 stats levelCounts 脏 level 归 UNKNOWN，__proto__/constructor 不钻原型',
    !levels.threw && levels.value.INFO === 2 && levels.value.ERROR === 1 && levels.value.UNKNOWN === 3
      && !Object.prototype.hasOwnProperty.call(levels.value, '__proto__'),
    levels.threw ? levels.error.message : JSON.stringify(levels.value));

  // GET /logs 数组 query 不再把筛选函数打挂
  const getLogsLayer = logsRouter.stack.find((l) => l.route && l.route.path === '/logs' && l.route.methods.get);
  const getLogsHandler = getLogsLayer ? getLogsLayer.route.stack[getLogsLayer.route.stack.length - 1].handle : null;
  const getLogsRes = await new Promise((resolve) => {
    if (!getLogsHandler) return resolve({ __missing: true });
    const res = { json: (o) => resolve(o) };
    try {
      getLogsHandler({ query: { lines: ['10', '20'], level: ['ERROR'], category: {}, search: ['x'], source: ['all'] } }, res);
    } catch (e) { resolve({ __threw: e.message }); }
  });
  check('G15 GET /logs 收到数组/对象 query 时正常返回 code 0，不报 1001',
    getLogsRes && getLogsRes.code === 0 && getLogsRes.data && getLogsRes.data.filters.level === null
      && getLogsRes.data.filters.category === null && getLogsRes.data.filters.source === 'app',
    JSON.stringify(getLogsRes && { code: getLogsRes.code, filters: getLogsRes.data && getLogsRes.data.filters, message: getLogsRes.message }));

  // =========================================================================
  // A. routes/app-config.js（纯 helper + 子进程真实 sql.js 临时库）
  // =========================================================================
  console.log('\n[A] routes/app-config.js key/value 归一 / 保留键 / setup 与 check-path');

  const ac = appConfigRouter;
  const keyCases = [
    [' settings ', 'settings'], ['custom_record_types', 'custom_record_types'],
    ['', null], [null, null], [123, null], ['a\nb', null], ['x'.repeat(129), null],
    ['__proto__', null], ['constructor', null], ['prototype', null], ['__hidden_keys', null],
  ];
  const keyGot = keyCases.map(([v]) => { const r = safe(() => ac._normalizeConfigKey(v)); return r.threw ? 'THREW' : r.value; });
  check('A1 配置 key 归一矩阵（trim / 控制字符 / 超长 / 危险键）',
    typeof ac._normalizeConfigKey === 'function' && keyGot.every((g, i) => g === keyCases[i][1]),
    JSON.stringify({ got: keyGot, expected: keyCases.map((x) => x[1]) }));

  const reservedGot = safe(() => [
    ac._isReservedKey('restore_code_hash'), ac._isReservedKey(' RESTORE_CODE_x '),
    ac._isReservedKey('secret_foo'), ac._isReservedKey('secretary'), ac._isReservedKey(['secret_a']),
  ]);
  check('A2 保留键判定：restore_code/secret 前缀大小写不敏感，secretary 不误伤',
    !reservedGot.threw && reservedGot.value[0] === true && reservedGot.value[1] === true
      && reservedGot.value[2] === true && reservedGot.value[3] === false && reservedGot.value[4] === false,
    reservedGot.threw ? reservedGot.error.message : JSON.stringify(reservedGot.value));

  const hiddenGot = safe(() => [
    ac._isHiddenKey('restore_code_hash'), ac._isHiddenKey('__proto__'), ac._isHiddenKey('__hidden_keys'),
    ac._isHiddenKey('good_key'), ac._isHiddenKey(123), ac._isHiddenKey('  '),
  ]);
  check('A3 整表隐藏键：保留键 + 原型危险键 + __hidden_keys + 空键',
    !hiddenGot.threw && hiddenGot.value.every((v, i) => v === (i < 3 || i >= 4)),
    hiddenGot.threw ? hiddenGot.error.message : JSON.stringify(hiddenGot.value));

  const valCases = [
    ['text', true, 'text'], ['', true, ''], [123, true, '123'], [false, true, 'false'],
    [null, false], [undefined, false], [{ a: 1 }, false], [['x'], false],
    [NaN, false], [Infinity, false], ['a\u0000b', false], ['x'.repeat(100001), false],
  ];
  const valGot = valCases.map(([v]) => { const r = safe(() => ac._normalizeConfigValue(v)); return r.threw ? { threw: r.error.message } : r.value; });
  check('A5 配置 value 只收字符串/有限数字/布尔并转 TEXT，对象数组 NaN/NUL/超长拒绝',
    typeof ac._normalizeConfigValue === 'function'
      && valGot.every((g, i) => Boolean(g && g.ok) === valCases[i][1] && (valCases[i][1] ? g.value === valCases[i][2] : true)),
    JSON.stringify(valGot.map((g, i) => [valCases[i][0] && String(valCases[i][0]).slice(0, 12), g && g.ok, g && g.value])));

  const fieldGot = safe(() => [
    ac._validateSetupField(undefined, '存储目录', 1024),
    ac._validateSetupField('   ', '阶段', 32),
    ac._validateSetupField(' 早期 ', '阶段', 32),
    ac._validateSetupField({}, '阶段', 32),
    ac._validateSetupField('a\u0000b', '阶段', 32),
    ac._validateSetupField('x'.repeat(41), '宝宝小名', 40),
  ]);
  check('A6 setup 字段校验：空缺省 / trim / 非字符串 / 控制字符 / 超长',
    !fieldGot.threw && fieldGot.value[0].empty === true && fieldGot.value[1].empty === true
      && fieldGot.value[2].value === '早期' && fieldGot.value[3].ok === false
      && fieldGot.value[4].ok === false && fieldGot.value[5].ok === false,
    fieldGot.threw ? fieldGot.error.message : JSON.stringify(fieldGot.value));

  const underRoot = path.join(path.sep, 'data', 'share');
  const underGot = safe(() => [
    ac._isUnderOrEqual(path.join(underRoot, 'a'), underRoot),
    ac._isUnderOrEqual(underRoot, underRoot),
    ac._isUnderOrEqual(underRoot + '2', underRoot),
    ac._isUnderOrEqual('/x', ''),
  ]);
  check('A7 路径包含判定：子路径/相等命中，兄弟前缀与空根拒绝',
    !underGot.threw && underGot.value[0] === true && underGot.value[1] === true
      && underGot.value[2] === false && underGot.value[3] === false,
    underGot.threw ? underGot.error.message : JSON.stringify(underGot.value));

  const writableDir = path.join(T, 'writable-dir');
  fs.mkdirSync(writableDir, { recursive: true });
  const writableFile = path.join(T, 'writable-file.txt');
  fs.writeFileSync(writableFile, 'x');
  const dwGot = safe(() => [ac._dirWritable(writableDir), ac._dirWritable(writableFile), ac._dirWritable(path.join(T, 'nope'))]);
  check('A8 _dirWritable：目录 true，普通文件/不存在 false',
    !dwGot.threw && dwGot.value[0] === true && dwGot.value[1] === false && dwGot.value[2] === false,
    dwGot.threw ? dwGot.error.message : JSON.stringify(dwGot.value));

  const shareRoot = path.join(T, 'share-root');
  const outsideRoot = path.join(T, 'outside-root');
  fs.mkdirSync(shareRoot, { recursive: true });
  fs.mkdirSync(outsideRoot, { recursive: true });
  const junctionPath = path.join(shareRoot, 'link-out');
  let linked = false;
  try {
    fs.symlinkSync(outsideRoot, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
    linked = true;
  } catch (e) { /* 断言里报 */ }
  const realGot = linked ? safe(() => {
    const real = ac._realWithAncestor(path.join(junctionPath, 'new-child'));
    return { real, inside: ac._isUnderOrEqual(real, ac._realWithAncestor(shareRoot)) };
  }) : { threw: true, error: new Error('symlink/junction create failed') };
  check('A9 软链/联接点下的不存在子路径解析到真实外部目录（越界复判失败）',
    !realGot.threw && realGot.value.inside === false && realGot.value.real.toLowerCase().includes('outside-root'),
    realGot.threw ? realGot.error.message : JSON.stringify(realGot.value));

  // ---- 子进程：真实 sql.js 临时库 + 路由 handler 直调 ----
  const acChild = [
    `const fs = require('fs');`,
    `const path = require('path');`,
    `const db = require(${JSON.stringify(path.join(SERVER, 'db.js'))});`,
    `const router = require(${JSON.stringify(APP_CONFIG_PATH)});`,
    `const shareRoot = process.env.PJ_COH_SHARE;`,
    `const outsideRoot = process.env.PJ_COH_OUTSIDE;`,
    `function getHandler(routePath, method) {`,
    `  const layer = router.stack.find(l => l.route && l.route.path === routePath && l.route.methods && l.route.methods[method]);`,
    `  if (!layer) return null;`,
    `  const stack = layer.route.stack;`,
    `  return stack[stack.length - 1].handle;`,
    `}`,
    `function invoke(handler, req) {`,
    `  return new Promise((resolve) => {`,
    `    if (!handler) return resolve({ __missing: true });`,
    `    let done = false;`,
    `    const res = { json: (o) => { if (!done) { done = true; resolve(o); } } };`,
    `    let ret;`,
    `    try { ret = handler(Object.assign({ query: {}, params: {}, body: undefined }, req), res); }`,
    `    catch (e) { resolve({ __threw: e.message }); return; }`,
    `    if (ret && typeof ret.then === 'function') ret.catch(e => { if (!done) { done = true; resolve({ __threw: e.message }); } });`,
    `  });`,
    `}`,
    `(async () => {`,
    `  await db.initDb();`,
    `  const out = {};`,
    `  const rows = [['good_key','v1'],['restore_code_hash','sec'],['secret_token','tok'],['__proto__','p'],['constructor','c'],['__hidden_keys','h']];`,
    `  for (const [k,v] of rows) db.run("INSERT INTO app_config (id, key, value, created_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)", [db.generateId(), k, v]);`,
    `  out.getList = await invoke(getHandler('/app-config', 'get'), { query: {} });`,
    `  out.postNull = await invoke(getHandler('/app-config', 'post'), { body: null });`,
    `  out.postArray = await invoke(getHandler('/app-config', 'post'), { body: [] });`,
    `  out.postKeyObj = await invoke(getHandler('/app-config', 'post'), { body: { key: { a: 1 }, value: 'x' } });`,
    `  out.postKeyProto = await invoke(getHandler('/app-config', 'post'), { body: { key: '__proto__', value: 'x' } });`,
    `  out.postKeyReserved = await invoke(getHandler('/app-config', 'post'), { body: { key: 'restore_code_hash', value: 'x' } });`,
    `  out.postValObj = await invoke(getHandler('/app-config', 'post'), { body: { key: 'k1', value: { a: 1 } } });`,
    `  out.postValArray = await invoke(getHandler('/app-config', 'post'), { body: { key: 'k1', value: ['x'] } });`,
    `  out.postValNull = await invoke(getHandler('/app-config', 'post'), { body: { key: 'k1', value: null } });`,
    `  out.postValUndef = await invoke(getHandler('/app-config', 'post'), { body: { key: 'k1' } });`,
    `  out.postValid = await invoke(getHandler('/app-config', 'post'), { body: { key: ' num_key ', value: 123 } });`,
    `  const numRow = db.queryOne("SELECT value FROM app_config WHERE key = 'num_key'");`,
    `  out.numValue = numRow && numRow.value;`,
    `  out.postUpdate = await invoke(getHandler('/app-config', 'post'), { body: { key: 'num_key', value: false } });`,
    `  const updRow = db.queryOne("SELECT value, updated_at FROM app_config WHERE key = 'num_key'");`,
    `  out.updValue = updRow && updRow.value;`,
    `  out.getReserved = await invoke(getHandler('/app-config/:key', 'get'), { params: { key: 'restore_code_hash' } });`,
    `  out.getBadName = await invoke(getHandler('/app-config/:key', 'get'), { params: { key: 'bad\\u0000key' } });`,
    `  out.getMissing = await invoke(getHandler('/app-config/:key', 'get'), { params: { key: 'nope' } });`,
    `  out.getGood = await invoke(getHandler('/app-config/:key', 'get'), { params: { key: 'good_key' } });`,
    `  out.setupBadBody = await invoke(getHandler('/app-config/setup', 'post'), { body: null });`,
    `  out.setupBadStorage = await invoke(getHandler('/app-config/setup', 'post'), { body: { storage_dir: {} } });`,
    `  out.setupBadStage = await invoke(getHandler('/app-config/setup', 'post'), { body: { stage: ['x'] } });`,
    `  out.setupBadBaby = await invoke(getHandler('/app-config/setup', 'post'), { body: { baby_name: 123 } });`,
    `  out.setupBadDate = await invoke(getHandler('/app-config/setup', 'post'), { body: { due_date: '2026-02-30' } });`,
    `  out.setupOk = await invoke(getHandler('/app-config/setup', 'post'), { body: { baby_name: ' 小星星 ', due_date: '2026-08-20' } });`,
    `  const preg = db.queryOne("SELECT baby_name, last_period_date, due_date FROM pregnancy LIMIT 1");`,
    `  out.preg = preg ? { baby_name: preg.baby_name, lmp: preg.last_period_date, due: preg.due_date } : null;`,
    `  out.setupUpdate = await invoke(getHandler('/app-config/setup', 'post'), { body: { storage_dir: ' ' + shareRoot + ' ', stage: '  early  ', baby_name: ' 小宝 ' } });`,
    `  const srow = db.queryOne("SELECT value FROM app_config WHERE key = 'storage_dir'");`,
    `  const strow = db.queryOne("SELECT value FROM app_config WHERE key = 'stage'");`,
    `  const setupRow = db.queryOne("SELECT value FROM app_config WHERE key = 'setup_completed'");`,
    `  const preg2 = db.queryOne("SELECT baby_name FROM pregnancy LIMIT 1");`,
    `  out.saved = { storage: srow && srow.value, stage: strow && strow.value, setup: setupRow && setupRow.value, baby: preg2 && preg2.baby_name };`,
    `  out.cpMissing = await invoke(getHandler('/app-config/check-path', 'post'), { body: {} });`,
    `  out.cpNonString = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: ['x'] } });`,
    `  out.cpNul = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: shareRoot + '/a\\u0000b' } });`,
    `  out.cpLong = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: shareRoot + '/' + 'x'.repeat(5000) } });`,
    `  out.cpOutside = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: outsideRoot } });`,
    `  out.cpSymlink = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: path.join(shareRoot, 'link-out', 'new-child') } });`,
    `  const filePath = path.join(shareRoot, 'plain.txt'); fs.writeFileSync(filePath, 'x');`,
    `  out.cpFile = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: filePath } });`,
    `  const newDir = path.join(shareRoot, 'new-dir');`,
    `  out.cpNew = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: ' ' + newDir + ' ' } });`,
    `  out.newDirExists = fs.existsSync(newDir);`,
    `  out.probesLeft = fs.existsSync(newDir) ? fs.readdirSync(newDir).filter(f => f.startsWith('.write_test_')) : ['NO_DIR'];`,
    `  out.cpTrailingSpace = await invoke(getHandler('/app-config/check-path', 'post'), { body: { path: '   ' } });`,
    `  console.log('__RESULT__' + JSON.stringify(out));`,
    `  process.exit(0);`,
    `})().catch(e => { console.error(e && e.stack || e); process.exit(2); });`,
  ].join('\n');
  const acRun = runChild('app-config-child', acChild, {
    STORAGE_DIR: path.join(T, 'ac-data'),
    DATABASE_PATH: path.join(T, 'ac-data', 'pj.db'),
    TRIM_DATA_SHARE_PATHS: shareRoot,
    PJ_COH_SHARE: shareRoot,
    PJ_COH_OUTSIDE: outsideRoot,
    LOG_LEVEL: 'SILENT',
  });
  const AR = acRun.result;
  check('A0 app-config 子进程跑通（真实 sql.js 临时库）', acRun.status === 0 && !!AR,
    { status: acRun.status, err: acRun.stderr.slice(-400), out: acRun.stdout.slice(-200) });
  const A = AR || {};
  const gl = A.getList || {};
  check('A10 GET /app-config 隐藏保留键/危险键并计数，不泄漏值、不撞 __hidden_keys',
    gl.code === 0 && gl.data && gl.data.good_key === 'v1' && gl.data.__hidden_keys === 5
      && !Object.prototype.hasOwnProperty.call(gl.data, '__proto__')
      && !Object.prototype.hasOwnProperty.call(gl.data, 'constructor')
      && !Object.prototype.hasOwnProperty.call(gl.data, 'restore_code_hash'),
    JSON.stringify(gl));
  check('A11 POST /app-config 非对象 body（null/数组）拒绝 1001',
    A.postNull && A.postNull.code === 1001 && A.postArray && A.postArray.code === 1001,
    JSON.stringify({ n: A.postNull, a: A.postArray }));
  check('A12 POST /app-config 非法 key（对象 / __proto__ / 保留键）拒绝 1001',
    A.postKeyObj && A.postKeyObj.code === 1001 && A.postKeyProto && A.postKeyProto.code === 1001
      && A.postKeyReserved && A.postKeyReserved.code === 1001,
    JSON.stringify({ o: A.postKeyObj, p: A.postKeyProto, r: A.postKeyReserved }));
  check('A13 POST /app-config 非法 value（对象/数组/null/undefined）拒绝 1001',
    [A.postValObj, A.postValArray, A.postValNull, A.postValUndef].every((x) => x && x.code === 1001),
    JSON.stringify({ o: A.postValObj, a: A.postValArray, n: A.postValNull, u: A.postValUndef }));
  check('A14 POST /app-config 合法数字转文本落库 123，更新 false 落库 "false"',
    A.postValid && A.postValid.code === 0 && A.postValid.data && A.postValid.data.key === 'num_key'
      && A.postValid.data.value === '123' && A.numValue === '123'
      && A.postUpdate && A.postUpdate.code === 0 && A.updValue === 'false',
    JSON.stringify({ valid: A.postValid, num: A.numValue, upd: A.updValue }));
  check('A15 GET /app-config/:key 保留键/非法名/不存在均 1001，合法键回值',
    A.getReserved && A.getReserved.code === 1001 && A.getBadName && A.getBadName.code === 1001
      && A.getMissing && A.getMissing.code === 1001 && A.getGood && A.getGood.code === 0 && A.getGood.data.value === 'v1',
    JSON.stringify({ r: A.getReserved, b: A.getBadName, m: A.getMissing, g: A.getGood }));
  check('A16 POST /app-config/setup 非对象/非字符串字段/非法日期拒绝 1001',
    [A.setupBadBody, A.setupBadStorage, A.setupBadStage, A.setupBadBaby, A.setupBadDate].every((x) => x && x.code === 1001),
    JSON.stringify({ b: A.setupBadBody, s: A.setupBadStorage, st: A.setupBadStage, baby: A.setupBadBaby, d: A.setupBadDate }));
  check('A17 setup 仅填预产期自动派生 LMP（2026-08-20 → 2025-11-13）且小名 trim 落库',
    A.setupOk && A.setupOk.code === 0 && A.preg && A.preg.baby_name === '小星星'
      && A.preg.due === '2026-08-20' && A.preg.lmp === '2025-11-13',
    JSON.stringify({ ok: A.setupOk, preg: A.preg }));
  check('A18 setup 再更新 storage_dir/stage/baby_name 全部 trim 并置 setup_completed=true',
    A.setupUpdate && A.setupUpdate.code === 0 && A.saved && A.saved.baby === '小宝'
      && A.saved.stage === 'early' && A.saved.setup === 'true'
      && A.saved.storage === shareRoot,
    JSON.stringify({ ok: A.setupUpdate, saved: A.saved }));
  check('A19 check-path 缺参/非字符串/NUL/超长/越界/软链越界全部 1001',
    [A.cpMissing, A.cpNonString, A.cpNul, A.cpLong, A.cpOutside, A.cpSymlink].every((x) => x && x.code === 1001),
    JSON.stringify({ m: A.cpMissing, n: A.cpNonString, nul: A.cpNul, l: A.cpLong, o: A.cpOutside, s: A.cpSymlink }));
  check('A20 check-path 指向普通文件：code 0 + exists true + is_writable false + 明确「路径不是目录」',
    A.cpFile && A.cpFile.code === 0 && A.cpFile.data && A.cpFile.data.exists === true
      && A.cpFile.data.is_writable === false && A.cpFile.data.error === '路径不是目录',
    JSON.stringify(A.cpFile));
  check('A21 check-path 新目录可写并清掉随机探针，响应 path 已 trim；空白 path 拒绝',
    A.cpNew && A.cpNew.code === 0 && A.cpNew.data && A.cpNew.data.exists === false
      && A.cpNew.data.is_writable === true && A.cpNew.data.error === null
      && String(A.cpNew.data.path).startsWith(shareRoot) && A.newDirExists === true
      && Array.isArray(A.probesLeft) && A.probesLeft.length === 0
      && A.cpTrailingSpace && A.cpTrailingSpace.code === 1001,
    JSON.stringify({ r: A.cpNew, exists: A.newDirExists, probes: A.probesLeft, blank: A.cpTrailingSpace }));

  // =========================================================================
  // S. storage-migrate.js（helper + 子进程真实临时目录）
  // =========================================================================
  console.log('\n[S] storage-migrate.js skip / SQL 转义 / 改写失败不落标记 / 防递归');

  const skipCases = [['.storage_migrated_v1', true], ['a.db', true], ['a.db-wal', true], ['a.jsonl', true],
    ['a.log', true], ['a.js', true], ['recipes.json', true], ['food_safety_v3.json', true],
    ['checkup_schedule.json', true], ['default_checklist_xx.json', true], ['photo.jpg', false], ['report.pdf', false]];
  const skipGot = skipCases.map(([v]) => { const r = safe(() => storageMigrate._skip(v)); return r.threw ? 'THREW' : r.value; });
  check('S1 迁移 skip 列表矩阵（标记/DB/日志/JS/内置知识库不搬，用户文件照搬）',
    typeof storageMigrate._skip === 'function' && skipGot.every((g, i) => g === skipCases[i][1]),
    JSON.stringify({ got: skipGot, expected: skipCases.map((x) => x[1]) }));

  const quoteRes = safe(() => storageMigrate._quoteIdent('we"ird'));
  check('S2 SQL 标识符双引号转义（表/列名含双引号安全）',
    !quoteRes.threw && quoteRes.value === '"we""ird"', quoteRes.threw ? quoteRes.error.message : quoteRes.value);

  const escapeRes = safe(() => storageMigrate._escapeLike('C:\\a_b%c'));
  check('S3 LIKE 通配符转义：\\ / _ / % 都加反斜杠',
    !escapeRes.threw && escapeRes.value === 'C:\\\\a\\_b\\%c',
    escapeRes.threw ? escapeRes.error.message : JSON.stringify(escapeRes.value));

  const srcDir = path.join(T, 'copy-src');
  const dstDir = path.join(T, 'copy-dst');
  fs.mkdirSync(srcDir, { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'a.jpg'), 'jpg');
  fs.writeFileSync(path.join(srcDir, 'x.db'), 'db');
  fs.writeFileSync(path.join(srcDir, 'recipes.json'), '[]');
  fs.writeFileSync(path.join(srcDir, 'skip.js'), 'x');
  fs.writeFileSync(path.join(srcDir, '.storage_migrated_v1'), 'marker');
  fs.mkdirSync(path.join(srcDir, 'nested'), { recursive: true });
  fs.writeFileSync(path.join(srcDir, 'nested', 'b.pdf'), 'pdf');
  const copyRes = safe(() => storageMigrate._copyDir(srcDir, dstDir));
  check('S4 _copyDir 复制用户文件（含嵌套）并跳过 DB/JS/内置库/标记',
    !copyRes.threw && copyRes.value.copied === 2 && copyRes.value.failed === 0
      && fs.existsSync(path.join(dstDir, 'a.jpg')) && fs.existsSync(path.join(dstDir, 'nested', 'b.pdf'))
      && !fs.existsSync(path.join(dstDir, 'x.db')) && !fs.existsSync(path.join(dstDir, 'recipes.json'))
      && !fs.existsSync(path.join(dstDir, 'skip.js')) && !fs.existsSync(path.join(dstDir, '.storage_migrated_v1')),
    copyRes.threw ? copyRes.error.message : JSON.stringify(copyRes.value));
  const copyAgain = safe(() => storageMigrate._copyDir(srcDir, dstDir));
  check('S5 _copyDir 幂等：目标已存在不重复复制',
    !copyAgain.threw && copyAgain.value.copied === 0 && copyAgain.value.failed === 0,
    copyAgain.threw ? copyAgain.error.message : JSON.stringify(copyAgain.value));
  const copyNested = safe(() => storageMigrate._copyDir(srcDir, path.join(srcDir, 'out-inside')));
  check('S6 _copyDir 目标在源目录内部时拒绝并计 failed（防递归自我复制）',
    !copyNested.threw && copyNested.value.failed === 1 && copyNested.value.copied === 0
      && !fs.existsSync(path.join(srcDir, 'out-inside')),
    copyNested.threw ? copyNested.error.message : JSON.stringify(copyNested.value));

  const legacyRoot = path.join(T, 'legacy_root_%');
  const targetRoot = path.join(T, 'target_root');
  const rewriteCalls = [];
  const fakeDb = {
    queryAll(sql, params) {
      rewriteCalls.push({ type: 'query', sql, params });
      if (sql.includes('sqlite_master')) return [{ name: 'we"ird' }];
      if (sql.startsWith('PRAGMA')) return [{ name: 'col_a' }, { name: 'col b' }];
      if (sql.includes('COUNT(*)')) return [{ n: 2 }];
      return [];
    },
    run(sql, params) {
      rewriteCalls.push({ type: 'run', sql, params });
    },
  };
  const rewriteRes = safe(() => storageMigrate._rewriteDbPaths(fakeDb, legacyRoot, targetRoot));
  const pragmaCall = rewriteCalls.find((c) => c.type === 'query' && c.sql.startsWith('PRAGMA'));
  const updateCalls = rewriteCalls.filter((c) => c.type === 'run');
  check('S7 路径改写：表/列名双引号引用、LIKE 带 ESCAPE 且参数转义 %/_，UPDATE 正常计数',
    !rewriteRes.threw && rewriteRes.value.ok === true && rewriteRes.value.rewritten >= 2
      && pragmaCall && pragmaCall.sql.includes('"we""ird"')
      && updateCalls.length >= 1 && updateCalls.every((c) => c.sql.includes('ESCAPE') && c.sql.includes('"we""ird"'))
      && updateCalls.every((c) => c.params[2].includes('\\%') && c.params[2].includes('\\_')),
    rewriteRes.threw ? rewriteRes.error.message : JSON.stringify({ res: rewriteRes.value, pragma: pragmaCall, updates: updateCalls.slice(0, 2) }));

  const failingRunDb = {
    queryAll(sql) {
      if (sql.includes('sqlite_master')) return [{ name: 'photos' }];
      if (sql.startsWith('PRAGMA')) return [{ name: 'file_path' }];
      if (sql.includes('COUNT(*)')) return [{ n: 3 }];
      return [];
    },
    run() { throw new Error('disk I/O error'); },
  };
  const failRewrite = safe(() => storageMigrate._rewriteDbPaths(failingRunDb, legacyRoot, targetRoot));
  check('S8 UPDATE 失败必须 ok=false（旧版吞异常继续落迁移标记）',
    !failRewrite.threw && failRewrite.value.ok === false,
    failRewrite.threw ? failRewrite.error.message : JSON.stringify(failRewrite.value));

  const badTablesDb = {
    queryAll() { throw new Error('database locked'); },
    run() {},
  };
  const badRewrite = safe(() => storageMigrate._rewriteDbPaths(badTablesDb, legacyRoot, targetRoot));
  check('S9 读取 sqlite_master 失败时 ok=false 且不抛',
    !badRewrite.threw && badRewrite.value.ok === false && badRewrite.value.rewritten === 0,
    badRewrite.threw ? badRewrite.error.message : JSON.stringify(badRewrite.value));

  const smChild = [
    `const fs = require('fs');`,
    `const path = require('path');`,
    `const config = require(${JSON.stringify(path.join(SERVER, 'config.js'))});`,
    `const sm = require(${JSON.stringify(STORAGE_PATH)});`,
    `const out = {};`,
    `// 1) 正常迁移：复制文件 + 落标记`,
    `const work1 = process.env.PJ_COH_SM_WORK1;`,
    `process.chdir(work1);`,
    `fs.mkdirSync(path.join(work1, 'data'), { recursive: true });`,
    `fs.writeFileSync(path.join(work1, 'data', 'photo.jpg'), 'hello');`,
    `fs.writeFileSync(path.join(work1, 'data', 'skip.db'), 'db');`,
    `const target1 = path.join(work1, 'storage');`,
    `config.STORAGE_DIR = target1;`,
    `const okDb = { queryAll(sql) { if (sql.includes('sqlite_master')) return []; return []; }, run() {} };`,
    `sm.migrateStorage(okDb);`,
    `out.normal = { copied: fs.existsSync(path.join(target1, 'photo.jpg')), skipped: !fs.existsSync(path.join(target1, 'skip.db')), marker: fs.existsSync(path.join(target1, '.storage_migrated_v1')) };`,
    `// 2) 数据库 UPDATE 失败：文件复制了但绝不能落标记`,
    `const work2 = process.env.PJ_COH_SM_WORK2;`,
    `process.chdir(work2);`,
    `fs.mkdirSync(path.join(work2, 'data'), { recursive: true });`,
    `fs.writeFileSync(path.join(work2, 'data', 'photo.jpg'), 'hello');`,
    `const target2 = path.join(work2, 'storage');`,
    `config.STORAGE_DIR = target2;`,
    `const failDb = {`,
    `  queryAll(sql) {`,
    `    if (sql.includes('sqlite_master')) return [{ name: 'photos' }];`,
    `    if (sql.startsWith('PRAGMA')) return [{ name: 'file_path' }];`,
    `    if (sql.includes('COUNT(*)')) return [{ n: 1 }];`,
    `    return [];`,
    `  },`,
    `  run() { throw new Error('disk I/O error'); },`,
    `};`,
    `sm.migrateStorage(failDb);`,
    `out.failedRewrite = { copied: fs.existsSync(path.join(target2, 'photo.jpg')), marker: fs.existsSync(path.join(target2, '.storage_migrated_v1')) };`,
    `// 3) 目标在旧数据目录内部：跳过，不创建目标、不落标记`,
    `const work3 = process.env.PJ_COH_SM_WORK3;`,
    `process.chdir(work3);`,
    `fs.mkdirSync(path.join(work3, 'data'), { recursive: true });`,
    `fs.writeFileSync(path.join(work3, 'data', 'photo.jpg'), 'hello');`,
    `const target3 = path.join(work3, 'data', 'storage');`,
    `config.STORAGE_DIR = target3;`,
    `if (typeof sm._copyDir === 'function') {`,
    `  sm.migrateStorage(okDb);`,
    `  out.nested = { targetExists: fs.existsSync(target3), marker: fs.existsSync(path.join(target3, '.storage_migrated_v1')) };`,
    `} else {`,
    `  // 改前副本没有导出 _copyDir：不调用（旧实现会自我递归复制），直接标记未满足`,
    `  out.nested = { skipped: true };`,
    `}`,
    `// 4) 源码保留目标嵌套守卫（行为测试已由 _copyDir 覆盖，旧版不存在 helper）`,
    `out.nestedGuard = typeof sm._copyDir === 'function';`,
    `console.log('__RESULT__' + JSON.stringify(out));`,
    `process.exit(0);`,
  ].join('\n');
  const work1 = path.join(T, 'sm-work1');
  const work2 = path.join(T, 'sm-work2');
  const work3 = path.join(T, 'sm-work3');
  fs.mkdirSync(work1, { recursive: true });
  fs.mkdirSync(work2, { recursive: true });
  fs.mkdirSync(work3, { recursive: true });
  const smRun = runChild('storage-child', smChild, {
    PJ_COH_SM_WORK1: work1, PJ_COH_SM_WORK2: work2, PJ_COH_SM_WORK3: work3,
    LOG_LEVEL: 'SILENT', STORAGE_DIR: path.join(work1, 'unused'),
  });
  const SR = smRun.result || {};
  check('S10 正常迁移复制用户文件并落标记（skip.db 不搬）',
    smRun.status === 0 && SR.normal && SR.normal.copied === true && SR.normal.skipped === true && SR.normal.marker === true,
    JSON.stringify({ status: smRun.status, err: smRun.stderr.slice(-300), r: SR.normal }));
  check('S11 migrateStorage 在数据库改写失败时不落标记（下次启动可重试）',
    SR.failedRewrite && SR.failedRewrite.copied === true && SR.failedRewrite.marker === false,
    JSON.stringify(SR.failedRewrite));
  check('S12 目标目录位于旧数据目录内部时跳过迁移（不创建目标、不落标记、不递归）',
    SR.nested && SR.nested.targetExists === false && SR.nested.marker === false,
    JSON.stringify(SR.nested));

  // =========================================================================
  // P. push-channel-router.js / push.js（stub push-engine + stub auth 子进程）
  // =========================================================================
  console.log('\n[P] push 路由严格解析 / 提醒字段清洗 / 错误与结果限长');

  const pushChild = [
    `const fs = require('fs');`,
    `const path = require('path');`,
    `const SERVER = ${JSON.stringify(SERVER)};`,
    `const calls = [];`,
    `const state = { cfg: { webhook_url: 'https://example.com/hook' }, results: [{ channel: 'wecom', name: '企业微信', success: true }] };`,
    `const stubEngine = {`,
    `  getChannel(k) { return ['wecom','feishu','dingtalk','bark'].includes(k) ? { key: k, name: k } : null; },`,
    `  channelStatus() { return { status: { success: true, message: 'ok' } }; },`,
    `  readChannelConfig() { return state.cfg; },`,
    `  channelConfigSummary() { return { configured: true }; },`,
    `  saveChannelConfig: async (k, b) => { calls.push(['save', k, b]); return { message: 'saved' }; },`,
    `  sendTestMessage: async (k) => { calls.push(['test', k]); return { message: 'sent' }; },`,
    `  manualPushChannel: async (k, id) => { calls.push(['manual', k, id]); return { message: 'pushed' }; },`,
    `  queryPushLogs: (f, c, l) => { calls.push(['logs', f, c, l]); return []; },`,
    `  retryLog: async (id) => { calls.push(['retry', id]); return { message: 'retry ok' }; },`,
    `  recordPushLog: async (...a) => { calls.push(['record', ...a]); return 'log1'; },`,
    `  sendChannelMessage: async (k, cfg, content) => { calls.push(['send', k, cfg, content]); },`,
    `  finishPushLog: async (...a) => { calls.push(['finish', ...a]); },`,
    `  channelList: () => [{ key: 'wecom' }, { key: 'bark' }],`,
    `  pushToAllChannels: async (id, src) => { calls.push(['pushall', id, src]); if (state.pushThrows) throw state.pushThrows; return state.results; },`,
    `};`,
    `const enginePath = require.resolve(path.join(SERVER, 'services', 'push-engine.js'));`,
    `const authPath = require.resolve(path.join(SERVER, 'middleware', 'auth.js'));`,
    `require.cache[enginePath] = { id: enginePath, filename: enginePath, loaded: true, exports: stubEngine };`,
    `require.cache[authPath] = { id: authPath, filename: authPath, loaded: true, exports: { requireAdmin: (req, res, next) => next && next() } };`,
    `const pcr = require(process.env.PJ_COH_PUSH_CHANNEL);`,
    `const pushRoute = require(process.env.PJ_COH_PUSH);`,
    `function getHandler(router, routePath, method) {`,
    `  const layer = router.stack.find(l => l.route && l.route.path === routePath && l.route.methods && l.route.methods[method]);`,
    `  if (!layer) return null;`,
    `  const stack = layer.route.stack;`,
    `  return stack[stack.length - 1].handle;`,
    `}`,
    `function invoke(handler, req) {`,
    `  return new Promise((resolve) => {`,
    `    if (!handler) return resolve({ __missing: true });`,
    `    let done = false;`,
    `    const res = { json: (o) => { if (!done) { done = true; resolve(o); } } };`,
    `    let ret;`,
    `    try { ret = handler(Object.assign({ query: {}, params: {}, body: undefined }, req), res); }`,
    `    catch (e) { resolve({ __threw: e.message }); return; }`,
    `    if (ret && typeof ret.then === 'function') ret.catch(e => { if (!done) { done = true; resolve({ __threw: e.message }); } });`,
    `  });`,
    `}`,
    `function safe(fn) { try { return { value: fn() }; } catch (e) { return { error: e.message }; } }`,
    `(async () => {`,
    `  const out = {};`,
    `  out.helpers = {`,
    `    limits: [undefined, '0', '-1', 'abc', '1.5', '1e3', '0x10', '10', '99999', ' 50 ', ['10']].map(v => { const r = safe(() => pcr._parsePushLogLimit(v)); return r.error ? 'ERR' : r.value; }),`,
    `    filters: ['today', 'week7', 'all', ['today'], ' T '].map(v => { const r = safe(() => pcr._normalizePushFilter(v)); return r.error ? 'ERR' : r.value; }),`,
    `    clean: safe(() => pcr._cleanQueryText(' a\\n\\u0000b ', 5)),`,
    `    qDefault: safe(() => pcr._parseCheckupReminderQuery({})),`,
    `    qArray: safe(() => pcr._parseCheckupReminderQuery({ checkup_name: ['a','b'], checkup_date: '2026-05-20' })),`,
    `    qBadDate: safe(() => pcr._parseCheckupReminderQuery({ checkup_date: '2026-02-30' })),`,
    `    qClean: safe(() => pcr._parseCheckupReminderQuery({ checkup_name: ' NT\\nX', gestational_week: '12+3', checkup_date: '2026-05-20', items: '血常规\\u0000尿常规' })),`,
    `    content: safe(() => pcr._buildCheckupReminderContent({ name: 'NT', gestational_week: '12+3', checkup_date: '2026-05-20', items: '血常规' })),`,
    `    pregIds: [' p1 ', {}, '', 'x'.repeat(200), 'a\\u0000b'].map(v => { const r = safe(() => pcr._normalizePregnancyId(v)); return r.error ? 'ERR' : r.value; }),`,
    `    logIds: [' id1 ', '', 'a\\u0000b'].map(v => { const r = safe(() => pcr._normalizeLogId(v)); return r.error ? 'ERR' : r.value; }),`,
    `  };`,
    `  const chRouter = pcr.createChannelRouter('wecom');`,
    `  calls.length = 0;`,
    `  out.cfgNull = await invoke(getHandler(chRouter, '/wecom/config', 'post'), { body: null });`,
    `  out.cfgArray = await invoke(getHandler(chRouter, '/wecom/config', 'post'), { body: [] });`,
    `  out.cfgNullSaveCalls = calls.filter(c => c[0] === 'save').length;`,
    `  out.cfgOk = await invoke(getHandler(chRouter, '/wecom/config', 'post'), { body: {} });`,
    `  calls.length = 0;`,
    `  out.chLogs1 = await invoke(getHandler(chRouter, '/wecom/push-logs', 'get'), { query: { limit: '1.5', filter: ['today'] } });`,
    `  out.chLogs1Call = calls.find(c => c[0] === 'logs');`,
    `  calls.length = 0;`,
    `  out.chLogs2 = await invoke(getHandler(chRouter, '/wecom/push-logs', 'get'), { query: { limit: '99999', filter: 'week7' } });`,
    `  out.chLogs2Call = calls.find(c => c[0] === 'logs');`,
    `  calls.length = 0;`,
    `  out.chDailyBad = await invoke(getHandler(chRouter, '/wecom/daily-push', 'post'), { body: { pregnancy_id: {} } });`,
    `  out.chDailyBadCalls = calls.filter(c => c[0] === 'manual').length;`,
    `  out.chDailyOk = await invoke(getHandler(chRouter, '/wecom/daily-push', 'post'), { body: { pregnancy_id: '  p1  ' } });`,
    `  out.chDailyCall = calls.find(c => c[0] === 'manual');`,
    `  calls.length = 0;`,
    `  out.chRetryBad = await invoke(getHandler(chRouter, '/wecom/retry/:id', 'post'), { params: { id: 'bad\\u0000' } });`,
    `  out.chRetryBadCalls = calls.filter(c => c[0] === 'retry').length;`,
    `  out.chRetryOk = await invoke(getHandler(chRouter, '/wecom/retry/:id', 'post'), { params: { id: '  id1 ' } });`,
    `  out.chRetryCall = calls.find(c => c[0] === 'retry');`,
    `  calls.length = 0;`,
    `  out.chRemind = await invoke(getHandler(chRouter, '/wecom/send-checkup-reminder', 'post'), {`,
    `    query: { checkup_name: ' NT\\u0000\\n' + 'x'.repeat(100), gestational_week: '12+3', checkup_date: '2026-05-20', items: ['a','b'] },`,
    `  });`,
    `  out.chRemindLog = calls.find(c => c[0] === 'record');`,
    `  out.chRemindSend = calls.find(c => c[0] === 'send');`,
    `  out.chRemindFinish = calls.find(c => c[0] === 'finish');`,
    `  calls.length = 0;`,
    `  out.chRemindDefault = await invoke(getHandler(chRouter, '/wecom/send-checkup-reminder', 'post'), { query: {} });`,
    `  out.chRemindDefaultLog = calls.find(c => c[0] === 'record');`,
    `  calls.length = 0;`,
    `  out.chRemindBadDate = await invoke(getHandler(chRouter, '/wecom/send-checkup-reminder', 'post'), { query: { checkup_date: '2026-02-30' } });`,
    `  out.chRemindBadDateSend = calls.filter(c => c[0] === 'send').length;`,
    `  state.cfg = {};`,
    `  out.chRemindNoCfg = await invoke(getHandler(chRouter, '/wecom/send-checkup-reminder', 'post'), { query: {} });`,
    `  state.cfg = { webhook_url: 'https://example.com/hook' };`,
    `  // push.js generic`,
    `  calls.length = 0;`,
    `  stubEngine.channelList = () => null;`,
    `  out.genChannelsNull = await invoke(getHandler(pushRoute, '/push/channels', 'get'), {});`,
    `  stubEngine.channelList = () => [{ key: 'wecom' }, { key: 'bark' }];`,
    `  calls.length = 0;`,
    `  out.genLogs1 = await invoke(getHandler(pushRoute, '/push/logs', 'get'), { query: { limit: '0x10', filter: ['today'], channel: ['x'] } });`,
    `  out.genLogs1Call = calls.find(c => c[0] === 'logs');`,
    `  calls.length = 0;`,
    `  out.genLogs2 = await invoke(getHandler(pushRoute, '/push/logs', 'get'), { query: { limit: '10', filter: 'week7', channel: '  wecom  ' } });`,
    `  out.genLogs2Call = calls.find(c => c[0] === 'logs');`,
    `  calls.length = 0;`,
    `  out.genRetryBad = await invoke(getHandler(pushRoute, '/push/retry/:id', 'post'), { params: { id: 'a\\u0000' } });`,
    `  out.genRetryBadCalls = calls.filter(c => c[0] === 'retry').length;`,
    `  out.genRetryOk = await invoke(getHandler(pushRoute, '/push/retry/:id', 'post'), { params: { id: ' id1 ' } });`,
    `  out.genRetryCall = calls.find(c => c[0] === 'retry');`,
    `  calls.length = 0;`,
    `  out.genTestBad = await invoke(getHandler(pushRoute, '/push/test/:channel', 'post'), { params: { channel: 'bad!channel' } });`,
    `  out.genTestBadCalls = calls.filter(c => c[0] === 'test').length;`,
    `  out.genTestOk = await invoke(getHandler(pushRoute, '/push/test/:channel', 'post'), { params: { channel: 'wecom' } });`,
    `  out.genTestCall = calls.find(c => c[0] === 'test');`,
    `  calls.length = 0;`,
    `  out.genDailyMissing = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: {} });`,
    `  out.genDailyNull = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: null });`,
    `  out.genDailyArray = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: [] });`,
    `  out.genDailyBadId = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: { pregnancy_id: {} } });`,
    `  out.genDailyBadCalls = calls.filter(c => c[0] === 'pushall').length;`,
    `  state.results = [`,
    `    { channel: 'wecom', name: '企业微信\\nX', success: true },`,
    `    { channel: 'bark', name: 'Bark', success: false, message: 'err\\u0000' + 'x'.repeat(500) },`,
    `  ];`,
    `  out.genDailyPartial = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: { pregnancy_id: '  p1  ' } });`,
    `  out.genDailyCall = calls.find(c => c[0] === 'pushall');`,
    `  state.results = [];`,
    `  out.genDailyEmpty = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: { pregnancy_id: 'p1' } });`,
    `  state.results = [{ channel: 'wecom', name: 'wecom', success: true }];`,
    `  state.pushThrows = new Error('bad\\u0000' + 'y'.repeat(500));`,
    `  out.genDailyThrow = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: { pregnancy_id: 'p1' } });`,
    `  state.pushThrows = Object.assign(new Error('no channel'), { noChannel: true });`,
    `  out.genDailyNoChannel = await invoke(getHandler(pushRoute, '/push/daily-push', 'post'), { body: { pregnancy_id: 'p1' } });`,
    `  state.pushThrows = null;`,
    `  console.log('__RESULT__' + JSON.stringify(out));`,
    `  process.exit(0);`,
    `})().catch(e => { console.error(e && e.stack || e); process.exit(2); });`,
  ].join('\n');
  const pr = runChild('push-child', pushChild, {
    PJ_COH_PUSH_CHANNEL: PUSH_CHANNEL_PATH,
    PJ_COH_PUSH: PUSH_PATH,
    LOG_LEVEL: 'SILENT',
    STORAGE_DIR: path.join(T, 'push-data'),
  });
  const PR = pr.result || {};
  check('P0 push 路由子进程跑通（stub engine/auth）', pr.status === 0 && !!PR,
    { status: pr.status, err: pr.stderr.slice(-400), out: pr.stdout.slice(-200) });
  const PH = PR.helpers || {};
  const expectedLimits = [300, 300, 300, 300, 300, 300, 300, 10, 2000, 50, 300];
  check('P1 push limit 严格解析矩阵（默认 300、上限 2000、小数/科学/十六进制/数组拒绝）',
    Array.isArray(PH.limits) && PH.limits.every((g, i) => g === expectedLimits[i]),
    JSON.stringify({ got: PH.limits, expected: expectedLimits }));
  check('P2 push filter 只认 today/week7，其余归 all',
    Array.isArray(PH.filters) && PH.filters[0] === 'today' && PH.filters[1] === 'week7'
      && PH.filters[2] === 'all' && PH.filters[3] === 'all' && PH.filters[4] === 'all',
    JSON.stringify(PH.filters));
  check('P3 query 文本清洗：换行/NUL 压成单行并限长 5',
    PH.clean && PH.clean.value === 'a b' && !/[\u0000-\u001f]/.test(PH.clean.value),
    JSON.stringify(PH.clean));
  check('P4 产检提醒缺省 query：名称回落「产检」，不出现 undefined',
    PH.qDefault && PH.qDefault.value && PH.qDefault.value.data && PH.qDefault.value.data.name === '产检'
      && PH.qDefault.value.data.checkup_date === '' && PH.qDefault.value.data.items === '',
    JSON.stringify(PH.qDefault));
  check('P5 产检提醒数组 query 被忽略（不拼成 a,b），合法日期保留',
    PH.qArray && PH.qArray.value && PH.qArray.value.data && PH.qArray.value.data.name === '产检'
      && PH.qArray.value.data.checkup_date === '2026-05-20',
    JSON.stringify(PH.qArray));
  const qBadErr = PH.qBadDate && (PH.qBadDate.error || (PH.qBadDate.value && PH.qBadDate.value.error));
  check('P6 产检提醒非法日期 2026-02-30 返回 error',
    typeof qBadErr === 'string' && qBadErr.includes('YYYY-MM-DD'),
    JSON.stringify(PH.qBadDate));
  check('P7 产检提醒字段清洗：控制字符去掉、名称/项目正常',
    PH.qClean && PH.qClean.value && PH.qClean.value.data
      && PH.qClean.value.data.name === 'NT X' && PH.qClean.value.data.gestational_week === '12+3'
      && PH.qClean.value.data.items === '血常规 尿常规',
    JSON.stringify(PH.qClean));
  check('P8 提醒正文格式完整（名称/孕周/日期/项目）',
    PH.content && typeof PH.content.value === 'string' && PH.content.value.includes('📋 产检提醒')
      && PH.content.value.includes('NT\n孕12+3周\n计划日期: 2026-05-20\n检查项目: 血常规\n'),
    JSON.stringify(PH.content));
  check('P9 pregnancy_id / 记录 id 归一矩阵',
    Array.isArray(PH.pregIds) && PH.pregIds[0] === 'p1' && PH.pregIds[1] === null && PH.pregIds[2] === null
      && PH.pregIds[3] === null && PH.pregIds[4] === null
      && Array.isArray(PH.logIds) && PH.logIds[0] === 'id1' && PH.logIds[1] === null && PH.logIds[2] === null,
    JSON.stringify({ p: PH.pregIds, l: PH.logIds }));
  check('P10 渠道 POST config 非对象 body 拒绝 1001 且不调用引擎；对象正常放行',
    PR.cfgNull && PR.cfgNull.code === 1001 && PR.cfgArray && PR.cfgArray.code === 1001
      && PR.cfgNullSaveCalls === 0 && PR.cfgOk && PR.cfgOk.code === 0,
    JSON.stringify({ n: PR.cfgNull, a: PR.cfgArray, calls: PR.cfgNullSaveCalls, ok: PR.cfgOk }));
  check('P11 渠道 push-logs：小数 limit 回 300、数组 filter 归 all；99999 夹到 2000',
    PR.chLogs1 && PR.chLogs1.code === 0 && JSON.stringify(PR.chLogs1Call) === JSON.stringify(['logs', 'all', 'wecom', 300])
      && PR.chLogs2 && PR.chLogs2.code === 0 && JSON.stringify(PR.chLogs2Call) === JSON.stringify(['logs', 'week7', 'wecom', 2000]),
    JSON.stringify({ c1: PR.chLogs1Call, c2: PR.chLogs2Call }));
  check('P12 渠道 daily-push：pregnancy_id 对象拒绝且不调引擎；字符串 trim 后传入',
    PR.chDailyBad && PR.chDailyBad.code === 1001 && PR.chDailyBadCalls === 0
      && PR.chDailyOk && PR.chDailyOk.code === 0 && JSON.stringify(PR.chDailyCall) === JSON.stringify(['manual', 'wecom', 'p1']),
    JSON.stringify({ bad: PR.chDailyBad, badCalls: PR.chDailyBadCalls, call: PR.chDailyCall }));
  check('P13 渠道 retry：控制字符 id 拒绝 1001 不调引擎；合法 id trim 后重试',
    PR.chRetryBad && PR.chRetryBad.code === 1001 && PR.chRetryBadCalls === 0
      && PR.chRetryOk && PR.chRetryOk.code === 0 && JSON.stringify(PR.chRetryCall) === JSON.stringify(['retry', 'id1']),
    JSON.stringify({ bad: PR.chRetryBad, badCalls: PR.chRetryBadCalls, call: PR.chRetryCall }));
  const remLog = Array.isArray(PR.chRemindLog) ? PR.chRemindLog[2] : null;
  const remContent = Array.isArray(PR.chRemindSend) ? PR.chRemindSend[3] : '';
  check('P14 渠道产检提醒：名称清洗截断、日志标题无 undefined、正文无控制字符/数组拼接',
    PR.chRemind && PR.chRemind.code === 0 && typeof remLog === 'string' && remLog.startsWith('产检提醒: NT')
      && !remLog.includes('undefined') && !/[\u0000-\u001f]/.test(remLog)
      && typeof remContent === 'string' && !/[\u0000-\u0009]/.test(remContent)
      && !remContent.includes('a,b') && !remContent.includes('undefined')
      && Array.isArray(PR.chRemindFinish) && PR.chRemindFinish[2] === 'success',
    JSON.stringify({ code: PR.chRemind, log: remLog, content: remContent }));
  check('P15 渠道产检提醒缺省名称日志标题为「产检提醒: 产检」',
    PR.chRemindDefault && PR.chRemindDefault.code === 0
      && Array.isArray(PR.chRemindDefaultLog) && PR.chRemindDefaultLog[2] === '产检提醒: 产检',
    JSON.stringify({ code: PR.chRemindDefault, log: PR.chRemindDefaultLog }));
  check('P16 渠道产检提醒非法日期 1001 且不发送；未配置 1001',
    PR.chRemindBadDate && PR.chRemindBadDate.code === 1001 && PR.chRemindBadDateSend === 0
      && PR.chRemindNoCfg && PR.chRemindNoCfg.code === 1001,
    JSON.stringify({ d: PR.chRemindBadDate, sends: PR.chRemindBadDateSend, noCfg: PR.chRemindNoCfg }));
  check('P17 通用 /push/channels 遇非数组 channelList 返回 [] 不报错',
    PR.genChannelsNull && PR.genChannelsNull.code === 0 && Array.isArray(PR.genChannelsNull.data) && PR.genChannelsNull.data.length === 0,
    JSON.stringify(PR.genChannelsNull));
  check('P18 通用 /push/logs：十六进制 limit 回 300、数组 filter/channel 归一；合法参数 trim',
    PR.genLogs1 && PR.genLogs1.code === 0 && JSON.stringify(PR.genLogs1Call) === JSON.stringify(['logs', 'all', '', 300])
      && PR.genLogs2 && PR.genLogs2.code === 0 && JSON.stringify(PR.genLogs2Call) === JSON.stringify(['logs', 'week7', 'wecom', 10]),
    JSON.stringify({ c1: PR.genLogs1Call, c2: PR.genLogs2Call }));
  check('P19 通用 retry / test 参数校验：非法 id / channel 1001 不调引擎，合法 trim 后调用',
    PR.genRetryBad && PR.genRetryBad.code === 1001 && PR.genRetryBadCalls === 0
      && PR.genRetryOk && PR.genRetryOk.code === 0 && JSON.stringify(PR.genRetryCall) === JSON.stringify(['retry', 'id1'])
      && PR.genTestBad && PR.genTestBad.code === 1001 && PR.genTestBadCalls === 0
      && PR.genTestOk && PR.genTestOk.code === 0 && JSON.stringify(PR.genTestCall) === JSON.stringify(['test', 'wecom']),
    JSON.stringify({ rb: PR.genRetryBad, rc: PR.genRetryCall, tb: PR.genTestBad, tc: PR.genTestCall }));
  check('P20 通用 daily-push：缺 pregnancy_id / null / 数组 / 对象 id 全部 1001 且不推送',
    PR.genDailyMissing && PR.genDailyMissing.code === 1001 && PR.genDailyNull && PR.genDailyNull.code === 1001
      && PR.genDailyArray && PR.genDailyArray.code === 1001 && PR.genDailyBadId && PR.genDailyBadId.code === 1001
      && PR.genDailyBadCalls === 0,
    JSON.stringify({ m: PR.genDailyMissing, n: PR.genDailyNull, a: PR.genDailyArray, b: PR.genDailyBadId, calls: PR.genDailyBadCalls }));
  check('P21 通用 daily-push 部分失败：结果名称/失败原因清洗限长，pregnancy_id trim 后传入',
    PR.genDailyPartial && PR.genDailyPartial.code === 0 && PR.genDailyPartial.data
      && PR.genDailyPartial.data.partial_failed === true
      && JSON.stringify(PR.genDailyCall) === JSON.stringify(['pushall', 'p1', 'manual'])
      && PR.genDailyPartial.data.results[0].name === '企业微信 X'
      && PR.genDailyPartial.data.results[1].message.length <= 300
      && !/[\u0000-\u001f]/.test(PR.genDailyPartial.message)
      && !PR.genDailyPartial.message.includes('y'.repeat(50)),
    JSON.stringify({ res: PR.genDailyPartial, call: PR.genDailyCall }));
  check('P22 通用 daily-push 空结果 1002；异常文案清洗限长；noChannel 映射 1001',
    PR.genDailyEmpty && PR.genDailyEmpty.code === 1002
      && PR.genDailyThrow && PR.genDailyThrow.code === 1002
      && typeof PR.genDailyThrow.message === 'string' && PR.genDailyThrow.message.length <= 300
      && !/[\u0000-\u001f]/.test(PR.genDailyThrow.message)
      && PR.genDailyNoChannel && PR.genDailyNoChannel.code === 1001,
    JSON.stringify({ e: PR.genDailyEmpty, t: PR.genDailyThrow, n: PR.genDailyNoChannel }));

  // =========================================================================
  // W. websocket.js（子进程真实 HTTP upgrade + 源静态检查）
  // =========================================================================
  console.log('\n[W] websocket.js 通道归一 / 网关头 / 生命周期清理');

  const wsChild = [
    `const http = require('http');`,
    `const net = require('net');`,
    `const path = require('path');`,
    `const SERVER = ${JSON.stringify(SERVER)};`,
    `const WS_LIB = require(path.join(SERVER, 'node_modules/ws'));`,
    `const config = require(path.join(SERVER, 'config.js'));`,
    `const { attachWebSocketServer } = require(${JSON.stringify(WS_PATH)});`,
    `const server = http.createServer((q, r) => r.end('ok'));`,
    `const beforeListeners = server.listenerCount('upgrade');`,
    `const handle = attachWebSocketServer(server, '/ws');`,
    `const afterListeners = server.listenerCount('upgrade');`,
    `function rawUpgrade(port, requestLine, extraHeaders) {`,
    `  return new Promise((resolve) => {`,
    `    const c = net.connect(port, '127.0.0.1', () => {`,
    `      c.write(requestLine + '\\r\\nHost: x\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\n'`,
    `        + 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\\r\\nSec-WebSocket-Version: 13\\r\\n'`,
    `        + (extraHeaders || '') + '\\r\\n');`,
    `    });`,
    `    let data = '', done = false;`,
    `    const finish = (r) => { if (!done) { done = true; try { c.destroy(); } catch (_) {} resolve(Object.assign({ data }, r)); } };`,
    `    c.on('data', (d) => { data += d.toString(); });`,
    `    c.on('close', () => finish({ closed: true }));`,
    `    c.on('error', () => finish({ closed: false }));`,
    `    setTimeout(() => finish({ closed: false, timeout: true }), 2000).unref();`,
    `  });`,
    `}`,
    `function wait(ms) { return new Promise(r => setTimeout(r, ms)); }`,
    `server.listen(0, '127.0.0.1', async () => {`,
    `  const port = server.address().port;`,
    `  const out = { beforeListeners, afterListeners };`,
    `  try {`,
    `    const c = new WS_LIB('ws://127.0.0.1:' + port + '/ws?type=TIMER');`,
    `    const msgs = [];`,
    `    c.on('message', d => msgs.push(d.toString()));`,
    `    await new Promise((resolve, reject) => {`,
    `      c.on('open', () => { c.send(JSON.stringify({ type: 'ping' })); setTimeout(resolve, 250); });`,
    `      c.on('error', reject);`,
    `    });`,
    `    out.hello = msgs.some(m => m.includes('"type":"hello"'));`,
    `    out.pong = msgs.some(m => m.includes('"type":"pong"'));`,
    `    out.timerChannel = handle.clients.has('timer') && handle.clients.get('timer').size === 1;`,
    `    await new Promise((resolve) => { c.on('close', () => setTimeout(resolve, 150)); c.close(); });`,
    `    await wait(150);`,
    `    out.cleaned = handle.clients.size === 0;`,
    `    config.APP_MODE = 'fnos';`,
    `    const noAuth = await rawUpgrade(port, 'GET /ws HTTP/1.1', '');`,
    `    const blankAuth = await rawUpgrade(port, 'GET /ws HTTP/1.1', 'X-Trim-Userid:    \\r\\n');`,
    `    const dupAuth = await rawUpgrade(port, 'GET /ws HTTP/1.1', 'X-Trim-Userid: a\\r\\nX-Trim-Userid: b\\r\\n');`,
    `    const goodAuth = await rawUpgrade(port, 'GET /ws HTTP/1.1', 'X-Trim-Userid: 9\\r\\n');`,
    `    config.APP_MODE = 'dev';`,
    `    out.auth = {`,
    `      no: /^HTTP\\/1\\.1 401/.test(noAuth.data),`,
    `      blank: /^HTTP\\/1\\.1 401/.test(blankAuth.data),`,
    `      dup: /^HTTP\\/1\\.1 401/.test(dupAuth.data),`,
    `      good: /^HTTP\\/1\\.1 101/.test(goodAuth.data),`,
    `    };`,
    `    try { handle.wss.clients.forEach((ws) => ws.terminate()); } catch (_) {}`,
    `    await wait(100);`,
    `    await new Promise((resolve) => server.close(resolve));`,
    `    await wait(50);`,
    `    out.afterCloseListeners = server.listenerCount('upgrade');`,
    `  } catch (e) { out.error = e.message; }`,
    `  console.log('__RESULT__' + JSON.stringify(out));`,
    `  process.exit(0);`,
    `});`,
  ].join('\n');
  const wrRun = runChild('ws-child', wsChild, {
    LOG_LEVEL: 'SILENT', APP_MODE: 'dev', STORAGE_DIR: path.join(T, 'ws-data'),
  });
  const WR = wrRun.result || {};
  check('W0 websocket 子进程跑通（真实 HTTP upgrade）', wrRun.status === 0 && !!WR && !WR.error,
    { status: wrRun.status, err: wrRun.stderr.slice(-300), error: WR.error });
  check('W1 ?type=TIMER 归一为 timer 通道，握手 hello / ping pong 正常，断开后 clients 清空',
    WR.hello === true && WR.pong === true && WR.timerChannel === true && WR.cleaned === true,
    JSON.stringify({ h: WR.hello, p: WR.pong, t: WR.timerChannel, c: WR.cleaned }));
  check('W2 fnos 模式：缺头/空白头/重复头（a, b）一律 401，合法身份 101',
    WR.auth && WR.auth.no === true && WR.auth.blank === true && WR.auth.dup === true && WR.auth.good === true,
    JSON.stringify(WR.auth));
  check('W3 挂载时只多一个 upgrade 监听，server.close 后卸载监听（不泄漏）',
    WR.beforeListeners === 0 && WR.afterListeners === 1 && WR.afterCloseListeners === 0,
    JSON.stringify({ b: WR.beforeListeners, a: WR.afterListeners, c: WR.afterCloseListeners }));
  const wsSrc = fs.readFileSync(WS_PATH, 'utf8');
  check('W4 源码保留 MAX_CLIENTS 上限 / wss error 监听 / 两条网关路径',
    wsSrc.includes('MAX_CLIENTS = 200') && wsSrc.includes('wss.clients.size >= MAX_CLIENTS')
      && wsSrc.includes("wss.on('error'") && wsSrc.includes("url.pathname !== '/ws' && url.pathname !== '/app/pregnancyjournal/ws'"),
    'source anchor missing');

  // =========================================================================
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (failures.length) {
    console.log('失败项：');
    failures.forEach((f) => console.log(' - ' + f));
  }
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail > 0 ? 1 : 0);
})().catch((e) => {
  console.error(e && e.stack || e);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(2);
});