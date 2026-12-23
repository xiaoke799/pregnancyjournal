#!/usr/bin/env node
/**
 * 验证套件：设备令牌不得访问网页端导出 / 备份 / 目录浏览接口（P3-19 决定 B 之一）
 *
 * 覆盖：
 *   · isDeviceExportForbidden 路径边界（大小写、尾斜杠、查询串、前缀不误伤）
 *   · authMiddleware 设备通道：合法令牌 + 签名在 /export/*、/backup*、/browse-dir、
 *     /trust-dir、/restore/preview 上一律 403，且不 touchDevice；普通业务路径照常放行
 *   · 先认证后鉴权：缺令牌/坏签名仍 401；配对白名单仍可无令牌访问
 *   · 网关/网页身份不被设备限制影响
 *
 * 可选环境变量：
 *   PJ_AUTH_JS=<文件>  用改前/突变副本替换 middleware/auth.js（Red / Break Check）
 */
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')

const ROOT = path.resolve(__dirname, '..', '..')
const AUTH_PATH = path.join(ROOT, 'app', 'server', 'node', 'middleware', 'auth.js')
const AUTH_SRC = process.env.PJ_AUTH_JS
  ? path.resolve(ROOT, process.env.PJ_AUTH_JS)
  : AUTH_PATH

let pass = 0
let fail = 0
const failures = []
function ok(name, cond, detail) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; failures.push(name + (detail ? `：${detail}` : '')); console.log(`  ✗ ${name}${detail ? `：${detail}` : ''}`) }
}
function call(fn) {
  try { return fn() } catch (e) { return e }
}

// 最小服务桩：只在 parent 是 auth.js 时替换延迟 require 的 device-* 服务
const fakeDeviceAuth = {
  verifyToken: (token) => (fake.dev ? { id: fake.dev.id, name: fake.dev.name, scope: fake.dev.scope } : null),
  touchDevice: () => { fake.touchCount++ },
}
const fakeDeviceSign = { verifyRequest: () => fake.sig }
const fakeDeviceGuard = { fail: () => { fake.guardFail++ }, succeed: () => { fake.guardOk++ } }
const fake = {
  dev: { id: 'dev-1', name: '测试手机', scope: 'write' },
  sig: { ok: true, message: '' },
  touchCount: 0,
  guardFail: 0,
  guardOk: 0,
}
const originalLoad = Module._load
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename === AUTH_PATH) {
    if (request === '../services/device-auth') return fakeDeviceAuth
    if (request === '../services/device-sign') return fakeDeviceSign
    if (request === '../services/device-guard') return fakeDeviceGuard
  }
  return originalLoad.apply(this, arguments)
}

function loadAuth() {
  const source = fs.readFileSync(AUTH_SRC, 'utf8')
  const m = new Module(AUTH_PATH, module)
  m.filename = AUTH_PATH
  m.paths = Module._nodeModulePaths(path.dirname(AUTH_PATH))
  m._compile(source, AUTH_PATH)
  return m.exports
}

const authMiddleware = loadAuth()

function makeReq(over = {}) {
  return {
    headers: { authorization: 'Bearer pj_valid_token' },
    ip: '192.168.1.50',
    method: 'GET',
    path: '/api/v1/pregnancies',
    _deviceChannel: true,
    ...over,
  }
}

function runAuth(req) {
  let statusC = null
  let body = null
  let nextCalled = false
  const res = {
    status(c) { statusC = c; return this },
    json(j) { body = j; return this },
  }
  try {
    authMiddleware(req, res, () => { nextCalled = true })
  } catch (e) {
    return { status: 'THREW:' + (e && e.message), body: null, next: false, req }
  }
  return { status: statusC, body, next: nextCalled, req }
}

function resetCounters() {
  fake.touchCount = 0
  fake.guardFail = 0
  fake.guardOk = 0
}

console.log('\n[isDeviceExportForbidden 路径边界]')
{
  const fn = authMiddleware.isDeviceExportForbidden
  ok('E0 auth.js 导出 isDeviceExportForbidden', typeof fn === 'function')
  if (typeof fn === 'function') {
    const blocked = [
      '/api/v1/export', '/api/v1/export/', '/api/v1/export/full', '/api/v1/export/with-photos',
      '/api/v1/export/download-dir?dir=app', '/api/v1/export/csv', '/api/v1/export/album-pdf',
      '/api/v1/export/backups', '/api/v1/backup', '/api/v1/backup/', '/api/v1/backup/schedule',
      '/api/v1/backup/schedule/run-now', '/api/v1/browse-dir', '/api/v1/browse-dir/',
      '/api/v1/trust-dir', '/api/v1/restore/preview', '/API/V1/EXPORT/FULL', '/API/V1/Browse-Dir/',
    ]
    const allowed = [
      '/api/v1/pregnancies', '/api/v1/photos/abc', '/api/v1/sync/pull', '/api/v1/uploads/chunk',
      '/api/v1/devices/pair', '/api/v1/exports', '/api/v1/exportx', '/api/v1/backup-status',
      '/api/v1/browse-directory', '/api/health', '', '/api/v1/restore/preview2',
    ]
    ok('E1 导出/备份/浏览/预览路径全部命中（含大小写、尾斜杠、查询串）',
      blocked.every((p) => fn(p) === true),
      blocked.filter((p) => fn(p) !== true).join(', '))
    ok('E2 普通业务路径与同名前缀不误伤',
      allowed.every((p) => fn(p) === false),
      allowed.filter((p) => fn(p) !== false).join(', '))
    const bad = call(() => fn(null))
    ok('E3 非字符串 path 安全返回 false', bad === false)
  }
}

console.log('\n[设备通道运行期：导出/备份/浏览 403]')
{
  const blockedCases = [
    ['GET', '/api/v1/export/full'],
    ['POST', '/api/v1/export/with-photos'],
    ['GET', '/api/v1/export/download-dir?dir=app'],
    ['POST', '/api/v1/export/backup-db'],
    ['GET', '/api/v1/export/backups'],
    ['POST', '/api/v1/backup'],
    ['PUT', '/api/v1/backup/schedule'],
    ['POST', '/api/v1/backup/schedule/run-now'],
    ['GET', '/api/v1/browse-dir?root=app'],
    ['POST', '/api/v1/trust-dir'],
    ['GET', '/api/v1/restore/preview'],
    ['GET', '/API/V1/EXPORT/CSV'],
  ]
  const results = []
  for (const [method, p] of blockedCases) {
    resetCounters()
    results.push({ method, p, r: runAuth(makeReq({ method, path: p })), touch: fake.touchCount })
  }
  ok('D1 设备令牌访问导出/备份/浏览接口全部 403，body 固定中文，next 不调用',
    results.every(({ r }) => r.status === 403 && r.next === false
      && r.body && r.body.code === 403 && r.body.data === null
      && /仅支持网页端使用/.test(r.body.message || '')),
    results.filter(({ r }) => r.status !== 403).map(({ p, r }) => `${p}:${r.status}`).join('; '))
  ok('D2 被拦截请求不更新设备活跃时间（touchDevice 0 次）',
    results.every((x) => x.touch === 0))
  ok('D3 设备令牌 POST /api/v1/export/import-json 等危险导入同样被挡在网页端', (() => {
    resetCounters()
    const r = runAuth(makeReq({ method: 'POST', path: '/api/v1/export/import-json' }))
    return r.status === 403 && r.next === false
  })())
}

console.log('\n[设备通道运行期：业务路径放行]')
{
  const allowedCases = [
    ['GET', '/api/v1/pregnancies'],
    ['GET', '/api/v1/photos/abc'],
    ['POST', '/api/v1/sync/push'],
    ['GET', '/api/v1/exports'],
    ['GET', '/api/v1/backup-status'],
    ['GET', '/api/v1/browse-directory'],
  ]
  const results = []
  for (const [method, p] of allowedCases) {
    resetCounters()
    const r = runAuth(makeReq({ method, path: p }))
    results.push({ p, r, touch: fake.touchCount, ok: fake.guardOk })
  }
  ok('D4 普通业务路径照常放行并注入 device 身份',
    results.every(({ r }) => r.status === null && r.next === true
      && r.req.state && r.req.state.auth_source === 'device'
      && r.req.state.device_id === 'dev-1' && r.req.state.user_id === 'device:dev-1'
      && r.req.state.is_admin === 'false' && r.req.state.device_scope === 'write'),
    results.filter(({ r }) => r.status !== null || !r.next).map(({ p, r }) => `${p}:${r.status}`).join('; '))
  ok('D5 放行请求正常 touchDevice / succeed', results.every((x) => x.touch === 1 && x.ok === 1))
}

console.log('\n[认证顺序与白名单]')
{
  resetCounters()
  const r1 = runAuth(makeReq({ headers: {}, path: '/api/v1/export/full' }))
  ok('A1 缺设备令牌访问导出接口仍 401（不暴露 403 策略）',
    r1.status === 401 && r1.next === false && fake.guardFail === 1)

  resetCounters()
  const oldSig = fake.sig
  fake.sig = { ok: false, message: '签名错误' }
  const r2 = runAuth(makeReq({ path: '/api/v1/export/full' }))
  fake.sig = oldSig
  ok('A2 坏签名访问导出接口仍 401', r2.status === 401 && r2.next === false)

  resetCounters()
  const oldDev = fake.dev
  fake.dev = null
  const r3 = runAuth(makeReq({ path: '/api/v1/export/full' }))
  fake.dev = oldDev
  ok('A3 无效设备令牌访问导出接口仍 401', r3.status === 401 && r3.next === false)

  resetCounters()
  const r4 = runAuth(makeReq({ method: 'POST', path: '/api/v1/devices/pair', headers: {} }))
  ok('A4 配对入口仍免令牌放行（不被导出拦截误伤）',
    r4.status === null && r4.next === true && r4.req.state && r4.req.state.auth_source === 'pair')
}

console.log('\n[网页 / 网关身份不受设备限制影响]')
{
  resetCounters()
  const req = makeReq({
    _deviceChannel: false,
    headers: { 'x-trim-userid': 'u100', 'x-trim-isadmin': 'false', 'x-trim-username': 'family' },
    path: '/api/v1/export/full',
  })
  const r = runAuth(req)
  ok('W1 网关身份访问 /export/full 仍放行（导出/备份/浏览是家人日常功能）',
    r.status === null && r.next === true && r.req.state && r.req.state.auth_source === 'gateway'
    && r.req.state.user_id === 'u100')
  resetCounters()
  const r2 = runAuth(makeReq({
    _deviceChannel: false,
    headers: { 'x-trim-userid': 'u100', 'x-trim-isadmin': 'false' },
    path: '/api/v1/browse-dir?root=app',
  }))
  ok('W2 网关身份访问 /browse-dir 仍放行', r2.status === null && r2.next === true)
}

Module._load = originalLoad
console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
if (failures.length) {
  console.log('失败项：')
  failures.forEach((f) => console.log(' - ' + f))
}
process.exit(fail > 0 ? 1 : 0)