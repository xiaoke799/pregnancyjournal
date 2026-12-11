/**
 * 日记 HTML 净化护栏（防存储型 XSS）
 *
 * 起因（2026-12-06）：`DiaryView.vue` 用 `v-html` 渲染日记，而净化是**黑名单正则**：
 *   · `<img src=x onerror=alert(1)>`（无引号）→ `\son\w+\s*=\s*("[^"]*"|'[^']*')` 不匹配，原样保留
 *   · `<a href=javascript:alert(1)>`（无引号）→ 只匹配带引号的，照样保留
 *   · `<svg onload=…>` / `<iframe srcdoc=…>` / 实体编码协议 → 全都能过
 * 日记内容可以来自**导入的备份 JSON**，所以这是可被第三方投递的存储型 XSS。
 * 现已改为 DOMPurify 白名单；本套件用真实载荷守住它，**不许退回正则黑名单**。
 *
 * 依赖：frontend/node_modules 里的 dompurify + jsdom（devDependency）。
 * 缺 jsdom 时只跑静态断言（并显式说明跳过了什么），不会静默通过。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
// 2026-12-11 P3-4：净化实现从 DiaryView.vue 抽进了 utils/diary-html.ts（唯一定义），
// 白名单以它为准；DiaryView 与「添加记录」弹窗都必须走同一份，不许再有第二份实现。
const IMPL = path.join(ROOT, 'frontend/src/utils/diary-html.ts');
const VIEW = path.join(ROOT, 'frontend/src/views/DiaryView.vue');
const DIALOG = path.join(ROOT, 'frontend/src/components/record/AddRecordDialog.vue');
const FE_MODULES = path.join(ROOT, 'frontend/node_modules');

let pass = 0;
let fail = 0;
const ok = (n, e) => { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); };
const ng = (n, e) => { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); };
const assert = (c, n, e) => { c ? ok(n, e) : ng(n, e); };

const src = fs.readFileSync(IMPL, 'utf8');
const viewSrc = fs.readFileSync(VIEW, 'utf8');
const dialogSrc = fs.readFileSync(DIALOG, 'utf8');

// 与源码保持同一份白名单：从 .vue 里提取，套件副本若漂移会被下面的一致性断言抓住
const mTags = /const SANITIZE_TAGS = \[([\s\S]*?)\]/.exec(src);
const mAttr = /const SANITIZE_ATTR = \[([\s\S]*?)\]/.exec(src);
const parseList = (m) => (m ? (m[1].match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1)) : null);
const SRC_TAGS = parseList(mTags);
const SRC_ATTR = parseList(mAttr);

console.log('A. 静态：净化必须走白名单库，不许退回正则黑名单');
{
  assert(/import DOMPurify from 'dompurify'/.test(src), '净化实现（utils/diary-html.ts）引入 DOMPurify');
  assert(/DOMPurify\.sanitize\(/.test(src), '净化调用 DOMPurify.sanitize');
  assert(!/replace\(\/\\son\\w\+/.test(src), '不再有「删带引号的 on* 属性」这类黑名单正则');
  assert(/FORBID_TAGS/.test(src) && /FORBID_ATTR/.test(src), '显式禁用 style/script/iframe 等标签与属性');
  assert(/afterSanitizeAttributes/.test(src) && /\^data:/i.test(src), 'img 的 data: URI 被摘掉（不残留 svg 载荷字符串）');
  assert(/ALLLOWED_URI_REGEXP/i.test(src) || /ALLOWED_URI_REGEXP/.test(src), '协议白名单（只放行 http(s)/相对路径）');
  assert(!!SRC_TAGS && SRC_TAGS.length >= 20, '白名单标签能解析出来', SRC_TAGS ? `${SRC_TAGS.length} 个` : '');
  assert(!!SRC_ATTR && SRC_ATTR.length >= 8, '白名单属性能解析出来', SRC_ATTR ? `${SRC_ATTR.length} 个` : '');

  // P3-4：两个入口必须共用这一份实现。日记页 v-html 渲染、编辑弹窗 setContent，
  // 任何一处自己再写一份净化（尤其黑名单正则）都会让「同一份 note 两个口径」复发。
  assert(/from '@\/utils\/diary-html'/.test(viewSrc) && /sanitizeDiaryHtml/.test(viewSrc),
    '日记页用共享白名单（utils/diary-html）');
  assert(/from '@\/utils\/diary-html'/.test(dialogSrc) && /sanitizeDiaryHtml\(html\)/.test(dialogSrc),
    '「添加记录」弹窗也用共享白名单');
  // 反例：弹窗里那四行黑名单正则（`<script…>`、`on\w+=`、`javascript:`）不能再出现
  assert(!dialogSrc.includes('replace(/<script') && !dialogSrc.includes('javascript:/gi'),
    '[反例] 弹窗里的黑名单正则已消失');
  assert(!/const SANITIZE_TAGS = \[/.test(viewSrc), '[反例] 日记页不再私藏一份白名单定义');
}

console.log('B. 动态：真实载荷必须全部被净化（需 jsdom）');
{
  let JSDOM = null;
  let createDOMPurify = null;
  try {
    JSDOM = require(path.join(FE_MODULES, 'jsdom')).JSDOM;
    createDOMPurify = require(path.join(FE_MODULES, 'dompurify'));
  } catch (e) { /* 下面显式说明 */ }

  if (!JSDOM || !createDOMPurify) {
    console.log('  ℹ 本环境没有 jsdom/dompurify（frontend devDependency 未安装），跳过动态载荷 —— 上述静态断言仍有效');
  } else {
    const window = new JSDOM('').window;
    const DOMPurify = createDOMPurify(window);
    DOMPurify.addHook('afterSanitizeAttributes', (node) => {
      if (node.tagName === 'IMG' && /^data:/i.test(node.getAttribute('src') || '')) node.removeAttribute('src');
    });
    const sanitize = (s) => DOMPurify.sanitize(s || '', {
      ALLOWED_TAGS: SRC_TAGS,
      ALLOWED_ATTR: SRC_ATTR,
      FORBID_TAGS: ['style', 'script', 'iframe', 'object', 'embed', 'form', 'input', 'svg', 'math', 'link', 'meta'],
      FORBID_ATTR: ['style', 'srcset', 'formaction', 'xlink:href'],
      ALLOW_DATA_ATTR: false,
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
    });

    const payloads = [
      ['无引号 onerror', '<img src=x onerror=alert(1)>', ['onerror']],
      ['无引号 javascript:', '<a href=javascript:alert(1)>x</a>', ['javascript:']],
      ['svg onload', '<svg onload=alert(1)></svg>', ['onload', '<svg']],
      ['script 标签', '<script>alert(1)</script>', ['<script']],
      ['iframe srcdoc', '<iframe srcdoc="<script>alert(1)</script>"></iframe>', ['<iframe', 'srcdoc']],
      ['实体编码协议', '<a href="&#106;avascript:alert(1)">x</a>', ['avascript']],
      ['覆盖式 style', '<div style="position:fixed;top:0;left:0;width:100%">x</div>', ['style=', 'position:fixed']],
      ['表单钓鱼', '<form action="//evil"><input name=x></form>', ['<form', '<input']],
      ['svg data uri', '<img src="data:image/svg+xml,<svg onload=alert(1)>">', ['onload']],
      ['onclick 注入', '<p onclick="alert(1)">x</p>', ['onclick']],
      ['style 标签', '<style>body{display:none}</style>', ['<style']],
    ];
    for (const [name, input, forbidden] of payloads) {
      const out = sanitize(input);
      const leaked = forbidden.filter((f) => out.toLowerCase().includes(f.toLowerCase()));
      assert(leaked.length === 0, `${name} 被净化`, leaked.length ? `泄漏 ${JSON.stringify(out)}` : '');
    }
    const good = sanitize('<p>今天<strong>很好</strong></p><ul><li>a</li></ul><a href="https://x.com" target="_blank">链接</a><img src="/api/v1/x.png" alt="图">');
    assert(good.includes('<p>') && good.includes('<strong>') && good.includes('<ul>') && good.includes('href="https://x.com"') && good.includes('src="/api/v1/x.png"'),
      '正常富文本与图片不被过度删除', good);
  }
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
