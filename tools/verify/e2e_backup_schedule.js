/**
 * 「定时全量备份」端到端护栏（2026-12-23）
 *
 * 防的是什么（用户反馈：硬盘搞崩了，修回来 app 起不来；要「定时备份」）：
 *   ① 设置页保存的定时备份配置必须能落盘、能读回、非法值不许落盘；
 *   ② 到点该跑就跑、当天只跑一次；「立即执行一次」不看时间与开关；
 *   ③ 保留份数只清理「定时备份自己生成的 backup_sched_*」，绝不碰手动 backup_*；
 *   ④ 目标目录必须在应用授权范围内（PUT 校验）——否则等于任意写；
 *   ⑤ 备份失败只告警、不阻断（state.last_result.ok=false，服务 / 健康检查照常）；
 *   ⑥ 同盘体检（same_disk）三态：不能把「判断不了」说成「安全」；
 *   ⑦ 定时备份产物要进 /export/backups 列表（一键恢复认得 backup_ 前缀），
 *      备份内要带 files/config/backup_schedule.json（恢复后配置不丢）。
 *
 * 做法：真起 server.js（tcp_shim、独立端口、PJ_SCHED_BACKUP_TICK_MS=0 关自动 tick），
 *   HTTP 走完整链路；纯函数（isDue/nextRunAt/pruneOldScheduled）在进程内直接 require 服务断言。
 * 用法：node tools/verify/e2e_backup_schedule.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = require('./_env').REPO;
const VERIFY_DIR = require('./_env').VERIFY_DIR;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-sched-e2e');
const PORT = Number(process.env.PJ_TCP_PORT || 38497);
const AUTH_DIR = path.join(T, 'authorized');
const OUTSIDE = path.join(os.tmpdir(), 'pj-sched-outside-' + process.pid);

fs.rmSync(T, { recursive: true, force: true });
fs.rmSync(OUTSIDE, { recursive: true, force: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.mkdirSync(OUTSIDE, { recursive: true });

const env = {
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
  STATIC_DIR: path.join(ROOT, 'app/ui'),
  TRIM_DATA_ACCESSIBLE_PATHS: AUTH_DIR,
  PJ_SCHED_BACKUP_TICK_MS: '0', // 关自动 tick：本套件自己控制时机
};

function req(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: urlPath, method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
      timeout: 120000,
    }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, json: null, raw: data }); } });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pad2 = (n) => String(n).padStart(2, '0');
const dateStr = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const listSchedDirs = (base) => {
  try { return fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name.startsWith('backup_sched_')).map((d) => d.name).sort(); } catch { return []; }
};

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`  [OK]   ${name}${extra ? '  ' + extra : ''}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ← ' + extra : ''}`); }
}

const SCHED_FILE = path.join(T, 'backup_schedule.json');
const TODAY = dateStr(new Date());

(async () => {
  const srvLog = [];
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env });
  child.stdout.on('data', (d) => srvLog.push(String(d)));
  child.stderr.on('data', (d) => srvLog.push(String(d)));
  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const h = await req('GET', '/api/health'); if (h.json && h.json.status === 'ok') { up = true; break; } } catch {}
    await sleep(500);
  }
  if (!up) { console.error('server 未起来:\n' + srvLog.join('').slice(-2000)); process.exit(2); }

  try {
    console.log('\n########## 1. 初始状态（默认关、每天 03:30、保留 3） ##########');
    const g0 = await req('GET', '/api/v1/backup/schedule');
    const d0 = (g0.json && g0.json.data) || {};
    check('GET /backup/schedule 返回成功', g0.json && g0.json.code === 0, JSON.stringify(g0.json && g0.json.message));
    check('默认配置：关闭 / daily / 03:30 / keep=3 / dir 空',
      d0.config && d0.config.enabled === false && d0.config.frequency === 'daily'
      && d0.config.time === '03:30' && d0.config.keep === 3 && d0.config.dir === '',
      JSON.stringify(d0.config));
    check('关闭时没有下次执行时间（next_run_at=null）', d0.next_run_at === null, String(d0.next_run_at));
    check('默认落点体检：target_is_default=true 且 target_base 非空',
      d0.target_is_default === true && typeof d0.target_base === 'string' && d0.target_base.length > 0,
      JSON.stringify({ b: d0.target_base, a: d0.target_allowed, s: d0.same_disk }));
    check('同盘判定给出真值（同卷 true / 判断不了 null）', d0.same_disk === true || d0.same_disk === null, String(d0.same_disk));
    check('初始没有 backup_schedule.json（未保存过不落盘）', !fs.existsSync(SCHED_FILE));

    console.log('\n########## 2. 落点预览（未保存也能体检） ##########');
    const pv1 = await req('GET', '/api/v1/backup/schedule?preview=1&dir=' + encodeURIComponent(AUTH_DIR));
    const p1 = (pv1.json && pv1.json.data) || {};
    check('预览已授权目录：target_allowed=true、不是默认落点、同盘 true',
      p1.target_allowed === true && p1.target_is_default === false
      && path.resolve(p1.target_base || '') === path.resolve(AUTH_DIR)
      && p1.same_disk === true,
      JSON.stringify({ b: p1.target_base, a: p1.target_allowed, d: p1.target_is_default, s: p1.same_disk }));
    const pv2 = await req('GET', '/api/v1/backup/schedule?preview=1&dir=' + encodeURIComponent(OUTSIDE));
    const p2 = (pv2.json && pv2.json.data) || {};
    check('预览未授权目录：target_allowed=false', p2.target_allowed === false, JSON.stringify(p2));
    const pv3 = await req('GET', '/api/v1/backup/schedule?preview=1&dir=');
    const p3 = (pv3.json && pv3.json.data) || {};
    check('预览空目录 = 默认落点（target_is_default=true）', p3.target_is_default === true, JSON.stringify({ d: p3.target_is_default }));
    check('预览接口不落盘（依旧没有 backup_schedule.json）', !fs.existsSync(SCHED_FILE));

    console.log('\n########## 3. 非法配置拒绝 + 不落盘 ##########');
    const bad1 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', time: '25:99', keep: 3, dir: '' });
    check('非法时间 → code 1003', bad1.json && bad1.json.code === 1003, JSON.stringify(bad1.json));
    const bad2 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', time: '03:30', keep: 99, dir: '' });
    check('保留份数 99 → code 1003', bad2.json && bad2.json.code === 1003, JSON.stringify(bad2.json));
    const bad3 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'hourly', time: '03:30', keep: 3, dir: '' });
    check('未知频率 → code 1003', bad3.json && bad3.json.code === 1003, JSON.stringify(bad3.json));
    const bad4 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', time: '03:30', keep: 3, dir: OUTSIDE });
    check('未授权目录 → code 1003 且提示引导授权',
      bad4.json && bad4.json.code === 1003 && /授权/.test(String(bad4.json.message || '')),
      JSON.stringify(bad4.json && bad4.json.message));
    const bad5 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', time: '03:30', keep: 3, dir: 'relative/path' });
    check('相对路径 → code 1003', bad5.json && bad5.json.code === 1003, JSON.stringify(bad5.json && bad5.json.message));
    check('以上拒绝都没有写出配置文件', !fs.existsSync(SCHED_FILE));

    console.log('\n########## 4. 保存配置（启用 / 每天 03:30 / AUTH_DIR / 保留 2） ##########');
    const put1 = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', weekday: 1, every_days: 3, time: '03:30', dir: AUTH_DIR, keep: 2 });
    const s1 = (put1.json && put1.json.data) || {};
    check('保存成功 code=0 且回读 config 一致',
      put1.json && put1.json.code === 0 && s1.config && s1.config.enabled === true
      && s1.config.frequency === 'daily' && s1.config.time === '03:30' && s1.config.keep === 2
      && path.resolve(s1.config.dir || '') === path.resolve(AUTH_DIR),
      JSON.stringify(put1.json && put1.json.message));
    check('保存后给出下次执行时间（> 现在）',
      typeof s1.next_run_at === 'string' && Date.parse(s1.next_run_at) > Date.now() - 60000,
      String(s1.next_run_at));
    check('保存响应带落点体检：非默认、已授权、同盘 true',
      s1.target_is_default === false && s1.target_allowed === true && s1.same_disk === true,
      JSON.stringify({ d: s1.target_is_default, a: s1.target_allowed, s: s1.same_disk }));
    check('配置文件已写盘（version/config/state 结构）', fs.existsSync(SCHED_FILE));
    const diskCfg = fs.existsSync(SCHED_FILE) ? JSON.parse(fs.readFileSync(SCHED_FILE, 'utf-8')) : {};
    check('文件内容：version=1、enabled=true、keep=2、anchor_at 非空',
      diskCfg.version === 1 && diskCfg.config && diskCfg.config.enabled === true
      && diskCfg.config.keep === 2 && diskCfg.state && !!diskCfg.state.anchor_at,
      JSON.stringify({ v: diskCfg.version, a: diskCfg.state && diskCfg.state.anchor_at }));
    const g1 = await req('GET', '/api/v1/backup/schedule');
    check('GET 回读与保存一致', g1.json && g1.json.code === 0 && g1.json.data.config.enabled === true
      && g1.json.data.config.keep === 2 && path.resolve(g1.json.data.config.dir || '') === path.resolve(AUTH_DIR));

    console.log('\n########## 5. 立即执行一次（不看时间与开关） ##########');
    const rn1 = await req('POST', '/api/v1/backup/schedule/run-now', {});
    const r1 = (rn1.json && rn1.json.data) || {};
    check('run-now 成功（code=0）', rn1.json && rn1.json.code === 0, JSON.stringify(rn1.json && rn1.json.message));
    const dir1 = r1.dir || '';
    check('落点是定时备份前缀 backup_sched_*', /backup_sched_/.test(path.basename(dir1)), dir1);
    check('落点目录真实存在且位于 AUTH_DIR 下',
      !!dir1 && fs.existsSync(dir1) && path.resolve(dir1).startsWith(path.resolve(AUTH_DIR) + path.sep), dir1);
    check('备份结果含总行数与文件统计', typeof r1.total_rows === 'number' && r1.files && typeof r1.files === 'object');
    const packedSched = path.join(dir1, 'files', 'config', 'backup_schedule.json');
    check('备份里打包了 backup_schedule.json（恢复后定时配置不丢）', fs.existsSync(packedSched), packedSched);
    if (fs.existsSync(packedSched)) {
      const pc = JSON.parse(fs.readFileSync(packedSched, 'utf-8'));
      check('备份里的定时配置内容与源一致（启用 / keep / dir）',
        pc.config && pc.config.enabled === true && pc.config.keep === 2
        && path.resolve(pc.config.dir || '') === path.resolve(AUTH_DIR));
    }
    const g2 = await req('GET', '/api/v1/backup/schedule');
    const st2 = (g2.json && g2.json.data && g2.json.data.state) || {};
    check('state 记录：last_result.ok=true / trigger=manual / run_count=1',
      st2.last_result && st2.last_result.ok === true && st2.last_result.trigger === 'manual' && st2.run_count === 1,
      JSON.stringify({ ok: st2.last_result && st2.last_result.ok, trig: st2.last_result && st2.last_result.trigger, rc: st2.run_count }));
    check('state 记录：last_attempt_day / last_success_day = 本地今天',
      st2.last_attempt_day === TODAY && st2.last_success_day === TODAY, JSON.stringify({ a: st2.last_attempt_day, s: st2.last_success_day }));
    check('last_result 带 dir（与真实落点一致）', st2.last_result && st2.last_result.dir === dir1);
    check('跑完后仍有下次执行时间', !!(g2.json && g2.json.data && g2.json.data.next_run_at), String(g2.json && g2.json.data && g2.json.data.next_run_at));

    console.log('\n########## 6. 定时备份进入 /export/backups（一键恢复认得） ##########');
    const lb = await req('GET', '/api/v1/export/backups');
    const list = (lb.json && lb.json.data) || [];
    const hit = list.find((b) => b.name === path.basename(dir1));
    check('/export/backups 列出 backup_sched_* 且 data_ok=true',
      !!hit && hit.data_ok === true && hit.rows !== null, JSON.stringify(hit || list.slice(0, 2)));

    console.log('\n########## 7. 服务进程内：纯函数 + 当天幂等 ##########');
    // 让服务模块读到同一份 DATA_DIR（config.js 读 process.env，需在 require 之前设置）
    process.env.DATA_DIR = T; process.env.STORAGE_DIR = T; process.env.BACKUPS_DIR = path.join(T, 'backups');
    process.env.PHOTOS_DIR = path.join(T, 'photos'); process.env.MEDIA_DIR = path.join(T, 'media');
    process.env.LOG_DIR = path.join(T, 'logs'); process.env.APP_MODE = 'dev';
    process.env.SHARE_DIR = process.env.SHARE_DIR || path.join(T, 'share');
    let sched = null;
    try { sched = require(path.join(NODE_DIR, 'services', 'backup-schedule.js')); } catch (e) { console.log('  require service 失败: ' + e.message); }
    check('services/backup-schedule.js 可在进程内加载', !!sched);
    if (sched) {
      const base = { enabled: true, frequency: 'daily', weekday: 1, every_days: 3, time: '03:30', dir: '', keep: 3 };
      const d23 = new Date(2026, 11, 23, 10, 0, 0); // 2026-12-23 周三 10:00（本地）
      const anchor = d23.toISOString();
      check('daily：刚启用（当天点已过）→ 不立即跑，顺延到次日 03:30',
        sched.isDue(base, { anchor_at: anchor }, d23) === false
        && sched.nextRunAt(base, { anchor_at: anchor }, d23) === new Date(2026, 11, 24, 3, 30, 0).toISOString());
      check('daily：次日 03:29 未到点、03:30 到点',
        sched.isDue(base, { anchor_at: anchor }, new Date(2026, 11, 24, 3, 29, 0)) === false
        && sched.isDue(base, { anchor_at: anchor }, new Date(2026, 11, 24, 3, 30, 0)) === true);
      check('当天已尝试（last_attempt_day=今日）→ 不再 due，下次顺延一天',
        sched.isDue(base, { anchor_at: anchor, last_attempt_day: '2026-12-24' }, new Date(2026, 11, 24, 3, 30, 0)) === false
        && sched.nextRunAt(base, { anchor_at: anchor, last_attempt_day: '2026-12-24' }, new Date(2026, 11, 24, 3, 30, 0)) === new Date(2026, 11, 25, 3, 30, 0).toISOString());
      const weekly = { ...base, frequency: 'weekly', weekday: 3 };
      check('weekly（周三）：12-23 10:00 启用 → 下次 12-30 周三 03:30',
        sched.nextRunAt(weekly, { anchor_at: anchor }, d23) === new Date(2026, 11, 30, 3, 30, 0).toISOString());
      const every3 = { ...base, frequency: 'every_n_days', every_days: 3 };
      check('every_n_days=3：启用当天起第 3 天 03:30 才 due（前 3 天不跑）',
        sched.isDue(every3, { anchor_at: anchor }, new Date(2026, 11, 23, 4, 0, 0)) === false
        && sched.isDue(every3, { anchor_at: anchor }, new Date(2026, 11, 24, 4, 0, 0)) === false
        && sched.isDue(every3, { anchor_at: anchor }, new Date(2026, 11, 25, 4, 0, 0)) === false
        && sched.isDue(every3, { anchor_at: anchor }, new Date(2026, 11, 26, 4, 0, 0)) === true
        && sched.nextRunAt(every3, { anchor_at: anchor }, d23) === new Date(2026, 11, 26, 3, 30, 0).toISOString());
      check('关闭状态：永不 due、nextRunAt=null',
        sched.isDue({ ...base, enabled: false }, { anchor_at: anchor }, new Date(2026, 11, 24, 4, 0, 0)) === false
        && sched.nextRunAt({ ...base, enabled: false }, { anchor_at: anchor }, d23) === null);

      // 当天幂等：今天已跑过（服务器刚跑的那次），tick 必须说 not_due 且不产生新备份
      const beforeDirs = listSchedDirs(AUTH_DIR);
      const tk = await sched.tickScheduledBackup(new Date());
      const afterDirs = listSchedDirs(AUTH_DIR);
      check('tick：今天已尝试过 → { ran:false, reason:not_due } 且没有新备份目录',
        tk && tk.ran === false && tk.reason === 'not_due' && afterDirs.length === beforeDirs.length,
        JSON.stringify(tk));

      // pruneOldScheduled 单元：只删 backup_sched_*，不碰手动 backup_* 与其它目录
      const P = path.join(T, 'prune-unit');
      for (const n of ['backup_sched_2020-01-01T03-30-00', 'backup_sched_2020-01-02T03-30-00', 'backup_sched_2020-01-03T03-30-00', 'backup_2020-01-01T00-00-00', 'photos']) {
        fs.mkdirSync(path.join(P, n), { recursive: true });
      }
      fs.writeFileSync(path.join(P, 'backup_sched_2020-01-01T03-30-00', 'x.txt'), 'old');
      const pr = sched.pruneOldScheduled(P, 1);
      const left = fs.readdirSync(P).sort();
      check('pruneOldScheduled(keep=1)：删 2 份最旧 sched，留最新 1 份 + 手动 backup_ + 非备份目录',
        pr.deleted.length === 2 && pr.kept === 1
        && left.includes('backup_sched_2020-01-03T03-30-00') && left.includes('backup_2020-01-01T00-00-00') && left.includes('photos')
        && !left.includes('backup_sched_2020-01-01T03-30-00') && !left.includes('backup_sched_2020-01-02T03-30-00'),
        JSON.stringify({ deleted: pr.deleted, left }));
    }

    console.log('\n########## 8. 保留份数：第二次执行把旧 sched 裁到 keep=2，手动备份不动 ##########');
    for (const n of ['backup_sched_2020-01-01T03-30-00', 'backup_sched_2020-01-02T03-30-00', 'backup_2020-01-01T00-00-00']) {
      fs.mkdirSync(path.join(AUTH_DIR, n), { recursive: true });
    }
    fs.writeFileSync(path.join(AUTH_DIR, 'backup_2020-01-01T00-00-00', 'keep.txt'), 'manual');
    await sleep(1100); // 让新目录名（秒级时间戳）严格晚于上一次
    const rn2 = await req('POST', '/api/v1/backup/schedule/run-now', {});
    const r2 = (rn2.json && rn2.json.data) || {};
    const dirsAfter2 = listSchedDirs(AUTH_DIR);
    check('第二次 run-now 成功', rn2.json && rn2.json.code === 0, JSON.stringify(rn2.json && rn2.json.message));
    check('AUTH_DIR 下只剩 2 份 backup_sched_*（keep=2）', dirsAfter2.length === 2, JSON.stringify(dirsAfter2));
    check('最早的两份假 sched 被裁掉，最新一份（本次）在',
      !!r2.dir && dirsAfter2.includes(path.basename(r2.dir))
      && !dirsAfter2.includes('backup_sched_2020-01-01T03-30-00') && !dirsAfter2.includes('backup_sched_2020-01-02T03-30-00'),
      JSON.stringify(dirsAfter2));
    check('手动 backup_* 目录原样保留（没被误删）',
      fs.existsSync(path.join(AUTH_DIR, 'backup_2020-01-01T00-00-00', 'keep.txt')));
    const g3 = await req('GET', '/api/v1/backup/schedule');
    const st3 = (g3.json && g3.json.data && g3.json.data.state) || {};
    check('state：run_count=2、last_result.pruned=2',
      st3.run_count === 2 && st3.last_result && st3.last_result.pruned === 2,
      JSON.stringify({ rc: st3.run_count, pruned: st3.last_result && st3.last_result.pruned }));

    console.log('\n########## 9. 失败不阻断：落点被文件挡住 → 只告警、服务照常、可恢复 ##########');
    const blocker = path.join(AUTH_DIR, 'blocker-file');
    fs.writeFileSync(blocker, 'not a directory');
    const putBad = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', weekday: 1, every_days: 3, time: '03:30', dir: blocker, keep: 2 });
    check('把目录设为「被同名文件占住」的路径：保存通过（在授权范围内）', putBad.json && putBad.json.code === 0, JSON.stringify(putBad.json && putBad.json.message));
    const rnBad = await req('POST', '/api/v1/backup/schedule/run-now', {});
    check('run-now 失败返回非 0 code（不假装成功）',
      rnBad.json && rnBad.json.code !== 0 && typeof rnBad.json.message === 'string' && rnBad.json.message.length > 0,
      JSON.stringify(rnBad.json && { code: rnBad.json.code, message: rnBad.json.message }));
    const h = await req('GET', '/api/health');
    check('失败后健康检查仍 200 ok（不影响正常使用）', h.status === 200 && h.json && h.json.status === 'ok');
    const g4 = await req('GET', '/api/v1/backup/schedule');
    const st4 = (g4.json && g4.json.data && g4.json.data.state) || {};
    check('失败写入 state：last_result.ok=false、code 非 0、message 非空，run_count 不增',
      st4.last_result && st4.last_result.ok === false && st4.last_result.code !== 0
      && !!st4.last_result.message && st4.run_count === 2,
      JSON.stringify({ ok: st4.last_result && st4.last_result.ok, code: st4.last_result && st4.last_result.code, rc: st4.run_count }));
    check('失败后 last_attempt_day=今天（当天不再反复重试），last_success_day 保留', st4.last_attempt_day === TODAY && st4.last_success_day === TODAY);

    // 恢复正确目录 → 再跑成功
    const putFix = await req('PUT', '/api/v1/backup/schedule', { enabled: true, frequency: 'daily', weekday: 1, every_days: 3, time: '03:30', dir: AUTH_DIR, keep: 2 });
    check('改回 AUTH_DIR 保存成功', putFix.json && putFix.json.code === 0, JSON.stringify(putFix.json && putFix.json.message));
    await sleep(1100);
    const rn3 = await req('POST', '/api/v1/backup/schedule/run-now', {});
    check('失败后再次 run-now 成功（可恢复）', rn3.json && rn3.json.code === 0, JSON.stringify(rn3.json && rn3.json.message));
    const g5 = await req('GET', '/api/v1/backup/schedule');
    const st5 = (g5.json && g5.json.data && g5.json.data.state) || {};
    check('恢复后 last_result.ok=true、run_count=3', st5.last_result && st5.last_result.ok === true && st5.run_count === 3,
      JSON.stringify({ ok: st5.last_result && st5.last_result.ok, rc: st5.run_count }));

    console.log('\n########## 10. 静态护栏：接线 / 前端 / 懒加载 ##########');
    const read = (p) => { try { return fs.readFileSync(p, 'utf-8'); } catch { return ''; } };
    const exportJs = read(path.join(NODE_DIR, 'routes', 'export.js'));
    const serverJs = read(path.join(NODE_DIR, 'server.js'));
    const keepJs = read(path.join(NODE_DIR, 'middleware', 'long-task-keepalive.js'));
    const svcJs = read(path.join(NODE_DIR, 'services', 'backup-schedule.js'));
    const apiTs = read(path.join(ROOT, 'frontend', 'src', 'api', 'export.ts'));
    const viewVue = read(path.join(ROOT, 'frontend', 'src', 'views', 'SettingsView.vue'));
    check('export.js 导出共用入口 runFullBackup / runScheduledBackupOnce / _sameStorageSpace / _inspectBackupTarget',
      /router\.runFullBackup = runFullBackup/.test(exportJs) && /router\.runScheduledBackupOnce = runScheduledBackupOnce/.test(exportJs)
      && /router\._sameStorageSpace = _sameStorageSpace/.test(exportJs) && /router\._inspectBackupTarget = inspectBackupTarget/.test(exportJs));
    check('export.js 三条路由字面量齐全（GET/PUT /backup/schedule、POST /backup/schedule/run-now）',
      /router\.get\('\/backup\/schedule'/.test(exportJs) && /router\.put\('\/backup\/schedule'/.test(exportJs)
      && /router\.post\('\/backup\/schedule\/run-now'/.test(exportJs));
    check('手动备份与定时备份共用同一把闸（_acquireDestructiveGate/_releaseDestructiveGate 各至少 2 处）',
      (exportJs.match(/_acquireDestructiveGate\(/g) || []).length >= 2 && (exportJs.match(/_releaseDestructiveGate\(/g) || []).length >= 2);
    check('backup-schedule.js 懒加载路由（文件顶层没有 require routes/export）',
      !/^const exportRoute = require\('\.\.\/routes\/export'\)/m.test(svcJs) && /require\('\.\.\/routes\/export'\)/.test(svcJs));
    check('server.js 启动定时备份调度器', /backup-schedule/.test(serverJs) && /startTimer\(\)/.test(serverJs));
    check('长任务保活名单含 /api/v1/backup/schedule/run-now', /backup\/schedule\/run-now/.test(keepJs));
    check('api/export.ts 三个方法齐全 + run-now 带 LONG_TASK_TIMEOUT',
      /getBackupSchedule/.test(apiTs) && /saveBackupSchedule/.test(apiTs) && /runBackupScheduleNow/.test(apiTs)
      && /runBackupScheduleNow[\s\S]{0,200}timeout:\s*LONG_TASK_TIMEOUT/.test(apiTs));
    check('设置页有「定时备份」卡片：开关/频率/时间/保留/目录/同盘提醒/立即执行',
      /定时备份/.test(viewVue) && /schedForm\.enabled/.test(viewVue) && /schedForm\.frequency/.test(viewVue)
      && /schedForm\.time/.test(viewVue) && /schedForm\.keep/.test(viewVue) && /schedForm\.dir/.test(viewVue)
      && /saveBackupSchedule/.test(viewVue) && /runBackupScheduleNow/.test(viewVue) && /getBackupSchedule/.test(viewVue));
    check('设置页：同盘黄条文案包含「同一个存储空间」且只在 same_disk===true 时显示',
      /v-if="schedTarget\.same_disk === true"/.test(viewVue) && /同一个存储空间/.test(viewVue)
      && /防不了硬盘损坏|硬盘坏了照样一起没/.test(viewVue));
    check('设置页：同盘判定为 false 时给「不在同一个存储空间」的绿条',
      /v-else-if="schedTarget\.same_disk === false"/.test(viewVue) && /不在同一个存储空间/.test(viewVue));
  } finally {
    try { child.kill(); } catch {}
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail > 0) {
    const tail = srvLog.join('').slice(-1500);
    if (tail) console.log('\n--- server log tail ---\n' + tail);
  }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('套件异常:', e); process.exit(2); });