#!/usr/bin/env node
/**
 * 把网页端 frontend/src/data/weekly-development.ts 的逐周发育数据抽成 JSON，
 * 给安卓端 ui/WeeklyDetail.kt 与首页「本周变化」卡渲染。
 * 和 tools/diet-guide-extract.js、tools/exercise-guide-extract.js 同一套路：
 * 直接解析真源字面量，不手抄中文文案（手抄必错字、必漏段）。
 *
 * 用法：node tools/weekly-dev-extract.js
 * 输出：app/src/main/assets/weekly_development.json
 *
 * 只认这一份真源；Vue 改了重新跑一次即可。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, '..', 'frontend/src/data/weekly-development.ts');
const OUT = path.join(ROOT, 'app/src/main/assets/weekly_development.json');

const src = fs.readFileSync(SRC, 'utf8');

/** 从 `export const WEEK_DATA ... = {` 开始做括号配对（跳过字符串内的括号） */
function readObjectLiteral(text, after) {
  const start = text.indexOf('{', after);
  if (start < 0) throw new Error('object literal start not found');
  let depth = 0;
  let quote = null;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') { i++; continue; }
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  throw new Error('object literal not closed');
}

const anchor = src.indexOf('export const WEEK_DATA');
if (anchor < 0) throw new Error('WEEK_DATA not found');
const literal = readObjectLiteral(src, anchor);

// 字面量里全是字符串/数组/对象，没有变量引用，可以直接 eval
// eslint-disable-next-line no-new-func
const WEEK_DATA = new Function('return ' + literal)();

const minWeek = Number(/\bMIN_WEEK\s*=\s*(\d+)/.exec(src)[1]);
const maxWeek = Number(/\bMAX_WEEK\s*=\s*(\d+)/.exec(src)[1]);

// ---------- 校验：周次连续、字段齐全、要点非空 ----------
const keys = Object.keys(WEEK_DATA).map(Number).sort((a, b) => a - b);
const expect = [];
for (let w = minWeek; w <= maxWeek; w++) expect.push(w);
if (keys.join(',') !== expect.join(',')) {
  throw new Error('week keys mismatch: got ' + keys.join(','));
}
const required = ['size', 'lengthText', 'lengthLabel', 'baby', 'babyPoints', 'mom', 'momPoints', 'tip'];
for (const w of keys) {
  const e = WEEK_DATA[w];
  for (const f of required) {
    if (e[f] == null) throw new Error(`week ${w} missing ${f}`);
  }
  if (!Array.isArray(e.babyPoints) || e.babyPoints.length === 0) throw new Error(`week ${w} babyPoints empty`);
  if (!Array.isArray(e.momPoints) || e.momPoints.length === 0) throw new Error(`week ${w} momPoints empty`);
  if (e.weightText != null && w < 8) throw new Error(`week ${w} unexpected weightText`);
}
// 抽两处抽样对锚，防止 eval 串位
if (WEEK_DATA[4].size !== '一粒细沙') throw new Error('week 4 anchor mismatch');
if (WEEK_DATA[40].weightText !== '约 3.4 kg') throw new Error('week 40 anchor mismatch');

const out = {
  source: 'frontend/src/data/weekly-development.ts',
  minWeek,
  maxWeek,
  weeks: {},
};
for (const w of keys) out.weeks[String(w)] = WEEK_DATA[w];

fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n', 'utf8');
const totalPoints = keys.reduce((n, w) => n + WEEK_DATA[w].babyPoints.length + WEEK_DATA[w].momPoints.length, 0);
console.log(`wrote ${OUT}  weeks=${keys.length} (${minWeek}~${maxWeek}) points=${totalPoints}`);
