#!/usr/bin/env node
/**
 * 一次性归正：按记录自述（周数 / 类型）重排 notes 里的 `[cs_00X]` 标记。
 *
 * 背景（F4，2026-12-10）：排期从 16 条校正为 15 条后序号前移，真机 4 条记录里的 tag 指到了邻居。
 * 新代码已经不认这种陈旧 tag（`checkup-identity.tagIsFresh`），但库里那 4 条仍是错的字面值 ——
 * 谁下次打开数据库看一眼，都会以为「8 周的记录属于 cs_002」。所以做一次**只改 tag、不改别的字段**的归正。
 *
 * 判据（与 services/checkup-identity.js 同一把尺子）：
 *   1) 记录自述的孕周落在原 tag 条目的区间（±1 周）内 → 不算错位，跳过；
 *   2) 否则在排期里找「周区间包含该孕周」的条目，**必须唯一命中**才算候选；
 *   3) 候选还要过 tagIsFresh（周数或类型至少一条对得上），否则放弃（不猜）。
 *   4) 一个都定不下来 → 打印 MANUAL，人工看，绝不乱改。
 *
 * 用法（在 NAS 上跑，应用需在运行）：
 *   node fix_checkup_tags.js <pregnancy_id>            # 只打印计划（dry-run）
 *   node fix_checkup_tags.js <pregnancy_id> --apply    # 真写，写前先打印同样一份计划
 *
 * 前置：先做一次备份（POST /api/v1/backup）。改完请复跑 round_check.sh。
 */
const fs = require('fs');
const path = require('path');
const http = require('http');

const SOCK = process.env.PJ_SOCK || '/vol1/@appcenter/pregnancyjournal/app.sock';
const APP = process.env.PJ_APP || '/vol1/@appcenter/pregnancyjournal';
const schedulePath = path.join(APP, 'server/node/data/checkup_schedule.json');

let identity;
try {
  identity = require(path.join(APP, 'server/node/services/checkup-identity.js'));
} catch (e) {
  console.error('读不到 services/checkup-identity.js：' + e.message);
  process.exit(2);
}

const argv = process.argv.slice(2);
const pid = argv[0];
const APPLY = argv.includes('--apply');
if (!pid || pid.startsWith('--')) {
  console.error('用法：node fix_checkup_tags.js <pregnancy_id> [--apply]');
  process.exit(2);
}

function api(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const req = http.request({
      socketPath: SOCK,
      path: urlPath,
      method,
      headers: {
        'X-Trim-Userid': '1000',
        'X-Trim-Isadmin': 'true',
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
      },
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: data.slice(0, 400) });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function nameMatch(row, item) {
  const rowCore = identity.coreName(row.checkup_type);
  const itemCore = identity.coreName(item.name);
  if (rowCore.length < 2 || itemCore.length < 2) return false;
  return rowCore.includes(itemCore) || itemCore.includes(rowCore);
}

function weekIn(recordWeek, item) {
  const w = Number(recordWeek);
  if (!Number.isFinite(w)) return null;
  const s = Number(item.week_start);
  if (!Number.isFinite(s)) return null;
  const e = Number(item.week_end) || s;
  return w >= s - identity.WEEK_TOLERANCE && w <= e + identity.WEEK_TOLERANCE;
}

(async () => {
  const schedule = JSON.parse(fs.readFileSync(schedulePath, 'utf8'));
  const byId = {};
  for (const it of schedule) byId[it.id] = it;

  const r = await api('GET', '/api/v1/checkups?pregnancy_id=' + encodeURIComponent(pid) + '&page=1&page_size=200');
  if (!r.json || r.json.code !== 0) {
    console.error('读产检记录失败：' + r.raw);
    process.exit(2);
  }
  const rows = (r.json.data && (r.json.data.list || r.json.data.items)) || [];

  const plan = [];
  const manual = [];
  for (const row of rows) {
    const tags = identity.tagIdsOf(row.notes);
    if (!tags.length) continue;
    for (const tag of tags) {
      const item = byId[tag];
      if (!item) { manual.push({ row, tag, why: '排期里没有这个 id' }); continue; }
      if (weekIn(row.gestational_week, item) !== false) {
        // 周数在区间内或无从判断 → 不算错位
        if (identity.tagIsFresh(row, item)) continue;
        manual.push({ row, tag, why: '周区间说不通但类型也说不通，不猜' });
        continue;
      }
      // 周数不在原条目的区间 → 找唯一命中；周数命中多个时，再按类型收窄一次
      let cands = schedule.filter(s => weekIn(row.gestational_week, s) === true);
      if (cands.length > 1) {
        const byName = cands.filter(s => nameMatch(row, s));
        if (byName.length === 1) cands = byName;
      }
      if (cands.length !== 1) {
        manual.push({ row, tag, why: `周 ${row.gestational_week} 命中 ${cands.length} 个条目，不唯一` });
        continue;
      }
      const target = cands[0];
      if (!identity.tagIsFresh(row, target)) {
        manual.push({ row, tag, why: `候选 ${target.id} 连自述都对不上` });
        continue;
      }
      plan.push({
        id: row.id, week: row.gestational_week, type: row.checkup_type,
        from: tag, to: target.id, targetName: target.name,
        newNotes: String(row.notes).split('[' + tag + ']').join('[' + target.id + ']'),
      });
    }
  }

  console.log(`记录 ${rows.length} 条，带标记的 ${rows.filter(x => identity.tagIdsOf(x.notes).length).length} 条`);
  console.log(plan.length ? '=== 计划归正 ===' : '=== 计划归正（空） ===');
  for (const p of plan) {
    console.log(`  ${p.id}  week=${p.week} type=${p.type}  [${p.from}] → [${p.to}]（${p.targetName}）`);
  }
  if (manual.length) {
    console.log('=== 不猜，留人工（MANUAL） ===');
    for (const m of manual) console.log(`  ${m.row.id} week=${m.row.gestational_week} tag=[${m.tag}] : ${m.why}`);
  }

  if (!APPLY) {
    console.log('\n（dry-run，未写库。加 --apply 才真改）');
    return;
  }
  if (!plan.length) { console.log('无需要改的，跳过写库'); return; }

  let ok = 0;
  for (const p of plan) {
    const w = await api('PUT', '/api/v1/checkups/' + encodeURIComponent(p.id), { notes: p.newNotes });
    const done = !!w.json && w.json.code === 0;
    if (done) ok++;
    console.log(`${done ? 'OK  ' : 'FAIL'} 写回 ${p.id} → [${p.to}]${done ? '' : ' :: ' + w.raw}`);
  }
  console.log(`\n写回成功 ${ok}/${plan.length}`);
  process.exit(ok === plan.length ? 0 : 1);
})().catch(e => { console.error('脚本异常：' + e.message); process.exit(3); });
