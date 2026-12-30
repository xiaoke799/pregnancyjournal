#!/usr/bin/env node
/**
 * 把网页端 ExerciseGuideView.vue 里的**静态知识**抽成 JSON，
 * 给安卓端 ui/ExerciseGuide.kt 渲染。和 tools/diet-guide-extract.js 同一套路：
 * 直接解析真源模板，不手抄中文文案（手抄必错字、必漏段）。
 *
 * 用法：node tools/exercise-guide-extract.js
 * 输出：app/src/main/assets/exercise_guide.json
 *
 * 只认这一份真源；Vue 改了重新跑一次即可。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.resolve(ROOT, '..', 'frontend/src/views/ExerciseGuideView.vue');
const OUT = path.join(ROOT, 'app/src/main/assets/exercise_guide.json');

const src = fs.readFileSync(SRC, 'utf8');
const script = src.slice(src.indexOf('<script setup'), src.indexOf('</script>'));

// ---------- 1. 从 <script> 里读两个 v-for 数组（都是纯字面量） ----------
function readLiteral(name) {
  const m = new RegExp('const ' + name + '\\s*=\\s*\\[').exec(script);
  if (!m) throw new Error('literal not found: ' + name);
  let i = m.index + m[0].length - 1;
  let depth = 0, end = -1;
  for (; i < script.length; i++) {
    const c = script[i];
    if (c === '[' || c === '{') depth++;
    else if (c === ']' || c === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  // eslint-disable-next-line no-new-func
  return new Function('return ' + script.slice(m.index + m[0].length - 1, end))();
}
const stopSignals = readLiteral('stopSignals');
const forbidItems = readLiteral('forbidItems');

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
const find = (n, pred) => kids(n).find(pred);

// ---------- 3. 模板区块 → 渲染块 ----------
const listItems = (n) => kids(n).filter((c) => c.name === 'li').map((c) => txt(c));

/** step-grid：1~3 个 step-block，每个是「小标题 + 有序步骤」 */
function buildSteps(n) {
  const items = kids(n).filter((c) => hasClass(c, 'step-block')).map((b) => ({
    title: txt(find(b, (x) => x.name === 'strong') || {}),
    items: listItems(find(b, (x) => x.name === 'ol') || find(b, (x) => x.name === 'ul') || { children: [] }),
  }));
  return { t: 'steps', items };
}

/** phase-grid：临产前的 6 格 / 特殊场景 4 格，格子左侧有阶段色条 */
function buildPhases(n) {
  const items = kids(n).filter((c) => hasClass(c, 'phase-item')).map((c) => {
    const tone = (cls => (/phase-item\s+(\w+)/.exec(cls) || [])[1] || 'blue')(c.attrs.class || '');
    return {
      tone,
      title: txt(find(c, (x) => x.name === 'strong') || {}),
      desc: txt(find(c, (x) => x.name === 'p') || {}),
    };
  });
  return { t: 'phases', items };
}

/** eg-card：标题 + 小标签 + 段落 + 步骤 + 嵌套提示，都是同一张白卡里的内容 */
function buildCard(n) {
  const head = find(n, (c) => hasClass(c, 'card-head'));
  const tags = head ? kids(head).filter((c) => c.name === 'n-tag').map((c) => ({
    text: txt(c),
    type: c.attrs.type || 'default',
  })) : [];
  const blocks = [];
  for (const c of kids(n)) {
    if (!c.name) continue;
    if (hasClass(c, 'card-head')) continue;
    if (c.name === 'p') { const s = txt(c); if (s) blocks.push({ t: 'para', text: s }); continue; }
    if (c.name === 'ul') { const items = listItems(c); if (items.length) blocks.push({ t: 'bullets', items }); continue; }
    if (c.name === 'ol') { const items = listItems(c); if (items.length) blocks.push({ t: 'olist', items }); continue; }
    if (hasClass(c, 'step-grid')) { blocks.push(buildSteps(c)); continue; }
    if (hasClass(c, 'eg-tip')) { blocks.push(buildTip(c)); continue; }
  }
  return {
    t: 'card',
    title: head ? txt(find(head, (x) => x.name === 'strong') || {}) : '',
    tags,
    blocks,
  };
}

function buildTip(n) {
  const tone = (/eg-tip-(\w+)/.exec(n.attrs.class || '') || [])[1] || 'info';
  const span = find(n, (c) => c.name === 'span');
  return { t: 'tip', tone, text: txt({ children: span ? span.children : n.children }) };
}

function buildBlocks(nodes, out) {
  out = out || [];
  for (const n of nodes) {
    if (!n.name) continue;
    if (n.name === 'n-collapse-item') {
      out.push({ t: 'section', title: n.attrs.title || '', blocks: buildBlocks(kids(n)) });
      continue;
    }
    if (hasClass(n, 'eg-tip')) { out.push(buildTip(n)); continue; }
    if (hasClass(n, 'step-grid')) { out.push(buildSteps(n)); continue; }
    if (hasClass(n, 'eg-card')) { out.push(buildCard(n)); continue; }
    if (hasClass(n, 'phase-grid')) { out.push(buildPhases(n)); continue; }
    if (hasClass(n, 'signal-list')) {
      // v-for 写在 list 上，直接取 script 里的数组
      out.push({ t: 'signals', items: stopSignals });
      continue;
    }
    if (hasClass(n, 'forbid-grid')) {
      out.push({ t: 'forbid', items: forbidItems });
      continue;
    }
    if (n.name === 'p') { const s = txt(n); if (s) out.push({ t: 'para', text: s }); continue; }
    if (n.name === 'div' && !n.attrs.class && /font-weight:\s*600/.test(n.attrs.style || '')) {
      const s = txt(n);
      // 网页端这两行小标题只有「带 error-ink 内联色」的那条是红的，
      // 另一条只写了 font-weight:600 + margin，颜色继承正文 --text-color。
      const danger = /--error-ink/.test(n.attrs.style || '');
      if (s) out.push({ t: 'subtitle', text: s, tone: danger ? 'danger' : 'plain' });
      continue;
    }
    // 其余容器（n-collapse / div）继续往下找块
    if (n.children && n.children.length) buildBlocks(kids(n), out);
  }
  return out;
}

// ---------- 4. 切出折叠面板与页脚 ----------
const start = src.indexOf('<n-collapse ');
if (start < 0) throw new Error('n-collapse not found');
const footerStart = src.indexOf('<div class="eg-footer">');
const collapseHtml = src.slice(start, footerStart);
const footerHtml = src.slice(footerStart, src.indexOf('</template>'));

const tree = parseHtml(collapseHtml);
const sections = [];
const walk = (nodes) => {
  for (const n of nodes) {
    if (!n.name) continue;
    if (n.name === 'n-collapse-item') {
      sections.push({ title: n.attrs.title || '', blocks: buildBlocks(kids(n)) });
      continue;
    }
    if (n.name === 'n-collapse' || n.name === 'div') walk(kids(n));
  }
};
walk(kids(tree));

const footerTree = parseHtml(footerHtml);
const footer = kids(footerTree).filter((c) => c.name === 'div').flatMap((d) =>
  kids(d).filter((c) => c.name === 'p').map((c) => txt(c)));
// 兜底：parse 出的是 eg-footer 本身
if (!footer.length) {
  const f = kids(footerTree).find((c) => hasClass(c, 'eg-footer'));
  if (f) kids(f).filter((c) => c.name === 'p').forEach((c) => footer.push(txt(c)));
}

const out = { source: 'frontend/src/views/ExerciseGuideView.vue', sections, footer };
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(out, null, 1), 'utf8');

const count = (arr) => arr.reduce((s, x) => s + 1 + (x.blocks ? count(x.blocks) : 0), 0);
let mustache = 0;
const scan = (arr) => arr.forEach((b) => {
  const j = JSON.stringify(b);
  mustache += (j.match(/{{/g) || []).length;
  if (b.blocks) scan(b.blocks);
});
scan(sections);

console.log('wrote', OUT, fs.statSync(OUT).size, 'bytes');
console.log('sections', sections.length, 'blocks', count(sections), 'footer', footer.length, 'mustache', mustache);
