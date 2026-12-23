#!/usr/bin/env node
/**
 * 验证套件：前端客户端与工具边界加固（P3-129）
 *
 * 覆盖：
 *   · utils/format.ts          严格数值/心情/孕周/血压/状态/睡眠/宫缩/填写判据
 *   · utils/weight-unit.ts     空白/十六进制/负数拒绝、跨标签页 storage.clear
 *   · utils/record-visibility.ts 自定义 id 长度/数量上限、脏清单裁剪、只读副本、storage.clear
 *   · utils/logger.ts          级别白名单、环形缓冲、循环引用/BigInt、limit 语义、导出不死循环
 *   · utils/image-compress.ts  非法尺寸/超时/选项、文件名清洗、候选尺寸不超 maxDimension、canvas 异常
 *   · utils/diary-html.ts      非字符串拒绝、data:/blob: 图片清洗、target=_blank rel 补全
 *   · api/photo.ts             id 编码、进度夹取、options 兜底
 *   · api/client.ts            空/HTML 响应拒绝、非对象错误兜底、401 纯文本翻译
 *
 * 用法：node tools/verify/verify_frontend_client_utils_hardening.js
 * 可选环境变量（指向改前/退化副本做 Red/Break Check，相对仓库根或绝对路径）：
 *   PJ_P3_129_FORMAT / _WEIGHT / _VISIBILITY / _LOGGER / _IMAGE / _DIARY_HTML / _PHOTO / _CLIENT
 *
 * 说明：直接读 TypeScript 源码用前端本地 esbuild 打包，在 Node 里注入最小依赖桩执行；
 *       不依赖浏览器、不写仓库文件、不改 app/ui 构建产物。
 */
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')

const ROOT = path.resolve(__dirname, '..', '..')
const FRONT = path.join(ROOT, 'frontend')
const esbuild = require(path.join(FRONT, 'node_modules', 'esbuild'))
const createFrontRequire = Module.createRequire(path.join(FRONT, 'package.json'))

let pass = 0
let fail = 0
const failures = []
const say = console.log.bind(console)

function ok(name, cond, detail) {
  if (cond) {
    pass++
    say(`  ✓ ${name}`)
  } else {
    fail++
    failures.push(name + (detail ? `：${detail}` : ''))
    say(`  ✗ ${name}${detail ? `：${detail}` : ''}`)
  }
}

function pick(rel, envName) {
  const custom = process.env[envName]
  const file = custom ? path.resolve(ROOT, custom) : path.join(ROOT, rel)
  return { file, source: fs.readFileSync(file, 'utf8'), baseDir: path.dirname(path.join(ROOT, rel)) }
}

/**
 * 用 esbuild 把 TS 模块打成 CJS 后注入依赖桩执行。
 * sourcePath 可指向 .tmp 里的改前/退化副本，但 resolveDir 仍用原文件目录，
 * 这样副本里的 `./record-types` 等相对导入仍能解析到真实源码。
 */
function loadTs(rel, envName, opts = {}) {
  const { file, source, baseDir } = pick(rel, envName)
  const externals = Object.keys(opts.stubs || {})
  const built = esbuild.buildSync({
    stdin: { contents: source, resolveDir: baseDir, sourcefile: path.basename(rel), loader: 'ts' },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    external: externals,
    define: { 'import.meta.env.DEV': opts.dev ? 'true' : 'false' },
    logLevel: 'silent',
  })
  const code = built.outputFiles[0].text
  const mod = { exports: {} }
  const frontReq = createFrontRequire
  const req = (id) => {
    if (opts.stubs && Object.prototype.hasOwnProperty.call(opts.stubs, id)) return opts.stubs[id]
    return frontReq(id)
  }
  new Function('module', 'exports', 'require', '__filename', '__dirname', code)(
    mod, mod.exports, req, file, baseDir,
  )
  return mod.exports
}

function fakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(String(k), String(v)) },
    removeItem(k) { map.delete(k) },
    clear() { map.clear() },
  }
}

function makeVueStub() {
  return {
    ref: (v) => ({ value: v }),
    computed: (getter) => ({
      get value() { return getter() },
    }),
  }
}

async function rejectsWith(promise, matcher, label) {
  let err = null
  try {
    await promise
  } catch (e) {
    err = e
  }
  assert(err, `${label || 'promise'} 应当 reject，实际 resolve`)
  const msg = err && typeof err.message === 'string' ? err.message : String(err)
  if (matcher instanceof RegExp) assert(matcher.test(msg), `${label || 'reject'} 消息不符：${msg}`)
  else if (typeof matcher === 'function') assert(matcher(err), `${label || 'reject'} 断言失败：${msg}`)
  else if (typeof matcher === 'string') assert.strictEqual(msg, matcher)
  return err
}

async function isRejected(promise, matcher) {
  try {
    await rejectsWith(promise, matcher)
    return true
  } catch {
    return false
  }
}

function call(fn) {
  try { return fn() } catch { return '__THREW__' }
}

(async () => {
  // =========================================================================
  // 一、format.ts
  // =========================================================================
  console.log('\n[format.ts]')
  {
    const m = loadTs('frontend/src/utils/format.ts', 'PJ_P3_129_FORMAT', { stubs: { dayjs: createFrontRequire('dayjs') } })

    const t1 = m.parseServerTime('2026-11-05 01:14:10')
    const t1b = m.parseServerTime('2026-11-05  01:14:10')
    ok('F1 parseServerTime 把无时区时间按 UTC 解析，且容忍多空格',
      t1.isValid() && t1.toISOString() === '2026-11-05T01:14:10.000Z'
      && t1b.isValid() && t1b.toISOString() === '2026-11-05T01:14:10.000Z')
    ok('F2 parseServerTime 非字符串/空串返回 Invalid Date 而不是强转',
      !m.parseServerTime(null).isValid() && !m.parseServerTime(undefined).isValid()
      && !m.parseServerTime('   ').isValid() && !m.parseServerTime(123).isValid()
      && !m.parseServerTime({}).isValid())

    ok('F3 formatWeight 拒绝 NaN/Infinity/负数/布尔/数组/对象/十六进制与空白',
      call(() => m.formatWeight(NaN)) === '--' && call(() => m.formatWeight(Infinity)) === '--'
      && call(() => m.formatWeight(-1)) === '--' && call(() => m.formatWeight('   ')) === '--'
      && call(() => m.formatWeight(true)) === '--' && call(() => m.formatWeight([60])) === '--'
      && call(() => m.formatWeight({})) === '--' && call(() => m.formatWeight('0x10')) === '--'
      && call(() => m.formatWeight('1e2')) === '--')
    ok('F4 formatWeight 保留正常值与 0 的展示',
      call(() => m.formatWeight(60.26)) === '60.3 kg' && call(() => m.formatWeight(0)) === '0.0 kg'
      && call(() => m.formatWeight('60.5')) === '60.5 kg')

    ok('F5 formatBloodPressure 非字符串/空白/控制字符返回 --/--，正常值 trim 并限长',
      m.formatBloodPressure(null) === '--/--' && m.formatBloodPressure({}) === '--/--'
      && m.formatBloodPressure(['120/80']) === '--/--' && m.formatBloodPressure('   ') === '--/--'
      && m.formatBloodPressure(' 120/80 ') === '120/80'
      && m.formatBloodPressure('12\u0000/80') === '12/80'
      && m.formatBloodPressure('1'.repeat(60)).length === 32)

    ok('F6 formatGestationalWeek 拒绝越界/小数/NaN/非数字并返回 --',
      m.formatGestationalWeek(38, 4) === '38周4天'
      && m.formatGestationalWeek(0, 0) === '0周0天'
      && m.formatGestationalWeek(43, 0) === '--' && m.formatGestationalWeek(-1, 0) === '--'
      && m.formatGestationalWeek(38.5, 0) === '--' && m.formatGestationalWeek(38, 7) === '--'
      && m.formatGestationalWeek(38, -1) === '--' && m.formatGestationalWeek(NaN, 0) === '--'
      && m.formatGestationalWeek(38, {}).toString() === '--')

    const moodObj = { valueOf: () => 4 }
    ok('F7 getMoodEmoji/getMoodLabel 只认 1~5 整数，拒绝小数/0/越界/十六进制/数组/对象',
      m.getMoodEmoji(4) === '😊' && m.getMoodEmoji(' 4 ') === '😊'
      && m.getMoodEmoji(0) === '' && m.getMoodEmoji(6) === '' && m.getMoodEmoji('4.5') === ''
      && m.getMoodEmoji('0x4') === '' && m.getMoodEmoji([4]) === '' && m.getMoodEmoji(moodObj) === ''
      && m.getMoodLabel(4) === '不错' && m.getMoodLabel('4') === '不错'
      && m.getMoodLabel(0) === '' && m.getMoodLabel('0x4') === '' && m.getMoodLabel([4]) === '')

    ok('F8 normalizeSleepQuality/ContractionPain 拒绝对象/数组/布尔/数字/Symbol 的 String() 隐式转换',
      m.normalizeSleepQuality({ toString: () => 'good' }) === ''
      && m.normalizeSleepQuality(['good']) === '' && m.normalizeSleepQuality(true) === ''
      && m.normalizeSleepQuality(3) === '' && m.normalizeSleepQuality(Symbol('good')) === ''
      && m.normalizeContractionPain({ toString: () => '明显' }) === ''
      && m.normalizeContractionPain(['明显']) === '' && m.normalizeContractionPain(false) === ''
      && m.normalizeContractionPain(2) === '' && m.normalizeSleepQuality(' 好 ') === 'good'
      && m.normalizeContractionPain(' 中度 ') === '明显')

    ok('F9 getStatusColor/getStatusText 对状态 trim + 小写，非字符串回落默认',
      m.getStatusText(' HIGH ') === '偏高' && m.getStatusColor(' HIGH ') === '#FF4D4F'
      && m.getStatusText('Low') === '偏低' && m.getStatusText(null) === '--'
      && m.getStatusColor({}) === '#9CA3AF')

    ok('F10 胎动/宫缩填写判据拒绝空白串/NaN/对象，保留 0 与 true',
      m.hasFetalMovementData({ fetal_movement_count: '   ' }) === false
      && m.hasFetalMovementData({ fetal_movement_count: NaN }) === false
      && m.hasFetalMovementData({ fetal_movement_count: {} }) === false
      && m.hasFetalMovementData({ fetal_movement_count: 0 }) === true
      && m.hasContractionData({ contraction_pain: '' }) === false
      && m.hasContractionData({ contraction_pain: '   ' }) === false
      && m.hasContractionData({ contraction_count: 0 }) === true
      && m.hasContractionData({ contraction_pain: 'medium' }) === true)
  }

  // =========================================================================
  // 二、weight-unit.ts
  // =========================================================================
  console.log('\n[weight-unit.ts]')
  {
    const storage = fakeStorage()
    const listeners = []
    global.localStorage = storage
    global.window = { addEventListener: (ev, fn) => { if (ev === 'storage') listeners.push(fn) } }
    const m = loadTs('frontend/src/utils/weight-unit.ts', 'PJ_P3_129_WEIGHT', {
      stubs: { vue: makeVueStub() },
    })

    ok('W1 weightToKg 拒绝空白串/十六进制/科学计数/布尔/数组/对象/负数/NaN/Infinity',
      m.weightToKg('   ') === null && m.weightToKg('0x10') === null && m.weightToKg('1e2') === null
      && m.weightToKg(true) === null && m.weightToKg([]) === null && m.weightToKg({}) === null
      && m.weightToKg(-1) === null && m.weightToKg(NaN) === null && m.weightToKg(Infinity) === null
      && m.weightToKg('121', 'jin') === 60.5 && m.weightToKg('60.5', 'kg') === 60.5
      && m.weightToKg(0, 'kg') === 0)

    ok('W2 weightDisplay 拒绝非法/负数/超 1000kg，并保持 kg/斤正常换算',
      m.weightDisplay(NaN) === null && m.weightDisplay(Infinity) === null
      && m.weightDisplay(-1) === null && m.weightDisplay(1001) === null
      && m.weightDisplay('   ') === null && m.weightDisplay(true) === null
      && m.weightDisplay([60]) === null && m.weightDisplay({}) === null
      && m.weightDisplay(60.25, 'kg') === 60.3 && m.weightDisplay(60.25, 'jin') === 120.5)

    ok('W3 formatWeightDisplay 非法值返回空串，正常值带单位',
      m.formatWeightDisplay(null) === '' && m.formatWeightDisplay(-2) === ''
      && m.formatWeightDisplay(60.2, 'kg') === '60.2 kg'
      && m.formatWeightDisplay(60.2, 'jin') === '120.4 斤'
      && m.formatWeightDisplay(121, 'jin') === '242 斤')

    ok('W4 weightInputBounds 按单位返回区间，未知单位回落 kg 区间',
      JSON.stringify(m.weightInputBounds('kg')) === JSON.stringify({ min: 30, max: 200 })
      && JSON.stringify(m.weightInputBounds('jin')) === JSON.stringify({ min: 60, max: 400 })
      && JSON.stringify(m.weightInputBounds('lb')) === JSON.stringify({ min: 30, max: 200 }))

    m.setWeightUnit('kg')
    m.setWeightUnit('JIN')
    ok('W5 setWeightUnit 忽略非法单位（不悄悄把偏好改回 kg/写坏存储）',
      m.weightUnit.value === 'kg' && storage.getItem(m.WEIGHT_UNIT_STORAGE_KEY) === 'kg')
    m.setWeightUnit('jin')
    ok('W6 setWeightUnit 合法值写入 ref 与 localStorage',
      m.weightUnit.value === 'jin' && storage.getItem(m.WEIGHT_UNIT_STORAGE_KEY) === 'jin')

    ok('W7 storage 事件捕获同一设备其它标签页的单位变化',
      listeners.length === 1
      && (listeners[0]({ key: m.WEIGHT_UNIT_STORAGE_KEY, newValue: 'kg' }), m.weightUnit.value === 'kg')
      && (listeners[0]({ key: m.WEIGHT_UNIT_STORAGE_KEY, newValue: 'jin' }), m.weightUnit.value === 'jin')
      && (listeners[0]({ key: m.WEIGHT_UNIT_STORAGE_KEY, newValue: 'lb' }), m.weightUnit.value === 'kg'))

    storage.setItem(m.WEIGHT_UNIT_STORAGE_KEY, 'jin')
    m.setWeightUnit('jin')
    storage.clear()
    listeners[0]({ key: null, newValue: null })
    ok('W8 localStorage.clear()（key=null）时回落读取存储 → kg，不保留内存旧值',
      m.weightUnit.value === 'kg')
  }

  // =========================================================================
  // 三、record-visibility.ts
  // =========================================================================
  console.log('\n[record-visibility.ts]')
  {
    const storage = fakeStorage()
    const listeners = []
    global.localStorage = storage
    global.window = { addEventListener: (ev, fn) => { if (ev === 'storage') listeners.push(fn) } }
    const m = loadTs('frontend/src/utils/record-visibility.ts', 'PJ_P3_129_VISIBILITY', {
      stubs: { vue: makeVueStub() },
    })
    const baseTotal = m.totalRecordTypeCount.value
    const key = m.HIDDEN_RECORD_TYPES_KEY

    m.registerCustomRecordTypeIds(null)
    m.registerCustomRecordTypeIds([123, 'x', '', 'cr_aaa111', 'cr_aaa111', 'cr_' + 'a'.repeat(70)])
    ok('V1 registerCustomRecordTypeIds 容忍非数组/非字符串/重复/超长 id，只登记合法且去重',
      m.totalRecordTypeCount.value === baseTotal + 1 && m.isRecordTypeVisible('cr_aaa111') === true)
    const tooLongId = 'cr_' + 'a'.repeat(62)
    ok('V2 自定义 id 超过 64 字符被拒（looksLikeCustomId 长度上限）',
      tooLongId.length === 65
      && (m.registerCustomRecordTypeIds(['cr_aaa111', tooLongId]), m.totalRecordTypeCount.value === baseTotal + 1))

    m.setRecordTypesVisible(['sleep'], true)
    m.setRecordTypesVisible(['sleep'], false)
    ok('V3 隐藏/显示已知记录项工作正常并落盘',
      m.hiddenRecordTypes.value.includes('sleep') && m.hiddenRecordTypeCount.value >= 1
      && JSON.parse(storage.getItem(key)).includes('sleep'))
    m.setRecordTypeVisible('sleep', true)
    ok('V4 单个记录项恢复显示后从隐藏清单移除', !m.hiddenRecordTypes.value.includes('sleep'))

    const copy = m.hiddenRecordTypes.value
    copy.push('water')
    ok('V5 hiddenRecordTypes 返回副本，外部 push 不会改内部状态/存储',
      !m.hiddenRecordTypes.value.includes('water') && !(JSON.parse(storage.getItem(key) || '[]')).includes('water'))

    const before = JSON.stringify(m.hiddenRecordTypes.value)
    const v6a = call(() => m.setRecordTypesVisible(null, true))
    const v6b = call(() => m.setRecordTypesVisible(['sleep'], 'yes'))
    const v6c = call(() => m.setRecordTypeVisible(123, true))
    ok('V6 setRecordTypesVisible/setRecordTypeVisible 拒绝非数组/非布尔/非字符串参数而不抛错',
      v6a !== '__THREW__' && v6b !== '__THREW__' && v6c !== '__THREW__'
      && JSON.stringify(m.hiddenRecordTypes.value) === before)

    // storage.clear：内存中的旧隐藏项必须清掉
    m.setRecordTypesVisible(['sleep'], false)
    storage.clear()
    listeners[0]({ key: null, newValue: null })
    ok('V7 localStorage.clear()（key=null）时重新读取并清空隐藏清单',
      m.hiddenRecordTypes.value.length === 0)

    // 脏清单裁剪 + 数量上限：重新加载一份模块，预置 600 个合法 cr_ id
    const raw = ['sleep', 'sleep', '__proto__', 'cr_aaa111', 'cr_' + 'b'.repeat(60)]
    for (let i = 0; i < 610; i++) raw.push('cr_' + i.toString(16).padStart(8, '0'))
    const storage2 = fakeStorage({ [key]: JSON.stringify(raw) })
    global.localStorage = storage2
    global.window = { addEventListener: () => {} }
    const m2 = loadTs('frontend/src/utils/record-visibility.ts', 'PJ_P3_129_VISIBILITY', {
      stubs: { vue: makeVueStub() },
    })
    ok('V8 预置超大脏数组被裁剪到 ≤500 且只保留合法去重 id',
      m2.hiddenRecordTypes.value.length <= 500
      && m2.hiddenRecordTypes.value.length > 0
      && !m2.hiddenRecordTypes.value.includes('__proto__')
      && new Set(m2.hiddenRecordTypes.value).size === m2.hiddenRecordTypes.value.length
      && m2.hiddenRecordTypes.value[0] === 'sleep')

    const storage3 = fakeStorage()
    global.localStorage = storage3
    global.window = { addEventListener: () => {} }
    const m3 = loadTs('frontend/src/utils/record-visibility.ts', 'PJ_P3_129_VISIBILITY', {
      stubs: { vue: makeVueStub() },
    })
    const base3 = m3.totalRecordTypeCount.value
    const many = []
    for (let i = 0; i < 90; i++) many.push('cr_' + i.toString(16).padStart(8, '0'))
    m3.registerCustomRecordTypeIds(many)
    ok('V9 registerCustomRecordTypeIds 最多登记 64 个自定义 id（不无限膨胀）',
      m3.totalRecordTypeCount.value - base3 === 64)
  }

  // =========================================================================
  // 四、logger.ts
  // =========================================================================
  console.log('\n[logger.ts]')
  {
    const calls = []
    const origConsole = { log: console.log, info: console.info, warn: console.warn, error: console.error }
    const capture = (level) => (...args) => calls.push([level, ...args])
    console.log = capture('log'); console.info = capture('info')
    console.warn = capture('warn'); console.error = capture('error')
    try {
      const m = loadTs('frontend/src/utils/logger.ts', 'PJ_P3_129_LOGGER', {})
      const L = m.default

      m.setLogLevel('verbose')
      L.debug('测试', 'invalid-level-should-be-ignored')
      ok('L1 setLogLevel 忽略非法级别；非法值不会把阈值比较变成 undefined 放行 debug',
        !m.getLogBuffer({ limit: 200 }).some((e) => e.message === 'invalid-level-should-be-ignored'))
      m.setLogLevel('debug')
      L.debug('测试', 'debug-visible')
      ok('L2 setLogLevel 合法值生效', m.getLogBuffer({ limit: 200 }).some((e) => e.message === 'debug-visible'))

      L.info({ toString: () => 'CAT\u0000\u0007' + 'x'.repeat(80) }, { toString: () => 'm\u0000\u200b' + 'y'.repeat(5000) })
      let entry = m.getLogBuffer({ limit: 1 })[0]
      ok('L3 日志类别/消息做安全字符串化、去控制/零宽字符并限长（40 / 4000）',
        entry.category.length <= 40 && !/[\u0000-\u001f\u007f\u200b]/.test(entry.category)
        && entry.message.length <= 4000 && !/[\u0000\u200b]/.test(entry.message))
      L.info('测试', Symbol('sym'))
      entry = m.getLogBuffer({ limit: 1 })[0]
      ok('L4 Symbol 消息不抛错，落成 [symbol]', entry.message === '[symbol]')

      const bigObj = { a: 1, big: 10n, fn: () => 1, sym: Symbol('s') }
      bigObj.self = bigObj
      bigObj.constructor = 'should-skip'
      L.info('数据', '循环对象', bigObj)
      entry = m.getLogBuffer({ limit: 1 })[0]
      ok('L5 data 安全深拷贝：循环引用/BigInt/函数/Symbol/constructor 键不拖垮日志',
        entry.data.a === 1 && entry.data.big === '10n' && entry.data.fn === '[function]'
        && entry.data.sym === '[symbol]' && entry.data.self === '[循环引用]'
        && !Object.prototype.hasOwnProperty.call(entry.data, 'constructor'))
      const mutable = { nested: { x: 1 } }
      L.info('数据', '外部可变对象', mutable)
      mutable.nested.x = 99
      entry = m.getLogBuffer({ limit: 1 })[0]
      ok('L6 外部修改原对象不影响缓冲区已存数据', entry.data.nested.x === 1)

      let exported = ''
      let exportThrew = false
      try { exported = m.exportLogs() } catch { exportThrew = true }
      const lines = exported.split('\n').filter(Boolean)
      let parsedOk = true
      try { lines.forEach((l) => JSON.parse(l)) } catch { parsedOk = false }
      ok('L7 exportLogs 对循环对象/BigInt 不抛错，导出每行均为合法 JSON',
        !exportThrew && lines.length >= 5 && parsedOk && exported.includes('10n'))

      for (let i = 0; i < 6; i++) L.info('LIMIT', `l${i}`)
      const totalNow = m.getLogBuffer({ limit: 1000 }).length
      ok('L8 getLogBuffer limit=0 返回空、负数按 0、NaN 回落默认 50、小数取整',
        m.getLogBuffer({ limit: 0 }).length === 0
        && m.getLogBuffer({ limit: -3 }).length === 0
        && m.getLogBuffer({ limit: 1.9 }).length === 1
        && m.getLogBuffer({ limit: NaN }).length === Math.min(50, totalNow)
        && m.getLogBuffer({ limit: NaN }).length > 0)
      const beforeBad = m.getLogBuffer({ limit: 200, level: 'verbose' }).length
      const afterBad = m.getLogBuffer({ limit: 200 }).length
      ok('L9 非法 level 过滤被忽略，不会把结果过滤成空/异常',
        beforeBad === afterBad && afterBad > 0)
      const copied = m.getLogBuffer({ limit: 1 })
      copied[0].message = 'hacked'
      ok('L10 getLogBuffer 返回条目副本，外部改字段不污染内部缓冲',
        m.getLogBuffer({ limit: 1 })[0].message !== 'hacked')

      for (let i = 0; i < 210; i++) L.info('CAP', `c${i}`)
      ok('L11 环形缓冲区上限 200 条', m.getLogBuffer({ limit: 1000 }).length === 200)
      ok('L12 getSessionId 稳定且非空', m.getSessionId() === L.getSessionId() && /^fe_/.test(m.getSessionId()))
    } finally {
      console.log = origConsole.log; console.info = origConsole.info
      console.warn = origConsole.warn; console.error = origConsole.error
    }
  }

  // =========================================================================
  // 五、image-compress.ts
  // =========================================================================
  console.log('\n[image-compress.ts]')
  {
    const m = loadTs('frontend/src/utils/image-compress.ts', 'PJ_P3_129_IMAGE', {})
    const finiteDims = (d) => Number.isFinite(d.width) && Number.isFinite(d.height)
      && d.width >= 1 && d.height >= 1 && d.width <= 8192 && d.height <= 8192

    const d1 = m.fitImageDimensions(NaN, 100, 800)
    const d2 = m.fitImageDimensions(4000, 3000, Infinity)
    const d3 = m.fitImageDimensions(-10, -20, -1)
    const d4 = m.fitImageDimensions(12000, 9000, 2560)
    const d5 = m.fitImageDimensions(4000, 3000, 2560)
    const d6 = m.fitImageDimensions(100, 100, 999999)
    ok('I1 fitImageDimensions 非法尺寸/Infinity/负数不产生 NaN/Infinity，输出夹在 1~8192',
      finiteDims(d1) && finiteDims(d2) && finiteDims(d3) && finiteDims(d4) && finiteDims(d5) && finiteDims(d6)
      && d1.width === 1 && d1.height === 100 && d2.width === 2560 && d2.height === 1920)
    ok('I2 fitImageDimensions 高像素原图保持比例，不被先截成正方形',
      d4.width === 2560 && d4.height === 1920 && d5.width === 2560 && d5.height === 1920
      && d6.width === 100 && d6.height === 100)

    const i3a = await isRejected(m.prepareDiaryImage(null), /图片文件无效/)
    const i3b = await isRejected(m.prepareDiaryImage({ size: NaN }), /图片文件无效/)
    const i3c = await isRejected(m.prepareDiaryImage({ size: -1 }), /图片文件无效/)
    const i3d = await isRejected(m.prepareDiaryImage({ size: Infinity }), /图片文件无效/)
    ok('I3 prepareDiaryImage 对 null/NaN/负/Infinity 文件大小返回可读错误，不抛 TypeError',
      i3a && i3b && i3c && i3d)

    let small = null
    let i4ok = false
    try {
      small = await m.prepareDiaryImage({ size: 10, name: 'a.png' }, null)
      i4ok = small.compressed === false && small.size === 10
    } catch { i4ok = false }
    ok('I4 options=null 时按默认上限处理，小文件原样返回不崩溃', i4ok)

    const i5a = await isRejected(
      m.prepareDiaryImage({ size: 230 * 1024 * 1024, name: 'huge.jpg' }, { maxBytes: 1024, maxInputBytes: 512 }),
      /200MB/,
    )
    const i5b = await isRejected(
      m.prepareDiaryImage({ size: 6 * 1024 * 1024, name: '6m.jpg' }, { maxBytes: 1e12 }),
      /5MB/,
    )
    ok('I5 非法 options（maxInputBytes<maxBytes / 超大 maxBytes）回落默认，不绕过 5MB/200MB 边界',
      i5a && i5b)

    // 模拟浏览器最小环境，验证压缩、尺寸夹取、文件名清洗与内存释放
    const envBackup = {
      window: global.window, document: global.document, URL: global.URL,
      Image: global.Image, File: global.File,
    }
    const draws = []
    let revoked = 0
    let lastImg = null
    const fakeCtx = {
      fillStyle: '', fillRect() {},
      drawImage() {},
    }
    const makeCanvas = (mode = 'ok') => ({
      width: 0, height: 0,
      getContext() { if (mode === 'throw') throw new Error('ctx boom'); return mode === 'null' ? null : fakeCtx },
      toBlob(cb, type, q) {
        draws.push({ width: this.width, height: this.height, q })
        const size = mode === 'probe' ? (this.width > 512 ? 200 : 2000) : 1000
        cb({ size })
      },
    })
    global.window = {}
    global.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => { revoked++ } }
    global.Image = class {
      constructor() { lastImg = this; this._src = ''; this.naturalWidth = 4000; this.naturalHeight = 3000 }
      set src(v) { this._src = v; setTimeout(() => { if (this.onload) this.onload() }, 0) }
      get src() { return this._src }
      removeAttribute(n) { if (n === 'src') this._src = '' }
    }
    global.File = class {
      constructor(parts, name, opts) { this.size = parts[0].size; this.name = name; this.type = opts.type }
    }

    let lastCanvas = null
    global.document = {
      createElement() { lastCanvas = makeCanvas('ok'); return lastCanvas },
    }
    const bigFile = { name: '../../evil\u0000<>:"|?*\n.jpg', size: 6 * 1024 * 1024 }
    const res = await m.prepareDiaryImage(bigFile, {
      maxBytes: 1024 * 1024, maxInputBytes: 10 * 1024 * 1024, maxDimension: 512,
    })
    const maxDrawSide = Math.max(...draws.map((d) => Math.max(d.width, d.height)))
    ok('I6 maxDimension<800 时候选尺寸不超过 maxDimension，且按比例缩放',
      draws.length > 0 && draws[0].width === 512 && draws[0].height === 384 && maxDrawSide <= 512)
    ok('I7 输出文件名清洗路径穿越/控制字符/非法字符并保留 .jpg，尺寸有效',
      res.compressed === true && /\.jpg$/.test(res.file.name)
      && !/[\\/\u0000<>:"|?*\n]/.test(res.file.name) && res.width <= 512 && res.height <= 384)
    ok('I8 压缩结束释放 canvas 位图与已解码原图（width=0 / src 清空 / URL.revokeObjectURL）',
      lastCanvas.width === 0 && lastCanvas.height === 0 && revoked >= 1
      && lastImg && lastImg._src === '')
    ok('I9 toBlob 质量参数有限且在 (0,1] 范围', draws.every((d) => typeof d.q === 'number' && d.q > 0 && d.q <= 1))

    // 第一档 512 压不进 maxBytes（2000>1024），下一档如果没夹 maxDimension 就会放大到 2048；夹住后只会重试 512 直至失败
    draws.length = 0
    global.document = { createElement() { return makeCanvas('probe') } }
    const probeRejected = await isRejected(
      m.prepareDiaryImage({ name: 'probe.jpg', size: 6 * 1024 * 1024 }, {
        maxBytes: 1024, maxInputBytes: 10 * 1024 * 1024, maxDimension: 512,
      }),
      /压缩后仍超过/,
    )
    const probeMaxSide = draws.length ? Math.max(...draws.map((d) => Math.max(d.width, d.height))) : 0
    ok('I6b 首档超限继续降档时，候选尺寸仍不超过 maxDimension（不会放大到 2048）',
      probeRejected && draws.length > 0 && probeMaxSide <= 512)

    lastCanvas = makeCanvas('throw')
    global.document = { createElement() { return lastCanvas } }
    const i10ok = await isRejected(
      m.prepareDiaryImage({ name: 'x.jpg', size: 6 * 1024 * 1024 }, {
        maxBytes: 1024 * 1024, maxInputBytes: 10 * 1024 * 1024,
      }),
      /不支持图片压缩/,
    )
    ok('I10 getContext 抛异常翻译为中文提示且 canvas 仍在 finally 释放',
      i10ok && lastCanvas.width === 0 && lastCanvas.height === 0)

    global.window = envBackup.window; global.document = envBackup.document
    global.URL = envBackup.URL; global.Image = envBackup.Image; global.File = envBackup.File
  }

  // =========================================================================
  // 六、diary-html.ts
  // =========================================================================
  console.log('\n[diary-html.ts]')
  {
    const createDOMPurify = createFrontRequire('dompurify')
    const { JSDOM } = createFrontRequire('jsdom')
    const domWindow = new JSDOM('').window
    const purifier = createDOMPurify(domWindow)
    const m = loadTs('frontend/src/utils/diary-html.ts', 'PJ_P3_129_DIARY_HTML', {
      stubs: { dompurify: { __esModule: true, default: purifier } },
    })

    ok('D1 sanitizeDiaryHtml 非字符串/null/空返回空串；isDiaryHtmlContent 非字符串 false',
      m.sanitizeDiaryHtml(null) === '' && m.sanitizeDiaryHtml(undefined) === ''
      && m.sanitizeDiaryHtml(123) === '' && m.sanitizeDiaryHtml({ a: 1 }) === ''
      && m.isDiaryHtmlContent(null) === false && m.isDiaryHtmlContent(123) === false
      && m.isDiaryHtmlContent({}) === false && m.isDiaryHtmlContent('<p>x</p>') === true)

    const htmlOut = m.sanitizeDiaryHtml('<p>ok<span style="color:red">x</span><script>alert(1)</script></p>')
    ok('D2 常态白名单清洗：script 标签与 style 属性被去掉，正文与允许的 span 保留',
      htmlOut.includes('ok') && htmlOut.includes('x') && !/<script/i.test(htmlOut)
      && !/alert\(1\)/i.test(htmlOut) && !/style=/i.test(htmlOut) && /<span>/i.test(htmlOut))

    const dataImg = m.sanitizeDiaryHtml('<img src="data:image/png;base64,AAAA">')
    const dataSvg = m.sanitizeDiaryHtml('<img src="DATA:image/svg+xml,<svg onload=alert(1)>">')
    const blobImg = m.sanitizeDiaryHtml('<img src="blob:https://x/y">')
    const httpImg = m.sanitizeDiaryHtml('<img src="https://example.com/a.png">')
    ok('D3 img 的 data:/blob:（含大小写载荷）被清掉，https 图片保留',
      !/data:/i.test(dataImg) && !/data:/i.test(dataSvg) && !/onload/i.test(dataSvg)
      && !/blob:/i.test(blobImg) && httpImg.includes('https://example.com/a.png'))

    const blank = m.sanitizeDiaryHtml('<a href="https://example.com" target="_blank">x</a>')
    ok('D4 target=_blank 自动补 rel=noopener noreferrer',
      /target="?_blank"?/i.test(blank) && /noopener/i.test(blank) && /noreferrer/i.test(blank))

    const dedup = m.sanitizeDiaryHtml('<a href="https://e.com" target="_blank" rel="noopener">x</a>')
    const relMatch = /rel="([^"]*)"/i.exec(dedup)
    const relWords = relMatch ? relMatch[1].split(/\s+/) : []
    ok('D5 target=_blank 补 rel 去重（不重复出现 noopener）',
      relWords.filter((w) => w === 'noopener').length === 1 && relWords.includes('noreferrer'))

    const topTarget = m.sanitizeDiaryHtml('<a href="https://e.com" target="_top">x</a>')
    const jsLink = m.sanitizeDiaryHtml('<a href="javascript:alert(1)">x</a>')
    ok('D6 非 _blank 的 target 被移除；javascript: 链接被清洗',
      !/target=/i.test(topTarget) && !/javascript:/i.test(jsLink) && !/href=/i.test(jsLink))
  }

  // =========================================================================
  // 七、api/photo.ts
  // =========================================================================
  console.log('\n[api/photo.ts]')
  {
    const calls = []
    const clientStub = {
      __esModule: true,
      default: {
        post: (...args) => { calls.push(['post', ...args]); return Promise.resolve({}) },
        get: (...args) => { calls.push(['get', ...args]); return Promise.resolve({}) },
        put: (...args) => { calls.push(['put', ...args]); return Promise.resolve({}) },
        delete: (...args) => { calls.push(['delete', ...args]); return Promise.resolve({}) },
      },
    }
    const m = loadTs('frontend/src/api/photo.ts', 'PJ_P3_129_PHOTO', {
      stubs: {
        './client': clientStub,
        '@/utils/api-base': { getApiBase: () => '/app/pregnancyjournal/api/v1' },
      },
    })
    const api = m.photoApi
    const evil = 'a/b?c#d'
    const enc = encodeURIComponent(evil)

    api.get(evil); api.update(evil, { x: 1 }); api.delete(evil)
    ok('P1 get/update/delete 的 id 路径段被 encodeURIComponent',
      calls.some((c) => c[0] === 'get' && c[1] === `/photos/${enc}`)
      && calls.some((c) => c[0] === 'put' && c[1] === `/photos/${enc}`)
      && calls.some((c) => c[0] === 'delete' && c[1] === `/photos/${enc}`))
    ok('P2 fileUrl/thumbnailUrl 的 id 也被编码，不注入路径/query',
      api.fileUrl(evil) === `/app/pregnancyjournal/api/v1/photos/${enc}/file`
      && api.thumbnailUrl(evil) === `/app/pregnancyjournal/api/v1/photos/${enc}/thumbnail`
      && api.fileUrl('../x') === `/app/pregnancyjournal/api/v1/photos/..%2Fx/file`)

    calls.length = 0
    const progress = []
    api.upload({}, (pct, loaded, total) => progress.push([pct, loaded, total]), {
      timeoutMs: 99 * 60 * 1000, signal: 'sig',
    })
    const opts = calls[0][3]
    opts.onUploadProgress({ loaded: 150, total: 100 })
    opts.onUploadProgress({ loaded: 50, total: 0 })
    opts.onUploadProgress({ loaded: 50 })
    opts.onUploadProgress({ loaded: -5, total: 100 })
    opts.onUploadProgress({ loaded: 0, total: 100 })
    ok('P3 上传进度百分比夹在 0~100，负数/非法/缺 total 忽略，保留 raw loaded/total',
      progress.length === 2
      && JSON.stringify(progress[0]) === JSON.stringify([100, 150, 100])
      && JSON.stringify(progress[1]) === JSON.stringify([0, 0, 100]))
    ok('P4 timeoutMs 封顶 30 分钟、signal 透传',
      opts.timeout === 30 * 60 * 1000 && opts.signal === 'sig')

    calls.length = 0
    const p5results = [
      call(() => api.upload({}, undefined, null)),
      call(() => api.upload({}, undefined, { timeoutMs: -1 })),
      call(() => api.upload({}, undefined, { timeoutMs: Infinity })),
    ]
    ok('P5 upload options=null/负数/Infinity 回落 120000 不抛错',
      p5results.every((r) => r !== '__THREW__')
      && calls.length === 3 && calls.every((c) => c[3] && c[3].timeout === 120000))
  }

  // =========================================================================
  // 八、api/client.ts
  // =========================================================================
  console.log('\n[api/client.ts]')
  {
    const reqHandlers = []
    const resHandlers = []
    const fakeAxios = {
      create: () => ({
        interceptors: {
          request: { use: (a, b) => reqHandlers.push([a, b]) },
          response: { use: (a, b) => resHandlers.push([a, b]) },
        },
      }),
    }
    const logs = []
    const loggerStub = {
      __esModule: true,
      default: {
        debug: (...a) => logs.push(['debug', ...a]),
        info: (...a) => logs.push(['info', ...a]),
        warn: (...a) => logs.push(['warn', ...a]),
        error: (...a) => logs.push(['error', ...a]),
      },
    }
    const m = loadTs('frontend/src/api/client.ts', 'PJ_P3_129_CLIENT', {
      stubs: {
        axios: { __esModule: true, default: fakeAxios },
        '@/utils/logger': loggerStub,
        '@/utils/api-base': { getApiBase: () => '/app/pregnancyjournal/api/v1' },
      },
    })
    void m
    assert.strictEqual(reqHandlers.length, 1, 'request interceptor not registered')
    assert.strictEqual(resHandlers.length, 1, 'response interceptor not registered')
    const reqOk = reqHandlers[0][0]
    const reqFail = reqHandlers[0][1]
    const resOk = resHandlers[0][0]
    const resFail = resHandlers[0][1]

    const valid = { code: 0, data: { list: [1] }, message: 'success' }
    const ret = resOk({ data: valid })
    ok('C1 成功响应（带数字 code 的对象）原样返回', ret === valid)

    const c2a = await isRejected(Promise.resolve().then(() => resOk({ data: { code: 1, message: '业务失败' } })), '业务失败')
    const c2b = await isRejected(Promise.resolve().then(() => resOk({ data: { errno: 8192, errmsg: '网关参数错误' } })), '网关参数错误')
    const c2c = await isRejected(Promise.resolve().then(() => resOk({ data: 'invalid token' })), /登录状态已失效/)
    ok('C2 code!=0 与网关 errno 走原拒绝逻辑，纯文本 invalid token 翻中文', c2a && c2b && c2c)

    const c3a = await isRejected(Promise.resolve().then(() => resOk({ data: '<html><body>login</body></html>' })), /返回格式异常/)
    const c3b = await isRejected(Promise.resolve().then(() => resOk({ data: '' })), /返回为空/)
    const c3c = await isRejected(Promise.resolve().then(() => resOk({ data: null })), /返回格式异常/)
    const c3d = await isRejected(Promise.resolve().then(() => resOk({ data: [1, 2] })), /返回格式异常/)
    const c3e = await isRejected(Promise.resolve().then(() => resOk({ data: { data: [] } })), /返回格式异常/)
    const c3f = await isRejected(Promise.resolve().then(() => resOk({ data: 'plain ok' })), /返回格式异常/)
    ok('C3 空串/HTML 登录页/null/数组/缺 code 对象都不再当成功返回', c3a && c3b && c3c && c3d && c3e && c3f)

    const cfg = { method: 'get', url: '/x', params: { q: 1 } }
    ok('C4 请求拦截器原样返回 config 并记 debug 日志',
      reqOk(cfg) === cfg && logs.some((l) => l[0] === 'debug' && l[2].includes('/x')))
    const c5a = await isRejected(Promise.resolve().then(() => reqFail('boom-string')), 'boom-string')
    const c5b = await isRejected(Promise.resolve().then(() => reqFail(null)), '未知错误')
    const origErr = new Error('orig')
    const c5c = await isRejected(Promise.resolve().then(() => reqFail(origErr)), 'orig')
    ok('C5 请求拦截器错误处理对字符串/null/Error 都返回 Error 不二次崩溃', c5a && c5b && c5c)

    const c6a = await isRejected(Promise.resolve().then(() => resFail('oops-string')), 'oops-string')
    const c6b = await isRejected(Promise.resolve().then(() => resFail(null)), '请求失败')
    const timeoutErr = { code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' }
    const c6c = await isRejected(Promise.resolve().then(() => resFail(timeoutErr)),
      '请求超时：服务端可能仍在处理，请勿重复操作，稍后刷新查看结果')
    ok('C6 响应错误拦截器对非对象错误/超时错误都有确定结果', c6a && c6b && c6c)

    const e401 = { response: { status: 401, data: 'invalid token' }, message: 'Request failed with status code 401' }
    let r401 = null
    try { r401 = await rejectsWith(Promise.resolve().then(() => resFail(e401)), /登录状态已失效/) } catch { r401 = null }
    ok('C7 401 纯文本 invalid token 翻成中文提示并记应用未授权日志',
      !!r401 && r401.message === '登录状态已失效：请刷新页面重新登录后再试'
      && logs.some((l) => l[0] === 'warn' && l[2] === '应用未授权'))

    const e403 = { response: { status: 403, data: { message: '无权限' } }, message: 'Request failed with status code 403' }
    let r403 = null
    try { r403 = await rejectsWith(Promise.resolve().then(() => resFail(e403)), '无权限') } catch { r403 = null }
    ok('C8 JSON 403 仍提取后端 message', !!r403 && r403.message === '无权限')

    const eGateway = { response: { status: 401, data: { errno: 8192, errmsg: '参数错误' } }, message: '401' }
    let rGateway = null
    try { rGateway = await rejectsWith(Promise.resolve().then(() => resFail(eGateway)), '参数错误') } catch { rGateway = null }
    ok('C9 飞牛网关 401 保留 errmsg 并记 FnOS网关未授权',
      !!rGateway && rGateway.message === '参数错误' && logs.some((l) => l[0] === 'warn' && l[2] === 'FnOS网关未授权'))

    const e500 = { response: { status: 500, data: { message: '内部错误' } }, config: { url: '/api/x' } }
    const c10 = await isRejected(Promise.resolve().then(() => resFail(e500)), '内部错误')
    ok('C10 500 仍记录服务器内部错误日志',
      c10 && logs.some((l) => l[0] === 'error' && l[2] === '服务器内部错误' && l[3].url === '/api/x'))

    const e404NoResp = { response: { status: 404, data: {} }, message: '404' }
    const c11 = await isRejected(Promise.resolve().then(() => resFail(e404NoResp)), '404')
    ok('C11 404 空对象响应不误用 data.message，保留原错误消息',
      c11 && logs.some((l) => l[0] === 'warn' && l[2] === '资源不存在'))
  }

  // =========================================================================
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`)
  if (failures.length) {
    console.log('失败项：')
    failures.forEach((f) => console.log(' - ' + f))
  }
  process.exit(fail > 0 ? 1 : 0)
})().catch((e) => {
  console.error(e && e.stack || e)
  process.exit(2)
})