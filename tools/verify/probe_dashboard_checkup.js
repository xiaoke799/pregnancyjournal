/**
 * 复现：首页「最近产检」内容不对
 *
 * 背景：v0.0.28 及更早，后端「标记完成」用的是另一份 16 条排期（cs_00N 与界面的 15 条
 * 整体错位一项）⇒ 历史记录里存的是**邻居项目的名字与周数**（用户勾"大排畸"，
 * 库里却存"中期唐筛/无创DNA · 15周"）。首页「最近产检」直接显示库里原始字段。
 *
 * 另外两个疑点：「取消完成」（is_completed=0）的记录仍会被当成最近产检；
 * 「产检建议」列表不排除已完成项目。
 *
 * 用法：node probe_dashboard_checkup.js
 * （每个场景用独立孕期，互不干扰）
 */
const { spawn } = require('child_process');
const http = require('http');
const net = require('net');
const path = require('path');
const fs = require('fs');
const os = require('os');

// ⚠️ 端口必须每轮现取空闲端口。此前写死 38506，一旦上一轮有进程没退干净，
//    探针会**悄悄测到那个旧进程**：同样的源码，一次 7 通过、一次 5 通过/2 失败
//    （2026-12-10 18:52 用全量回归复现，见 LESSONS L-102）。测到别人的进程 = 假绿。
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-dashboard-checkup');
let PORT = Number(process.env.PJ_TCP_PORT || 0);
const GW = '/app/pregnancyjournal';

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const buildEnv = () => ({
  ...process.env,
  APP_MODE: 'dev', FNOS_SOCKET_PATH: path.join(T, 'a.sock'), PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T, DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'), MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'), DATA_DIR: T, LOG_DIR: path.join(T, 'logs'),
  ASSETS_DIR: path.join(NODE_DIR, 'data'),
});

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

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('  ✔ ' + name); }
  else { fail++; console.log('  ✘ ' + name + (extra ? '  ← ' + extra : '')); }
}

(async () => {
  if (!PORT) PORT = await freePort();
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: buildEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    if (child.exitCode !== null) break;              // 自己的服务没起来就别往下测
    try { const r = await req('GET', GW + '/api/health'); if (r.status === 200) { ready = true; break; } } catch (e) {}
  }
  if (!ready) {
    // 🔴 这一条是护栏：端口被占 / 服务起不来时，后续所有断言都会测到"别人"，必须直接判红
    check('服务由本探针自己拉起（否则测到的可能是别的进程）', false,
      child.exitCode !== null ? `子进程已退出 code=${child.exitCode}` : '健康检查超时');
    console.log(srvLog.split('\n').slice(-5).join('\n'));
    cleanup();
    process.exit(1);
  }

  const newPreg = async (tag) => {
    // 孕约 20 周：LMP = 今天 - 138 天
    const lmp = new Date(Date.now() - 138 * 86400000).toISOString().slice(0, 10);
    const r = await req('POST', GW + '/api/v1/pregnancies', { last_period_date: lmp });
    return r.json.data.id;
  };
  const dash = async (pid) => (await req('GET', `${GW}/api/v1/dashboard?pregnancy_id=${pid}`)).json.data;
  const fmtLc = (lc) => lc ? `${lc.checkup_type} · ${lc.checkup_date} · 孕${lc.gestational_week}周 · completed=${lc.is_completed}` : 'null';
  const fmtRecos = (d) => (d.recommended_todos || []).map(t => `${t.week_range}周:${t.name}`).join(' / ') || '(空)';

  console.log('===== 场景 A：正常标记 cs_004（大排畸）完成 =====');
  {
    const pid = await newPreg();
    await req('PUT', `${GW}/api/v1/checkup-schedule/cs_004/complete?pregnancy_id=${pid}`);
    const d = await dash(pid);
    console.log('  最近产检:', fmtLc(d.last_checkup));
    console.log('  产检建议:', fmtRecos(d));
    check('A1 最近产检 = 大排畸（系统超声）', d.last_checkup?.checkup_type === '大排畸（系统超声）', fmtLc(d.last_checkup));
    check('A2 最近产检周数 = 20', d.last_checkup?.gestational_week === 20, String(d.last_checkup?.gestational_week));
    check('A3 已完成的大排畸不再出现在「产检建议」', !(d.recommended_todos || []).some(t => /大排畸/.test(t.name || '')), fmtRecos(d));
  }

  console.log('\n===== 场景 B：历史错位行（v0.0.28 形态：名字=中期唐筛/无创DNA，周=15，标记 [cs_004]）=====');
  {
    const pid = await newPreg();
    await req('POST', GW + '/api/v1/checkups', {
      pregnancy_id: pid, checkup_date: '2026-08-15', gestational_week: 15,
      checkup_type: '中期唐筛/无创DNA', notes: '从产检时间表标记完成: 无创DNA [cs_004]', is_completed: 1,
    });
    const d = await dash(pid);
    console.log('  最近产检:', fmtLc(d.last_checkup));
    console.log('  产检建议:', fmtRecos(d));
    // ⚠️ 2026-12-10 F4 改口径后，这里**必须反过来断言**：
    //    [cs_00X] 是排期表序号不是身份，16 条改 15 条后序号整体前移。
    //    这条记录自述「中期唐筛 / 15 周」，与 cs_004 条目（大排畸 / 20 周）双否 ⇒ 判陈旧，
    //    展示侧不许拿它改写名字与周数。原先断言"按 [cs_004] 还原成大排畸"正是被修掉的 bug，
    //    继续留着就是把 bug 请回来（2026-12-10 18:52 全量回归据此报红，确认为过期预期）。
    check('B1 陈旧 [cs_004] 不得把名字改写成 大排畸（保留记录自述）', d.last_checkup?.checkup_type === '中期唐筛/无创DNA', fmtLc(d.last_checkup));
    check('B2 陈旧 [cs_004] 不得把周数改写成 20（保留 15）', d.last_checkup?.gestational_week === 15, String(d.last_checkup?.gestational_week));
    // 而它的"认领"也必须失效：大排畸没被这条记录标成已完成，应仍在「产检建议」里
    check('B3 陈旧 tag 不参与完成判定：大排畸仍留在建议里', (d.recommended_todos || []).some(t => /大排畸/.test(t.name || '')), fmtRecos(d));
  }

  console.log('\n===== 场景 C：标记 cs_002 后立刻取消 =====');
  {
    const pid = await newPreg();
    await req('PUT', `${GW}/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=${pid}`);
    await req('DELETE', `${GW}/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=${pid}`);
    const d = await dash(pid);
    console.log('  最近产检:', fmtLc(d.last_checkup));
    check('C1 已取消的记录不出现在「最近产检」', d.last_checkup == null || d.last_checkup.checkup_type !== 'NT检查（早期唐筛）', fmtLc(d.last_checkup));
  }

  console.log('\n===== 场景 D：取消一条后，应回落到更早的有效记录 =====');
  {
    const pid = await newPreg();
    await req('POST', GW + '/api/v1/checkups', {
      pregnancy_id: pid, checkup_date: '2026-08-01', gestational_week: 6,
      checkup_type: '早孕检查（首次产检·建档）', notes: '从产检时间表标记完成: 建档 [cs_001]', is_completed: 1,
    });
    await req('PUT', `${GW}/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=${pid}`);
    await req('DELETE', `${GW}/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=${pid}`);
    const d = await dash(pid);
    console.log('  最近产检:', fmtLc(d.last_checkup));
    check('D1 回落到更早的有效记录（早孕检查）', d.last_checkup?.checkup_type === '早孕检查（首次产检·建档）', fmtLc(d.last_checkup));
  }

  console.log('\n================ 结果 ================');
  console.log(`总计 ${pass} 通过 / ${fail} 失败`);
  console.log('\n--- 服务端日志尾部（checkup/dashboard 相关）---');
  console.log(srvLog.split('\n').filter((l) => /checkup|dashboard/i.test(l)).slice(-6).join('\n'));

  cleanup();
  process.exit(fail > 0 ? 1 : 0);
})();
