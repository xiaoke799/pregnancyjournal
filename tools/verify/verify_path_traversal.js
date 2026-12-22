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
  // /app-config/check-path 与 /app-config/paths 共用同一份 TRIM_DATA_SHARE_PATHS 解析（P3-63）：
  // 主实例用 JSON 数组形态，另带一条「指向普通文件」的条目验证 is_writable 不是 existsSync
  TRIM_DATA_SHARE_PATHS: JSON.stringify([
    { path: AUTH_DIR, label: '授权目录' },
    { path: path.join(T, 'share-not-a-dir.txt'), label: '普通文件' },
  ]),
};

function req(method, urlPath, body = null, port = PORT) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port, path: urlPath, method,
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

    // —— /files/browse 单条坏条目与目录名含 %（P3-58）——
    // ① 共享目录里残留一条悬挂链接（Windows 用指向不存在目标的 junction 复现，免管理员；Linux 等价于
    //    坏软链 gone.jpg -> /nonexistent）：修前整页 .map 直接 statSync，一条坏条目就让整个目录
    //    回 1001 + ENOENT 原文（带服务端绝对路径），「从 NAS 添加报告」整个目录打不开。
    const goodDir = path.join(AUTH_DIR, 'browse-ok');
    fs.rmSync(goodDir, { recursive: true, force: true });
    fs.mkdirSync(goodDir, { recursive: true });
    fs.copyFileSync(realJpg, path.join(goodDir, 'ok.jpg'));
    const dangling = path.join(goodDir, 'gone.jpg');
    let danglingMade = false;
    try {
      fs.symlinkSync(path.join(T, 'no-such-target'), dangling, process.platform === 'win32' ? 'junction' : 'dir');
      danglingMade = true;
    } catch (e) { console.log('  [跳过] 建不了悬挂链接: ' + e.message); }
    if (danglingMade) {
      const rDang = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(goodDir));
      const dangNames = (rDang.json && rDang.json.code === 0 && rDang.json.data && Array.isArray(rDang.json.data.entries))
        ? rDang.json.data.entries.map((it) => it.name) : [];
      const dangMsg = String((rDang.json && rDang.json.message) || '');
      const dangLeak = rDang.json && rDang.json.code !== 0 && (dangMsg.includes(T) || /ENOENT/i.test(dangMsg));
      check('悬挂目录项（坏链 gone.jpg）不拖垮整页：ok.jpg 照常列出、坏项跳过、不回 ENOENT 原文',
        !!(rDang.json && rDang.json.code === 0 && dangNames.includes('ok.jpg') && !dangNames.includes('gone.jpg')) && !dangLeak,
        why(rDang));
      // 指向悬挂链接的 from-nas 仍要拒绝，且不回带路径的原始错误
      const rDangNas = await req('POST', '/api/v1/checkups/cs_001/reports/from-nas', {
        nas_path: dangling, checkup_type: 'standard', report_category: 'B超',
      });
      const dangNasMsg = String((rDangNas.json && rDangNas.json.message) || '');
      check('拒绝: from-nas 指向悬挂链接（gone.jpg），且不回 ENOENT/服务端路径',
        !!(rDangNas.json && rDangNas.json.code === 1001) && !dangNasMsg.includes(T) && !/ENOENT|no such file/i.test(dangNasMsg),
        why(rDangNas));
    }
    // ② 目录名含 %：前端 axios params 只编码一次、Express 已解码一次；路由再 decodeURIComponent
    //    会把合法 '%' 当转义序列抛 URIError: URI malformed（修前「100%done」目录永远打不开）。
    const pctDir = path.join(AUTH_DIR, 'pct-100%done');
    fs.rmSync(pctDir, { recursive: true, force: true });
    fs.mkdirSync(pctDir, { recursive: true });
    fs.writeFileSync(path.join(pctDir, 'note.txt'), 'x');
    const rPct = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(pctDir));
    const pctMsg = String((rPct.json && rPct.json.message) || '');
    check('目录名含 %（pct-100%done）仍可浏览：不再二次解码报 URI malformed',
      !!(rPct.json && rPct.json.code === 0 && rPct.json.data && rPct.json.data.path === pctDir.replace(/\\/g, '/'))
        && !/malformed|URIError/i.test(pctMsg),
      why(rPct));
    // ③ 畸形百分号转义：回中文 1001，不回 URIError 原文
    const rBadEsc = await req('GET', '/api/v1/files/browse?path=%E4%ZZ');
    check('拒绝: 畸形转义 %E4%ZZ 回中文 1001（不回 URIError 原文）',
      !!(rBadEsc.json && rBadEsc.json.code === 1001 && rBadEsc.json.message === '路径不在允许范围内'), why(rBadEsc));
    // ④ 重复 ?path 参数被解成数组：按虚拟根处理，不再抛 TypeError（The "path" argument must be of type string）
    const rArr = await req('GET', '/api/v1/files/browse?path=' + encodeURIComponent(goodDir) + '&path=/etc');
    check('重复 ?path（数组）不抛 TypeError：按虚拟根返回',
      !!(rArr.json && rArr.json.code === 0 && rArr.json.data && rArr.json.data.path === '/'), why(rArr));

    // —— /app-config/check-path 路径闸门（P3-60）——
    // 设置向导的「测试目录是否可写」：原来只做 path.resolve 的字符串前缀判断，不看软链 ⇒
    // ① 授权目录里一条指向目录外的软链（cp-link-out）会被当成「可写」并真往目录外写探针文件；
    // ② 软链下还不存在的子目录会在目录外 mkdir 出真实目录；
    // ③ 非字符串 path（数组/数字）把 Node 内部 TypeError 原文（The "paths[0]" argument…）回给前端。
    console.log('\n########## 2b. /app-config/check-path（设置向导寻址）##########');
    const cpOk = await req('POST', '/api/v1/app-config/check-path', { path: AUTH_DIR });
    check('授权目录本身：可寻址且可写（正向对照）',
      !!(cpOk.json && cpOk.json.code === 0 && cpOk.json.data && cpOk.json.data.exists === true && cpOk.json.data.is_writable === true),
      why(cpOk));
    const cpLink = path.join(AUTH_DIR, 'cp-link-out');
    try { fs.rmSync(cpLink, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    let cpLinkOk = false;
    try {
      fs.symlinkSync(outsideDir, cpLink, process.platform === 'win32' ? 'junction' : 'dir');
      cpLinkOk = true;
    } catch (e) { console.log('  [跳过] 建不了软链: ' + e.message); }
    if (cpLinkOk) {
      const rCpLink = await req('POST', '/api/v1/app-config/check-path', { path: cpLink });
      check('拒绝: 授权目录内软链指向目录外（不得跟过去测写权限）',
        !!(rCpLink.json && rCpLink.json.code === 1001 && rCpLink.json.message === '不允许访问该路径，超出授权范围'),
        why(rCpLink));
      const escaped = path.join(outsideDir, 'check-path-escaped');
      const rCpEsc = await req('POST', '/api/v1/app-config/check-path', { path: path.join(cpLink, 'check-path-escaped') });
      const escapedMade = fs.existsSync(escaped);
      const outsideNew = fs.readdirSync(outsideDir).filter((n) => n === 'check-path-escaped' || n.startsWith('.write_test_'));
      check('拒绝: 软链下的不存在子目录（不得在目录外 mkdir / 写探针文件）',
        !!(rCpEsc.json && rCpEsc.json.code === 1001) && !escapedMade && outsideNew.length === 0,
        escapedMade ? '⚠️ 在授权目录外建了目录！' : why(rCpEsc));
    }
    const cpNew = path.join(AUTH_DIR, 'check-path-new-sub');
    fs.rmSync(cpNew, { recursive: true, force: true });
    const rCpNew = await req('POST', '/api/v1/app-config/check-path', { path: cpNew });
    check('授权目录内不存在的子目录仍可寻址并创建（正向对照，realpath 复核不误伤）',
      !!(rCpNew.json && rCpNew.json.code === 0 && rCpNew.json.data
        && rCpNew.json.data.exists === false && rCpNew.json.data.is_writable === true) && fs.existsSync(cpNew),
      why(rCpNew));
    const rCpArr = await req('POST', '/api/v1/app-config/check-path', { path: [AUTH_DIR] });
    const cpArrMsg = String((rCpArr.json && rCpArr.json.message) || '');
    check('拒绝: path 非字符串（数组）回中文 1001，不回 Node TypeError 原文',
      !!(rCpArr.json && rCpArr.json.code === 1001 && rCpArr.json.message === 'path 参数必须是非空字符串')
        && !/paths\[0\]|must be of type string/.test(cpArrMsg),
      why(rCpArr));

    // —— /app-config/paths 与 check-path 共用同一份 TRIM_DATA_SHARE_PATHS 解析（P3-63）——
    // 真机 fnOS 注入的是冒号分隔的纯路径清单（不是 JSON）。旧实现 /app-config/paths 直接
    // JSON.parse 失败即回 []，授权目录一个都列不出来；is_writable 又只是 fs.existsSync，
    // 指向普通文件的条目也报「可写」。这里对两种清单形态分别起实例真打。
    console.log('\n########## 2c. /app-config/paths（共享目录清单）##########');
    fs.writeFileSync(path.join(T, 'share-not-a-dir.txt'), 'x');
    const rAp = await req('GET', '/api/v1/app-config/paths');
    const apList = (rAp.json && rAp.json.data && rAp.json.data.paths) || [];
    check('JSON 清单：/app-config/paths 列出授权目录（code 0，path / label 原样保留）',
      !!(rAp.json && rAp.json.code === 0 && apList.length === 2
        && apList[0].path === AUTH_DIR && apList[0].label === '授权目录'),
      why(rAp));
    check('is_writable 是真实可写判定：授权目录 true，指向普通文件的条目 false（不再拿 existsSync 冒充）',
      !!(apList[0] && apList[0].is_writable === true
        && apList[1] && apList[1].path === path.join(T, 'share-not-a-dir.txt') && apList[1].is_writable === false),
      JSON.stringify(apList));

    // 分隔符清单形态（真机 fnOS 官方注入）：另起一个实例（独立端口 / 数据目录）验证同一解析器
    const shareDir2 = path.join(T, 'share-list-2');
    fs.mkdirSync(shareDir2, { recursive: true });
    const T2 = path.join(T, 'srv2');
    fs.mkdirSync(T2, { recursive: true });
    const PORT2 = PORT + 101;
    const env2 = {
      ...env,
      PJ_TCP_PORT: String(PORT2),
      STORAGE_DIR: T2,
      DATABASE_PATH: path.join(T2, 'pj.db'),
      PHOTOS_DIR: path.join(T2, 'photos'),
      MEDIA_DIR: path.join(T2, 'media'),
      BACKUPS_DIR: path.join(T2, 'backups'),
      DATA_DIR: T2,
      LOG_DIR: path.join(T2, 'logs'),
      FNOS_SOCKET_PATH: path.join(T2, 'a.sock'),
      TRIM_DATA_SHARE_PATHS: AUTH_DIR + path.delimiter + shareDir2,
    };
    const srvLog2 = [];
    const child2 = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env: env2 });
    child2.stdout.on('data', (d) => srvLog2.push(String(d)));
    child2.stderr.on('data', (d) => srvLog2.push(String(d)));
    try {
      let up2 = false;
      for (let i = 0; i < 40; i++) {
        try { const h = await req('GET', '/api/health', null, PORT2); if (h.json && h.json.status === 'ok') { up2 = true; break; } } catch {}
        await sleep(500);
      }
      check('分隔符清单实例启动成功', up2, up2 ? '' : srvLog2.join('').slice(-300));
      if (up2) {
        const rAp2 = await req('GET', '/api/v1/app-config/paths', null, PORT2);
        const ap2 = (rAp2.json && rAp2.json.data && rAp2.json.data.paths) || [];
        check('分隔符清单（fnOS 官方形态）：/app-config/paths 解析出两条且可写，不再 JSON 解析失败回 []',
          !!(rAp2.json && rAp2.json.code === 0 && ap2.length === 2
            && ap2[0].path === AUTH_DIR && ap2[1].path === shareDir2
            && ap2[0].is_writable === true && ap2[1].is_writable === true),
          why(rAp2));
        const rCp2 = await req('POST', '/api/v1/app-config/check-path', { path: shareDir2 }, PORT2);
        check('分隔符清单：check-path 认可清单内目录并真实测写（与 /app-config/paths 同一解析器）',
          !!(rCp2.json && rCp2.json.code === 0 && rCp2.json.data && rCp2.json.data.is_writable === true), why(rCp2));
        const rCp2Out = await req('POST', '/api/v1/app-config/check-path', { path: outsideDir }, PORT2);
        check('分隔符清单：清单外目录仍被 check-path 拒绝（授权范围没被放宽）',
          !!(rCp2Out.json && rCp2Out.json.code === 1001), why(rCp2Out));
      }
    } finally {
      child2.kill('SIGKILL');
    }

    // —— config.SHARE_DIR 与 /app-config/paths、check-path 共用同一份清单解析（P3-77）——
    // 旧实现 config.js 自己写死 split(':')：JSON 清单形态下 SHARE_DIR 是整串 JSON（不存在的怪目录），
    // Windows 盘符 C:\… 又从冒号处切碎 → export.js 的备份落点 / _backupAllowedRoots 允许根跟着偏。
    console.log('\n########## 2d. config.SHARE_DIR 解析（与 /app-config/paths 同一解析器）##########');
    const { execFileSync } = require('child_process');
    const cfgOf = (val) => {
      const code = "const c=require('./config.js');process.stdout.write(JSON.stringify({dir:c.SHARE_DIR,entries:c.sharePathEntries?c.sharePathEntries(process.env.TRIM_DATA_SHARE_PATHS):null}))";
      const out = execFileSync(process.execPath, ['-e', code], { cwd: NODE_DIR, env: { ...process.env, TRIM_DATA_SHARE_PATHS: val }, encoding: 'utf8' });
      return JSON.parse(out);
    };
    const jsonCfg = cfgOf(JSON.stringify([{ path: AUTH_DIR, label: '授权目录' }, { path: shareDir2 }]));
    check('JSON 清单：SHARE_DIR 取第一条 path（不是整串 JSON），entries 与 /app-config/paths 同形',
      jsonCfg.dir === AUTH_DIR && !!jsonCfg.entries && jsonCfg.entries.length === 2 && jsonCfg.entries[1].path === shareDir2
        && jsonCfg.entries[1].label === path.basename(shareDir2),
      JSON.stringify(jsonCfg).slice(0, 200));
    const delimCfg = cfgOf(AUTH_DIR + path.delimiter + shareDir2);
    check('分隔符清单：SHARE_DIR 取第一条；含盘符冒号的路径不被切碎（path.delimiter）',
      delimCfg.dir === AUTH_DIR && !!delimCfg.entries && delimCfg.entries.length === 2
        && delimCfg.entries[0].path === AUTH_DIR && delimCfg.entries[1].path === shareDir2,
      JSON.stringify(delimCfg).slice(0, 200));
    const emptyCfg = cfgOf('');
    check('未注入清单：SHARE_DIR 为空串（不造怪目录）', emptyCfg.dir === '' && !!emptyCfg.entries && emptyCfg.entries.length === 0, JSON.stringify(emptyCfg));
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
