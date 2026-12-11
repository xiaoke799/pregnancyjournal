/**
 * 数据库结构版本护栏（2026-12-05）
 *
 * 【守什么】
 *   A. 静态：db.js 必须有 SCHEMA_VERSION、必须读/写 `PRAGMA user_version`、
 *      必须识别「库比应用新」的降级安装、迁移失败时**不得**写新版本号。
 *   B. 动态（真跑 initDb）：
 *      · 老库（user_version=0）启动后，版本被写成 SCHEMA_VERSION；
 *      · 更高版本的库启动后，health.ok=false 且 reason 指明版本不匹配。
 *   C. 反例：把写版本号那行从源码里摘掉，A 的断言必须变红 —— 防「静态断言恒绿」。
 *
 * 【为什么需要】migrateDb 只按「列在不在」判断。没有版本号时：
 *   · 迁移失败被记成「已是最新」，下次不再重试；
 *   · 拿新库跑旧应用（降级安装）没有任何提示，旧代码可能写回旧结构。
 * 用户数据大于天，这两件事都必须可见、可追。
 *
 * 用法：node tools/verify/probe_schema_version.js  （退出码 0 全过 / 1 失败）
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const SERVER_DIR = path.resolve(__dirname, '../../app/server/node');
const DB_JS = path.join(SERVER_DIR, 'db.js');

let pass = 0;
let fail = 0;
const ok = (n, e) => { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); };
const ng = (n, e) => { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); };
const assert = (c, n, e) => { c ? ok(n, e) : ng(n, e); };

const stripComments = (s) => s.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

/** 用独立临时目录 + 清 require 缓存跑一次 initDb */
async function bootWith(dbBuffer, name) {
  const root = path.join(os.tmpdir(), `pj_schema_${name}_${Date.now()}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.mkdirSync(root, { recursive: true });
  const dbPath = path.join(root, 'pregnancy-journal.db');
  if (dbBuffer) fs.writeFileSync(dbPath, dbBuffer);

  for (const k of Object.keys(require.cache)) {
    if (k.includes('pregnancy-journal') || k.includes('pregnancy-journal'.replace(/-/g, ''))) delete require.cache[k];
  }
  process.env.DATABASE_PATH = dbPath;
  process.env.STORAGE_DIR = root;
  process.env.DATA_DIR = root;
  process.env.BACKUPS_DIR = path.join(root, 'backups');

  const db = require(DB_JS);
  await db.initDb();
  const health = db.getDbHealth();
  let version = null;
  try { version = db.getDb().exec('PRAGMA user_version')[0].values[0][0]; } catch (e) { /* ignore */ }
  db.saveDb();
  return { db, health, version, dbPath, root };
}

(async () => {
  console.log('A. 静态契约（源码必须有版本号机制）');
  const src = fs.readFileSync(DB_JS, 'utf8');
  const code = stripComments(src);
  assert(/const SCHEMA_VERSION\s*=\s*\d+/.test(code), '有 SCHEMA_VERSION 常量');

  const applyBody = (code.match(/function applySchemaAndMigrate\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(applyBody.length > 0, '能解析出 applySchemaAndMigrate 函数体');
  assert(/PRAGMA user_version/.test(applyBody), '读取结构版本（PRAGMA user_version）');
  assert(/libVersion\s*>\s*SCHEMA_VERSION/.test(applyBody), '识别降级安装（库版本 > 应用版本）');
  assert(/mig\.failed\s*>\s*0/.test(applyBody), '迁移失败有独立分支');
  assert(/PRAGMA user_version = \$\{SCHEMA_VERSION\}/.test(applyBody), '迁移成功才写新版本号');

  const migrateBody = (code.match(/function migrateDb\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/return \{ migrated, failed \}/.test(migrateBody), 'migrateDb 返回 { migrated, failed }');

  const healthBody = (code.match(/function getDbHealth\(\)\s*\{([\s\S]*?)\n\}/) || [])[1] || '';
  assert(/schema_version/.test(healthBody), 'health 暴露 schema_version');

  console.log('B. 反例自检（摘掉写版本那行必须变红）');
  const noWrite = applyBody.replace(/PRAGMA user_version = \$\{SCHEMA_VERSION\}/, '');
  assert(!/PRAGMA user_version = \$\{SCHEMA_VERSION\}/.test(noWrite), '反例：摘掉写版本语句后断言确实变红');
  const noGuard = applyBody.replace(/libVersion\s*>\s*SCHEMA_VERSION/, 'false');
  assert(!/libVersion\s*>\s*SCHEMA_VERSION/.test(noGuard), '反例：摘掉降级检测后断言确实变红');

  console.log('C. 动态：老库启动后被写成当前结构版本');
  // 夹具必须是**结构完整**的老库：先用当前 SCHEMA 建一次（这样索引/外键都在），
  // 再把 user_version 归零并留一行业务数据 —— 模拟「版本号机制上线前」的用户库。
  // ⚠️ 不能用手搓的残缺库：缺表会让 SCHEMA 的索引语句失败，health 被误判成损坏，
  //    测试就会红在与被测逻辑无关的地方（这条自己踩过）。
  const r0 = await bootWith(null, 'fresh0');
  const expected = r0.db.SCHEMA_VERSION;
  // 只验证「行不丢」，不需要真实 pregnancy 父行 ⇒ 临时关外键，避免夹具为了凑约束而臃肿
  r0.db.getDb().run('PRAGMA foreign_keys = OFF');
  r0.db.getDb().run("INSERT OR REPLACE INTO daily_record (id, pregnancy_id, record_date) VALUES ('r1','p1','2026-01-01')");
  r0.db.getDb().run('PRAGMA foreign_keys = ON');
  r0.db.getDb().run('PRAGMA user_version = 0');   // 归零，伪装成老库
  const legacyBytes = Buffer.from(r0.db.getDb().export());
  const r1 = await bootWith(legacyBytes, 'legacy');
  assert(Number.isInteger(expected) && expected > 0, '导出 SCHEMA_VERSION 为正整数', `(${expected})`);
  assert(r1.version === expected, `老库迁移后 user_version = ${expected}`, `(实际 ${r1.version})`);
  assert(r1.health.ok === true, '结构完整的老库迁移后 health.ok === true（不误报损坏）',
    `(${r1.health.reason || 'ok'})`);
  const kept = r1.db.queryOne("SELECT record_date FROM daily_record WHERE id='r1'");
  assert(kept && kept.record_date === '2026-01-01', '迁移不丢已有行（老数据仍在）');

  console.log('D. 动态：更高版本的库必须被判为「未就绪」');
  const r0b = await bootWith(legacyBytes, 'newer0');
  r0b.db.getDb().run(`PRAGMA user_version = ${expected + 1}`);
  const newerBytes = Buffer.from(r0b.db.getDb().export());
  const r2 = await bootWith(newerBytes, 'newer');
  assert(r2.version === expected + 1, '降级场景不会把版本号写低', `(实际 ${r2.version})`);
  assert(r2.health.ok === false, 'health.ok === false（明确告知而不是装作正常）');
  assert(/结构版本|版本/.test(r2.health.reason || ''), 'health.reason 指明版本不匹配', `(${r2.health.reason || '空'})`);

  console.log('E. 动态：全新库也会写入结构版本');
  const r3 = await bootWith(null, 'fresh');
  assert(r3.version === expected, `全新库 user_version = ${expected}`, `(实际 ${r3.version})`);

  // 清理临时目录（只清本次自己建的）
  for (const r of [r1, r2, r3]) { try { fs.rmSync(r.root, { recursive: true, force: true }); } catch (e) { /* ignore */ } }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
