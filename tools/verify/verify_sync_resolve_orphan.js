#!/usr/bin/env node
/**
 * 验证套件：冲突页「采用手机版本」遇到父行已不存在时回 400 中文业务提示（P3-80）
 *
 * 覆盖：
 *   · 冲突 client_payload 引用的 pregnancy 已不存在：resolveConflict({resolution:'client'})
 *     返回 ok:false / code:400 / 中文提示，冲突保持未解决，客户端版本未入库
 *   · 父行存在时仍可正常按客户端版本解决（正例，防把正常路径一刀切死）
 *   · checklist_item 引用的 checklist 已不存在同样被拦
 *   · 静态守卫：resolveConflict 的 catch 不再把 e.message 直接回给客户端，原始错误写日志
 */
'use strict';

const path = require('path');
const fs = require('fs');
const ENV = require('./_env');
const SERVER_DIR = ENV.SERVER_DIR;
const TMP = path.join(ENV.TMP, 'tmp_sync_orphan_' + process.pid);
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');

let pack = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pack++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); }
}

(async () => {
  const db = require(path.join(SERVER_DIR, 'db.js'));
  const sync = require(path.join(SERVER_DIR, 'services', 'sync.js'));
  await db.initDb();

  console.log('\n[S 静态守卫]');
  const src = fs.readFileSync(path.join(SERVER_DIR, 'services', 'sync.js'), 'utf8');
  ok('存在 _conflictParentError 父行预检', /function _conflictParentError\s*\(/.test(src));
  ok('resolveConflict 里调用 _conflictParentError', /const orphanErr = _conflictParentError\(/.test(src));
  ok('catch 不再直接返回 e.message', !/return \{ ok: false, error: e\.message, code: 500 \}/.test(src.slice(src.indexOf('function resolveConflict'))));

  console.log('\n[孤儿冲突：pregnancy 已不存在]');
  db.run("INSERT INTO pregnancy (id, last_period_date, due_date) VALUES ('p-ok', '2026-01-01', '2026-10-08')");
  const orphanPayload = JSON.stringify({ pregnancy_id: 'p-gone', record_date: '2026-12-23', weight: 60 });
  db.run(
    `INSERT INTO sync_conflict (id, device_id, table_name, row_id, client_payload, base_updated_at, server_updated_at)
     VALUES ('c-orphan', 'dev-1', 'daily_record', 'dr-orphan', ?, '2026-12-01 00:00:00', NULL)`,
    [orphanPayload]
  );
  const r1 = sync.resolveConflict({ id: 'c-orphan', resolution: 'client', by: 'device:dev-1' });
  ok('返回 ok:false / code:400', r1 && r1.ok === false && r1.code === 400, r1);
  ok('错误文案是中文业务提示（含「孕期档案已不存在」）', /孕期档案已不存在/.test(String(r1 && r1.error)), r1 && r1.error);
  ok('不再返回 FOREIGN KEY 原始错误', !/FOREIGN KEY/i.test(String(r1 && r1.error)));
  const cRow = db.queryOne("SELECT resolved_at, resolution FROM sync_conflict WHERE id = 'c-orphan'");
  ok('冲突保持未解决', !!cRow && !cRow.resolved_at && !cRow.resolution, cRow);
  const inserted = db.queryOne("SELECT id FROM daily_record WHERE id = 'dr-orphan'");
  ok('客户端版本没有入库', !inserted);

  console.log('\n[正常冲突：父行存在]');
  const okPayload = JSON.stringify({ pregnancy_id: 'p-ok', record_date: '2026-12-23', weight: 60 });
  db.run(
    `INSERT INTO sync_conflict (id, device_id, table_name, row_id, client_payload, base_updated_at, server_updated_at)
     VALUES ('c-ok', 'dev-1', 'daily_record', 'dr-ok', ?, '2026-12-01 00:00:00', NULL)`,
    [okPayload]
  );
  const r2 = sync.resolveConflict({ id: 'c-ok', resolution: 'client', by: 'device:dev-1' });
  ok('父行存在时正常解决（code 0）', r2 && r2.ok === true, r2);
  const okRow = db.queryOne("SELECT pregnancy_id, record_date, weight FROM daily_record WHERE id = 'dr-ok'");
  ok('数据按客户端版本入库', !!okRow && okRow.pregnancy_id === 'p-ok' && Number(okRow.weight) === 60, okRow);
  const cOk = db.queryOne("SELECT resolved_at, resolution FROM sync_conflict WHERE id = 'c-ok'");
  ok('冲突标记已解决', !!cOk && !!cOk.resolved_at && cOk.resolution === 'client', cOk);

  console.log('\n[孤儿冲突：checklist 已不存在]');
  const clPayload = JSON.stringify({ checklist_id: 'cl-gone', name: '待产包' });
  db.run(
    `INSERT INTO sync_conflict (id, device_id, table_name, row_id, client_payload, base_updated_at, server_updated_at)
     VALUES ('c-cl', 'dev-1', 'checklist_item', 'ci-orphan', ?, '2026-12-01 00:00:00', NULL)`,
    [clPayload]
  );
  const r3 = sync.resolveConflict({ id: 'c-cl', resolution: 'client', by: 'device:dev-1' });
  ok('checklist 不存在被拦（code 400）', r3 && r3.ok === false && r3.code === 400, r3);
  ok('文案提示待产清单已不存在', /待产清单已不存在/.test(String(r3 && r3.error)), r3 && r3.error);

  console.log(`\n==== 结果：${pack} 通过 / ${fail} 失败 ====`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0); // pj-harness-ok db.initDb() 启动 30s 落盘定时器，必须硬退出否则套件挂住
})().catch((e) => {
  console.error('测试异常:', e);
  process.exit(1); // pj-harness-ok 异常分支同样要终止落盘定时器
});