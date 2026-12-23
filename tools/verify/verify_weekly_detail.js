#!/usr/bin/env node
/**
 * 本周变化页（WeeklyDetailView.vue）状态 / 路由 query / 无障碍 / 医学口径核查（P3-111）
 *
 * 【为什么需要它】
 *   · 原页只在 setup 里读一次 `?week=N`，还把小数四舍五入后当合法周；浏览不写回 URL，
 *     刷新 / 分享丢周次；Dashboard 传 `?week=当前周` 时 `isCurrentWeek` 仍为 false，
 *     「回到本周」出现在本周页；`watch(currentRealWeek)` 会在档案异步加载时把用户
 *     显式指定的浏览周冲回当前周；
 *   · 无档案 / 备孕期 / 过期 / 档案加载中 / 拉取失败全都落到同一句「设置孕周后…」，
 *     过期用户被告知去设置孕周，点下一周后提示还直接消失；
 *   · 脚注写「21 周及以前为头臀长」与 4~6 周数据（胚泡/胚芽大小）矛盾，且缺免责声明；
 *   · 标题用 strong、emoji 未隐藏、导航按钮 34px 无焦点环、返回按钮用低对比 `--info-color`。
 *
 * 本套件是纯源码静态断言 + parseWeekQuery 行为抽测（不起服务），支持
 * PJ_WEEKLY_VUE 指向反例副本做 Red / Break Check。
 *
 * 用法：node tools/verify/verify_weekly_detail.js
 * 反例：PJ_WEEKLY_VUE=tools/verify/.tmp/p3-111-pre-WeeklyDetailView.vue node tools/verify/verify_weekly_detail.js
 */
'use strict'

const fs = require('fs')
const path = require('path')
const env = require('./_env')

const VUE = process.env.PJ_WEEKLY_VUE
  ? path.resolve(process.cwd(), process.env.PJ_WEEKLY_VUE)
  : path.join(env.REPO, 'frontend', 'src', 'views', 'WeeklyDetailView.vue')

let pass = 0
let fail = 0
const failures = []
function check(name, cond, extra) {
  if (cond) {
    pass++
    console.log('  ✔ ' + name)
  } else {
    fail++
    failures.push(name + (extra ? ' ← ' + extra : ''))
    console.log('  ✘ ' + name + (extra ? '  ← ' + extra : ''))
  }
}

/** 按花括号配对抽出 parseWeekQuery 本体并去掉 TS 类型，编译成真函数 */
function extractParseWeekQuery(src) {
  const at = src.indexOf('function parseWeekQuery')
  if (at < 0) return { error: '找不到 function parseWeekQuery' }
  const open = src.indexOf('{', at)
  if (open < 0) return { error: 'parseWeekQuery 缺函数体' }
  let depth = 0
  let end = -1
  for (let i = open; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) { end = i; break }
    }
  }
  if (end < 0) return { error: 'parseWeekQuery 花括号未配对' }
  let raw = src.slice(at, end + 1)
    .replace(/:\s*unknown\b/g, '')
    .replace(/:\s*number\s*\|\s*null\b/g, '')
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(`const MIN_WEEK = 4, MAX_WEEK = 40; return (${raw});`)()
    if (typeof fn !== 'function') return { error: '抽出来的不是函数' }
    return { fn }
  } catch (e) {
    return { error: '编译失败：' + e.message }
  }
}

console.log('='.repeat(60))
console.log('本周变化页（WeeklyDetailView.vue）状态/路由/无障碍/口径核查')
console.log('文件：' + path.relative(env.REPO, VUE).split(path.sep).join('/'))
console.log('='.repeat(60))

if (!fs.existsSync(VUE)) {
  console.log('✘ 文件不存在：' + VUE)
  process.exitCode = 1
} else {
  const src = fs.readFileSync(VUE, 'utf8')
  const scriptStart = src.indexOf('<script')
  const scriptEnd = src.indexOf('</script>')
  const styleStart = src.indexOf('<style')
  const tpl = scriptStart >= 0 ? src.slice(0, scriptStart) : src
  const script = scriptStart >= 0 && scriptEnd > scriptStart ? src.slice(scriptStart, scriptEnd) : ''
  const style = styleStart >= 0 ? src.slice(styleStart) : ''

  const block = (sel) => {
    const i = style.indexOf(sel)
    if (i < 0) return ''
    const b = style.indexOf('{', i)
    const e = style.indexOf('}', b)
    return b >= 0 && e > b ? style.slice(b + 1, e) : ''
  }

  // ── A. 档案状态与口径 ──
  console.log('\nA. 档案状态与口径')
  check('A1 引入 usePregnancyStore 并拿到 store；useRoute/useRouter 都接入',
    /import\s*\{\s*useRoute,\s*useRouter\s*\}\s*from\s*['"]vue-router['"]/.test(script)
    && /import\s*\{\s*usePregnancyStore\s*\}\s*from\s*['"]@\/stores\/pregnancy['"]/.test(script)
    && /const\s+store\s*=\s*usePregnancyStore\(\)/.test(script)
    && /const\s+router\s*=\s*useRouter\(\)/.test(script))
  check('A2 引入 StateBlock 组件',
    /import\s+StateBlock\s+from\s+['"]@\/components\/common\/StateBlock\.vue['"]/.test(script))
  check('A3 ProfileState 七态齐全（loading/error/empty/incomplete/preparing/overdue/ready）',
    /type\s+ProfileState\s*=\s*'loading'\s*\|\s*'error'\s*\|\s*'empty'\s*\|\s*'incomplete'\s*\|\s*'preparing'\s*\|\s*'overdue'\s*\|\s*'ready'/.test(script)
    && /const\s+profileState\s*=\s*computed<ProfileState>/.test(script))
  check('A4 加载中先判 store.loading（不伪装成未设置/第 4 周）',
    /if\s*\(\s*store\.loading\s*&&\s*!a\s*\)\s*return\s*'loading'/.test(script)
    && /v-if="profileState === 'loading'"/.test(tpl)
    && /state="loading"[\s\S]{0,100}?正在读取孕期档案…/.test(tpl))
  check('A5 加载失败单独走 error + StateBlock，不落到空态',
    /if\s*\(\s*store\.loadError\s*&&\s*!a\s*\)\s*return\s*'error'/.test(script)
    && /v-else-if="profileState === 'error'"/.test(tpl)
    && /state="error"[\s\S]{0,160}?孕期档案没能加载出来/.test(tpl)
    && /这不代表你没建档/.test(tpl))
  check('A6 读取失败有防重入「重新读取」按钮（retrying + fetchActivePregnancy）',
    /const\s+retrying\s*=\s*ref\(false\)/.test(script)
    && /if\s*\(retrying\.value\)\s*return/.test(script)
    && /await\s+store\.fetchActivePregnancy\(\)/.test(script)
    && /finally\s*\{\s*retrying\.value\s*=\s*false\s*\}/.test(script)
    && /:disabled="retrying"[^>]*@click="retryProfile"/.test(tpl)
    && /\{\{\s*retrying\s*\?\s*'读取中…'\s*:\s*'重新读取'\s*\}\}/.test(tpl))
  check('A7 区分「真的没有孕期档案」→ empty + 去设置入口',
    /if\s*\(\s*!store\.currentPregnancy\s*&&\s*!a\s*\)\s*return\s*'empty'/.test(script)
    && /profileState\.value\s*===\s*'empty'/.test(script)
    && /还没有孕期档案，当前显示第 \$\{displayWeek\.value\} 周科普内容/.test(script)
    && /actionLabel:\s*'去设置孕周'/.test(script)
    && /<router-link[\s\S]{0,180}?to="\/settings"/.test(tpl))
  check('A8 区分「有档案但缺预产期/末次月经或孕周无效」→ incomplete',
    /if\s*\(\s*!a\s*\|\|\s*a\.stageKey\s*===\s*'unknown'\s*\)\s*return\s*'incomplete'/.test(script)
    && /profileState\.value\s*===\s*'incomplete'/.test(script)
    && /预产期或末次月经/.test(script)
    && /无法定位当前孕周/.test(script)
    && /actionLabel:\s*'去补充孕周'/.test(script))
  check('A9 备孕期单独提示（距末次月经约 N 天），不再叫用户「设置孕周」',
    /if\s*\(\s*a\.isPrePregnancy\s*\)\s*return\s*'preparing'/.test(script)
    && /profileState\.value\s*===\s*'preparing'\s*&&\s*a/.test(script)
    && /处于备孕期（距末次月经约 \$\{Math\.abs\(a\.totalDays\)\} 天）/.test(script)
    && !/设置孕周后将自动定位/.test(src))
  check('A10 已过预产期单独提示（超过 41 周遵医嘱评估、不要自行催产）',
    /if\s*\(\s*a\.isOverdue\s*\)\s*return\s*'overdue'/.test(script)
    && /profileState\.value\s*===\s*'overdue'\s*&&\s*a/.test(script)
    && /kind:\s*'warn'/.test(script)
    && /已过预产期 \$\{Math\.abs\(a\.daysUntilDue\)\} 天/.test(script)
    && /页面最高展示到第 \$\{MAX_WEEK\} 周/.test(script)
    && /超过 41 周请按产科医生安排评估，不要自行催产/.test(script))
  check('A11 右栏副标题按加载/失败/孕周/过期/备孕/不完整/空档案分状态',
    /const\s+statusSummary\s*=\s*computed/.test(script)
    && /正在读取孕期档案…/.test(script) && /孕期档案读取失败/.test(script)
    && /本周第 \$\{displayWeek\.value\} 周/.test(script)
    && /正在浏览第 \$\{displayWeek\.value\} 周/.test(script)
    && /当前展示第 \$\{MIN_WEEK\} 周（最早一周）科普/.test(script)
    && /备孕期 · 正在浏览第 \$\{displayWeek\.value\} 周科普/.test(script)
    && /孕周信息不完整 · 可先浏览逐周科普/.test(script)
    && /还没有孕期档案 · 可先浏览逐周科普/.test(script))
  check('A12 提示条在无档案/备孕/过期浏览其他周时也持续显示（不再绑 isCurrentWeek）',
    /v-if="profileNotice"/.test(tpl)
    && !/!hasGestationalAge\s*&&\s*isCurrentWeek/.test(tpl)
    && !/class="wd-hint"/.test(src)
    && /当前显示第 \$\{displayWeek\.value\} 周科普内容/.test(script))
  check('A13 删除 watch(currentRealWeek) 清浏览态：档案异步加载不再冲掉显式 ?week=N',
    !/watch\(\s*currentRealWeek/.test(script)
    && !/currentRealWeek,\s*\(\)\s*=>/.test(script))
  check('A14 isCurrentWeek 按 displayWeek === currentRealWeek（Dashboard 传 ?week=本周不再误显「回到本周」）',
    /const\s+isCurrentWeek\s*=\s*computed\(\(\)\s*=>\s*displayWeek\.value\s*===\s*currentRealWeek\.value\)/.test(script)
    && !/browsingWeek\.value\s*===\s*null\s*\)\s*$/.test(script))
  check('A15 canReturnCurrent 只对已知有效孕周（ready/overdue）且不在当前周时显示',
    /const\s+hasKnownWeek\s*=\s*computed\(\(\)\s*=>\s*profileState\.value\s*===\s*'ready'\s*\|\|\s*profileState\.value\s*===\s*'overdue'\)/.test(script)
    && /const\s+canReturnCurrent\s*=\s*computed\(\(\)\s*=>\s*hasKnownWeek\.value\s*&&\s*!isCurrentWeek\.value\)/.test(script)
    && /v-if="canReturnCurrent"/.test(tpl))
  check('A16 「本周」角标只给 ready 且实际孕周≥4 且 displayWeek 等于当前周',
    /const\s+isActualCurrentWeek\s*=\s*computed\(\(\)\s*=>\s*[\s\S]{0,180}?profileState\.value\s*===\s*'ready'[\s\S]{0,140}?age\.value\.weeks\s*>=\s*MIN_WEEK[\s\S]{0,80}?isCurrentWeek\.value/.test(script)
    && /v-if="isActualCurrentWeek"[^>]*>本周</.test(tpl))
  check('A17 回到按钮文案：过期→回到第 40 周；不足 4 周→回到最早一周；其余回到本周',
    /if\s*\(profileState\.value\s*===\s*'overdue'\)\s*return\s*`回到第 \$\{MAX_WEEK\} 周`/.test(script)
    && /age\.value\s*&&\s*age\.value\.weeks\s*<\s*MIN_WEEK\)\s*return\s*`回到第 \$\{MIN_WEEK\} 周（最早一周）`/.test(script)
    && /return\s*'回到本周'/.test(script))
  check('A18 脚注修正 4~6 周口径（胚泡/胚芽），不再说「21 周及以前为头臀长」',
    !/21 周及以前为头臀长/.test(src)
    && !/孕20周前为头臀长/.test(src)
    && /孕 4~6 周仅标注胚泡\/胚芽大小/.test(src)
    && /孕 7~21 周为头臀长（坐高）/.test(src)
    && /孕 22 周起为头脚长（全身）/.test(src))
  check('A19 脚注加科普免责声明与就医提示（不构成诊断/治疗建议）',
    /科普参考，不构成诊断或治疗建议/.test(src)
    && /腹痛、阴道出血、胎动异常/.test(src)
    && /请及时就医/.test(src)
    && /role="note"/.test(tpl))

  // ── B. 路由 query 与导航 ──
  console.log('\nB. 路由 query 与周导航')
  check('B1 parseWeekQuery 只接受字符串、trim、纯 1~2 位数字并限 4~40',
    /function\s+parseWeekQuery\(raw:\s*unknown\):\s*number\s*\|\s*null/.test(script)
    && /typeof\s+raw\s*!==\s*'string'\)\s*return\s*null/.test(script)
    && /raw\.trim\(\)/.test(script)
    && /\/\^\\d\{1,2\}\$\/\.test\(text\)/.test(script)
    && /n\s*>=\s*MIN_WEEK\s*&&\s*n\s*<=\s*MAX_WEEK\s*\?\s*n\s*:\s*null/.test(script))
  {
    const got = extractParseWeekQuery(script)
    if (got.error) {
      check('B2 parseWeekQuery 行为抽测（合法整数通过，小数/越界/非字符串拒绝）', false, got.error)
    } else {
      const cases = [
        ['4', 4], ['40', 40], [' 20 ', 20], ['04', 4], ['004', null],
        ['3', null], ['41', null], ['0', null], ['-1', null],
        ['4.6', null], ['40.4', null], ['20.5', null], ['1e1', null],
        ['+5', null], ['', null], ['abc', null], ['20周', null], ['4 0', null],
        [null, null], [undefined, null], [['20'], null], [20, null],
      ]
      const bad = []
      for (const [input, expect] of cases) {
        let actual
        try { actual = got.fn(input) } catch (e) { actual = 'THROW:' + e.message }
        if (actual !== expect) bad.push(`${JSON.stringify(input)}→${JSON.stringify(actual)}（期望 ${JSON.stringify(expect)}）`)
      }
      check('B2 parseWeekQuery 行为抽测（合法整数通过，小数/越界/非字符串拒绝）', bad.length === 0, bad.join(' | '))
    }
  }
  check('B3 初始化改为 parseWeekQuery(route.query.week)，删掉只在 setup 读一次的 IIFE',
    /const\s+browsingWeek\s*=\s*ref<number\s*\|\s*null>\(parseWeekQuery\(route\.query\.week\)\)/.test(script)
    && !/const\s+queryWeek\s*=\s*\(\(\)\s*=>/.test(script))
  check('B4 watch(() => route.query.week) 响应外部 query 变化（immediate）',
    /watch\(\s*\(\)\s*=>\s*route\.query\.week[\s\S]{0,600}?browsingWeek\.value\s*=\s*parsed[\s\S]{0,120}\{\s*immediate:\s*true\s*\}/.test(script))
  check('B5 自己 replace 的回显不覆盖快速连点：ownQueryWrites 集合守卫',
    /const\s+ownQueryWrites\s*=\s*new\s+Set<number\s*\|\s*null>\(\)/.test(script)
    && /ownQueryWrites\.add\(week\)/.test(script)
    && /if\s*\(ownQueryWrites\.has\(parsed\)\)\s*return/.test(script)
    && /ownQueryWrites\.clear\(\)/.test(script))
  check('B6 切换周用 router.replace 写 ?week=N，保留其他 query；回本周删除 week',
    /function\s+syncWeekQuery\(week:\s*number\s*\|\s*null\)/.test(script)
    && /const\s+nextQuery\s*=\s*\{\s*\.\.\.route\.query\s*\}/.test(script)
    && /if\s*\(week\s*===\s*null\)\s*delete\s+nextQuery\.week[\s\S]{0,80}?nextQuery\.week\s*=\s*String\(week\)/.test(script)
    && /router\.replace\(\{\s*path:\s*route\.path,\s*query:\s*nextQuery\s*\}\)/.test(script)
    && !/router\.push\(/.test(script))
  check('B7 shiftWeek 边界拦截 + 写 browsingWeek + 同步 URL',
    /function\s+shiftWeek\(delta:\s*number\)[\s\S]{0,220}?if\s*\(next\s*<\s*MIN_WEEK\s*\|\|\s*next\s*>\s*MAX_WEEK\)\s*return[\s\S]{0,120}?browsingWeek\.value\s*=\s*next[\s\S]{0,60}?syncWeekQuery\(next\)/.test(script))
  check('B8 goCurrentWeek 清空浏览态并移除 URL 的 week',
    /function\s+goCurrentWeek\(\)\s*\{\s*browsingWeek\.value\s*=\s*null\s*;?\s*syncWeekQuery\(null\)/.test(script))
  check('B9 周导航支持左右方向键切换（nav @keydown.left/right.prevent）',
    /@keydown\.left\.prevent="shiftWeek\(-1\)"/.test(tpl)
    && /@keydown\.right\.prevent="shiftWeek\(1\)"/.test(tpl)
    && /aria-label="孕周浏览（左右方向键可切换）"/.test(tpl))
  check('B10 上一周/下一周按钮 aria-label 与 title 带目标周数，并标明边界',
    /const\s+prevWeekLabel\s*=\s*computed\([\s\S]{0,220}?上一周：第 \$\{displayWeek\.value - 1\} 周[\s\S]{0,100}?已是第 4 周（最早一周），没有上一周/.test(script)
    && /const\s+nextWeekLabel\s*=\s*computed\([\s\S]{0,220}?下一周：第 \$\{displayWeek\.value \+ 1\} 周[\s\S]{0,100}?已是第 40 周（最后一周），没有下一周/.test(script)
    && /:aria-label="prevWeekLabel"/.test(tpl)
    && /:title="prevWeekLabel"/.test(tpl)
    && /:aria-label="nextWeekLabel"/.test(tpl)
    && /:title="nextWeekLabel"/.test(tpl))
  check('B11 两个导航按钮 type="button" + aria-controls="wd-week-panel" + aria-keyshortcuts',
    (tpl.match(/class="wd-nav-btn"/g) || []).length === 2
    && (tpl.match(/type="button"[\s\S]{0,160}?class="wd-nav-btn"/g) || []).length === 2
    && (tpl.match(/aria-controls="wd-week-panel"/g) || []).length >= 2
    && /aria-keyshortcuts="ArrowLeft"/.test(tpl)
    && /aria-keyshortcuts="ArrowRight"/.test(tpl))
  check('B12 内容面板 id="wd-week-panel" 与 aria-controls 对应',
    /id="wd-week-panel"/.test(tpl) && /class="wd-panel"/.test(tpl))
  check('B13 周数区域 aria-live="polite" aria-atomic="true" 播报切换',
    /class="wd-week-num"\s+aria-live="polite"\s+aria-atomic="true"/.test(tpl))
  check('B14 导航按钮仍在 4/40 边界禁用',
    /:disabled="displayWeek <= MIN_WEEK"/.test(tpl)
    && /:disabled="displayWeek >= MAX_WEEK"/.test(tpl))
  check('B15 回到按钮 type="button" + 点击 goCurrentWeek',
    /v-if="canReturnCurrent"[\s\S]{0,160}?type="button"[\s\S]{0,120}?@click="goCurrentWeek"/.test(tpl))

  // ── C. 语义 / 无障碍 / 样式 ──
  console.log('\nC. 语义 / 无障碍 / 样式')
  check('C1 页头 h1「本周变化」+ 动态副标题 statusSummary',
    /<h1 id="wd-title" class="wd-title">本周变化<\/h1>/.test(tpl)
    && /<p class="wd-subtitle">\{\{\s*statusSummary\s*\}\}<\/p>/.test(tpl))
  check('C2 页头标题/副标题有对应样式且使用全局文字令牌',
    /\.wd-title\s*\{[\s\S]{0,180}?color:\s*var\(--text-color\)/.test(style)
    && /\.wd-subtitle\s*\{[\s\S]{0,160}?color:\s*var\(--text-secondary\)/.test(style))
  check('C3 三个内容 section 用 aria-labelledby 关联标题',
    /<section class="wd-block baby" aria-labelledby="wd-baby-title">/.test(tpl)
    && /<section class="wd-block mom" aria-labelledby="wd-mom-title">/.test(tpl)
    && /<section class="wd-block tip" aria-labelledby="wd-tip-title">/.test(tpl))
  check('C4 三块标题由 <strong> 改 <h2>，样式走 .wd-block-heading',
    /<h2 id="wd-baby-title" class="wd-block-heading">宝宝变化<\/h2>/.test(tpl)
    && /<h2 id="wd-mom-title" class="wd-block-heading">妈妈变化<\/h2>/.test(tpl)
    && /<h2 id="wd-tip-title" class="wd-block-heading">本周小贴士<\/h2>/.test(tpl)
    && !/<strong>宝宝变化<\/strong>|<strong>妈妈变化<\/strong>|<strong>本周小贴士<\/strong>/.test(tpl)
    && /\.wd-block-heading\s*\{[\s\S]{0,120}?margin:\s*0/.test(style))
  check('C5 三个装饰 emoji aria-hidden="true"',
    /class="wd-block-icon"\s+aria-hidden="true">👶/.test(tpl)
    && /class="wd-block-icon"\s+aria-hidden="true">🤰/.test(tpl)
    && /class="wd-block-icon"\s+aria-hidden="true">💡/.test(tpl))
  check('C6 宝宝/妈妈要点列表补 aria-label',
    /<ul class="wd-points" aria-label="宝宝本周发育要点">/.test(tpl)
    && /<ul class="wd-points" aria-label="妈妈本周变化要点">/.test(tpl))
  check('C7 统计卡组补 role=list/listitem 与 aria-label',
    /class="wd-stats"\s+role="list"\s+aria-label="本周发育参考数据"/.test(tpl)
    && (tpl.match(/class="wd-stat"\s+role="listitem"/g) || []).length === 3)
  check('C8 统计卡改 grid auto-fit，避免 flex 换行时最后一行被拉伸',
    /\.wd-stats\s*\{[\s\S]{0,160}?display:\s*grid[\s\S]{0,120}?grid-template-columns:\s*repeat\(auto-fit,\s*minmax\(140px,\s*1fr\)\)/.test(style)
    && !/\.wd-stat\s*\{[\s\S]{0,200}?flex:\s*1\b/.test(style))
  check('C9 统计标签与脚注字号提到 12px、脚注行高 1.65',
    /\.wd-stat-label\s*\{[\s\S]{0,80}?font-size:\s*12px/.test(style)
    && /\.wd-footnote\s*\{[\s\S]{0,220}?font-size:\s*12px/.test(style)
    && /\.wd-footnote\s*\{[\s\S]{0,220}?line-height:\s*1\.65/.test(style)
    && /\.wd-footnote p\s*\{\s*margin:\s*0/.test(style))
  check('C10 周导航左右按钮 44×44 触控尺寸；回到按钮 min-height 44px',
    /\.wd-nav-btn\s*\{[\s\S]{0,120}?width:\s*44px[\s\S]{0,60}?height:\s*44px/.test(style)
    && /\.wd-back-btn\s*\{[\s\S]{0,120}?min-height:\s*44px/.test(style))
  check('C11 导航/回到/内联链接/重试按钮全部有 :focus-visible 焦点环',
    /\.wd-nav-btn:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\);\s*outline-offset:\s*2px;/.test(style)
    && /\.wd-back-btn:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\);\s*outline-offset:\s*2px;/.test(style)
    && /\.wd-inline-link:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\);\s*outline-offset:\s*2px;/.test(style)
    && /\.wd-retry-btn:focus-visible\s*\{\s*outline:\s*2px solid var\(--primary-color\);\s*outline-offset:\s*2px;/.test(style))
  check('C12 回到按钮文字色由 --info-color 改 --info-ink（对比度达标）并加粗',
    /color:\s*var\(--info-ink\)/.test(block('.wd-back-btn'))
    && !/var\(--info-color\)/.test(block('.wd-back-btn'))
    && /font-weight:\s*600/.test(block('.wd-back-btn')))
  check('C13 prefers-reduced-motion 关掉按钮缩放与过渡',
    /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{[\s\S]{0,220}?\.wd-nav-btn\s*\{\s*transition:\s*none;?\s*\}[\s\S]{0,120}?transform:\s*none/.test(style)
    && /\.wd-retry-btn\s*\{\s*transition:\s*none;?\s*\}/.test(style))
  check('C14 状态提示条 info/warn 配色走全局令牌，整份样式无裸 hex/rgb',
    /\.wd-notice--info\s*\{[\s\S]{0,100}?background:\s*var\(--bg-tint-blue\)[\s\S]{0,80}?color:\s*var\(--text-secondary\)/.test(style)
    && /\.wd-notice--warn\s*\{[\s\S]{0,100}?background:\s*var\(--bg-tint-cream\)[\s\S]{0,80}?color:\s*var\(--warning-ink\)/.test(style)
    && !/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(style))
  check('C15 重试按钮 min-height 44px + 禁用态 + hover 走令牌',
    /\.wd-retry-btn\s*\{[\s\S]{0,180}?min-height:\s*44px/.test(style)
    && /\.wd-retry-btn:disabled\s*\{[\s\S]{0,80}?opacity:\s*0\.55/.test(style)
    && /\.wd-retry-btn:hover:not\(:disabled\)\s*\{\s*background:\s*var\(--bg-tint-pink\);/.test(style))
  check('C16 内联链接 min-height 44px + --info-ink 文字色',
    /\.wd-inline-link\s*\{[\s\S]{0,180}?min-height:\s*44px[\s\S]{0,180}?color:\s*var\(--info-ink\)/.test(style))
  check('C17 「本周」角标与周数布局样式走令牌',
    /\.wd-current-tag\s*\{[\s\S]{0,220}?background:\s*var\(--bg-tint-pink\)[\s\S]{0,120}?color:\s*var\(--text-secondary\)/.test(style)
    && /\.wd-week-num\s*\{[\s\S]{0,220}?display:\s*inline-flex/.test(style))
  check('C18 提示条 role="status"；StateBlock / 页面结构无旧 .wd-hint 残留',
    /class="wd-notice"[\s\S]{0,100}?role="status"/.test(tpl)
    && !/\.wd-hint\s*\{/.test(style)
    && !/wd-hint/.test(tpl))
  check('C19 内容区包装 .wd-panel 保留原有纵向间距 14px',
    /\.wd-panel\s*\{[\s\S]{0,120}?display:\s*flex[\s\S]{0,80}?flex-direction:\s*column[\s\S]{0,40}?gap:\s*14px/.test(style))

  console.log('\n' + '='.repeat(60))
  if (fail > 0) {
    console.log('失败项：')
    failures.forEach((f) => console.log('  - ' + f))
  }
  console.log(`合计: ${pass} 通过 / ${fail} 失败`)
  process.exitCode = fail ? 1 : 0
}