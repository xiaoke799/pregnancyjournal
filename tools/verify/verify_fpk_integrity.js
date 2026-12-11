#!/usr/bin/env node
/**
 * tools/verify/verify_fpk_integrity.js —— 签名包完整性护栏
 *
 * 【为什么存在】2026-12-05：build.ps1 在 fnpack 签名之后又跑 fix_fpk_modes.js
 * 重压 app.tgz（改脚本权限），却没更新 META-INF/checksums.json，也没重新签名。
 * 包内清单与内容不符 ⇒ 开发者中心报「应用包格式或签名校验失败」。
 * 静态构建检查（版本号 / 解包验证）全绿，只有逐项比对 checksums 才能发现。
 *
 * 【查什么】
 *   A. 静态：build.ps1 的 -FixModes 开关、Step 5.5 守卫、Step 6 执行位守卫都在。
 *   B. 动态：若仓库根有当前版本的 fpk，解包后逐项比对 checksums.json 与实际文件，
 *      并确认 META-INF/signature.json + developer.crt 存在。
 *   C. 反例自检：去掉守卫、篡改清单，断言必须变红（防假绿）。
 *
 * 退出码：0 全过 / 1 有失败。不写任何文件（反例全在内存里做）。
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');

const REPO = path.resolve(__dirname, '../..');
let failures = 0;

function check(cond, label) {
  if (cond) console.log('  OK   ' + label);
  else { console.error('  FAIL ' + label); failures++; }
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

/** 最小 tar 解析：只读本包用到的普通文件条目，prefix 字段一并处理 */
function parseTar(buf) {
  const files = new Map();
  let off = 0;
  while (off + 512 <= buf.length) {
    const head = buf.subarray(off, off + 512);
    if (head.every((b) => b === 0)) break;
    const name = head.subarray(0, 100).toString('utf8').replace(/\0[\s\S]*$/, '');
    if (!name) { off += 512; continue; }
    const prefix = head.subarray(345, 500).toString('utf8').replace(/\0[\s\S]*$/, '');
    const sizeText = head.subarray(124, 136).toString('utf8').replace(/\0[\s\S]*$/, '').trim();
    const size = parseInt(sizeText || '0', 8);
    if (!Number.isFinite(size) || size < 0) break;
    files.set(prefix ? `${prefix}/${name}` : name, buf.subarray(off + 512, off + 512 + size));
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

function readVersion() {
  const txt = fs.readFileSync(path.join(REPO, 'manifest'), 'utf8');
  const m = txt.match(/^version\s*=\s*(\S+)/m);
  return m ? m[1] : null;
}

/** 静态判定抽成纯函数，反例自检直接喂改过的文本 */
function staticGuard(buildText) {
  const paramOK = /param\([^)]*\$FixModes/.test(buildText);
  const s55 = buildText.indexOf('# ---------- Step 5.5');
  const s6 = buildText.indexOf('# ---------- Step 6');
  const seg55 = s55 >= 0 && s6 > s55 ? buildText.slice(s55, s6) : '';
  const guardOK = /-not\s+\$FixModes/.test(seg55) && /modeFix/.test(seg55);
  const seg6 = s6 >= 0 ? buildText.slice(s6) : '';
  const idx = seg6.indexOf('$modeLine -notmatch');
  const modeGuardOK = idx >= 0 && /if \(\$FixModes\)/.test(seg6.slice(Math.max(0, idx - 240), idx));
  return { paramOK, guardOK, modeGuardOK, all: paramOK && guardOK && modeGuardOK };
}

function manifestMismatch(files, parsed) {
  const bad = [];
  for (const item of parsed.files) {
    const data = files.get(item.path);
    if (!data || sha256(data) !== item.sha256) bad.push(item.path);
  }
  return bad;
}

console.log('=== A. build.ps1 签名后处理守卫 ===');
const buildText = fs.readFileSync(path.join(REPO, 'build.ps1'), 'utf8');
const guard = staticGuard(buildText);
check(guard.paramOK, 'build.ps1 声明 -FixModes 开关');
check(guard.guardOK, 'Step 5.5 权限修正受 -FixModes 守卫（签名包默认不改）');
check(guard.modeGuardOK, 'Step 6 执行位检查受 -FixModes 守卫');

console.log('=== B. 反例自检（守卫去掉后必须变红）===');
const broken = buildText
  .replace(/-not\s+\$FixModes/g, '$true')
  .replace(/if \(\$FixModes\)/g, 'if ($true)');
check(!staticGuard(broken).all, '反例：去掉守卫后静态判定确实变红');

console.log('=== C. 当前 fpk 包内校验清单 ===');
const version = readVersion();
const fpkPath = version ? path.join(REPO, `pregnancyjournal_v${version}.fpk`) : null;
if (!fpkPath || !fs.existsSync(fpkPath)) {
  console.log('  SKIP 仓库根没有当前版本 fpk（只跑静态检查）');
} else {
  const files = parseTar(zlib.gunzipSync(fs.readFileSync(fpkPath)));
  check(files.has('META-INF/signature.json'), '含 META-INF/signature.json');
  check(files.has('META-INF/developer.crt'), '含 META-INF/developer.crt');
  const raw = files.get('META-INF/checksums.json');
  if (!raw) {
    check(false, '含 META-INF/checksums.json');
  } else {
    const parsed = JSON.parse(raw.toString('utf8'));
    const bad = manifestMismatch(files, parsed);
    check(bad.length === 0,
      `checksums 逐项一致（${parsed.files.length} 项，${bad.length} 处不符${bad.length ? ': ' + bad.slice(0, 5).join(', ') : ''}）`);
    const fake = JSON.parse(JSON.stringify(parsed));
    fake.files[0].sha256 = '0'.repeat(64);
    check(manifestMismatch(files, fake).length > 0, '反例：篡改清单哈希后逐项比对确实变红');
  }
}

if (failures) {
  console.error(`\nFAILED: ${failures} 项`);
  process.exit(1);
}
console.log('\nPASSED: 签名包完整性护栏全过');
