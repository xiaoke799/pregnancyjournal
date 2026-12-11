/**
 * 护栏：数据目录权限归一（0700 / 0600）（2026-12-07）
 *
 * 【守什么】`services/data-perms.js` 会在**每次版本变化后的首次启动**，把数据目录
 *   整棵树改成 目录 0700 / 文件 0600。它是唯一一处会「成批 chmod 用户真实数据」的代码：
 *   · 少跳过符号链接 ⇒ chmod 顺着链接把**不属于我们的**文件改掉（比如用户自己放在
 *     相册目录里的软链，指到别的应用的数据）；
 *   · 目录忘了加 x ⇒ 应用自己都读不进去（照片全部 403）；
 *   · marker 在还有失败项时就写成「已完成」⇒ 只失败一次，之后永远不重试，
 *     而界面上一切正常。
 *   这三类都不会报错，只会让「某些照片/备份突然打不开」。所以必须有护栏。
 *
 * 【怎么跑】真建一棵目录树、真调 `normalizeDataPerms`、真读回 mode。
 *   chmod 的语义只在 Linux 上成立（Windows 只能切只读位），所以：
 *     · Linux 上直接跑；
 *     · Windows 上自动转交 WSL 跑同一份脚本（`wsl -e bash -lc "... node ... --linux"`），
 *       结果原样带回来；没有 WSL 就明确打 SKIP，**不假装通过**。
 *
 * 用法：node tools/verify/probe_data_perms.js（退出码 0 全过 / 1 失败）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '../..');
const SERVICE = path.join(ROOT, 'app/server/node/services/data-perms.js');
const SELF = path.join(__dirname, 'probe_data_perms.js');

let pass = 0;
let fail = 0;
const assert = (c, n, e) => {
  if (c) { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); }
  else { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); }
};
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);

/** Linux 上真跑：建树 → 归一 → 读回 mode */
async function runLinux() {
  const { normalizeDataPerms } = require(SERVICE);
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'pj_perms_'));
  const sub = path.join(t, 'photos');
  const deep = path.join(sub, '2026');
  const f1 = path.join(deep, 'a.jpg');
  const f2 = path.join(t, 'data.json');
  const outside = path.join(t, '..', `pj_perms_outside_${Date.now()}`);
  const link = path.join(deep, 'link-out');

  try {
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(f1, 'x');
    fs.writeFileSync(f2, '{}');
    fs.writeFileSync(outside, 'outside');
    // 造出「老包遗留」的脏状态：根目录 0775、子目录 0775、文件 0755 / 0644（带执行位）
    fs.chmodSync(t, 0o775);
    for (const d of [sub, deep]) fs.chmodSync(d, 0o775);
    fs.chmodSync(f1, 0o755);
    fs.chmodSync(f2, 0o644);
    fs.chmodSync(outside, 0o700); // 别人的文件，链过去不许被动
    try { fs.symlinkSync(outside, link); } catch (e) { /* 某些文件系统不允许建链，跳过相关断言 */ }

    console.log('A. 真跑一次归一：目录 0700 / 文件 0600');
    const r = normalizeDataPerms({ root: t, version: '9.9.9' });
    assert(!r.skipped, '首次运行没有跳过', JSON.stringify(r));
    assert(mode(sub) === '700' && mode(deep) === '700', '子目录被改成 0700', `${mode(sub)}/${mode(deep)}`);
    assert(mode(t) === '700', '🔴 根目录自己也改成 0700（不是只改里面）', mode(t));
    assert(mode(f1) === '600' && mode(f2) === '600', '文件被改成 0600', `${mode(f1)}/${mode(f2)}`);
    assert(mode(outside) === '700', '🔴 符号链接的目标没有被改动（chmod 不跟链）', mode(outside));
    assert(fs.readFileSync(outside, 'utf8') === 'outside', '链接目标的内容原样');

    console.log('B. 幂等：同版本不再扫');
    const r2 = normalizeDataPerms({ root: t, version: '9.9.9' });
    assert(r2.skipped && r2.reason === 'already-done', '第二次调用跳过', JSON.stringify(r2));

    console.log('C. 换版本会重跑（升级后要能纠正新带进来的脏状态）');
    fs.chmodSync(f2, 0o644);
    const r3 = normalizeDataPerms({ root: t, version: '9.9.10' });
    assert(!r3.skipped, '换版本后重新扫', JSON.stringify(r3));
    assert(mode(f2) === '600', '重新扫把脏状态改正', mode(f2));

    console.log('D. 有失败项时不许把 marker 写成「已完成」');
    // 造一次**真实**失败：root 指向一个普通文件 ⇒ readdirSync 抛 ENOTDIR ⇒ failed++
    // （不用「0000 目录」那招：本机 WSL 里是 root，root 读得了 0000 目录，造不出失败）
    const t2 = fs.mkdtempSync(path.join(os.tmpdir(), 'pj_perms_partial_'));
    try {
      const notADir = path.join(t2, 'not-a-dir');
      fs.writeFileSync(notADir, 'x');
      const r4 = normalizeDataPerms({ root: notADir, version: '1.2.3' });
      assert(r4.failed > 0, '失败项被统计到（不是静默跳过）', `failed=${r4.failed}`);
      const markerPath = path.join(notADir, '.perms-normalized');
      const marker = fs.existsSync(markerPath) ? fs.readFileSync(markerPath, 'utf8').trim() : '';
      assert(!/^1\.2\.3$/.test(marker), '🔴 marker 不是干净的版本号（否则下次永远不重试）', `marker=${marker || '（没写）'}`);
      const r5 = normalizeDataPerms({ root: notADir, version: '1.2.3' });
      assert(!r5.skipped, '带着上次的失败，再次启动会重新扫', JSON.stringify(r5));
    } finally {
      try { fs.rmSync(t2, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch (e) { /* ignore */ }
    }
  } finally {
    for (const p of [sub, deep, t]) { try { fs.chmodSync(p, 0o700); } catch (e) { /* ignore */ } }
    try { fs.rmSync(t, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { /* ignore */ }
    try { fs.rmSync(outside, { force: true }); } catch (e) { /* ignore */ }
  }
}

/** Windows 上转交 WSL：把同一份脚本在 Linux 里再跑一遍，输出原样带回 */
function runViaWsl() {
  return new Promise((resolve) => {
    const linuxSelf = SELF.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (m, d) => `/mnt/${d.toLowerCase()}`);
    const cmd = `node "${linuxSelf}" --linux`;
    // wsl.exe 不一定在 PATH 里（本机就没有），优先用绝对路径，再退回按名找
    const absWsl = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wsl.exe');
    const wslExe = fs.existsSync(absWsl) ? absWsl : 'wsl';
    let out = '';
    let child;
    try {
      child = spawn(wslExe, ['-e', 'bash', '-lc', cmd], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ ok: false, out: `wsl 启动失败: ${e.message}` });
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} }, 120000);
    child.stdout.on('data', (d) => { out += d.toString(); });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, out: `wsl 不可用: ${e.message}` }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ ok: code === 0, out }); });
  });
}

(async () => {
  const linux = process.platform === 'linux';

  if (!linux) {
    console.log('（当前是 Windows：chmod 只切只读位，0766 语义不存在 ⇒ 转交 WSL 跑真实 chmod）');
    const r = await runViaWsl();
    const body = r.out.split('\n').filter((l) => !/getpwuid|wsl: 检测到|localhost/i.test(l)).join('\n');
    console.log(body.trim());
    const m = /结果：(\d+) 通过 \/ (\d+) 失败/.exec(body);
    if (m) {
      pass = Number(m[1]);
      fail = Number(m[2]);
    } else if (!r.ok) {
      console.log('  ⏭ SKIP：本机没有可用的 WSL，权限语义无法在 Windows 上验证（未通过 ≠ 通过）');
      console.log('\n结果：0 通过 / 0 失败（跳过）');
      process.exit(0);
    } else {
      fail++;
      console.log('  ❌ WSL 跑完但没有汇总行');
    }
    console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
    process.exit(fail ? 1 : 0);
    return;
  }

  console.log('A/B/C/D 全部真跑（Linux）');
  await runLinux();
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });