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

fs.rmSync(TMP, { recursive: true, force: true });
console.log('\n==== 结果：' + PASS + ' 通过 / ' + FAIL + ' 失败' + (SKIP ? ' / ' + SKIP + ' 跳过' : '') + ' ====');
process.exit(FAIL ? 1 : 0);
