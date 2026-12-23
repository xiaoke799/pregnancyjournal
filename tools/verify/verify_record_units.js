#!/usr/bin/env node
/**
 * 验证套件：记录单位偏好 P3-74（体重 + 饮水 + 体温三项，pj-unit-prefs）
 *
 * 覆盖：
 *   · utils/units.ts 纯函数用 esbuild 转译后真跑：
 *       - 默认 kg/ml/℃；saveUnitPrefs 写 pj-unit-prefs JSON 并同步老键 pj-weight-unit
 *       - 读优先统一键；统一键缺失时从老键 pj-weight-unit=jin 迁移；坏 JSON/非法字段回落默认
 *       - 体重 1kg=2斤、饮水 1L=1000ml（ml 取整、L 两位小数）、体温 ℉=℃×9/5+32
 *       - 严格数值解析：空白/负数/十六进制/布尔/数组/对象/NaN/Infinity 一律 null
 *       - 范围与文案：L 范围 0–5 / 0.1、℉ 95–107.6 / 0.1；饮水建议 ml↔L 同步；体温阈值仍按 ℃
 *   · 静态接入：设置页三项单位选择；录入/展示/统计/首页/产后页均按偏好换算，库内仍存规范单位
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
let units = null, loadErr = '';
try {
  const src = fs.readFileSync(unitsPath, 'utf8');
  const built = esbuild.buildSync({
    stdin: { contents: src, resolveDir: path.dirname(path.join(ROOT, 'frontend/src/utils/units.ts')), loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', target: 'node18', logLevel: 'silent',
  });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(mod, mod.exports, require);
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
  ok('体重 kg 展示保留 1 位、斤回 kg 保留 2 位', units.toDisplayWeight(60.25, 'kg') === 60.3 && units.fromDisplayWeight(121, 'jin') === 60.5);
  // 饮水换算（ml 取整 / L 两位小数）
  ok('饮水 1500 ml ↔ 1.5 L', units.toDisplayWater(1500, 'l') === 1.5 && units.fromDisplayWater(1.5, 'l') === 1500);
  ok('饮水 L 保留 2 位小数、ml 取整', units.toDisplayWater(1750, 'l') === 1.75 && units.fromDisplayWater(0.333, 'l') === 333 && units.toDisplayWater(1500.6, 'ml') === 1501);
  ok('饮水格式化：1500 ml / 1.5 L', units.formatWaterDisplay(1500, 'ml') === '1500 ml' && units.formatWaterDisplay(1500, 'l') === '1.5 L');
  // 体温换算
  ok('体温 36.5℃ ↔ 97.7℉', units.toDisplayTemp(36.5, 'f') === 97.7 && units.fromDisplayTemp(97.7, 'f') === 36.5);
  ok('体温 37.3℃ ↔ 99.1℉、38℃ ↔ 100.4℉', units.toDisplayTemp(37.3, 'f') === 99.1 && units.toDisplayTemp(38, 'f') === 100.4);
  ok('体温 98.6℉ ↔ 37℃', units.fromDisplayTemp(98.6, 'f') === 37);
  ok('体温格式化：36.5 ℃ / 97.7 ℉', units.formatTempDisplay(36.5, 'c') === '36.5 ℃' && units.formatTempDisplay(36.5, 'f') === '97.7 ℉');

  // 非法输入
  const bads = ['   ', '0x10', '1e2', true, [], {}, -1, NaN, Infinity, null, undefined];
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

console.log('\n[2. 静态接入点]');
{
  const settings = read('frontend/src/views/SettingsView.vue', 'PJ_SETTINGS_VUE');
  ok('设置页有「记录单位」三项选择（体重/饮水/体温）', /记录单位/.test(settings) && /setWeightPref/.test(settings) && /setWaterPref/.test(settings) && /setTempPref/.test(settings) && /unitPrefs\.weight/.test(settings) && /unitPrefs\.water/.test(settings) && /unitPrefs\.temp/.test(settings) && /value="jin"/.test(settings) && /value="l"/.test(settings) && /value="f"/.test(settings));
  ok('设置页说明库内仍存规范单位 + 阈值按 ℃', /库里统一按 kg 保存/.test(settings) && /库里统一按 ml 保存/.test(settings) && /库里统一按 ℃ 保存/.test(settings) && /37\.3℃ \/ 38℃/.test(settings));

  const add = read('frontend/src/components/record/AddRecordDialog.vue', 'PJ_ADD_DIALOG');
  ok('添加记录弹窗接入饮水/体温单位换算（computed + bounds + advice）', /from '@\/utils\/units'/.test(add) && /waterDisplayValue/.test(add) && /tempDisplayValue/.test(add) && /waterInputBounds/.test(add) && /tempInputBounds/.test(add) && /waterAdvice/.test(add) && /tempAdvice/.test(add) && /waterUnitLabel/.test(add) && /tempUnitLabel/.test(add));
  ok('添加记录弹窗体重步进随单位（weightInputStep）', /weightInputStep/.test(add));

  const rv = read('frontend/src/views/RecordView.vue', 'PJ_RECORD_VIEW');
  ok('记录页饮水/体温弹窗按单位展示并回算规范单位', /waterDisplayValue/.test(rv) && /tempDisplayValue/.test(rv) && /fromDisplayWater/.test(rv) && /fromDisplayTemp/.test(rv) && /waterInputBounds/.test(rv) && /tempInputBounds/.test(rv) && /weightInputStep/.test(rv));

  const list = read('frontend/src/components/record/RecordList.vue', 'PJ_RECORD_LIST');
  ok('记录列表饮水/体温按偏好格式化', /formatWaterDisplay\(r\.water_intake, unitPrefs\.water\)/.test(list) && /formatTempDisplay\(r\.body_temperature, unitPrefs\.temp\)/.test(list));
  ok('记录列表体重仍走 weight-unit 既有格式化', /formatWeightDisplay\(r\.weight\)/.test(list));

  const stats = read('frontend/src/views/StatsView/StatsPanel.vue', 'PJ_STATS_PANEL');
  ok('统计页饮水/体温图表与表按偏好换算', /waterChartValues/.test(stats) && /tempChartValues/.test(stats) && /waterTableData/.test(stats) && /tempTableData/.test(stats) && /toDisplayWater/.test(stats) && /toDisplayTemp/.test(stats));
  ok('统计页饮水/体温单位标签动态', /:unit="waterUnitLabel"/.test(stats) && /:unit="tempUnitLabel"/.test(stats));

  const dash = read('frontend/src/views/DashboardView.vue', 'PJ_DASHBOARD_VUE');
  ok('首页今日体温卡按偏好换算，不再写死 °C', /toDisplayTemp\(r\.body_temperature/.test(dash) && /tempUnitLabel/.test(dash) && !dash.includes("unit: '°C', label: '体温'"));

  const pp = read('frontend/src/views/PostpartumView.vue', 'PJ_POSTPARTUM_VIEW');
  ok('产后页体温/体重输入与展示按偏好换算（库内仍规范）', /tempDisplay/.test(pp) && /weightDisplayVal/.test(pp) && /fromDisplayTemp/.test(pp) && /fromDisplayWeight/.test(pp) && /formatTempDisplay\(r\.body_temperature/.test(pp) && /formatWeightDisplay\(r\.weight/.test(pp) && !pp.includes('体温（℃）') && !pp.includes('体重（kg）'));

  const wu = read('frontend/src/utils/weight-unit.ts', 'PJ_WEIGHT_UNIT_TS');
  ok('weight-unit.ts 保留旧导出兼容（pj-weight-unit / weightToKg / weightDisplay / formatWeightDisplay）', /pj-weight-unit/.test(wu) && /export function weightToKg/.test(wu) && /export function weightDisplay/.test(wu) && /export function formatWeightDisplay/.test(wu) && /1 kg = 2 斤/.test(wu) && /addEventListener\('storage'/.test(wu));
}

console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
if (fail) { console.log('失败项：\n - ' + failures.join('\n - ')); process.exitCode = 1; }