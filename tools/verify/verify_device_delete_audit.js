#!/usr/bin/env node
/**
 * 验证套件：设备侧业务删除留 device_id 追溯（P3-19 决定 B 之二）
 *
 * 覆盖：
 *   · device-delete-audit 表懒创建 + 写入字段清洗（不存业务正文/令牌）
 *   · 路径 → 表名映射（diaries/photos/checkups/checklists/daily-records/dose-plans/...）
 *   · HTTP DELETE 成功（2xx + code 0）记录；失败/4xx 不记录
 *   · POST /sync/push 只记 applied 里的 delete op；upsert / 未 applied 的 delete 不记
 *   · POST /sync/conflicts/:id/resolve 且 data.deleted=true 时按冲突行回查 table_name/row_id
 *   · 非设备身份（gateway）不记录；设备自撤销/上传清理/日志清理不记录
 *   · middleware/auth.js 设备通道放行后确实调用 watch；导出 403 拦截路径不调用
 *   · routes/devices.js 注册 GET /devices/delete-audit 且受 requireBrowserUser 保护
 *
 * 可选环境变量：
 *   PJ_DDA_JS=<文件>       用改前/突变副本替换 services/device-delete-audit.js（Red/Break）
 *   PJ_AUTH_JS=<文件>      用改前/突变副本替换 middleware/auth.js
 *   PJ_DEVICES_JS=<文件>   用改前/突变副本替换 routes/devices.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const SERVICE_PATH = path.join(ROOT, 'app', 'server', 'node', 'services', 'device-delete-audit.js');
const AUTH_PATH = path.join(ROOT, 'app', 'server', 'node', 'middleware', 'auth.js');
const DEVICES_PATH = path.join(ROOT, 'app', 'server', 'node', 'routes', 'devices.js');

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; failures.push(name + (detail ? `：${detail}` : '')); console.log(`  ✗ ${name}${detail ? `：${detail}` : ''}`); }
}

// 最小 db 桩：执行我们关心的两条 SQL
const fakeDb = {
  schemaCreated: 0,
  rows: [],
  failNextInsertOnce: false,
  _matchTable(sql) { return /device_delete_audit/.test(sql); },
  run(sql, params) {
    if (/CREATE TABLE/i.test(sql)) { this.schemaCreated++; return { lastInsertRowid: -1 }; }
    if (/CREATE INDEX/i.test(sql)) return { lastInsertRowid: -1 };
    if (/INSERT INTO device_delete_audit/i.test(sql)) {
      if (this.failNextInsertOnce) {
        this.failNextInsertOnce = false;
        throw new Error('no such table: device_delete_audit');
      }
      const row = {
        id: this.rows.length + 1,
        device_id: params[0], device_name: params[1], source: params[2], method: params[3],
        path: params[4], table_name: params[5], row_id: params[6], op_id: params[7],
        detail: params[8], ip: params[9], created_at: '2026-12-23 12:00:00',
      };
      this.rows.push(row);
      return { lastInsertRowid: row.id };
    }
    return { lastInsertRowid: -1 };
  },
  queryOne(sql, params) {
    if (/FROM sync_conflict/i.test(sql)) {
      if (params[0] === 'c-1') return { table_name: 'daily_record', row_id: 'dr-1' };
      return null;
    }
    return null;
  },
  queryAll(sql, params) {
    if (/FROM device_delete_audit/i.test(sql)) {
      const limit = Number(params[params.length - 1]) || 100;
      let rows = this.rows.slice();
      if (/WHERE device_id = \?/i.test(sql)) rows = rows.filter((r) => r.device_id === params[0]);
      return rows.slice().reverse().slice(0, limit);
    }
    return [];
  },
};
const fakeLog = { warn() {}, info() {}, error() {}, api() {} };

const SERVICE_SRC = process.env.PJ_DDA_JS ? path.resolve(ROOT, process.env.PJ_DDA_JS) : SERVICE_PATH;
const AUTH_SRC = process.env.PJ_AUTH_JS ? path.resolve(ROOT, process.env.PJ_AUTH_JS) : AUTH_PATH;
const DEVICES_SRC = process.env.PJ_DEVICES_JS ? path.resolve(ROOT, process.env.PJ_DEVICES_JS) : DEVICES_PATH;

const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename === SERVICE_PATH) {
    if (request === '../db') return fakeDb;
    if (request === '../logger') return fakeLog;
  }
  if (parent && parent.filename === AUTH_PATH) {
    if (request === '../services/device-auth') return { verifyToken: () => ({ id: 'dev-9', name: '测试手机', scope: 'write' }), touchDevice() {} };
    if (request === '../services/device-sign') return { verifyRequest: () => ({ ok: true }) };
    if (request === '../services/device-guard') return { fail() {}, succeed() {} };
    if (request === '../services/device-delete-audit') {
      if (global.__fakeAuditForAuth) return global.__fakeAuditForAuth;
    }
  }
  return originalLoad.apply(this, arguments);
};

function loadFrom(srcPath, canonicalPath) {
  const source = fs.readFileSync(srcPath, 'utf8');
  const m = new Module(canonicalPath, module);
  m.filename = canonicalPath;
  m.paths = Module._nodeModulePaths(path.dirname(canonicalPath));
  m._compile(source, canonicalPath);
  return m.exports;
}

const audit = loadFrom(SERVICE_SRC, SERVICE_PATH);

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    json(b) { this.body = b; return this; },
    on() {},
  };
}
function makeReq(over = {}) {
  return {
    method: 'DELETE',
    path: '/api/v1/diaries/d-1',
    headers: {},
    ip: '192.168.1.50',
    state: { auth_source: 'device', device_id: 'dev-1', username: '手机A' },
    body: undefined,
    ...over,
  };
}
function fire(res, body, status = 200) {
  res.statusCode = status;
  res.json(body);
}

console.log('\n[1. 路径/字段映射]');
{
  ok('导出 tableOfDeletePath', typeof audit.tableOfDeletePath === 'function');
  ok('diaries → diary_entry', audit.tableOfDeletePath('/api/v1/diaries/abc') === 'diary_entry');
  ok('photos → pregnancy_photo', audit.tableOfDeletePath('/api/v1/photos/p-1') === 'pregnancy_photo');
  ok('checkups/reports → checkup_report', audit.tableOfDeletePath('/api/v1/checkups/reports/r-1') === 'checkup_report');
  ok('checkups/photos → checkup_photo', audit.tableOfDeletePath('/api/v1/checkups/photos/p-1') === 'checkup_photo');
  ok('checkups/custom → custom_checkup', audit.tableOfDeletePath('/api/v1/checkups/custom/c-1') === 'custom_checkup');
  ok('checklists/items → checklist_item', audit.tableOfDeletePath('/api/v1/checklists/items/i-1') === 'checklist_item');
  ok('checklists → checklist', audit.tableOfDeletePath('/api/v1/checklists/c-1') === 'checklist');
  ok('daily-records → daily_record', audit.tableOfDeletePath('/api/v1/daily-records/dr-1') === 'daily_record');
  ok('dose-plans → dose_plan', audit.tableOfDeletePath('/api/v1/dose-plans/pl-1') === 'dose_plan');
  ok('postpartum/records → postpartum_record', audit.tableOfDeletePath('/api/v1/postpartum/records/2026-12-23') === 'postpartum_record');
  ok('reminders → reminder', audit.tableOfDeletePath('/api/v1/reminders/rm-1') === 'reminder');
  ok('未知路径不误判', audit.tableOfDeletePath('/api/v1/unknown/x') === null);
  ok('rowIdFromPath 取最后一段（去尾斜杠/query）', audit.rowIdFromPath('/api/v1/diaries/d-1/?x=1') === 'd-1');
}

console.log('\n[2. HTTP DELETE 记录]');
{
  fakeDb.rows.length = 0;
  const req = makeReq();
  const res = makeRes();
  ok('watch 接受 DELETE 请求', audit.watch(req, res) === true);
  fire(res, { code: 0, data: null });
  ok('成功后落一条记录', fakeDb.rows.length === 1, fakeDb.rows.length);
  const r = fakeDb.rows[0];
  ok('带 device_id/device_name', r.device_id === 'dev-1' && r.device_name === '手机A');
  ok('带 table_name/row_id', r.table_name === 'diary_entry' && r.row_id === 'd-1');
  ok('source=http / method=DELETE', r.source === 'http' && r.method === 'DELETE');
  ok('带 path 与 ip', r.path === '/api/v1/diaries/d-1' && r.ip === '192.168.1.50');

  // 失败响应不记录
  const req2 = makeReq({ path: '/api/v1/photos/p-2' });
  const res2 = makeRes();
  audit.watch(req2, res2);
  fire(res2, { code: 1001, data: null }, 200);
  ok('code!=0 不记录', fakeDb.rows.length === 1);
  const res3 = makeRes();
  audit.watch(makeReq({ path: '/api/v1/photos/p-3' }), res3);
  fire(res3, { code: 0 }, 500);
  ok('HTTP 5xx 不记录', fakeDb.rows.length === 1);

  // 非业务删除不记录
  const res4 = makeRes();
  ok('设备自撤销不挂钩子', audit.watch(makeReq({ path: '/api/v1/devices/dev-1' }), res4) === false);
  ok('上传清理不挂钩子', audit.watch(makeReq({ path: '/api/v1/uploads/u-1' }), res4) === false);
  ok('日志清理不挂钩子', audit.watch(makeReq({ path: '/api/v1/logs' }), res4) === false);
  ok('GET 请求不挂钩子', audit.watch(makeReq({ method: 'GET', path: '/api/v1/diaries/d-1' }), res4) === false);

  // gateway 身份不记录
  const gwReq = makeReq({ state: { auth_source: 'gateway', user_id: '1000' } });
  ok('网关身份不挂钩子', audit.watch(gwReq, makeRes()) === false);
}

console.log('\n[3. 同步 delete op 记录]');
{
  fakeDb.rows.length = 0;
  const req = makeReq({
    method: 'POST',
    path: '/api/v1/sync/push',
    body: { ops: [
      { op_id: 'op-del-1', table: 'diary_entry', id: 'd-1', op: 'delete' },
      { op_id: 'op-up-1', table: 'daily_record', id: 'dr-1', op: 'upsert', data: {} },
      { op_id: 'op-del-2', table: 'reminder', id: 'rm-2', op: 'delete' },
    ] },
  });
  const res = makeRes();
  ok('sync push 挂钩子', audit.watch(req, res) === true);
  fire(res, { code: 0, data: { applied: ['op-del-1', 'op-up-1'], duplicates: [], conflicts: ['op-del-2'] } });
  ok('只记录 applied 里的 delete op', fakeDb.rows.length === 1, fakeDb.rows.length);
  if (fakeDb.rows.length === 1) {
    const r = fakeDb.rows[0];
    ok('sync 记录 table/row/op_id', r.table_name === 'diary_entry' && r.row_id === 'd-1' && r.op_id === 'op-del-1');
    ok('source=sync', r.source === 'sync');
  }
  const res2 = makeRes();
  audit.watch(req, res2);
  fire(res2, { code: 1001, data: null });
  ok('push 失败不记录', fakeDb.rows.length === 1);
}

console.log('\n[4. 冲突页采用客户端版本导致删除]');
{
  fakeDb.rows.length = 0;
  const req = makeReq({ method: 'POST', path: '/api/v1/sync/conflicts/c-1/resolve', body: { resolution: 'client' } });
  const res = makeRes();
  ok('resolve 挂钩子', audit.watch(req, res) === true);
  fire(res, { code: 0, data: { id: 'c-1', deleted: true } });
  ok('deleted=true 记录一条', fakeDb.rows.length === 1, fakeDb.rows.length);
  if (fakeDb.rows.length === 1) {
    const r = fakeDb.rows[0];
    ok('回查冲突得到 table/row', r.table_name === 'daily_record' && r.row_id === 'dr-1');
    ok('source=sync-resolve', r.source === 'sync-resolve');
  }
  const res2 = makeRes();
  audit.watch(req, res2);
  fire(res2, { code: 0, data: { id: 'c-1', deleted: false } });
  ok('deleted=false（保留服务器版本）不记录', fakeDb.rows.length === 1);
}

console.log('\n[5. 懒建表 / 恢复旧库重建 / 查询]');
{
  fakeDb.schemaCreated = 0;
  audit._resetSchemaCache();
  fakeDb.rows.length = 0;
  audit.record({ device_id: 'dev-a', source: 'http', method: 'DELETE', path: '/api/v1/photos/x', table_name: 'pregnancy_photo', row_id: 'x' });
  ok('首次写入创建表与索引', fakeDb.schemaCreated >= 1);
  const created = fakeDb.schemaCreated;
  audit.record({ device_id: 'dev-b', source: 'http', method: 'DELETE', path: '/api/v1/diaries/y', table_name: 'diary_entry', row_id: 'y' });
  ok('已有表不重复建', fakeDb.schemaCreated === created);

  fakeDb.failNextInsertOnce = true;
  const rr = audit.record({ device_id: 'dev-c', source: 'http', method: 'DELETE', path: '/api/v1/reminders/z', table_name: 'reminder', row_id: 'z' });
  ok('旧库无表时重建后写入成功', rr.ok === true, JSON.stringify(rr));
  ok('重建后首次写入丢了会重试成功', fakeDb.rows.length === 3, fakeDb.rows.length);

  const recent = audit.listRecent({ limit: 10 });
  ok('listRecent 倒序返回', recent.length === 3 && recent[0].device_id === 'dev-c');
  const onlyB = audit.listRecent({ limit: 10, deviceId: 'dev-b' });
  ok('可按 device_id 过滤', onlyB.length === 1 && onlyB[0].device_id === 'dev-b');
  const lim = audit.listRecent({ limit: 1 });
  ok('limit 生效', lim.length === 1);

  const bad = audit.record({ device_id: '', source: 'http', method: 'DELETE', path: '/x' });
  ok('缺 device_id 不写空记录', bad.ok === false);
}

console.log('\n[6. auth 中间件集成]');
{
  const calls = [];
  global.__fakeAuditForAuth = { watch: (req, res) => { calls.push(req.path); return true; } };
  const auth = loadFrom(AUTH_SRC, AUTH_PATH);
  function run(req) {
    let next = false; const res = { statusCode: 200, status(c) { this.statusCode = c; return this; }, json() { return this; }, on() {} };
    auth(req, res, () => { next = true; });
    return { next, status: res.statusCode };
  }
  const devReq = { headers: { authorization: 'Bearer pj_x' }, ip: '1.2.3.4', method: 'DELETE', path: '/api/v1/diaries/d-1', _deviceChannel: true };
  const r1 = run(devReq);
  ok('设备通道 DELETE 放行并调用 watch', r1.next === true && calls.includes('/api/v1/diaries/d-1'), JSON.stringify(calls));
  const r2 = run({ headers: { authorization: 'Bearer pj_x' }, ip: '1.2.3.4', method: 'GET', path: '/api/v1/export/full', _deviceChannel: true });
  ok('导出拦截 403 不调用 watch', r2.status === 403 && !calls.includes('/api/v1/export/full'));
  global.__fakeAuditForAuth = null;
}

console.log('\n[7. 路由注册]');
{
  const src = fs.readFileSync(DEVICES_SRC, 'utf8');
  ok('devices.js 注册 GET /devices/delete-audit', /router\.get\(\s*['"]\/devices\/delete-audit['"]\s*,\s*requireBrowserUser/.test(src));
  ok('endpoint 调用 device-delete-audit.listRecent', /device-delete-audit/.test(src) && /listRecent/.test(src));
}

console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
if (fail) {
  console.log('失败项：\n - ' + failures.join('\n - '));
  process.exitCode = 1;
}