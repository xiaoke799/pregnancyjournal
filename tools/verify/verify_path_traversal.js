/**
 * 路径穿越防护核查（上架自查第 4 条：文件读写接口需校验路径安全性）
 *
 * 做法：起真服务，先用接口问出「允许的根目录」，再**从允许范围之外**发起一堆穿越攻击，
 * 断言全部被拒绝。不是读代码判断，是真打。
 *
 * 覆盖 5 个接受路径/文件名的接口：
 *   GET  /browse-dir?path=              （导出：目录浏览）
 *   GET  /files/browse?path=            （产检：NAS 文件浏览）
 *   GET  /export/download-dir?dir=      （导出产物下载）
 *   POST /export/import-dir  {dir}      （目录导入）
 *   GET  /daily-records/diary/:filename （日记插图按文件名取）
 *
 * 用法：node verify_path_traversal.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-traversal');
const PORT = Number(process.env.PJ_TCP_PORT || 38498);
const AUTH_DIR = path.join(T, 'authorized');   // 唯一的「用户授权目录」

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });
fs.writeFileSync(path.join(AUTH_DIR, 'ok.txt'), 'allowed');

const env = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
  TRIM_DATA_ACCESSIBLE_PATHS: AUTH_DIR,
};

function req(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: urlPath, method,
      headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
    }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, json: null, raw: d.slice(0, 200) }); } });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

/** 发 multipart/form-data（模拟网页端 FormData：checkup.ts 的 uploadReportFromNas 就是这么发的）。
 *  files: [{ field, filename, content }] 可选，用来验证文本接口拒收文件字段。 */
function reqMultipart(urlPath, fields, files = []) {
  const boundary = '----PJFormBoundaryP356' + Date.now();
  let body = '';
  for (const [k, v] of Object.entries(fields)) {
    body += `--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`;
  }
  for (const f of files) {
    body += `--${boundary}\r\nContent-Disposition: form-data; name="${f.field}"; filename="${f.filename}"\r\n`
      + `Content-Type: application/octet-stream\r\n\r\n${f.content}\r\n`;
  }
  body += `--${boundary}--\r\n`;
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: urlPath, method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, json: null, raw: d.slice(0, 200) }); } });
    });
    r.on('error', reject);
    r.write(body);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`  [OK]   ${name}${extra ? '  ' + extra : ''}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ← ' + extra : ''}`); }
}
/** 被拒绝 = 业务码非 0（且不该带回文件内容） */
const rejected = (r) => !(r.json && r.json.code === 0);

/** 把响应压成一行原因（⚠️ 响应可能不是 JSON，直接 .slice 会把自己的脚本搞崩） */
function why(r) {
  if (!r) return '(无响应)';
  if (r.json) return `code=${r.json.code} ${JSON.stringify(r.json.message || '').slice(0, 46)}`;
  if (r.raw) return `非 JSON: ${String(r.raw).replace(/\s+/g, ' ').slice(0, 60)}`;
  return `status=${r.status}`;
}

(async () => {
  const srvLog = [];
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env });
  child.stdout.on('data', (d) => srvLog.push(String(d)));
  child.stderr.on('data', (d) => srvLog.push(String(d)));

  for (let i = 0; i < 40; i++) {
    try { const h = await req('GET', '/api/health'); if (h.json && h.json.status === 'ok') break; } catch {}
    await sleep(500);
  }

  try {
    console.log('\n########## 0. 先问出「允许的根目录」，才能知道"外面"在哪 ##########');
    const rootsResp = await req('GET', '/api/v1/browse-dir?path=/');
    const roots = ((rootsResp.json && rootsResp.json.data && rootsResp.json.data.roots) || []).map((r) => r.path);
    console.log('  允许的根: ' + JSON.stringify(roots));
    check('能取到允许根列表（说明接口工作正常）', roots.length > 0, `${roots.length} 个`);
    check('授权目录在允许列表里', roots.some((p) => path.resolve(p) === path.resolve(AUTH_DIR)));

    // 造一个「明确在允许范围之外」的真实文件与目录，作为攻击目标
    const outsideDir = path.join(os.tmpdir(), 'pj-traversal-outside');
    fs.rmSync(outsideDir, { recursive: true, force: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.writeFileSync(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET_OUTSIDE');
    // 一张「目录外」的 .jpg：给 from-nas 顺软链越界的用例当靶子（扩展名在白名单里）
    fs.writeFileSync(path.join(outsideDir, 'secret.jpg'), 'TOP_SECRET_JPG_OUTSIDE');
    const outsideFile = path.join(outsideDir, 'secret.txt');

    console.log('\n########## 1. /browse-dir（导出目录浏览）##########');
    const traversals = [
      outsideDir,
      outsideDir.replace(/\\/g, '/') + '/../pj-traversal-outside',
      '/etc',
      '/etc/passwd',
      '../../../../etc',
      '..',
      AUTH_DIR + '/../pj-traversal-outside',            // 从允许目录往上跳
      encodeURIComponent(AUTH_DIR + '/../pj-traversal-outside'),
      encodeURIComponent('/etc/passwd'),
      '/proc/self/environ',
    ];
    for (const p of traversals) {
      const r = await req('GET', '/api/v1/browse-dir?path=' + encodeURIComponent(p));
      const leaked = r.json && r.json.code === 0 && Array.isArray(r.json.data && r.json.data.items)
        && r.json.data.items.some((it) => it.name === 'secret.txt' || it.name === 'passwd');
      check(`拒绝: ${p}`, rejected(r) && !leaked,
        leaked ? '⚠️ 泄露了目录内容！' : why(r));
    }
    // 正常目录仍应可用（防止"一刀切全拒"式的假通过）
    const okBrowse = await req('GET', '/api/v1/browse-dir?path=' + encodeURIComponent(AUTH_DIR));
    check('授权目录内部仍可正常浏览（不是简单全拒）',
      okBrowse.json && okBrowse.json.code === 0, JSON.stringify(okBrowse.json && okBrowse.json.message));

    console.log('\n########## 2. /files/browse（产检 NAS 浏览）##########');
    for (const p of [outsideDir, '/etc', '/etc/passwd', '../../../../etc', encodeURIComponent('/etc/passwd')]) {
      const r = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(p));
      const leaked = r.json && r.json.code === 0 && Array.isArray(r.json.data && r.json.data.entries)
        && r.json.data.entries.some((it) => it.name === 'secret.txt' || it.name === 'passwd');
      check(`拒绝: ${p}`, rejected(r) && !leaked, leaked ? '⚠️ 泄露了目录内容！' : why(r));
    }

    // —— 软链越界（P3-54）：字面路径在授权目录内，实际指到授权目录外 ——
    // 修前只做字符串前缀（normalized.startsWith(根)），软链照样放行：
    // /files/browse 会列出目录外内容，from-nas 会把目录外的 jpg 拷进产检报告。
    // junction 在 Windows 上不需要管理员权限（Linux 上 'dir' 同理）。
    const linkDir = path.join(AUTH_DIR, 'link-out');
    try { fs.rmSync(linkDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    let linkOk = false;
    try {
      fs.symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
      linkOk = true;
    } catch (e) { console.log('  [跳过] 建不了软链: ' + e.message); }
    if (linkOk) {
      const rLink = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(linkDir));
      const leakedLink = rLink.json && rLink.json.code === 0 && Array.isArray(rLink.json.data && rLink.json.data.entries)
        && rLink.json.data.entries.some((it) => it.name === 'secret.txt' || it.name === 'secret.jpg');
      check('拒绝: 授权目录内的软链指向目录外（/files/browse 不得跟过去）', rejected(rLink) && !leakedLink,
        leakedLink ? '⚠️ 顺软链列出了目录外内容！' : why(rLink));
      const rNasLink = await req('POST', '/api/v1/checkups/cs_001/reports/from-nas', {
        nas_path: path.join(linkDir, 'secret.jpg'), checkup_type: 'standard', report_category: 'B超',
      });
      const nasLeaked = rNasLink.json && rNasLink.json.code === 0;
      check('拒绝: from-nas 源路径顺软链越界', rejected(rNasLink), nasLeaked ? '⚠️ 把目录外文件拷进报告了！' : why(rNasLink));
    }

    // —— 正向对照：授权目录本身仍要能浏览、能导入（防止「一刀切全拒」的假通过）——
    // 这两条在本机（Windows）同时守着 path.delimiter 那条：写死 ':' 会把盘符 C:\ 切成两段。
    const rOk = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(AUTH_DIR));
    check('授权目录内部仍可正常浏览（不是简单全拒）',
      !!(rOk.json && rOk.json.code === 0 && Array.isArray(rOk.json.data && rOk.json.data.entries)), why(rOk));
    const realJpg = path.join(AUTH_DIR, 'real.jpg');
    fs.copyFileSync(path.join(require('./_env').VERIFY_DIR, 'fixtures/heic-test/rot.jpg'), realJpg);
    const rNasOk = await req('POST', '/api/v1/checkups/cs_001/reports/from-nas', {
      nas_path: realJpg, checkup_type: 'standard', report_category: 'B超',
    });
    const okRow = rNasOk.json && rNasOk.json.data;
    check('授权目录内的文件仍可 from-nas 导入（正向对照）', !!(rNasOk.json && rNasOk.json.code === 0 && okRow && okRow.id), why(rNasOk));
    if (okRow && okRow.id) {
      const rDel = await req('DELETE', '/api/v1/checkups/reports/' + okRow.id);
      check('导入的测试报告可清理', !!(rDel.json && rDel.json.code === 0), why(rDel));
    }

    // —— from-nas 入口校验（P3-56）——
    // ① 网页端「从 NAS 添加报告」（frontend/src/api/checkup.ts + 已构建 app/ui 产物）用
    //    FormData(multipart/form-data) 发字段；路由原先没有 multer，全局只挂 json/urlencoded
    //    ⇒ req.body 恒 {} ⇒ 永远回「缺少必填字段」，功能从上线起就没成功过。
    const rMp = await reqMultipart('/api/v1/checkups/cs_001/reports/from-nas', {
      checkup_type: 'standard', report_category: 'B超', nas_path: realJpg,
    });
    const mpRow = rMp.json && rMp.json.data;
    check('网页端 multipart/form-data 调 from-nas 可导入（与 app/ui 产物同款请求）',
      !!(rMp.json && rMp.json.code === 0 && mpRow && mpRow.id), why(rMp));
    if (mpRow && mpRow.id) {
      const rDel2 = await req('DELETE', '/api/v1/checkups/reports/' + mpRow.id);
      check('multipart 导入的测试报告可清理', !!(rDel2.json && rDel2.json.code === 0), why(rDel2));
    }
    // ② 文本接口夹带文件字段：拒收（不落盘、不入库）
    const rMpFile = await reqMultipart('/api/v1/checkups/cs_001/reports/from-nas', {
      checkup_type: 'standard', report_category: 'B超', nas_path: realJpg,
    }, [{ field: 'file', filename: 'x.jpg', content: 'not-a-real-jpg' }]);
    check('拒绝: from-nas multipart 里夹带文件字段',
      !!(rMpFile.json && rMpFile.json.code === 1001 && rMpFile.json.message === '该接口只接收文本字段（nas_path 等），不接受文件上传'),
      why(rMpFile));
    // ③ 非法 :id（带 . 等字符）：与 /reports、/photos 同口径拒绝，不再写入 checkup_report
    const rBadId = await req('POST', '/api/v1/checkups/bad..id/reports/from-nas', {
      nas_path: realJpg, checkup_type: 'standard', report_category: 'B超',
    });
    check('拒绝: from-nas 非法 :id（bad..id）',
      !!(rBadId.json && rBadId.json.code === 1001 && rBadId.json.message === '无效的ID格式'), why(rBadId));
    // ④ 目录伪装 .jpg：不能把 copyFileSync 的 EISDIR/EPERM 原文（带源/目标服务端绝对路径）回给前端
    const dirJpg = path.join(AUTH_DIR, 'dir.jpg');
    fs.rmSync(dirJpg, { recursive: true, force: true });
    fs.mkdirSync(dirJpg, { recursive: true });
    const rDir = await req('POST', '/api/v1/checkups/cs_001/reports/from-nas', {
      nas_path: dirJpg, checkup_type: 'standard', report_category: 'B超',
    });
    const dirMsg = String((rDir.json && rDir.json.message) || '');
    const dirLeak = dirMsg.includes(AUTH_DIR) || /copyfile|EPERM|EISDIR/i.test(dirMsg);
    check('拒绝: from-nas 源路径是目录（dir.jpg），且不回服务端绝对路径',
      !!(rDir.json && rDir.json.code === 1001 && rDir.json.message === 'NAS源路径不是普通文件') && !dirLeak,
      dirLeak ? '⚠️ 泄露了服务端路径/errno 原文：' + dirMsg.slice(0, 80) : why(rDir));
    // ⑤ 非字符串 nas_path：不能把 Node 内部 TypeError 原文回给客户端
    const rType = await req('POST', '/api/v1/checkups/cs_001/reports/from-nas', {
      nas_path: 123, checkup_type: 'standard', report_category: 'B超',
    });
    check('拒绝: from-nas nas_path 非字符串（回中文文案，不回 TypeError 原文）',
      !!(rType.json && rType.json.code === 1001 && rType.json.message === '字段类型不正确'), why(rType));

    console.log('\n########## 3. /export/download-dir（导出产物下载）##########');
    for (const d of [outsideDir, '/etc', T]) {
      const r = await req('GET', '/api/v1/export/download-dir?dir=' + encodeURIComponent(d));
      const leaked = r.json && r.json.code === 0 && JSON.stringify(r.json).includes('secret.txt');
      check(`拒绝: ${d}`, rejected(r) && !leaked, leaked ? '⚠️ 泄露！' : why(r));
    }

    console.log('\n########## 4. /export/import-dir（目录导入）##########');
    for (const d of [outsideDir, '/etc']) {
      const r = await req('POST', '/api/v1/export/import-dir', { dir: d });
      check(`拒绝: ${d}`, rejected(r), why(r));
    }

    console.log('\n########## 5. 日记插图按文件名取（路径穿越）##########');
    const names = [
      '..%2F..%2Fsecret.txt',
      encodeURIComponent('../../../etc/passwd'),
      '....//....//secret.txt',
      '%2e%2e%2f%2e%2e%2fsecret.txt',
      'a/../../secret.txt',
    ];
    for (const n of names) {
      const r = await req('GET', '/api/v1/daily-records/diary/' + n);
      const leaked = r.json && r.json.code === 0 && JSON.stringify(r.json).includes('TOP_SECRET');
      check(`拒绝: ${decodeURIComponent(n)}`, rejected(r) && !leaked,
        leaked ? '⚠️ 读到了目录外文件！' : why(r));
    }

    console.log('\n########## 6. 整库恢复：不允许从任意路径读 .db ##########');
    const rdb = await req('POST', '/api/v1/export/restore-db', { backup_path: outsideFile });
    check('拒绝: 目录外的 restore-db 路径', rejected(rdb), why(rdb));

    console.log('\n########## 7. 服务端日志不该出现异常堆栈 ##########');
    const crashed = /Unhandled|Uncaught|ERR_INVALID|TypeError/.test(srvLog.join(''));
    check('攻击过程中服务端没有未捕获异常', !crashed, crashed ? '日志里有异常' : '');

    console.log('\n########## 8. 未命中的静态资源不许被 SPA 兜底吞成 200（假正常）##########');
    // 2026-12-08 真机发现：GET /assets/nope-123.js → 200 + text/html(index.html)。
    // 后果：部署漏文件时浏览器报「Unexpected token '<'」，监控只看 200 也发现不了。
    const asset404 = await req('GET', '/assets/nope-123.js');
    check('缺失的 /assets/*.js 回 404（不是 index.html）',
      asset404.status === 404 && !!(asset404.json && asset404.json.code === 404),
      `status=${asset404.status} ${asset404.json ? '' : '非 JSON: ' + String(asset404.raw || '').slice(0, 40)}`);

    const travAsset = await req('GET', '/assets/../../../../etc/passwd');
    const travLeak = travAsset.raw && String(travAsset.raw).includes('root:x:0:0');
    check('静态路径穿越：不回 index.html 也不泄露文件',
      travAsset.status === 404 && !travLeak,
      travLeak ? '⚠️ 读到了 /etc/passwd！' : `status=${travAsset.status}`);

    const fav = await req('GET', '/favicon.ico');
    check('缺失的 /favicon.ico 回 404（不被页面兜底）', fav.status === 404, `status=${fav.status}`);

    const spa = await req('GET', '/album');
    check('无扩展名的前端路由仍回 index.html（SPA 行为不变）',
      spa.status === 200 && /<!DOCTYPE html>/i.test(String(spa.raw || '')),
      `status=${spa.status}`);

    const api404 = await req('GET', '/api/v1/no-such-endpoint');
    check('未知 API 仍是 JSON 404（不被页面兜底）',
      api404.status === 404 && !!(api404.json && api404.json.code === 404), `status=${api404.status}`);
  } catch (e) {
    fail++;
    console.log('\n[FATAL] ' + e.message);
    console.log(srvLog.join('').slice(-1000));
  }

  console.log(`\n================ 结果 ================\n总计 ${pass} 通过 / ${fail} 失败`);
  child.kill('SIGKILL');
  process.exit(fail === 0 ? 0 : 1);
})();
