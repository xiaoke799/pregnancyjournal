#!/usr/bin/env node
/**
 * 验证套件：CSP 响应头 + 前端入口无内联脚本（R-3）
 *
 * 覆盖：
 *   · server.js 在静态安全头中间件里设置 Content-Security-Policy，指令完整
 *     （default-src/script-src/style-src/img-src/media-src/connect-src/object-src/base-uri/frame-ancestors）
 *   · index.html 不再含内联 <script>（只有外链 module src="/src/main.ts"）
 *   · frontend/public 下所有静态 HTML（含 pair.html）也不含内联 <script>，
 *     否则 strict CSP（script-src 'self'）会整段拦掉页面脚本 —— 2026-12-25 真机事故：
 *     pair.html 内联脚本被拦，组网配对码按钮不工作、配对码不显示
 *   · 启动 8 秒提示逻辑仍在 main.ts 里（没被顺手删掉）
 *   · 运行期：构造最小 Express 应用挂同一响应头，GET / 返回的 CSP 头逐字匹配（用源码提取的指令）
 *
 * 可选环境变量：
 *   PJ_SERVER_JS=<文件>   用改前/突变副本替换 server.js（Red/Break）
 *   PJ_INDEX_HTML=<文件>  用改前/突变副本替换 frontend/index.html
 *   PJ_MAIN_TS=<文件>     用改前/突变副本替换 frontend/src/main.ts
 */
'use strict';

const fs = require('fs');
const path = require('path');
const ENV = require('./_env');
const ROOT = path.resolve(__dirname, '..', '..');
const SERVER_JS = process.env.PJ_SERVER_JS ? path.resolve(ROOT, process.env.PJ_SERVER_JS) : path.join(ROOT, 'app', 'server', 'node', 'server.js');
const INDEX_HTML = process.env.PJ_INDEX_HTML ? path.resolve(ROOT, process.env.PJ_INDEX_HTML) : path.join(ROOT, 'frontend', 'index.html');
const MAIN_TS = process.env.PJ_MAIN_TS ? path.resolve(ROOT, process.env.PJ_MAIN_TS) : path.join(ROOT, 'frontend', 'src', 'main.ts');

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + JSON.stringify(detail) : '')); }
}

const serverSrc = fs.readFileSync(SERVER_JS, 'utf8');
const indexSrc = fs.readFileSync(INDEX_HTML, 'utf8');
const mainSrc = fs.readFileSync(MAIN_TS, 'utf8');

console.log('\n[1. server.js CSP 响应头]');
const m = /res\.setHeader\(\s*['"]Content-Security-Policy['"]\s*,\s*(['"`])((?:\\.|(?!\1)[\s\S])*?)\1\s*\)/.exec(serverSrc);
ok('server.js 设置 Content-Security-Policy 响应头', !!m);
const csp = m ? m[2] : '';
const required = [
  ["default-src 'self'", /default-src 'self'/],
  ["script-src 'self'", /script-src 'self'(?!\s+'unsafe-inline')/],
  ["style-src 允许 unsafe-inline 但限制 self", /style-src 'self' 'unsafe-inline'/],
  ["img-src 允许 self/data/blob", /img-src 'self' data: blob:/],
  ["media-src 允许 self/blob", /media-src 'self' blob:/],
  ["connect-src 'self'", /connect-src 'self'/],
  ["object-src 'none'", /object-src 'none'/],
  ["base-uri 'self'", /base-uri 'self'/],
  ["frame-ancestors 'self'", /frame-ancestors 'self'/],
];
for (const [name, re] of required) ok('CSP 含 ' + name, re.test(csp), csp);
ok('CSP 不含 script-src unsafe-inline / unsafe-eval', !/script-src[^;]*unsafe-inline/.test(csp) && !/unsafe-eval/.test(csp), csp);
ok('CSP 头设在基础安全头中间件里（与 nosniff/X-Frame-Options 同处）', /X-Content-Type-Options/.test(serverSrc) && serverSrc.indexOf('Content-Security-Policy') > serverSrc.indexOf('X-Content-Type-Options'));

console.log('\n[2. index.html 无内联脚本]');
const scriptTags = [...indexSrc.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
ok('index.html 只有外链 script 标签', scriptTags.length >= 1 && scriptTags.every((x) => /\bsrc\s*=\s*["'][^"']+["']/i.test(x[1]) && x[2].trim() === ''), scriptTags.length);
ok('入口脚本仍是 /src/main.ts', /<script[^>]*type=["']module["'][^>]*src=["']\/src\/main\.ts["']/.test(indexSrc));
ok('index.html 不再含 setTimeout/内联启动提示脚本', !/setTimeout\s*\(/.test(indexSrc) && !/加载较慢/.test(indexSrc));

console.log('\n[2b. frontend/public 静态页无内联脚本（pair.html 事故回归）]');
function listFiles(dir, ext, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) listFiles(p, ext, out);
    else if (ent.name.toLowerCase().endsWith(ext)) out.push(p);
  }
  return out;
}
const publicDir = path.join(ROOT, 'frontend', 'public');
const publicHtmls = fs.existsSync(publicDir) ? listFiles(publicDir, '.html') : [];
ok('frontend/public 下存在静态 HTML（含 pair.html）', publicHtmls.some((p) => path.basename(p) === 'pair.html'), publicHtmls.map((p) => path.basename(p)));
for (const fp of publicHtmls) {
  const src = fs.readFileSync(fp, 'utf8');
  const tags = [...src.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  ok(`${path.basename(fp)} 的 script 标签全部外链且无内联脚本体`,
    tags.every((x) => /\bsrc\s*=\s*["'][^"']+["']/i.test(x[1]) && x[2].trim() === ''),
    tags.filter((x) => !(/\bsrc\s*=\s*["'][^"']+["']/i.test(x[1]) && x[2].trim() === '')).length);
  const handlerAttrs = [...src.matchAll(/\son[a-z]+\s*=\s*["']/gi)].length;
  ok(`${path.basename(fp)} 无内联事件属性（onclick/onchange/…）`, handlerAttrs === 0, handlerAttrs);
}
const pairHtml = path.join(publicDir, 'pair.html');
const pairJs = path.join(publicDir, 'pair.js');
const pairHtmlSrc = fs.existsSync(pairHtml) ? fs.readFileSync(pairHtml, 'utf8') : '';
const pairJsSrc = fs.existsSync(pairJs) ? fs.readFileSync(pairJs, 'utf8') : '';
ok('pair.html 改为外链 pair.js', /<script\b[^>]*\bsrc\s*=\s*["']pair\.js["'][^>]*>\s*<\/script>/i.test(pairHtmlSrc));
ok('pair.js 存在且保留配对码 / 通道开关逻辑', /pair-code/.test(pairJsSrc) && /\/channel/.test(pairJsSrc) && /loadDevices|revoke-all/.test(pairJsSrc));
ok('pair.html 含「NAS 未加入组网」提示（无组网地址时明说只能同 Wi-Fi 用）',
  /id=["']addrNoTail["']/.test(pairHtmlSrc) && /还没有加入组网/.test(pairHtmlSrc) && /只能在同一 Wi-Fi 下使用/.test(pairHtmlSrc));
ok('pair.js 按 tailnet[] 有无切换 addrTail / addrNoTail 提示',
  /\$\('addrNoTail'\)\.style\.display\s*=\s*''/.test(pairJsSrc) && /\$\('addrNoTail'\)\.style\.display\s*=\s*'none'/.test(pairJsSrc));
ok('pair.html 含「重新读取」按钮（请求挂住时不至于永远停在读取中）',
  /id=["']chRetryBox["']/.test(pairHtmlSrc) && /id=["']chRetry["']/.test(pairHtmlSrc) && /重新读取/.test(pairHtmlSrc));
ok('pair.js 读取通道/设备带 10s 超时（AbortController）并可重试',
  /AbortController/.test(pairJsSrc) && /FETCH_TIMEOUT_MS\s*=\s*10000/.test(pairJsSrc) && /fetchWithTimeout/.test(pairJsSrc) && /读取超时/.test(pairJsSrc));

console.log('\n[3. main.ts 保留 8 秒启动提示]');
ok('main.ts 含 8000ms setTimeout 提示', /setTimeout\s*\(/.test(mainSrc) && /8000/.test(mainSrc));
ok('main.ts 仍更新 .boot-tip 文案', /boot-splash \.boot-tip/.test(mainSrc) && /加载较慢，请稍候…/.test(mainSrc));

console.log('\n[4. 运行期响应头]');
(async () => {
  if (!csp) { ok('跳过运行期（未提取到 CSP）', false); }
  else {
    const express = ENV.serverRequire('express');
    const app = express();
    app.use((req, res, next) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'same-origin');
      res.setHeader('Content-Security-Policy', csp);
      next();
    });
    app.get('/', (req, res) => res.type('html').send(indexSrc));
    const http = require('http');
    const srv = app.listen(0, '127.0.0.1');
    await new Promise((r) => srv.once('listening', r));
    const port = srv.address().port;
    const got = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/' }, (res) => {
        let body = ''; res.on('data', (d) => body += d);
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
      });
    });
    ok('GET / 返回 200', got.status === 200);
    ok('响应头逐字带 CSP', got.headers['content-security-policy'] === csp, got.headers['content-security-policy']);
    ok('响应体 index.html 无内联脚本', !/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(got.body));
    srv.close();
  }
  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  process.exitCode = fail ? 1 : 0;
})();