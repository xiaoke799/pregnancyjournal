/**
 * 月子模块：倒计时口径 · 一天一条 · 日期闸门 · 档案隔离 · 备份白名单
 *
 * 【为什么需要它】月子页的每一次「保存」都走 upsert：
 *   · 同一天重复保存必须是覆盖 —— 插出两行的话，用户改了体重再打开还是旧值，
 *     而且倒计时页的「今天的恢复」会出现两条，谁也说不清哪条算数；
 *   · 倒计时口径（分娩当天 = 第 1 天）只要差一天，整个「还有 N 天出月子」就全错；
 *   · 月子记录写的是身体恢复情况，**未来日期**和**分娩前日期**都不该被接受；
 *   · 家里可能同时有两份孕期档案，A 的月子记录绝不能出现在 B 的列表里。
 *
 * 这些路径没有一处是"接口 200 就等于对"的：必须读回真实数据逐字段比对。
 *
 * 用法：node verify_postpartum.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const env = require('./_env');
const NODE_DIR = env.SERVER_DIR;
const PORT = Number(process.env.PJ_TCP_PORT_LIST || 38611);
const T = path.join(env.TMP, 'postpartum');
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const serverEnv = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
};

function req(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {};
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
    if (data) r.write(data);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function killTree(pid) {
  if (!pid) return;
  try { require('child_process').execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* 已退出 */ }
}

let pass = 0, fail = 0;
const out = [];
function check(name, cond, extra) {
  if (cond) { pass++; out.push(`  ✔ ${name}`); }
  else { fail++; out.push(`  ✘ ${name}${extra ? '  ← ' + extra : ''}`); }
}
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

/** 本地日期偏移（与后端 config.localToday 同口径：按本地年月日算） */
function localDate(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

(async () => {
  const SHIM = path.join(env.VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => killTree(child.pid);
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const h = await req('GET', '/app/pregnancyjournal/api/health'); if (h.json && h.json.status === 'ok') { ready = true; break; } } catch (e) { /* 等 */ }
  }
  if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1200)); cleanup(); process.exit(2); }

  const API = '/app/pregnancyjournal/api/v1';
  const TODAY = localDate(0);

  // ========================================================================
  console.log('\n########## A. 建档后、填分娩日期前：不能凭空算出「第几天」 ##########');
  // ========================================================================
  const p1 = await req('POST', API + '/pregnancies', { last_period_date: '2026-09-01' });
  const pid = p1.json && p1.json.data && p1.json.data.id;
  check('建孕期档案', !!pid, JSON.stringify(p1.json && p1.json.message));
  if (!pid) { cleanup(); process.exit(2); }

  let sum = await req('GET', `${API}/postpartum/summary?pregnancy_id=${pid}`);
  check('概览接口 200 + code 0', sum.json && sum.json.code === 0, JSON.stringify(sum.json && sum.json.message));
  let s = sum.json && sum.json.data;
  check('未填分娩日期时 delivery_date 为 null', s && s.delivery_date === null, JSON.stringify(s && s.delivery_date));
  check('未填分娩日期时 day_index 为 null（不许拍脑袋算 0 天）', s && s.day_index === null, JSON.stringify(s && s.day_index));
  check('phase = unknown', s && s.phase === 'unknown', JSON.stringify(s && s.phase));
  check('total_days 固定 42', s && s.total_days === 42, JSON.stringify(s && s.total_days));
  check('today 为本地日期', s && s.today === TODAY, `today=${s && s.today}, 期望=${TODAY}`);

  // 未分娩就写月子记录 = 没有起点的第 N 天，概览只能给 phase=unknown，属于幻觉数据。
  // UI 用 v-if 挡入口，但 API 直连能写 —— 后端必须自己兜住（2026-12-11 补）。
  const earlyWrite = await req('PUT', `${API}/postpartum/records/${TODAY}`, { pregnancy_id: pid, mood: 3 });
  check('未填分娩日期时拒绝写月子记录', earlyWrite.json && earlyWrite.json.code === 1001 && /分娩日期/.test(earlyWrite.json.message || ''),
    JSON.stringify(earlyWrite.json && earlyWrite.json.message));
  const early = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
  check('被拒的那次没留下任何行', Array.isArray(early.json && early.json.data) && early.json.data.length === 0,
    JSON.stringify(early.json && early.json.data && early.json.data.length));

  // ========================================================================
  console.log('\n########## B. 分娩信息：日期/方式闸门 ##########');
  // ========================================================================
  let r = await req('PUT', API + '/postpartum/profile', { pregnancy_id: pid, delivery_date: localDate(1) });
  check('拒绝未来分娩日期', r.json && r.json.code === 1001 && /不能晚于今天/.test(r.json.message || ''),
    JSON.stringify(r.json && r.json.message));

  r = await req('PUT', API + '/postpartum/profile', { pregnancy_id: pid, delivery_date: '2026-02-30' });
  check('拒绝不存在的日期（2 月 30 日）', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));

  r = await req('PUT', API + '/postpartum/profile', { pregnancy_id: pid, delivery_date: localDate(-10), delivery_type: '水下分娩' });
  check('拒绝非法分娩方式', r.json && r.json.code === 1001 && /分娩方式/.test(r.json.message || ''),
    JSON.stringify(r.json && r.json.message));

  r = await req('PUT', API + '/postpartum/profile', { pregnancy_id: pid, delivery_date: localDate(-10), delivery_type: '顺产' });
  check('保存分娩信息成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  check('分娩当天算第 1 天：10 天前分娩 ⇒ 第 11 天', r.json && r.json.data && r.json.data.day_index === 11,
    JSON.stringify(r.json && r.json.data));
  check('剩余 31 天（42 - 11）', r.json && r.json.data && r.json.data.days_left === 31,
    JSON.stringify(r.json && r.json.data));
  check('进度 26%（四舍五入）', r.json && r.json.data && r.json.data.progress_percent === 26,
    JSON.stringify(r.json && r.json.data));

  // ========================================================================
  console.log('\n########## C. 写入今天：字段逐项读回 ##########');
  // ========================================================================
  const todayPayload = {
    pregnancy_id: pid,
    lochia_amount: '中',
    lochia_color: '暗红',
    wound_pain: 3,
    breast_condition: '胀痛',
    body_temperature: 36.7,
    weight: 61.2,
    sleep_hours: 6.5,
    mood: 4,
    note: '夜里喂了三次，白天补觉',
  };
  r = await req('PUT', `${API}/postpartum/records/${TODAY}`, todayPayload);
  check('写入今天的记录成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  const rec = r.json && r.json.data;
  check('恶露量读回「中」', rec && rec.lochia_amount === '中', JSON.stringify(rec && rec.lochia_amount));
  check('恶露颜色读回「暗红」', rec && rec.lochia_color === '暗红', JSON.stringify(rec && rec.lochia_color));
  check('伤口疼痛读回数字 3（不是字符串）', rec && rec.wound_pain === 3, JSON.stringify(rec && rec.wound_pain));
  check('体温读回 36.7', rec && num(rec.body_temperature) === 36.7, JSON.stringify(rec && rec.body_temperature));
  check('体重读回 61.2', rec && num(rec.weight) === 61.2, JSON.stringify(rec && rec.weight));
  check('睡眠读回 6.5', rec && num(rec.sleep_hours) === 6.5, JSON.stringify(rec && rec.sleep_hours));
  check('心情读回 4', rec && rec.mood === 4, JSON.stringify(rec && rec.mood));
  check('备注原样读回', rec && rec.note === '夜里喂了三次，白天补觉', JSON.stringify(rec && rec.note));

  // ========================================================================
  console.log('\n########## D. 一天一条：重复保存是覆盖，不是新增 ##########');
  // ========================================================================
  const firstId = rec && rec.id;
  r = await req('PUT', `${API}/postpartum/records/${TODAY}`, { pregnancy_id: pid, weight: 60.9, sleep_hours: 7 });
  check('同一天再保存成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  check('id 不变（覆盖同一条）', r.json && r.json.data && r.json.data.id === firstId,
    `${firstId} → ${r.json && r.json.data && r.json.data.id}`);
  check('体重已更新为 60.9', r.json && r.json.data && num(r.json.data.weight) === 60.9,
    JSON.stringify(r.json && r.json.data && r.json.data.weight));
  check('未传的字段保持原值（恶露量仍为「中」）', r.json && r.json.data && r.json.data.lochia_amount === '中',
    JSON.stringify(r.json && r.json.data && r.json.data.lochia_amount));

  const listRes = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
  check('列表只有 1 条（没插出第二行）', Array.isArray(listRes.json && listRes.json.data) && listRes.json.data.length === 1,
    JSON.stringify(listRes.json && listRes.json.data && listRes.json.data.length));

  sum = await req('GET', `${API}/postpartum/summary?pregnancy_id=${pid}`);
  check('概览的 today_record 就是刚改的那条', sum.json && sum.json.data && sum.json.data.today_record
    && sum.json.data.today_record.weight === 60.9,
    JSON.stringify(sum.json && sum.json.data && sum.json.data.today_record && sum.json.data.today_record.weight));
  check('record_count = 1', sum.json && sum.json.data && sum.json.data.record_count === 1,
    JSON.stringify(sum.json && sum.json.data && sum.json.data.record_count));

  // ========================================================================
  console.log('\n########## D2. 单日读回 + 补记历史日期：不许动到今天那条 ##########');
  // ========================================================================
  // 月子页「点一条补改」要先 GET 单日把旧值回填；没记过的日子必须是
  // `code:0, data:null`（空表单），而不是 404/报错 —— 否则补记第一步就红条。
  r = await req('GET', `${API}/postpartum/records/${TODAY}?pregnancy_id=${pid}`);
  check('GET 单日（有记录）返回 code 0', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  check('GET 单日读回的就是今天那条（体重 60.9）',
    r.json && r.json.data && r.json.data.record_date === TODAY && num(r.json.data.weight) === 60.9,
    JSON.stringify(r.json && r.json.data && { d: r.json.data.record_date, w: r.json.data.weight }));

  const emptyDay = localDate(-6);
  r = await req('GET', `${API}/postpartum/records/${emptyDay}?pregnancy_id=${pid}`);
  check('未记录的日子 → code 0 且 data 为 null（不是 404）',
    r.json && r.json.code === 0 && r.json.data === null, JSON.stringify(r.json));

  r = await req('GET', `${API}/postpartum/records/2026-13-40?pregnancy_id=${pid}`);
  check('GET 非法日期 → 1001', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));

  const backfillDay = localDate(-5);
  r = await req('PUT', `${API}/postpartum/records/${backfillDay}`,
    { pregnancy_id: pid, lochia_amount: '少', lochia_color: '褐色', mood: 3, note: '补记：这天忘了写' });
  check('补记历史日期成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  check('补记那条 record_date 是历史日期', r.json && r.json.data && r.json.data.record_date === backfillDay,
    JSON.stringify(r.json && r.json.data && r.json.data.record_date));

  r = await req('GET', `${API}/postpartum/records/${backfillDay}?pregnancy_id=${pid}`);
  check('补记后单日能读回（备注原样）',
    r.json && r.json.code === 0 && r.json.data && r.json.data.note === '补记：这天忘了写',
    JSON.stringify(r.json && r.json.data && r.json.data.note));

  sum = await req('GET', `${API}/postpartum/summary?pregnancy_id=${pid}`);
  check('补记历史不影响今天：today_record 体重仍是 60.9',
    sum.json && sum.json.data && sum.json.data.today_record && num(sum.json.data.today_record.weight) === 60.9,
    JSON.stringify(sum.json && sum.json.data && sum.json.data.today_record && sum.json.data.today_record.weight));
  check('record_count 变成 2（今天 + 补记）', sum.json && sum.json.data && sum.json.data.record_count === 2,
    JSON.stringify(sum.json && sum.json.data && sum.json.data.record_count));
  check('最近列表按日期倒序：第一条是今天、第二条是补记日',
    sum.json && sum.json.data && sum.json.data.recent.length === 2
      && sum.json.data.recent[0].record_date === TODAY
      && sum.json.data.recent[1].record_date === backfillDay,
    JSON.stringify(sum.json && sum.json.data && sum.json.data.recent.map((x) => x.record_date)));

  // 删掉补记那条，后面的「删除后列表为空」断言才有意义
  r = await req('DELETE', `${API}/postpartum/records/${backfillDay}?pregnancy_id=${pid}`);
  check('删除补记日成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  const backToList = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
  check('删完补记日只剩今天 1 条', backToList.json && backToList.json.data && backToList.json.data.length === 1,
    JSON.stringify(backToList.json && backToList.json.data && backToList.json.data.length));

  // ========================================================================
  console.log('\n########## E. 日期闸门：未来 / 分娩前 / 非法格式 ##########');
  // ========================================================================
  r = await req('PUT', `${API}/postpartum/records/${localDate(1)}`, { pregnancy_id: pid, weight: 60 });
  check('拒绝未来日期的记录', r.json && r.json.code === 1001 && /未来/.test(r.json.message || ''),
    JSON.stringify(r.json && r.json.message));

  r = await req('PUT', `${API}/postpartum/records/${localDate(-11)}`, { pregnancy_id: pid, weight: 60 });
  check('拒绝分娩前的日期', r.json && r.json.code === 1001 && /分娩/.test(r.json.message || ''),
    JSON.stringify(r.json && r.json.message));

  r = await req('PUT', `${API}/postpartum/records/2026-13-40`, { pregnancy_id: pid, weight: 60 });
  check('拒绝非法日期格式', r.json && r.json.code === 1001, JSON.stringify(r.json && r.json.message));

  // ========================================================================
  console.log('\n########## F. 字段闸门：越界值不许写进库 ##########');
  // ========================================================================
  const bad = [
    ['恶露量「巨量」', { lochia_amount: '巨量' }],
    ['恶露颜色「彩虹」', { lochia_color: '彩虹' }],
    ['伤口疼痛 11', { wound_pain: 11 }],
    ['体温 50℃', { body_temperature: 50 }],
    ['体重 5kg', { weight: 5 }],
    ['睡眠 30 小时', { sleep_hours: 30 }],
    ['心情 9', { mood: 9 }],
  ];
  for (const [label, patch] of bad) {
    const rr = await req('PUT', `${API}/postpartum/records/${TODAY}`, { pregnancy_id: pid, ...patch });
    check(`拒绝${label}`, rr.json && rr.json.code === 1001, JSON.stringify(rr.json && rr.json.message));
  }
  const afterBad = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
  check('越界写入全部被拒后，库里的值没被改坏（体重仍 60.9）',
    afterBad.json && afterBad.json.data && afterBad.json.data[0] && num(afterBad.json.data[0].weight) === 60.9,
    JSON.stringify(afterBad.json && afterBad.json.data && afterBad.json.data[0] && afterBad.json.data[0].weight));

  // ========================================================================
  console.log('\n########## G. 档案隔离：B 的记录不许出现在 A 的列表里 ##########');
  // ========================================================================
  const p2 = await req('POST', API + '/pregnancies', { last_period_date: '2026-10-01' });
  const pid2 = p2.json && p2.json.data && p2.json.data.id;
  check('建第二份档案', !!pid2);
  if (pid2) {
    await req('PUT', API + '/postpartum/profile', { pregnancy_id: pid2, delivery_date: localDate(-3) });
    await req('PUT', `${API}/postpartum/records/${TODAY}`, { pregnancy_id: pid2, weight: 55 });
    const aList = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
    const bList = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid2}`);
    check('A 的列表仍只有 1 条', aList.json && aList.json.data && aList.json.data.length === 1,
      JSON.stringify(aList.json && aList.json.data && aList.json.data.length));
    check('A 的体重仍是 60.9（没被 B 覆盖）',
      aList.json && aList.json.data && num(aList.json.data[0].weight) === 60.9,
      JSON.stringify(aList.json && aList.json.data && aList.json.data[0] && aList.json.data[0].weight));
    check('B 的列表是 1 条、且是 B 自己的数据',
      bList.json && bList.json.data && bList.json.data.length === 1 && num(bList.json.data[0].weight) === 55,
      JSON.stringify(bList.json && bList.json.data));
    const bSum = await req('GET', `${API}/postpartum/summary?pregnancy_id=${pid2}`);
    check('B 的倒计时按 B 的分娩日期算（3 天前 ⇒ 第 4 天）',
      bSum.json && bSum.json.data && bSum.json.data.day_index === 4,
      JSON.stringify(bSum.json && bSum.json.data && bSum.json.data.day_index));
  }

  // ========================================================================
  console.log('\n########## H. 删除：删一次成功、再删明确报「没有记录」 ##########');
  // ========================================================================
  r = await req('DELETE', `${API}/postpartum/records/${TODAY}?pregnancy_id=${pid}`);
  check('删除今天的记录成功', r.json && r.json.code === 0, JSON.stringify(r.json && r.json.message));
  r = await req('DELETE', `${API}/postpartum/records/${TODAY}?pregnancy_id=${pid}`);
  check('重复删除 → 1001 该日期没有记录', r.json && r.json.code === 1001 && /没有记录/.test(r.json.message || ''),
    JSON.stringify(r.json && r.json.message));
  const emptyList = await req('GET', `${API}/postpartum/records?pregnancy_id=${pid}`);
  check('删除后列表为空', emptyList.json && Array.isArray(emptyList.json.data) && emptyList.json.data.length === 0,
    JSON.stringify(emptyList.json && emptyList.json.data));

  // ========================================================================
  console.log('\n########## I. 备份白名单必须同步（CS-05：漏登记 = 恢复后永久丢列）##########');
  // ========================================================================
  {
    const src = fs.readFileSync(path.join(NODE_DIR, 'routes/export.js'), 'utf-8');
    check('ALL_TABLES 里有 postpartum_record', /'postpartum_record'/.test(src));
    check('pregnancy 白名单含 delivery_date', /pregnancy:\s*\[[^\]]*'delivery_date'/.test(src));
    check('pregnancy 白名单含 delivery_type', /pregnancy:\s*\[[^\]]*'delivery_type'/.test(src));
    const m = src.match(/postpartum_record:\s*\[([\s\S]*?)\]/);
    const cols = m ? m[1] : '';
    for (const c of ['record_date', 'lochia_amount', 'lochia_color', 'wound_pain', 'breast_condition',
      'body_temperature', 'weight', 'sleep_hours', 'mood', 'note']) {
      check(`postpartum_record 白名单含 ${c}`, new RegExp(`'${c}'`).test(cols));
    }
  }

  // ========================================================================
  console.log('\n########## J. 单一口径：分周提示只有一份、首页真的切了产后态 ##########');
  // ========================================================================
  {
    const FE = path.join(NODE_DIR, '../../../frontend/src');
    const tipsPath = path.join(FE, 'data/postpartum-tips.ts');
    check('分周提示有共享文件 data/postpartum-tips.ts', fs.existsSync(tipsPath));
    if (fs.existsSync(tipsPath)) {
      const tipsSrc = fs.readFileSync(tipsPath, 'utf-8');
      for (const seg of ['第 1 周', '第 2 周', '第 3–4 周', '第 5–6 周', '已满 42 天']) {
        // 必须匹配到 title 赋值：文件头注释里也写了「第 1 周」，只查裸字符串会被注释放过
        check(`提示覆盖「${seg}」`, tipsSrc.includes(`title: '${seg}'`));
      }
    }
    const pageSrc = fs.readFileSync(path.join(FE, 'views/PostpartumView.vue'), 'utf-8');
    check('月子页不再自己存一份 WEEK_TIPS（防两处文案漂移）', !/WEEK_TIPS\s*=\s*\[/.test(pageSrc));
    check('月子页从共享文件取提示', /postpartumWeekTip/.test(pageSrc));

    const dashSrc = fs.readFileSync(path.join(FE, 'views/DashboardView.vue'), 'utf-8');
    check('首页看板切产后口径（isPostpartum 存在）', /const isPostpartum\s*=/.test(dashSrc));
    check('首页看板产后不再倒计预产期（heroLabel / heroNumber）',
      /heroLabel/.test(dashSrc) && /heroNumber/.test(dashSrc));
    check('首页「本周变化」产后改为产后恢复卡', /v-if="isPostpartum && ppWeekTip"/.test(dashSrc));
    check('首页产后过滤孕期产检待办', /includes\('checkup'\)/.test(dashSrc));
    check('首页产后隐藏胎动/宫缩工具排', /v-if="!isPostpartum"/.test(dashSrc));
    check('首页产后隐藏宝宝成长曲线', /fetalCurveData\.length > 0 && !isPostpartum/.test(dashSrc));
    check('首页产后隐藏孕期产检建议', /recommendedTodos\.length > 0 && !isPostpartum/.test(dashSrc));

    // ---- 2026-12-11 P3-7：产后天数的「今天」必须与后端同一天 ----
    // 后端 dayDiff() 是 Date.UTC(y,m,d) 相减（纯日历数），countdown() 用 config.localToday()。
    // 前端原来用 dayjs().startOf('day').diff(…, 'day')（浏览器本地零点），
    // 手机与 NAS 时区不同就会比月子页差一天。这里把两端口径钉死。
    const utilSrc = fs.readFileSync(path.join(FE, 'utils/postpartum.ts'), 'utf-8');
    // 先剥注释再判代码：文件头注释里解释旧写法时也写了 `diff(…, 'day')`，
    // 直接对全文匹配会把说明文字当成代码（本套件第一版就是这么假红的）。
    const utilCode = utilSrc
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/(^|\s)\/\/[^\n]*/g, '');
    check('前端产后天数用 UTC 日历数（与后端 dayDiff 同算法）',
      /Date\.UTC\(/.test(utilCode) && /86400000/.test(utilCode));
    check('[反例] 前端不再用 dayjs diff(…, \'day\') 算天数', !/\.diff\(/.test(utilCode) && !/startOf\('day'\)/.test(utilCode));
    check('前端 today 可接受后端那一天（serverToday 形参）', /serverToday\??:/.test(utilSrc));
    check('首页把后端 today 传进产后天数计算',
      /postpartumDayIndex\([^)]*serverToday/.test(dashSrc));
    check('首页从 /postpartum/summary 取 today（而不是浏览器日期）',
      /postpartumApi\.summary\(/.test(dashSrc) && /serverToday\.value\s*=[^\n]*res\.data\.today/.test(dashSrc));
  }

  // ========================================================================
  console.log('\n########## J2. 月子文案医学口径（P3-94：分周提示 + 4 条提醒，改文案先对依据）##########');
  // ========================================================================
  {
    const FE = path.join(NODE_DIR, '../../../frontend/src');
    const tipsSrc = fs.readFileSync(path.join(FE, 'data/postpartum-tips.ts'), 'utf-8');
    const pageSrc = fs.readFileSync(path.join(FE, 'views/PostpartumView.vue'), 'utf-8');
    // 第 1 周：血性恶露 3~4 天 → 4~6 周干净；就医阈值「1 小时湿透一片产褥垫」
    check('分周提示第 1 周含血性恶露时间线「最初 3~4 天」', /最初 3~4 天恶露鲜红/.test(tipsSrc));
    check('分周提示第 1 周含恶露总时长「约 4~6 周干净」', /约 4~6 周干净/.test(tipsSrc));
    check('分周提示第 1 周含就医阈值「1 小时湿透一片产褥垫」', /1 小时湿透一片产褥垫/.test(tipsSrc));
    check('分周提示第 2 周写明浆液性恶露约 10 天', /浆液性恶露，约持续 10 天/.test(tipsSrc));
    check('分周提示第 3–4 周写明白色恶露 + 剖宫产术后 3~4 周出血警示', /剖宫产妈妈若突然大量鲜红出血/.test(tipsSrc));
    check('分周提示第 5–6 周 42 天复查含血压体重 / 盆底 / 宝宝全面体格检查',
      /妈妈测血压体重/.test(tipsSrc) && /盆底功能/.test(tipsSrc) && /全面体格检查/.test(tipsSrc));
    check('[反例] 不再出现旧简写「宝宝测体重身长」', !/宝宝测体重身长/.test(tipsSrc));

    check('提醒标题改为「月子里要留意的信号」', /<h4>月子里要留意的信号<\/h4>/.test(pageSrc));
    check('[反例] 不再写「月子里的三个提醒」', !/月子里的三个提醒/.test(pageSrc));
    check('提醒含产后访视（出院后 1 周内社区医生上门）', /出院后 1 周内社区医生通常会上门做产后访视/.test(pageSrc));
    check('提醒含产后血栓信号（单侧腿肿痛 / 胸痛呼吸困难 → 急诊）',
      /一侧小腿或大腿肿胀/.test(pageSrc) && /突发胸痛、胸闷、呼吸困难/.test(pageSrc) && /立即去急诊/.test(pageSrc));
    check('提醒含体温 ≥ 38℃ 与恶露阈值', /体温 ≥ 38℃/.test(pageSrc) && /1 小时湿透一片产褥垫/.test(pageSrc));
    check('提醒含情绪低落超过两周 + 伤害自己念头', /情绪持续低落超过两周/.test(pageSrc) && /伤害自己的念头/.test(pageSrc));
    check('分娩日期输入框 max 用后端 today（缺省才退回浏览器日期）',
      /:max="summary\?\.today \|\| today"/.test(pageSrc));
    check('[反例] 分娩日期输入框不再裸用浏览器 today', !/:max="today"/.test(pageSrc));
  }

  // ========================================================================
  console.log('\n########## K. 断言器自检：它真的会红 ##########');
  // ========================================================================
  {
    const scratch = { pass: 0, fail: 0 };
    const fake = (cond) => { if (cond) scratch.pass++; else scratch.fail++; };
    fake(num('60.9x') === 60.9);   // 故意错
    check('断言器对错误条件记失败', scratch.fail === 1 && scratch.pass === 0, JSON.stringify(scratch));
    fake(localDate(0) === TODAY);
    check('断言器对正确条件记通过', scratch.pass === 1, JSON.stringify(scratch));
  }

// ========================================================================
  console.log('\n########## L. 月子页交互 / 状态 / 无障碍（P3-107） ##########');
  // ========================================================================
  {
    const FE = path.join(NODE_DIR, '../../../frontend/src');
    const pageSrc = fs.readFileSync(path.join(FE, 'views/PostpartumView.vue'), 'utf-8');
    const tpl = pageSrc.slice(pageSrc.indexOf('<template>'), pageSrc.indexOf('<script setup'));

    // ---- 页面三态（加载 / 空 / 错）与档案拉取失败区分 ----
    check('P3-107 月子页 import StateBlock', /import StateBlock from '@\/components\/common\/StateBlock\.vue'/.test(pageSrc));
    check('P3-107 无档案空态改 StateBlock（去 emoji 🌙）',
      /state="empty"[\s\S]{0,160}icon="baby"/.test(tpl) && /text="还没有孕期档案"/.test(tpl) && !/🌙/.test(pageSrc));
    check('P3-107 模板区分「真没档案」与「档案没拉到」（pregnancyStore.loadError）', /pregnancyStore\.loadError/.test(tpl));
    check('P3-107 档案拉取失败进错误态 + 重新加载按钮', /孕期档案没能加载出来/.test(tpl) && /@click="retryLoad"/.test(tpl));
    check('P3-107 首屏加载态 StateBlock（不再空白等）', /v-else-if="loading && !summary" state="loading"/.test(tpl));
    check('P3-107 概览失败错误态 StateBlock + 重试', /v-else-if="pageError && !summary"[\s\S]{0,180}state="error"/.test(tpl) && /月子数据没能加载出来/.test(tpl));
    check('P3-107 已有数据时刷新失败走顶部提示条（role=alert）', /class="pp-page-error" role="alert"/.test(tpl));
    check('P3-107 旧裸空态 .pp-empty 已移除', !/class="pp-empty"/.test(tpl) && !/pp-empty-icon/.test(pageSrc));
    check('P3-107 三类错误分开：pageError / profileError / formError', /const pageError = ref\(''\)/.test(pageSrc) && /const profileError = ref\(''\)/.test(pageSrc) && /const formError = ref\(''\)/.test(pageSrc) && !/const error = ref/.test(pageSrc));

    // ---- 重试 / 切档案 / 概览竞态 ----
    check('P3-107 retryLoad 先补拉档案再 load', /async function retryLoad\(\)[\s\S]{0,520}fetchActivePregnancy\(\)[\s\S]{0,320}await load\(\)/.test(pageSrc));
    check('P3-107 监听 currentPregnancy.id：切档案先 resetPageState 再重载',
      /watch\(\s*\(\) => pregnancyStore\.currentPregnancy\?\.id/.test(pageSrc) && /resetPageState\(\)/.test(pageSrc));
    check('P3-107 resetPageState 清 summary/选中日期/当日记录/表单',
      /function resetPageState\(\)[\s\S]{0,560}summary\.value = null[\s\S]{0,560}selectedDate\.value = ''[\s\S]{0,160}applyRecord\(null\)/.test(pageSrc));
    check('P3-107 load 捕获档案 id：回包时档案已切走则丢弃', /const id = pid\.value[\s\S]{0,240}if \(pid\.value !== id\) return/.test(pageSrc));
    check('P3-107 概览失败清空 summary，不把旧档案倒计时留在页面', /summary\.value = null\s*\n\s*pageError\.value = res\.message/.test(pageSrc));

    // ---- 日期选择 / 单日读取竞态 / 防误写 ----
    check('P3-107 isValidRecordDate 拦空/越界（分娩日前、今天后）',
      /function isValidRecordDate\(d: string\): boolean[\s\S]{0,360}d < summary\.value\.delivery_date/.test(pageSrc)
      && /d > summary\.value\.today/.test(pageSrc));
    check('P3-107 日期清空/越界打回今天并提示（不再停在旧表单）',
      /if \(!isValidRecordDate\(d\)\) \{\s*\n\s*message\.warning\('记录日期需要在分娩日到今天之间'\)/.test(pageSrc));
    check('P3-107 切日期先清旧 currentRecord 与表单再读新日期',
      /currentRecord\.value = null\s*\n\s*applyRecord\(null\)\s*\n\s*await loadRecord\(d\)/.test(pageSrc));
    check('P3-107 loadRecord 带请求序号 recordSeq（旧回包不覆盖新日期）',
      /const seq = \+\+recordSeq/.test(pageSrc) && /if \(seq !== recordSeq \|\| pid\.value !== id\) return/.test(pageSrc)
      && /if \(seq === recordSeq\) recordLoading\.value = false/.test(pageSrc));
    check('P3-107 saveToday 入口拦在途（saving/deleting/recordLoading）',
      /async function saveToday\(\)[\s\S]{0,260}if \(saving\.value \|\| deleting\.value \|\| recordLoading\.value\) return/.test(pageSrc));
    check('P3-107 saveToday 不再把空日期回退成今天（旧 selectedDate || summary.today 已去掉）',
      !/selectedDate\.value \|\| summary\.value\.today/.test(pageSrc) && /if \(!isValidRecordDate\(date\)\)/.test(pageSrc));
    check('P3-107 保存后只 await load()（不再重复 loadRecord 一次）',
      /await postpartumApi\.saveRecord\(date, \{[\s\S]{0,900}await load\(\)\s*\n\s*\} else \{/.test(pageSrc)
      && !/await load\(\)\s*\n\s*await loadRecord\(date\)/.test(pageSrc));
    check('P3-107 删除用独立 deleting 状态 + 文案「删除中…」',
      /const deleting = ref\(false\)/.test(pageSrc) && /deleting \? '删除中…'/.test(tpl));
    check('P3-107 删除后回今天走 load({ skipRecord: true })，不重复读同一天',
      /selectedDate\.value = todayStr\s*\n\s*await load\(\{ skipRecord: true \}\)/.test(pageSrc));
    check('P3-107 removeCurrent 在读记录/保存/删除途中拦重入',
      /async function removeCurrent\(\)[\s\S]{0,280}if \(recordLoading\.value \|\| saving\.value \|\| deleting\.value\) return/.test(pageSrc));
    check('P3-107 记录区 fieldset 在读取/保存/删除途中整组禁用',
      /<fieldset class="pp-form-fields" :disabled="recordLoading \|\| saving \|\| deleting">/.test(tpl) && /\.pp-form-fields \{/.test(pageSrc));
    check('P3-107 记录卡片 aria-busy + 读取中 role=status', /:aria-busy="recordLoading"/.test(tpl) && /class="pp-loading" role="status"/.test(tpl));
    check('P3-107 保存成功提示 role=status；表单错误提示 role=alert',
      /class="pp-saved" v-if="savedTip" role="status"/.test(tpl) && /class="pp-error" role="alert"/.test(tpl));

    // ---- 分娩信息表单 ----
    check('P3-107 saveProfile 拦连点 + 前端拦未来分娩日期',
      /async function saveProfile\(\)[\s\S]{0,240}if \(!pid\.value \|\| savingProfile\.value\) return/.test(pageSrc)
      && /profileForm\.delivery_date > \(summary\.value\?\.today \|\| today\)/.test(pageSrc));
    const spBody = (pageSrc.match(/async function saveProfile\(\)[\s\S]*?\n}\n/) || [''])[0];
    check('P3-107 保存分娩信息后直接同步 store 字段（不再多打一次 fetchActivePregnancy）',
      /pregnancyStore\.currentPregnancy\.delivery_date = res\.data\.delivery_date/.test(spBody)
      && /pregnancyStore\.currentPregnancy\.delivery_type = res\.data\.delivery_type/.test(spBody)
      && !/fetchActivePregnancy/.test(spBody));
    check('P3-107 分娩方式按钮 aria-pressed + 按钮组 role=group',
      /role="group" aria-label="分娩方式"/.test(tpl) && /:aria-pressed="profileForm\.delivery_type === t"/.test(tpl));
    check('P3-107 修改按钮带 aria-expanded / aria-controls',
      /:aria-expanded="showProfileEdit"/.test(tpl) && /aria-controls="pp-profile-form"/.test(tpl) && /id="pp-profile-form"/.test(tpl));

    // ---- 恢复表单字段 / 提交语义 / 校验 ----
    check('P3-107 疼痛滑块默认不写入 0（painTouched 勾选才记）',
      /const painTouched = ref\(false\)/.test(pageSrc) && /wound_pain: painTouched\.value \? form\.wound_pain : null/.test(pageSrc));
    check('P3-107 回填记录时按 wound_pain 是否为 null 还原疼痛勾选态',
      /painTouched\.value = r\?\.wound_pain !== null && r\?\.wound_pain !== undefined/.test(pageSrc));
    check('P3-107 疼痛未记录显示「未记录」+ 勾选框 + aria-valuetext',
      /painTouched \? form\.wound_pain \+ ' \/ 10' : '未记录'/.test(tpl) && /@change="onPainToggle"/.test(tpl)
      && /:aria-valuetext="form\.wound_pain/.test(tpl));
    check('P3-107 前置校验与后端同口径（体温 30–45 / 体重 20–300 / 睡眠 0–24）',
      /function validateRecordInput\(\): string/.test(pageSrc) && /n < 30 \|\| n > 45/.test(pageSrc)
      && /n < 20 \|\| n > 300/.test(pageSrc) && /n < 0 \|\| n > 24/.test(pageSrc) && /const invalid = validateRecordInput\(\)/.test(pageSrc));
    check('P3-107 数字输入框补 min/max 与示例占位',
      /id="pp-temp"[^>]*min="30" max="45"/.test(tpl) && /id="pp-weight"[^>]*min="20" max="300"/.test(tpl)
      && /id="pp-sleep"[^>]*min="0" max="24"/.test(tpl) && /placeholder="如 60\.5"/.test(tpl) && /placeholder="如 7"/.test(tpl));
    check('P3-107 恶露量/颜色/乳房情况/心情/分娩方式 五组按钮组语义齐全',
      (tpl.match(/:aria-pressed="form\.(lochia_amount|lochia_color|breast_condition) === v"/g) || []).length === 3
      && (tpl.match(/role="group" aria-label="(恶露量|恶露颜色|乳房情况|今天的心情|分娩方式)"/g) || []).length === 5);
    check('P3-107 心情按钮补 aria-label/aria-pressed + 选中文案',
      /:aria-label="m\.label"/.test(tpl) && /:aria-pressed="form\.mood === m\.value"/.test(tpl)
      && /selectedMoodLabel/.test(tpl) && /getMoodLabel\(form\.mood\)/.test(pageSrc));
    check('P3-107 备注显示字数计数 500 上限', /\{\{ form\.note\.length \}\}\/500/.test(tpl));

    // ---- 最近记录 chips / 键盘 / 空态 ----
    check('P3-107 最近记录 chips 补乳房情况（不再漏字段）',
      /if \(r\.breast_condition\) arr\.push\(`乳房 \$\{r\.breast_condition\}`\)/.test(pageSrc));
    check('P3-107 疼痛 0 分仍能显示（判空不用 truthy）', /r\.wound_pain !== null && r\.wound_pain !== undefined/.test(pageSrc));
    check('P3-107 recentRows 预计算天数与 chips（模板不再每行调两次 chipsOf）',
      /const recentRows = computed\(/.test(pageSrc) && /v-for="r in recentRows"/.test(tpl)
      && /v-for="\(c, i\) in r\.chips"/.test(tpl) && !/chipsOf\(r\)/.test(tpl));
    check('P3-107 历史行可键盘操作 + aria-current/aria-label',
      /role="button"\s*\n\s*tabindex="0"\s*\n\s*:aria-current="r\.record_date === selectedDate \? 'date' : undefined"/.test(tpl)
      && /@keydown\.enter\.prevent="selectedDate = r\.record_date"/.test(tpl)
      && /@keydown\.space\.prevent="selectedDate = r\.record_date"/.test(tpl));
    check('P3-107 无记录时显示「最近记录」空提示',
      /还没有月子记录，记下第一条后会出现在这里/.test(tpl) && /class="pp-empty-hint"/.test(pageSrc));

    // ---- 倒计时文案 / 进度条语义 / 时区兜底 / 主题令牌 ----
    check('P3-107 第 42 天显示「今天满 42 天」（不再「还有 0 天出月子」）',
      /summary\.phase === 'confinement' && \(summary\.days_left \?\? 0\) > 0/.test(tpl) && /今天满 42 天/.test(tpl) && /还没到分娩日/.test(tpl));
    check('P3-107 进度条有 progressbar 语义（aria-valuenow/min/max）',
      /role="progressbar"/.test(tpl) && /:aria-valuenow="summary\.progress_percent"/.test(tpl)
      && /aria-valuemin="0"/.test(tpl) && /aria-valuemax="100"/.test(tpl));
    check('P3-107 weekTip / dayIndexOf 传后端 today 作兜底（不拿浏览器日期猜）',
      /postpartumDayIndex\(summary\.value\?\.delivery_date, selectedDate\.value, summary\.value\?\.today\)/.test(pageSrc)
      && /postpartumDayIndex\(summary\.value\?\.delivery_date, dateStr, summary\.value\?\.today\)/.test(pageSrc));
    check('P3-107 进度条底色与主按钮文字走主题令牌（去 rgba/#fff 硬写）',
      /\.pp-bar \{[\s\S]{0,120}background: var\(--primary-100\)/.test(pageSrc)
      && /var\(--text-inverse, #fff\)/.test(pageSrc) && !/rgba\(196, 70, 128/.test(pageSrc));
    check('P3-107 禁用按钮样式 + 键盘焦点环 + 空提示样式',
      /\.pp-delete-btn:disabled/.test(pageSrc) && /\.pp-row:focus-visible/.test(pageSrc)
      && /\.pp-seg-btn:focus-visible/.test(pageSrc) && /\.pp-empty-hint/.test(pageSrc));
  }

  check('服务日志无未捕获异常', !/Uncaught|UnhandledPromiseRejection/.test(srvLog),
    srvLog.slice(-600));

  console.log('\n【逐条结果】');
  out.forEach((l) => console.log(l));
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('套件异常:', e && e.stack || e);
  process.exit(2);
});