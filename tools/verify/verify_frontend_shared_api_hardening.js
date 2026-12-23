#!/usr/bin/env node
/**
 * 验证套件：前端共享基础设施 / Composables / Store / API 层边界加固（P3-130）
 *
 * 覆盖（23 模块）：
 *   · utils/debounce.ts / scroll.ts / api-base.ts / gestational.ts / record-types.ts
 *   · composables/useResize.ts / useStableKeys.ts / usePhotoUpload.ts / useGestationalAge.ts
 *   · stores/app.ts / stores/pregnancy.ts
 *   · main.ts 全局错误处理
 *   · api 层 11 个模块的路径段编码与分页边界
 *
 * 用法：node tools/verify/verify_frontend_shared_api_hardening.js
 * 可选环境变量：
 *   PJ_P3_130_PRE=<目录>  目录内按文件名放置改前/退化副本（存在则替换对应真实源码；
 *                         Red Check 用全部改前副本，Break Check 用单文件退化副本）
 *
 * 说明：直接读 TypeScript 源码，用 frontend/node_modules/esbuild 打包为 CJS，
 *       在 Node 里注入最小依赖桩执行；不依赖浏览器、不写仓库文件、不改 app/ui。
 */
const assert = require('assert')
const fs = require('fs')
const path = require('path')
const Module = require('module')

const ROOT = path.resolve(__dirname, '..', '..')
const FRONT = path.join(ROOT, 'frontend')
const esbuild = require(path.join(FRONT, 'node_modules', 'esbuild'))
const createFrontRequire = Module.createRequire(path.join(FRONT, 'package.json'))
const dayjs = createFrontRequire('dayjs')

const PRE_DIR = process.env.PJ_P3_130_PRE
  ? path.resolve(ROOT, process.env.PJ_P3_130_PRE)
  : null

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

function fileFor(rel) {
  const real = path.join(ROOT, rel)
  if (PRE_DIR) {
    let base = path.basename(rel)
    if (base === 'pregnancy.ts') {
      base = rel.includes('/stores/') ? 'stores-pregnancy.ts' : 'api-pregnancy.ts'
    }
    const pre = path.join(PRE_DIR, base)
    if (fs.existsSync(pre)) return pre
  }
  return real
}

function loadTs(rel, opts = {}) {
  const file = fileFor(rel)
  const source = fs.readFileSync(file, 'utf8')
  const baseDir = path.dirname(path.join(ROOT, rel))
  const stubs = opts.stubs || {}
  const externals = Object.keys(stubs)
  const define = {
    'import.meta.env.DEV': 'false',
    'import.meta.env.VITE_APP_VERSION': JSON.stringify('0.0.0-test'),
    ...(opts.define || {}),
  }
  const built = esbuild.buildSync({
    stdin: { contents: source, resolveDir: baseDir, sourcefile: path.basename(rel), loader: 'ts' },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    target: 'node18',
    external: externals,
    define,
    logLevel: 'silent',
  })
  const code = built.outputFiles[0].text
  const mod = { exports: {} }
  const req = (id) => {
    if (Object.prototype.hasOwnProperty.call(stubs, id)) return stubs[id]
    return createFrontRequire(id)
  }
  new Function('module', 'exports', 'require', '__filename', '__dirname', code)(
    mod, mod.exports, req, file, baseDir,
  )
  return mod.exports
}

function call(fn) {
  try { return fn() } catch (e) { return e }
}

async function settled(fn) {
  try { return { ok: true, value: await fn() } } catch (e) { return { ok: false, err: e } }
}

function makeFakeStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    map,
    getItem(k) { return map.has(k) ? map.get(k) : null },
    setItem(k, v) { map.set(String(k), String(v)) },
  }
}

function makeVueStub() {
  const hooks = { mounted: [], unmounted: [], disposed: [] }
  const stub = {
    ref: (v) => ({ value: v }),
    reactive: (x) => x,
    computed: (getter) => ({ get value() { return getter() } }),
    onMounted: (fn) => hooks.mounted.push(fn),
    onUnmounted: (fn) => hooks.unmounted.push(fn),
    getCurrentScope: () => true,
    onScopeDispose: (fn) => hooks.disposed.push(fn),
    __hooks: hooks,
  }
  return stub
}

function withFakeTimers(fn) {
  const origSet = global.setTimeout
  const origClear = global.clearTimeout
  let id = 0
  const timers = new Map()
  const created = []
  const api = {
    timers,
    created,
    run(tid) {
      const t = timers.get(tid)
      if (!t || t.cleared) return false
      t.cleared = true
      t.cb()
      return true
    },
  }
  global.setTimeout = (cb, ms) => {
    const tid = ++id
    timers.set(tid, { cb, ms, cleared: false })
    created.push({ id: tid, ms })
    return tid
  }
  global.clearTimeout = (tid) => {
    const t = timers.get(tid)
    if (t) t.cleared = true
  }
  try { return fn(api) } finally {
    global.setTimeout = origSet
    global.clearTimeout = origClear
  }
}

function makeClientStub() {
  const calls = []
  const client = {
    get: (...args) => { calls.push(['get', ...args]); return Promise.resolve({}) },
    post: (...args) => { calls.push(['post', ...args]); return Promise.resolve({}) },
    put: (...args) => { calls.push(['put', ...args]); return Promise.resolve({}) },
    delete: (...args) => { calls.push(['delete', ...args]); return Promise.resolve({}) },
  }
  return { calls, stub: { __esModule: true, default: client } }
}

(async () => {
  // =========================================================================
  console.log('\n[utils/debounce.ts]')
  {
    const m = loadTs('frontend/src/utils/debounce.ts')

    withFakeTimers((ft) => {
      const seen = []
      const ctx = { tag: 'ctx' }
      const d = m.debounce(function (a) { seen.push([this && this.tag, a]) }, -5)
      d.call(ctx, 1)
      d.call(ctx, 2)
      ok('D1 debounce 非法延迟回落 300ms，重复调用清除前一个定时器',
        ft.created.length === 2 && ft.created.every((c) => c.ms === 300)
        && ft.timers.get(ft.created[0].id).cleared === true)
      ft.run(ft.created[1].id)
      ok('D2 debounce 执行最后一次调用并保留 this/args',
        seen.length === 1 && seen[0][0] === 'ctx' && seen[0][1] === 2)

      let hits = 0
      const d2 = m.debounce(() => { hits++ }, 5.9)
      d2()
      const tid = ft.created[ft.created.length - 1].id
      ok('D3 debounce 小数延迟取整（5.9→5）且暴露 cancel', ft.created[ft.created.length - 1].ms === 5 && typeof d2.cancel === 'function')
      if (typeof d2.cancel === 'function') d2.cancel()
      ok('D4 debounce cancel 后不再触发且清掉定时器',
        hits === 0 && ft.timers.get(tid).cleared === true)

      const d3 = m.debounce(() => {}, NaN)
      d3()
      ok('D5 debounce NaN 延迟回落 300ms', ft.created[ft.created.length - 1].ms === 300)

      const bad = call(() => m.debounce(null))
      ok('D6 debounce 非函数抛 TypeError', bad instanceof TypeError)

      const order = []
      const th = m.throttle((v) => order.push(v), Infinity)
      th(1); th(2)
      ok('D7 throttle 非法 limit 回落 300ms，立即触发一次并忽略冷却内调用',
        order.length === 1 && order[0] === 1 && ft.created[ft.created.length - 1].ms === 300)
      const thTimer = ft.created[ft.created.length - 1].id
      ft.run(thTimer)
      th(3)
      ok('D8 throttle 冷却结束后恢复触发', order.length === 2 && order[1] === 3)
      const thTimer2 = ft.created[ft.created.length - 1].id
      if (typeof th.cancel === 'function') th.cancel()
      ok('D9 throttle cancel 清定时器并立即恢复可触发',
        ft.timers.get(thTimer2).cleared === true)
      th(4)
      ok('D10 throttle cancel 后可立即触发下一次', order.length === 3 && order[2] === 4)

      let threw = false
      const thThrow = m.throttle(() => { throw new Error('boom') }, 20)
      try { thThrow() } catch { threw = true }
      const errTimer = ft.created[ft.created.length - 1].id
      ok('D11 throttle 回调抛错仍进入冷却（定时器已排定）',
        threw && ft.timers.get(errTimer) && !ft.timers.get(errTimer).cleared)
      if (typeof thThrow.cancel === 'function') thThrow.cancel()
    })
  }

  // =========================================================================
  console.log('\n[utils/scroll.ts]')
  {
    const origWindow = global.window
    const origGCS = global.getComputedStyle
    const m = loadTs('frontend/src/utils/scroll.ts')
    const winCalls = []
    global.window = { scrollTo: (...args) => { winCalls.push(args) } }

    const calls = []
    const scrollable = {
      nodeType: 1, parentElement: null,
      scrollTo: (opts) => { calls.push(opts) },
    }
    global.getComputedStyle = (el) => ({ overflowY: el === scrollable ? 'auto' : 'visible' })
    m.scrollPageToTop(scrollable, 'weird')
    ok('S1 scrollPageToTop 非法 behavior 归一为 auto，向可滚祖先 scrollTo({top:0})',
      calls.length === 1 && calls[0].top === 0 && calls[0].behavior === 'auto')

    let scrolled = 0
    const root = {
      nodeType: 1, parentElement: null,
      get scrollTop() { return scrolled },
      set scrollTop(v) { scrolled = v },
    }
    const child = {
      nodeType: 1, parentElement: root,
      scrollTo: undefined,
    }
    global.getComputedStyle = (el) => {
      if (el === child) throw new Error('detached')
      return { overflowY: 'scroll' }
    }
    let threw = false
    try { m.scrollPageToTop(child, 'smooth') } catch { threw = true }
    ok('S2 getComputedStyle 抛错仍能向上找到可滚祖先；无 scrollTo 时写 scrollTop=0',
      !threw && scrolled === 0 && calls.length === 1)

    let fallback = 0
    const noScrollTo = {
      nodeType: 1, parentElement: null,
      get scrollTop() { return fallback },
      set scrollTop(v) { fallback = v },
    }
    global.getComputedStyle = () => ({ overflowY: 'auto' })
    let threw3 = false
    try { m.scrollPageToTop(noScrollTo, 'smooth') } catch { threw3 = true }
    ok('S3 元素缺 scrollTo 时降级 scrollTop=0', !threw3 && fallback === 0)

    global.getComputedStyle = () => ({ overflowY: 'visible' })
    winCalls.length = 0
    m.scrollPageToTop(null, 'smooth')
    m.scrollPageToTop({ nodeType: 0 }, 'smooth')
    ok('S4 无滚动祖先/非法 from 退回 window.scrollTo',
      winCalls.length === 2 && winCalls.every((c) => c[0] && c[0].top === 0 && c[0].behavior === 'smooth'))

    const winFallback = []
    global.window = {
      scrollTo: (...args) => {
        if (args.length === 1) throw new Error('old webview')
        winFallback.push(args)
      },
    }
    threw = false
    try { m.scrollPageToTop(null, 'smooth') } catch { threw = true }
    ok('S5 window.scrollTo(options) 抛错时降级 (0,0) 不冒泡',
      !threw && winFallback.length === 1 && winFallback[0][0] === 0 && winFallback[0][1] === 0)

    global.window = undefined
    threw = false
    try { m.scrollPageToTop(null, 'smooth') } catch { threw = true }
    ok('S6 无 window 宿主（SSR）安全返回不抛错', !threw)

    global.window = origWindow
    global.getComputedStyle = origGCS
  }

  // =========================================================================
  console.log('\n[utils/api-base.ts]')
  {
    const origWindow = global.window
    const m = loadTs('frontend/src/utils/api-base.ts')
    global.window = { location: { pathname: '/app/pregnancyjournal/record' } }
    ok('B1 getApiBase 从 /app/<app> 前缀推导网关 API 根',
      m.getApiBase() === '/app/pregnancyjournal/api/v1')
    global.window = { location: { pathname: '/' } }
    ok('B2 非 /app 路径回落 /api/v1', m.getApiBase() === '/api/v1')
    global.window = { location: { pathname: null } }
    ok('B3 pathname 非字符串回落 /api/v1 不抛错', call(() => m.getApiBase()) === '/api/v1')
    global.window = undefined
    const b4 = call(() => m.getApiBase())
    ok('B4 无 window 时 getApiBase 返回 /api/v1', b4 === '/api/v1')
    const hasEnc = typeof m.encodeApiPathSegment === 'function'
    const encFn = hasEnc ? m.encodeApiPathSegment : () => { throw new Error('no encoder') }
    ok('B5 encodeApiPathSegment 编码路径/查询/片段注入字符',
      hasEnc && encFn('a/b?c#d') === 'a%2Fb%3Fc%23d'
      && encFn('a b') === 'a%20b'
      && encFn('001') === '001')
    const b6 = call(() => [
      encFn(12), encFn(null), encFn(undefined), encFn(true), encFn({}), encFn(NaN), encFn(Infinity),
    ])
    ok('B6 encodeApiPathSegment 支持有限 number，拒绝 null/对象/布尔/NaN/Infinity',
      hasEnc && Array.isArray(b6) && JSON.stringify(b6) === JSON.stringify(['12', '', '', '', '', '', '']))
    const lone = call(() => encFn('\uD800'))
    ok('B7 encodeApiPathSegment 孤立代理项不抛 URIError（替换为 %EF%BF%BD）',
      typeof lone === 'string' && lone.includes('%EF%BF%BD'))
    ok('B8 encodeApiPathSegment emoji 正常编码',
      hasEnc && encFn('😀') === encodeURIComponent('😀'))
    global.window = origWindow
  }

  // =========================================================================
  console.log('\n[utils/gestational.ts]')
  {
    const m = loadTs('frontend/src/utils/gestational.ts', { stubs: { dayjs } })
    ok('G1 calculateDueDate 空串/空白/非法返回空串，正常 LMP +280 天',
      m.calculateDueDate('') === '' && m.calculateDueDate('   ') === ''
      && m.calculateDueDate('not-a-date') === ''
      && m.calculateDueDate('2026-01-01') === '2026-10-08')
    ok('G2 calculateDueDateFromConception 空/非法返回空串，正常 +266 天',
      m.calculateDueDateFromConception('') === ''
      && m.calculateDueDateFromConception('bad') === ''
      && m.calculateDueDateFromConception('2026-01-01') === '2026-09-24')
    const a1 = m.calculateGestationalAge(undefined)
    const a2 = m.calculateGestationalAge('   ')
    const a3 = m.calculateGestationalAgeFromDueDate(undefined)
    const a4 = m.calculateGestationalAgeFromDueDate('')
    ok('G3 LMP/预产期运行时 undefined/空白不落成“今天”，返回 unknown 零值',
      a1.stageKey === 'unknown' && a2.stageKey === 'unknown'
      && a3.stageKey === 'unknown' && a4.stageKey === 'unknown'
      && a3.weeks === 0 && a3.days === 0)
    const due = dayjs().add(280, 'day').format('YYYY-MM-DD')
    const valid = m.calculateGestationalAgeFromDueDate(due)
    ok('G4 正常预产期仍能计算且 weeks/days 有限、非 unknown',
      Number.isFinite(valid.weeks) && Number.isFinite(valid.days)
      && valid.weeks <= 1 && valid.stageKey !== 'unknown')
  }

  // =========================================================================
  console.log('\n[utils/record-types.ts]')
  {
    const m = loadTs('frontend/src/utils/record-types.ts')
    ok('T1 categoryColor 非字符串/空值返回中性色，正常类型返回类目色',
      m.categoryColor('weight') === '#a78bfa'
      && m.categoryColor(null) === '#94a3b8' && m.categoryColor('') === '#94a3b8')
    ok('T2 categoryOf 非字符串返回 null，正常类型返回元数据',
      m.categoryOf(42) === null && m.categoryOf('weight') && m.categoryOf('weight').label === '体重')
  }

  // =========================================================================
  console.log('\n[composables/useResize.ts]')
  {
    const origWindow = global.window
    const vue = makeVueStub()
    let cancelCalls = 0
    let debouncedFn = null
    const debounceStub = {
      debounce: (fn, delay) => {
        const w = () => fn()
        w.cancel = () => { cancelCalls++ }
        w.__fn = fn
        w.__delay = delay
        debouncedFn = w
        return w
      },
    }
    let added = 0
    let removed = 0
    global.window = {
      innerWidth: 1024, innerHeight: 768,
      addEventListener: (t, f) => { if (t === 'resize') added++ },
      removeEventListener: (t, f) => { if (t === 'resize') removed++ },
    }
    const m = loadTs('frontend/src/composables/useResize.ts', {
      stubs: { vue, '@/utils/debounce': debounceStub },
    })
    const seen = []
    const r = m.useResize((w, h) => seen.push([w, h]), 120)
    ok('R1 初始化宽高/移动端判定与 delay 透传',
      r.width.value === 1024 && r.height.value === 768 && r.isMobile.value === false
      && debouncedFn.__delay === 120)
    vue.__hooks.mounted.forEach((fn) => fn())
    ok('R2 onMounted 绑定 resize 监听并同步重算尺寸', added === 1 && r.width.value === 1024)
    global.window.innerWidth = 390
    global.window.innerHeight = 844
    debouncedFn()
    ok('R3 resize 回调更新 isMobile 并调用回调',
      r.width.value === 390 && r.height.value === 844 && r.isMobile.value === true
      && seen.length === 1 && seen[0][0] === 390)
    vue.__hooks.unmounted.forEach((fn) => fn())
    ok('R4 onUnmounted 取消防抖回调并移除监听（不只 removeEventListener）',
      cancelCalls === 1 && removed === 1)
    global.window = origWindow
  }

  // =========================================================================
  console.log('\n[composables/useStableKeys.ts]')
  {
    const vue = makeVueStub()
    const m = loadTs('frontend/src/composables/useStableKeys.ts', { stubs: { vue } })
    const infCall = call(() => m.useStableKeys(Infinity))
    const hugeCall = call(() => m.useStableKeys(10001))
    ok('K1 initialCount 负数/NaN 归零、小数取整、超大有限值封顶（Infinity 不再无限分配）',
      m.useStableKeys(-3).keyList.length === 0
      && m.useStableKeys(NaN).keyList.length === 0
      && m.useStableKeys(2.8).keyList.length === 2
      && infCall && !(infCall instanceof Error) && infCall.keyList.length === 0
      && hugeCall && !(hugeCall instanceof Error) && hugeCall.keyList.length === 10000)
    const s = m.useStableKeys(3)
    const before = s.keyList.slice()
    s.removeAt(-1)
    s.removeAt(99)
    s.removeAt(0.5)
    s.removeAt(NaN)
    ok('K2 removeAt 负数/越界/小数/NaN 忽略（不再 splice 掉末尾 key）',
      JSON.stringify(s.keyList) === JSON.stringify(before))
    s.removeAt(1)
    ok('K3 removeAt 合法下标正常删除', JSON.stringify(s.keyList) === JSON.stringify([before[0], before[2]]))
    s.sync(5.9)
    ok('K4 sync 小数取整补齐', s.keyList.length === 5)
    // 改前实现 sync 负数会 while(len > -2) 死循环，Red 模式跳过实际调用并直接判失败
    const stableSrc = fs.readFileSync(fileFor('frontend/src/composables/useStableKeys.ts'), 'utf8')
    if (/normalizeCount/.test(stableSrc)) {
      s.sync(-2)
      ok('K5 sync 负数归零截断', s.keyList.length === 0)
    } else {
      ok('K5 sync 负数归零截断', false, '改前实现无 normalizeCount 保护，负数 sync 会死循环')
    }
    const resetNeg = call(() => s.reset(-5))
    ok('K6 reset 负数不抛错归零', !(resetNeg instanceof Error) && s.keyList.length === 0)
    const resetFrac = call(() => s.reset(2.7))
    ok('K7 reset 小数取整且 key 唯一递增',
      !(resetFrac instanceof Error) && s.keyList.length === 2 && s.keyList[0] < s.keyList[1]
      && s.push() > s.keyList[1])
  }

  // =========================================================================
  console.log('\n[composables/usePhotoUpload.ts]')
  {
    const origFormData = global.FormData
    class FakeFormData {
      constructor() { this.entries = [] }
      append(k, v) { this.entries.push([k, String(k) === 'file' ? v : String(v)]) }
      get(k) { const e = this.entries.find((x) => x[0] === k); return e ? e[1] : undefined }
      has(k) { return this.entries.some((x) => x[0] === k) }
    }
    global.FormData = FakeFormData
    const vue = makeVueStub()
    let resolveUpload = null
    let lastFd = null
    let rejectNext = null
    let deferUpload = true
    const photoApi = {
      upload: (fd, cb) => {
        lastFd = fd
        if (rejectNext) { const e = rejectNext; rejectNext = null; return Promise.reject(e) }
        cb?.(42)
        if (deferUpload) return new Promise((resolve) => { resolveUpload = resolve })
        return Promise.resolve({ code: 0, data: { id: 'auto' } })
      },
    }
    const m = loadTs('frontend/src/composables/usePhotoUpload.ts', {
      stubs: { vue, '@/api/photo': { photoApi } },
    })
    const h = m.usePhotoUpload()
    const file = { type: 'video/mp4', name: 'a.mp4' }
    const p = h.upload(file, ' pid-1 ', ' photo ', null)
    const pSettled = p.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e }))
    ok('U1 options=null 安全；uploading=true 且进度回调在飞时更新',
      h.uploading.value === true && h.progress.value === 42)
    if (resolveUpload) resolveUpload({ code: 0, data: { id: 'ph1' } })
    const r1 = await pSettled
    ok('U2 上传成功字段 trim、media_type 按 video 推断、完成进度 100 且复位 uploading',
      r1.ok && r1.v && r1.v.data && r1.v.data.id === 'ph1'
      && lastFd && lastFd.get('pregnancy_id') === 'pid-1'
      && lastFd.get('photo_type') === 'photo' && lastFd.get('media_type') === 'video'
      && h.progress.value === 100 && h.uploading.value === false)

    deferUpload = false
    const p2 = h.upload({ type: 'image/jpeg', name: 'b.jpg' }, 'pid', 'photo', {
      mediaType: 'exe', gestationalWeek: 38, gestationalDay: 4,
      milestoneType: '  first  ', checkupId: ' ck1 ', note: '  hi  ',
    })
    ok('U3 非法 mediaType 回落推断 photo，合法周/天/trim 文本入表单',
      lastFd && lastFd.get('media_type') === 'photo' && lastFd.get('gestational_week') === '38'
      && lastFd.get('gestational_day') === '4' && lastFd.get('milestone_type') === 'first'
      && lastFd.get('checkup_id') === 'ck1' && lastFd.get('note') === 'hi')
    await p2

    const p3 = h.upload({ type: 'image/jpeg' }, 'pid', 'photo', { gestationalWeek: 99, gestationalDay: -1, note: '   ' })
    ok('U4 越界孕周/天与空白文本被忽略不上传',
      lastFd && !lastFd.has('gestational_week') && !lastFd.has('gestational_day') && !lastFd.has('note'))
    await p3

    const bad1 = await settled(() => h.upload(null, 'pid', 'photo'))
    const bad2 = await settled(() => h.upload({ type: 'image/jpeg' }, '   ', 'photo'))
    const bad3 = await settled(() => h.upload({ type: 'image/jpeg' }, 'pid', '   '))
    ok('U5 缺文件/空 pregnancyId/空 photoType 抛中文错误且不置 uploading',
      !bad1.ok && bad1.err.message === '请选择要上传的文件'
      && !bad2.ok && /缺少孕期档案/.test(bad2.err.message)
      && !bad3.ok && /缺少照片类型/.test(bad3.err.message)
      && h.uploading.value === false)

    rejectNext = new Error('网络失败')
    const bad4 = await settled(() => h.upload({ type: 'image/jpeg' }, 'pid', 'photo'))
    ok('U6 上传失败复位 uploading/progress 并原样抛出错误',
      !bad4.ok && bad4.err.message === '网络失败' && h.uploading.value === false && h.progress.value === 0)
    global.FormData = origFormData
  }

  // =========================================================================
  console.log('\n[composables/useGestationalAge.ts]')
  {
    const origSetInterval = global.setInterval
    const origClearInterval = global.clearInterval
    let intervals = 0
    let cleared = 0
    let intervalCb = null
    global.setInterval = (cb, ms) => { intervals++; intervalCb = cb; return 777 }
    global.clearInterval = (id) => { if (id === 777) cleared++ }

    let now = 1000
    let tickCalls = 0
    const vue = makeVueStub()
    const store = {
      currentPregnancy: { due_date: '2026-12-31' },
      gestationalAge: null,
    }
    const gestStub = {
      calculateGestationalAgeFromDueDate: (d) => ({ weeks: 10, days: 2, totalDays: 72, daysUntilDue: 208, trimester: '孕早期', stageKey: 'early', isOverdue: false, isPrePregnancy: false, seen: d }),
      calculateGestationalAge: () => ({ weeks: 1, days: 0, totalDays: 7, daysUntilDue: 273, trimester: '孕早期', stageKey: 'early', isOverdue: false, isPrePregnancy: false }),
      getCurrentTimestamp: () => { tickCalls++; return now },
    }
    const m = loadTs('frontend/src/composables/useGestationalAge.ts', {
      stubs: { vue, '@/stores/pregnancy': { usePregnancyStore: () => store }, '@/utils/gestational': gestStub },
    })
    const h = m.useGestationalAge()
    vue.__hooks.mounted.forEach((fn) => fn())
    ok('H1 挂载启动定时器并立即刷新时间戳', intervals === 1 && tickCalls >= 2)
    now = 2000
    h.startRealtimeTicker()
    ok('H2 startRealtimeTicker 重复调用不叠加定时器', intervals === 1 && tickCalls >= 3)
    ok('H3 展示文案/阶段/倒计时按孕周计算',
      h.displayText.value === '孕 10 周 2 天' && h.stageKey.value === 'early'
      && h.countdownText.value === '距离预产期还有 208 天' && h.dueDate.value === '2026-12-31')
    h.stopRealtimeTicker()
    ok('H4 stopRealtimeTicker 清理定时器', cleared === 1)
    h.startRealtimeTicker()
    const disposed = vue.__hooks.disposed.length
    vue.__hooks.disposed.forEach((fn) => fn())
    ok('H5 注册 scope dispose 清理（非组件作用域/Pinia scope 也能停表）', disposed === 1 && cleared === 2)
    h.startRealtimeTicker()
    vue.__hooks.unmounted.forEach((fn) => fn())
    ok('H6 onUnmounted 后不再持有定时器', cleared === 3)
    void intervalCb
    global.setInterval = origSetInterval
    global.clearInterval = origClearInterval
  }

  // =========================================================================
  console.log('\n[stores/app.ts]')
  {
    const origWindow = global.window
    const origLS = global.localStorage
    const vue = makeVueStub()
    const pinia = { defineStore: (id, setup) => () => setup() }
    const storage = makeFakeStorage({ 'pj-theme-mode': 'blue' })
    global.localStorage = storage
    let mqlHandler = null
    let removeCalls = 0
    global.window = {
      matchMedia: () => ({
        matches: true,
        addEventListener: (t, fn) => { if (t === 'change') mqlHandler = fn },
        removeEventListener: () => { removeCalls++ },
      }),
    }
    const m = loadTs('frontend/src/stores/app.ts', { stubs: { vue, pinia } })
    const s1 = m.useAppStore()
    ok('A1 非法缓存值回落 system；系统偏好跟随监听生效',
      s1.themeMode.value === 'system' && s1.effectiveDark.value === true)
    s1.setThemeMode('blue')
    ok('A2 setThemeMode 非法值忽略（不写状态、不污染 localStorage）',
      s1.themeMode.value === 'system' && storage.map.get('pj-theme-mode') === 'blue')
    s1.setThemeMode('dark')
    ok('A3 setThemeMode 合法值写状态与 localStorage',
      s1.themeMode.value === 'dark' && s1.effectiveDark.value === true && storage.map.get('pj-theme-mode') === 'dark')
    s1.setThemeMode('light')
    ok('A4 切浅色 effectiveDark=false', s1.effectiveDark.value === false && storage.map.get('pj-theme-mode') === 'light')
    mqlHandler && mqlHandler({ matches: false })
    s1.setThemeMode('system')
    ok('A5 系统偏好事件更新 systemDark',
      s1.effectiveDark.value === false)
    vue.__hooks.disposed.forEach((fn) => fn())
    ok('A6 scope dispose 移除 matchMedia 监听', removeCalls === 1)

    storage.setItem = () => { throw new Error('quota') }
    let threw = false
    try { s1.setThemeMode('dark') } catch { threw = true }
    ok('A7 localStorage 写入抛错不影响内存主题', !threw && s1.themeMode.value === 'dark')

    const vue2 = makeVueStub()
    global.window = { matchMedia: () => { throw new Error('no mql') } }
    const m2 = loadTs('frontend/src/stores/app.ts', { stubs: { vue: vue2, pinia } })
    const s2call = call(() => m2.useAppStore())
    ok('A8 matchMedia 抛错时安全回落 systemDark=false 不崩',
      s2call && !(s2call instanceof Error) && s2call.effectiveDark && s2call.effectiveDark.value === false)

    global.window = origWindow
    global.localStorage = origLS
  }

  // =========================================================================
  console.log('\n[stores/pregnancy.ts]')
  {
    const vue = makeVueStub()
    const pinia = { defineStore: (id, setup) => () => setup() }
    let activeImpl = () => Promise.resolve({ code: 0, data: null })
    let ageImpl = () => Promise.reject(new Error('age fail'))
    let activeCalls = 0
    let ageCalls = 0
    const activatedIds = []
    const api = {
      getActive: () => { activeCalls++; return activeImpl() },
      getGestationalAge: () => { ageCalls++; return ageImpl() },
      activate: (id) => { activatedIds.push(id); return Promise.resolve({ code: 0 }) },
    }
    const gest = loadTs('frontend/src/utils/gestational.ts', { stubs: { dayjs } })
    const m = loadTs('frontend/src/stores/pregnancy.ts', {
      stubs: {
        vue,
        pinia,
        '@/api/pregnancy': { pregnancyApi: api },
        '@/utils/gestational': gest,
      },
    })
    const st = m.usePregnancyStore()

    const due = dayjs().add(280, 'day').format('YYYY-MM-DD')
    activeImpl = () => Promise.resolve({ code: 0, data: { id: 'p1', due_date: due, last_period_date: null } })
    ageImpl = () => Promise.reject(new Error('network'))
    await st.fetchActivePregnancy()
    ok('P1 API 失败时按预产期兜底计算孕周（不只认末次月经）',
      st.currentPregnancy.value && st.currentPregnancy.value.id === 'p1'
      && st.gestationalAge.value && Number.isFinite(st.gestationalAge.value.weeks)
      && st.gestationalAge.value.stageKey !== 'unknown')

    activeImpl = () => Promise.resolve({ code: 0, data: { id: 'p2', due_date: due, last_period_date: null } })
    ageImpl = () => Promise.resolve({ code: 0, data: { weeks: 'bad', days: 2 } })
    await st.fetchActivePregnancy()
    ok('P2 孕周响应脏字段（weeks 非数字）走兜底而不是把脏值写入 store',
      st.gestationalAge.value && Number.isFinite(st.gestationalAge.value.weeks)
      && typeof st.gestationalAge.value.weeks === 'number')

    ageImpl = () => Promise.resolve({ code: 0, data: { weeks: 32, days: 5, total_days: 229, days_until_due: 51, trimester: '孕晚期' } })
    await st.fetchGestationalAge()
    ok('P3 合法孕周响应规范化 stageKey 并按数值写入',
      st.gestationalAge.value && st.gestationalAge.value.weeks === 32
      && st.gestationalAge.value.stageKey === 'late' && st.gestationalAge.value.isOverdue === false)
    st.currentPregnancy.value = { id: 'p3', due_date: '', last_period_date: '' }
    ageImpl = () => Promise.reject(new Error('network'))
    await st.fetchGestationalAge()
    ok('P4 无有效日期且 API 失败时清空旧孕周（不残留上一份档案数据）',
      st.gestationalAge.value === null)

    let releaseOld = null
    activeCalls = 0
    activeImpl = () => {
      if (activeCalls === 1) {
        return new Promise((resolve) => {
          releaseOld = () => resolve({ code: 0, data: { id: 'old', due_date: due, last_period_date: null } })
        })
      }
      return Promise.resolve({ code: 0, data: { id: 'new', due_date: due, last_period_date: null } })
    }
    ageImpl = () => Promise.resolve({ code: 0, data: { weeks: 1, days: 0, total_days: 7, days_until_due: 273, trimester: '孕早期' } })
    const pOld = st.fetchActivePregnancy()
    await Promise.resolve()
    const pAct = st.activatePregnancy('  new-id  ')
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    if (releaseOld) releaseOld()
    await Promise.all([pOld, pAct])
    ok('P5 activatePregnancy 切档案后旧 getActive 晚到不覆盖新档案（代际失效）',
      activeCalls >= 2 && activatedIds.includes('new-id')
      && st.currentPregnancy.value && st.currentPregnancy.value.id === 'new')
    ok('P6 activatePregnancy 传空白/非字符串 ID 抛中文错误且不调接口',
      await (async () => {
        const before = activatedIds.length
        const r = await settled(() => st.activatePregnancy('   '))
        return !r.ok && /缺少孕期档案 ID/.test(r.err.message) && activatedIds.length === before
      })())

    let release2 = null
    const resolvers2 = []
    activeCalls = 0
    activeImpl = () => new Promise((resolve) => {
      const done = () => resolve({ code: 0, data: { id: 'dedup', due_date: due, last_period_date: null } })
      release2 = done
      resolvers2.push(done)
    })
    const q1 = st.fetchActivePregnancy()
    const q2 = st.fetchActivePregnancy()
    ok('P7 并发 fetchActivePregnancy 仍只发一个请求（保持去重）', activeCalls === 1)
    resolvers2.forEach((fn) => fn())
    if (!resolvers2.length && release2) release2()
    await Promise.all([q1, q2])
    ok('P8 去重请求完成后 inflight 清空，可再次刷新',
      st.currentPregnancy.value && st.currentPregnancy.value.id === 'dedup')
    st.clearState()
    ok('P9 clearState 清空档案/孕周/loadError 与 loading', st.currentPregnancy.value === null
      && st.gestationalAge.value === null && st.loadError.value === false && st.loading.value === false)
  }

  // =========================================================================
  console.log('\n[main.ts]')
  {
    const origWindow = global.window
    const origNav = global.navigator
    const origNavDesc = Object.getOwnPropertyDescriptor(global, 'navigator')
    const setNav = (v) => {
      try { Object.defineProperty(global, 'navigator', { value: v, writable: true, configurable: true }) }
      catch { global.navigator = v }
    }
    const listeners = {}
    const logs = []
    const appObj = { config: {}, useCalled: 0, mountArgs: null, use() { this.useCalled++ }, mount(el) { this.mountArgs = el } }
    const loggerStub = {
      __esModule: true,
      default: {
        info: (...a) => logs.push(['info', ...a]),
        error: (...a) => logs.push(['error', ...a]),
        warn: (...a) => logs.push(['warn', ...a]),
        debug: (...a) => logs.push(['debug', ...a]),
        getSessionId: () => 'sid-1',
      },
    }
    global.window = { addEventListener: (t, fn) => { listeners[t] = fn } }
    setNav({ userAgent: 'TestUA/1.0' })
    let mainErr = null
    let mcall = null
    try {
      mcall = loadTs('frontend/src/main.ts', {
        stubs: {
          vue: { createApp: () => appObj },
          pinia: { createPinia: () => ({}) },
          './App.vue': {},
          './router': {},
          './styles/global.css': {},
          './utils/logger': loggerStub,
        },
      })
    } catch (e) {
      mainErr = e
    }
    ok('M1 main.ts 正常加载、挂载并记录启动日志（含版本兜底）',
      !mainErr && appObj.mountArgs === '#app'
      && logs.some((l) => l[0] === 'info' && l[1] === '启动' && String(l[2]).includes('孕程记 v0.0.0-test 已加载')),
      mainErr ? String(mainErr && mainErr.message) : '')
    ok('M2 注册 unhandledrejection/error/pageshow/pagehide 全局监听',
      typeof listeners.unhandledrejection === 'function' && typeof listeners.error === 'function'
      && typeof listeners.pageshow === 'function' && typeof listeners.pagehide === 'function')

    let threw = false
    try {
      appObj.config.errorHandler(
        { message: 'boom', stack: 42, toString() { throw new Error('no stringify') } },
        { $options: { __name: { toString() { throw new Error('no name') } } } },
        { toString() { throw new Error('no info') } },
      )
    } catch { threw = true }
    const errLog = logs.filter((l) => l[0] === 'error').pop()
    ok('M3 Vue errorHandler 对抛错 toString/非字符串 stack 不二次崩溃',
      !threw && errLog && errLog[1] === '组件' && errLog[3].stack === undefined)

    threw = false
    try {
      listeners.unhandledrejection({
        preventDefault() {},
        reason: { toString() { throw new Error('bad reason') }, stack: 99 },
      })
      listeners.unhandledrejection({ preventDefault() {}, reason: Symbol('sym') })
    } catch { threw = true }
    ok('M4 unhandledrejection 对抛错 toString / Symbol / 非字符串 stack 安全留档',
      !threw && logs.some((l) => l[0] === 'error' && l[1] === 'Promise'))

    threw = false
    let stopped = false
    try {
      listeners.error({
        message: 'ResizeObserver loop limit exceeded',
        target: null,
        stopImmediatePropagation() { stopped = true },
      })
      listeners.error({
        message: { toString() { throw new Error('bad msg') } },
        target: { get src() { throw new Error('bad src') } },
        filename: 123, lineno: 'x',
      })
      listeners.error({
        message: 'ok',
        target: null,
        filename: 'a.js', lineno: 9,
      })
    } catch { threw = true }
    ok('M5 error 事件对非字符串 message / 抛错 src / ResizeObserver 均安全处理',
      !threw && stopped && logs.some((l) => l[0] === 'warn' && l[1] === '资源'))

    threw = false
    try {
      listeners.pageshow({ persisted: true })
      listeners.pagehide({ persisted: true })
      listeners.pageshow({})
    } catch { threw = true }
    ok('M6 BFCache 监听安全写日志', !threw && logs.some((l) => l[1] === '页面'))

    // 再加载一次：navigator 缺 userAgent 时旧实现会在模块顶层崩；新实现回落空串
    const listeners2 = {}
    const logs2 = []
    const appObj2 = { config: {}, use() {}, mount() {} }
    global.window = { addEventListener: (t, fn) => { listeners2[t] = fn } }
    setNav({})
    let mainErr2 = null
    let m2 = null
    try {
      m2 = loadTs('frontend/src/main.ts', {
        stubs: {
          vue: { createApp: () => appObj2 },
          pinia: { createPinia: () => ({}) },
          './App.vue': {},
          './router': {},
          './styles/global.css': {},
          './utils/logger': {
            __esModule: true,
            default: {
              info: (...a) => logs2.push(['info', ...a]),
              error: () => {}, warn: () => {}, debug: () => {}, getSessionId: () => 'sid-2',
            },
          },
        },
      })
    } catch (e) {
      mainErr2 = e
    }
    ok('M7 navigator.userAgent 缺失时启动不崩，userAgent 记空串',
      !mainErr2 && logs2.some((l) => l[0] === 'info' && l[3] && l[3].userAgent === ''),
      mainErr2 ? String(mainErr2 && mainErr2.message) : '')
    global.window = origWindow
    if (origNavDesc) Object.defineProperty(global, 'navigator', origNavDesc)
    else global.navigator = origNav
  }

  // =========================================================================
  console.log('\n[api 层路径段编码 / 分页边界]')
  {
    const apiBase = loadTs('frontend/src/utils/api-base.ts')
    const apiStub = {
      getApiBase: () => '/app/pregnancyjournal/api/v1',
      encodeApiPathSegment: apiBase.encodeApiPathSegment,
    }
    const evil = '../a/b?x=1#y'
    const enc = encodeURIComponent(evil)
    function loadApi(rel) {
      const { calls, stub } = makeClientStub()
      const mod = loadTs(rel, { stubs: { './client': stub, '@/utils/api-base': apiStub } })
      return { mod, calls }
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/checkup.ts')
      const api = mod.checkupApi
      api.get(evil); api.update(evil, {}); api.delete(evil)
      api.uploadPhoto(evil, {}); api.listPhotos(evil); api.deletePhoto(evil)
      ok('A1 checkup 标准产检/照片的 id 路径段全部编码（含上传模板前缀）',
        calls.some((c) => c[0] === 'get' && c[1] === `/checkups/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checkups/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checkups/${enc}`)
        && calls.some((c) => c[0] === 'post' && c[1] === `/checkups/${enc}/photos`)
        && calls.some((c) => c[0] === 'get' && c[1] === `/checkups/${enc}/photos`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checkups/photos/${enc}`))
      calls.length = 0
      api.updateCustom(evil, {}); api.deleteCustom(evil); api.markCustomComplete(evil); api.unmarkCustomComplete(evil)
      ok('A2 checkup 自定义产检四动作 id 编码',
        calls.some((c) => c[0] === 'put' && c[1] === `/checkups/custom/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checkups/custom/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checkups/custom/${enc}/complete`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checkups/custom/${enc}/uncomplete`))
      calls.length = 0
      api.uploadReport(evil, {}); api.uploadReportFromNas(evil, '/nas/x.pdf'); api.listReports(evil)
      api.deleteReport(evil); api.ocrReport(evil, true); api.getResult(evil, 'pid'); api.saveResult(evil, { pregnancy_id: 'pid' })
      ok('A3 checkup 报告/OCR/检查结果路径 id 编码',
        calls.some((c) => c[0] === 'post' && c[1] === `/checkups/${enc}/reports`)
        && calls.some((c) => c[0] === 'post' && c[1] === `/checkups/${enc}/reports/from-nas`)
        && calls.some((c) => c[0] === 'get' && c[1] === `/checkups/${enc}/reports`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checkups/reports/${enc}`)
        && calls.some((c) => c[0] === 'post' && c[1] === `/checkups/reports/${enc}/ocr`)
        && calls.some((c) => c[0] === 'get' && c[1] === `/checkups/${enc}/result`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checkups/${enc}/result`))
      ok('A4 checkup 报告 URL 仍带 API 前缀/encodeURIComponent/preview/download 参数',
        api.getReportFileUrl(evil) === `/app/pregnancyjournal/api/v1/checkups/reports/${enc}/download`
        && api.getReportPreviewUrl(evil).endsWith(`/checkups/reports/${enc}/download?preview=1`)
        && api.getReportDownloadUrl(evil).endsWith(`/checkups/reports/${enc}/download?download=1`))
      const nullCall = call(() => api.get(null))
      ok('A5 checkup id 为非字符串不抛错（编码为空段）',
        !(nullCall instanceof Error) && calls.some((c) => c[1] === '/checkups/'))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/checkup-schedule.ts')
      mod.markCheckupCompleted(evil, 'pid')
      mod.unmarkCheckupCompleted(evil, 'pid')
      ok('A6 checkup-schedule itemId 编码',
        calls.some((c) => c[0] === 'put' && c[1] === `/checkup-schedule/${enc}/complete`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checkup-schedule/${enc}/complete`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/checklist.ts')
      const api = mod.checklistApi
      api.get(evil); api.update(evil, 'n'); api.delete(evil)
      api.addItem(evil, {}); api.updateItem(evil, {}); api.deleteItem(evil); api.initDefault(evil)
      ok('A7 checklist 列表/条目 id 全部编码',
        calls.some((c) => c[0] === 'get' && c[1] === `/checklists/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checklists/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checklists/${enc}`)
        && calls.some((c) => c[0] === 'post' && c[1] === `/checklists/${enc}/items`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/checklists/items/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/checklists/items/${enc}`)
        && calls.some((c) => c[0] === 'post' && c[1] === `/checklists/${enc}/init-default`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/custom-record.ts')
      mod.customRecordApi.update(evil, {}); mod.customRecordApi.remove(evil)
      ok('A8 custom-record update/remove 的 id 编码',
        calls.some((c) => c[0] === 'put' && c[1] === `/custom-record-types/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/custom-record-types/${enc}`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/daily-record.ts')
      const api = mod.dailyRecordApi
      api.getByDate('pid', evil); api.update(evil, {}); api.delete(evil)
      ok('A9 daily-record 日期/记录 id 编码（by-date 不再注入路径）',
        calls.some((c) => c[0] === 'get' && c[1] === `/daily-records/by-date/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/daily-records/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/daily-records/${enc}`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/diary.ts')
      const api = mod.diaryApi
      api.get(evil); api.update(evil, {}); api.delete(evil)
      ok('A10 diary id 编码',
        calls.some((c) => c[0] === 'get' && c[1] === `/diaries/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/diaries/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/diaries/${enc}`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/dose-plan.ts')
      mod.dosePlanApi.update(evil, {}); mod.dosePlanApi.remove(evil)
      ok('A11 dose-plan update/remove id 编码',
        calls.some((c) => c[0] === 'put' && c[1] === `/dose-plans/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/dose-plans/${enc}`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/pregnancy.ts')
      const api = mod.pregnancyApi
      api.get(evil); api.update(evil, {}); api.activate(evil)
      ok('A12 pregnancy 档案 id 编码（含 activate）',
        calls.some((c) => c[0] === 'get' && c[1] === `/pregnancies/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/pregnancies/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/pregnancies/${enc}/activate`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/reminder.ts')
      const api = mod.reminderApi
      api.get(evil); api.update(evil, {}); api.delete(evil); api.complete(evil)
      ok('A13 reminder id 编码（complete 仍 PUT 同路径 is_completed=1）',
        calls.some((c) => c[0] === 'get' && c[1] === `/reminders/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/reminders/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/reminders/${enc}` && c[2] && c[2].is_completed === 1))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/sync.ts')
      mod.syncApi.resolveConflict(evil, 'client')
      ok('A14 sync 冲突 id 编码',
        calls.some((c) => c[0] === 'post' && c[1] === `/sync/conflicts/${enc}/resolve`))
    }

    {
      const { mod, calls } = loadApi('frontend/src/api/postpartum.ts')
      const api = mod.postpartumApi
      api.getRecord(evil, 'pid'); api.saveRecord(evil, { pregnancy_id: 'pid' }); api.removeRecord(evil, 'pid')
      ok('A15 postpartum 记录日期路径段编码',
        calls.some((c) => c[0] === 'get' && c[1] === `/postpartum/records/${enc}`)
        && calls.some((c) => c[0] === 'put' && c[1] === `/postpartum/records/${enc}`)
        && calls.some((c) => c[0] === 'delete' && c[1] === `/postpartum/records/${enc}`))
      calls.length = 0
      api.records('pid', -5); api.records('pid', 9999); api.records('pid', 12.8); api.records('pid', NaN); api.records('pid')
      const limits = calls.map((c) => c[2] && c[2].params && c[2].params.limit)
      ok('A16 postpartum records limit 负数/NaN 回落 30、小数取整、封顶 365',
        JSON.stringify(limits) === JSON.stringify([30, 365, 12, 30, 30]))
    }
  }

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