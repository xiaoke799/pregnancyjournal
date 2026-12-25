#!/usr/bin/env node
/**
 * tools/verify/verify_artifact_stamp.js —— 「产物是否由当前源码构建」必须按内容哈希判，不只按 mtime
 *
 * P2-17（2026-12-12）：只比 mtime 会假红 —— 源码被 touch（内容没变、git diff 为空）也判红，
 * 而 build.ps1 用的是同一套判据，于是假红能把打包直接挡住；反过来「真改了没重建」与
 * 「只 touch」也只能靠人看 diff 才能区分。修法是给产物配一张构建戳：
 *   frontend/package.json 的 build 末尾写 .build-stamp.json（frontend/src 内容哈希），
 *   新鲜度判据优先比哈希，没有戳才退回 mtime。
 *
 * 这里钉四件事：
 *   ① 哈希只认内容：touch（只改 mtime）不变哈希，改内容必变；
 *   ② 判据：哈希一致时 mtime 差异不判红；哈希不一致必判红；
 *   ③ 两条入口都接上：build 脚本写戳、build.ps1 打包前按戳校验；
 *   ④ 没戳时必须退回 mtime 且照旧能判红（不许静默放行）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const UP = __dirname;
const { hashSrc, readStamp, STAMP } = require(path.join(ROOT, 'tools', 'build', 'src_hash.js'));
const { evaluate, extractProjectVersions } = require(path.join(UP, 'check_artifact_freshness.js'));

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  console.log(`${cond ? '✅' : '🔴'} ${name}${extra ? ' — ' + extra : ''}`);
  cond ? pass++ : fail++;
};
const read = (p) => fs.readFileSync(p, 'utf8');

// ---------- ① 哈希只认内容 ----------
{
  const tmp = path.join(os.tmpdir(), `pj_src_hash_${process.pid}`);
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'a'), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'a', 'x.ts'), 'export const a = 1;\n');
  fs.writeFileSync(path.join(tmp, 'b.vue'), '<template><div/></template>\n');
  const h1 = hashSrc(tmp).srcHash;
  // 只改 mtime：内容没变，哈希必须不变
  const now = new Date();
  fs.utimesSync(path.join(tmp, 'a', 'x.ts'), now, now);
  fs.utimesSync(path.join(tmp, 'b.vue'), now, now);
  const h2 = hashSrc(tmp).srcHash;
  ok('只有 mtime 变化时源码哈希不变（touch 不算改内容）', h1 === h2, `${h1.slice(0, 12)} / ${h2.slice(0, 12)}`);
  // 改内容：哈希必须变
  fs.writeFileSync(path.join(tmp, 'a', 'x.ts'), 'export const a = 2;\n');
  const h3 = hashSrc(tmp).srcHash;
  ok('源码内容一改，哈希立刻变', h3 !== h1, `${h1.slice(0, 12)} → ${h3.slice(0, 12)}`);
  // 文件名参与哈希（同内容不同文件名必须不同）
  const t2 = path.join(tmp, 'c');
  fs.mkdirSync(t2, { recursive: true });
  fs.writeFileSync(path.join(t2, 'y.ts'), 'export const a = 1;\n');
  const only1 = path.join(tmp, 'd');
  fs.mkdirSync(only1, { recursive: true });
  fs.writeFileSync(path.join(only1, 'z.ts'), 'export const a = 1;\n');
  ok('同内容不同文件名哈希不同（路径参与哈希）', hashSrc(t2).srcHash !== hashSrc(only1).srcHash);
  fs.rmSync(tmp, { recursive: true, force: true });
}

// ---------- ② 判据：哈希优先，mtime 回退 ----------
{
  const base = {
    hasArtifact: true, require: true, manifestVersion: '0.0.38',
    artifactVersions: ['0.0.38'], artifactMtime: 1000, srcNewestMtime: 1200, dirtyCount: 0,
  };
  const same = evaluate({ ...base, stampHash: 'h1', srcHash: 'h1', stampBuiltAt: '2026-12-12T09:00:00Z' });
  ok('哈希一致 + 源码 mtime 更新（touch）→ 不判红（P2-17 假红被消掉）', same.ok === true,
    same.checks.map(c => `${c.ok ? '✓' : '✗'}${c.name}`).join(' | '));

  const diff = evaluate({ ...base, stampHash: 'h1', srcHash: 'h2' });
  ok('哈希不一致 → 判红（真改了没重建）', diff.ok === false);
  ok('判红时点名「先 npm run build」', /npm run build/.test(JSON.stringify(diff.checks)));

  const noStamp = evaluate({ ...base });
  ok('没有构建戳时退回 mtime：产物比源码旧 → 判红（不许静默放行）', noStamp.ok === false);
  const noStampFresh = evaluate({ ...base, artifactMtime: 1300 });
  ok('没有构建戳时退回 mtime：产物更新 → 通过', noStampFresh.ok === true);
}

// ---------- ②b 版本提取不把 IP 当版本（0.0.41 Web 配置页 0.0.0.0 / 127.0.0.1 假红）----------
{
  const v = extractProjectVersions('host:"0.0.0.0",proxy:"127.0.0.1",title:"孕程记 v0.0.41 已加载",old:"v0.0.35"');
  ok('产物版本提取忽略 IP 片段、保留项目版本号',
    v.has('0.0.41') && v.has('0.0.35') && !v.has('0.0.0') && !v.has('0.0.1'),
    [...v].join(','));
}

// ---------- ③ 两条入口都接上 ----------
{
  const pkg = JSON.parse(read(path.join(ROOT, 'frontend', 'package.json')));
  const build = String((pkg.scripts || {}).build || '');
  ok('frontend 的 build 脚本末尾写构建戳（src_hash.js --write）',
    /src_hash\.js/.test(build) && /--write/.test(build), build);

  const bp = read(path.join(ROOT, 'build.ps1'));
  ok('build.ps1 打包前按构建戳校验（src_hash.js --check）', /--check/.test(bp) && /src_hash\.js/.test(bp));
  ok('build.ps1 的 mtime 判据只在没有戳/哈希不一致时才用', /-not \$stampOk/.test(bp));
  const cf = read(path.join(UP, 'check_artifact_freshness.js'));
  ok('新鲜度脚本读构建戳（stampHash + srcHash 两条都判）',
    /stampHash/.test(cf) && /srcHash/.test(cf) && /源码哈希与构建戳一致/.test(cf));
}

// ---------- ④ 现场戳（有就验，没有就显式跳过） ----------
{
  const st = readStamp();
  const cur = hashSrc();
  if (st && st.srcHash) {
    ok('现场构建戳与当前 frontend/src 内容一致', st.srcHash === cur.srcHash,
      `stamp ${String(st.srcHash).slice(0, 12)} / now ${cur.srcHash.slice(0, 12)} @ ${st.builtAt || '?'}`);
    ok('构建戳文件路径在仓库根（.build-stamp.json，不进安装包）',
      path.basename(STAMP) === '.build-stamp.json' && path.dirname(STAMP) === ROOT);
  } else {
    console.log('⚪ 现场没有 .build-stamp.json —— 本轮未重建前端，live 戳留到下次 npm run build 后验（不是失败）');
  }
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
// 收尾用 exitCode（不用 process.exit）：汇总已打印，exit 之后缓冲区可能还没刷出去
if (fail) {
  console.log('🔴 产物构建戳纪律：有红');
  process.exitCode = 1;
} else {
  console.log('✅ 产物构建戳纪律：全绿');
}
