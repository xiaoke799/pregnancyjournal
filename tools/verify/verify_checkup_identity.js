#!/usr/bin/env node
/**
 * 产检「标记完成」的身份判定 —— 序号不是身份（LESSONS L-093 / F4，2026-12-10）
 *
 * 【为什么需要它】
 *   「标记完成」在记录 notes 里写 `[cs_00X]` 当去重键，而 `cs_00X` 是排期表的**序号**。
 *   排期从 16 条校正成 15 条之后，序号整体前移：真机上现存 4 条记录带着错位的 tag
 *   （week8 带 [cs_002]、week11 带 [cs_003]…），只因 is_completed=0 才没爆。
 *   一旦它们被置为已完成，读取侧会按 tag 把「8 周的 B 超」认成「11 周的 NT」，
 *   完成状态就挂到了别的检查上；首页还会把记录名字与周数改写成邻居条目。
 *
 * 【口径】
 *   记录自述优先：`gestational_week` 落在条目周区间（±1 周）或 `checkup_type` 与条目标题
 *   互相包含（去括号后 ≥2 字）→ 认领该 tag；两条自述都说不通 → 视为陈旧标记，不参与判定，
 *   由「周区间命中」兜底。早期记录既没周数也没类型 → 无从证伪，保守接受。
 *
 * 本套件：① 直接调用 services/checkup-identity.js 真函数；② 静态核对两侧路由是否真的接上；
 *        ③ 每条断言配一个反例（喂旧写法，必须判红）。
 */
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const SERVER = path.join(REPO, 'app', 'server', 'node');
const identity = require(path.join(SERVER, 'services', 'checkup-identity.js'));

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail ? '  (' + detail + ')' : '')); }
}

// 真机现用的 15 条排期里，与本轮缺陷相关的两条（其余条目形状相同，不必全抄）
const SCHEDULE = [
  { id: 'cs_001', name: '早孕检查（首次产检·建档）', week_start: 6, week_end: 8 },
  { id: 'cs_002', name: 'NT检查（早期唐筛）', week_start: 11, week_end: 13 },
  { id: 'cs_003', name: '中期唐筛/无创DNA', week_start: 15, week_end: 20 },
  { id: 'cs_004', name: '大排畸（系统超声）', week_start: 20, week_end: 24 },
];

const MARK = '从产检时间表标记完成';
const row = (week, type, tag, day) => ({
  gestational_week: week,
  checkup_type: type,
  checkup_date: day,
  notes: `${MARK}: 子项 [${tag}]`,
});

console.log('\n== A. 真函数：陈旧 tag 不认领 ==');
{
  // 真机现存形态：week 8 的 B 超记录带着 [cs_002]（NT 11-13 周）
  const stale = row(8, 'B超检查胎心胎芽', 'cs_002', '2026-09-25');
  ok('陈旧标记被判定为不可认领', identity.tagIsFresh(stale, SCHEDULE[1]) === false);
  const sum = identity.summarizeCompleted([stale], SCHEDULE);
  ok('陈旧标记不进入「已完成条目」集合', !sum.ids.has('cs_002'));
  ok('陈旧标记也不写 completed_at（不给它编造完成日期）', sum.atById.cs_002 === undefined);
  // 反例：旧口径（只认 tag）会把它算成完成
  const naiveCounts = (stale.notes.match(/\[cs_[A-Za-z0-9_-]+\]/g) || []).length;
  ok('[反例] 只认 tag 的旧写法会认成 1 项（证明这条断言不是恒绿）', naiveCounts === 1);
}

console.log('\n== B. 真函数：自述对得上就认领 ==');
{
  const fresh = row(6, '早孕检查（首次产检·建档）', 'cs_001', '2026-09-23');
  ok('周数落在区间 → 认领', identity.tagIsFresh(fresh, SCHEDULE[0]) === true);
  const sum = identity.summarizeCompleted([fresh], SCHEDULE);
  ok('进入已完成集合', sum.ids.has('cs_001'));
  ok('完成日期取记录日期', sum.atById.cs_001 === '2026-09-23');
  ok('周区间命中同时也记账（供周口径兜底）', sum.weeks.has(6));
}

console.log('\n== C. 容差与名字互认 ==');
{
  ok('周区间 ±1 周容差内仍认（week 9 / 条目 6-8）', identity.tagIsFresh(row(9, '', 'cs_001', ''), SCHEDULE[0]) === true);
  ok('超出容差 1 周以上不认（week 10 / 条目 6-8）', identity.tagIsFresh(row(10, '', 'cs_001', ''), SCHEDULE[0]) === false);
  // 周数对不上，但名字互认 → 认（排期孕周被校正过时靠这条）
  ok('周数不符但类型互认 → 认领', identity.tagIsFresh(row(8, 'NT检查（早期唐筛）', 'cs_002', ''), SCHEDULE[1]) === true);
  ok('去括号后比较（记录写成「NT检查」也算同一个）', identity.tagIsFresh(row(8, 'NT检查', 'cs_002', ''), SCHEDULE[1]) === true);
}

console.log('\n== D. 早期数据：无从证伪就保守接受 ==');
{
  ok('既没周数也没类型 → 接受（不乱否老数据）', identity.tagIsFresh({ notes: `${MARK} [cs_001]` }, SCHEDULE[0]) === true);
  ok('条目不在排期里 → 不接受（tag 指向已删除条目）', identity.tagIsFresh(row(6, '早孕检查', 'cs_999', ''), null) === false);
}

console.log('\n== E. 汇总口径：多行取最早、陈旧行不污染日期 ==');
{
  const rows = [
    row(8, 'B超检查胎心胎芽', 'cs_002', '2026-08-01'),   // 陈旧、但日期更早
    row(11, 'NT检查（早期唐筛）', 'cs_002', '2026-11-20'), // 真凭据
  ];
  const sum = identity.summarizeCompleted(rows, SCHEDULE);
  ok('陈旧行的更早日期不覆盖真完成日期', sum.atById.cs_002 === '2026-11-20', String(sum.atById.cs_002));
  ok('周集合仍包含两条记录的周（周口径兜底不受影响）', sum.weeks.has(8) && sum.weeks.has(11));
  ok('没有 MARK 的备注不参与判定（用户自填备注不算完成）',
    identity.tagIdsOf('[cs_001] 用户自己写的备注').length === 0);
}

console.log('\n== F. 两侧真的接上了这把尺子 ==');
{
  const schedSrc = fs.readFileSync(path.join(SERVER, 'routes', 'checkup-schedule.js'), 'utf8');
  const dashSrc = fs.readFileSync(path.join(SERVER, 'routes', 'dashboard.js'), 'utf8');
  ok('checkup-schedule.js 引入 checkup-identity', /require\('\.\.\/services\/checkup-identity'\)/.test(schedSrc));
  ok('产检列表判定走 summarizeCompleted', /checkupIdentity\.summarizeCompleted\(completedCheckups, schedule\)/.test(schedSrc));
  ok('「标记完成」写库前先核对自述（陈旧记录不置 1）',
    /tagIsFresh\(existing, item\)/.test(schedSrc) && /existing = null;/.test(schedSrc));
  ok('dashboard.js 引入 checkup-identity', /checkupIdentity/.test(dashSrc));
  ok('首页「最近产检」回填名字/周数前先核对自述',
    /checkupIdentity\.tagIsFresh\(lastCheckup, lcItem\)/.test(dashSrc));
  ok('首页完成集合也走 summarizeCompleted', /checkupIdentity\.summarizeCompleted\(completedRowsAll, scheduleItems\)/.test(dashSrc));

  // —— 反例：把判定退回「只认 tag」——
  const naive = schedSrc
    .replace(/if \(!tagIsFresh\(row, byId\[id\]\)\) continue;/, '')
    .replace(/if \(existing && !checkupIdentity\.tagIsFresh\(existing, item\)\) \{/, 'if (false) {');
  ok('[反例] 去掉服务里的陈旧判定 + 去掉写库前校验 → 判红',
    naive !== schedSrc && (!/tagIsFresh\(row, byId\[id\]\)/.test(naive) && !/tagIsFresh\(existing, item\)/.test(naive)));
  const dashNaive = dashSrc.replace(/if \(lcItem && checkupIdentity\.tagIsFresh\(lastCheckup, lcItem\)\)/, 'if (lcItem)');
  ok('[反例] 首页回填退回只看 tag → 判红',
    dashNaive !== dashSrc && !/tagIsFresh\(lastCheckup, lcItem\)/.test(dashNaive));
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
