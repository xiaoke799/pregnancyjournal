#!/usr/bin/env node
/**
 * 把网页端 DietView.vue 里的「孕期食谱 / 婴儿喂养」两块**静态知识**抽成 JSON，
 * 给安卓端 ui/DietGuide.kt 渲染。手抄 400 多行中文表格必然出错，
 * 所以这里直接解析真源模板，生成 assets/diet_guide.json。
 *
 * 用法：node tools/diet-guide-extract.js
 * 输出：app/src/main/assets/diet_guide.json
 *
 * 只认这一份真源；Vue 改了重新跑一次即可。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, '..', 'frontend/src/views/DietView.vue');
const OUT = path.join(ROOT, 'app/src/main/assets/diet_guide.json');

const src = fs.readFileSync(SRC, 'utf8');

// ---------- 1. 从 <script> 里抠出食谱数组（对象字面量，直接 eval） ----------
const script = src.slice(src.indexOf('<script setup'), src.indexOf('</script>'));
function readArray(name) {
  const m = new RegExp('const ' + name + '\\s*:\\s*SimpleRcp\\[\\]\\s*=\\s*\\[').exec(script);
  if (!m) throw new Error('array not found: ' + name);
  let i = m.index + m[0].length - 1; // 指向 '['
  let depth = 0, end = -1;
  for (; i < script.length; i++) {
    const c = script[i];
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  // eslint-disable-next-line no-new-func
  return new Function('return ' + script.slice(m.index + m[0].length - 1, end))();
}
// eval 之后只留 JSON 需要的字段，去掉 tagType（网页只拿它上色，安卓按同样规则映射）
const clean = (r) => {
  const o = { emoji: r.emoji || '', name: r.name || '', tag: r.tag || '', desc: r.desc || '' };
  if (r.ingredients) o.ingredients = r.ingredients;
  if (r.tagType) o.tagType = r.tagType;
  return o;
};
const ARRAYS = {
  earlyRecipes: readArray('earlyRecipes'),
  midRecipes: readArray('midRecipes'),
  lateRecipes: readArray('lateRecipes'),
  postpartumRecipes: readArray('postpartumRecipes'),
  transitionRecipes: readArray('transitionRecipes'),
  growingRecipes: readArray('growingRecipes'),
  advancedRecipes: readArray('advancedRecipes'),
  pigRecipes: readArray('pigRecipes'),
  fishRecipes: readArray('fishRecipes'),
  chickenRecipes: readArray('chickenRecipes'),
  vegRecipes: readArray('vegRecipes'),
};
Object.keys(ARRAYS).forEach((k) => { ARRAYS[k] = ARRAYS[k].map(clean); });

// ---------- 2. 极简 HTML 解析（模板是手写 HTML + naive-ui 组件） ----------
function parseHtml(text) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const tokenRe = /<!--[\s\S]*?-->|<\/?[a-zA-Z][\w-]*((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+/g;
  let m;
  while ((m = tokenRe.exec(text))) {
    const tok = m[0];
    if (tok.startsWith('<!--')) continue;
    if (tok.startsWith('</')) {
      const name = /^<\/\s*([a-zA-Z][\w-]*)/.exec(tok)[1];
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].name === name) { stack.length = i; break; }
      }
      continue;
    }
    if (tok.startsWith('<')) {
      const nm = /^<([a-zA-Z][\w-]*)/.exec(tok);
      const name = nm[1];
      const attrText = m[1] || '';
      const attrs = {};
      const aRe = /([:@]?[a-zA-Z][\w\-:.]*)\s*=\s*"([^"]*)"/g;
      let am;
      while ((am = aRe.exec(attrText))) attrs[am[1]] = am[2];
      const node = { name, attrs, children: [] };
      const selfClosing = /\/>$/.test(tok) || ['img', 'br', 'input'].includes(name);
      stack[stack.length - 1].children.push(node);
      if (!selfClosing) stack.push(node);
      continue;
    }
    const t = tok;
    if (t.trim()) stack[stack.length - 1].children.push({ text: t });
  }
  return root;
}

const hasClass = (n, c) => !!(n && n.attrs && (' ' + (n.attrs.class || '') + ' ').includes(' ' + c + ' '));
const kids = (n) => (n.children || []).filter((c) => c.name || (c.text && c.text.trim()));

// 行内文本：<strong> 保留成 **粗体**，其余标签只留文字
function inline(node) {
  if (!node) return '';
  if (node.text != undefined) return node.text.replace(/\s+/g, ' ');
  let s = '';
  for (const c of node.children || []) {
    if (c.name === 'strong' || c.name === 'b') s += '**' + inline({ children: c.children }) + '**';
    else if (c.name === 'br') s += ' ';
    else s += inline(c);
  }
  return s;
}
const txt = (n) => inline(n).replace(/\s+/g, ' ').trim();

// ---------- 3. 模板区块 → 渲染块 ----------
function buildBlocks(nodes, out) {
  out = out || [];
  for (const n of nodes) {
    if (!n.name) continue;
    const cls = n.attrs.class || '';

    if (n.name === 'n-collapse-item') {
      out.push({ t: 'section', title: n.attrs.title || '', blocks: buildBlocks(kids(n)) });
      continue;
    }
    if (hasClass(n, 'stage-banner')) continue; // 横幅在 Kotlin 里按当前孕周算
    if (hasClass(n, 'dg-tip')) {
      const tone = /dg-tip-(\w+)/.exec(cls);
      out.push({ t: 'tip', tone: tone ? tone[1] : 'info', text: txt({ children: spanChildren(n) }) });
      continue;
    }
    if (n.name === 'h3' || n.name === 'h4') {
      const s = txt(n);
      if (s) out.push({ t: 'subtitle', text: s });
      continue;
    }
    if (hasClass(n, 'nutrient-grid')) {
      const items = kids(n).filter((c) => hasClass(c, 'nut-item')).map((c) => ({
        k: txt(c.children.find((x) => x.name === 'strong') || {}),
        v: txt(c.children.find((x) => x.name === 'small') || {}),
      }));
      out.push({ t: 'nutrients', items });
      continue;
    }
    if (hasClass(n, 'food-table')) {
      const rows = kids(n).filter((c) => hasClass(c, 'ft-row'));
      let head = null; const body = [];
      for (const r of rows) {
        const cells = kids(r).filter((c) => c.name === 'span').map((c) => txt(c));
        if (hasClass(r, 'ft-head')) head = cells; else body.push(cells);
      }
      out.push({ t: 'table', head, rows: body });
      continue;
    }
    if (hasClass(n, 'recipe-grid')) {
      // v-for 写在子节点 rcp-card 上，不是 grid 上
      let vfor = n.attrs['v-for'];
      if (!vfor) {
        const card = kids(n).find((c) => hasClass(c, 'rcp-card') && c.attrs['v-for']);
        if (card) vfor = card.attrs['v-for'];
      }
      if (vfor) {
        const m = /in\s+(\w+)/.exec(vfor);
        const arr = m ? ARRAYS[m[1]] : [];
        if (!arr) throw new Error('unknown array ' + m[1]);
        out.push({ t: 'recipes', items: arr });
      } else {
        out.push({ t: 'recipes', items: kids(n).filter((c) => hasClass(c, 'rcp-card')).map((c) => ({
          emoji: '', name: txt(c.children.find((x) => hasClass(x, 'rcp-name')) || {}),
          tag: '', desc: txt(c.children.find((x) => hasClass(x, 'rcp-desc')) || {}),
        })) });
      }
      continue;
    }
    if (hasClass(n, 'pos-grid')) {
      out.push({ t: 'poscards', items: kids(n).filter((c) => hasClass(c, 'pos-card')).map((c) => ({
        title: txt(c.children.find((x) => x.name === 'strong') || {}),
        desc: txt(c.children.find((x) => x.name === 'p') || {}),
      })) });
      continue;
    }
    if (hasClass(n, 'two-col-box')) {
      const cols = kids(n).filter((c) => hasClass(c, 'col-box')).map((c) => {
        const tone = (cls2 => (/col-(pink|blue|green|red)/.exec(cls2) || [])[1] || 'pink')(c.attrs.class || '');
        const ul = c.children.find((x) => x.name === 'ul');
        return {
          tone,
          title: txt(c.children.find((x) => x.name === 'strong') || {}),
          items: ul ? kids(ul).filter((x) => x.name === 'li').map((x) => txt(x)) : [],
        };
      });
      out.push({ t: 'twocol', cols });
      continue;
    }
    if (n.name === 'ul' && !hasClass(n, 'tips-list')) {
      out.push({ t: 'bullets', items: kids(n).filter((c) => c.name === 'li').map((c) => txt(c)) });
      continue;
    }
    if (n.name === 'p') {
      const s = txt(n);
      if (s) out.push({ t: 'para', text: s });
      continue;
    }
    if (hasClass(n, 'boost-cats')) continue; // 标签在 boost 区块里拼
    // 其余容器（n-tab-pane / template / div / n-collapse …）：继续往下找块
    if (n.children && n.children.length) buildBlocks(kids(n), out);
    // n-tag / n-radio-* 之类：文字另有去处，这里不重复输出
  }
  return out;
}
function children_except_header(n) { return n.children || []; }
function spanChildren(n) {
  const span = kids(n).find((c) => c.name === 'span');
  return span ? span.children : n.children;
}

// 催奶食谱：radio + 5 个 template v-if
function buildBoost(section) {
  const labels = ['猪蹄系列', '鱼类系列', '禽肉类', '素食谷物', '宜忌速查'];
  const keys = ['pig', 'fish', 'chicken', 'veg', 'tips'];
  const cats = keys.map((k, i) => ({ key: k, label: labels[i], blocks: [] }));
  const visit = (nodes) => {
    for (const n of nodes) {
      if (!n.name) continue;
      if (n.name === 'template' && n.attrs['v-if']) {
        const m = /===\s*'(\w+)'/.exec(n.attrs['v-if']);
        if (m) {
          const cat = cats.find((c) => c.key === m[1]);
          if (cat) buildBlocks(kids(n), cat.blocks);
        }
        continue;
      }
      if (n.name === 'n-collapse' || n.name === 'div') visit(kids(n));
    }
  };
  visit(kids(section));
  return cats;
}

// ---------- 4. 切出两个 tab 的模板 ----------
function sliceTab(marker, endMarker) {
  const start = src.indexOf(marker);
  if (start < 0) throw new Error('marker not found: ' + marker);
  const end = src.indexOf(endMarker, start);
  return src.slice(start, end);
}
const pregHtml = sliceTab('<!-- ===== 新增：孕期食谱 ===== -->', '<!-- ===== 新增：婴儿喂养 ===== -->');
const babyHtml = sliceTab('<!-- ===== 新增：婴儿喂养 ===== -->', '    </n-tabs>');

const pregTree = parseHtml(pregHtml);
const babyTree = parseHtml(babyHtml);

const pregSections = [];
const babySections = [];
let boost = null;

function collectSections(tree, target) {
  const walk = (nodes) => {
    for (const n of nodes) {
      if (!n.name) continue;
      if (n.name === 'n-collapse-item') {
        const blocks = buildBlocks(kids(n));
        target.push({ title: n.attrs.title || '', blocks });
        // 催奶那个 section：把标签页拼进去
        if ((n.attrs.title || '').includes('催奶')) boost = buildBoost(n);
        continue;
      }
      if (n.name === 'n-collapse' || n.name === 'div' || n.name === 'n-tab-pane') walk(kids(n));
    }
  };
  walk(kids(tree));
}
collectSections(pregTree, pregSections);
collectSections(babyTree, babySections);

const out = {
  source: 'frontend/src/views/DietView.vue',
  pregnancy: pregSections,
  baby: babySections,
  boost,
};
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

const stat = fs.statSync(OUT);
const count = (arr) => arr.reduce((s, x) => s + 1 + (x.blocks ? count(x.blocks) : 0), 0);
console.log('wrote', OUT, stat.size, 'bytes');
console.log('sections', pregSections.length, babySections.length, 'boost cats', boost && boost.length);
console.log('blocks', count(pregSections) + count(babySections));
