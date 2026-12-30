#!/usr/bin/env node
/**
 * 验证套件：记录单位偏好 P3-74（体重 + 饮水 + 体温三项，pj-unit-prefs）
 * + 记录数值小数位偏好（2026-12-27 用户需求：pj-record-precision，0–3 位，默认 2 位）
 *
 * 覆盖：
 *   · utils/units.ts 纯函数用 esbuild 转译后真跑：
 *       - 默认 kg/ml/℃；saveUnitPrefs 写 pj-unit-prefs JSON 并同步老键 pj-weight-unit
 *       - 读优先统一键；统一键缺失时从老键 pj-weight-unit=jin 迁移；坏 JSON/非法字段回落默认
 *       - 体重 1kg=2斤、饮水 1L=1000ml（展示默认合同 ml 取整、L 两位小数）、体温 ℉=℃×9/5+32；录入回显只消浮点噪声不砍位
 *       - 严格数值解析：空白/负数/十六进制/布尔/数组/对象/NaN/Infinity 一律 null
 *       - 范围与文案：L 范围 0–5 / 0.1、℉ 95–107.6 / 0.1；饮水建议 ml↔L 同步；体温阈值仍按 ℃
 *   · utils/record-precision.ts 纯函数/偏好：默认 2 位、非法回落、四舍五入、末尾 0 不补、
 *       localStorage 读写同步、纯函数核心与响应式层分离
 *   · 静态接入：设置页单位 + 数值小数位选择；展示层显式传 recordPrecision.value，录入/编辑回填不传偏好；库内仍存原值
 *   · 兼容：weight-unit.ts 保留旧导出（既有 P3-129 / 体重单位套件继续绿）
 *
 * 可选环境变量（Red/Break Check，指向改前/退化副本）：
 *   PJ_UNITS_TS / PJ_WEIGHT_UNIT_TS / PJ_SETTINGS_VUE / PJ_DASHBOARD_VUE /
 *   PJ_RECORD_VIEW / PJ_ADD_DIALOG / PJ_RECORD_LIST / PJ_STATS_PANEL / PJ_POSTPARTUM_VIEW
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..', '..');
const FRONT = path.join(ROOT, 'frontend');
const esbuild = require(path.join(FRONT, 'node_modules', 'esbuild'));

function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'); }

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; failures.push(name + (detail !== undefined ? '：' + detail : '')); console.log('  ✗ ' + name + (detail !== undefined ? '：' + detail : '')); }
}
function pick(rel, envName) {
  const custom = process.env[envName];
  return custom ? path.resolve(ROOT, custom) : path.join(ROOT, rel);
}
function read(rel, envName) { return fs.readFileSync(pick(rel, envName), 'utf8'); }

const unitsPath = pick('frontend/src/utils/units.ts', 'PJ_UNITS_TS');
let units = null, unitsCode = '', loadErr = '';
try {
  const src = fs.readFileSync(unitsPath, 'utf8');
  const built = esbuild.buildSync({
    stdin: { contents: src, resolveDir: path.dirname(path.join(ROOT, 'frontend/src/utils/units.ts')), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node18', logLevel: 'silent',
  });
  unitsCode = built.outputFiles[0].text;
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', unitsCode)(mod, mod.exports, require);
  units = mod.exports;
} catch (e) { loadErr = e.message; }

function makeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(String(k), String(v)) },
    removeItem(k) { map.delete(k) },
    clear() { map.clear() },
  };
}

console.log('\n[1. units.ts 纯函数]');
ok('units.ts 能用 esbuild 转译并在 node 执行', !!units, loadErr);
if (units) {
  // 默认 + 保存
  global.localStorage = makeStorage();
  let p = units.loadUnitPrefs();
  ok('默认偏好 kg / ml / ℃', p.weight === 'kg' && p.water === 'ml' && p.temp === 'c', JSON.stringify(p));
  p = units.saveUnitPrefs({ weight: 'jin', water: 'l', temp: 'f' });
  const raw = global.localStorage.getItem('pj-unit-prefs');
  ok('saveUnitPrefs 写入统一键 pj-unit-prefs（JSON）', raw && JSON.parse(raw).weight === 'jin' && JSON.parse(raw).water === 'l' && JSON.parse(raw).temp === 'f', raw);
  ok('saveUnitPrefs 同步写老键 pj-weight-unit=jin 兼容旧页面', global.localStorage.getItem('pj-weight-unit') === 'jin');
  p = units.loadUnitPrefs();
  ok('读回统一键偏好', p.weight === 'jin' && p.water === 'l' && p.temp === 'f');

  // 老键迁移
  global.localStorage = makeStorage({ 'pj-weight-unit': 'jin' });
  p = units.loadUnitPrefs();
  ok('统一键缺失时从老键 pj-weight-unit=jin 迁移', p.weight === 'jin' && p.water === 'ml' && p.temp === 'c');
  // 统一键缺 weight 时用老键补
  global.localStorage = makeStorage({ 'pj-unit-prefs': JSON.stringify({ water: 'l' }), 'pj-weight-unit': 'jin' });
  p = units.loadUnitPrefs();
  ok('统一键缺 weight 时由老键补齐，其它字段仍生效', p.weight === 'jin' && p.water === 'l' && p.temp === 'c', JSON.stringify(p));
  // 坏 JSON 回落
  global.localStorage = makeStorage({ 'pj-unit-prefs': '{bad json', 'pj-weight-unit': 'jin' });
  p = units.loadUnitPrefs();
  ok('坏 JSON 不抛异常，回落老键/默认', p.weight === 'jin' && p.water === 'ml' && p.temp === 'c');
  // 非法字段归一
  global.localStorage = makeStorage({ 'pj-unit-prefs': JSON.stringify({ weight: 'lb', water: 'gallon', temp: 'k' }) });
  p = units.loadUnitPrefs();
  ok('非法字段回落默认值', p.weight === 'kg' && p.water === 'ml' && p.temp === 'c');

  // 体重换算
  ok('体重 60 kg ↔ 120 斤', units.toDisplayWeight(60, 'jin') === 120 && units.fromDisplayWeight(120, 'jin') === 60);
  ok('体重展示默认保留旧合同 1 位（60.25 → 60.3）', units.toDisplayWeight(60.25, 'kg') === 60.3 && units.fromDisplayWeight(121, 'jin') === 60.5);
  // 饮水换算（ml / L）
  ok('饮水 1500 ml ↔ 1.5 L', units.toDisplayWater(1500, 'l') === 1.5 && units.fromDisplayWater(1.5, 'l') === 1500);
  ok('饮水展示默认合同 L 2 位 / ml 取整；0.333 L → 333 ml 无浮点噪声', units.toDisplayWater(1750, 'l') === 1.75 && units.fromDisplayWater(0.333, 'l') === 333 && units.toDisplayWater(1500.6, 'ml') === 1501);
  ok('饮水格式化：1500 ml / 1.5 L', units.formatWaterDisplay(1500, 'ml') === '1500 ml' && units.formatWaterDisplay(1500, 'l') === '1.5 L');
  // 体温换算
  ok('体温 36.5℃ ↔ 97.7℉', units.toDisplayTemp(36.5, 'f') === 97.7 && units.fromDisplayTemp(97.7, 'f') === 36.5);
  ok('体温 37.3℃ ↔ 99.1℉、38℃ ↔ 100.4℉', units.toDisplayTemp(37.3, 'f') === 99.1 && units.toDisplayTemp(38, 'f') === 100.4);
  ok('体温 98.6℉ ↔ 37℃', units.fromDisplayTemp(98.6, 'f') === 37);
  ok('体温格式化：36.5 ℃ / 97.7 ℉', units.formatTempDisplay(36.5, 'c') === '36.5 ℃' && units.formatTempDisplay(36.5, 'f') === '97.7 ℉');
  // 录入 / 编辑回显专用换算：只换算单位，不按展示小数位或旧固定位数砍精度
  const bads = ['   ', '0x10', '1e2', true, [], {}, -1, NaN, Infinity, null, undefined];
  ok('录入回显只换算不舍入：61.255 kg ↔ 122.51 斤 / 61.26 kg ↔ 122.52 斤', units.toInputWeight(61.255, 'jin') === 122.51 && units.toInputWeight(61.26, 'jin') === 122.52 && units.toInputWeight(61.255, 'kg') === 61.255);
  ok('录入回显：1500.6 ml ↔ 1.5006 L / 36.55 ℃ ↔ 97.79 ℉', units.toInputWater(1500.6, 'l') === 1.5006 && units.toInputWater(1500.6, 'ml') === 1500.6 && units.toInputTemp(36.55, 'f') === 97.79 && units.toInputTemp(36.55, 'c') === 36.55);
  ok('输入回规范单位保留原值精度（只消浮点噪声，不固定砍 1/2/0 位）', units.fromDisplayWeight(61.255, 'kg') === 61.255 && units.fromDisplayWeight(121.11, 'jin') === 60.555 && units.fromDisplayWater(1.5006, 'l') === 1500.6 && units.fromDisplayWater(1500.6, 'ml') === 1500.6 && units.fromDisplayTemp(97.79, 'f') === 36.55 && units.fromDisplayTemp(36.55, 'c') === 36.55);
  ok('录入回显非法输入同样一律 null', bads.every((v) => units.toInputWeight(v, 'jin') === null) && bads.every((v) => units.toInputWater(v, 'l') === null) && bads.every((v) => units.toInputTemp(v, 'f') === null));

  // 非法输入
  ok('体重：非法值一律 null', bads.every((v) => units.toDisplayWeight(v, 'kg') === null) && units.fromDisplayWeight('   ', 'jin') === null);
  ok('饮水：非法值一律 null', bads.every((v) => units.toDisplayWater(v, 'ml') === null) && units.fromDisplayWater(-5, 'l') === null);
  ok('体温：非法值一律 null', bads.every((v) => units.toDisplayTemp(v, 'c') === null) && units.fromDisplayTemp('abc', 'f') === null);

  // 范围 & 文案 & 标签
  ok('饮水范围：ml 0–5000 / L 0–5 步进 0.1', JSON.stringify(units.waterInputBounds('ml')) === JSON.stringify({ min: 0, max: 5000, step: 50, placeholder: '如：1500' }) && units.waterInputBounds('l').max === 5 && units.waterInputBounds('l').step === 0.1);
  ok('体温范围：℃ 35–42 / ℉ 95–107.6 步进 0.1', units.tempInputBounds('c').min === 35 && units.tempInputBounds('c').max === 42 && units.tempInputBounds('f').min === 95 && units.tempInputBounds('f').max === 107.6 && units.tempInputBounds('f').step === 0.1);
  ok('饮水建议文案随单位换算（1500~1700 ml ↔ 1.5~1.7 L）', /1500~1700 ml/.test(units.waterAdvice('ml')) && /1\.5~1\.7 L/.test(units.waterAdvice('l')) && /孕中晚期约 1\.7 L/.test(units.waterAdvice('l')));
  ok('体温提示阈值仍按 ℃ 写死（37.3℃ / 38℃）', /37\.3℃/.test(units.tempAdvice()) && /38℃/.test(units.tempAdvice()));
  ok('unitLabel 三种指标标签', units.unitLabel('weight', { weight: 'jin', water: 'l', temp: 'f' }) === '斤' && units.unitLabel('water', { weight: 'kg', water: 'l', temp: 'c' }) === 'L' && units.unitLabel('temp', { weight: 'kg', water: 'ml', temp: 'f' }) === '℉');
}

console.log('\n[1b. record-precision.ts 数值小数位偏好]');
let prec = null, precErr = '';
try {
  const src = fs.readFileSync(path.join(ROOT, 'frontend/src/utils/record-precision.ts'), 'utf8');
  const built = esbuild.buildSync({
    stdin: { contents: src, resolveDir: path.join(ROOT, 'frontend/src/utils'), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node18', logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
  prec = mod.exports;
} catch (e) { precErr = e.message; }
ok('record-precision.ts 能用 esbuild 转译并在 node 执行', !!prec, precErr);
if (prec) {
  ok('默认 2 位小数（保留化验单常见 2 位，末尾 0 不补）', prec.DEFAULT_RECORD_PRECISION === 2 && prec.loadRecordPrecision() === 2);
  const norm = prec.normalizeRecordPrecision;
  ok('normalize：0–3 数字与字符串可接受，其余回落默认 2', norm(0) === 0 && norm(3) === 3 && norm('1') === 1 && norm(' 2 ') === 2 && norm(-1) === 2 && norm(4) === 2 && norm(1.5) === 2 && norm('2.5') === 2 && norm(true) === 2 && norm('') === 2 && norm(null) === 2 && norm(undefined) === 2);
  global.localStorage = makeStorage({ 'pj-record-precision': '0' });
  ok('load：读取合法存储值', prec.loadRecordPrecision() === 0);
  global.localStorage = makeStorage({ 'pj-record-precision': '9' });
  ok('load：越界存储值回落默认 2', prec.loadRecordPrecision() === 2);
  global.localStorage = makeStorage({ 'pj-record-precision': 'bad' });
  ok('load：坏存储值回落默认 2', prec.loadRecordPrecision() === 2);
  global.localStorage = makeStorage();
  ok('set：写入 localStorage 并更新响应式偏好', prec.setRecordPrecision(3) === 3 && global.localStorage.getItem('pj-record-precision') === '3' && prec.recordPrecision.value === 3);
  prec.setRecordPrecision(0);
  ok('0 位：四舍五入取整', prec.formatRecordNumber(60.5) === '61' && prec.formatRecordNumber(1.5) === '2' && prec.formatRecordNumber(36.5) === '37');
  prec.setRecordPrecision(1);
  ok('1 位：60.25 → 60.3 / 60.20 → 60.2 / 36.55 → 36.6', prec.formatRecordNumber(60.25) === '60.3' && prec.formatRecordNumber('60.20') === '60.2' && prec.formatRecordNumber(36.55) === '36.6');
  prec.setRecordPrecision(2);
  ok('2 位：60.256 → 60.26 / 1.005 → 1.01（消掉浮点噪声）/ 60 → 60 / 60.20 → 60.2', prec.formatRecordNumber(60.256) === '60.26' && prec.formatRecordNumber(1.005) === '1.01' && prec.formatRecordNumber(60) === '60' && prec.formatRecordNumber('60.20') === '60.2' && prec.formatRecordNumber(1500.6) === '1500.6');
  const exampleTexts = [0, 1, 2, 3].map((p) => { prec.setRecordPrecision(p); return prec.formatRecordNumber(61.255); });
  ok('设置示例 61.255 在 0/1/2/3 位分别显示 61 / 61.3 / 61.26 / 61.255（切换能看出差别）', exampleTexts.join(',') === '61,61.3,61.26,61.255', exampleTexts.join(','));
  prec.setRecordPrecision(2);
  ok('负数对称四舍五入 + 负零归一', prec.formatRecordNumber(-1.005) === '-1.01' && prec.formatRecordNumber(-0.004) === '0' && prec.formatRecordNumber(0) === '0');
  const badNum = ['   ', '0x10', '1e2', true, [], {}, NaN, Infinity, null, undefined, 'abc'];
  ok('非法数值一律返回空串（不伪装成 0）', badNum.every((v) => prec.formatRecordNumber(v) === '') && badNum.every((v) => prec.roundRecordValue(v) === null));
  global.localStorage = makeStorage({ 'pj-record-precision': '1' });
  ok('sync：storage 变化后重新读入', prec.syncRecordPrecisionFromStorage() === 1 && prec.recordPrecision.value === 1);

  // 与 units.ts 联动：显示格式化接受显式 precision（页面展示层传 recordPrecision.value）；不传时保留旧默认合同
  if (unitsCode) {
    const freshUnits = (storageObj) => {
      global.localStorage = makeStorage(storageObj);
      const mod = { exports: {} };
      new Function('module', 'exports', 'require', unitsCode)(mod, mod.exports, require);
      return mod.exports;
    };
    const u = freshUnits({});
    ok('units 默认精度保留旧合同（体重 1 位 / 饮水 ml 取整 L 2 位 / 体温 1 位）', u.formatWeightDisplay(60.25, 'kg') === '60.3 kg' && u.formatWaterDisplay(1500.6, 'ml') === '1501 ml' && u.formatWaterDisplay(1500.6, 'l') === '1.5 L' && u.formatTempDisplay(36.55, 'c') === '36.6 ℃');
    ok('units 显式 2 位：体重 60.25 → 60.25 kg / 体温 36.55 → 36.55 ℃ / 饮水 1500.6 ml → 1500.6 ml', u.formatWeightDisplay(60.25, 'kg', 2) === '60.25 kg' && u.formatTempDisplay(36.55, 'c', 2) === '36.55 ℃' && u.formatWaterDisplay(1500.6, 'ml', 2) === '1500.6 ml' && u.formatWaterDisplay(1500, 'l', 2) === '1.5 L');
    ok('units 显式 0 位：体重 60.5 → 61 kg / 体温 36.6 → 37 ℃ / 饮水 1500.6 ml → 1501 ml', u.formatWeightDisplay(60.5, 'kg', 0) === '61 kg' && u.formatTempDisplay(36.6, 'c', 0) === '37 ℃' && u.formatWaterDisplay(1500.6, 'ml', 0) === '1501 ml');
    ok('units 显式 1 位：体重 60.25 → 60.3 kg / 60.25 kg → 120.5 斤 / 体温 36.55 → 36.6 ℃', u.formatWeightDisplay(60.25, 'kg', 1) === '60.3 kg' && u.formatWeightDisplay(60.25, 'jin', 1) === '120.5 斤' && u.formatTempDisplay(36.55, 'c', 1) === '36.6 ℃');
    ok('units 显式 3 位：体重 60.255 → 60.255 kg / 1.5 L → 1.5 L（末尾 0 不补）', u.formatWeightDisplay(60.255, 'kg', 3) === '60.255 kg' && u.formatWaterDisplay(1500, 'l', 3) === '1.5 L');
    const unitsRaw = fs.readFileSync(path.join(ROOT, 'frontend/src/utils/units.ts'), 'utf8');
    const unitsSrcNoComments = stripComments(unitsRaw);
    ok('units.ts 保持纯函数（只依赖 record-precision-core，不引入 vue 响应式 / storage 监听）', /from '\.\/record-precision-core'/.test(unitsSrcNoComments) && !/from '\.\/record-precision'/.test(unitsSrcNoComments) && !/recordPrecision/.test(unitsSrcNoComments) && !/addEventListener\('storage'/.test(unitsSrcNoComments));
    global.localStorage = makeStorage();
  }
}

console.log('\n[1c. quick-log.ts 可选展示格式化（默认输出不变）]');
let ql = null, qlErr = '';
try {
  const src = fs.readFileSync(path.join(ROOT, 'frontend/src/utils/quick-log.ts'), 'utf8');
  const built = esbuild.buildSync({
    stdin: { contents: src, resolveDir: path.join(ROOT, 'frontend/src/utils'), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node18', logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
  ql = mod.exports;
} catch (e) { qlErr = e.message; }
ok('quick-log.ts 能用 esbuild 独立转译（保持零 import）', !!ql, qlErr);
if (ql && prec) {
  prec.setRecordPrecision(2);
  ok('不传格式化器：默认输出与旧合同逐字一致', ql.describeExisting('fetal_movement', { count: 20, duration: 45 }) === '20 次 · 用时 45 分钟' && ql.previewQuickLog('fetal_movement', 'append', { count: 5 }, { count: 20 }) === '20 + 5 = 25 次胎动');
  prec.setRecordPrecision(0);
  const fmt0 = (n) => prec.formatRecordNumber(n) || String(n);
  ok('传入 0 位格式化器：已记 / 预览数字跟随小数位（累加仍按原始值）', ql.describeExisting('fetal_movement', { count: 20.4, duration: 45.5 }, fmt0) === '20 次 · 用时 46 分钟' && ql.previewQuickLog('fetal_movement', 'append', { count: 0.6 }, { count: 20.4 }, fmt0) === '20 + 1 = 21 次胎动');
  ok('0 位格式化器：四舍五入后算式不成立时退回箭头（20.4 + 0.2 不再显示 20 + 0 = 21）', ql.previewQuickLog('fetal_movement', 'append', { count: 0.2 }, { count: 20.4 }, fmt0) === '20 → 21 次胎动' && /^20\.4 \+ .+ = 20\.\d+ 次胎动$/.test(ql.previewQuickLog('fetal_movement', 'append', { count: 0.2 }, { count: 20.4 })));
  prec.setRecordPrecision(1);
  const fmt1 = (n) => prec.formatRecordNumber(n) || String(n);
  ok('1 位格式化器：20.44 + 0.02 四舍五入后算式不成立 → 箭头 20.4 → 20.5', ql.previewQuickLog('fetal_movement', 'append', { count: 0.02 }, { count: 20.44 }, fmt1) === '20.4 → 20.5 次胎动');
  prec.setRecordPrecision(2);
  const fmt2 = (n) => prec.formatRecordNumber(n) || String(n);
  ok('传入 2 位格式化器：20.4 / 0.6 / 21 原样显示', ql.describeExisting('fetal_movement', { count: 20.4, duration: 45.5 }, fmt2) === '20.4 次 · 用时 45.5 分钟' && ql.previewQuickLog('fetal_movement', 'append', { count: 0.6 }, { count: 20.4 }, fmt2) === '20.4 + 0.6 = 21 次胎动');
}

console.log('\n[2. 静态接入点]');
{
  const settings = read('frontend/src/views/SettingsView.vue', 'PJ_SETTINGS_VUE');
  ok('设置页有「记录单位」三项选择（体重/饮水/体温）', /记录单位/.test(settings) && /setWeightPref/.test(settings) && /setWaterPref/.test(settings) && /setTempPref/.test(settings) && /unitPrefs\.weight/.test(settings) && /unitPrefs\.water/.test(settings) && /unitPrefs\.temp/.test(settings) && /value="jin"/.test(settings) && /value="l"/.test(settings) && /value="f"/.test(settings));
  ok('设置页说明库内仍存规范单位 + 阈值按 ℃', /库里统一按 kg 保存/.test(settings) && /库里统一按 ml 保存/.test(settings) && /库里统一按 ℃ 保存/.test(settings) && /37\.3℃ \/ 38℃/.test(settings));
  ok('设置页有「数值小数位」选择：0–3 位、仅本机展示、库内原始值不变', /数值小数位/.test(settings) && /RECORD_PRECISION_OPTIONS/.test(settings) && /recordPrecision/.test(settings) && /setPrecisionPref/.test(settings) && /RECORD_PRECISION_STORAGE_KEY|record-precision/.test(settings) && /库内仍保存完整原始值/.test(settings) && /导出 \/ 备份不变/.test(settings));
  ok('设置页有随选项联动的小数位示例，并说明越界提醒仍按原始值', /data-testid="record-precision-example"/.test(settings) && /precisionExample = computed/.test(settings) && /precisionExample\.weight/.test(settings) && /precisionExample\.temp/.test(settings) && /formatRecordNumber\(61\.255\)/.test(settings) && /越界提醒仍按原始数值判断/.test(settings));

  const add = read('frontend/src/components/record/AddRecordDialog.vue', 'PJ_ADD_DIALOG');
  ok('添加记录弹窗接入饮水/体温单位换算（computed + bounds + advice）', /from '@\/utils\/units'/.test(add) && /waterDisplayValue/.test(add) && /tempDisplayValue/.test(add) && /waterInputBounds/.test(add) && /tempInputBounds/.test(add) && /waterAdvice/.test(add) && /tempAdvice/.test(add) && /waterUnitLabel/.test(add) && /tempUnitLabel/.test(add));
  ok('添加记录弹窗体重步进随单位（weightInputStep）', /weightInputStep/.test(add));

  const rv = read('frontend/src/views/RecordView.vue', 'PJ_RECORD_VIEW');
  const dayForm = read('frontend/src/views/StatsView/TodayFormCard.vue', 'PJ_STATS_TODAY_FORM');
  const dayRows = read('frontend/src/utils/today-form.ts', 'PJ_STATS_TODAY_FORM_UTIL');
  ok('记录页饮水/体温弹窗按单位展示并回算规范单位', /waterDisplayValue/.test(rv) && /tempDisplayValue/.test(rv) && /fromDisplayWater/.test(rv) && /fromDisplayTemp/.test(rv) && /waterInputBounds/.test(rv) && /tempInputBounds/.test(rv) && /weightInputStep/.test(rv));

  const list = read('frontend/src/components/record/RecordList.vue', 'PJ_RECORD_LIST');
  ok('记录列表饮水/体温/体重显示按单位偏好 + 小数位偏好格式化', /formatWaterDisplay\(r\.water_intake, unitPrefs\.water, recordPrecision\.value\)/.test(list) && /formatTempDisplay\(r\.body_temperature, unitPrefs\.temp, recordPrecision\.value\)/.test(list) && /formatWeightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/.test(list));

  const stats = read('frontend/src/views/StatsView/StatsPanel.vue', 'PJ_STATS_PANEL');
  ok('统计页饮水/体温图表与表按偏好换算', /waterChartValues/.test(stats) && /tempChartValues/.test(stats) && /waterTableData/.test(stats) && /tempTableData/.test(stats) && /toDisplayWater/.test(stats) && /toDisplayTemp/.test(stats));
  ok('统计页饮水/体温单位标签动态', /:unit="waterUnitLabel"/.test(stats) && /:unit="tempUnitLabel"/.test(stats));

  const dash = read('frontend/src/views/DashboardView.vue', 'PJ_DASHBOARD_VUE');
  ok('首页今日体温卡按偏好换算，不再写死 °C', /toDisplayTemp\(r\.body_temperature/.test(dash) && /tempUnitLabel/.test(dash) && !dash.includes("unit: '°C', label: '体温'"));

  const pp = read('frontend/src/views/PostpartumView.vue', 'PJ_POSTPARTUM_VIEW');
  ok('产后页体温/体重输入与展示按偏好换算（库内仍规范）', /tempDisplay/.test(pp) && /weightDisplayVal/.test(pp) && /fromDisplayTemp/.test(pp) && /fromDisplayWeight/.test(pp) && /formatTempDisplay\(r\.body_temperature/.test(pp) && /formatWeightDisplay\(r\.weight/.test(pp) && !pp.includes('体温（℃）') && !pp.includes('体重（kg）'));

  const wuRaw = read('frontend/src/utils/weight-unit.ts', 'PJ_WEIGHT_UNIT_TS');
  const wu = stripComments(wuRaw);
  ok('weight-unit.ts 保留旧导出兼容且默认精度合同不变（第三个参数 precision 默认 1）', /pj-weight-unit/.test(wu) && /export function weightToKg/.test(wu) && /export function weightDisplay\(kg: number \| string \| null \| undefined, unit: WeightUnit = weightUnit\.value, precision: number = 1\)/.test(wu) && /export function formatWeightDisplay\(kg: number \| string \| null \| undefined, unit: WeightUnit = weightUnit\.value, precision: number = 1\)/.test(wu) && /1 kg = 2 斤/.test(wuRaw) && /addEventListener\('storage'/.test(wu) && !/recordPrecision/.test(wu));
  ok('展示层显式把 recordPrecision.value 传给 weightDisplay / formatWeightDisplay（统计 / 首页 / 记录页 / 产后）', /weightDisplay\(Math\.abs\(d\), weightUnit\.value, recordPrecision\.value\)/.test(stats) && /weightDisplay\(v, weightUnit\.value, recordPrecision\.value\)/.test(stats) && /formatWeightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/.test(stats) && /formatWeightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/.test(list) && dayForm.includes('weightUnit: weightUnit.value') && dayRows.includes('formatWeightDisplay(r.weight, unit, p)') && /weightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/.test(dash) && /formatWeightDisplay\(r\.weight, unitPrefs\.weight, recordPrecision\.value\)/.test(pp) && /formatTempDisplay\(r\.body_temperature, unitPrefs\.temp, recordPrecision\.value\)/.test(pp));
  ok('录入 / 编辑回填不传小数位偏好（避免按展示位数取舍后写回库）', !/weightDisplay\([^)]*recordPrecision/.test(add) && !/weightDisplay\([^)]*recordPrecision/.test(rv) && !/toDisplay(?:Water|Temp)\([^)]*recordPrecision/.test(add) && !/toDisplay(?:Water|Temp)\([^)]*recordPrecision/.test(rv) && !/toDisplay(?:Water|Temp|Weight)\([^)]*recordPrecision/.test(pp));
  ok('编辑回填与切换单位走录入专用换算（不按展示位 / 旧 1 位小数舍入原值）', /weightInputDisplay\(r\.weight, weightUnit\.value\)/.test(add) && /weightInputDisplay\(kg, next\)/.test(add) && /toInputWater\(formData\.value\.waterIntake/.test(add) && /toInputTemp\(formData\.value\.bodyTemperature/.test(add) && /weightInputDisplay\(kg, next\)/.test(rv) && /toInputWater\(waterForm\.value\.value/.test(rv) && /toInputTemp\(tempForm\.value\.value/.test(rv) && !add.includes('weightDisplay(r.weight)') && !rv.includes('weightDisplay(kg, next)') && /export function weightInputDisplay/.test(wuRaw) && /toInputTemp\(n, unitPrefs\.temp\)/.test(pp) && /toInputWeight\(n, unitPrefs\.weight\)/.test(pp));
  const qlDlg = read('frontend/src/components/record/QuickLogDialog.vue');
  ok('QuickLogDialog 把小数位格式化器传入纯函数（快捷记录文案跟随偏好）', /from '@\/utils\/record-precision'/.test(qlDlg) && /const recordNumText =/.test(qlDlg) && /describeExisting\(props\.type, activeExisting\.value, recordNumText\)/.test(qlDlg) && /previewQuickLog\(props\.type, mode\.value, form\.value, activeExisting\.value, recordNumText\)/.test(qlDlg));
  ok('HCG 孕周在记录列表与统计页单日概览均按偏好格式化', /formatRecordNumber\(r\.hcg_weeks\)/.test(list) && dayRows.includes('num(r.hcg_weeks)'));

  const metric = read('frontend/src/views/StatsView/MetricCard.vue');
  const custom = read('frontend/src/utils/custom-record.ts');
  const sac = read('frontend/src/utils/gestational-sac.ts');
  ok('记录列表：原始数值走入 formatRecordNumber（TSH / 血糖 / 血压 / 尿酸 / 三围等）', /from '@\/utils\/record-precision'/.test(list) && /formatRecordNumber\(r\.tsh\)/.test(list) && /formatRecordNumber\(r\.blood_glucose_fasting\)/.test(list) && /formatRecordNumber\(r\.blood_pressure_systolic\)/.test(list) && /formatRecordNumber\(r\.blood_pressure_diastolic\)/.test(list) && /formatRecordNumber\(r\.uric_acid\)/.test(list) && /formatRecordNumber\(r\.bust\)/.test(list));
  ok('统计页单日概览：TSH / 孕酮 / 血红蛋白 / 腹围按偏好格式化并带单位',
    dayForm.includes('precision: recordPrecision.value') && dayRows.includes('formatRecordNumberWithPrecision(v, p)')
    && dayRows.includes('const n = num(v)') && ['tsh', 'progesterone', 'hemoglobin', 'abdominal_girth'].every(k => dayRows.includes(`withUnit(r.${k},`)));
  ok('统计页：明细表默认值/多列/附加列/血压三围宫缩走 fmtOptional，文字提醒值走 formatRecordNumber', /fmtOptional\(r\[mainField\]\)/.test(stats) && /fmtOptional\(r\[c\.key\]\)/.test(stats) && /fmtOptional\(r\[opts\.extra\]\)/.test(stats) && /formatRecordNumber\(n\) \|\| String\(n\)/.test(stats) && /k \+ fmtOptional\(v\)/.test(stats) && /fmtOptional\(dur\)/.test(stats) && /format: bpText/.test(stats));
  ok('统计页：体重增重 / 曲线 / 明细表与饮水/体温曲线 / 明细表跟随小数位偏好', /formatRecordNumber\(disp\)/.test(stats) && /toDisplayWater\(v, unitPrefs\.water, recordPrecision\.value\)/.test(stats) && /toDisplayTemp\(v, unitPrefs\.temp, recordPrecision\.value\)/.test(stats) && /formatWaterDisplay\(r\.water_intake, unitPrefs\.water, recordPrecision\.value\)/.test(stats) && /formatTempDisplay\(r\.body_temperature, unitPrefs\.temp, recordPrecision\.value\)/.test(stats) && /weightDisplay\(Math\.abs\(d\), weightUnit\.value, recordPrecision\.value\)/.test(stats) && /weightDisplay\(v, weightUnit\.value, recordPrecision\.value\)/.test(stats) && /formatWeightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/.test(stats) && /recordPrecision/.test(stats));
  ok('统计卡 MetricCard：fmt 走 formatRecordNumber，越界警示仍按原始值判', /import \{ formatRecordNumber \} from '@\/utils\/record-precision'/.test(metric) && /formatRecordNumber\(n\)/.test(metric) && /judgeValue\(range, st\.last\)/.test(metric) && /judgeValue\(range, st\.avg\)/.test(metric) && !/Number\(fmt\(st\.last\)\)/.test(metric));
  ok('首页：宫格/血糖/胎动/宫缩文本走 numText，体重与体温传 recordPrecision.value', /import \{ formatRecordNumber, recordPrecision \}/.test(dash) && /const numText =/.test(dash) && /numText\(r\.hcg_value\)/.test(dash) && /numText\(d\)/.test(dash) && (dash.match(/weightDisplay\(r\.weight, weightUnit\.value, recordPrecision\.value\)/g) || []).length >= 2 && /toDisplayTemp\(r\.body_temperature, tempUnitForDisplay, recordPrecision\.value\)/.test(dash));
  ok('自定义记录值 / 孕囊平均直径 / 产后睡眠显示跟随小数位', /formatRecordNumber\(value\)/.test(custom) && /formatRecordNumber\(mean\)/.test(sac) && /formatRecordNumber\(r\.sleep_hours\)/.test(pp));
  const precSrc = read('frontend/src/utils/record-precision.ts');
  const precCoreSrc = read('frontend/src/utils/record-precision-core.ts');
  ok('record-precision 模块：存储键 / 响应式 / storage 同步 / 纯函数核心分离', /pj-record-precision/.test(precSrc) && /addEventListener\('storage'/.test(precSrc) && /from '\.\/record-precision-core'/.test(precSrc) && /toPrecision\(15\)/.test(precCoreSrc) && !/from 'vue'/.test(precCoreSrc) && !/addEventListener\('storage'/.test(precCoreSrc));
}

console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
if (fail) { console.log('失败项：\n - ' + failures.join('\n - ')); process.exitCode = 1; }