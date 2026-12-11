/**
 * 第 101 套：网关鉴权失效时不能静默显示「暂无数据」。
 *
 * 【守什么】
 *   飞牛网关在会话失效时回的是 **200 + 纯文本** `invalid token`（13 字节），不是 JSON。
 *   `client.ts` 的响应拦截器原先只认 `errno` / `code` 两种 JSON 形态，
 *   纯文本一路当成功返回 ⇒ 调用方拿到 `undefined` ⇒ 每个 view 的 `catch` 都没触发，
 *   模板里的 `v-if="list.length"` 全落空，九个页面一起显示
 *   「暂无清单数据 / 还没有日记 / 0/0 已完成产检 / 上传第一张照片」。
 *
 *   数据一条没丢，但用户会以为数据被恢复/升级清空了 —— 这是最坏的一种「假正常」：
 *   界面上没有任何一处是红的，只是全部为空。
 *
 * 【怎么验】
 *   A. 静态：拦截器里有这条纯文本闸、位置在 errno 判断之前、文案是「登录状态已失效」、
 *      覆盖 unauthorized / token expired 等同类措辞，且注释写清「为什么不能静默」。
 *   B. 产物：**构建出来的** ui/assets 入口 chunk 里能搜到那句话 ——
 *      源码改了但没重建，等于线上还是老行为（本项目明令：构建通过不算修复证据）。
 *   C. 反例自检：把闸门从源码里摘掉，静态审计必须变红。
 *
 * ⚠️ 本套件不真起网关（本地没有 fnOS 网关）。「网关回纯文本」这个前提由真机验证，
 *    见 docs/device-audit-2026-08-… 里的 `invalid token` 证据；这里守住的是应用侧的反应。
 *
 * 用法：node tools/verify/probe_gateway_auth_response.js
 */
const path = require('path');
const fs = require('fs');

const ENV_ONLY = require('./_env');
const ROOT = ENV_ONLY.REPO;
const CLIENT_TS = path.join(ROOT, 'frontend/src/api/client.ts');
const UI_DIR = path.join(ROOT, 'app/ui');

let pass = 0, fail = 0;
const check = (name, ok, detail) => {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
};

// 每条：[锚点, 说明]
const MUST = [
  ["typeof data === 'string'", '拦截器必须先认出「响应体是纯文本」这一形态'],
  ['/invalid token|unauthoriz|token expired|未登录|登录已?过期|重新登录/i', '文本闸要覆盖网关的实际措辞及其同类'],
  ['登录状态已失效：请刷新页面重新登录后再试', '文案要点明「去重新登录」，不是通用失败'],
  ['把 undefined 当「空列表」', '注释要写清「静默为空」这个真实危害'],
];

function audit(src) {
  return MUST.filter(([needle]) => !src.includes(needle)).map(([, why]) => why);
}

function staticChecks() {
  console.log('— A. 静态契约 —');
  const src = fs.readFileSync(CLIENT_TS, 'utf8');
  const codes = audit(src);
  check('静态审计无红', codes.length === 0, codes.join(' | '));

  // 顺序：文本闸必须在 errno 判断之前 —— errno 判断对字符串永远不成立，
  // 放在后面等于没写（将来有人挪位置，这条会红）。
  const iText = src.indexOf("typeof data === 'string'");
  const iErrno = src.indexOf('(data as GatewayErrorBody).errno === \'number\'');
  check('文本闸早于 errno 判断', iText > 0 && iErrno > 0 && iText < iErrno, `text=${iText} errno=${iErrno}`);
  // 必须是 reject 而不是「返回一个假成功」
  const near = src.slice(iText, iText + 400);
  check('文本闸走 Promise.reject（不是静默返回空）', /Promise\.reject\(/.test(near));

  for (const [needle, why] of MUST) {
    const broken = src.replace(needle, '');
    check(`[反例] 去掉「${why}」⇒ 静态审计变红`, broken !== src && audit(broken).length > 0);
  }
}

function artifactCheck() {
  console.log('— B. 构建产物里真的带上了这句话 —');
  const chunks = fs.existsSync(UI_DIR)
    ? fs.readdirSync(path.join(UI_DIR, 'assets')).filter(f => f.endsWith('.js'))
    : [];
  check('ui/assets 下有 js 产物', chunks.length > 0, String(chunks.length));
  let found = 0;
  for (const f of chunks) {
    const txt = fs.readFileSync(path.join(UI_DIR, 'assets', f), 'utf8');
    if (txt.includes('登录状态已失效')) found++;
  }
  check('至少一个产物 chunk 里含「登录状态已失效」', found > 0, `扫了 ${chunks.length} 个 chunk`);
}

(() => {
  staticChecks();
  artifactCheck();
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
})();
