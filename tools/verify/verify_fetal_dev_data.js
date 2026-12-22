// 胎儿逐周发育数据（首页「宝宝成长曲线」段）—— 数据文件必须在包内（2026-12-09 真机抓到）
//
// 背景：`routes/dashboard.js` 用 `loadJsonFile('fetal_development.json')` 取逐周发育，
// 首页两处都靠它：`fetal_development_curve`（40 周成长曲线图）与 `development`（本周大小/体重/身长 chip）。
// 这两块在模板里都是 `v-if="fetalCurveData.length > 0"` —— 文件缺失时**整段静默消失**，
// 不报错、不 500、页面照样 200，所以此前 20+ 轮真机巡检都判「接口全 code:0」。
//
// 真因：该文件原在 Python 后端 `app/server/backend/data/fetal_development.json`，
// v0.0.10（提交 3091aa1「remove Python backend」）删后端时一起删了，Node 后端从未迁移过来。
// 2026-12-09 真机实测 `/dashboard` → `development: null`、`fetal_development_curve: []`。
//
// 本套守四件事：
//   S 静态：文件存在、是合法 JSON 数组、周 1..40 齐全且不重复、六个字段类型正确
//   U 单元：数值单调（身长/体重随周次不减）、关键周哨兵值不被误替换成别的数据源
//   C 耦合：dashboard.js 仍在读这个文件名（改名/换读取方式必须同步改这里，不许静默断链）
//   R 反例：缺文件 / 少一周 / 重复周 / 字段类型错 / 读取处改文件名 —— 五种都必须判红
//   D 口径：显示口径与文案（D1~D3）+ 发育里程碑与提示的事实口径（D4，2026-12-22：胎心搏动 / 听诊时间 / 胚胎期→胎儿期 / 唐筛窗口 / 数胎动起点 / 入盆时间）；前端「本周变化」weekly-development.ts 同步（D5，2026-12-22：胚胎期→胎儿期 / 入盆 / 产检频次 / 每周增重）；数胎动计数法对齐《胎动管理专家共识（2025）》（D6，2026-12-22：w27 / w29 / w34 左侧卧位连续数 2 小时 ≥10 次）；感光时点（D7，2026-12-22：w15 眼睑仍闭合、约 26~28 周才重新睁开，不得写「隔着肚皮感知光线」）
const path = require('path');
const fs = require('fs');

const ENV = require('./_env');
const REPO = ENV.REPO;
const APP = path.join(REPO, 'app', 'server', 'node');
const DATA = path.join(APP, 'data', 'fetal_development.json');
const DASH = path.join(APP, 'routes', 'dashboard.js');
const TMP = path.join(ENV.TMP, 'tmp_fetal_dev');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let PASS = 0;
let FAIL = 0;
let SKIP = 0;

function ok(name, cond, detail) {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else { FAIL++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

// 校验函数（对文件运行）—— 反例直接喂坏数据，不走真实文件
function auditFile(file) {
  const r = { errors: [] };
  if (!fs.existsSync(file)) { r.errors.push('文件不存在'); return r; }
  let d;
  try { d = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { r.errors.push('JSON 解析失败: ' + e.message); return r; }
  if (!Array.isArray(d)) { r.errors.push('顶层不是数组'); return r; }
  if (d.length !== 40) r.errors.push('条数 ' + d.length + ' ≠ 40');
  const weeks = d.map((x) => x && x.week);
  const dup = weeks.filter((w, i) => weeks.indexOf(w) !== i);
  if (dup.length) r.errors.push('周次重复: ' + [...new Set(dup)].join(','));
  const missing = [];
  for (let w = 1; w <= 40; w++) if (!weeks.includes(w)) missing.push(w);
  if (missing.length) r.errors.push('缺周: ' + missing.join(','));
  for (const e of d) {
    if (!e || typeof e !== 'object') { r.errors.push('条目不是对象'); continue; }
    if (!Number.isInteger(e.week)) r.errors.push('week 非整数: ' + e.week);
    if (typeof e.size_metaphor !== 'string' || !e.size_metaphor.trim()) r.errors.push('w' + e.week + ' size_metaphor 为空');
    if (typeof e.development !== 'string' || !e.development.trim()) r.errors.push('w' + e.week + ' development 为空');
    if (typeof e.tips !== 'string') r.errors.push('w' + e.week + ' tips 非字符串');
    if (typeof e.length_cm !== 'number' || !Number.isFinite(e.length_cm) || e.length_cm < 0) r.errors.push('w' + e.week + ' length_cm 非法');
    if (typeof e.weight_g !== 'number' || !Number.isFinite(e.weight_g) || e.weight_g < 0) r.errors.push('w' + e.week + ' weight_g 非法');
  }
  // 单调：身长与体重随周次不减（除 w1-w3 的 0 值早期数据）
  const sorted = d.slice().sort((a, b) => a.week - b.week);
  for (let i = 1; i < sorted.length; i++) {
    const p = sorted[i - 1], c = sorted[i];
    if (typeof p.length_cm === 'number' && typeof c.length_cm === 'number' && c.length_cm < p.length_cm) {
      r.errors.push('身长不单调: w' + p.week + '=' + p.length_cm + ' > w' + c.week + '=' + c.length_cm);
    }
    if (typeof p.weight_g === 'number' && typeof c.weight_g === 'number' && c.weight_g < p.weight_g) {
      r.errors.push('体重不单调: w' + p.week + '=' + p.weight_g + ' > w' + c.week + '=' + c.weight_g);
    }
  }
  return { errors: r.errors, data: d };
}

console.log('=== S. 真实数据文件 ===');
ok('data/fetal_development.json 存在', fs.existsSync(DATA), DATA);
const real = auditFile(DATA);
ok('真实文件结构/周次/字段全部合规', real.errors.length === 0, real.errors.slice(0, 4).join(' | '));
if (real.data) {
  const w14 = real.data.find((x) => x.week === 14);
  ok('w14 是柠檬周（哨兵：防止被换成别国周表）', !!w14 && /柠檬/.test(w14.size_metaphor), w14 && w14.size_metaphor);
  ok('w14 身长 8.7cm / 体重 43g（与历史表一致）', !!w14 && w14.length_cm === 8.7 && w14.weight_g === 43,
    w14 && w14.length_cm + 'cm/' + w14.weight_g + 'g');
  const w40 = real.data.find((x) => x.week === 40);
  ok('w40 体重 3400g（足月口径）', !!w40 && w40.weight_g === 3400, w40 && w40.weight_g + 'g');
  ok('w20 之后体重开始上量（>200g）', !!real.data.find((x) => x.week === 20 && x.weight_g > 200));
}

// 逐周：dashboard 的映射（size / weight / description / length_cm）每周都必须有可显示内容。
// 一周坏掉 = 那一周首页卡片空 chip，用户看不出来是数据坏了。
console.log('=== S2. 逐周可显示性（40 周逐条）===');
for (let w = 1; w <= 40; w++) {
  const e = (real.data || []).find((x) => x.week === w);
  const sizeText = e ? (e.size_metaphor || '').trim() : '';
  const devText = e ? (e.development || '').trim() : '';
  const weightText = e ? (e.weight_g >= 1000 ? (e.weight_g / 1000).toFixed(1) + 'kg' : (e.weight_g > 0 ? e.weight_g + 'g' : '不足1g')) : '';
  ok('w' + w + ' 卡片可显示（大小/体重/描述非空）',
    !!e && sizeText.length > 0 && (e.weight_g > 0 || w <= 7) && devText.length > 0,
    e ? sizeText + '|' + weightText + '|' + devText.slice(0, 12) : '缺条目');
}

console.log('=== C. 读取端耦合 ===');
const dashSrc = fs.existsSync(DASH) ? fs.readFileSync(DASH, 'utf8') : '';
ok('dashboard.js 仍读 fetal_development.json', /loadJsonFile\(\s*'fetal_development\.json'\s*\)/.test(dashSrc));
ok('dashboard.js 输出 development 字段', /development:\s*development/.test(dashSrc));
ok('dashboard.js 输出 fetal_development_curve 字段', /fetal_development_curve:\s*fetalDevelopmentCurve/.test(dashSrc));
ok('dev-brief 卡片仍在前端首页（v-if 曲线非空）', (function () {
  const v = path.join(REPO, 'frontend', 'src', 'views', 'DashboardView.vue');
  if (!fs.existsSync(v)) return false;
  const s = fs.readFileSync(v, 'utf8');
  return /fetalCurveData\.length > 0/.test(s) && /development\.size/.test(s);
})());

console.log('=== R. 反例（五种坏数据都必须判红）===')
function badCase(name, mutate) {
  const f = path.join(TMP, name.replace(/[^A-Za-z0-9]/g, '_') + '.json');
  const base = real.data || [];
  fs.writeFileSync(f, JSON.stringify(mutate(JSON.parse(JSON.stringify(base)))));
  const res = auditFile(f);
  ok('反例·' + name + ' 应判红', res.errors.length > 0, '返回 0 条错误（假绿）');
}
badCase('缺文件', () => []); // 空数组 → 条数 0 ≠ 40
badCase('少一周', (d) => d.filter((x) => x.week !== 17));
badCase('重复周', (d) => { d.push({ ...d[0] }); return d; });
badCase('字段类型错', (d) => { d[0].length_cm = '0.1'; return d; });
ok('反例·文件真的不存在 应判红', auditFile(path.join(TMP, 'nope.json')).errors.length > 0);

// 读取端改名反例：把 dashboard.js 的读取名改掉，耦合断言必须变红
(function () {
  const brokenSrc = dashSrc.replace(/'fetal_development\.json'/g, "'fetal_dev_v2.json'");
  ok('反例·读取名改成 fetal_dev_v2.json 应判红',
    !/loadJsonFile\(\s*'fetal_development\.json'\s*\)/.test(brokenSrc));
})();

console.log('=== D. 口径与文案一致性（2026-12-09 用户点名的三条）===');
// D1 首页 chip 必须标出口径：以前首页写「8.7cm」、本周页写「14.7cm」，两个都是「身长」，
// 用户以为算错了。现在首页显式标「头臀长（坐高）」，本周页 22 周才切「头脚长」。
ok('dashboard.js 输出 length_label（头臀长/身长）', /length_label:\s*\(devRaw\.week \|\| 0\) >= 22/.test(dashSrc));
ok('dashboard.js 早期 0 克显示「不足1g」而不是「0g」', /'不足1g'/.test(dashSrc));
ok('早期周确实有 0 克数据（分支必须被走到）', (real.data || []).some((x) => x.week <= 7 && x.weight_g === 0));
const DASHV = path.join(REPO, 'frontend', 'src', 'views', 'DashboardView.vue');
const dashViewSrc = fs.existsSync(DASHV) ? fs.readFileSync(DASHV, 'utf8') : '';
ok('首页 chip 渲染 development.length_label', /development\.length_label/.test(dashViewSrc));

const WEEKLY = path.join(REPO, 'frontend', 'src', 'data', 'weekly-development.ts');
const weeklySrc = fs.existsSync(WEEKLY) ? fs.readFileSync(WEEKLY, 'utf8') : '';
function weeklySegments(src) {
  const re = /\n  (\d+): \{/g; const hits = []; let m;
  while ((m = re.exec(src))) hits.push({ w: +m[1], i: m.index });
  const out = {};
  hits.forEach((h, k) => { out[h.w] = src.slice(h.i, k + 1 < hits.length ? hits[k + 1].i : src.length); });
  return out;
}
function weeklyLen(src, w) {
  const s = weeklySegments(src)[w] || '';
  const m = s.match(/lengthText: '约 (\d+(?:\.\d+)?) cm'/);
  return m ? +m[1] : null;
}
// 本周页与首页必须同源同数：14~21 周都用头臀长，数值取 fetal_development.json。
function weeklyMismatch(src) {
  const bad = [];
  for (let w = 14; w <= 21; w++) {
    const v = weeklyLen(src, w);
    const j = (real.data || []).find((x) => x.week === w);
    if (!j || v === null || Math.abs(v - j.length_cm) > 1e-9) bad.push('w' + w + '=' + v + '/json=' + (j && j.length_cm));
  }
  return bad;
}
ok('本周页 w14–w21 身长与首页同源一致（都头臀长）', weeklyMismatch(weeklySrc).length === 0, weeklyMismatch(weeklySrc).join(' | '));
(function () {
  const seg = weeklySrc.split(/\n  22: \{/);
  const pre = weeklySegments(seg[0] || '');
  const earlyFoot = Object.keys(pre).filter((w) => +w <= 21 && /lengthLabel: '头脚长/.test(pre[w]));
  ok('22 周前不出现「头脚长」条目（口径不许提前切）', earlyFoot.length === 0, earlyFoot.map((w) => 'w' + w).join(','));
  ok('22 周起不再出现「头臀长」条目', !/头臀长/.test(seg[1] || ''));
  const broken = weeklySrc.replace(/lengthText: '约 8\.7 cm'/, "lengthText: '约 14.7 cm'");
  ok('反例·本周页把 w14 写回 14.7cm 应判红', weeklyMismatch(broken).length > 0);
  ok('反例·本周页脚注仍写「20 周前为头臀长」应判红', !/孕20周前为头臀长/.test(fs.readFileSync(path.join(REPO, 'frontend', 'src', 'views', 'WeeklyDetailView.vue'), 'utf8')));
})();

// D2 宫缩页那句「点开始后才会计入记录」只弹一次（每次进页面都弹过，用户点名烦）
const CTV = path.join(REPO, 'frontend', 'src', 'views', 'ContractionTimerView.vue');
const ctSrc = fs.existsSync(CTV) ? fs.readFileSync(CTV, 'utf8') : '';
ok('宫缩提示有 localStorage 闸（读写各一次）', (ctSrc.match(/pj\.contractionHintSeen/g) || []).length >= 2);
ok('本周变化文案不用 ASCII 直引号（中文引号统一为“”）', !/"/.test(weeklySrc), '仍含 ASCII 直引号');
ok('反例·文案里塞回 ASCII 直引号应判红', /"/.test(weeklySrc.replace('“两个人”', '"两个人"')));
ok('宫缩提示在闸内（不是无条件 message.info）', /if \(!resumed && !localStorage\.getItem\('pj\.contractionHintSeen'\)\)/.test(ctSrc));

// D3 文案口径（2026-12-21）：逐周发育/提示是直接显示给孕妈看的，三条口径要有套件守着：
//   ① 中文文案不夹带未登记的英文词（w30 曾写「 wrinkly皮肤变光滑」——翻译残留，半角空格+英文）；
//      医学缩写只放行 NT / OGTT / B（B超、B族链球菌）。
//   ② 孕晚期从 28 周起算（教材口径，排期 cs_006「28-30周…进入孕晚期」同口径），
//      27 周及以前不许写「孕晚期开始」。
//   ③ 37 周前每两周一次产检（排期 cs_006「开始每两周一次产检」、cs_010 37 周「从本周起每周产检」），
//      37 周前的 tips 不许写「每周产检」。
console.log('=== D3. 文案口径（英文混排 / 孕晚期起点 / 产检频率）===');
function auditCopy(d) {
  const ALLOW = new Set(['NT', 'OGTT', 'B']);
  const errors = [];
  for (const e of (d || [])) {
    const wk = e.week;
    for (const k of ['size_metaphor', 'development', 'tips']) {
      const s = String(e[k] || '');
      for (const w of s.match(/[A-Za-z]+/g) || []) {
        if (!ALLOW.has(w)) errors.push('w' + wk + '.' + k + ' 夹带英文词「' + w + '」');
      }
      if (/\s/.test(s)) errors.push('w' + wk + '.' + k + ' 含半角空白');
    }
    // 「即将进入孕晚期」是 27 周该说的话，只拦把 27 周说成已进入/已开始孕晚期的写法
    if (wk <= 27 && /(?<!即将|马上|快要)进入孕晚期|孕晚期开始/.test(String(e.tips || ''))) errors.push('w' + wk + ' tips 提前写「孕晚期」（28 周起）');
    if (wk <= 36 && /每周.{0,2}产检/.test(String(e.tips || ''))) errors.push('w' + wk + ' tips 写「每周产检」早于 37 周');
  }
  return errors;
}
const copyErrors = auditCopy(real.data || []);
ok('真实数据文案口径干净（无未登记英文词 / 无半角空白 / 孕晚期起点 / 37 周前不写每周产检）', copyErrors.length === 0, copyErrors.join(' | '));
(function () {
  const w30 = (real.data || []).find((x) => x.week === 30) || {};
  ok('w30 development 无英文残留（wrinkly 已改中文）', !/[A-Za-z]/.test(String(w30.development || '')), w30.development);
  const w35 = (real.data || []).find((x) => x.week === 35) || {};
  ok('w35 tips 写「每两周产检」', /每两周产检/.test(String(w35.tips || '')), w35.tips);
  // 跨文件口径：产检排期是频率的真源，两边必须说同一件事
  const sch = JSON.parse(fs.readFileSync(path.join(APP, 'data', 'checkup_schedule.json'), 'utf8'));
  const cs6 = sch.find((x) => x.id === 'cs_006') || {};
  const cs10 = sch.find((x) => x.id === 'cs_010') || {};
  ok('排期 cs_006 写「每两周一次产检」', /每两周一次产检/.test(String(cs6.description || '')), cs6.description);
  ok('排期 cs_010（37 周）写「从本周起每周产检」', /从本周起每周产检/.test(String(cs10.description || '')), cs10.description);
  // 反例：三条口径各自塞回旧文案都必须判红
  const clone = () => JSON.parse(JSON.stringify(real.data || []));
  const a = clone(); a.find((x) => x.week === 30).development = '大脑快速发育， wrinkly皮肤变光滑';
  ok('反例·w30 写回「 wrinkly皮肤变光滑」应判红', auditCopy(a).length > 0);
  const b = clone(); b.find((x) => x.week === 35).tips = '每周产检，准备待产包';
  ok('反例·w35 写回「每周产检」应判红', auditCopy(b).length > 0);
  const c = clone(); c.find((x) => x.week === 27).tips = '孕晚期开始，注意休息';
  ok('反例·w27 写回「孕晚期开始」应判红', auditCopy(c).length > 0);
})();

// D4 事实口径（2026-12-22）：逐周里程碑 / 提示是直接给孕妈看的知识点，按教材与《孕前和孕期保健指南（2018）》校对：
//   ① 胎心搏动始于孕 5~6 周（w6 已写「心脏开始跳动」）—— w8 不得再写「心脏开始跳动」；
//      《孕前和孕期保健指南（2018）》首次产检：胎心率测定（多普勒听诊，妊娠 12 周左右），
//      一般听诊器要 18~20 周才听得到 —— w8 不得写「可以听到胎心音」；
//   ② 妊娠 10 周（受精后 8 周）内称胚胎，妊娠 11 周起称胎儿 —— 11 周前不得写「进入胎儿期」，w11 必须写；
//   ③ 中孕期母体血清学筛查（唐筛）妊娠 15~20 周，最佳 16~18 周 —— w14 提示须写明 15~20周 窗口；
//   ④ 妊娠 29~32 周产前检查的健康教育才提「开始注意胎动或计数胎动」—— w26 不得写「坚持数胎动」；
//   ⑤ 胎头衔接（入盆）初产妇多在预产期前 1~2 周、经产妇多在临产后 —— w35 不得写「大部分宝宝已入盆」，
//      w36 不得写「头部入盆」。
console.log('=== D4. 发育里程碑与提示的事实口径 ===');
function auditFacts(d) {
  const errs = [];
  const by = {};
  for (const e of (d || [])) by[e.week] = e;
  const w8 = by[8] || {}, w11 = by[11] || {}, w14 = by[14] || {}, w26 = by[26] || {}, w35 = by[35] || {}, w36 = by[36] || {};
  if (/心脏开始跳动/.test(String(w8.development || ''))) errs.push('w8 development 重复写「心脏开始跳动」（胎心搏动始于孕 5~6 周，w6 已写）');
  if (/听到胎心音/.test(String(w8.tips || ''))) errs.push('w8 tips 写「可以听到胎心音」（多普勒约 12 周、听诊器 18~20 周才听得到）');
  for (let wk = 1; wk <= 10; wk++) {
    const e = by[wk] || {};
    if (/进入胎儿期/.test(String(e.development || '')) || /进入胎儿期/.test(String(e.tips || ''))) {
      errs.push('w' + wk + ' 提前写「进入胎儿期」（妊娠 11 周起称胎儿）');
    }
  }
  if (!/进入胎儿期/.test(String(w11.development || ''))) errs.push('w11 development 未写「进入胎儿期」（妊娠 11 周起称胎儿）');
  if (!/15~20周/.test(String(w14.tips || ''))) errs.push('w14 tips 未写明中期唐筛窗口「15~20周」');
  if (/坚持数胎动/.test(String(w26.tips || ''))) errs.push('w26 tips 写「坚持数胎动」（指南 29~32 周产检才提开始注意胎动或计数胎动）');
  if (/大部分宝宝已入盆/.test(String(w35.development || ''))) errs.push('w35 development 写「大部分宝宝已入盆」（初产妇多在预产期前 1~2 周、经产妇多在临产后衔接）');
  if (/头部入盆/.test(String(w36.development || ''))) errs.push('w36 development 写「头部入盆」（36 周胎头刚开始衔接）');
  return errs;
}
const factErrors = auditFacts(real.data || []);
ok('真实数据事实口径干净（胎心搏动 / 听到胎心音 / 胚胎期→胎儿期 / 唐筛窗口 / 数胎动起点 / 入盆时间）', factErrors.length === 0, factErrors.join(' | '));
(function () {
  const by = {}; for (const e of (real.data || [])) by[e.week] = e;
  // 正向锚点：原文必须还在（不是靠删掉整句过关）
  ok('w6 development 仍写「心脏开始跳动」（胎心搏动起点锚点）', /心脏开始跳动/.test(String((by[6] || {}).development || '')));
  ok('w11 development 写「进入胎儿期」（教材口径：妊娠 11 周起称胎儿）', /进入胎儿期/.test(String((by[11] || {}).development || '')));
  ok('w14 tips 写明中期唐筛窗口 15~20周', /15~20周/.test(String((by[14] || {}).tips || '')));
  ok('w8 tips 写「B超可见胎心搏动」', /B超可见胎心搏动/.test(String((by[8] || {}).tips || '')));
  // 反例：七处旧文案各自塞回都必须判红
  const clone = () => JSON.parse(JSON.stringify(real.data || []));
  const a = clone(); a.find((x) => x.week === 8).development = '心脏开始跳动，四肢萌芽';
  ok('反例·w8 写回「心脏开始跳动」应判红', auditFacts(a).length > 0);
  const b = clone(); b.find((x) => x.week === 8).tips = '可以听到胎心音，避免自行服药';
  ok('反例·w8 写回「可以听到胎心音」应判红', auditFacts(b).length > 0);
  const c = clone(); c.find((x) => x.week === 9).development = '手指脚趾分化，胚胎期结束进入胎儿期';
  ok('反例·w9 写回「进入胎儿期」应判红', auditFacts(c).length > 0);
  const d2 = clone(); d2.find((x) => x.week === 14).tips = '中期唐筛时间窗口';
  ok('反例·w14 写回「中期唐筛时间窗口」（无 15~20周 窗口）应判红', auditFacts(d2).length > 0);
  const e2 = clone(); e2.find((x) => x.week === 26).tips = '坚持数胎动';
  ok('反例·w26 写回「坚持数胎动」应判红', auditFacts(e2).length > 0);
  const f = clone(); f.find((x) => x.week === 35).development = '肾脏成熟，大部分宝宝已入盆';
  ok('反例·w35 写回「大部分宝宝已入盆」应判红', auditFacts(f).length > 0);
  const g = clone(); g.find((x) => x.week === 36).development = '肺部成熟，头部入盆';
  ok('反例·w36 写回「头部入盆」应判红', auditFacts(g).length > 0);
})();

// D5 前端「本周变化」weekly-development.ts 同步（2026-12-22）：P3-59 只改了后端 fetal_development.json，
//   前端本周变化页（WeeklyDetailView）与首页入口卡还在显示同一批旧说法（改前 14 行），与 D3 / D4 已审口径打架：
//   ① 胚胎期→胎儿期：w8「教科书上“胚胎期”到此结束」、w10「正式从“胚胎”升级为“胎儿”/ 胚胎期正式结束，进入胎儿期」
//      ——《妇产科学》：妊娠 10 周（受精后 8 周）内称胚胎，妊娠 11 周（受精后第 9 周）起称胎儿（D4 ② 同口径）；
//   ② 入盆（衔接）：w34「初产妇多在 36 周前后入盆」、w36「初产妇大多这周前后入盆」、w37「初产宝宝多数已经入盆」
//      ——初产妇多在预产期前 1~2 周衔接、经产妇多在临产后（《妇产科学》分娩机制·衔接；D4 ⑤ 同口径）；
//   ③ 产检频次：w36「产检改为每周一次」「产检改每周一次」「每周产检别缺」、w40「每周两次产检」
//      ——排期 cs_006「进入孕晚期，开始每两周一次产检」、cs_010（37 周）「从本周起每周产检直至分娩」（D3 ③ 同口径）；
//   ④ 每周增重：w14「每周约 0.3~0.5kg」、w29「孕晚期每周约 0.5kg」
//      ——WS/T 801—2022 表 1 正常 BMI（18.5≤BMI<24.0）每周增重推荐值 0.37（0.26~0.48）kg，排期 cs_006 同口径。
console.log('=== D5. 前端本周变化 weekly-development.ts 同步（胚胎期 / 入盆 / 产检频次 / 每周增重）===');
function auditWeeklyFacts(src) {
  const seg = weeklySegments(String(src || ''));
  if (!seg[8] || !seg[10] || !seg[11] || !seg[34] || !seg[36] || !seg[37] || !seg[14] || !seg[29] || !seg[40]) {
    return ['weekly-development.ts 解析失败（缺 w8 / w10 / w11 / w14 / w29 / w34 / w36 / w37 / w40 段）'];
  }
  const errs = [];
  const has = (w, rx) => rx.test(seg[w] || '');
  // ① 胚胎期→胎儿期（11 周前不得写「进入胎儿期 / 胚胎期结束」，w11 必须写「进入胎儿期」）
  for (let w = 4; w <= 10; w++) {
    if (has(w, /胚胎期.{0,6}(到此结束|正式结束)|进入胎儿期|升级为.{0,2}胎儿/)) {
      errs.push('w' + w + ' 提前写「胚胎期结束 / 升级为胎儿 / 进入胎儿期」（妊娠 11 周起称胎儿）');
    }
  }
  if (!has(11, /进入胎儿期/)) errs.push('w11 未写「进入胎儿期」（妊娠 11 周起称胎儿）');
  // ② 入盆（衔接）：初产妇多在预产期前 1~2 周
  for (const w of [34, 36, 37]) {
    if (has(w, /36\s*周前后入盆|这周前后入盆|多数已经?入盆/)) {
      errs.push('w' + w + ' 写「36 周前后 / 这周前后 / 多数已入盆」（初产妇多在预产期前 1~2 周衔接）');
    }
  }
  if (!has(34, /预产期前\s*1~2\s*周/)) errs.push('w34 未写「预产期前 1~2 周」（初产妇入盆时间）');
  if (!has(37, /预产期前\s*1~2\s*周/)) errs.push('w37 未写「预产期前 1~2 周」（初产妇入盆时间）');
  // ③ 产检频次：37 周前每两周一次、37 周起每周（排期 cs_006 / cs_010）
  for (let w = 4; w <= 35; w++) {
    if (/每周产检|每周一次/.test(seg[w] || '')) errs.push('w' + w + ' 提前写「每周产检 / 每周一次」（排期 cs_010：37 周起每周产检）');
  }
  const w36Sents = (seg[36] || '').split(/[。；：:]/);
  if (w36Sents.some((s) => /每周产检|每周一次/.test(s) && !/37\s*周起/.test(s))) {
    errs.push('w36 有句子写「每周产检 / 每周一次」但未带「37 周起」（排期 cs_010：37 周起每周产检）');
  }
  if (!has(36, /37\s*周起/)) errs.push('w36 未写「37 周起」（排期 cs_006 每两周一次 → cs_010 37 周起每周产检）');
  if (has(40, /每周两次产检/)) errs.push('w40 写「每周两次产检」（排期 cs_010：37 周起每周产检）');
  // ④ 每周增重（WS/T 801—2022：正常 BMI 每周 0.26~0.48kg，与排期 cs_006 同口径）
  if (has(14, /0\.3~0\.5\s*kg/)) errs.push('w14 写「每周约 0.3~0.5kg」（WS/T 801—2022 正常 BMI 每周 0.26~0.48kg）');
  if (has(29, /每周约\s*0\.5\s*kg/)) errs.push('w29 写「每周约 0.5kg」（WS/T 801—2022 正常 BMI 每周 0.26~0.48kg）');
  if (!has(14, /0\.26~0\.48\s*kg/) || !has(29, /0\.26~0\.48\s*kg/)) errs.push('w14 / w29 未写「0.26~0.48kg」（WS/T 801—2022 正常 BMI 每周增重推荐值）');
  return errs;
}
const wfErrors = auditWeeklyFacts(weeklySrc);
ok('前端本周变化 weekly-development.ts 事实口径干净（胚胎期 / 入盆 / 产检频次 / 每周增重）', wfErrors.length === 0, wfErrors.join(' | '));
(function () {
  const seg = weeklySegments(weeklySrc);
  ok('w11 写「进入胎儿期」（妊娠 11 周起称胎儿）', /进入胎儿期/.test(seg[11] || ''));
  ok('w34 / w37 写「预产期前 1~2 周」（初产妇入盆时间）', /预产期前\s*1~2\s*周/.test(seg[34] || '') && /预产期前\s*1~2\s*周/.test(seg[37] || ''));
  ok('w36 写「37 周起」（产检频次与排期 cs_010 同口径）', /37\s*周起/.test(seg[36] || ''));
  ok('w14 / w29 写「0.26~0.48kg」（WS/T 801—2022 正常 BMI 每周增重）', /0\.26~0\.48\s*kg/.test(seg[14] || '') && /0\.26~0\.48\s*kg/.test(seg[29] || ''));
  // 反例：把改前的旧文案逐条塞回（整段替换），auditWeeklyFacts 必须判红
  const bad = (w, from, to) => {
    const s = seg[w] || '';
    if (!s.includes(from)) return null;
    return weeklySrc.replace(s, () => s.replace(from, to));
  };
  const cases = [
    ['w8 写回「教科书上“胚胎期”到此结束」', 8, '此时仍属胚胎期，妊娠 11 周起才称胎儿', '教科书上“胚胎期”到此结束'],
    ['w10 写回「正式从“胚胎”升级为“胎儿”」', 10, '胚胎期的最后一周', '正式从“胚胎”升级为“胎儿”'],
    ['w11 删掉「进入胎儿期」', 11, '正式进入胎儿期（妊娠 11 周起称胎儿）。', ''],
    ['w34 写回「36 周前后入盆」', 34, '预产期前 1~2 周入盆，经产妇多在临产后', '36 周前后入盆'],
    ['w36 写回「产检改为每周一次」', 36, '从 37 周起产检改为每周一次。', '产检改为每周一次。'],
    ['w36 写回「每周产检别缺」', 36, '产检别缺（37 周起每周一次）', '每周产检别缺'],
    ['w37 写回「初产宝宝多数已经入盆」', 37, '多数宝宝会在预产期前 1~2 周入盆', '初产宝宝多数已经入盆'],
    ['w14 写回「每周约 0.3~0.5kg」', 14, '正常 BMI 每周约 0.26~0.48kg', '每周约 0.3~0.5kg'],
    ['w29 写回「孕晚期每周约 0.5kg」', 29, '正常 BMI 每周约 0.26~0.48kg', '孕晚期每周约 0.5kg'],
    ['w40 写回「每周两次产检」', 40, '每周产检盯羊水和胎心（临近或超过预产期可能加密，视医院安排）', '每周两次产检盯羊水和胎心（视医院安排）'],
  ];
  for (const [label, w, from, to] of cases) {
    const mutated = bad(w, from, to);
    ok('反例·' + label + ' 应判红', mutated !== null && mutated !== weeklySrc && auditWeeklyFacts(mutated).length > 0, mutated === null ? '锚点不存在' : 'auditWeeklyFacts 返回 0 条错误（假绿）');
  }
})();

// D6 数胎动计数法对齐《胎动管理专家共识（2025）》（2026-12-22）：P3-84 只同步了胚胎期 / 入盆 / 产检频次 / 每周增重，
//   前端「本周变化」的 3 处数胎动文案仍是旧口径，且彼此打架：
//   ① w27 tip「早中晚各数 1 小时，2 小时内≥6 次为正常下限口径」—— 共识（中华围产医学杂志 2025;28(10):817-822）
//      推荐意见 2-1：妊娠 28 周开始自我监测胎动；计数方法为妊娠 28 周后取左侧卧位（非仰卧），专心连续准确计数 2 h，
//      胎动次数 10 次或以上即为满意；计数 2 h 内的胎动未达到 10 次需要进一步评估。低危孕妇也可做相对计数（看规律）。
//   ② w29 mom「早晚各数 1 小时」—— 与 w27「早中晚各数 1 小时」自相矛盾，也不在共识口径里；
//   ③ w34 tip「明显少于平时一半」—— 共识未给「一半」阈值，评估线是「连续 2 小时不足 10 次 / 正常运动模式明显改变」。
console.log('=== D6. 数胎动计数法对齐《胎动管理专家共识（2025）》（w27 / w29 / w34）===');
function auditFetalMoveCount(src) {
  const seg = weeklySegments(String(src || ''));
  if (!seg[27] || !seg[29] || !seg[34]) return ['weekly-development.ts 解析失败（缺 w27 / w29 / w34 段）'];
  const errs = [];
  const has = (w, rx) => rx.test(seg[w] || '');
  // ① 旧计数法（早中晚 / 早晚 各数 1 小时；2 小时内 ≥6 次；少于平时一半）不得出现
  for (let w = 20; w <= 40; w++) {
    if (has(w, /(早中晚|早晚)各数\s*1\s*小时|各数\s*1\s*小时/)) errs.push('w' + w + ' 写「各数 1 小时」（共识：左侧卧位连续数 2 小时）');
    if (has(w, /2\s*小时内?\s*(≥|>=|大于等于)\s*6\s*次/)) errs.push('w' + w + ' 写「2 小时内≥6 次」（共识：连续数 2 小时 ≥10 次为满意，不足 10 次需进一步评估）');
    if (has(w, /少于平时一半/)) errs.push('w' + w + ' 写「少于平时一半」（共识：评估线是连续 2 小时不足 10 次 / 正常运动模式明显改变）');
  }
  // ② 正向：w27 / w29 写「左侧卧位 + 2 小时 + 10 次」；w34 写「2 小时 + 10 次 + 胎心监护」；w27 写「28 周」
  for (const w of [27, 29]) {
    if (!has(w, /左侧卧位/)) errs.push('w' + w + ' 未写「左侧卧位」（共识计数体位：左侧卧位、非仰卧）');
    if (!has(w, /2\s*小时/)) errs.push('w' + w + ' 未写「2 小时」（共识：专心连续准确计数 2h）');
    if (!has(w, /10\s*次/)) errs.push('w' + w + ' 未写「10 次」（共识：胎动次数 10 次或以上即为满意）');
  }
  if (!has(27, /28\s*周/)) errs.push('w27 未写「28 周」（共识推荐意见 2-1：妊娠 28 周开始自我监测胎动）');
  if (!has(34, /2\s*小时/)) errs.push('w34 未写「2 小时」（共识：计数 2h 胎动不足 10 次需进一步评估）');
  if (!has(34, /10\s*次/)) errs.push('w34 未写「10 次」（共识：胎动次数 10 次或以上即为满意）');
  if (!has(34, /胎心监护|NST/)) errs.push('w34 未写「胎心监护 / NST」（共识推荐意见 3-1：胎动减少就医后行 NST 或超声评估）');
  return errs;
}
const fmErrors = auditFetalMoveCount(weeklySrc);
ok('前端数胎动计数法对齐《胎动管理专家共识（2025）》（w27 / w29 / w34：左侧卧位连续数 2 小时，≥10 次为满意）', fmErrors.length === 0, fmErrors.join(' | '));
(function () {
  const seg = weeklySegments(weeklySrc);
  ok('w27 写「28 周」与「左侧卧位」（共识推荐意见 2-1）', /28\s*周/.test(seg[27] || '') && /左侧卧位/.test(seg[27] || ''));
  ok('w27 / w29 写「2 小时」与「10 次」（共识计数法：连续数 2h，≥10 次为满意）', /2\s*小时/.test(seg[27] || '') && /10\s*次/.test(seg[27] || '') && /2\s*小时/.test(seg[29] || '') && /10\s*次/.test(seg[29] || ''));
  ok('w34 写「10 次」与「胎心监护」（共识推荐意见 3-1：胎动减少就医后行 NST 或超声评估）', /10\s*次/.test(seg[34] || '') && /胎心监护/.test(seg[34] || ''));
  // 反例：把改前的旧文案逐条写回，auditFetalMoveCount 必须判红
  const bad = (w, from, to) => {
    const s = seg[w] || '';
    if (!s.includes(from)) return null;
    return weeklySrc.replace(s, () => s.replace(from, to));
  };
  const cases = [
    ['w27 写回「早中晚各数 1 小时」', 27, '取左侧卧位（不要仰卧）、专心连续数 2 小时，≥10 次为满意', '早中晚各数 1 小时，2 小时内≥6 次为正常下限口径'],
    ['w27 写回「2 小时内≥6 次」', 27, '≥10 次为满意；2 小时内不足 10 次', '2 小时内≥6 次为正常下限口径；不足 10 次'],
    ['w27 删掉「左侧卧位」', 27, '取左侧卧位（不要仰卧）、专心连续数 2 小时', '连续数 2 小时'],
    ['w29 写回「早晚各数 1 小时」', 29, '左侧卧位连续数 2 小时，≥10 次为满意；不足 10 次先休息后再数，仍不够就去医院评估', '早晚各数 1 小时'],
    ['w34 写回「明显少于平时一半」', 34, '胎动比平时明显减少、变弱，或连续 2 小时数不到 10 次、长时间没动静', '明显少于平时一半、或长时间没有动静'],
  ];
  for (const [label, w, from, to] of cases) {
    const mutated = bad(w, from, to);
    ok('反例·' + label + ' 应判红', mutated !== null && mutated !== weeklySrc && auditFetalMoveCount(mutated).length > 0, mutated === null ? '锚点不存在' : 'auditFetalMoveCount 返回 0 条错误（假绿）');
  }
})();

// D7 感光时点（2026-12-22）：前端「本周变化」w15 写「隔着肚皮能感知光线了（亮光会让 TA 转身避开）」，
//   与同文件 w26「眼睑开始睁开」、w28「对光有反应」自相矛盾，也不符合胚胎学事实 ——
//   眼睑约孕 9~10 周融合闭合，孕 20~24 周起组织学上才开始分离，多数胎儿 25~28 周才重新睁开
//   （Mayo Clinic：26 周时眼睛已发育但可能还要两周才睁开；Byun 2011 / PMC5102278：分离始于 20~24 周）；
//   对光刺激的反应与瞳孔对光反射更晚（26~28 周后、约 31 周瞳孔可对光收缩，PMC7428469），
//   且母体腹壁 + 子宫壁厚约 2cm 以上，外界光线大多被散射吸收（妈妈宝宝 2025 访谈放射师）；
//   后端 fetal_development.json w31「能感受光线」与孕晚期口径一致（保留正向锚点）。
//   规则：① 前端 4~24 周不得写「感知光线 / 感受光线 / 对光有反应 / 感光 / 亮光」；
//         ② w15 须写「眼睑」+「闭」+「26~28 周」，且不得出现光线 / 感光 / 亮光；
//         ③ w26 须写「眼睑开始睁开」、w28 须写「对光有反应」、w29 须写「强光」；
//         ④ 后端 1~24 周 development / tips 不得写「感受光线 / 感知光线 / 对光有反应」，w31 保留「能感受光线」锚点。
console.log('=== D7. 感光时点（眼睑闭合 → 26~28 周睁开 → 对光反应）===');
function auditLightPerception(src, dev) {
  const seg = weeklySegments(String(src || ''));
  if (!seg[15] || !seg[26] || !seg[28] || !seg[29]) return ['weekly-development.ts 解析失败（缺 w15 / w26 / w28 / w29 段）'];
  const errs = [];
  const lightRx = /感知光线|感受光线|对光.{0,3}反应|感光|亮光/;
  for (let w = 4; w <= 24; w++) {
    if (lightRx.test(seg[w] || '')) errs.push('w' + w + ' 写「感知光线 / 感光 / 亮光」（眼睑约 26~28 周才重新睁开）');
  }
  if (!/眼睑/.test(seg[15]) || !/闭/.test(seg[15])) errs.push('w15 未写「眼睑…闭合」（孕 9~10 周融合闭合，约 26~28 周才睁开）');
  if (!/26~28\s*周/.test(seg[15])) errs.push('w15 未写「26~28 周」（眼睑重新睁开的时点）');
  if (lightRx.test(seg[15])) errs.push('w15 仍写光线 / 感光 / 亮光（15 周眼睑尚未睁开，不能感知光线）');
  if (!/眼睑开始睁开/.test(seg[26])) errs.push('w26 未写「眼睑开始睁开」（眼睑睁开起点锚点）');
  if (!/对光有反应/.test(seg[28])) errs.push('w28 未写「对光有反应」（28 周对光反应锚点）');
  if (!/强光/.test(seg[29])) errs.push('w29 未写「强光」（29 周隔着肚皮强光照射有反应锚点）');
  const by = {};
  for (const e of (dev || [])) by[e.week] = e;
  for (let w = 1; w <= 24; w++) {
    const e = by[w] || {};
    if (lightRx.test(String(e.development || '')) || lightRx.test(String(e.tips || ''))) {
      errs.push('后端 w' + w + ' 写「感受光线 / 感知光线 / 对光有反应」（眼睑约 26~28 周才睁开）');
    }
  }
  if (!/感受光线/.test(String((by[31] || {}).development || ''))) errs.push('后端 w31 未写「感受光线」（孕晚期感光锚点）');
  return errs;
}
const lpErrors = auditLightPerception(weeklySrc, real.data || []);
ok('前端 w15 感光时点已修正（眼睑仍闭合、约 26~28 周才睁开；4~24 周不写感知光线）', lpErrors.length === 0, lpErrors.join(' | '));
(function () {
  const seg = weeklySegments(weeklySrc);
  ok('w15 写「眼睑…闭合」与「26~28 周」', /眼睑/.test(seg[15]) && /闭/.test(seg[15]) && /26~28\s*周/.test(seg[15]));
  ok('w26 写「眼睑开始睁开」、w28 写「对光有反应」、w29 写「强光」（时点与 w15 一致）',
    /眼睑开始睁开/.test(seg[26]) && /对光有反应/.test(seg[28]) && /强光/.test(seg[29]));
  // 反例：把改前旧文案写回 / 删掉眼睑闭合 / 后端提前写感光，auditLightPerception 必须判红
  const badW15 = (from, to) => {
    const s = seg[15] || '';
    if (!s.includes(from)) return null;
    return weeklySrc.replace(s, () => s.replace(from, to));
  };
  const c1 = badW15('眼睑还闭着（约 26~28 周才会重新睁开）', '隔着肚皮能感知光线了（亮光会让 TA 转身避开）');
  ok('反例·w15 写回「隔着肚皮能感知光线了」应判红', c1 !== null && c1 !== weeklySrc && auditLightPerception(c1, real.data || []).length > 0,
    c1 === null ? '锚点不存在' : 'auditLightPerception 返回 0 条错误（假绿）');
  const c2 = badW15('视网膜继续发育', '视网膜感光能力发育，隔肚皮感知光线');
  ok('反例·w15 写回「视网膜感光能力发育，隔肚皮感知光线」应判红', c2 !== null && c2 !== weeklySrc && auditLightPerception(c2, real.data || []).length > 0,
    c2 === null ? '锚点不存在' : 'auditLightPerception 返回 0 条错误（假绿）');
  // 删掉 w15 全部眼睑 / 26~28 周表述（baby 句 + babyPoints 第 1 条一起替换），审计必须判红
  const c3a = badW15('眼睑还闭着（约 26~28 周才会重新睁开）', '眼睛在肚子里转来转去');
  const c3 = c3a === null ? null : c3a.replace("'眼睑仍闭合：约 26~28 周才重新睁开', ", "'胎动渐渐明显', ");
  ok('反例·w15 删掉「眼睑…闭合 / 26~28 周」应判红', c3 !== null && c3 !== weeklySrc && auditLightPerception(c3, real.data || []).length > 0,
    c3 === null ? '锚点不存在' : 'auditLightPerception 返回 0 条错误（假绿）');
  const clone = () => JSON.parse(JSON.stringify(real.data || []));
  const d1 = clone(); d1.find((x) => x.week === 15).development = '五官成形，隔着肚皮能感受光线';
  ok('反例·后端 w15 写「能感受光线」应判红', auditLightPerception(weeklySrc, d1).length > 0);
})();

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n==== 结果：' + PASS + ' 通过 / ' + FAIL + ' 失败' + (SKIP ? ' / ' + SKIP + ' 跳过' : '') + ' ====');
process.exit(FAIL ? 1 : 0);
