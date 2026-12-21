#!/usr/bin/env node
/**
 * device-guard 直接单测 —— 失败限流 / 临时封禁的「时间维度」与「容量」语义
 *
 * 【为什么还要一套直接单测】
 * `verify_sync_merge.js` 已用真进程 + 真 HTTP 验过主干：连续 8 次伪造令牌 → 429、
 * 封禁期内正确令牌也进不来、别的来源不受牵连、中途成功一次会重新计数、stats 摘要、
 * 审计落 guard_block。但 HTTP 层**动不了时钟**，下面这些只有把模块本身拉出来才能验：
 *   · 封禁 15 分钟后自动解封（blockedRemain 归零、stats.blocked_now 归零、blocked_total 保留）；
 *   · 5 分钟滑动窗口（窗口外的旧失败不累计；恰好满 5 分钟的旧失败按过期算）；
 *   · 封禁期满后重新从 0 计数（不能在解封后的第一次失败就立刻再封 15 分钟）；
 *   · 封禁期内重复 fail 不重复计 blocked_total、不延长封禁、不刷 guard_block 审计；
 *   · 最多跟踪 MAX_TRACKED 个来源，超了淘汰最久没动静的（防 Map 泄漏；被淘汰的重新从 0 数）；
 *   · stats.recent_blocks 按剩余时间降序只露前 3 条；
 *   · succeed 清失败计数但不清封禁（封禁期内本来也走不到认证成功）；
 *   · 空 / 缺省 IP 归并到同一个 'unknown' 桶。
 *
 * 【不落真数据目录】
 * 触发封禁时 device-guard 会惰性 require('./device-audit') 写 audit-device.log，落点取
 * config.DATA_DIR。所以本套件在 require 被测模块**之前**把 DATA_DIR / STORAGE_DIR 指到临时目录，
 * 跑完删掉；断言审计里那条 guard_block 的 ip/kind 也在临时目录里读，不碰仓库 data/。
 *
 * 用法：node tools/verify/verify_device_guard.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ENV = require('./_env');
const SERVER_DIR = ENV.SERVER_DIR || path.resolve(__dirname, '..', '..', 'app', 'server', 'node');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else {
    fail++;
    const d = detail === undefined ? '' : ' —— ' + (typeof detail === 'string' ? detail : JSON.stringify(detail));
    console.log(`  ✗ ${name}${d}`);
  }
}

const TMP_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-device-guard-'));
process.env.DATA_DIR = TMP_DATA;
process.env.STORAGE_DIR = TMP_DATA;

let guard = null;
let clock = 0;
const T0 = 1_700_000_000_000;

try {
  guard = require(path.join(SERVER_DIR, 'services', 'device-guard.js'));
  guard._setNow(() => clock);
  clock = T0;

  // ---- A. 常量口径 ----
  console.log('\nA. 常量口径');
  ok('FAIL_LIMIT=8 / WINDOW_MS=5min / BLOCK_MS=15min / MAX_TRACKED=500',
    guard.FAIL_LIMIT === 8
    && guard.WINDOW_MS === 5 * 60 * 1000
    && guard.BLOCK_MS === 15 * 60 * 1000
    && guard.MAX_TRACKED === 500,
    { FAIL_LIMIT: guard.FAIL_LIMIT, WINDOW_MS: guard.WINDOW_MS, BLOCK_MS: guard.BLOCK_MS, MAX_TRACKED: guard.MAX_TRACKED });

  // ---- B. 计数 → 封禁 → 到期解封 ----
  console.log('\nB. 计数 → 封禁 → 到期解封');
  guard.reset();
  clock = T0;
  const first7 = [];
  for (let i = 0; i < 7; i++) first7.push(guard.fail('10.0.0.1', 'bad-token'));
  ok('前 7 次失败不封禁', first7.every((r) => r && r.blocked === false), first7);
  ok('前 7 次后 blockedRemain 为 0', guard.blockedRemain('10.0.0.1') === 0, guard.blockedRemain('10.0.0.1'));

  const eighth = guard.fail('10.0.0.1', 'bad-token');
  ok('第 8 次失败触发封禁（blocked:true 且 retryAfterMs=BLOCK_MS）',
    eighth.blocked === true && eighth.retryAfterMs === guard.BLOCK_MS, eighth);
  ok('封禁后 blockedRemain=BLOCK_MS', guard.blockedRemain('10.0.0.1') === guard.BLOCK_MS, guard.blockedRemain('10.0.0.1'));

  const during = guard.fail('10.0.0.1', 'bad-token');
  ok('封禁期内再 fail 不返回 blocked:true（不重复记一次封禁）', during.blocked === false, during);
  ok('封禁期内再 fail 不延长封禁', guard.blockedRemain('10.0.0.1') === guard.BLOCK_MS, guard.blockedRemain('10.0.0.1'));
  ok('blocked_total 仍为 1', guard.stats().blocked_total === 1, guard.stats());

  const auditFile = path.join(TMP_DATA, 'audit-device.log');
  let auditRows = [];
  try {
    auditRows = fs.readFileSync(auditFile, 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch (e) { return null; } }).filter(Boolean);
  } catch (e) { /* 没写出来就是空数组，下面断言会红 */ }
  const guardRows = auditRows.filter((r) => r.action === 'guard_block');
  ok('审计落盘 guard_block 仅 1 条且带 ip/kind（封禁期内重复 fail 不刷审计）',
    guardRows.length === 1 && guardRows[0].ip === '10.0.0.1' && guardRows[0].kind === 'bad-token', guardRows);

  clock = T0 + guard.BLOCK_MS - 1;
  ok('到期前 1ms 仍在封禁', guard.blockedRemain('10.0.0.1') === 1, guard.blockedRemain('10.0.0.1'));
  clock = T0 + guard.BLOCK_MS;
  ok('到期瞬间 blockedRemain 归零', guard.blockedRemain('10.0.0.1') === 0, guard.blockedRemain('10.0.0.1'));
  const stExpired = guard.stats();
  ok('到期后 stats.blocked_now=0 且 blocked_total 保留 1',
    stExpired.blocked_now === 0 && stExpired.blocked_total === 1, stExpired);

  const reCount = [];
  for (let i = 0; i < 7; i++) reCount.push(guard.fail('10.0.0.1', 'bad-token'));
  ok('解封后重新从 0 计数：再来 7 次不封禁（封禁期内那次 fail 已随窗口过期）',
    reCount.every((r) => r.blocked === false) && guard.blockedRemain('10.0.0.1') === 0, reCount.map((r) => r.blocked));
  const reCount8 = guard.fail('10.0.0.1', 'bad-token');
  ok('解封后再满 8 次再次封禁，blocked_total=2',
    reCount8.blocked === true && guard.stats().blocked_total === 2,
    { reCount8, total: guard.stats().blocked_total });

  // ---- C. 5 分钟滑动窗口 ----
  console.log('\nC. 5 分钟滑动窗口');
  guard.reset();
  clock = T0;
  for (let i = 0; i < 4; i++) guard.fail('10.0.0.2', 'bad-token');
  clock = T0 + guard.WINDOW_MS + 60 * 1000;
  const w1 = [];
  for (let i = 0; i < 4; i++) w1.push(guard.fail('10.0.0.2', 'bad-token'));
  ok('窗口外的旧失败不累计：隔 6 分钟后 4 + 4 次不封禁',
    w1.every((r) => !r.blocked) && guard.blockedRemain('10.0.0.2') === 0, w1.map((r) => r.blocked));
  for (let i = 0; i < 3; i++) guard.fail('10.0.0.2', 'bad-token');
  ok('窗口内累计 7 次仍不封禁', guard.blockedRemain('10.0.0.2') === 0, guard.blockedRemain('10.0.0.2'));
  const w8 = guard.fail('10.0.0.2', 'bad-token');
  ok('窗口内第 8 次封禁', w8.blocked === true, w8);

  guard.reset();
  clock = T0;
  guard.fail('10.0.0.3', 'bad-token');
  clock = T0 + guard.WINDOW_MS;
  const bnd = [];
  for (let i = 0; i < 7; i++) bnd.push(guard.fail('10.0.0.3', 'bad-token'));
  ok('恰好满 5 分钟的旧失败按过期算（判据是 < 窗口）：之后 7 次不封禁',
    bnd.every((r) => !r.blocked) && guard.blockedRemain('10.0.0.3') === 0, bnd.map((r) => r.blocked));

  // ---- D. succeed：清失败计数，不清封禁 ----
  console.log('\nD. succeed 语义');
  guard.reset();
  clock = T0;
  for (let i = 0; i < 5; i++) guard.fail('10.0.0.4', 'bad-token');
  guard.succeed('10.0.0.4');
  const s5 = [];
  for (let i = 0; i < 5; i++) s5.push(guard.fail('10.0.0.4', 'bad-token'));
  ok('成功一次清掉失败计数：5 次 → succeed → 5 次不封禁',
    s5.every((r) => !r.blocked) && guard.blockedRemain('10.0.0.4') === 0, s5.map((r) => r.blocked));
  for (let i = 0; i < 2; i++) guard.fail('10.0.0.4', 'bad-token');
  ok('清零后再来 2 次（累计 7）仍不封禁', guard.blockedRemain('10.0.0.4') === 0, guard.blockedRemain('10.0.0.4'));
  const s8 = guard.fail('10.0.0.4', 'bad-token');
  ok('清零后凑满 8 次才封禁', s8.blocked === true, s8);
  guard.succeed('10.0.0.4');
  ok('封禁期内 succeed 不解封（封禁是 IP 级闸门）',
    guard.blockedRemain('10.0.0.4') === guard.BLOCK_MS, guard.blockedRemain('10.0.0.4'));
  let unknownThrew = false;
  try { guard.succeed('192.0.2.99'); } catch (e) { unknownThrew = true; }
  ok('对没见过的来源 succeed 不抛错', !unknownThrew);

  // ---- E. stats 摘要 ----
  console.log('\nE. stats 摘要');
  guard.reset();
  const empty = guard.stats();
  ok('空表 stats 全 0 且 recent_blocks 为空',
    empty.blocked_now === 0 && empty.failing_now === 0 && empty.blocked_total === 0
    && Array.isArray(empty.recent_blocks) && empty.recent_blocks.length === 0, empty);

  clock = T0;
  guard.fail('10.0.2.1', 'bad-token');
  guard.fail('10.0.2.1', 'bad-token');
  guard.fail('10.0.2.2', 'bad-token');
  const f2 = guard.stats();
  ok('failing_now 按来源数算（2 个来源在失败窗口内）', f2.failing_now === 2 && f2.blocked_now === 0, f2);
  for (let i = 0; i < 8; i++) guard.fail('10.0.2.3', 'bad-token');
  const f3 = guard.stats();
  ok('被封来源不算进 failing_now（failing_now=2, blocked_now=1）',
    f3.failing_now === 2 && f3.blocked_now === 1, f3);

  guard.reset();
  clock = T0;
  const ips = ['10.0.1.1', '10.0.1.2', '10.0.1.3', '10.0.1.4', '10.0.1.5'];
  for (let i = 0; i < ips.length; i++) {
    clock = T0 + i * 60 * 1000;
    for (let j = 0; j < 8; j++) guard.fail(ips[i], 'bad-token');
  }
  clock = T0 + 4 * 60 * 1000;
  const st = guard.stats();
  ok('stats 计数：blocked_now=5 / blocked_total=5', st.blocked_now === 5 && st.blocked_total === 5, st);
  ok('recent_blocks 只露 3 条', Array.isArray(st.recent_blocks) && st.recent_blocks.length === 3, st.recent_blocks);
  ok('recent_blocks 按剩余时间降序（后封的排前：5 → 4 → 3）',
    st.recent_blocks.length === 3
    && st.recent_blocks[0].ip === ips[4]
    && st.recent_blocks[1].ip === ips[3]
    && st.recent_blocks[2].ip === ips[2], st.recent_blocks);
  ok('recent_blocks.retry_after_s 递减且 > 0（900 / 840 / 780）',
    st.recent_blocks.length === 3
    && st.recent_blocks[0].retry_after_s === 900
    && st.recent_blocks[1].retry_after_s === 840
    && st.recent_blocks[2].retry_after_s === 780, st.recent_blocks);

  // ---- F. 来源 IP 归一 ----
  console.log('\nF. 来源 IP 归一');
  guard.reset();
  clock = T0;
  for (let i = 0; i < 8; i++) guard.fail(i % 2 ? '' : null, 'missing-token');
  ok('空 / null 来源归并到同一个 unknown 桶，满 8 次封禁',
    guard.blockedRemain('unknown') === guard.BLOCK_MS
    && guard.blockedRemain('   ') === guard.BLOCK_MS
    && guard.blockedRemain(null) === guard.BLOCK_MS,
    { unknown: guard.blockedRemain('unknown'), blank: guard.blockedRemain('   '), nul: guard.blockedRemain(null) });

  // ---- G. 容量上限：淘汰最久没动静的来源 ----
  console.log('\nG. 容量上限 MAX_TRACKED');
  guard.reset();
  clock = T0;
  const N = guard.MAX_TRACKED + 20;
  for (let i = 0; i < N; i++) {
    clock = T0 + i;
    guard.fail('stub-' + i, 'bad-token');
  }
  clock = T0 + N;
  const stMax = guard.stats();
  ok('灌 ' + N + ' 个来源后只跟踪 ' + guard.MAX_TRACKED + ' 个（failing_now=' + guard.MAX_TRACKED + '）',
    stMax.failing_now === guard.MAX_TRACKED, stMax.failing_now);
  for (let i = 0; i < 7; i++) guard.fail('stub-0', 'bad-token');
  ok('被淘汰来源（stub-0）重新出现从 0 计数：7 次不封禁',
    guard.blockedRemain('stub-0') === 0, guard.blockedRemain('stub-0'));
  const max8 = guard.fail('stub-0', 'bad-token');
  ok('重新出现后第 8 次才封禁', max8.blocked === true, max8);

  // ---- H. reset 全清 ----
  console.log('\nH. reset 全清');
  guard.reset();
  const afterReset = guard.stats();
  ok('reset 清空全部来源状态（含封禁与累计）',
    guard.blockedRemain('stub-0') === 0
    && afterReset.blocked_now === 0 && afterReset.failing_now === 0 && afterReset.blocked_total === 0,
    afterReset);
} catch (e) {
  fail++;
  console.log('  ✗ 异常: ' + (e && e.stack || e));
} finally {
  try { if (guard) { guard._setNow(() => Date.now()); guard.reset(); } } catch (e) { /* ignore */ }
  try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); } catch (e) { /* ignore */ }
}

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
process.exit(fail ? 1 : 0);