// F7/F8 护栏（2026-12-10）：`week_range` 的「周」单位只许由内容决定。
//
// 【为什么不能只靠 grep】
// F7 那轮真机抓到产检页「孕15-20周(孕4-5月)周」二次拼单位；修的过程中又踩了反向坑：
// 把模板里的「周」删干净后，首页裸数字 "15" 变成 "15"（单位丢了）。两次都是
// 「我以为这个字段只有一种格式」。于是这次不看「写得像不像」，而是**把真源码拉出来跑**：
// 从 DashboardView.vue 里按括号配对抽出 `const weekText = …` 本体，eval 成函数，
// 逐个输入喂进去 —— 模板、注释怎么改都不影响这条，只要行为变了就红。
//
// 【反例自检】下面 CASE 里同时有「必须补周」和「必须不许再补周」两组：
//   · 把判据退化成 `return s + '周'`（无条件拼）⇒ "15-20周(孕4-5月)" 用例红
//   · 把判据退化成 `return s`（完全不拼）      ⇒ "15" 与 "15-20" 用例红
//   · 只保留 /^\d+$/（F7 第一版）              ⇒ "15-20" 用例红（那正是 F8 补的口子）
//
// 用法：node tools/verify/verify_week_text.js
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..', '..');
const VIEW = path.join(REPO, 'frontend', 'src', 'views', 'DashboardView.vue');
const CHECKUP = path.join(REPO, 'frontend', 'src', 'views', 'CheckupScheduleView.vue');
const SRC_DIR = path.join(REPO, 'frontend', 'src');

let PASS = 0;
let FAIL = 0;

function ok(cond, label, detail) {
  if (cond) { PASS++; console.log(`  ✓ ${label}`); }
  else { FAIL++; console.log(`  ✗ ${label}${detail ? ` —— ${detail}` : ''}`); }
}

/** 从 SFC 源码里按括号配对抽出 weekText 本体，去掉 TS 类型注解后编译成真函数 */
function extractWeekText(src) {
  const at = src.indexOf('const weekText');
  if (at < 0) return { error: 'DashboardView.vue 里找不到 `const weekText`' };
  const eq = src.indexOf('=', at);
  const open = src.indexOf('{', eq);
  if (eq < 0 || open < 0) return { error: 'weekText 的定义不像「= … => { … }」，抽不出来' };
  let depth = 0;
  let end = -1;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { end = i; break; } }
  }
  if (end < 0) return { error: 'weekText 的括号没配对' };
  const raw = src.slice(eq + 1, end + 1).trim().replace(/:\s*unknown/g, '');
  try {
    // eslint-disable-next-line no-new-func
    const fn = new Function(`return (${raw});`)();
    if (typeof fn !== 'function') return { error: '抽出来的东西不是函数' };
    return { fn, raw };
  } catch (e) {
    return { error: `weekText 编译失败：${e.message}` };
  }
}

/** 递归收集前端源码里的 .vue（只看会渲染的视图/组件/布局） */
function walkVue(dir, out) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walkVue(p, out);
    else if (name.endsWith('.vue')) out.push(p);
  }
  return out;
}

(async () => {
  console.log('==== weekText：week_range 的「周」只许按内容补 ====\n');

  const dv = fs.readFileSync(VIEW, 'utf8');
  const got = extractWeekText(dv);

  // ---- A. 结构：首页必须走 helper，不许在模板里写死单位 ----
  ok(/\{\{\s*weekText\(item\.week_range\)\s*\}\}/.test(dv),
    '首页产检卡走 weekText(item.week_range)',
    '模板没调用 helper，说明又回到「两种格式写死一种」');
  ok(!/\{\{\s*item\.week_range\s*\}\}周/.test(dv),
    '首页没有写死 `{{ item.week_range }}周`',
    '排期整串会渲染成「…周(孕4-5月)周」');

  // ---- B. 行为：抽出真函数逐个喂 ----
  if (got.error) {
    ok(false, '抽出 weekText 本体', got.error);
  } else {
    const weekText = got.fn;

    const CASES = [
      // [输入, 期望, 这条守的是什么]
      ['15', '15周', '裸数字（后端推荐项的真实形态）'],
      [15, '15周', '数字型（不是字符串也得认）'],
      [' 15 ', '15周', '前后空格'],
      ['15-20', '15-20周', 'F8：裸区间不许丢单位'],
      ['15~20', '15~20周', 'F8：波浪线区间'],
      ['15 - 20', '15-20周', 'F8：区间带空格，输出收干净'],
      ['15-20周(孕4-5月)', '15-20周(孕4-5月)', 'F7：排期整串原样，不许再拼「周」'],
      ['6-8周(孕2月)', '6-8周(孕2月)', 'F7：早期整串'],
      ['15周', '15周', '已经带单位的不许变成「15周周」'],
      ['', '--', '空串占位'],
      ['   ', '--', '全空格占位'],
      [null, '--', 'null 占位'],
      [undefined, '--', 'undefined 占位'],
      ['孕周待定', '孕周待定', '人话原样'],
      ['15abc', '15abc', '不该瞎补数字尾缀'],
    ];

    for (const [input, expect, why] of CASES) {
      let actual;
      try { actual = weekText(input); } catch (e) { actual = `THROW:${e.message}`; }
      ok(actual === expect, `${why}：${JSON.stringify(input)} → ${JSON.stringify(expect)}`,
        `实际 ${JSON.stringify(actual)}`);
      ok(!/周周|周\)周/.test(String(actual ?? '')), `不出现重复单位（${JSON.stringify(input)}）`,
        `实际 ${JSON.stringify(actual)}`);
    }

    // ---- C. 反例自检：把判据退化掉，本套件必须能抓到 ----（用同一批用例抽样）
    const brokenUncond = (w) => String(w ?? '').trim() + '周';           // 无条件拼
    const brokenNone = (w) => String(w ?? '').trim() || '--';            // 完全不拼
    const brokenF7v1 = (w) => {                                          // F7 第一版：只认纯数字
      const s = String(w ?? '').trim();
      if (!s) return '--';
      return /^\d+$/.test(s) ? s + '周' : s;
    };
    const seesDirty = (fn) => !['15-20周(孕4-5月)', '15周'].every(x => fn(x) === x);
    const seesLost = (fn) => ['15', '15-20'].some(x => !String(fn(x)).endsWith('周'));
    ok(seesDirty(brokenUncond), '反例：无条件拼「周」会被「整串/已带单位」用例抓到');
    ok(seesLost(brokenNone), '反例：完全不拼会被「裸数字/裸区间」用例抓到');
    ok(seesLost(brokenF7v1), '反例：只认 /^\\d+$/（F7 第一版）会被「裸区间」用例抓到');
    ok(!(seesLost(weekText) || seesDirty(weekText)), '现役 weekText 既没丢单位也没重复单位');
  }

  // ---- D. 全站扫一遍：任何视图都不许在 week_range 后面再拼「周」 ----
  const vues = walkVue(SRC_DIR, []);
  const offenders = [];
  for (const f of vues) {
    const txt = fs.readFileSync(f, 'utf8');
    const rel = path.relative(REPO, f).replace(/\\/g, '/');
    // 插值 { { … week_range … } } 之后 40 字内出现「周」= 二次拼接
    const re = /week_range[^}]{0,40}\}\}\s*周/g;
    let m;
    while ((m = re.exec(txt))) offenders.push(`${rel}: ${m[0].slice(0, 60)}`);
  }
  ok(offenders.length === 0, `全站 ${vues.length} 个 .vue 无「week_range}}周」二次拼接`,
    offenders.join(' | '));

  // ---- E. 产检页两条文案必须直接渲染本体（F7 的另一半） ----
  const ck = fs.readFileSync(CHECKUP, 'utf8');
  ok(ck.includes("（{{ nextCheckup.week_range || '孕周待定' }}）"), '产检页「下一次产检」渲染 week_range 本体');
  ok(ck.includes('（{{ currentCheckup.week_range }}）'), '产检页「本次推荐」渲染 week_range 本体');

  console.log('');
  console.log(`==== 结果：${PASS} 通过 / ${FAIL} 失败 ====`);
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
