/**
 * 记录页「全部功能」的端到端核验（真实后端 + 真实 HTTP）
 *
 * 【为什么需要它】
 * 记录页有 28 个可录入的类别，每个类别的通路都是「前端表单 → POST 字段名 → db 列 → 读回 → 列表渲染」。
 * 这条链路上任何一个字段名写错、列名不存在、读侧没做类型归一，表现都是**静默的**：
 * 接口照样 200 + code 0，前端照样弹「已保存」，但库里是空的 / 读回来是字符串。
 * 静态检查（verify_record_entrypoints.js）只能确认「源码里有这么写」，
 * 证明不了「真的存进去了、真的读得回来、类型真的对」。所以这里逐类跑真的 HTTP。
 *
 * 【每个类别跑 8 个断言】
 *   A 建：POST 到空日期 → 提交的每个字段都真的能被读回
 *   B 类型：读回的数字列必须是 number（防老库 TEXT 列把 92 读成 "92"）
 *   C 部分更新：同一天再 POST 另一个字段 → 先前的字段不能被抹掉
 *   D 改：PUT 改一个字段 → 值真的变了，其它字段还在
 *   E 删除守卫：删不存在的 id → 必须报错（不能"假成功"）
 *   F 删：删掉真记录 → code 0 且读回为 null
 *   G 脏值：非法枚举 → 记录实际行为（当前后端不校验，此项只报告不判失败）
 *   H 坏日期：非法日期 → 记录实际行为（关注是否被静默改成今天）
 *
 * 用法：node verify_record_page_functions.js
 * 产物：tools/verify/.tmp/record-functions/report.json（逐项明细）
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const env = require('./_env');
const ROOT = env.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const T = path.join(os.tmpdir(), 'pj-record-functions');
const OUT = path.join(env.TMP, 'record-functions');
const PORT = Number(process.env.PJ_TCP_PORT || 38511);
const GW = '/app/pregnancyjournal';
const API = GW + '/api/v1';

let pass = 0, fail = 0;
const findings = [];
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✔ ${name}`); }
  else { fail++; console.log(`  ✘ ${name}${detail ? ' — ' + detail : ''}`); }
  findings.push({ name, ok: !!ok, detail: detail || '' });
}
function note(msg) { console.log(`  ℹ ${msg}`); findings.push({ name: msg, ok: null, detail: 'report-only' }); }

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const serverEnv = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T, DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'), MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'), DATA_DIR: T, LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

function req(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf-8');
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {};
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(d); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: d });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 记录页 41 个可录入类别的字段矩阵：与 RecordView.vue / AddRecordDialog.vue 的提交内容一致 */
const TYPES = [
  { key: '体重', write: { weight: 64.2, note: '体重备注' }, numeric: ['weight'], str: ['note'] },
  { key: '三围', write: { waist: 85.5 }, numeric: ['waist'], str: [] },
  { key: '水肿', write: { edema_level: 'mild' }, numeric: [], str: ['edema_level'] },
  { key: '分泌物', write: { vaginal_discharge: 'more' }, numeric: [], str: ['vaginal_discharge'] },
  { key: '皮肤状况', write: { skin_condition: 'stretch_marks' }, numeric: [], str: ['skin_condition'] },
  { key: '排尿情况', write: { urination_frequency: 'frequent' }, numeric: [], str: ['urination_frequency'] },
  { key: '血压', write: { blood_pressure_systolic: '118', blood_pressure_diastolic: '76' }, numeric: [], str: ['blood_pressure_systolic'] },
  { key: '血糖', write: { blood_glucose_fasting: 4.8 }, numeric: ['blood_glucose_fasting'], str: [] },
  { key: '胎心', write: { fetal_heart_rate: 142 }, numeric: ['fetal_heart_rate'], str: [] },
  { key: '便便', write: { stool_record: JSON.stringify({ count: 2, consistency: 'normal' }) }, numeric: [], str: ['stool_record'] },
  { key: '心情', write: { mood: '4', mood_note: '今天不错' }, numeric: [], str: ['mood', 'mood_note'] },
  { key: '症状', write: { symptoms: JSON.stringify(['恶心', '乏力']) }, numeric: [], str: ['symptoms'] },
  { key: '补充剂', write: { supplement_record: JSON.stringify([{ name: '叶酸' }, { name: '钙片' }]) }, numeric: [], str: ['supplement_record'] },
  { key: '好习惯', write: { habit_text: '散步30分钟' }, numeric: [], str: ['habit_text'] },
  { key: '体温', write: { body_temperature: 36.6 }, numeric: ['body_temperature'], str: [] },
  { key: '睡眠', write: { sleep_hours: 7.5, sleep_quality: 'good' }, numeric: ['sleep_hours'], str: ['sleep_quality'] },
  { key: '饮水', write: { water_intake: 1800 }, numeric: ['water_intake'], str: [] },
  { key: '饮食', write: { diet_note: '早餐吃了鸡蛋' }, numeric: [], str: ['diet_note'] },
  { key: '运动', write: { exercise_type: '散步', exercise_duration: 30, exercise_intensity: '中等' }, numeric: ['exercise_duration'], str: ['exercise_type', 'exercise_intensity'] },
  { key: '胎动', write: { fetal_movement_count: 12, fetal_movement_duration: 20 }, numeric: ['fetal_movement_count', 'fetal_movement_duration'], str: [] },
  { key: '宫缩', write: { contraction_count: 1, contraction_duration: 45, contraction_interval: 8.5, contraction_pain: '轻微' }, numeric: ['contraction_duration', 'contraction_interval'], str: ['contraction_pain'] },
  { key: '计划', write: { plan_text: '明天去产检', plan_date: '2026-10-01' }, numeric: [], str: ['plan_text', 'plan_date'] },
  { key: '爱爱', write: { intimacy_record: JSON.stringify({ count: 1, has_protection: 'yes', protection_type: 'condom' }) }, numeric: [], str: ['intimacy_record'] },
  { key: 'hCG', write: { hcg_value: 50000, hcg_weeks: 6 }, numeric: ['hcg_value', 'hcg_weeks'], str: [] },
  // 早孕激素化验（2026-12-22 用户建议新增）：孕酮 / 雌二醇 / 促黄体生成素
  { key: '孕酮', write: { progesterone: 25.6 }, numeric: ['progesterone'], str: [] },
  { key: '雌二醇', write: { estradiol: 320 }, numeric: ['estradiol'], str: [] },
  { key: '促黄体生成素', write: { lh: 1.2 }, numeric: ['lh'], str: [] },
  // 产检 / B超测量 + 孕期常见化验（2026-12-22 第二弹：补全遗漏的记录字段）
  // 2026-12-23 新增：B超孕囊平均直径（孕早期）
  { key: '孕囊', write: { gestational_sac: 18 }, numeric: ['gestational_sac'], str: [] },
  { key: '宫高', write: { fundal_height: 26.5 }, numeric: ['fundal_height'], str: [] },
  { key: '腹围', write: { abdominal_girth: 92.5 }, numeric: ['abdominal_girth'], str: [] },
  { key: '胎位', write: { fetal_position: '头位' }, numeric: [], str: ['fetal_position'] },
  { key: '宫颈长度', write: { cervical_length: 35 }, numeric: ['cervical_length'], str: [] },
  { key: '羊水指数', write: { amniotic_fluid_index: 12.5 }, numeric: ['amniotic_fluid_index'], str: [] },
  { key: '脐动脉S/D', write: { umbilical_sd: 2.51 }, numeric: ['umbilical_sd'], str: [] },
  { key: '胎儿估重', write: { fetal_weight_est: 2500 }, numeric: ['fetal_weight_est'], str: [] },
  { key: '血红蛋白', write: { hemoglobin: 118 }, numeric: ['hemoglobin'], str: [] },
  { key: '促甲状腺激素', write: { tsh: 1.85 }, numeric: ['tsh'], str: [] },
  { key: '铁蛋白', write: { ferritin: 45.2 }, numeric: ['ferritin'], str: [] },
  { key: '维生素D', write: { vitamin_d: 28.4 }, numeric: ['vitamin_d'], str: [] },
  { key: '糖化血红蛋白', write: { hba1c: 5.2 }, numeric: ['hba1c'], str: [] },
  { key: '总胆汁酸', write: { bile_acid: 3.5 }, numeric: ['bile_acid'], str: [] },
  { key: '尿酸', write: { uric_acid: 350, uric_acid_period: '空腹' }, numeric: ['uric_acid'], str: ['uric_acid_period'] },
  // 自定义记录条目每天的取值（2026-12-22 用户需求）：一天所有自定义项共用这一列 JSON
  { key: '自定义记录', write: { custom_records: JSON.stringify({ cr_demo: 12.5, cr_text: '胎教故事' }) }, numeric: [], str: ['custom_records'] },
];

const dstr = (off) => {
  const d = new Date(); d.setDate(d.getDate() + off);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const spawned = new Set();
function killTree(pid) {
  if (!pid) return;
  try { require('child_process').execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* 已退出 */ }
}

(async () => {
  const SHIM = path.join(env.VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  spawned.add(child);
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => { for (const p of spawned) killTree(p.pid); spawned.clear(); };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });
  process.on('SIGTERM', () => { cleanup(); process.exit(143); });

  // ---- 起服务 ----
  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const r = await req('GET', `${API}/pregnancies/active`); if (r.status === 200) { ready = true; break; } } catch (e) { /* not up */ }
  }
  if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1500)); cleanup(); process.exit(2); }

  const p1 = await req('POST', `${API}/pregnancies`, { last_period_date: dstr(-162), due_date: dstr(118) });
  let pid = p1.json && p1.json.data && p1.json.data.id;
  if (!pid) { const pa = await req('GET', `${API}/pregnancies/active`); pid = pa.json && pa.json.data && pa.json.data.id; }
  if (!pid) { console.log('建孕期失败:', JSON.stringify(p1.json)); cleanup(); process.exit(2); }

  const getByDate = async (date) => {
    const r = await req('GET', `${API}/daily-records/by-date/${date}?pregnancy_id=${encodeURIComponent(pid)}`);
    return { code: r.json && r.json.code, data: r.json && r.json.data };
  };

  console.log(`\n===== 逐类别跑「建 / 读 / 部分更新 / 改 / 删」 =====`);
  let offset = -300;                       // 每天一个类别，互不干扰
  const report = [];

  for (const t of TYPES) {
    const date = dstr(offset--);
    const errs = [];

    // A 建
    const created = await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: date, ...t.write });
    if (!(created.json && created.json.code === 0)) {
      check(`${t.key}：POST 保存成功`, false, `code=${created.json && created.json.code} msg=${created.json && created.json.message}`);
      report.push({ type: t.key, errs: ['POST 失败'] });
      continue;
    }
    let got = (await getByDate(date)).data || {};

    for (const [k, v] of Object.entries(t.write)) {
      if (String(got[k]) !== String(v)) errs.push(`字段 ${k} 未落库/读回不一致（提交 ${JSON.stringify(v)}，读回 ${JSON.stringify(got[k])}）`);
    }
    // B 数字列类型
    for (const k of t.numeric) {
      if (got[k] != null && typeof got[k] !== 'number') errs.push(`数字列 ${k} 读回是 ${typeof got[k]}（应为 number，老库 TEXT 列会读出字符串）`);
    }
    for (const k of t.str) {
      if (got[k] != null && typeof got[k] !== 'string') errs.push(`文本列 ${k} 读回是 ${typeof got[k]}`);
    }
    check(`${t.key}：建 → 读回一致且类型正确（${Object.keys(t.write).length} 个字段）`, errs.length === 0, errs.join('；'));

    // C 部分更新：同一天再写一个别的列，先前字段必须留着
    const second = await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: date, note: '第二轮备注' });
    got = (await getByDate(date)).data || {};
    const wiped = Object.keys(t.write).filter((k) => k !== 'note' && String(got[k]) !== String(t.write[k]));
    check(`${t.key}：同日再存其它字段不抹掉已有字段`, second.json && second.json.code === 0 && wiped.length === 0,
      wiped.length ? '被抹掉: ' + wiped.join(',') : `code=${second.json && second.json.code}`);
    const id = got.id;

    // D 改（PUT）
    if (id) {
      const firstKey = Object.keys(t.write).find((k) => k !== 'note');
      // custom_records 落库前会归一成 JSON 对象字符串（2026-12-22），所以这里用合法 JSON 对象作新值
      const newVal = t.numeric.includes(firstKey) ? Number(t.write[firstKey]) + 1
        : (firstKey === 'custom_records' ? JSON.stringify({ cr_put: 'changed_value' }) : 'changed_value');
      const put = await req('PUT', `${API}/daily-records/${id}`, { [firstKey]: newVal });
      got = (await getByDate(date)).data || {};
      const okD = put.json && put.json.code === 0 && String(got[firstKey]) === String(newVal);
      const others = Object.keys(t.write).filter((k) => k !== firstKey && k !== 'note');
      const lost = others.filter((k) => String(got[k]) !== String(t.write[k]));
      check(`${t.key}：PUT 改单字段生效且不误伤其它字段`, okD && lost.length === 0,
        [okD ? '' : `PUT 后 ${firstKey}=${JSON.stringify(got[firstKey])}（期望 ${JSON.stringify(newVal)}）`, lost.length ? '被误伤: ' + lost.join(',') : ''].filter(Boolean).join('；'));
    } else {
      check(`${t.key}：PUT 改单字段`, false, '读不到 id');
    }

    // E 删除守卫
    const delGhost = await req('DELETE', `${API}/daily-records/no-such-id-${Date.now()}`);
    check(`${t.key}：删不存在的 id 必须报错（防"假成功"）`, !!(delGhost.json && delGhost.json.code !== 0),
      `code=${delGhost.json && delGhost.json.code}`);

    // F 真删
    if (id) {
      const del = await req('DELETE', `${API}/daily-records/${id}`);
      const after = await getByDate(date);
      check(`${t.key}：删除生效（读回为 null）`, del.json && del.json.code === 0 && after.data == null,
        `del.code=${del.json && del.json.code} after=${JSON.stringify(after.data)}`);
    }
    report.push({ type: t.key, errs });
  }

  // ---- G/H 脏值与坏日期（只报告，不判失败：先看现状再决定要不要加校验）----
  console.log(`\n===== 边界行为（只报告） =====`);
  const dirtyDate = dstr(-900);
  const dirty = await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: dirtyDate, edema_level: 'banana', urination_frequency: 'zzz' });
  const dirtyGot = (await getByDate(dirtyDate)).data || {};
  if (dirty.json && dirty.json.code === 0 && dirtyGot.edema_level === 'banana') {
    note(`非法枚举被原样入库：edema_level="banana"、urination_frequency="zzz"（接口零校验；UI 走单选按钮所以用户碰不到，但列表/统计会把这个值原样显示出来）`);
  }

  const badDate = await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: 'not-a-date', weight: 61.1 });
  const todayGot = (await getByDate(dstr(0))).data || {};
  if (badDate.json && badDate.json.code === 0) {
    if (String(todayGot.weight) === '61.1') note(`非法日期 'not-a-date' 被**静默改成今天**并保存成功（weight 落到今天）——用户选错日期时不会得到任何提示`);
    else note(`非法日期 'not-a-date' 未报错，也未落到今天（weight 读回 ${JSON.stringify(todayGot.weight)}）`);
  }

  // ---- 本轮修复的写入格式 / 备注语义 / 取值域（2026-09-29）----
  // 这几条都是「前端改了写入方式」的回归闸门：前端不再写中文睡眠质量、
  // 备注改成显式字符串（可清空）、饮食与用药统一 JSON 形状、枚举取并集。
  console.log(`\n===== 本轮修复：写入格式 / 备注语义 / 取值域 =====`);

  // ① 「当天备注」可清空：曾经前端传 undefined ⇒ 后端整列跳过 ⇒ 用户删不掉备注
  const noteDay = dstr(-1200);
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: noteDay, weight: 63.1, note: '先写一条' });
  let nb = (await getByDate(noteDay)).data || {};
  check('当天备注：能写入（前置条件）', nb.note === '先写一条', `读回 ${JSON.stringify(nb.note)}`);
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: noteDay, weight: 63.1, note: '' });
  nb = (await getByDate(noteDay)).data || {};
  check('当天备注：传空串能真正清空（写 undefined 会被后端整列跳过 ⇒ 删不掉）',
    !nb.note, `读回 ${JSON.stringify(nb.note)}`);

  // ② 备注是「按天共享的一列」：别的类型保存（不带 note）不能把它抹掉
  const sharedDay = dstr(-1201);
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: sharedDay, weight: 60.5, note: '体重备注' });
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: sharedDay, edema_level: 'mild' });
  const sd = (await getByDate(sharedDay)).data || {};
  check('当天备注：是同一列，写别的类型不会抹掉它（水肿+体重备注共存）',
    sd.note === '体重备注' && sd.edema_level === 'mild',
    `note=${JSON.stringify(sd.note)} edema_level=${JSON.stringify(sd.edema_level)}`);

  // ③ 饮食备注统一 JSON 数组格式（与「添加记录」大弹窗一致）
  const dietDay = dstr(-1202);
  await req('POST', `${API}/daily-records`, {
    pregnancy_id: pid, record_date: dietDay,
    diet_note: JSON.stringify([{ type: '早餐', content: '鸡蛋牛奶' }]),
  });
  const dd = (await getByDate(dietDay)).data || {};
  let dietParsed = null; try { dietParsed = JSON.parse(dd.diet_note); } catch (e) { /* 非 JSON */ }
  check('饮食备注：以 [{type,content}] JSON 存储（不再是纯文本）',
    Array.isArray(dietParsed) && dietParsed[0] && dietParsed[0].type === '早餐' && dietParsed[0].content === '鸡蛋牛奶',
    `读回 ${JSON.stringify(dd.diet_note)}`);

  // ④ 用药：medication 存 [{name,dosage,frequency}]，且与 note 并存
  const medDay = dstr(-1203);
  await req('POST', `${API}/daily-records`, {
    pregnancy_id: pid, record_date: medDay,
    medication: JSON.stringify([{ name: '叶酸片', dosage: '400μg', frequency: '一日一次' }]),
    note: '医生开的',
  });
  const md = (await getByDate(medDay)).data || {};
  let medParsed = null; try { medParsed = JSON.parse(md.medication); } catch (e) { /* 非 JSON */ }
  check('用药：medication 以 [{name,dosage,frequency}] 存储（记录列表按此形状解析）',
    Array.isArray(medParsed) && medParsed[0] && medParsed[0].name === '叶酸片' && medParsed[0].dosage === '400μg' && medParsed[0].frequency === '一日一次',
    `读回 ${JSON.stringify(md.medication)}`);
  check('用药：与当天备注可并存', md.note === '医生开的', `note=${JSON.stringify(md.note)}`);

  // ⑤ 睡眠质量：新写英文、老中文值原样保留（读侧由前端 normalizeSleepQuality 归一）
  const sqDayNew = dstr(-1204), sqDayOld = dstr(-1205);
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: sqDayNew, sleep_hours: 7.5, sleep_quality: 'good' });
  const sqNew = (await getByDate(sqDayNew)).data || {};
  check('睡眠质量：新写入英文值 good 原样存取', sqNew.sleep_quality === 'good', `读回 ${JSON.stringify(sqNew.sleep_quality)}`);
  await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: sqDayOld, sleep_hours: 6, sleep_quality: '好' });
  const sqOld = (await getByDate(sqDayOld)).data || {};
  check('睡眠质量：历史中文值「好」原样保留（老数据不丢；展示侧由前端归一）',
    sqOld.sleep_quality === '好', `读回 ${JSON.stringify(sqOld.sleep_quality)}`);

  // ⑥ 新并入的枚举值确实可用（宫缩疼痛「无感」、尿酸时段「随机」）
  const enumDay = dstr(-1206);
  await req('POST', `${API}/daily-records`, {
    pregnancy_id: pid, record_date: enumDay,
    contraction_count: 1, contraction_pain: '无感',
    uric_acid: 340, uric_acid_period: '随机',
  });
  const ed = (await getByDate(enumDay)).data || {};
  check('宫缩疼痛：新值「无感」可存取（此前只在大弹窗里没有，两处取值域不一致）',
    ed.contraction_pain === '无感', `读回 ${JSON.stringify(ed.contraction_pain)}`);
  check('尿酸时段：新值「随机」可存取（小弹窗有、大弹窗没有）',
    ed.uric_acid_period === '随机', `读回 ${JSON.stringify(ed.uric_acid_period)}`);

  // ⑦ 爱爱：备注统一走 note（不再往备注框里回填 JSON 原文）
  const intimDay = dstr(-1207);
  await req('POST', `${API}/daily-records`, {
    pregnancy_id: pid, record_date: intimDay,
    intimacy_record: JSON.stringify({ count: 1, has_protection: 'yes', protection_type: 'condom' }),
    note: '备注文本',
  });
  const idm = (await getByDate(intimDay)).data || {};
  let intimParsed = null; try { intimParsed = JSON.parse(idm.intimacy_record); } catch (e) { /* */ }
  check('爱爱：结构化数据留在 intimacy_record，备注单独存 note（互不污染）',
    !!(intimParsed && intimParsed.count === 1) && idm.note === '备注文本',
    `intimacy_record=${JSON.stringify(idm.intimacy_record)} note=${JSON.stringify(idm.note)}`);

  // ---- 列表接口：分页 + 日期区间 ----
  console.log(`\n===== 列表接口（记录页「查看全部」依赖它） =====`);
  const list = await req('GET', `${API}/daily-records?pregnancy_id=${encodeURIComponent(pid)}&page=1&page_size=5`);
  const items = list.json && list.json.data && list.json.data.items;
  check('列表：分页 page_size=5 生效', Array.isArray(items) && items.length <= 5, `返回 ${items && items.length} 条`);
  check('列表：返回 total 且 > 0', !!(list.json && list.json.data && list.json.data.total > 0), `total=${list.json && list.json.data && list.json.data.total}`);
  const badRange = await req('GET', `${API}/daily-records?pregnancy_id=${encodeURIComponent(pid)}&start_date=2026/01/01`);
  check('列表：非法 start_date 被拒（不静默忽略）', !!(badRange.json && badRange.json.code !== 0), `code=${badRange.json && badRange.json.code}`);

  // ---- 静态契约（比动态更有牙：动态跑的是新建库，测不出"老库补列成 TEXT"那类问题）----
  console.log(`\n===== 静态契约：schema ↔ 三张硬编码名单 =====`);
  const dbSrc = fs.readFileSync(path.join(NODE_DIR, 'db.js'), 'utf-8');
  const routeSrc = fs.readFileSync(path.join(NODE_DIR, 'routes/daily-record.js'), 'utf-8');
  const mDdl = dbSrc.match(/CREATE TABLE IF NOT EXISTS daily_record \(([\s\S]*?)\n\);/);
  // ⚠️ 列名里**有数字**（blood_glucose_1h / _2h）：`[a-z_]+` 会在 '1' 处停下 ⇒ 少解析两列，
  //    而下面几条断言都是"遍历解析出来的列去比对"，少解析 = 少检查 = **假绿**。
  //    第一次就踩了这个坑（实得 48 列），靠「断言解析数量 == 50」这一条才暴露出来。
  const quoted = (m) => (m ? (m[1].match(/'([a-z0-9_]+)'/g) || []).map((s) => s.replace(/'/g, '')) : []);
  const mNumeric = routeSrc.match(/const NUMERIC_FIELDS = \[([\s\S]*?)\];/);
  const mInsert = routeSrc.match(/const INSERT_COLUMNS = \[([\s\S]*?)\];/);
  const mFields = routeSrc.match(/const fields = \[([\s\S]*?)\];/);
  check('能解析出 daily_record 的建表语句', !!mDdl);
  check('能解析出 NUMERIC_FIELDS / INSERT_COLUMNS / fields 三张名单', !!mNumeric && !!mInsert && !!mFields);

  const cols = [];
  if (mDdl) {
    for (const line of mDdl[1].split(/\r?\n/)) {
      const m = line.match(/^\s*([a-z0-9_]+)\s+(REAL|INTEGER|TEXT)\b/i);
      if (m) cols.push({ name: m[1], type: m[2].toUpperCase() });
    }
  }
  // ⚠️ 这个数字是**故意的绊线**：正则一旦解析不到某个列（如字段名含数字），这里立刻变红，
  //    否则下面「遍历解析出来的列去比对」的断言会静默少查几列 = 假绿。
  //    **加/删 daily_record 的列时必须同步改这里**（2026-09-30 加 exercise_intensity：50 → 51；
  //    2026-12-22 加 progesterone / estradiol / lh：51 → 54；
  //    同日第二弹补 产检/B超 7 项 + 孕检化验 6 项：54 → 67；
  //    2026-12-29 加 record_notes（按记录项隔离的备注）：70 → 71）。
  const EXPECTED_COLS = 74;
  check(`解析出 ${cols.length} 个列（期望 ${EXPECTED_COLS}）`, cols.length === EXPECTED_COLS, `实得 ${cols.length}`);
  const numeric = quoted(mNumeric), insertCols = quoted(mInsert), updateCols = quoted(mFields);

  // ① 数值列必须都登记进 NUMERIC_FIELDS
  //    漏一个的后果：升级过的老库里那列是 TEXT，读出来是 "92" 字符串，折线图和 n-input-number 都会错。
  const numericCols = cols.filter((c) => c.type !== 'TEXT').map((c) => c.name);
  const missingNumeric = numericCols.filter((c) => !numeric.includes(c));
  check(`${numericCols.length} 个数值列全部登记进 NUMERIC_FIELDS（防老库读回字符串）`,
    missingNumeric.length === 0, '漏登记: ' + missingNumeric.join(','));
  const staleNumeric = numeric.filter((c) => !cols.some((x) => x.name === c));
  check('NUMERIC_FIELDS 没有 schema 里不存在的列（名单没漂移）', staleNumeric.length === 0, '多余: ' + staleNumeric.join(','));

  // ② 每个用户列都必须能被 INSERT 写入（漏一个 ⇒ 该字段永远存不进去，接口仍回 200）
  const meta = ['id', 'pregnancy_id', 'record_date', 'created_at', 'updated_at'];
  const userCols = cols.map((c) => c.name).filter((c) => !meta.includes(c));
  const missingInsert = userCols.filter((c) => !insertCols.includes(c));
  check(`${userCols.length} 个用户列全部在 INSERT_COLUMNS 里（漏登记 ⇒ 字段永远存不进去）`,
    missingInsert.length === 0, '漏登记: ' + missingInsert.join(','));

  // ③ 每个用户列也必须能被更新（漏一个 ⇒ 编辑时改不动，且不报错）
  const missingUpdate = userCols.filter((c) => !updateCols.includes(c));
  check(`${userCols.length} 个用户列全部在更新白名单里（漏登记 ⇒ 编辑改不动且不报错）`,
    missingUpdate.length === 0, '漏登记: ' + missingUpdate.join(','));

  // ---- 静默失败：记录页取数失败不能显示成「这天没记录」----
  // 2026-12-11 第三轮审查：fetchRecords 原来是个空的 catch（注释写着 ignore errors silently），
  // 且只有 code===0 才赋值
  // ⇒ 断网 / 500 / 网关掐断时列表空着，用户读到的是"我的记录没了"。
  const recordViewSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/RecordView.vue'), 'utf-8');
  check('记录页有加载失败状态（recordsError）', /const recordsError = ref\(''\)/.test(recordViewSrc));
  check('失败时把原因写进状态（不是只 catch 不管）',
    /recordsError\.value = /.test(recordViewSrc));
  check('[反例] 取数不再静默吞异常', !/catch \{ \/\* ignore errors silently \*\/ \}/.test(recordViewSrc));
  // ⚠️ 判据从 `v-if="recordsError"` 放宽成 `v-(else-)?if="recordsError"`：
  //   2026-12-20 记录页的失败态改用共享组件 StateBlock，
  //   模板结构从 `v-if` 变成了 `v-else-if`（与「加载中」态互斥）。
  //   ⚠️ **判据强度不许降低**：这里仍然要求
  //     ① 模板里有以 recordsError 为条件的分支；
  //     ② 该分支里有绑定 fetchRecords 的「重试」按钮。
  //   只放宽的是「条件指令是 v-if 还是 v-else-if」这个**形式**，
  //   语义（失败时必须有可见提示 + 能重试）一点没松。
  check('失败在页面上有一条可见提示 + 重试按钮',
    /v-(?:else-)?if="recordsError"/.test(recordViewSrc) &&
    /@click="fetchRecords"[^>]*>\s*重试/.test(recordViewSrc));
  check('后端拒绝（code!==0）也算失败，不装作空列表',
    /else \{\s*\n\s*\/\/[^\n]*\n\s*recordsError\.value = res\.message/.test(recordViewSrc));

  // 统计面板同一类问题：只 console.error ⇒ 图表区空着 = 用户以为自己没记过
  const statsSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/StatsView/StatsPanel.vue'), 'utf-8');
  check('统计面板区分「加载失败」与「暂无数据」', /const loadError = ref\(''\)/.test(statsSrc));
  check('统计空态在失败时不显示', /v-if="!loading && !loadError && records\.length === 0"/.test(statsSrc));
  check('统计面板失败时给出提示 + 重试', /v-if="loadError"/.test(statsSrc) && /@click="loadData">重试</.test(statsSrc));
  check('[反例] 统计面板的 catch 不再只打 console', !/catch \(e\) \{\s*\n\s*console\.error\('\[Stats\] load error:', e\)\s*\n\s*\}/.test(statsSrc));

  // ---- 自定义记录条目（2026-12-22 用户需求）：定义 CRUD + 每天取值存 custom_records ----
  console.log(`\n===== 自定义记录条目：定义 CRUD + 当天取值 =====`);
  {
    const list0 = await req('GET', `${API}/custom-record-types`);
    const items0 = (list0.json && list0.json.data && list0.json.data.items) || [];
    check('自定义记录项：列表接口可用（初始为空数组）',
      list0.json && list0.json.code === 0 && Array.isArray(items0), `code=${list0.json && list0.json.code}`);

    const badName = await req('POST', `${API}/custom-record-types`, { name: ' ', kind: 'text' });
    check('自定义记录项：名称为空被拒（不静默收下一条无名项）', !!(badName.json && badName.json.code !== 0), `code=${badName.json && badName.json.code}`);

    const badKind = await req('POST', `${API}/custom-record-types`, { name: '奇怪类型', kind: 'banana' });
    check('自定义记录项：类型只能是 数值/文本/选项', !!(badKind.json && badKind.json.code !== 0), `code=${badKind.json && badKind.json.code}`);

    const badOpt = await req('POST', `${API}/custom-record-types`, { name: '空选项', kind: 'option', options: [] });
    check('自定义记录项：选项类型至少要 1 个选项', !!(badOpt.json && badOpt.json.code !== 0), `code=${badOpt.json && badOpt.json.code}`);

    const cNum = await req('POST', `${API}/custom-record-types`, { name: '喝水打卡', kind: 'number', unit: 'ml', icon: '💧' });
    const numType = cNum.json && cNum.json.data;
    check('自定义记录项：新建数值型成功（id 形如 cr_…、带单位/图标/颜色）',
      !!(cNum.json && cNum.json.code === 0 && numType && /^cr_/.test(numType.id) && numType.unit === 'ml' && numType.icon === '💧' && /^#/.test(numType.color || '')),
      JSON.stringify(cNum.json && cNum.json.message));

    const cOpt = await req('POST', `${API}/custom-record-types`, { name: '胎教方式', kind: 'option', options: '讲故事，听音乐、讲故事' });
    const optType = cOpt.json && cOpt.json.data;
    check('自定义记录项：新建选项型成功（选项去重）',
      !!(cOpt.json && cOpt.json.code === 0 && optType && Array.isArray(optType.options) && optType.options.length === 2),
      JSON.stringify(optType && optType.options));

    const cText = await req('POST', `${API}/custom-record-types`, { name: '胎教故事', kind: 'text' });
    const textType = cText.json && cText.json.data;
    check('自定义记录项：新建文本型成功', !!(cText.json && cText.json.code === 0 && textType && textType.kind === 'text'));

    const dup = await req('POST', `${API}/custom-record-types`, { name: '胎教故事', kind: 'text' });
    check('自定义记录项：同名项被拒（避免列表里出现两个同名项）', !!(dup.json && dup.json.code !== 0), `code=${dup.json && dup.json.code}`);

    const list1 = await req('GET', `${API}/custom-record-types`);
    const items1 = (list1.json && list1.json.data && list1.json.data.items) || [];
    check('自定义记录项：列表能读回 3 项（定义存 app_config，重启不丢）',
      list1.json && list1.json.code === 0 && items1.length === items0.length + 3, `实得 ${items1.length}`);

    const ren = await req('PUT', `${API}/custom-record-types/${textType.id}`, { name: '胎教小故事', kind: 'text' });
    check('自定义记录项：改名成功（id 不变）',
      !!(ren.json && ren.json.code === 0 && ren.json.data && ren.json.data.id === textType.id && ren.json.data.name === '胎教小故事'));
    const changeKind = await req('PUT', `${API}/custom-record-types/${textType.id}`, { name: '胎教小故事', kind: 'number' });
    check('自定义记录项：已有项不能改类型（旧值形状对不上 ⇒ 明确拒绝而不是悄悄改）',
      !!(changeKind.json && changeKind.json.code !== 0), `code=${changeKind.json && changeKind.json.code}`);

    // 当天取值：跟 daily_record.custom_records 一起存/读回
    const cDay = dstr(-1290);
    const cw = await req('POST', `${API}/daily-records`, {
      pregnancy_id: pid, record_date: cDay, weight: 60.2,
      custom_records: JSON.stringify({ [numType.id]: 1500, [textType.id]: '小红帽' }),
    });
    let cg = (await getByDate(cDay)).data || {};
    let cMap = null; try { cMap = JSON.parse(cg.custom_records); } catch (e) { /* 非 JSON */ }
    check('自定义记录项：当天取值能存进 daily_record.custom_records 并读回',
      !!(cw.json && cw.json.code === 0 && cMap && cMap[numType.id] === 1500 && cMap[textType.id] === '小红帽'),
      `读回 ${JSON.stringify(cg.custom_records)}`);
    // 只改体重（不带 custom_records）：已有自定义取值不能被抹掉
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: cDay, weight: 60.8 });
    cg = (await getByDate(cDay)).data || {};
    let cMap2 = null; try { cMap2 = JSON.parse(cg.custom_records); } catch (e) { /* */ }
    check('自定义记录项：同日再存别的内置字段（不带 custom_records）不会抹掉自定义取值',
      !!(cMap2 && cMap2[numType.id] === 1500 && cMap2[textType.id] === '小红帽'),
      `读回 ${JSON.stringify(cg.custom_records)}`);

    // custom_records 落库前归一（2026-12-22 完善）：只收合法对象，空值/对象/布尔/超长文本/怪键名/坏 JSON 不进库
    const dirtyDay = dstr(-1291);
    const dirtyBody = {
      cr_ok: 12.5, cr_numzero: 0, cr_trim: '  胎动日记  ', cr_empty: '', cr_space: '   ',
      cr_long: 'x'.repeat(501), cr_obj: { a: 1 }, cr_bool: true, cr_nan: null, 'bad key!': 1,
    };
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: dirtyDay, custom_records: JSON.stringify(dirtyBody) });
    let dg = (await getByDate(dirtyDay)).data || {};
    let dMap = null; try { dMap = JSON.parse(dg.custom_records); } catch (e) { /* */ }
    check('自定义记录项：custom_records 落库前归一（保留合法数值/去空白字符串，丢掉空值/对象/布尔/超长文本/非法键）',
      !!(dMap && dMap.cr_ok === 12.5 && dMap.cr_numzero === 0 && dMap.cr_trim === '胎动日记'
        && Object.keys(dMap).length === 3
        && !('cr_empty' in dMap) && !('cr_space' in dMap) && !('cr_long' in dMap) && !('cr_obj' in dMap) && !('cr_bool' in dMap) && !('bad key!' in dMap)),
      `读回 ${JSON.stringify(dg.custom_records)}`);
    const dirtyDay2 = dstr(-1292);
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: dirtyDay2, weight: 60.1, custom_records: '{not-json' });
    let dg2 = (await getByDate(dirtyDay2)).data || {};
    const raw2 = dg2.custom_records;
    const empty2 = raw2 == null || raw2 === '' || raw2 === 'null';
    await req('POST', `${API}/daily-records`, { pregnancy_id: pid, record_date: dirtyDay2, custom_records: '[1,2]' });
    let dg3 = (await getByDate(dirtyDay2)).data || {};
    const raw3 = dg3.custom_records;
    const empty3 = raw3 == null || raw3 === '' || raw3 === 'null';
    check('自定义记录项：坏 JSON / 数组形状的 custom_records 不落库（归一为 NULL，同天其它字段照常保存）',
      !!(empty2 && empty3 && Number(dg3.weight) === 60.1),
      `坏JSON→${JSON.stringify(raw2)} 数组→${JSON.stringify(raw3)} weight=${dg3.weight}`);
    const putDirty = await req('PUT', `${API}/daily-records/${dg3.id}`, { custom_records: JSON.stringify({ cr_put: 7, cr_bad: '', cr_obj2: [] }) });
    let dg4 = (await getByDate(dirtyDay2)).data || {};
    let dPut = null; try { dPut = JSON.parse(dg4.custom_records); } catch (e) { /* */ }
    check('自定义记录项：PUT 改单条记录同样走 custom_records 归一（只留合法键值）',
      !!(putDirty.json && putDirty.json.code === 0 && dPut && dPut.cr_put === 7 && Object.keys(dPut).length === 1),
      `读回 ${JSON.stringify(dg4.custom_records)}`);

    // CSV 导出：custom_records 必须翻成「名称：值」可读文本，而不是原始 JSON（2026-12-22 完善）
    const csvRes = await req('GET', `${API}/export/csv?pregnancy_id=${pid}`);
    const csvRaw = String(csvRes.raw || '');
    check('自定义记录项：CSV 导出把取值翻成「名称：值」可读文本（不是原始 JSON）',
      !!(csvRes.status === 200 && csvRaw.includes('自定义记录')
        && csvRaw.includes('喝水打卡：1500 ml') && csvRaw.includes('胎教小故事：小红帽')
        && !csvRaw.includes('{"' + numType.id + '"')),
      `status=${csvRes.status} 含喝水打卡=${csvRaw.includes('喝水打卡：1500 ml')} 含胎教小故事=${csvRaw.includes('胎教小故事：小红帽')} 前120字=${csvRaw.slice(0, 120)}`);

    // 删定义：列表里没了，但历史取值仍在（与「隐藏记录项」同口径：数据不删，只是不展示）
    const del = await req('DELETE', `${API}/custom-record-types/${textType.id}`);
    const delAgain = await req('DELETE', `${API}/custom-record-types/${textType.id}`);
    const list2 = await req('GET', `${API}/custom-record-types`);
    const items2 = (list2.json && list2.json.data && list2.json.data.items) || [];
    cg = (await getByDate(cDay)).data || {};
    let cMap3 = null; try { cMap3 = JSON.parse(cg.custom_records); } catch (e) { /* */ }
    check('自定义记录项：删除定义成功且再删报错；历史取值保留（不删数据）',
      !!(del.json && del.json.code === 0 && delAgain.json && delAgain.json.code !== 0
        && !items2.some((t) => t.id === textType.id) && cMap3 && cMap3[textType.id] === '小红帽'),
      `items=${items2.length} custom_records=${JSON.stringify(cg.custom_records)}`);

    // 定义删了以后 CSV 仍导出历史取值（读不到名称退回 id，不丢数据）
    const csvRes2 = await req('GET', `${API}/export/csv?pregnancy_id=${pid}`);
    const csvRaw2 = String(csvRes2.raw || '');
    check('自定义记录项：定义删了以后 CSV 仍导出历史取值（读不到名称退回 id，不丢数据）',
      !!(csvRes2.status === 200 && csvRaw2.includes('喝水打卡：1500 ml') && csvRaw2.includes(textType.id + '：小红帽')),
      `含喝水打卡=${csvRaw2.includes('喝水打卡：1500 ml')} 含旧id=${csvRaw2.includes(textType.id + '：小红帽')}`);

    // ===== 自定义症状（2026-12-25 用户需求）：症状清单 CRUD + 与 daily_record.symptoms 往返 =====
    console.log(`\n===== 自定义症状：清单 CRUD + 历史记录保留 =====`);
    {
      const symList0 = await req('GET', `${API}/custom-symptoms`);
      const symItems0 = (symList0.json && symList0.json.data && symList0.json.data.items) || [];
      check('自定义症状：列表接口可用（初始为空数组）',
        !!(symList0.json && symList0.json.code === 0 && Array.isArray(symItems0) && symItems0.length === 0),
        `body=${JSON.stringify(symList0.json).slice(0, 160)}`);

      const symBad = await Promise.all([
        req('POST', `${API}/custom-symptoms`, { name: '   ' }),
        req('POST', `${API}/custom-symptoms`, { name: 123 }),
        req('POST', `${API}/custom-symptoms`, null),
        req('POST', `${API}/custom-symptoms`, { name: '😀'.repeat(17) }),
        req('POST', `${API}/custom-symptoms`, { name: '腰/酸' }),
        req('POST', `${API}/custom-symptoms`, { name: '恶\u0000心' }),
      ]);
      check('自定义症状：空名 / 非字符串 / 非对象 / 超 16 码点 / 斜杠 / 控制字符 全部拒绝',
        symBad.every((r) => r.json && r.json.code !== 0),
        symBad.map((r) => r.json && r.json.code).join(','));

      const symAdd1 = await req('POST', `${API}/custom-symptoms`, { name: ' 孕吐 ' });
      check('自定义症状：新增成功（去首尾空白、返回规范名称）',
        !!(symAdd1.json && symAdd1.json.code === 0 && symAdd1.json.data && symAdd1.json.data.name === '孕吐'),
        JSON.stringify(symAdd1.json));
      const symDup = await req('POST', `${API}/custom-symptoms`, { name: ' 孕吐 ' });
      check('自定义症状：同名（仅首尾空白不同）被拒', !!(symDup.json && symDup.json.code !== 0));
      const symAdd2 = await req('POST', `${API}/custom-symptoms`, { name: 'YunTie' });
      const symDupCase = await req('POST', `${API}/custom-symptoms`, { name: 'yuntie' });
      check('自定义症状：忽略英文大小写判重名（YunTie / yuntie 只收一个）',
        !!(symAdd2.json && symAdd2.json.code === 0 && symDupCase.json && symDupCase.json.code !== 0),
        `add2=${symAdd2.json && symAdd2.json.code} dup=${symDupCase.json && symDupCase.json.code}`);
      const symAdd3 = await req('POST', `${API}/custom-symptoms`, { name: '😀'.repeat(16) });
      check('自定义症状：长度按 Unicode 码点（16 个 emoji 可加）', !!(symAdd3.json && symAdd3.json.code === 0));

      const symList1 = await req('GET', `${API}/custom-symptoms`);
      const symItems1 = (symList1.json && symList1.json.data && symList1.json.data.items) || [];
      check('自定义症状：列表读回 3 项（定义存 app_config，重启不丢）',
        !!(symList1.json && symList1.json.code === 0 && symItems1.length === 3
          && symItems1.includes('孕吐') && symItems1.includes('YunTie') && symItems1.includes('😀'.repeat(16))),
        JSON.stringify(symItems1));

      // 历史记录：daily_record.symptoms 存自定义症状名字（字符串数组，与内置标签同列）
      const symDay = dstr(-1292);
      const sw = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: symDay, weight: 61.1,
        symptoms: JSON.stringify(['孕吐', '恶心', 'YunTie']),
      });
      let sg = (await getByDate(symDay)).data || {};
      let sArr = null; try { sArr = JSON.parse(sg.symptoms); } catch (e) { /* */ }
      check('自定义症状：与内置症状一起存进 daily_record.symptoms 并能读回',
        !!(sw.json && sw.json.code === 0 && Array.isArray(sArr) && sArr.includes('孕吐') && sArr.includes('恶心') && sArr.includes('YunTie')),
        `读回 ${JSON.stringify(sg.symptoms)}`);

      const symDelEncoded = await req('DELETE', `${API}/custom-symptoms/${encodeURIComponent('孕吐')}`);
      const symDelAgain = await req('DELETE', `${API}/custom-symptoms/${encodeURIComponent('孕吐')}`);
      const symList2 = await req('GET', `${API}/custom-symptoms`);
      const symItems2 = (symList2.json && symList2.json.data && symList2.json.data.items) || [];
      sg = (await getByDate(symDay)).data || {};
      let sArr2 = null; try { sArr2 = JSON.parse(sg.symptoms); } catch (e) { /* */ }
      check('自定义症状：删除成功且再删报错；已记过的历史症状原样保留（不删数据）',
        !!(symDelEncoded.json && symDelEncoded.json.code === 0
          && symDelAgain.json && symDelAgain.json.code !== 0
          && !symItems2.includes('孕吐') && symItems2.length === 2
          && Array.isArray(sArr2) && sArr2.includes('孕吐')),
        `items=${JSON.stringify(symItems2)} symptoms=${JSON.stringify(sg.symptoms)}`);

      // 删掉后仍可重新加回（用户误删恢复）；最后清掉，保持临时库干净
      const symReAdd = await req('POST', `${API}/custom-symptoms`, { name: '孕吐' });
      await req('DELETE', `${API}/custom-symptoms/${encodeURIComponent('孕吐')}`);
      await req('DELETE', `${API}/custom-symptoms/${encodeURIComponent('YunTie')}`);
      await req('DELETE', `${API}/custom-symptoms/${encodeURIComponent('😀'.repeat(16))}`);
      const symList3 = await req('GET', `${API}/custom-symptoms`);
      const symItems3 = (symList3.json && symList3.json.data && symList3.json.data.items) || [];
      check('自定义症状：删掉后可重新加回，最后全部删除后清单为空',
        !!(symReAdd.json && symReAdd.json.code === 0 && symItems3.length === 0),
        `reAdd=${symReAdd.json && symReAdd.json.code} left=${symItems3.length}`);
    }

    // ===== 产检检查结果（2026-12-23 用户反馈 4）：文字结论 + 数值项 =====
    const scGet0 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    check('产检检查结果：初始读取返回空文字 / 空数值项（不报错）',
      !!(scGet0.json && scGet0.json.code === 0 && scGet0.json.data
        && Array.isArray(scGet0.json.data.labs) && scGet0.json.data.labs.length === 0
        && !scGet0.json.data.result_text),
      `body=${JSON.stringify(scGet0.json).slice(0, 200)}`);
    const scPut1 = await req('PUT', `${API}/checkups/cs_001/result`, {
      pregnancy_id: pid,
      checkup_date: '2026-12-20',
      result_text: '血常规未见明显异常，建议补铁',
      labs: [{ name: '血红蛋白', value: 125, unit: 'g/L' }, { name: '白细胞', value: 8.2, unit: '×10^9/L' }],
    });
    const scGet1 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d1 = (scGet1.json && scGet1.json.data) || {};
    check('产检检查结果：抽血这类项能填数值项 + 文字结论，并能读回',
      !!(scPut1.json && scPut1.json.code === 0
        && d1.result_text === '血常规未见明显异常，建议补铁' && d1.checkup_date === '2026-12-20'
        && Array.isArray(d1.labs) && d1.labs.length === 2
        && d1.labs.some(l => l.name === '血红蛋白' && l.value === 125 && l.unit === 'g/L')
        && d1.labs.some(l => l.name === '白细胞' && l.value === 8.2)),
      `put=${scPut1.json && scPut1.json.code} 读回=${JSON.stringify(d1).slice(0, 260)}`);
    await req('PUT', `${API}/checkups/cs_001/result`, {
      pregnancy_id: pid,
      checkup_date: '2026-12-20',
      result_text: '复查正常',
      labs: [{ name: '', value: null, unit: '' }, { name: '血红蛋白', value: 128, unit: 'g/L' }],
    });
    const scGet2 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d2 = (scGet2.json && scGet2.json.data) || {};
    check('产检检查结果：再次保存整组覆盖数值项（空白行忽略、旧的两项不残留）',
      !!(d2.result_text === '复查正常' && Array.isArray(d2.labs) && d2.labs.length === 1
        && d2.labs[0].name === '血红蛋白' && d2.labs[0].value === 128),
      `读回=${JSON.stringify(d2).slice(0, 220)}`);
    const scBad1 = await req('PUT', `${API}/checkups/cs_001/result`, { pregnancy_id: pid, labs: [{ name: '血糖', value: null, unit: 'mmol/L' }] });
    const scBad2 = await req('PUT', `${API}/checkups/cs_001/result`, { pregnancy_id: pid, labs: [{ name: '', value: 5.1 }] });
    const scGet3 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d3 = (scGet3.json && scGet3.json.data) || {};
    check('产检检查结果：有名称没数值 / 没名称有数值都被拒绝并报清原因，且不破坏已存结果',
      !!(scBad1.json && scBad1.json.code === 1001 && /有效数值/.test(String(scBad1.json.message || ''))
        && scBad2.json && scBad2.json.code === 1001 && /项目名称/.test(String(scBad2.json.message || ''))
        && Array.isArray(d3.labs) && d3.labs.length === 1 && d3.labs[0].value === 128 && d3.result_text === '复查正常'),
      `bad1=${scBad1.json && scBad1.json.message} bad2=${scBad2.json && scBad2.json.message} 读回=${JSON.stringify(d3).slice(0, 160)}`);
    const scOther = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=another-pregnancy-id`);
    check('产检检查结果：数值项按孕期隔离（另一份孕期档案的同名排期项读不到）',
      !!(scOther.json && scOther.json.code === 0 && Array.isArray(scOther.json.data.labs) && scOther.json.data.labs.length === 0 && !scOther.json.data.result_text),
      `other=${JSON.stringify(scOther.json && scOther.json.data).slice(0, 160)}`);
    const scComplete = await req('PUT', `${API}/checkup-schedule/cs_001/complete?pregnancy_id=${pid}`);
    const scGet4 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d4 = (scGet4.json && scGet4.json.data) || {};
    const scSched = await req('GET', `${API}/checkup-schedule?pregnancy_id=${pid}`);
    const schedItem = ((scSched.json && scSched.json.data) || []).find(i => i.id === 'cs_001');
    check('产检检查结果：先填结果再点「标记完成」复用同一记录，完成状态挂得上且检查结果不丢',
      !!(scComplete.json && scComplete.json.code === 0 && d4.completed === true
        && d4.result_text === '复查正常' && Array.isArray(d4.labs) && d4.labs.length === 1
        && schedItem && schedItem.is_completed === true && schedItem.completed_at === '2026-12-20'),
      `complete=${scComplete.json && scComplete.json.code} completed=${d4.completed} text=${JSON.stringify(d4.result_text)} item=${schedItem ? JSON.stringify({ c: schedItem.is_completed, at: schedItem.completed_at }) : '未找到'}`);
    // 自定义产检同理：结果文字存 custom_checkup.notes（保留原备注，结果拼在【检查结果】后缀里），数值同样按（孕期+id）隔离
    const ccCreate = await req('POST', `${API}/checkups/custom`, { pregnancy_id: pid, name: '糖耐复查（临时）', notes: '医生要求复查' });
    const ccId = ccCreate.json && ccCreate.json.data && ccCreate.json.data.id;
    const ccPut = await req('PUT', `${API}/checkups/${ccId}/result`, {
      pregnancy_id: pid, checkup_date: '2026-12-21', result_text: '空腹 4.6 正常',
      labs: [{ name: '空腹血糖', value: 4.6, unit: 'mmol/L' }],
    });
    const ccGet = await req('GET', `${API}/checkups/${ccId}/result?pregnancy_id=${pid}`);
    const cd = (ccGet.json && ccGet.json.data) || {};
    check('产检检查结果：自定义产检项同样能填文字 + 数值并读回',
      !!(ccId && ccPut.json && ccPut.json.code === 0 && cd.result_text === '空腹 4.6 正常'
        && Array.isArray(cd.labs) && cd.labs.length === 1 && cd.labs[0].name === '空腹血糖' && cd.labs[0].value === 4.6),
      `id=${ccId} 读回=${JSON.stringify(cd).slice(0, 200)}`);
    // 自定义产检建条目时写的「检查备注」不能被结果覆盖
    const ccList1 = await req('GET', `${API}/checkups/custom?pregnancy_id=${pid}`);
    const ccRow1 = ((ccList1.json && ccList1.json.data) || []).find(c => c.id === ccId);
    check('产检检查结果：自定义产检填结果不覆盖原「检查备注」（结果接在【检查结果】后缀里）',
      !!(ccRow1 && String(ccRow1.notes || '').startsWith('医生要求复查')
        && String(ccRow1.notes || '').includes('【检查结果】') && String(ccRow1.notes || '').includes('空腹 4.6 正常')),
      `notes=${ccRow1 ? JSON.stringify(ccRow1.notes) : '未找到'}`);

    // 列表摘要接口：一次返回当前孕期所有产检项的结果摘要与数值项数量，且按孕期隔离
    const ov1 = await req('GET', `${API}/checkups/results?pregnancy_id=${pid}`);
    const ovItems = (ov1.json && ov1.json.data && ov1.json.data.items) || {};
    const ovOther = await req('GET', `${API}/checkups/results?pregnancy_id=another-pregnancy-id`);
    const ovOtherItems = (ovOther.json && ovOther.json.data && ovOther.json.data.items) || {};
    check('产检检查结果：列表摘要接口返回文字摘要与数值项数量（并隔离孕期）',
      !!(ov1.json && ov1.json.code === 0
        && ovItems.cs_001 && ovItems.cs_001.result_text === '复查正常' && ovItems.cs_001.labs_count === 1
        && ovItems[ccId] && ovItems[ccId].result_text === '空腹 4.6 正常' && ovItems[ccId].labs_count === 1
        && ovOther.json && ovOther.json.code === 0 && Object.keys(ovOtherItems).length === 0),
      `cs_001=${JSON.stringify(ovItems.cs_001)} custom=${JSON.stringify(ovItems[ccId])} other=${JSON.stringify(ovOtherItems)}`);

    // 清空自定义产检结果：原备注回来、数值项清空
    const ccClear = await req('PUT', `${API}/checkups/${ccId}/result`, { pregnancy_id: pid, result_text: '', labs: [] });
    const ccGet2 = await req('GET', `${API}/checkups/${ccId}/result?pregnancy_id=${pid}`);
    const ccList2 = await req('GET', `${API}/checkups/custom?pregnancy_id=${pid}`);
    const ccRow2 = ((ccList2.json && ccList2.json.data) || []).find(c => c.id === ccId);
    const cd2 = (ccGet2.json && ccGet2.json.data) || {};
    check('产检检查结果：自定义产检清空结果后恢复原「检查备注」、数值项清空',
      !!(ccClear.json && ccClear.json.code === 0 && cd2.result_text === ''
        && Array.isArray(cd2.labs) && cd2.labs.length === 0
        && ccRow2 && ccRow2.notes === '医生要求复查'),
      `clear=${ccClear.json && ccClear.json.code} 读回=${JSON.stringify(cd2).slice(0, 160)} notes=${ccRow2 ? JSON.stringify(ccRow2.notes) : '未找到'}`);
    if (ccId) await req('DELETE', `${API}/checkups/custom/${ccId}`);
    const ccAfterDel = await req('GET', `${API}/checkups/${ccId}/result?pregnancy_id=${pid}`);
    check('产检检查结果：删除自定义产检后其检查结果不再能读到（不残留）',
      !!(ccAfterDel.json && ccAfterDel.json.code === 0 && ccAfterDel.json.data
        && ccAfterDel.json.data.result_text === '' && Array.isArray(ccAfterDel.json.data.labs) && ccAfterDel.json.data.labs.length === 0),
      `afterDel=${JSON.stringify(ccAfterDel.json && ccAfterDel.json.data).slice(0, 160)}`);

    // 标准产检：修改结果不传日期保留原检查日期；清空结果时已完成记录保留
    const scPutNoDate = await req('PUT', `${API}/checkups/cs_001/result`, {
      pregnancy_id: pid, result_text: '复查正常', labs: [{ name: '血红蛋白', value: 128, unit: 'g/L' }],
    });
    const scGet5 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d5 = (scGet5.json && scGet5.json.data) || {};
    check('产检检查结果：修改结果不传日期时保留原检查日期（不覆盖成今天）',
      !!(scPutNoDate.json && scPutNoDate.json.code === 0 && d5.checkup_date === '2026-12-20'
        && d5.completed === true && d5.result_text === '复查正常' && Array.isArray(d5.labs) && d5.labs.length === 1),
      `date=${d5.checkup_date} completed=${d5.completed} labs=${d5.labs && d5.labs.length}`);
    const scClear = await req('PUT', `${API}/checkups/cs_001/result`, { pregnancy_id: pid, result_text: '', labs: [] });
    const scGet6 = await req('GET', `${API}/checkups/cs_001/result?pregnancy_id=${pid}`);
    const d6 = (scGet6.json && scGet6.json.data) || {};
    const ov2 = await req('GET', `${API}/checkups/results?pregnancy_id=${pid}`);
    const ovItems2 = (ov2.json && ov2.json.data && ov2.json.data.items) || {};
    check('产检检查结果：清空结果后已完成记录保留、文字与数值项都清空、日期不变',
      !!(scClear.json && scClear.json.code === 0 && d6.completed === true && d6.result_text === ''
        && Array.isArray(d6.labs) && d6.labs.length === 0 && d6.checkup_date === '2026-12-20'
        && !ovItems2.cs_001),
      `读回=${JSON.stringify(d6).slice(0, 200)} overview=${JSON.stringify(ovItems2.cs_001)}`);

    // 空保存不应产生空草稿记录（避免产检历史里多出一条什么都没写的记录）
    const ckBefore = await req('GET', `${API}/checkups?pregnancy_id=${pid}&page=1&page_size=100`);
    const ckTotalBefore = ckBefore.json && ckBefore.json.data && ckBefore.json.data.total;
    const sc2Empty = await req('PUT', `${API}/checkups/cs_002/result`, { pregnancy_id: pid, result_text: '', labs: [] });
    const ckAfter = await req('GET', `${API}/checkups?pregnancy_id=${pid}&page=1&page_size=100`);
    const ckTotalAfter = ckAfter.json && ckAfter.json.data && ckAfter.json.data.total;
    const sc2Get = await req('GET', `${API}/checkups/cs_002/result?pregnancy_id=${pid}`);
    const d7 = (sc2Get.json && sc2Get.json.data) || {};
    check('产检检查结果：空保存不产生空的产检记录（也不留草稿行）',
      !!(sc2Empty.json && sc2Empty.json.code === 0 && ckTotalAfter === ckTotalBefore
        && d7.result_text === '' && Array.isArray(d7.labs) && d7.labs.length === 0),
      `total ${ckTotalBefore}→${ckTotalAfter} 读回=${JSON.stringify(d7).slice(0, 160)}`);

    // ===== 孕囊大小（三径）与平均直径（2026-12-25，v0.0.40）=====
    // 用户反馈：B超报告单写「孕囊大小 14×13×10mm」，原记录项只能填「平均直径」一个数。
    // 新口径：gestational_sac_size 存原始大小，gestational_sac 由后端/前端按三径均值自动计算。
    console.log(`\n===== 孕囊大小（三径）与平均直径 =====`);
    {
      const sacD1 = dstr(-1310);
      const sacPost1 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: sacD1, gestational_sac_size: '14×13×10',
      });
      const sacGot1 = (await getByDate(sacD1)).data || {};
      check('孕囊大小：只填大小 14×13×10 时保存成功，平均直径自动算 12.3mm',
        !!(sacPost1.json && sacPost1.json.code === 0
          && sacGot1.gestational_sac_size === '14×13×10'
          && sacGot1.gestational_sac === 12.3 && typeof sacGot1.gestational_sac === 'number'),
        `code=${sacPost1.json && sacPost1.json.code} 读回 size=${JSON.stringify(sacGot1.gestational_sac_size)} mean=${JSON.stringify(sacGot1.gestational_sac)}`);

      const sacPost2 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: sacD1, gestational_sac: 99, gestational_sac_size: '15 x 12 * 9 mm',
      });
      const sacGot2 = (await getByDate(sacD1)).data || {};
      check('孕囊大小：接受 x / * / mm 写法并规范化成 15×12×9，且均值覆盖客户端另传的矛盾值（12mm）',
        !!(sacPost2.json && sacPost2.json.code === 0
          && sacGot2.gestational_sac_size === '15×12×9' && sacGot2.gestational_sac === 12),
        `code=${sacPost2.json && sacPost2.json.code} 读回 size=${JSON.stringify(sacGot2.gestational_sac_size)} mean=${JSON.stringify(sacGot2.gestational_sac)}`);

      const sacD2 = dstr(-1311);
      const sacPost3 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: sacD2, gestational_sac_size: '20×19mm',
      });
      const sacGot3 = (await getByDate(sacD2)).data || {};
      check('孕囊大小：只量两径（20×19mm）也算大小，均值 19.5mm',
        !!(sacPost3.json && sacPost3.json.code === 0
          && sacGot3.gestational_sac_size === '20×19' && sacGot3.gestational_sac === 19.5),
        `code=${sacPost3.json && sacPost3.json.code} 读回 size=${JSON.stringify(sacGot3.gestational_sac_size)} mean=${JSON.stringify(sacGot3.gestational_sac)}`);

      const sacD3 = dstr(-1312);
      const sacOld = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: sacD3, gestational_sac: 18,
      });
      const sacGotOld = (await getByDate(sacD3)).data || {};
      check('孕囊大小：旧客户端只传平均直径 18mm 仍兼容，大小列为空',
        !!(sacOld.json && sacOld.json.code === 0
          && sacGotOld.gestational_sac === 18 && !sacGotOld.gestational_sac_size),
        `code=${sacOld.json && sacOld.json.code} 读回 size=${JSON.stringify(sacGotOld.gestational_sac_size)} mean=${JSON.stringify(sacGotOld.gestational_sac)}`);

      // PUT 单改大小：平均直径跟着重算（不能出现「大小改了、均值还是旧的」）
      const sacId = sacGotOld.id;
      const sacPut1 = await req('PUT', `${API}/daily-records/${sacId}`, { gestational_sac_size: '14×13×10' });
      const sacGotPut1 = (await getByDate(sacD3)).data || {};
      check('孕囊大小：PUT 只改大小时平均直径跟着重算为 12.3mm',
        !!(sacPut1.json && sacPut1.json.code === 0
          && sacGotPut1.gestational_sac_size === '14×13×10' && sacGotPut1.gestational_sac === 12.3),
        `code=${sacPut1.json && sacPut1.json.code} 读回 size=${JSON.stringify(sacGotPut1.gestational_sac_size)} mean=${JSON.stringify(sacGotPut1.gestational_sac)}`);

      const sacPutClear = await req('PUT', `${API}/daily-records/${sacId}`, { gestational_sac_size: null });
      const sacGotClear = (await getByDate(sacD3)).data || {};
      check('孕囊大小：PUT 清空大小后大小列为空，平均直径保留（仍可单独看趋势）',
        !!(sacPutClear.json && sacPutClear.json.code === 0
          && !sacGotClear.gestational_sac_size && sacGotClear.gestational_sac === 12.3),
        `code=${sacPutClear.json && sacPutClear.json.code} 读回 size=${JSON.stringify(sacGotClear.gestational_sac_size)} mean=${JSON.stringify(sacGotClear.gestational_sac)}`);

      // 非法输入必须被拒，且不破坏已有值
      const badCases = [
        ['只有 1 个数值', '14'],
        ['4 个数值', '14×13×10×9'],
        ['非数字', '14×abc×10'],
        ['0 值', '0×13×10'],
        ['超过 120mm', '14×13×130'],
        ['负数', '-14×13×10'],
      ];
      for (const [label, val] of badCases) {
        const bad = await req('POST', `${API}/daily-records`, {
          pregnancy_id: pid, record_date: sacD1, gestational_sac_size: val,
        });
        check(`孕囊大小：非法输入「${label}」被拒（code 1001，提示孕囊大小）`,
          !!(bad.json && bad.json.code === 1001 && /孕囊大小/.test(String(bad.json.message || ''))),
          `code=${bad.json && bad.json.code} msg=${bad.json && bad.json.message}`);
      }
      const sacAfterBad = (await getByDate(sacD1)).data || {};
      check('孕囊大小：非法写入被拒后原有的 15×12×9 / 12mm 未被破坏',
        !!(sacAfterBad.gestational_sac_size === '15×12×9' && sacAfterBad.gestational_sac === 12),
        `读回 size=${JSON.stringify(sacAfterBad.gestational_sac_size)} mean=${JSON.stringify(sacAfterBad.gestational_sac)}`);
      const sacPutBad = await req('PUT', `${API}/daily-records/${sacId}`, { gestational_sac_size: 'bad' });
      check('孕囊大小：PUT 非法大小同样被拒（code 1001）',
        !!(sacPutBad.json && sacPutBad.json.code === 1001), `code=${sacPutBad.json && sacPutBad.json.code}`);
    }

    // ---- 按记录项隔离的备注 record_notes（2026-12-29 用户反馈：分泌物备注串到皮肤状况） ----
    console.log(`\n===== 按记录项隔离备注（record_notes）与单项删除 =====`);
    {
      const nDate = dstr(-1320);
      const r1 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate,
        vaginal_discharge: 'more', record_notes: { discharge: '淡粉色血迹' },
      });
      const g1 = (await getByDate(nDate)).data || {};
      check('record_notes：分泌物备注写入并以对象返回，未串到其它类型',
        !!(r1.json && r1.json.code === 0 && g1.record_notes
          && g1.record_notes.discharge === '淡粉色血迹' && g1.record_notes.skin === undefined),
        `code=${r1.json && r1.json.code} notes=${JSON.stringify(g1.record_notes)}`);

      const r2 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate,
        skin_condition: 'normal', record_notes: { skin: '123' },
      });
      const g2 = (await getByDate(nDate)).data || {};
      check('record_notes：保存皮肤备注只合并自己的键，分泌物备注与字段保留',
        !!(r2.json && r2.json.code === 0 && g2.record_notes
          && g2.record_notes.discharge === '淡粉色血迹' && g2.record_notes.skin === '123'
          && g2.vaginal_discharge === 'more' && g2.skin_condition === 'normal'),
        `code=${r2.json && r2.json.code} notes=${JSON.stringify(g2.record_notes)}`);

      const r3 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate,
        vaginal_discharge: 'normal', record_notes: { discharge: '' },
      });
      const g3 = (await getByDate(nDate)).data || {};
      check('record_notes：清空分泌物备注只删该键，皮肤备注/值不受影响',
        !!(r3.json && r3.json.code === 0 && g3.record_notes
          && g3.record_notes.skin === '123' && !('discharge' in g3.record_notes)
          && g3.vaginal_discharge === 'normal' && g3.skin_condition === 'normal'),
        `code=${r3.json && r3.json.code} notes=${JSON.stringify(g3.record_notes)}`);

      // 与前端单项删除相同形状：目标字段置 null + record_notes[type]=''（PUT）
      const r4 = await req('PUT', `${API}/daily-records/${g3.id}`, {
        vaginal_discharge: null, record_notes: { discharge: '' },
      });
      const g4 = (await getByDate(nDate)).data || {};
      check('单项删除：清空分泌物字段+备注，同日皮肤值与备注完好',
        !!(r4.json && r4.json.code === 0 && r4.json.data
          && r4.json.data.vaginal_discharge == null && r4.json.data.skin_condition === 'normal'
          && r4.json.data.record_notes && r4.json.data.record_notes.skin === '123'),
        `code=${r4.json && r4.json.code} data=${JSON.stringify(r4.json && r4.json.data && { v: r4.json.data.vaginal_discharge, s: r4.json.data.skin_condition, n: r4.json.data.record_notes })}`);

      const longNote = '  ' + '备'.repeat(620) + '  ';
      const r5 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate,
        record_notes: JSON.stringify({
          __proto__: { polluted: 1 }, constructor: 'x', 'bad key': 'x', ok_note: longNote,
        }),
      });
      const g5 = (await getByDate(nDate)).data || {};
      const n5 = (g5.record_notes && typeof g5.record_notes === 'object') ? g5.record_notes : {};
      check('record_notes：拒绝原型污染/非法键，备注最多 500 字，合法键仍保存',
        !!(r5.json && r5.json.code === 0 && n5.ok_note === '备'.repeat(500)
          && !Object.prototype.hasOwnProperty.call(n5, '__proto__')
          && !Object.prototype.hasOwnProperty.call(n5, 'constructor')
          && !Object.prototype.hasOwnProperty.call(n5, 'bad key')
          && ({}).polluted === undefined)
        && g5.record_notes && g5.record_notes.skin === '123',
        `code=${r5.json && r5.json.code} keys=${Object.keys(n5).join(',')} len=${n5.ok_note && n5.ok_note.length}`);

      const r6 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate, record_notes: { skin: null },
      });
      const g6 = (await getByDate(nDate)).data || {};
      check('record_notes：null 等价于清空该项备注，其它项仍在',
        !!(r6.json && r6.json.code === 0 && g6.record_notes
          && g6.record_notes.skin === undefined && g6.record_notes.ok_note === '备'.repeat(500)),
        `code=${r6.json && r6.json.code} notes=${JSON.stringify(g6.record_notes)}`);

      // 非法补丁（非对象）不破坏已有备注
      const r7 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate, record_notes: 123,
      });
      const g7 = (await getByDate(nDate)).data || {};
      check('record_notes：非法补丁被忽略且不清空已有备注',
        !!(r7.json && r7.json.code === 0 && g7.record_notes && g7.record_notes.ok_note === '备'.repeat(500)),
        `code=${r7.json && r7.json.code} notes=${g7.record_notes && Object.keys(g7.record_notes).join(',')}`);

      // 所有记录项各自独立的备注（含之前没有备注入口的症状/补充/习惯/饮食与自定义项）
      const nDate2 = dstr(-1319);
      const customKey = 'cr_testnote001';
      const r8 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate2,
        symptoms: JSON.stringify(['腰酸']),
        supplement_record: JSON.stringify([{ name: '叶酸' }]),
        habit_text: '散步30分钟',
        diet_note: JSON.stringify([{ type: '早餐', content: '小米粥' }]),
        custom_records: JSON.stringify({ [customKey]: 6 }),
        record_notes: {
          symptoms: '症状备注', supplement: '补充备注', habit: '习惯备注', diet: '饮食备注',
          [customKey]: '自定义项备注',
        },
      });
      const g8 = (await getByDate(nDate2)).data || {};
      const n8 = g8.record_notes || {};
      check('record_notes：症状/补充/习惯/饮食/自定义项各写各的备注，互不串台',
        !!(r8.json && r8.json.code === 0
          && n8.symptoms === '症状备注' && n8.supplement === '补充备注'
          && n8.habit === '习惯备注' && n8.diet === '饮食备注'
          && n8[customKey] === '自定义项备注'),
        `code=${r8.json && r8.json.code} notes=${JSON.stringify(n8)}`);

      const r9 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate2, record_notes: { habit: '只改习惯备注' },
      });
      const g9 = (await getByDate(nDate2)).data || {};
      const n9 = g9.record_notes || {};
      check('record_notes：改一个记录项的备注，其它记录项备注原样保留',
        !!(r9.json && r9.json.code === 0 && n9.habit === '只改习惯备注'
          && n9.symptoms === '症状备注' && n9.supplement === '补充备注'
          && n9.diet === '饮食备注' && n9[customKey] === '自定义项备注'),
        `code=${r9.json && r9.json.code} notes=${JSON.stringify(n9)}`);

      const r10 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate2, record_notes: { [customKey]: '' },
      });
      const g10 = (await getByDate(nDate2)).data || {};
      const n10 = g10.record_notes || {};
      check('record_notes：清空自定义项备注只删该键，自定义值和其它备注保留',
        !!(r10.json && r10.json.code === 0 && !(customKey in n10)
          && n10.symptoms === '症状备注' && n10.supplement === '补充备注'
          && n10.habit === '只改习惯备注' && n10.diet === '饮食备注'
          && g10.custom_records && JSON.parse(g10.custom_records)[customKey] === 6),
        `code=${r10.json && r10.json.code} notes=${JSON.stringify(n10)}`);

      // 睡眠时段 / 日记正文拆成独立列，不再写共享 note；独立备注仍各走 record_notes
      const nDate3 = dstr(-1318);
      const r11 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate3,
        sleep_hours: 8, sleep_quality: 'good',
        sleep_start: '22:30', sleep_end: '06:30',
        diary_html: '<p>今日日记正文</p>',
        record_notes: { sleep: '起夜一次' },
      });
      const g11 = (await getByDate(nDate3)).data || {};
      check('睡眠/日记独立列：sleep_start / sleep_end / diary_html 各自存取，不写共享 note',
        !!(r11.json && r11.json.code === 0
          && g11.sleep_start === '22:30' && g11.sleep_end === '06:30'
          && g11.diary_html === '<p>今日日记正文</p>'
          && !g11.note
          && g11.record_notes && g11.record_notes.sleep === '起夜一次'),
        `code=${r11.json && r11.json.code} row=${JSON.stringify({ s: g11.sleep_start, e: g11.sleep_end, d: g11.diary_html, n: g11.note, rn: g11.record_notes })}`);
      const r12 = await req('POST', `${API}/daily-records`, {
        pregnancy_id: pid, record_date: nDate3,
        diary_html: '<p>改过的日记</p>', sleep_end: '07:00',
        record_notes: { sleep: '起夜两次' },
      });
      const g12 = (await getByDate(nDate3)).data || {};
      check('睡眠/日记独立列：改日记或起床时间互不覆盖，备注只改自己的键',
        !!(r12.json && r12.json.code === 0
          && g12.sleep_start === '22:30' && g12.sleep_end === '07:00'
          && g12.diary_html === '<p>改过的日记</p>'
          && g12.record_notes && g12.record_notes.sleep === '起夜两次'),
        `code=${r12.json && r12.json.code} row=${JSON.stringify({ s: g12.sleep_start, e: g12.sleep_end, d: g12.diary_html, rn: g12.record_notes })}`);

      // 纯函数边界（与后端同一真源）
      const rules = require(path.join(NODE_DIR, 'services/daily-record-rules.js'));
      const merged = rules.mergeRecordNotes('{"discharge":"旧备注"}', { skin: '新备注' });
      check('daily-record-rules.mergeRecordNotes：未出现的键保持原值、空补丁不改动',
        !!(merged && JSON.parse(merged).discharge === '旧备注' && JSON.parse(merged).skin === '新备注'
          && rules.mergeRecordNotes(merged, {}) === merged
          && rules.mergeRecordNotes('{"discharge":"x"}', { discharge: '' }) === null),
        `merged=${merged}`);
    }

    // 清理：把本轮建的另两项也删掉，避免临时库跨次运行越攒越多
    await req('DELETE', `${API}/custom-record-types/${numType.id}`);
    await req('DELETE', `${API}/custom-record-types/${optType.id}`);
    const list3 = await req('GET', `${API}/custom-record-types`);
    const items3 = (list3.json && list3.json.data && list3.json.data.items) || [];
    check('自定义记录项：删完回到初始数量（临时库不残留）', items3.length === items0.length, `实得 ${items3.length}`);
  }

  // ---- 前端纯函数真跑一遍（esbuild 打成 CJS）：备注隔离与单项删除 ----
  console.log(`\n===== 前端实用函数：record-notes.ts / record-item-clear.ts =====`);
  {
    const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
    const evalCjs = (code) => {
      const mod = { exports: {} };
      new Function('module', 'exports', 'require', code)(mod, mod.exports, require);
      return mod.exports;
    };

    const rnBuilt = esbuild.buildSync({
      entryPoints: [path.join(ROOT, 'frontend/src/utils/record-notes.ts')],
      bundle: true, format: 'cjs', platform: 'node', write: false,
    });
    const rn = evalCjs(rnBuilt.outputFiles[0].text);
    const parsedObj = rn.parseRecordNotes({
      discharge: ' 淡粉色血迹 ', skin: '123', __proto__: { x: 1 }, 'bad key': 'x', empty: '   ', num: 5,
      big: 'x'.repeat(600),
    });
    check('record-notes：解析对象/JSON 字符串并过滤非法键与空值',
      rn.parseRecordNotes('{"discharge":"淡粉色血迹","skin":"123"}').discharge === '淡粉色血迹'
      && parsedObj.discharge === '淡粉色血迹' && parsedObj.skin === '123'
      && parsedObj['bad key'] === undefined && parsedObj.empty === undefined && parsedObj.num === undefined
      && Array.from(parsedObj.big).length === 500
      && rn.parseRecordNotes('not-json').discharge === undefined,
      `keys=${Object.keys(parsedObj).join(',')}`);
    check('record-notes：noteForType 只读本项，不回退共享 note',
      rn.noteForType({ note: '旧共享残留', record_notes: { skin: '123' } }, 'discharge') === ''
      && rn.noteForType({ note: '旧共享残留', record_notes: { skin: '123' } }, 'skin') === '123'
      && rn.noteForType({ note: '旧共享残留' }, 'discharge') === '',
      '不得把旧共享 note 显示成任何记录项的备注');
    check('record-notes：makeRecordNotePatch 空串清除、超长截 500 字',
      JSON.stringify(rn.makeRecordNotePatch('discharge', '')) === '{"discharge":""}'
      && JSON.stringify(rn.makeRecordNotePatch('discharge', '   ')) === '{"discharge":""}'
      && Array.from(rn.makeRecordNotePatch('discharge', 'a'.repeat(700)).discharge).length === 500
      && rn.makeRecordNotePatch('discharge', ' 淡粉色血迹 ').discharge === '淡粉色血迹');

    // 用临时 mock 替代 API 模块，验证单项删除只清目标字段、空行才 DELETE
    const mockApi = path.join(T, 'mock-daily-record-api.cjs');
    fs.writeFileSync(mockApi, `
      const api = {
        async update(id, payload) {
          globalThis.__pjCalls.push({ op: 'update', id, payload });
          return globalThis.__pjUpdateResult;
        },
        async delete(id) {
          globalThis.__pjCalls.push({ op: 'delete', id });
          return { code: 0 };
        },
      };
      exports.dailyRecordApi = api;
    `, 'utf-8');
    const clearBuilt = await esbuild.build({
      entryPoints: [path.join(ROOT, 'frontend/src/utils/record-item-clear.ts')],
      bundle: true, format: 'cjs', platform: 'node', write: false,
      plugins: [{
        name: 'mock-api',
        setup(build) {
          build.onResolve({ filter: /^@\/api\/daily-record$/ }, () => ({ path: mockApi }));
        },
      }],
    });
    const clear = evalCjs(clearBuilt.outputFiles[0].text);
    const dispPayload = clear.buildClearItemPayload('discharge');
    check('record-item-clear：单项删除载荷只清目标列 + 该项备注',
      !!(dispPayload && dispPayload.vaginal_discharge === null && dispPayload.skin_condition === undefined
        && JSON.stringify(dispPayload.record_notes) === '{"discharge":""}'
        && clear.buildClearItemPayload('unknown_type') === null && clear.canDeleteRecordItem('skin') && !clear.canDeleteRecordItem('nope')),
      `payload=${JSON.stringify(dispPayload)}`);
    check('record-item-clear：rowHasAnyData 区分旧共享备注残留/新睡眠时段/新日记列/旧 note 兼容',
      clear.rowHasAnyData({ id: '1', pregnancy_id: 'p', record_date: 'd', weight: null, skin_condition: null, record_notes: null }) === false
      && clear.rowHasAnyData({ skin_condition: 'normal' }) === true
      && clear.rowHasAnyData({ record_notes: { skin: '123' } }) === true
      && clear.rowHasAnyData({ note: '旧残留备注' }) === false
      && clear.rowHasAnyData({ note: '22:00~07:00' }) === true
      && clear.rowHasAnyData({ note: '<p>日记</p>' }) === true
      && clear.rowHasAnyData({ sleep_start: '22:00', sleep_end: '07:00' }) === true
      && clear.rowHasAnyData({ diary_html: '<p>日记</p>' }) === true);

    globalThis.__pjCalls = [];
    globalThis.__pjUpdateResult = { code: 0, data: { id: '1', pregnancy_id: 'p', record_date: 'd', vaginal_discharge: null, skin_condition: 'normal', record_notes: { skin: '123' } } };
    const del1 = await clear.deleteRecordItem({ id: '1' }, 'discharge');
    check('record-item-clear：删除分泌物后同日还有皮肤数据 → 不删整行',
      !!(del1.ok && !del1.rowDeleted && globalThis.__pjCalls.length === 1
        && globalThis.__pjCalls[0].op === 'update' && globalThis.__pjCalls[0].payload.vaginal_discharge === null),
      JSON.stringify(globalThis.__pjCalls));

    globalThis.__pjCalls = [];
    globalThis.__pjUpdateResult = { code: 0, data: { id: '1', pregnancy_id: 'p', record_date: 'd', vaginal_discharge: null, skin_condition: null, record_notes: null } };
    const del2 = await clear.deleteRecordItem({ id: '1' }, 'skin');
    check('record-item-clear：删的是最后一项 → 顺手 DELETE 空行',
      !!(del2.ok && del2.rowDeleted && globalThis.__pjCalls.length === 2 && globalThis.__pjCalls[1].op === 'delete'),
      JSON.stringify(globalThis.__pjCalls));

    globalThis.__pjCalls = [];
    globalThis.__pjUpdateResult = { code: 1001, message: '记录不存在' };
    const del3 = await clear.deleteRecordItem({ id: '1' }, 'discharge');
    check('record-item-clear：后端拒绝时返回失败原因且不误删空行',
      !!(del3.ok === false && /记录不存在/.test(del3.message || '') && globalThis.__pjCalls.length === 1
        && !globalThis.__pjCalls.some(c => c.op === 'delete')),
      JSON.stringify(del3));

    globalThis.__pjCalls = [];
    globalThis.__pjUpdateResult = { code: 0, data: { id: '1', skin_condition: 'normal' } };
    await clear.deleteRecordItem({ id: '1', sleep_start: '22:00', sleep_end: '07:00' }, 'sleep');
    const sleepPayload = globalThis.__pjCalls[0] && globalThis.__pjCalls[0].payload;
    await clear.deleteRecordItem({ id: '1', note: '22:00~07:00' }, 'sleep');
    const sleepPayloadLegacy = globalThis.__pjCalls[1] && globalThis.__pjCalls[1].payload;
    await clear.deleteRecordItem({ id: '1', note: '<p>日记</p>' }, 'sleep');
    const sleepPayload2 = globalThis.__pjCalls[2] && globalThis.__pjCalls[2].payload;
    check('record-item-clear：睡眠清 sleep_start/sleep_end；旧 note 仅时段格式才兼容清理，不误删日记 HTML',
      !!(sleepPayload && sleepPayload.sleep_start === null && sleepPayload.sleep_end === null
        && !('note' in sleepPayload)
        && sleepPayloadLegacy && sleepPayloadLegacy.note === null
        && sleepPayload2 && !('note' in sleepPayload2)),
      JSON.stringify(globalThis.__pjCalls));

    globalThis.__pjCalls = [];
    globalThis.__pjUpdateResult = { code: 0, data: { id: '1', weight: 60 } };
    await clear.deleteRecordItem({ id: '1', diary_html: '<p>日记</p>', note: '22:00~07:00' }, 'diary');
    const diaryPayload = globalThis.__pjCalls[0] && globalThis.__pjCalls[0].payload;
    await clear.deleteRecordItem({ id: '1', note: '<p>旧日记</p>' }, 'diary');
    const diaryPayloadLegacy = globalThis.__pjCalls[1] && globalThis.__pjCalls[1].payload;
    await clear.deleteRecordItem({ id: '1', diary_html: '<p>日记</p>' }, 'diary');
    const diaryPayloadNew = globalThis.__pjCalls[2] && globalThis.__pjCalls[2].payload;
    check('record-item-clear：日记清新列 diary_html；只在无新列且旧 note 是 HTML 时兼容清理',
      !!(diaryPayload && diaryPayload.diary_html === null && !('note' in diaryPayload)
        && diaryPayloadLegacy && diaryPayloadLegacy.note === null
        && diaryPayloadNew && !('note' in diaryPayloadNew)),
      JSON.stringify(globalThis.__pjCalls));
    delete globalThis.__pjCalls; delete globalThis.__pjUpdateResult;
  }

  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ pass, fail, findings }, null, 2), 'utf-8');
  console.log('明细: ' + path.join(OUT, 'report.json'));
  if (fail) { cleanup(); process.exit(1); }
  cleanup();
  process.exit(0);
})().catch((e) => { console.error('脚本异常:', e); process.exit(3); });
