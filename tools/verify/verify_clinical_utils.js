#!/usr/bin/env node
/**
 * 临床口径工具族加固核查（P3-117）
 *
 * 覆盖三个零依赖纯函数文件（esbuild 转译后直接执行真实函数）：
 *   · utils/clinical-standards.ts：胎动 / 宫缩判读
 *       - 严格数值解析（拒 bool / 数组 / 对象 / 空白 / 十六进制 / 科学计数 / 非有限数）；
 *       - 胎动按用时长度选口径：≥12h 走 12h 累计（≥30 正常 / <20 警惕 / <10 尽快就医），
 *         ≥2h 且 <12h 检查折算 2h <10 胎动减少线（不再被每小时口径误判为正常）；
 *       - 次数非负整数 / 用时 1–1440 分钟 / 宫缩时长与间隔必须 >0 / 孕周负数兜底；
 *       - 判读文案数字全部引用 FM_STANDARD / CT_STANDARD，修「活動」错字与硬写 30 秒；
 *   · utils/metric-ranges.ts：judgeValue 只接收有限 number 或纯十进制字符串，
 *       空白串 / 布尔 / 数组 / 对象 / 十六进制 / 科学计数 / Infinity 一律按「没测」返回 ok；
 *   · utils/quick-log.ts：快捷记一笔的脏输入口径
 *       - 空白 / 负数 / bool / 数组 / 十六进制 / 科学计数 / Infinity 不写入、不参与累加；
 *       - 已有负数按 0 起算，已有非法值展示跳过（不再伪造「0 次」）；
 *       - 疼痛只收非空字符串并 trim；preview 用有效数值判断，duration=0 不再算出错误次数；
 *   · docs/clinical-utils-hardening.md 口径记录同步。
 *
 * 支持环境变量指反例副本做 Red / Break：
 *   PJ_CLINICAL_UTIL / PJ_METRIC_UTIL / PJ_QUICKLOG_UTIL / PJ_CLINICAL_DOC
 * 用法：node tools/verify/verify_clinical_utils.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const env = require('./_env');

function pick(envName, ...parts) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(env.REPO, ...parts);
}

const CLINICAL = pick('PJ_CLINICAL_UTIL', 'frontend', 'src', 'utils', 'clinical-standards.ts');
const METRIC = pick('PJ_METRIC_UTIL', 'frontend', 'src', 'utils', 'metric-ranges.ts');
const QUICKLOG = pick('PJ_QUICKLOG_UTIL', 'frontend', 'src', 'utils', 'quick-log.ts');
const DOC = pick('PJ_CLINICAL_DOC', 'docs', 'clinical-utils-hardening.md');

function read(file) {
  try { return fs.readFileSync(file, 'utf8'); } catch (e) { return ''; }
}

const clinicalSrc = read(CLINICAL);
const metricSrc = read(METRIC);
const quickSrc = read(QUICKLOG);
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

function stripComments(s) {
  return s
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

async function loadTs(file) {
  const esbuild = require(path.join(env.REPO, 'frontend', 'node_modules', 'esbuild'));
  const src = fs.readFileSync(file, 'utf8');
  const out = await esbuild.transform(src, { loader: 'ts', format: 'cjs', target: 'node18' });
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', out.code)(mod, mod.exports, require);
  return mod.exports;
}

(async () => {
  console.log('== 0. 源码/文档可读 ==');
  check('utils/clinical-standards.ts 非空', clinicalSrc.length > 500);
  check('utils/metric-ranges.ts 非空', metricSrc.length > 500);
  check('utils/quick-log.ts 非空', quickSrc.length > 500);
  check('docs/clinical-utils-hardening.md 非空', docSrc.length > 300);

  // ================= 1. 静态护栏 =================
  console.log('\n== 1. 源码静态护栏 ==');
  const clinicalCode = stripComments(clinicalSrc);
  const quickCode = stripComments(quickSrc);
  check('clinical-standards 不再出现繁体「活動」', !/活動/.test(clinicalSrc));
  check('clinical-standards 阈值文案不再硬写 ≥3 次（改引用 FM_STANDARD.perHourNormal）',
    !/正常每小时 ≥3 次/.test(clinicalCode) && !/每小时 ≥3 次/.test(clinicalCode)
    && /FM_STANDARD\.perHourNormal/.test(clinicalCode));
  check('clinical-standards 新增 12h 就医线 / 24h 上限常量并实际引用',
    /per12hAlert:\s*10/.test(clinicalCode) && /maxDurationMin:\s*1440/.test(clinicalCode)
    && /FM_STANDARD\.per12hAlert/.test(clinicalCode) && /FM_STANDARD\.maxDurationMin/.test(clinicalCode));
  check('clinical-standards 按用时区分 12h / 2h 口径',
    /dur >= 720/.test(clinicalCode) && /dur >= 120/.test(clinicalCode) && /per2h/.test(clinicalCode));
  check('clinical-standards 宫缩文案不再硬写 30 秒',
    !/持续已达 30 秒/.test(clinicalCode) && !/延长到 30 秒/.test(clinicalCode)
    && /CT_STANDARD\.laborDurationSec/.test(clinicalCode));
  check('clinical-standards 使用严格十进制数值解析（不走裸 Number）',
    /function n\(v: unknown\)/.test(clinicalCode) && /\\d\+\(\?:\\\.\\d\+\)\?/.test(clinicalCode)
    && !/typeof v === 'number' \? v : Number\(v\)/.test(clinicalCode));
  check('metric-ranges judgeValue 校验 Number.isFinite 且只接数字/纯十进制字符串',
    /Number\.isFinite\(v\)/.test(metricSrc) && /typeof value === 'string'/.test(metricSrc)
    && !/String\(value\) === ''/.test(metricSrc));
  check('quick-log 用 amount() 严格解析且旧裸 Number 写法已移除',
    /function amount\(v: unknown\)/.test(quickCode)
    && !/const n = typeof v === 'number' \? v : Number\(v\)/.test(quickCode));
  check('quick-log 疼痛/已有文本走 text() 非空校验并 trim',
    /function text\(v: unknown\)/.test(quickCode) && /form\.pain\)/.test(quickCode)
    && /text\(form\.pain\)/.test(quickCode) && /text\(ex\.pain\)/.test(quickCode));

  // ================= 2. 加载纯函数 =================
  console.log('\n== 2. esbuild 加载三个纯函数模块 ==');
  let cs = null, mr = null, ql = null;
  let loadErr = '';
  try {
    cs = await loadTs(CLINICAL);
    mr = await loadTs(METRIC);
    ql = await loadTs(QUICKLOG);
  } catch (e) {
    loadErr = (e && e.stack) || String(e);
  }
  check('三个 TS 纯函数模块均可转译执行', !!cs && !!mr && !!ql, loadErr);

  if (cs) {
    // ================= 3. 胎动判读 =================
    console.log('\n== 3. 胎动判读（clinical-standards） ==');
    const fm = (o) => cs.judgeFetalMovement(o);

    check('基线：10 次/60 分钟 ⇒ normal', fm({ count: 10, durationMin: 60, weeks: 32 }).level === 'normal');
    check('基线：2 次/60 分钟 ⇒ watch', fm({ count: 2, durationMin: 60, weeks: 32 }).level === 'watch');
    check('基线：1 次/60 分钟 ⇒ alert', fm({ count: 1, durationMin: 60, weeks: 32 }).level === 'alert');
    check('没记次数 ⇒ unknown', fm({ count: null, durationMin: 60, weeks: 32 }).level === 'unknown');
    check('没记用时 ⇒ unknown', fm({ count: 8, durationMin: null, weeks: 32 }).level === 'unknown');
    check('未到 28 周 ⇒ unknown 且文案为简体「活动规律」', (() => {
      const r = fm({ count: 1, durationMin: 60, weeks: 20 });
      return r.level === 'unknown' && r.detail.includes('活动规律') && !r.detail.includes('活動');
    })());

    const nullCount = fm({ count: null, durationMin: 60, weeks: 32 });
    check('没记次数文案里的每小时阈值取自 FM_STANDARD',
      nullCount.detail.includes(`≥${cs.FM_STANDARD.perHourNormal} 次`));
    const noDur = fm({ count: 8, durationMin: null, weeks: 32 });
    check('缺用时文案同时引用每小时与 12 小时阈值',
      noDur.detail.includes(`每小时 ≥${cs.FM_STANDARD.perHourNormal} 次`)
      && noDur.detail.includes(`12 小时累计 ≥${cs.FM_STANDARD.per12hNormal} 次`));

    // --- 严格数值解析 ---
    check('纯十进制数字字符串仍可用（"10"/"60"/"32"）', fm({ count: '10', durationMin: '60', weeks: '32' }).level === 'normal');
    check('count=true 被拒 ⇒ unknown（旧实现当 1 判 alert）', fm({ count: true, durationMin: 60, weeks: 32 }).level === 'unknown');
    check('count=[10] 被拒 ⇒ unknown', fm({ count: [10], durationMin: 60, weeks: 32 }).level === 'unknown');
    check('count=" " 被拒 ⇒ unknown', fm({ count: ' ', durationMin: 60, weeks: 32 }).level === 'unknown');
    check('count="0x0a" 被拒 ⇒ unknown', fm({ count: '0x0a', durationMin: 60, weeks: 32 }).level === 'unknown');
    check('count="1e1" 被拒 ⇒ unknown', fm({ count: '1e1', durationMin: 60, weeks: 32 }).level === 'unknown');
    check('durationMin=true 被拒 ⇒ unknown', fm({ count: 10, durationMin: true, weeks: 32 }).level === 'unknown');
    check('durationMin=" " 被拒 ⇒ unknown', fm({ count: 10, durationMin: ' ', weeks: 32 }).level === 'unknown');
    check('durationMin=Infinity 被拒 ⇒ unknown', fm({ count: 10, durationMin: Infinity, weeks: 32 }).level === 'unknown');

    // --- 次数 / 用时边界 ---
    const negCount = fm({ count: -1, durationMin: 60, weeks: 32 });
    check('count=-1 ⇒ unknown「次数记录无效」（不再输出约 -1 次/小时）',
      negCount.level === 'unknown' && negCount.text.includes('无效'));
    const floatCount = fm({ count: 2.5, durationMin: 60, weeks: 32 });
    check('count=2.5 ⇒ unknown「次数记录无效」', floatCount.level === 'unknown' && floatCount.text.includes('无效'));
    check('count=0 仍为有效次数（0 次/小时 ⇒ alert）', fm({ count: 0, durationMin: 60, weeks: 32 }).level === 'alert');
    check('durationMin=0 ⇒ unknown', fm({ count: 5, durationMin: 0, weeks: 32 }).level === 'unknown');
    check('durationMin=-10 ⇒ unknown', fm({ count: 5, durationMin: -10, weeks: 32 }).level === 'unknown');
    const hugeDur = fm({ count: 5, durationMin: 2000, weeks: 32 });
    check('durationMin>1440 ⇒ unknown 且提示 1–1440 分钟',
      hugeDur.level === 'unknown' && hugeDur.detail.includes('1440'));

    // --- 12 小时累计口径 ---
    const h12Normal = fm({ count: 35, durationMin: 720, weeks: 36 });
    check('12h / 35 次 ⇒ normal（旧实现按 2.9 次/小时误判 watch）',
      h12Normal.level === 'normal' && h12Normal.text.includes('12 小时 35 次'), JSON.stringify(h12Normal));
    check('12h / 30 次压线 ⇒ normal', fm({ count: 30, durationMin: 720, weeks: 36 }).level === 'normal');
    const h12b29 = fm({ count: 29, durationMin: 720, weeks: 36 });
    check('12h / 29 次 ⇒ watch（偏少）', h12b29.level === 'watch' && h12b29.text.includes('偏少'), JSON.stringify(h12b29));
    check('12h / 20 次警戒线 ⇒ watch', fm({ count: 20, durationMin: 720, weeks: 36 }).level === 'watch');
    const h12b19 = fm({ count: 19, durationMin: 720, weeks: 36 });
    check('12h / 19 次 ⇒ watch「需警惕」', h12b19.level === 'watch' && h12b19.text.includes('需警惕'), JSON.stringify(h12b19));
    check('12h / 10 次就医线 ⇒ watch', fm({ count: 10, durationMin: 720, weeks: 36 }).level === 'watch');
    const h12b9 = fm({ count: 9, durationMin: 720, weeks: 36 });
    check('12h / 9 次低于就医线 ⇒ alert', h12b9.level === 'alert' && h12b9.detail.includes('10 次'), JSON.stringify(h12b9));
    check('12h 文案引用 per12hNormal / per12hWatch / per12hAlert 数值',
      h12b29.detail.includes(String(cs.FM_STANDARD.per12hNormal))
      && h12b19.detail.includes(String(cs.FM_STANDARD.per12hWatch))
      && h12b9.detail.includes(String(cs.FM_STANDARD.per12hAlert)));

    // --- 2 小时胎动减少口径 ---
    const h2low = fm({ count: 8, durationMin: 120, weeks: 32 });
    check('2h / 8 次 ⇒ alert 胎动减少（旧实现按 4 次/小时判 normal）',
      h2low.level === 'alert' && h2low.text.includes('胎动减少'), JSON.stringify(h2low));
    check('2h / 9 次 ⇒ alert', fm({ count: 9, durationMin: 120, weeks: 32 }).level === 'alert');
    check('2h / 10 次压线 ⇒ normal', fm({ count: 10, durationMin: 120, weeks: 32 }).level === 'normal');
    check('3h / 15 次（折 2h=10）⇒ normal', fm({ count: 15, durationMin: 180, weeks: 32 }).level === 'normal');
    const h3low = fm({ count: 12, durationMin: 180, weeks: 32 });
    check('3h / 12 次（折 2h=8）⇒ alert（按用时折算，不只看总次数）',
      h3low.level === 'alert' && h3low.text.includes('胎动减少'), JSON.stringify(h3low));
    check('4h / 20 次（折 2h=10）⇒ normal', fm({ count: 20, durationMin: 240, weeks: 32 }).level === 'normal');
    check('4h / 19 次（折 2h=9.5）⇒ alert', fm({ count: 19, durationMin: 240, weeks: 32 }).level === 'alert');
    check('119 分钟 / 5 次未满 2h ⇒ 仍走每小时口径 watch（不误触 2h 规则）',
      fm({ count: 5, durationMin: 119, weeks: 32 }).level === 'watch');

    // ================= 4. 宫缩判读 =================
    console.log('\n== 4. 宫缩判读（clinical-standards） ==');
    const ct = (o) => cs.judgeContraction(o);
    check('基线：40 秒 / 5 分 / 39 周 ⇒ alert', ct({ durationSec: 40, intervalMin: 5, weeks: 39 }).level === 'alert');
    check('基线：40 秒 / 5 分 / 34 周 ⇒ alert 提示早产',
      (() => { const r = ct({ durationSec: 40, intervalMin: 5, weeks: 34 }); return r.level === 'alert' && r.detail.includes('早产'); })());
    check('基线：40 秒 / 20 分 ⇒ watch', ct({ durationSec: 40, intervalMin: 20, weeks: 39 }).level === 'watch');
    check('基线：10 秒 / 5 分 ⇒ watch', ct({ durationSec: 10, intervalMin: 5, weeks: 39 }).level === 'watch');
    check('基线：10 秒 / 20 分 ⇒ normal', ct({ durationSec: 10, intervalMin: 20, weeks: 39 }).level === 'normal');
    check('基线：空对象 ⇒ unknown', ct({}).level === 'unknown');

    check('durationSec=-10 且无间隔 ⇒ unknown（旧实现判 normal）', ct({ durationSec: -10, weeks: 39 }).level === 'unknown');
    check('durationSec=0 且无间隔 ⇒ unknown（旧实现判 normal）', ct({ durationSec: 0, weeks: 39 }).level === 'unknown');
    check('intervalMin=-5 且无时长 ⇒ unknown（旧实现判 normal）', ct({ intervalMin: -5, weeks: 39 }).level === 'unknown');
    const negItv = ct({ durationSec: 40, intervalMin: -5, weeks: 39 });
    check('intervalMin=-5 + 时长 40 秒 ⇒ watch 且不展示「间隔 -5 分钟」',
      negItv.level === 'watch' && !negItv.text.includes('-5'), JSON.stringify(negItv));
    check('intervalMin=0 + 时长 40 秒 ⇒ 文案用 CT_STANDARD 常量「持续已达 30 秒」',
      (() => { const r = ct({ durationSec: 40, intervalMin: 0, weeks: 39 }); return r.level === 'watch' && r.text === `持续已达 ${cs.CT_STANDARD.laborDurationSec} 秒`; })());
    const negWeeks = ct({ durationSec: 40, intervalMin: 5, weeks: -5 });
    check('weeks=-5 ⇒ 按未知孕周处理，不误报「未足月 / 先兆早产」',
      negWeeks.level === 'alert' && !negWeeks.detail.includes('早产'), JSON.stringify(negWeeks));
    check('weeks=0 ⇒ 按未知孕周处理，不误报先兆早产',
      !ct({ durationSec: 40, intervalMin: 5, weeks: 0 }).detail.includes('早产'));
    check('法定字符串 "40"/"5"/"39" 仍可用 ⇒ alert',
      ct({ durationSec: '40', intervalMin: '5', weeks: '39' }).level === 'alert');
    check('durationSec=true 被拒 ⇒ unknown', ct({ durationSec: true, weeks: 39 }).level === 'unknown');
    const blankItv = ct({ durationSec: 40, intervalMin: ' ', weeks: 39 });
    check('intervalMin=" " 按没填处理 ⇒ watch「持续已达 30 秒」',
      blankItv.level === 'watch' && blankItv.text === `持续已达 ${cs.CT_STANDARD.laborDurationSec} 秒`,
      JSON.stringify(blankItv));
    check('durationSec 与 intervalMin 都为空白 ⇒ unknown',
      ct({ durationSec: ' ', intervalMin: ' ', weeks: 39 }).level === 'unknown');

    // ================= 5. 参考区间 judgeValue =================
    console.log('\n== 5. 参考区间 judgeValue（metric-ranges） ==');
    const j = mr.judgeValue;
    const R = mr.REF_RANGES;
    check('基线：收缩压 139 ok / 140 high / 89 low / 90 ok',
      j(R.systolic, 139) === 'ok' && j(R.systolic, 140) === 'high'
      && j(R.systolic, 89) === 'low' && j(R.systolic, 90) === 'ok');
    check('基线：胎心 110/160 闭区间 ok、109/161 越界',
      j(R.fetalHeartRate, 110) === 'ok' && j(R.fetalHeartRate, 160) === 'ok'
      && j(R.fetalHeartRate, 109) === 'low' && j(R.fetalHeartRate, 161) === 'high');
    check('基线：血糖压线即报（5.3 / 7.8 / 6.7）',
      j(R.glucoseFasting, 5.3) === 'high' && j(R.glucose1h, 7.8) === 'high'
      && j(R.glucose2h, 6.7) === 'high' && j(R.glucose1h, 7.79) === 'ok');
    check('空值 / 空串 / NaN 仍按没测处理', j(R.systolic, null) === 'ok'
      && j(R.systolic, undefined) === 'ok' && j(R.systolic, '') === 'ok'
      && j(R.systolic, NaN) === 'ok' && j(null, 999) === 'ok');
    check('空白字符串不再变成 0 判 low（旧实现 low）', j(R.systolic, ' ') === 'ok' && j(R.systolic, '   ') === 'ok');
    check('带首尾空白的合法数字仍识别（" 140 " ⇒ high）', j(R.systolic, ' 140 ') === 'high');
    check('纯十进制字符串仍识别（"90" ⇒ ok）', j(R.systolic, '90') === 'ok');
    check('布尔值不再当 1 判 low（true/false ⇒ ok）', j(R.systolic, true) === 'ok' && j(R.systolic, false) === 'ok');
    check('空数组不再当 0 判 low（[] ⇒ ok）', j(R.systolic, []) === 'ok');
    check('单元素数组不再当 140 判 high（[140] ⇒ ok）', j(R.systolic, [140]) === 'ok');
    check('对象不再参与数值转换（{} ⇒ ok）', j(R.systolic, {}) === 'ok');
    check('Infinity / -Infinity / "Infinity" 不再判 high（⇒ ok）',
      j(R.systolic, Infinity) === 'ok' && j(R.systolic, -Infinity) === 'ok' && j(R.systolic, 'Infinity') === 'ok');
    check('十六进制字符串不再当 140 判 high（"0x8c" ⇒ ok）', j(R.systolic, '0x8c') === 'ok');
    check('科学计数字符串不再当 140 判 high（"1.4e2" ⇒ ok）', j(R.systolic, '1.4e2') === 'ok');
    check('非数字后缀字符串不参与（"140abc" ⇒ ok）', j(R.systolic, '140abc') === 'ok');
  }

  if (mr && ql) {
    // ================= 6. 快捷记一笔 =================
    console.log('\n== 6. 快捷记一笔（quick-log） ==');
    const b = ql.buildQuickLogFields;
    const d = ql.describeExisting;
    const p = ql.previewQuickLog;

    // 既有核心语义保持
    const a = b('fetal_movement', 'append', { count: 5, duration: 30 }, { count: 20, duration: 45 });
    check('既有：胎动追加 20+5=25、45+30=75', a.fetal_movement_count === 25 && a.fetal_movement_duration === 75,
      JSON.stringify(a));
    const r = b('fetal_movement', 'replace', { count: 5, duration: 30 }, { count: 20, duration: 45 });
    check('既有：胎动改为直接覆盖 5/30', r.fetal_movement_count === 5 && r.fetal_movement_duration === 30);
    const c = b('contraction', 'append', { duration: 40, interval: 5, pain: '轻微' }, { count: 8 });
    check('既有：宫缩追加 8+1=9、持续/间隔/疼痛取本次',
      c.contraction_count === 9 && c.contraction_duration === 40 && c.contraction_interval === 5
      && c.contraction_pain === '轻微', JSON.stringify(c));
    const onlyItv = b('contraction', 'append', { duration: null, interval: 6, pain: '无感' }, { count: 8 });
    check('既有：宫缩没填持续 ⇒ 不提交 contraction_count（当天 8 次保住）',
      onlyItv.contraction_count === undefined && onlyItv.contraction_interval === 6 && onlyItv.contraction_pain === '无感');

    // 空白 / 非法输入不写入
    const blankFm = b('fetal_movement', 'append', { count: ' ', duration: ' ' }, { count: 20, duration: 45 });
    check('空白字符串次数/用时按没填 ⇒ 不提交任何字段（旧实现写 20/45）',
      blankFm.fetal_movement_count === undefined && blankFm.fetal_movement_duration === undefined,
      JSON.stringify(blankFm));
    const blankCt = b('contraction', 'append', { duration: ' ', interval: ' ' }, { count: 8 });
    check('宫缩持续为空白不提交（旧实现 count+1 且 duration=0）',
      blankCt.contraction_count === undefined && blankCt.contraction_duration === undefined
      && blankCt.contraction_interval === undefined, JSON.stringify(blankCt));
    check('bool 次数被拒（true 不再加 1）',
      b('fetal_movement', 'append', { count: true }, { count: 20 }).fetal_movement_count === undefined);
    check('数组次数被拒（[5] 不再当 5 累加）',
      b('fetal_movement', 'append', { count: [5] }, { count: 20 }).fetal_movement_count === undefined);
    check('科学计数用时被拒（"1e1"）',
      b('fetal_movement', 'append', { duration: '1e1' }, { duration: 45 }).fetal_movement_duration === undefined);
    check('十六进制间隔被拒（"0x5"）',
      (() => { const x = b('contraction', 'append', { duration: 40, interval: '0x5' }, { count: 8 });
        return x.contraction_interval === undefined && x.contraction_count === 9; })());
    check('Infinity 次数被拒',
      b('fetal_movement', 'append', { count: Infinity }, { count: 20 }).fetal_movement_count === undefined);

    // 负数不写入、不减法
    check('胎动 count=-5 不提交（旧实现 20-5=15）',
      b('fetal_movement', 'append', { count: -5 }, { count: 20 }).fetal_movement_count === undefined);
    check('胎动 duration=-10 不提交',
      b('fetal_movement', 'append', { duration: -10 }, { duration: 45 }).fetal_movement_duration === undefined);
    const negCt = b('contraction', 'append', { duration: -40 }, { count: 8 });
    check('宫缩 duration=-40 不提交次数与时长（旧实现 9 次 / -40 秒）',
      negCt.contraction_count === undefined && negCt.contraction_duration === undefined, JSON.stringify(negCt));
    check('宫缩 interval=-5 不提交',
      b('contraction', 'append', { duration: 40, interval: -5 }, { count: 8 }).contraction_interval === undefined);
    check('胎动 count=0 仍视为已填（提交 20+0=20）',
      b('fetal_movement', 'append', { count: 0 }, { count: 20 }).fetal_movement_count === 20);
    const zeroCt = b('contraction', 'append', { duration: 0 }, { count: 8 });
    check('宫缩 duration=0 保持旧契约：计 1 次且持续 0', zeroCt.contraction_count === 9 && zeroCt.contraction_duration === 0);

    // 已有脏值
    check('已有 count=-10 按 0 起算（5+0=5，不再 5+(-10)=-5）',
      b('fetal_movement', 'append', { count: 5 }, { count: -10 }).fetal_movement_count === 5);
    check('已有宫缩次数 -3 按 0 起算（追加后为 1，不再 -2）',
      b('contraction', 'append', { duration: 40 }, { count: -3 }).contraction_count === 1);
    check('已有空白 count 按 0 起算（追加 5 ⇒ 5）',
      b('fetal_movement', 'append', { count: 5 }, { count: ' ' }).fetal_movement_count === 5);

    // 疼痛文本
    const trimPain = b('contraction', 'append', { duration: 40, pain: '  明显  ' }, { count: 8 });
    check('疼痛字符串 trim 后写入', trimPain.contraction_pain === '明显', JSON.stringify(trimPain));
    check('纯空白疼痛不写入',
      b('contraction', 'append', { duration: 40, pain: '   ' }, { count: 8 }).contraction_pain === undefined);
    check('非字符串疼痛不写入',
      b('contraction', 'append', { duration: 40, pain: 5 }, { count: 8 }).contraction_pain === undefined);

    // describeExisting
    check('describeExisting 合法值保持原样（20 次 · 用时 45 分钟）',
      d('fetal_movement', { count: 20, duration: 45 }) === '20 次 · 用时 45 分钟');
    check('describeExisting 0 仍展示（0 次）', d('fetal_movement', { count: 0 }) === '0 次');
    check('describeExisting 空白 / 非数字 / 负数跳过，不再伪造「0 次」',
      d('fetal_movement', { count: ' ' }) === '' && d('fetal_movement', { count: 'abc' }) === ''
      && d('fetal_movement', { count: true }) === '' && d('fetal_movement', { count: -5 }) === '');
    check('describeExisting 宫缩空白疼痛跳过，带空白疼痛 trim 后展示',
      d('contraction', { count: 3, pain: '   ' }) === '3 次'
      && d('contraction', { count: 3, pain: ' 明显 ' }) === '3 次 · 疼痛 明显');
    check('describeExisting 宫缩非法间隔跳过',
      d('contraction', { count: 3, interval: 'x' }) === '3 次');

    // preview
    check('preview 既有：胎动追加显示 20 + 5 = 25 次胎动',
      p('fetal_movement', 'append', { count: 5 }, { count: 20 }) === '20 + 5 = 25 次胎动');
    const pZeroCt = p('contraction', 'append', { duration: 0 }, { count: 8 });
    check('preview 宫缩 duration=0 与提交一致：8 + 1 = 9 次宫缩（旧实现显示 1 次宫缩）',
      pZeroCt === '8 + 1 = 9 次宫缩', pZeroCt);
    check('preview 胎动 count=0 显示 20 + 0 = 20 次胎动',
      p('fetal_movement', 'append', { count: 0 }, { count: 20 }) === '20 + 0 = 20 次胎动');
    check('preview 胎动只补用时显示次数保持',
      p('fetal_movement', 'append', { duration: 15 }, { count: 20 }) === '胎动次数保持 20 次');
    check('preview 胎动次数为空白时显示次数保持',
      p('fetal_movement', 'append', { count: ' ' }, { count: 20 }) === '胎动次数保持 20 次');
    check('preview 宫缩只填疼痛不显示次数预览',
      p('contraction', 'append', { pain: '明显' }, { count: 8 }) === '');
  }

  // ================= 7. 文档口径同步 =================
  console.log('\n== 7. docs/clinical-utils-hardening.md 口径记录 ==');
  check('文档记录严格数值解析边界', /严格数值/.test(docSrc) && /Infinity/.test(docSrc));
  check('文档记录胎动 12 小时 / 2 小时口径', /12 小时/.test(docSrc) && /2 小时/.test(docSrc) && /per2hMin/.test(docSrc));
  check('文档记录宫缩负数 / 0 兜底', /负数/.test(docSrc) && /宫缩/.test(docSrc));
  check('文档记录参考区间空值口径', /空白/.test(docSrc) && /judgeValue/.test(docSrc));
  check('文档记录快捷记一笔脏输入与 preview 修复', /preview/.test(docSrc) && /quick-log/.test(docSrc));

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