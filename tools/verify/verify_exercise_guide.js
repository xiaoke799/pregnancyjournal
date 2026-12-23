#!/usr/bin/env node
/**
 * 运动指南页（ExerciseGuideView.vue）阶段判定 / 状态 / 无障碍 / 安全口径核查（P3-109）
 *
 * 【为什么需要它】
 *   · 原页把 preparing（备孕）、unknown（未设置孕周）都映射成 early，
 *     阶段卡直接写「当前阶段 · 孕早期（1~3月）」，未怀孕/还没建档的用户会被误报孕周；
 *   · 档案加载中 / 拉取失败时没有状态区分，失败会被当成「真的没设置」；
 *   · 折叠面板用 static default-expanded-names，孕周异步加载或跨天切阶段后不会跟着展开；
 *   · P3-92 医学文案之后，页面交互/无障碍/文案一致性（见红、饭后时间、踝泵频次、停止信号缺胎动减少）仍无套件守住。
 *
 * 本套件是纯源码静态断言（不起服务），支持 PJ_EX_VUE 指向反例副本做 Red / Break Check。
 *
 * 用法：node tools/verify/verify_exercise_guide.js
 * 反例：PJ_EX_VUE=tools/verify/.tmp/p3-109-pre-ExerciseGuideView.vue node tools/verify/verify_exercise_guide.js
 */
'use strict'

const fs = require('fs')
const path = require('path')
const env = require('./_env')

const VUE = process.env.PJ_EX_VUE
  ? path.resolve(process.cwd(), process.env.PJ_EX_VUE)
  : path.join(env.REPO, 'frontend', 'src', 'views', 'ExerciseGuideView.vue')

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

console.log('='.repeat(60))
console.log('运动指南页（ExerciseGuideView.vue）阶段/状态/无障碍/口径核查')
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

  const has = (re) => re.test(src)
  const block = (sel) => {
    const i = style.indexOf(sel)
    if (i < 0) return ''
    const b = style.indexOf('{', i)
    const e = style.indexOf('}', b)
    return b >= 0 && e > b ? style.slice(b + 1, e) : ''
  }

  // ── A. 阶段判定：备孕 / 未设置 / 过期 / 加载 / 失败都不冒充孕早期 ──
  console.log('\nA. 阶段判定与档案状态')
  check('A1 引入 usePregnancyStore 并拿到 store', /import\s*\{\s*usePregnancyStore\s*\}\s*from\s*['"]@\/stores\/pregnancy['"]/.test(script)
    && /const\s+store\s*=\s*usePregnancyStore\(\)/.test(script))
  check('A2 panelStageKey 保留 mid / late≥37→prepartum / nursing→prepartum 映射',
    /const\s+panelStageKey\s*=\s*computed<PanelKey>/.test(script)
    && /key\s*===\s*'mid'/.test(script)
    && /\(age\.value\?\.weeks\s*\?\?\s*0\)\s*>=\s*37\s*\?\s*'prepartum'\s*:\s*'late'/.test(script)
    && /key\s*===\s*'nursing'\)\s*return\s*'prepartum'/.test(script))
  check('A3 cardStageKey 先判 loading（store.loading && !currentPregnancy）',
    /const\s+cardStageKey\s*=\s*computed<CardKey>/.test(script)
    && /if\s*\(store\.loading\s*&&\s*!store\.currentPregnancy\)\s*return\s*'loading'/.test(script))
  check('A4 cardStageKey 区分 loadError → profile-error',
    /if\s*\(store\.loadError\s*&&\s*!store\.currentPregnancy\)\s*return\s*'profile-error'/.test(script))
  check('A5 cardStageKey 区分 preparing（备孕）',
    /raw\s*===\s*'preparing'\)\s*return\s*'preparing'/.test(script))
  check('A6 cardStageKey 区分 unknown / 无 age',
    /if\s*\(!age\.value\s*\|\|\s*raw\s*===\s*'unknown'\)\s*return\s*'unknown'/.test(script))
  check('A7 cardStageKey 区分 nursing / isOverdue → overdue',
    /if\s*\(raw\s*===\s*'nursing'\s*\|\|\s*age\.value\.isOverdue\)\s*return\s*'overdue'/.test(script))
  check('A8 STAGE_INFO 含 preparing 且名称为「备孕期」',
    /preparing:\s*\{[\s\S]*?name:\s*'备孕期'/.test(script))
  check('A9 STAGE_INFO 含 unknown 且名称为「尚未设置孕周」',
    /unknown:\s*\{[\s\S]*?name:\s*'尚未设置孕周'/.test(script))
  check('A10 STAGE_INFO 含 overdue，写明 41 周评估引产与不要自行催产',
    /overdue:\s*\{[\s\S]*?name:\s*'已过预产期'/.test(script)
    && /41\s*周仍未分娩请按医生安排住院评估引产/.test(script)
    && /不要自行催产/.test(script))
  check('A11 STAGE_INFO 含 loading「正在读取孕期档案」',
    /loading:\s*\{[\s\S]*?name:\s*'正在读取孕期档案'/.test(script))
  check('A12 STAGE_INFO 含 profile-error「孕期档案没拉到」',
    /'profile-error':\s*\{[\s\S]*?name:\s*'孕期档案没拉到'/.test(script))
  check('A13 去掉 Record<string, any> 与 || map.early 兜底',
    !/Record<string,\s*any>/.test(script) && !/return\s+map\[/.test(script))
  check('A14 StageInfo 接口约束 tagType 联合类型与 Record<CardKey, StageInfo>',
    /interface\s+StageInfo\s*\{[\s\S]*?tagType:\s*'default'\s*\|\s*'primary'/.test(script)
    && /Record<CardKey,\s*StageInfo>/.test(script))
  check('A15 stageContextText 输出具体孕周/备孕/过期/未设置/读取状态',
    /const\s+stageContextText\s*=\s*computed/.test(script)
    && /'正在读取档案'/.test(script)
    && /'档案读取失败'/.test(script)
    && /'未设置孕周'/.test(script)
    && /'备孕期'/.test(script)
    && /`已过预产期 \$\{Math\.abs\(age\.value\.daysUntilDue\)\} 天`/.test(script)
    && /`孕 \$\{age\.value\.weeks\} 周 \$\{age\.value\.days\} 天`/.test(script))
  check('A16 模板阶段标签显示 stageContextText，不再只写「当前阶段」',
    /class="stage-label">当前阶段 · \{\{\s*stageContextText\s*\}\}/.test(tpl))
  check('A17 阶段卡用 cardStageKey 且 aria-labelledby=eg-stage-title',
    /<section\s+class="eg-current-stage"[^>]*:class="'stage-' \+ cardStageKey"[^>]*aria-labelledby="eg-stage-title"/.test(tpl)
    && /<h3 id="eg-stage-title">/.test(tpl))
  check('A18 prepartum 标题改为「足月与临产前（37 周起）」，旧「临产前（足月 · 孕10月）」消失',
    /name:\s*'足月与临产前（37 周起）'/.test(script) && !/临产前（足月 · 孕10月）/.test(src))
  check('A19 孕晚期阶段标签去「提肛练习」，不再把凯格尔/提肛当两项',
    !/提肛练习/.test(src) && /exercises:\s*\['普拉提',\s*'凯格尔',\s*'散步',\s*'坐姿盆底肌'\]/.test(script))
  check('A20 阶段卡目标里的 🎯 与页头 🤸 标记 aria-hidden',
    /class="eg-icon"\s+aria-hidden="true"/.test(tpl)
    && /<p class="stage-goal"><span aria-hidden="true">🎯<\/span>/.test(tpl))

  // ── B. 状态提示与重试 ──
  console.log('\nB. 状态提示与重试入口')
  check('B1 未设置孕周横幅提到「尚未获取到孕周」并给去设置链接',
    /cardStageKey === 'unknown'[\s\S]*?尚未获取到孕周[\s\S]*?<router-link[^>]*to="\/settings"[^>]*>去设置孕周<\/router-link>/.test(tpl))
  check('B2 备孕期横幅说明先展示低强度内容、设置孕周后自动切换',
    /cardStageKey === 'preparing'[\s\S]*?当前处于备孕期[\s\S]*?确认怀孕并设置孕周后会自动切换/.test(tpl))
  check('B3 档案失败横幅 role=alert + 重新读取按钮 + 读取中态 + 防重入',
    /cardStageKey === 'profile-error'[\s\S]*?class="eg-hint eg-hint-error"[^>]*role="alert"/.test(tpl)
    && /class="eg-retry-btn"[^>]*:disabled="store\.loading"[^>]*@click="reloadProfile"/.test(tpl)
    && /store\.loading \? '读取中…' : '重新读取'/.test(tpl)
    && /async function reloadProfile\(\)\s*\{[\s\S]*?if\s*\(store\.loading\)\s*return[\s\S]*?await store\.fetchActivePregnancy\(\)/.test(script))
  check('B4 空 exercises 时不渲染空标签组', /v-if="currentStage\.exercises\.length"\s+class="stage-tags"/.test(tpl))

  // ── C. 折叠面板受控与跳转 ──
  console.log('\nC. 折叠面板受控与跳转')
  check('C1 n-collapse 改为 v-model:expanded-names，不再用静态 default-expanded-names',
    /v-model:expanded-names="expandedNames"/.test(tpl) && !/default-expanded-names/.test(src))
  check('C2 watch panelStageKey 自动展开新阶段面板',
    /const\s+expandedNames\s*=\s*ref<Array<string \| number>>\(\[panelStageKey\.value\]\)/.test(script)
    && /watch\(panelStageKey,\s*\(key\)\s*=>\s*\{[\s\S]*?expandedNames\.value\s*=\s*\[key\]/.test(script))
  check('C3 展开态与是否可跳转由 computed 派生',
    /const\s+isStagePanelOpen\s*=\s*computed\(\(\)\s*=>\s*expandedNames\.value\.includes\(panelStageKey\.value\)\)/.test(script)
    && /const\s+canJumpToPanel\s*=\s*computed\(\(\)\s*=>\s*cardStageKey\.value !== 'loading' && cardStageKey\.value !== 'profile-error'\)/.test(script))
  check('C4 阶段卡按钮带 aria-expanded / aria-controls 与展开/收起动态文案',
    /v-if="canJumpToPanel"/.test(tpl)
    && /class="eg-jump-btn"/.test(tpl)
    && /:aria-expanded="isStagePanelOpen"/.test(tpl)
    && /aria-controls="eg-collapse"/.test(tpl)
    && /@click="goStagePanel"/.test(tpl)
    && /isStagePanelOpen \? '收起本阶段详细建议' : '查看本阶段详细建议'/.test(tpl))
  check('C5 goStagePanel 切换面板并在展开后 nextTick 滚到折叠区',
    /async function goStagePanel\(\)[\s\S]*?expandedNames\.value = willOpen \? \[key\] : \[\][\s\S]*?await nextTick\(\)[\s\S]*?collapseTop\.value\?\.scrollIntoView/.test(script))
  check('C6 滚动尊重 prefers-reduced-motion（reduce 时 behavior=auto）',
    /matchMedia\('\(prefers-reduced-motion: reduce\)'\)\.matches/.test(script)
    && /behavior:\s*prefersReducedMotion\(\)\s*\?\s*'auto'\s*:\s*'smooth'/.test(script))
  check('C7 折叠区有 id/ref/scroll-margin-top 防吸顶遮挡',
    /<div id="eg-collapse" ref="collapseTop" class="eg-collapse">/.test(tpl)
    && /\.eg-collapse\s*\{\s*scroll-margin-top:\s*72px;\s*\}/.test(style))

  // ── D. 医学口径/一致性（P3-92 后续）──
  console.log('\nD. 医学口径与页面一致性')
  check('D1 停止信号补齐「胎动明显减少」', /'胎动明显减少'/.test(script))
  check('D2 临产前警告把「见红」改为「阴道出血（尤其量多）」',
    /阴道出血（尤其量多）或胎动明显减少，立即就医/.test(tpl) && !/见红或胎动明显减少/.test(src))
  check('D3 孕早期散步「饭后至少 1 小时」与全页一致，旧「饭后稍作休息」消失',
    /饭后至少 1 小时再进行/.test(tpl) && !/饭后稍作休息再进行/.test(src))
  check('D4 踝泵频次改为「每小时做 20 次」，旧「一小时做 20 次」消失',
    /每小时做 20 次/.test(tpl) && !/一小时做 20 次/.test(src))
  check('D5 禁忌清单补「未控制的慢性病 / 严重贫血」并提示先由产科医生评估',
    /title:\s*'未控制的慢性病 \/ 严重贫血'/.test(script) && /需先由产科医生评估能否运动/.test(script))
  check('D6 底部声明补「不构成诊断或治疗建议」与运动中不适立即停止',
    /不构成诊断或治疗建议/.test(tpl) && /运动中出现不适请立即停止并就医/.test(tpl))

  // ── E. 无障碍与语义 ──
  console.log('\nE. 无障碍与语义')
  check('E1 页面标题 h2 有 id，页头 emoji 装饰性隐藏', /<h2 id="eg-title">/.test(tpl) && /class="eg-icon"\s+aria-hidden="true"/.test(tpl))
  check('E2 阶段推荐标签组 role=list + aria-label，标签 role=listitem',
    /class="stage-tags"\s+role="list"\s+aria-label="本阶段推荐运动"/.test(tpl)
    && /v-for="ex in currentStage\.exercises"[\s\S]*?role="listitem"/.test(tpl))
  check('E3 停止信号 list 语义与 aria-label',
    /class="signal-list"\s+role="list"\s+aria-label="需要立即停止运动并就医的信号"/.test(tpl)
    && /v-for="s in stopSignals"[\s\S]*?role="listitem"/.test(tpl))
  check('E4 禁忌网格 list 语义与 aria-label',
    /class="forbid-grid"\s+role="list"\s+aria-label="不宜运动或需先咨询产科医生的情况"/.test(tpl)
    && /class="forbid-item"[^>]*role="listitem"/.test(tpl))
  check('E5 禁忌项 key 改用唯一 title，不再拿 emoji 当 key',
    /:key="f\.title"/.test(tpl) && !/:key="f\.icon"/.test(tpl))
  check('E6 禁忌图标 emoji aria-hidden', /class="fi-icon"\s+aria-hidden="true"/.test(tpl))
  check('E7 两个内联标题改为 .forbid-heading / .forbid-heading-sub 类，去内联字体/颜色',
    /class="forbid-heading">出现以下症状/.test(tpl)
    && /class="forbid-heading forbid-heading-sub">这些情况不宜运动/.test(tpl)
    && !/style="font-weight:600;margin-bottom:8px;color:var\(--error-ink/.test(src))
  check('E8 新增可交互控件有 :focus-visible 焦点环',
    /\.eg-jump-btn:focus-visible/.test(style)
    && /\.eg-inline-link:focus-visible/.test(style)
    && /\.eg-retry-btn:focus-visible/.test(style))
  check('E9 跳转按钮最小触控高度 44px', /\.eg-jump-btn\s*\{[\s\S]*?min-height:\s*44px/.test(style))
  check('E10 新增样式全部走全局令牌，无裸 hex/rgb',
    !/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(block('.eg-jump-btn') + block('.eg-hint') + block('.eg-inline-link') + block('.eg-retry-btn') + block('.forbid-heading'))
    && /background:\s*var\(--bg-tint-blue\)/.test(block('.eg-hint'))
    && /background:\s*var\(--bg-tint-danger\)/.test(block('.eg-hint-error'))
    && /color:\s*var\(--primary-700\)/.test(block('.eg-inline-link')))
  check('E11 折叠面板四个阶段面板 name 保持 early/mid/late/prepartum',
    /n-collapse-item name="early"/.test(tpl) && /n-collapse-item name="mid"/.test(tpl)
    && /n-collapse-item name="late"/.test(tpl) && /n-collapse-item name="prepartum"/.test(tpl))

  console.log('\n' + '='.repeat(60))
  if (fail > 0) {
    console.log('失败项：')
    failures.forEach((f) => console.log('  - ' + f))
  }
  console.log(`合计: ${pass} 通过 / ${fail} 失败`)
  process.exitCode = fail ? 1 : 0
}