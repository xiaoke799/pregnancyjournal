/**
 * 端到端验证：产检排期「国标校正 + 合并」之后的【老用户数据兼容性】
 *
 * 验证点（都在真 server + 真库 + 真 HTTP 上跑）：
 *   T1 未设置孕期时 GET /checkup-schedule 仍返回完整排期（不再 1001），修复"产检页空白"回归
 *   T2 子项【同条目内改名】：老名字的报告读回时被归一到现名，且带 sub_item_original
 *   T3 归一【不改写数据库】：第二次读取 sub_item_original 依然是旧名（说明库里存的一直是旧名）
 *   T4 子项【已下架】：读回时原样保留旧名（绝不乱改用户数据），前端会归入「其他报告」
 *   T5 完成状态【按条目 id 命中】：模拟老记录 week=5 + notes 含 [cs_001] → cs_001 显示已完成
 *   T6 反例【不误判】：week=5 但 notes 不含"从产检时间表标记完成" → cs_001 仍为未完成
 *
 * 用法：node e2e_checkup_migration.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const T = path.join(os.tmpdir(), 'pj-e2e-migrate');
const PORT = Number(process.env.PJ_TCP_PORT || 38483);

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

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
  // 刻意不设 ASSETS_DIR：让服务读它自带的 app/server/node/data（含排期表与别名表）
};

function req(method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: data.slice(0, 300) });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function multipart(fields, fileField, filename, contentType, fileBuf) {
  const B = '----pjmig' + Date.now();
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(
    `--${B}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`
  ));
  parts.push(fileBuf);
  parts.push(Buffer.from(`\r\n--${B}--\r\n`));
  return { body: Buffer.concat(parts), ct: `multipart/form-data; boundary=${B}` };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const OLD_CS009_GBS = 'GBS筛查(如24-28周未做则补做)(阴道拭子)';
const NEW_CS009_GBS = 'GBS筛查(35-37周)(阴道拭子)';
const RETIRED_CS005_GBS = 'GBS(B族链球菌)筛查(新指南推荐提前至24-28周)';

(async () => {
  const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) { /* ignore */ } };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const r = await req('GET', '/api/health'); if (r.status === 200) { ready = true; break; } } catch (e) { /* not up */ }
  }
  if (!ready) {
    console.log('服务未就绪。server 输出末尾：\n' + srvLog.slice(-1500));
    cleanup(); process.exit(2);
  }

  const results = [];
  const check = (name, pass, detail) => { results.push({ name, pass, detail }); };

  // ---------- T1 未设置孕期也要有排期 ----------
  const noPid = await req('GET', '/api/v1/checkup-schedule');
  const noPidData = noPid.json && noPid.json.data;
  check('T1 无 pregnancy_id 时返回排期本体', noPid.json && noPid.json.code === 0 && Array.isArray(noPidData) && noPidData.length === 15,
    `code=${noPid.json && noPid.json.code} 条数=${Array.isArray(noPidData) ? noPidData.length : 'N/A'}`);
  check('T1 无孕期时完成状态全为 false', Array.isArray(noPidData) && noPidData.every(i => i.is_completed === false),
    Array.isArray(noPidData) ? `含 true 的条数=${noPidData.filter(i => i.is_completed).length}` : 'N/A');

  // 建孕期档案
  const p1 = await req('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-01-01', due_date: '2026-10-08' }),
  });
  let pid = p1.json && p1.json.data && p1.json.data.id;
  if (!pid) { const pa = await req('GET', '/api/v1/pregnancies/active'); pid = pa.json && pa.json.data && pa.json.data.id; }
  check('建孕期档案', !!pid, pid || JSON.stringify(p1.json).slice(0, 160));
  if (!pid) { console.log('无法建孕期档案，终止'); cleanup(); process.exit(2); }

  // ---------- T2/T3 同条目内改名：旧名读回归一 + 不写库 ----------
  const mpA = multipart({ checkup_type: 'standard', report_category: '其他', sub_item: OLD_CS009_GBS },
    'file', 'gbs.png', 'image/png', PNG);
  const upA = await req('POST', '/api/v1/checkups/cs_009/reports', {
    headers: { 'Content-Type': mpA.ct, 'Content-Length': mpA.body.length }, body: mpA.body,
  });
  check('T2 上传旧名 GBS 报告到 cs_009 成功', upA.json && upA.json.code === 0,
    `code=${upA.json && upA.json.code} message=${upA.json && upA.json.message}`);

  const readA1 = await req('GET', '/api/v1/checkups/cs_009/reports?checkup_type=standard');
  const rowA1 = readA1.json && Array.isArray(readA1.json.data) ? readA1.json.data[0] : null;
  check('T2 读回时 sub_item 已归一到现名', !!rowA1 && rowA1.sub_item === NEW_CS009_GBS,
    rowA1 ? `sub_item=${rowA1.sub_item}` : 'N/A');
  check('T2 同时保留 sub_item_original=旧名', !!rowA1 && rowA1.sub_item_original === OLD_CS009_GBS,
    rowA1 ? `sub_item_original=${rowA1.sub_item_original}` : 'N/A');

  const readA2 = await req('GET', '/api/v1/checkups/cs_009/reports?checkup_type=standard');
  const rowA2 = readA2.json && Array.isArray(readA2.json.data) ? readA2.json.data[0] : null;
  check('T3 第二次读取 sub_item_original 仍为旧名（库中未被改写）',
    !!rowA2 && rowA2.sub_item_original === OLD_CS009_GBS && rowA2.sub_item === NEW_CS009_GBS,
    rowA2 ? `sub_item=${rowA2.sub_item} / original=${rowA2.sub_item_original}` : 'N/A');

  // ---------- T4 已下架子项：原样保留，不猜映射 ----------
  const mpB = multipart({ checkup_type: 'standard', report_category: '其他', sub_item: RETIRED_CS005_GBS },
    'file', 'gbs_old.png', 'image/png', PNG);
  await req('POST', '/api/v1/checkups/cs_005/reports', {
    headers: { 'Content-Type': mpB.ct, 'Content-Length': mpB.body.length }, body: mpB.body,
  });
  const readB = await req('GET', '/api/v1/checkups/cs_005/reports?checkup_type=standard');
  const rowB = readB.json && Array.isArray(readB.json.data) ? readB.json.data[0] : null;
  check('T4 已下架子项的报告 sub_item 原样保留（不被乱改）',
    !!rowB && rowB.sub_item === RETIRED_CS005_GBS && rowB.sub_item_original === undefined,
    rowB ? `sub_item=${rowB.sub_item} / original=${rowB.sub_item_original}` : 'N/A');
  // 该名字确认已不在现排期的任何子项里 → 前端兜底会收进「其他报告」
  const schedNow = await req('GET', '/api/v1/checkup-schedule?pregnancy_id=' + encodeURIComponent(pid));
  const cs005 = (schedNow.json && Array.isArray(schedNow.json.data)) ? schedNow.json.data.find(i => i.id === 'cs_005') : null;
  const namesInCs005 = cs005 ? (cs005.items || []).map(x => (typeof x === 'string' ? x : x.name)) : [];
  check('T4 该旧名确实已不在 cs_005 现子项清单中（故走前端兜底）',
    namesInCs005.length > 0 && !namesInCs005.includes(RETIRED_CS005_GBS),
    `cs_005 现子项数=${namesInCs005.length}`);

  // ---------- T5 完成状态：模拟老用户 week=5 的记录 ----------
  const mk = await req('POST', '/api/v1/checkups', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pregnancy_id: pid, checkup_date: '2026-02-05', gestational_week: 5, checkup_type: 'standard',
      notes: '从产检时间表标记完成: 建档/建母子健康手册 [cs_001]',
      is_completed: 1, is_recommended: 1,
    }),
  });
  check('T5 造一条 week=5 的老式完成记录成功', mk.json && mk.json.code === 0,
    `code=${mk.json && mk.json.code} message=${mk.json && mk.json.message}`);

  const sched1 = await req('GET', '/api/v1/checkup-schedule?pregnancy_id=' + encodeURIComponent(pid));
  const cs001a = (sched1.json && Array.isArray(sched1.json.data)) ? sched1.json.data.find(i => i.id === 'cs_001') : null;
  check('T5 cs_001 现区间为 6-8 周（已按国标校正）', !!cs001a && cs001a.week_start === 6,
    cs001a ? `week_start=${cs001a.week_start} week_end=${cs001a.week_end}` : 'N/A');
  check('T5 老记录 week=5 已不在区间内，但仍显示已完成（按 id 兜底命中）',
    !!cs001a && cs001a.is_completed === true,
    cs001a ? `is_completed=${cs001a.is_completed}` : 'N/A');
  check('T5b 老记录的实际完成日期被纯读取推导出来（completed_at = 当初那条记录的日期）',
    !!cs001a && cs001a.completed_at === '2026-02-05',
    cs001a ? `completed_at=${cs001a.completed_at}` : 'N/A');

  // ---------- T7 真实「标记完成」流程：必须带回本地当天日期（不是 UTC 差一天） ----------
  const localToday = (() => {
    const d = new Date(); const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  })();
  const doneRes = await req('PUT', '/api/v1/checkup-schedule/cs_010/complete?pregnancy_id=' + encodeURIComponent(pid));
  check('T7 调用「标记完成」成功', doneRes.json && doneRes.json.code === 0,
    `code=${doneRes.json && doneRes.json.code} message=${doneRes.json && doneRes.json.message}`);
  const sched3 = await req('GET', '/api/v1/checkup-schedule?pregnancy_id=' + encodeURIComponent(pid));
  const cs010 = (sched3.json && Array.isArray(sched3.json.data)) ? sched3.json.data.find(i => i.id === 'cs_010') : null;
  check('T7b 完成后 cs_010 的 completed_at = 本地当天（无 UTC 差一天）',
    !!cs010 && cs010.is_completed === true && cs010.completed_at === localToday,
    cs010 ? `is_completed=${cs010.is_completed} completed_at=${cs010.completed_at} 本地今天=${localToday}` : 'N/A');
  check('T7c 未完成条目 completed_at 为 null', (() => {
    const other = (sched3.json && Array.isArray(sched3.json.data)) ? sched3.json.data.find(i => i.id === 'cs_015') : null;
    return !!other && other.completed_at === null;
  })(), 'cs_015');

  // ---------- T6 反例：不带"标记完成"字样的 week=5 记录不得误判 ----------
  const pid2res = await req('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-02-01', due_date: '2026-11-08' }),
  });
  let pid2 = pid2res.json && pid2res.json.data && pid2res.json.data.id;
  if (!pid2) { const pa = await req('GET', '/api/v1/pregnancies/active'); pid2 = pa.json && pa.json.data && pa.json.data.id; }
  await req('POST', '/api/v1/checkups', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pregnancy_id: pid2, checkup_date: '2026-03-05', gestational_week: 5, checkup_type: 'standard',
      notes: '自己随便记的：聊到 [cs_001] 这事', is_completed: 1, is_recommended: 0,
    }),
  });
  const sched2 = await req('GET', '/api/v1/checkup-schedule?pregnancy_id=' + encodeURIComponent(pid2));
  const cs001b = (sched2.json && Array.isArray(sched2.json.data)) ? sched2.json.data.find(i => i.id === 'cs_001') : null;
  check('T6 非"标记完成"备注不被误判为完成', !!cs001b && cs001b.is_completed === false,
    cs001b ? `is_completed=${cs001b.is_completed}` : 'N/A');

  // ---------- T8 取消完成（撤销「标记完成」，误按兜底） ----------
  const del = (id, p) => req('DELETE', `/api/v1/checkup-schedule/${id}/complete?pregnancy_id=${encodeURIComponent(p)}`);
  const datesOf = async (p) => {
    const r = await req('GET', '/api/v1/checkup-schedule/dates?pregnancy_id=' + encodeURIComponent(p));
    return (r.json && r.json.data) || {};
  };
  const statusOf = async (p, id) => {
    const r = await req('GET', '/api/v1/checkup-schedule?pregnancy_id=' + encodeURIComponent(p));
    return (r.json && Array.isArray(r.json.data)) ? r.json.data.find(i => i.id === id) : null;
  };

  // T8：标记完成 → 取消完成 → 状态回退，且「标记完成」自动写的今天日期被清掉
  // ⚠️ 「今天」这笔完成日期是【前端 markComplete 补写的】（后端 PUT /complete 只建完成记录），
  //    所以这里要照着前端的真实顺序发两个请求，否则测的不是真实链路。
  await req('PUT', '/api/v1/checkup-schedule/cs_011/complete?pregnancy_id=' + encodeURIComponent(pid));
  await req('POST', '/api/v1/checkup-schedule/schedule-date', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pregnancy_id: pid, schedule_id: 'cs_011', date: localToday }),
  });
  const afterMark = await statusOf(pid, 'cs_011');
  const datesAfterMark = await datesOf(pid);
  check('T8 标记完成后 cs_011 完成且自动写入今天',
    !!afterMark && afterMark.is_completed === true && datesAfterMark.cs_011 === localToday,
    afterMark ? `is_completed=${afterMark.is_completed} date=${datesAfterMark.cs_011}` : 'N/A');

  const undoRes = await del('cs_011', pid);
  const afterUndo = await statusOf(pid, 'cs_011');
  const datesAfterUndo = await datesOf(pid);
  check('T8b 取消完成后 cs_011 回到未完成',
    undoRes.json && undoRes.json.code === 0 && !!afterUndo && afterUndo.is_completed === false && afterUndo.completed_at === null,
    afterUndo ? `code=${undoRes.json && undoRes.json.code} is_completed=${afterUndo.is_completed} completed_at=${afterUndo.completed_at}` : 'N/A');
  check('T8c 自动写入的完成日期被一并清掉（不会留下"未完成却有日期"的怪状态）',
    undoRes.json && undoRes.json.data && undoRes.json.data.date_cleared === localToday && datesAfterUndo.cs_011 === undefined,
    `date_cleared=${undoRes.json && undoRes.json.data && undoRes.json.data.date_cleared} 剩留=${datesAfterUndo.cs_011}`);

  // T8d【安全】用户手填的完成日期不能因为取消完成被删
  await req('POST', '/api/v1/checkup-schedule/schedule-date', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pregnancy_id: pid, schedule_id: 'cs_012', date: '2026-08-01' }),
  });
  await req('PUT', '/api/v1/checkup-schedule/cs_012/complete?pregnancy_id=' + encodeURIComponent(pid));
  const undo12 = await del('cs_012', pid);
  const afterUndo12 = await statusOf(pid, 'cs_012');
  const dates12 = await datesOf(pid);
  check('T8d 取消完成不删用户手填的完成日期（只有自动写的才清）',
    !!afterUndo12 && afterUndo12.is_completed === false &&
    undo12.json && undo12.json.data && undo12.json.data.date_cleared === null && dates12.cs_012 === '2026-08-01',
    `is_completed=${afterUndo12 && afterUndo12.is_completed} date_cleared=${undo12.json && undo12.json.data && undo12.json.data.date_cleared} 手填日期=${dates12.cs_012}`);

  // T8e 幂等：重复取消不报错
  const undo12b = await del('cs_012', pid);
  check('T8e 重复取消不报错（幂等）',
    undo12b.json && undo12b.json.code === 0 && undo12b.json.data && undo12b.json.data.changed === 0,
    `code=${undo12b.json && undo12b.json.code} changed=${undo12b.json && undo12b.json.data && undo12b.json.data.changed}`);

  // T8f【安全】用户自己添加的产检记录绝不能被「取消完成」改写
  const undoPid2 = await del('cs_001', pid2);
  const rowPid2 = await req('GET', '/api/v1/checkups?pregnancy_id=' + encodeURIComponent(pid2));
  // ⚠️ GET /checkups 返回的是 { list | items, total, ... } 分页对象，不是数组
  const pid2List = (rowPid2.json && rowPid2.json.data && (rowPid2.json.data.list || rowPid2.json.data.items)) || [];
  const selfRow = pid2List.filter(r => String(r.notes || '').indexOf('[cs_001]') !== -1)[0] || null;
  check('T8f 用户自填的产检记录不被取消完成波及（changed=0 且 is_completed 仍为 1）',
    undoPid2.json && undoPid2.json.code === 0 && undoPid2.json.data && undoPid2.json.data.changed === 0 &&
    !!selfRow && selfRow.is_completed === 1,
    `changed=${undoPid2.json && undoPid2.json.data && undoPid2.json.data.changed} is_completed=${selfRow && selfRow.is_completed}`);

  // T8g 自定义产检的标记/取消完成
  const mkCustom = await req('POST', '/api/v1/checkups/custom', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pregnancy_id: pid, name: '额外B超', checkup_date: '2026-08-20', notes: '' }),
  });
  const cid = mkCustom.json && mkCustom.json.data && mkCustom.json.data.id;
  await req('PUT', '/api/v1/checkups/custom/' + cid + '/complete');
  const cDone = await req('GET', '/api/v1/checkups/custom?pregnancy_id=' + encodeURIComponent(pid));
  const cRow1 = (cDone.json && Array.isArray(cDone.json.data)) ? cDone.json.data.find(c => c.id === cid) : null;
  const cUndo = await req('PUT', '/api/v1/checkups/custom/' + cid + '/uncomplete');
  const cDone2 = await req('GET', '/api/v1/checkups/custom?pregnancy_id=' + encodeURIComponent(pid));
  const cRow2 = (cDone2.json && Array.isArray(cDone2.json.data)) ? cDone2.json.data.find(c => c.id === cid) : null;
  check('T8g 自定义产检可标记完成、也可取消完成',
    !!cRow1 && cRow1.is_completed === 1 && cUndo.json && cUndo.json.code === 0 && !!cRow2 && cRow2.is_completed === 0,
    `标记后=${cRow1 && cRow1.is_completed} 取消后=${cRow2 && cRow2.is_completed} code=${cUndo.json && cUndo.json.code}`);

  // ---------- T9 陈旧标记（F4 写入侧：不置 1、另建一条） ----------
  // 场景照真机来：排期 16→15 条后序号前移，某条记录写着 [cs_002]，但它自己说「8 周 / 早孕期筛查」，
  // 而 cs_002 是 11-13 周的 NT。它已经是 is_completed=1 —— 真机上只差这一点没敢造。
  const listMarks = async (p, tag) => {
    const r = await req('GET', '/api/v1/checkups?pregnancy_id=' + encodeURIComponent(p) + '&page=1&page_size=200');
    const rows = (r.json && r.json.data && (r.json.data.list || r.json.data.items)) || [];
    return rows.filter(x => String(x.notes || '').indexOf(tag) !== -1);
  };

  const preg3 = await req('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-04-01', due_date: '2027-01-08' }),
  });
  let pid3 = preg3.json && preg3.json.data && preg3.json.data.id;
  if (!pid3) { const pa = await req('GET', '/api/v1/pregnancies/active'); pid3 = pa.json && pa.json.data && pa.json.data.id; }
  check('T9 造第三个孕期档案（隔离验证用）', !!pid3, pid3 || 'N/A');

  const stale = await req('POST', '/api/v1/checkups', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pregnancy_id: pid3, checkup_date: '2026-05-27', gestational_week: 8, gestational_day: 0,
      checkup_type: '早孕期筛查', hospital: '旧记录医院',
      notes: '从产检时间表标记完成: 早孕期筛查 [cs_002]',
      is_completed: 1, is_recommended: 1,
    }),
  });
  const staleId = stale.json && stale.json.data && stale.json.data.id;
  check('T9a 造一条「已完成但 tag 与自述对不上」的陈旧记录（week=8 却挂 [cs_002]=11-13 周）',
    !!staleId, staleId || `code=${stale.json && stale.json.code} msg=${stale.json && stale.json.message}`);

  const s9 = await statusOf(pid3, 'cs_002');
  check('T9b 读取侧不认领陈旧 tag：cs_002 仍为未完成', !!s9 && s9.is_completed === false,
    s9 ? `is_completed=${s9.is_completed} completed_at=${s9.completed_at}` : 'N/A');
  const s9c1 = await statusOf(pid3, 'cs_001');
  check('T9c 陈旧 tag 落在周区间兜底里：week=8 命中 cs_001（6-8）→ 该条已完成',
    !!s9c1 && s9c1.is_completed === true,
    s9c1 ? `is_completed=${s9c1.is_completed} completed_at=${s9c1.completed_at}` : 'N/A');

  const before = (await listMarks(pid3, '[cs_002]')).length;
  const put9 = await req('PUT', '/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=' + encodeURIComponent(pid3));
  const after9 = await listMarks(pid3, '[cs_002]');
  check('T9e 另建一条属于 cs_002 的新记录（[cs_002] 记录数 1 → 2）',
    put9.json && put9.json.code === 0 && before === 1 && after9.length === 2,
    `code=${put9.json && put9.json.code} before=${before} after=${after9.length}`);
  check('T9f 新记录的周数落在 cs_002 区间（11-13），不是 8', (() => {
    const fresh = after9.find(x => x.id !== staleId && x.is_completed === 1);
    const w = fresh && Number(fresh.gestational_week);
    return !!fresh && w >= 11 && w <= 13;
  })(), (() => { const f = after9.find(x => x.id !== staleId); return f ? `week=${f.gestational_week} type=${f.checkup_type}` : 'N/A'; })());
  const s9d = await statusOf(pid3, 'cs_002');
  check('T9g 完成后再读：cs_002 已完成且本地当天有日期', !!s9d && s9d.is_completed === true && s9d.completed_at === localToday,
    s9d ? `is_completed=${s9d.is_completed} completed_at=${s9d.completed_at} 今天=${localToday}` : 'N/A');
  check('T9h 陈旧记录的原文没被改写（notes 仍指向 [cs_002]、医院仍是旧值）', (() => {
    const old = after9.find(x => x.id === staleId);
    return !!old && String(old.notes || '').indexOf('[cs_002]') !== -1 && old.hospital === '旧记录医院' && Number(old.gestational_week) === 8;
  })(), '原文保留');

  // T9k/T9l 写库前拒绝「未完成的陈旧记录」被顺手置 1 —— 这才是真机上那 4 条的形态。
  // （T9a 那条为了验读取侧刻意设成 is_completed=1，已完成的记录在语义上不该被降级，所以另造一条未完成的。）
  const stale2 = await req('POST', '/api/v1/checkups', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pregnancy_id: pid3, checkup_date: '2026-06-10', gestational_week: 10, gestational_day: 0,
      checkup_type: '早孕期筛查', notes: '从产检时间表标记完成: 早孕期筛查 [cs_004]',
      is_completed: 0, is_recommended: 1,
    }),
  });
  const stale2Id = stale2.json && stale2.json.data && stale2.json.data.id;
  check('T9k 再造一条「未完成但 tag 错位」的陈旧记录（week=10 挂 [cs_004]=20-24 周）', !!stale2Id, stale2Id || 'N/A');
  const before4 = (await listMarks(pid3, '[cs_004]')).length;
  await req('PUT', '/api/v1/checkup-schedule/cs_004/complete?pregnancy_id=' + encodeURIComponent(pid3));
  const after4 = await listMarks(pid3, '[cs_004]');
  const old4 = after4.find(x => x.id === stale2Id);
  check('T9l 写库前拒绝陈旧记录：这条仍未完成（is_completed 仍为 0），没被顺手置 1',
    !!old4 && old4.is_completed === 0,
    old4 ? `is_completed=${old4.is_completed} week=${old4.gestational_week}` : '不见了');
  check('T9m 另建一条属于 cs_004 的新记录（记录数 1 → 2，周数落在 20-24）',
    before4 === 1 && after4.length === 2 && (() => {
      const fresh = after4.find(x => x.id !== stale2Id);
      const w = fresh && Number(fresh.gestational_week);
      return !!fresh && w >= 20 && w <= 24;
    })(),
    `before=${before4} after=${after4.length}`);
  const s4 = await statusOf(pid3, 'cs_004');
  check('T9n cs_004 显示已完成，日期为今天', !!s4 && s4.is_completed === true && s4.completed_at === localToday,
    s4 ? `is_completed=${s4.is_completed} completed_at=${s4.completed_at}` : 'N/A');

  // T9i 反例：自述吻合时必须复用老记录，不许无脑新建
  const preg4 = await req('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-05-01', due_date: '2027-02-05' }),
  });
  let pid4 = preg4.json && preg4.json.data && preg4.json.data.id;
  if (!pid4) { const pa = await req('GET', '/api/v1/pregnancies/active'); pid4 = pa.json && pa.json.data && pa.json.data.id; }
  await req('POST', '/api/v1/checkups', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pregnancy_id: pid4, checkup_date: '2026-07-20', gestational_week: 12, gestational_day: 0,
      checkup_type: 'NT检查', notes: '从产检时间表标记完成: NT检查 [cs_002]', is_completed: 0, is_recommended: 0,
    }),
  });
  const beforeFresh = (await listMarks(pid4, '[cs_002]')).length;
  await req('PUT', '/api/v1/checkup-schedule/cs_002/complete?pregnancy_id=' + encodeURIComponent(pid4));
  const afterFresh = await listMarks(pid4, '[cs_002]');
  check('T9i 自述与条目吻合 → 复用原记录，不新增（1 → 1 且被置 1）',
    beforeFresh === 1 && afterFresh.length === 1 && afterFresh[0].is_completed === 1,
    `before=${beforeFresh} after=${afterFresh.length} is_completed=${afterFresh[0] && afterFresh[0].is_completed}`);
  const s9e = await statusOf(pid4, 'cs_002');
  check('T9j 复用路径下 cs_002 显示完成，日期用记录自己的日期', !!s9e && s9e.is_completed === true && s9e.completed_at === '2026-07-20',
    s9e ? `completed_at=${s9e.completed_at}` : 'N/A');

// ---------- T10 schedule-date 入参校验（P3-73） ----------
  // 修前实测（真 server）：date 传 '2026-02-30'（不存在的日历日）/ 'abc' / '2026-8-1' / 数字 / 布尔 /
  // 数组 全回 code:0 并原样落库（数组被 sql.js 绑成 {"0":234,"1":8,"2":1} 对象）；传对象回 code:1002
  // 且响应里没有 message 字段；schedule_id 传不存在的 'no_such_item' / 5000 字符照写（孤儿行）；
  // pregnancy_id 不存在回 SQLite 原文 "FOREIGN KEY constraint failed"。
  const JH = { 'Content-Type': 'application/json' };
  const postDate = (body) => req('POST', '/api/v1/checkup-schedule/schedule-date', {
    headers: JH, body: JSON.stringify(body),
  });
  const datesNow = async () => {
    const r = await req('GET', '/api/v1/checkup-schedule/dates?pregnancy_id=' + encodeURIComponent(pid));
    return (r.json && r.json.data) || {};
  };

  // T10a 基准（回归）：合法请求仍成功，读回一致
  const dOk = await postDate({ pregnancy_id: pid, schedule_id: 'cs_013', date: '2026-09-01' });
  const dv0 = await datesNow();
  check('T10a 合法 schedule-date 仍写入成功且读回一致（回归）',
    !!dOk.json && dOk.json.code === 0 && dv0.cs_013 === '2026-09-01',
    `code=${dOk.json && dOk.json.code} message=${dOk.json && dOk.json.message} cs_013=${JSON.stringify(dv0.cs_013)}`);

  // T10b 非法日历日 / 非日期 / 非 YYYY-MM-DD → code:1001，不覆盖已有合法日期
  for (const [label, val] of [
    ['2026-02-30（不存在的日历日）', '2026-02-30'],
    ['abc（非日期字符串）', 'abc'],
    ['2026-8-1（非 YYYY-MM-DD 零填充）', '2026-8-1'],
  ]) {
    const r = await postDate({ pregnancy_id: pid, schedule_id: 'cs_013', date: val });
    const dvm = await datesNow();
    check(`T10b 非法 date ${label} 被拒 code:1001 且不落库`,
      !!r.json && r.json.code === 1001 && typeof r.json.message === 'string' && dvm.cs_013 === '2026-09-01',
      `code=${r.json && r.json.code} message=${r.json && r.json.message} cs_013=${JSON.stringify(dvm.cs_013)}`);
  }

  // T10c 非字符串 date（对象 / 数组 / 数字 / 布尔）→ 统统 code:1001 + 带中文 message，不落库
  const nsBad = [];
  const nsDetail = [];
  for (const [label, val] of [['对象', { a: 1 }], ['数组', [2026, 9, 1]], ['数字', 20260901], ['布尔', true]]) {
    const r = await postDate({ pregnancy_id: pid, schedule_id: 'cs_014', date: val });
    const okOne = !!r.json && r.json.code === 1001 && typeof r.json.message === 'string' && r.json.message.length > 0;
    if (!okOne) nsBad.push(label);
    nsDetail.push(`${label}:code=${r.json && r.json.code},hasMsg=${!!(r.json && typeof r.json.message === 'string')}`);
  }
  const dv1 = await datesNow();
  check('T10c 非字符串 date（对象 / 数组 / 数字 / 布尔）统统 code:1001 + 带中文 message，不落库',
    nsBad.length === 0 && dv1.cs_014 === undefined,
    nsDetail.join(' | ') + ` cs_014=${JSON.stringify(dv1.cs_014)}`);

  // T10d schedule_id 不在当前排期表 → code:1001「产检项目不存在」，不写孤儿行
  const badSid = await postDate({ pregnancy_id: pid, schedule_id: 'no_such_item', date: '2026-09-02' });
  const dv2 = await datesNow();
  check('T10d schedule_id 不在当前排期表 → code:1001 产检项目不存在（不写孤儿行）',
    !!badSid.json && badSid.json.code === 1001
    && /产检项目不存在/.test(String(badSid.json.message || '')) && dv2.no_such_item === undefined,
    `code=${badSid.json && badSid.json.code} message=${String(badSid.json && badSid.json.message).slice(0, 60)} 孤儿行=${JSON.stringify(dv2.no_such_item)}`);

  // T10e schedule_id 5000 字符 → code:1001，报错不把 5000 字符回显
  const longSidKey = 'x'.repeat(5000);
  const longSid = await postDate({ pregnancy_id: pid, schedule_id: longSidKey, date: '2026-09-03' });
  const dv3 = await datesNow();
  check('T10e schedule_id 传 5000 字符 → code:1001，且 message 不回显 5000 字符、不落库',
    !!longSid.json && longSid.json.code === 1001
    && String(longSid.json.message || '').length <= 80 && dv3[longSidKey] === undefined,
    `code=${longSid.json && longSid.json.code} message.length=${String(longSid.json && longSid.json.message || '').length} 落库=${dv3[longSidKey] !== undefined}`);

  // T10f pregnancy_id 不存在 → code:1001「孕期档案不存在」，不透出 SQLite 原文
  const ghost = await postDate({ pregnancy_id: 'no-such-pregnancy-p3-73', schedule_id: 'cs_013', date: '2026-09-04' });
  check('T10f pregnancy_id 不存在 → code:1001「孕期档案不存在」，不透出 SQLite 原文 FOREIGN KEY constraint failed',
    !!ghost.json && ghost.json.code === 1001 && ghost.json.message === '孕期档案不存在',
    `code=${ghost.json && ghost.json.code} message=${ghost.json && ghost.json.message}`);

  // T10g pregnancy_id 非字符串（数组）→ code:1001，不透出 SQLite 原文
  const arrPid = await postDate({ pregnancy_id: ['x'], schedule_id: 'cs_013', date: '2026-09-05' });
  check('T10g pregnancy_id 非字符串（数组）→ code:1001，不透出 SQLite 原文',
    !!arrPid.json && arrPid.json.code === 1001 && !/FOREIGN KEY|constraint/i.test(String(arrPid.json.message || '')),
    `code=${arrPid.json && arrPid.json.code} message=${arrPid.json && arrPid.json.message}`);

  // T10h 以上非法尝试一条都没进库：dates 只剩前面合法写入的 cs_012 / cs_013
  const dvF = await datesNow();
  const keysF = Object.keys(dvF).sort();
  check('T10h 非法尝试一条都没进库：dates 只剩合法项 cs_012 / cs_013',
    JSON.stringify(keysF) === JSON.stringify(['cs_012', 'cs_013'])
    && dvF.cs_012 === '2026-08-01' && dvF.cs_013 === '2026-09-01',
    JSON.stringify(dvF).slice(0, 200));

// ---------- T11 其余入口错误口径（P3-75） ----------
  // 修前实测（真 server）：PUT /checkup-schedule/cs_004/complete?pregnancy_id=<不存在> →
  //   HTTP 500、message="插入失败: FOREIGN KEY constraint failed"（SQLite 原文直接回给前端）；
  //   同文件 5 处 catch / 写失败分支仍是 message: error.message / '更新失败: ' + updateErr.message /
  //   '插入失败: ' + insertErr.message / '服务器内部错误' 兜底。
  const noPregPut = await req('PUT', '/api/v1/checkup-schedule/cs_013/complete?pregnancy_id=no-such-pregnancy-p3-75');
  const noPregMsg = String((noPregPut.json && noPregPut.json.message) || '');
  check('T11a PUT complete 的 pregnancy_id 不存在 → code:1001「孕期档案不存在」，不再回 HTTP 500 + SQLite 原文 FOREIGN KEY constraint failed',
    !!noPregPut.json && noPregPut.json.code === 1001 && noPregMsg === '孕期档案不存在'
    && !/FOREIGN KEY|constraint failed/i.test(noPregMsg),
    `HTTP ${noPregPut.status} code=${noPregPut.json && noPregPut.json.code} message=${noPregMsg}`);

  // T11b 回归：合法 pregnancy_id + 合法条目仍能标记完成并撤销（cs_014，用后即撤，不影响 T10 的 dates 断言）
  const put14 = await req('PUT', '/api/v1/checkup-schedule/cs_014/complete?pregnancy_id=' + encodeURIComponent(pid));
  const del14 = await req('DELETE', '/api/v1/checkup-schedule/cs_014/complete?pregnancy_id=' + encodeURIComponent(pid));
  check('T11b 回归：合法 PUT complete → code:0 且回 checkup_id，随后 DELETE 撤销 → code:0',
    !!put14.json && put14.json.code === 0 && !!(put14.json.data && put14.json.data.checkup_id)
    && !!del14.json && del14.json.code === 0,
    `PUT code=${put14.json && put14.json.code} id=${put14.json && put14.json.data && put14.json.data.checkup_id} / DELETE code=${del14.json && del14.json.code}`);

  // T11c 源码静态：本文件所有响应的 message 都不再拼 error.message / *Err.message 原文
  const checkupRouteSrc = fs.readFileSync(path.join(NODE_DIR, 'routes/checkup-schedule.js'), 'utf8');
  const rawMsgHits = checkupRouteSrc.split('\n')
    .filter((l) => /message\s*:/.test(l) && !/logger\./.test(l) && /\.message\b/.test(l));
  check('T11c 源码静态：checkup-schedule.js 响应 message 不再拼 error.message / updateErr.message / insertErr.message 原文',
    rawMsgHits.length === 0,
    rawMsgHits.slice(0, 3).map((l) => l.trim().slice(0, 90)).join(' | ') || '0 处');
  const logErrCount = (checkupRouteSrc.match(/logger\.error\(/g) || []).length;
  check('T11d 源码静态：写失败 / catch 仍 logger.error 留痕（不是靠吞异常换来的干净文案）',
    logErrCount >= 6,
    `logger.error 出现 ${logErrCount} 次`);

  // ---------- 收尾 ----------
  const pass = results.filter(r => r.pass).length;
  const fail = results.length - pass;
  console.log('\n================ 结果 ================');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  || ${r.detail}`);
  console.log(`\n通过 ${pass} / ${results.length}，失败 ${fail}`);
  cleanup();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常:', e); process.exit(3); });
