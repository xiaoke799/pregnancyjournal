/**
 * 计数器 / 计时器「中途退出后能接着用」—— 未结束会话不再越攒越多
 *
 * 【修的是什么】
 * 两个页面都是「进页面建会话、退出只做本地 reset、**不结束服务端会话**」：
 *   · 计时器 `ContractionTimerView.onMounted` 直接 `POST /contractions/sessions`；
 *   · 计数器 `FetalMovementCounterView` 由用户点「开始计数」时 `createSession`。
 * 而此前**进来一律新建、没有任何恢复入口** ⇒ 用户记到一半退出：
 *   ① 那条会话 `end_time` 永远是 NULL，首页卡片一直显示「计时中…」；
 *   ② 再进来又建一条 ⇒ 未结束的会话越积越多（首页「今日 N 次会话」口径仍干净，
 *      因为它按 `total_count > 0` 过滤，但会话本身会一直堆在库里）；
 *   ③ 原来记的那些明细在页面上再也接不上（只能去记录页的明细弹窗翻）。
 *
 * 【修法】进页面时先把**今天**那条未结束的会话接回来（`utils/session-resume.ts` 挑，
 *   两个 composable 的 `resumeSession()` 还原次数 / 明细 / 正在计时状态）；
 *   今天还挂着多条时留最晚的、更早的顺手收尾。
 *
 * 【本脚本覆盖】
 *   A. 纯函数 `pickResumableSession`（esbuild 转译后直接单测，秒级）
 *   B. 真后端契约：列表接口给不给得出「未结束 + 日期」这两个判断依据、结束能不能把 end_time 补上
 *   C. 静态断言：两个页面确实接上了（且计时器页**恢复必须在新建之前**）
 *   D. 反例自检：证明断言不是恒真
 *
 * 用法：node tools/verify/probe_session_resume.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const env0 = require('./_env');
const ROOT = env0.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(env0.VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-session-resume');
const PORT = Number(process.env.PJ_TCP_PORT || 38581);
const GW = '/app/pregnancyjournal';

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const env = {
  ...process.env,
  APP_MODE: 'dev', FNOS_SOCKET_PATH: path.join(T, 'a.sock'), PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T, DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'), MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'), DATA_DIR: T, LOG_DIR: path.join(T, 'logs'),
  ASSETS_DIR: path.join(NODE_DIR, 'data'),
};

function req(m, p, b = null) {
  return new Promise((resolve, reject) => {
    const pay = b ? JSON.stringify(b) : null;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: m, headers: pay ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(pay) } : {} }, (res) => {
      let d = ''; res.setEncoding('utf8');
      res.on('data', (c) => (d += c));
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) {} resolve({ status: res.statusCode, json: j }); });
    });
    r.on('error', reject);
    if (pay) r.write(pay);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const dstr = (off) => {
  const d = new Date(); d.setDate(d.getDate() + off);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  ← ' + extra : '')); }
}

/** esbuild 转译零依赖 TS 纯函数后 require（同 probe_quicklog_semantics） */
async function loadModule(relPath) {
  let esbuild;
  try {
    esbuild = require(path.join(ROOT, 'frontend/node_modules/esbuild'));
  } catch (e) {
    throw new Error('找不到 esbuild（frontend/node_modules/esbuild）：' + e.message);
  }
  const src = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
  const out = await esbuild.transform(src, { loader: 'ts', format: 'cjs', target: 'node18' });
  const tmp = path.join(T, path.basename(relPath).replace(/\.ts$/, '.cjs'));
  fs.writeFileSync(tmp, out.code);
  return require(tmp);
}

const readIf = (p) => (fs.existsSync(path.join(ROOT, p)) ? fs.readFileSync(path.join(ROOT, p), 'utf8') : '');
/**
 * 扫顺序/关键字之前先剥注释。
 * ⚠️ 实测踩过：onMounted 那段的注释里写着「以前是 if (currentPregnancy) startSession(...)」，
 *    直接 indexOf 会把**注释里提到的旧写法**当成真的先新建 ⇒ 断言假红。
 */
const stripComments = (s) =>
  s.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
const readCode = (p) => stripComments(readIf(p));

(async () => {
  const sr = await loadModule('frontend/src/utils/session-resume.ts');
  const today = dstr(0);
  const yesterday = dstr(-1);

  console.log('===== 场景 A：pickResumableSession（纯函数，执行服务端 carryMeta 结论）=====');
  const carry = require(path.join(NODE_DIR, 'services', 'session-carry.js'));
  {
    const openToday = { id: 'a', session_date: today, start_time: '09:00:00', end_time: null, carry_over: false, resumable: true };
    const a = sr.pickResumableSession([openToday]);
    check('A1 今天还没结束且可接回的会话 ⇒ 接回来（carriedFrom 为空）',
      a.keep && a.keep.id === 'a' && a.stale.length === 0 && a.carriedFrom === null, JSON.stringify(a));

    // A2a：跨零点（昨晚 23:55 开始、10 分钟前还在记）⇒ 服务端 carryMeta 判 resumable:true ⇒ 前端接回
    // ⚠️ carryMeta 的 lastActivity 是「绝对时刻」（ISO 或 UTC 'YYYY-MM-DD HH:MM:SS'），不吃裸 HH:MM:SS。
    const nowMs = Date.now();
    const lastRecent = new Date(nowMs - 10 * 60000).toISOString();
    const metaLiveY = carry.carryMeta(yesterday, today, lastRecent, nowMs);
    const bLive = sr.pickResumableSession([{ id: 'b', session_date: yesterday, start_time: '23:55:00', end_time: null, ...metaLiveY }]);
    check('A2a 跨零点未超 2 小时（服务端 resumable=true）⇒ 接回昨天那条并标 carriedFrom',
      bLive.keep && bLive.keep.id === 'b' && bLive.carriedFrom === yesterday && bLive.expired.length === 0, JSON.stringify(bLive));

    // A2b：挂了一夜（5 小时没动静，服务端 resumable:false）⇒ 不接、进 expired 用 close_at_hms 收尾
    const idleSince = new Date(nowMs - 5 * 3600 * 1000).toISOString();
    const metaIdleY = carry.carryMeta(yesterday, today, idleSince, nowMs);
    const bIdleRow = { id: 'b2', session_date: yesterday, start_time: '21:00:00', end_time: null, ...metaIdleY };
    const bIdle = sr.pickResumableSession([bIdleRow]);
    check('A2b 跨天挂超 2 小时（服务端 resumable=false）⇒ 不接回，进 expired 且带 close_at_hms',
      bIdle.keep === null && bIdle.expired.length === 1 && bIdle.expired[0].id === 'b2' &&
      /^\d{2}:\d{2}:\d{2}$/.test(String(bIdle.expired[0].close_at_hms || '')) &&
      bIdle.carriedFrom === null, JSON.stringify(bIdle));

    // carryMeta 对 UTC 'YYYY-MM-DD HH:MM:SS'（datetime('now') 落库格式）必须补 Z 解析，不能当本地时间
    const utcSqlNowMinus30 = new Date(nowMs - 30 * 60000).toISOString().slice(0, 19).replace('T', ' ');
    const metaUtc = carry.carryMeta(yesterday, today, utcSqlNowMinus30, nowMs);
    check('A2c carryMeta 解析 UTC datetime 不错位 8 小时（30 分钟前 ⇒ 仍可接回）',
      metaUtc.resumable === true && metaUtc.carry_over === true, JSON.stringify(metaUtc));

    const c = sr.pickResumableSession([{ id: 'c', session_date: today, start_time: '09:00:00', end_time: '09:20:00', resumable: true }]);
    check('A3 今天已结束的会话 ⇒ 不接', c.keep === null, JSON.stringify(c));

    const d = sr.pickResumableSession([
      { id: 'd1', session_date: today, start_time: '09:00:00', end_time: null, resumable: true },
      { id: 'd2', session_date: today, start_time: '14:30:00', end_time: null, resumable: true },
      { id: 'd3', session_date: today, start_time: '11:00:00', end_time: null, resumable: true },
    ]);
    check('A4 今天挂多条 ⇒ 接最晚那条，更早的进 stale 待收尾',
      d.keep && d.keep.id === 'd2' && d.stale.map((s) => s.id).join(',') === 'd1,d3',
      JSON.stringify({ keep: d.keep && d.keep.id, stale: d.stale.map((s) => s.id) }));

    check('A5 空列表 / 非数组 ⇒ 不接', sr.pickResumableSession(null).keep === null && sr.pickResumableSession([]).keep === null);
    // 第 179 轮：空转 2 小时阈值与是否跨天无关，**当天**挂超 2 小时同样判过期（防「每小时 0.3 次」假警报）
    const sameDayStale = sr.pickResumableSession([{ ...openToday, start_time: '16:30:00', resumable: false, close_at_hms: '16:45:00' }]);
    check('A6 当天会话但 resumable=false ⇒ 同样不接回（进 expired）',
      sameDayStale.keep === null && sameDayStale.expired.length === 1, JSON.stringify(sameDayStale));
    check('A7 缺 id 的脏行跳过',
      sr.pickResumableSession([{ session_date: today, start_time: '09:00:00', end_time: null, resumable: true }]).keep === null);
    // 排序靠 'YYYY-MM-DD HH:MM:SS' 定长字符串比较：字典序 === 时间序（不依赖 Date 解析）
    const e = sr.pickResumableSession([
      { id: 'e1', session_date: today, start_time: '08:00:00', end_time: null, resumable: true },
      { id: 'e2', session_date: today, start_time: '10:00:00', end_time: null, resumable: true },
    ]);
    check('A8 按开始时间取最晚（08:00 < 10:00，字典序即时间序）', e.keep && e.keep.id === 'e2', JSON.stringify(e.keep));

    const mix = sr.pickResumableSession([
      { id: 'm1', session_date: yesterday, start_time: '23:55:00', end_time: null, carry_over: true, resumable: true },
      { id: 'm2', session_date: today, start_time: '00:20:00', end_time: null, carry_over: false, resumable: true },
    ]);
    check('A9 昨天 23:55 与今天 00:20 同时挂着 ⇒ 按完整日期+时间取今天 00:20（昨天那条进 stale）',
      mix.keep && mix.keep.id === 'm2' && mix.stale.map((s) => s.id).join(',') === 'm1' && mix.carriedFrom === null,
      JSON.stringify({ keep: mix.keep && mix.keep.id, stale: mix.stale.map((s) => s.id), carriedFrom: mix.carriedFrom }));
  }

  console.log('\n===== 场景 D：反例自检（证明上面的断言有区分度）=====');
  {
    // 错误实现：不看服务端 resumable 字段，把所有未结束会话都当活的接回来
    const wrongIgnoreResumable = (sessions) => {
      const open = (Array.isArray(sessions) ? sessions : []).filter((s) => s && s.id && !s.end_time);
      open.sort((a, b) => `${a.session_date} ${a.start_time}`.localeCompare(`${b.session_date} ${b.start_time}`));
      return open[open.length - 1] || null;
    };
    const yIdle = [{ id: 'b2', session_date: yesterday, start_time: '21:00:00', end_time: null, carry_over: true, resumable: false, close_at_hms: '21:10:00' }];
    check('D1 忽略 resumable=false 的错误实现会把过期会话接回来 ⇒ A2b/A6 有区分度',
      wrongIgnoreResumable(yIdle).id === 'b2' && sr.pickResumableSession(yIdle).keep === null);

    // 错误实现：取最早而不是最晚
    const rows = [
      { id: 'd1', session_date: today, start_time: '09:00:00', end_time: null, resumable: true },
      { id: 'd2', session_date: today, start_time: '14:30:00', end_time: null, resumable: true },
    ];
    const asc = rows.slice().sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))[0];
    check('D2 取最早一条的实现会选错 ⇒ A4 有区分度', asc.id === 'd1' && sr.pickResumableSession(rows).keep.id === 'd2');

    // 错误实现：只比 HH:MM:SS 不比日期 ⇒ 23:55 会压过次日的 00:20
    const byHmsOnly = (list) => list.slice().sort((a, b) => String(a.start_time).localeCompare(String(b.start_time))).pop();
    const mixRows = [
      { id: 'm1', session_date: yesterday, start_time: '23:55:00', end_time: null, carry_over: true, resumable: true },
      { id: 'm2', session_date: today, start_time: '00:20:00', end_time: null, carry_over: false, resumable: true },
    ];
    check('D3 只比时分秒不比日期的实现会把 23:55 排在 00:20 后 ⇒ A9 有区分度',
      byHmsOnly(mixRows).id === 'm1' && sr.pickResumableSession(mixRows).keep.id === 'm2');
  }

  console.log('\n===== 场景 C：静态断言（页面确实接上了）=====');
  {
    const ct = readCode('frontend/src/views/ContractionTimerView.vue');
    const fm = readCode('frontend/src/views/FetalMovementCounterView.vue');
    const ctc = readCode('frontend/src/composables/useContractionTimer.ts');
    const fmc = readCode('frontend/src/composables/useFetalMovementCounter.ts');

    check('C1 计时器页用共享挑选函数（不自己写一份）', ct.indexOf('pickResumableSession') >= 0);
    check('C2 计数器页同上', fm.indexOf('pickResumableSession') >= 0);
    check('C3 两个 composable 都暴露 resumeSession', /resumeSession/.test(ctc) && /resumeSession/.test(fmc));
    check('C4 恢复时会还原「正在计时」状态（末条宫缩没 end_time ⇒ 接着走字）',
      /isRunning\.value = true/.test(ctc) && /currentStartTime\.value = t/.test(ctc));
    check('C5 计数器页 onMounted 会尝试接回上次计数', /onMounted\(async[\s\S]{0,200}resumeTodayIfAny/.test(fm));

    // 🔴 2026-12-08 收紧：只恢复、**绝不新建**。
    //    上一版断言是「恢复排在新建之前」，仍允许挂载时建一条；真机实测发现
    //    「只是点开页面」也会落一条 end_time=NULL 的空会话（库里躺着 4 条，最新一条
    //    就是点开产生的）⇒ 判据改为禁止 onMounted 出现 startSession。
    //    用户第一次动手（开始计时/保存手动补记）由 ensureSession() 懒建，不在这里。
    //    2026-12-09 收紧取样范围：原先 `ct.slice(indexOf('onMounted'))` 一路扫到文件结尾，
    //    页面后面任何一处 startSession 都会误判（假阳性）；改为只取 onMounted 的配对块。
    const { onMountedBlock } = require('./_vue_block');
    const { block, broken } = onMountedBlock(ct);
    check('C6a 能定位到计时器页 onMounted 块（取样范围正确）', !broken && block.length > 0 && block.endsWith('}'),
      broken || `len=${block.length}`);
    const iResume = block.indexOf('resumeTodayIfAny');
    const iStart = block.indexOf('startSession(');
    check('C6 计时器页 onMounted 只恢复、不得新建会话（打开页面不落记录）',
      iResume >= 0 && iStart < 0,
      `resume@${iResume} start@${iStart}`);

    // 第 178/179 轮接线契约：页面必须调 listOpenSessions（不带 date，服务端按 NAS 今天算），
    // 并用服务端给的 close_at_hms 收尾 expired —— 若漏传 close_at_hms，挂一夜的会话会被收在「现在」。
    const ca = readCode('frontend/src/api/contraction.ts');
    const fma = readCode('frontend/src/api/fetal-movement.ts');
    check('C7 两个 api 的 listOpenSessions 都传 include_open=1&open_only=1（不带 date）',
      /listOpenSessions[\s\S]{0,160}include_open:\s*1[\s\S]{0,40}open_only:\s*1/.test(ca) &&
      !/listOpenSessions[\s\S]{0,160}\bdate:/.test(ca) &&
      /listOpenSessions[\s\S]{0,160}include_open:\s*1[\s\S]{0,40}open_only:\s*1/.test(fma) &&
      !/listOpenSessions[\s\S]{0,160}\bdate:/.test(fma));
    check('C8 两个页面的 expired 收尾都显式传 close_at_hms',
      /for \(const s of expired\)[\s\S]{0,200}endSession\(s\.id as string, s\.close_at_hms \|\| undefined\)/.test(ct) &&
      /for \(const s of expired\)[\s\S]{0,200}endSession\(s\.id as string, s\.close_at_hms \|\| undefined\)/.test(fm));
  }

  console.log('\n===== 场景 B：真后端契约（列表接口给不给得出判断依据）=====');
  {
    const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let srvLog = '';
    child.stdout.on('data', (d) => (srvLog += d));
    child.stderr.on('data', (d) => (srvLog += d));
    const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) {} };
    process.on('exit', cleanup);

    let ready = false;
    for (let i = 0; i < 60; i++) {
      await sleep(300);
      try { const r = await req('GET', GW + '/api/health'); if (r.status === 200) { ready = true; break; } } catch (e) {}
    }
    if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1500)); cleanup(); process.exit(2); }

    const API = GW + '/api/v1';
    const preg = await req('POST', API + '/pregnancies', { last_period_date: dstr(-162), due_date: dstr(118) });
    const pid = preg.json && preg.json.data && preg.json.data.id;

    // 造：昨天一条未结束 + 今天一条未结束
    await req('POST', API + '/contractions/sessions', { pregnancy_id: pid, session_date: yesterday, start_time: '21:00:00' });
    const openRes = await req('POST', API + '/contractions/sessions', { pregnancy_id: pid, session_date: today, start_time: '09:00:00' });
    const openId = openRes.json && openRes.json.data && openRes.json.data.id;

    check('B1 新建会话返回 end_time 为空 / session_date / start_time（前端靠这三个字段判断）',
      !!openId && openRes.json.data.end_time === null && openRes.json.data.session_date === today && !!openRes.json.data.start_time,
      JSON.stringify(openRes.json && openRes.json.data));

    const byDate = await req('GET', `${API}/contractions/sessions?pregnancy_id=${pid}&date=${today}`);
    const listToday = (byDate.json && byDate.json.data) || [];
    check('B2 带 date 只返回今天的会话（昨天的陈旧会话不会被误接）',
      listToday.length === 1 && listToday[0].id === openId, JSON.stringify(listToday.map((s) => s.id)));

    const all = await req('GET', `${API}/contractions/sessions?pregnancy_id=${pid}`);
    check('B3 不带 date 才返回全部（说明 date 过滤真的生效，不是恒等于全量）',
      ((all.json && all.json.data) || []).length === 2, String(((all.json && all.json.data) || []).length));

    await req('PUT', `${API}/contractions/sessions/${openId}`);
    const after = await req('GET', `${API}/contractions/sessions/${openId}`);
    check('B4 结束会话会把 end_time 补上（收尾 stale 会话靠它）',
      !!(after.json && after.json.data && after.json.data.end_time), JSON.stringify(after.json && after.json.data && after.json.data.end_time));

    // 胎动侧同样的契约
    const fmOpen = await req('POST', API + '/fetal-movements/sessions', { pregnancy_id: pid });
    const fmId = fmOpen.json && fmOpen.json.data && fmOpen.json.data.id;
    await req('POST', `${API}/fetal-movements/sessions/${fmId}/kicks`);
    const fmList = await req('GET', `${API}/fetal-movements/sessions?pregnancy_id=${pid}&date=${today}`);
    const fmRow = ((fmList.json && fmList.json.data) || []).filter((s) => s.id === fmId)[0];
    check('B5 胎动侧：未结束会话 + total_count 都拿得到（恢复时要还原次数）',
      !!fmRow && fmRow.end_time === null && Number(fmRow.total_count) === 1,
      JSON.stringify(fmRow));

    const kicked = await req('GET', `${API}/fetal-movements/sessions/${fmId}/kicks`);
    check('B6 胎动侧：逐次明细可读回（恢复时要还原「已数几次」）',
      Array.isArray(kicked.json && kicked.json.data) && kicked.json.data.length === 1,
      JSON.stringify(kicked.json && kicked.json.data && kicked.json.data.length));

    // 第 178 轮列表契约：include_open=1&open_only=1（不传 date）⇒ 返回所有未结束会话（含昨天），
    // 每条带 carry_over / resumable / close_at_hms / idle_minutes；昨天的会话 carry_over=true。
    const openAllRes = await req('GET', `${API}/contractions/sessions?pregnancy_id=${pid}&include_open=1&open_only=1`);
    const openAll = (openAllRes.json && openAllRes.json.data) || [];
    const yRow = openAll.find((s) => s.session_date === yesterday);
    check('B7 include_open=1&open_only=1 不带 date ⇒ 返回跨天未结束行，已结束的不混入',
      openAll.length === 1 && !!yRow && openAll.every((s) => !s.end_time), JSON.stringify(openAll.map((s) => [s.session_date, s.end_time])));
    check('B8 跨天行带齐 carry_over/resumable/close_at_hms/idle_minutes（刚建的会话 resumable=true）',
      !!yRow && yRow.carry_over === true && yRow.resumable === true &&
      /^\d{2}:\d{2}:\d{2}$/.test(String(yRow.close_at_hms || '')) && typeof yRow.idle_minutes === 'number',
      JSON.stringify(yRow && { carry_over: yRow.carry_over, resumable: yRow.resumable, close_at_hms: yRow.close_at_hms, idle_minutes: yRow.idle_minutes }));

    // 显式回传 end_time 收尾过期会话：必须把 end_time 收成指定时刻（不是服务端「现在」）
    const yId = yRow && yRow.id;
    await req('PUT', `${API}/contractions/sessions/${yId}`, { end_time: '21:30:00' });
    const yAfter = await req('GET', `${API}/contractions/sessions/${yId}`);
    check('B9 收尾时显式传 end_time=21:30:00 ⇒ 落库就是这个时刻（不取当前墙钟）',
      !!(yAfter.json && yAfter.json.data && yAfter.json.data.end_time === '21:30:00'),
      JSON.stringify(yAfter.json && yAfter.json.data && yAfter.json.data.end_time));

    cleanup();
  }

  console.log('\n==================================================');
  console.log(`结果：${pass} 通过 / ${fail} 失败`);
  console.log('==================================================');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('脚本异常:', e && e.stack ? e.stack : e); process.exit(3); });
