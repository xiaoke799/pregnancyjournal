/**
 * 给「需要在 index.html 里注入探针再渲染」的验证套件用：把 app/ui **只读**地镜像到临时目录，
 * 静态服务指向镜像，变体页写进镜像。
 *
 * 🔴 为什么必须这样（2026-12-08 真机巡检）：原来这些套件直接往 `app/ui/` 写
 *    `_tmp_*.html`，两个后果都真实发生过：
 *      1. 进程被看门狗/外壳强杀时来不及 unlink ⇒ 残留文件被 `build.ps1` 打进包，
 *         用户的安装目录里多出一个调试页；
 *      2. 与「UI产物孤儿」套件并发跑时被判红（它看到的是一次瞬时污染，不是产物问题）。
 *    镜像目录挂在各套件自己的临时目录下，天然随进程清理，不再碰产物目录。
 */
const fs = require('fs');
const path = require('path');

function makeUiServe(tmpDir, uiDir) {
  const dest = path.join(tmpDir, 'ui-serve');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(uiDir, dest, { recursive: true });
  return dest;
}

/**
 * 写一个带探针的变体页：把探针脚本落成**同源外部 .js**，再在 HTML 末尾引用。
 *
 * R-3 之后页面响应头是 `script-src 'self'`，直接往 HTML 里塞 `<script>…</script>`
 * 会被 CSP 拦下（诊断节点永远不出现 ⇒ 浏览器套件齐刷刷假红）。探针仍必须跑在
 * 真实 CSP 下（不能靠关 CSP 掩盖页面自身的 eval 违规），所以只把探针外置。
 *
 * 返回探针文件名（落于 uiServe 同目录，随临时目录一起销毁）。
 */
function writeProbeVariant(uiServe, variantPath, html, probeHtml, publicPrefix = '/app/pregnancyjournal') {
  const scripts = [];
  const re = /<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(probeHtml)) !== null) scripts.push(m[1]);
  if (!scripts.length) throw new Error('writeProbeVariant: 探针里没有 <script> 块');
  const js = scripts.join('\n;\n');
  const base = path.basename(variantPath).replace(/[^A-Za-z0-9_.-]/g, '_');
  const probeName = `${base}.probe.js`;
  fs.writeFileSync(path.join(uiServe, probeName), js, 'utf-8');
  // 给 _browser_shim.peekHasDiag 的明确标记（外置后 HTML 里不再有内联 DIAG 字样；
  // 不带这个标记的纯 localStorage 类注入不能被误判成「要等 DIAG」）。
  const waitMark = js.includes('DIAG') ? ' data-pj-wait-diag="DIAG"' : '';
  const tag = `<script src="${publicPrefix.replace(/\/+$/, '')}/${probeName}"${waitMark}></script>`;
  fs.writeFileSync(variantPath, String(html).replace('</body>', tag + '</body>'), 'utf-8');
  return probeName;
}

module.exports = { makeUiServe, writeProbeVariant };
