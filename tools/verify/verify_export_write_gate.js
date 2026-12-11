/**
 * 导出落点「写权限闸」的判定（app/server/node/services/export-write-gate.js）
 *
 * 【守什么】官方 FAQ 要求「只接受 /vol* 下的绝对路径，**再限制到应用已获授权、
 *   且当前用户有权访问的目录**」。本应用前半条由 `_exportAllowedRoots()` 把关，
 *   后半条由这个纯函数把关：落点若是**只靠整卷兜底**进来的，还要问一次
 *   open API「当前登录 uid 能不能写」。
 *
 * 真机才有的 open API 在本机永远不可用 ⇒ 这条分支如果写在路由里就永远测不到，
 * 所以抽成了纯函数。这里覆盖它的三条分支 + 两个最容易写错的退化：
 *   ① 明文授权内（explicit）即使 ACL 说不也不能拒 —— 否则用户已授权却被挡；
 *   ② 查不到（aclRow=null）必须**放行** —— 否则非 fnOS / socket 不通时整个导出废掉；
 *   ③ 只有明确 writable=false 才拒。
 * 外加 nearestExisting（对尚不存在的目标目录查 ACL 时要落到父目录）。
 *
 * 用法：node tools/verify/verify_export_write_gate.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const E = require('./_env');
const REPO = E.REPO;
const MOD = path.join(REPO, 'app/server/node/services/export-write-gate.js');
const ROUTE = path.join(REPO, 'app/server/node/routes/export.js');

let pass = 0, fail = 0;
const ok = (name, cond, detail) => {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail !== undefined ? ' —— ' + JSON.stringify(detail) : ''}`); }
};

const { decideWriteGate, nearestExisting } = require(MOD);

// ---------------- 判定三分支 ----------------
console.log('— 判定：明确授权 / 查不到 / 明确不可写 —');
{
  const r = decideWriteGate({ explicit: true, aclRow: { writable: false } });
  ok('① 落在授权目录内 ⇒ 放行（即使 ACL 说不可写）', r.allow === true && r.reason === 'explicit', r);

  const r2 = decideWriteGate({ explicit: false, aclRow: null });
  ok('② 开放 API 不可用（查不到）⇒ 放行（降级，不挡正常导出）', r2.allow === true && r2.reason === 'degraded', r2);

  const r3 = decideWriteGate({ explicit: false, aclRow: { writable: false } });
  ok('③ 明确不可写 ⇒ 拒绝', r3.allow === false && r3.reason === 'denied', r3);

  const r4 = decideWriteGate({ explicit: false, aclRow: { writable: true } });
  ok('④ 明确可写 ⇒ 放行', r4.allow === true && r4.reason === 'writable', r4);

  // writable 缺失（老版本 open API / 字段变了）不能被当成 true
  const r5 = decideWriteGate({ explicit: false, aclRow: {} });
  ok('⑤ aclRow 存在但没给 writable ⇒ 拒绝（宁严勿松，别把缺字段当可写）', r5.allow === false, r5);

  // 入参是 undefined/null 时不能抛
  let threw = false;
  try { decideWriteGate(); decideWriteGate(null); } catch (e) { threw = true; }
  ok('⑥ 空入参不抛（路由里 req.state 可能没有 user_id）', !threw);
}

// ---------------- 反例：把降级改成拒绝会被抓住 ----------------
console.log('\n— 反例：把「查不到」当「不可写」 —');
{
  // 与实现相反的一份判定（旧思路：查不到就拒），用来证明上面的断言不是恒真
  const naive = (input) => {
    const { aclRow } = input || {};
    return !!(aclRow && aclRow.writable === true);
  };
  ok('[反例] 朴素实现会把「开放 API 不可用」判成拒绝（这就是要守的退化）',
    naive({ explicit: false, aclRow: null }) === false);
  ok('[反例] 朴素实现也会误拒「已授权但 ACL 查不到」的目录',
    naive({ explicit: true, aclRow: null }) === false);
}

// ---------------- nearestExisting ----------------
console.log('\n— 不存在的目标目录：要落到最近的已存在祖先 —');
{
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-gate-'));
  const existing = path.join(base, 'vol1');
  fs.mkdirSync(existing, { recursive: true });
  const deep = path.join(existing, 'mine', 'backup_2026');

  ok('目标不存在 ⇒ 返回最近的已存在祖先', nearestExisting(deep) === existing, {
    got: nearestExisting(deep), want: existing,
  });
  ok('目标本身存在 ⇒ 原样返回', nearestExisting(existing) === existing);
  ok('深层不存在的多级路径不会返回自身', nearestExisting(deep) !== path.resolve(deep));

  // 反例：拿整条不存在路径去问 ACL（旧写法）会得到父目录以外的答案
  ok('[反例] 直接用不存在的路径本身 ⇒ 与祖先不同（说明这一步确实必要）',
    path.resolve(deep) !== existing);

  fs.rmSync(base, { recursive: true, force: true });
}

// ---------------- 接线：路由真的用了这个判定 ----------------
console.log('\n— 接线：POST /backup 真的走这道闸 —');
{
  const src = fs.readFileSync(ROUTE, 'utf8');
  ok('export.js 引入了 write-gate', /require\('\.\.\/services\/export-write-gate'\)/.test(src));
  ok('备份落点在「整卷兜底」时要过 decideWriteGate',
    /_backupSearchRoots\(\)[\s\S]{0,600}decideWriteGate/.test(src));
  ok('查 ACL 用的是「最近已存在祖先」而不是目标本身',
    /writeGate\.nearestExisting\(backupBase\)/.test(src));
  ok('拒绝时仍走 code 1003 + 人话引导（不带绝对路径）',
    /code: 1003[\s\S]{0,300}没有写权限/.test(src));
  ok('ACL 调用本身失败要降级（catch 成 null），不能 500',
    /checkUserACL\(uid, \[probeRoot\]\)\.catch\(\(\) => null\)/.test(src));
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;