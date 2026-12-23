/**
 * 验证：记录单 OCR（NAS 本地识别、零上云）—— 2026-12-23
 *
 * 验证点（真 server + 真库 + 真 HTTP + 真 OCR 子进程）：
 *   O1  上传记录单图片 → 报告行自带 ocr_text/ocr_status/ocr_at 三列且初始为 NULL
 *   O2  首次 POST /checkups/reports/:id/ocr → 同步返回识别文本（产检记录单关键字段）
 *   O3  结果落库：GET reports 读回 ocr_status='done' / ocr_text / ocr_at
 *   O4  缓存：不带 force 再点一次直接回上次结果（cached:true，毫秒级、不再跑 OCR）
 *   O5  force=1 强制重跑 → cached:false，结果仍正确
 *   O6  不支持的图片格式（webp）→ 明确中文提示；ocr_status 记 failed、不写假文本
 *   O7  PDF → 明确提示只支持图片记录单（不跑 OCR、状态不动）
 *   O8  报告不存在 → 「报告不存在」
 *   O9  同一份报告并发点两次 → 只跑一次 OCR（_ocrInflight 合并），两边都拿到文本
 *   O10 老库升级：旧 checkup_report（无 OCR 列）启动时自动补列，随后 OCR 全链路可用
 *   O11 源码静态：路由护栏（pathGuard / runOcr / inflight）、引擎不联网、前端入口在
 *
 * 用法：node verify_report_ocr.js   （整轮约 15–25 秒，主要耗在 4 次真 OCR）
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ENV = require('./_env');
const ROOT = ENV.REPO;
const VERIFY_DIR = ENV.VERIFY_DIR;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const FIXTURE = path.join(VERIFY_DIR, 'fixtures/ocr/sample-checkup.png');
const T = path.join(os.tmpdir(), 'pj-verify-report-ocr');
const PORT = Number(process.env.PJ_TCP_PORT || 38489);
const PORT2 = PORT + 3;

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

function makeEnv(dbPath, port, storage) {
  return {
    ...process.env,
    APP_MODE: 'dev',
    FNOS_SOCKET_PATH: path.join(storage, `a-${port}.sock`),
    PJ_TCP_PORT: String(port),
    STORAGE_DIR: storage,
    DATABASE_PATH: dbPath,
    PHOTOS_DIR: path.join(storage, 'photos'),
    MEDIA_DIR: path.join(storage, 'media'),
    BACKUPS_DIR: path.join(storage, 'backups'),
    DATA_DIR: storage,
    LOG_DIR: path.join(storage, 'logs'),
    STATIC_DIR: path.join(ROOT, 'app/ui'),
    // 刻意不设 ASSETS_DIR：让服务读它自带的 app/server/node/data
  };
}

function req(port, method, urlPath, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port, path: urlPath, method, headers, timeout: 240000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: data.slice(0, 300) });
      });
    });
    r.on('timeout', () => r.destroy(new Error('HTTP 请求超时')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

function multipart(fields, fileField, filename, contentType, fileBuf) {
  const B = '----pjocr' + Date.now() + Math.random().toString(16).slice(2, 6);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${B}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(
    `--${B}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${filename}"\r\n` +
    `Content-Type: ${contentType}\r\n\r\n`
  ));
  parts.push(fileBuf);
  parts.push(Buffer.from(`\r\n--${B}--\r\n`));
  return { body: Buffer.concat(parts), ct: `multipart/form-data; boundary=${B}` };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startServer(dbPath, port, storage) {
  const SHIM = path.join(VERIFY_DIR, 'tcp_shim.js');
  fs.mkdirSync(storage, { recursive: true });
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: makeEnv(dbPath, port, storage), stdio: ['ignore', 'pipe', 'pipe'],
  });
  const st = { child, log: '', port, alive: true };
  child.stdout.on('data', (d) => (st.log += d));
  child.stderr.on('data', (d) => (st.log += d));
  child.on('exit', () => { st.alive = false; });
  st.stop = () => { try { if (st.alive) child.kill('SIGKILL'); } catch (e) { /* ignore */ } };
  let ready = false;
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    if (!st.alive) break;
    try { const r = await req(port, 'GET', '/api/health'); if (r.status === 200) { ready = true; break; } } catch (e) { /* not up */ }
  }
  if (!ready) {
    st.stop();
    throw new Error(`服务未就绪(port=${port})。输出末尾：\n` + st.log.slice(-1500));
  }
  return st;
}

function uploadReport(port, checkupId, fields, filename, contentType, buf) {
  const mp = multipart(fields, 'file', filename, contentType, buf);
  return req(port, 'POST', `/api/v1/checkups/${checkupId}/reports`, {
    headers: { 'Content-Type': mp.ct, 'Content-Length': mp.body.length }, body: mp.body,
  });
}

(async () => {
  const results = [];
  const check = (name, pass, detail) => { results.push({ name, pass, detail: String(detail === undefined ? '' : detail) }); };
  const cleanupFns = [];
  const cleanupAll = () => { for (const fn of cleanupFns) { try { fn(); } catch (e) { /* ignore */ } } };
  process.on('exit', cleanupAll);

  if (!fs.existsSync(FIXTURE)) {
    console.log('缺少 OCR 样张：' + FIXTURE);
    process.exit(2);
  }
  const sample = fs.readFileSync(FIXTURE);

  // =================== 真 server：全新库 ===================
  const MAIN_STORAGE = path.join(T, 'main');
  const srv = await startServer(path.join(MAIN_STORAGE, 'pj.db'), PORT, MAIN_STORAGE);
  cleanupFns.push(srv.stop);
  const rq = (m, p, o) => req(PORT, m, p, o);

  // 建孕期档案（上传报告不强制依赖，但按真机顺序来）
  await rq('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-05-01', due_date: '2027-02-05' }),
  });

  // ---------- O1 上传记录单图片：行里自带 OCR 三列且为 NULL ----------
  const up1 = await uploadReport(PORT, 'cs_009', { checkup_type: 'standard', report_category: '其他', sub_item: '血常规' },
    'sample-checkup.png', 'image/png', sample);
  const r1 = up1.json && up1.json.data;
  const rid1 = r1 && r1.id;
  check('O1 上传记录单图片成功', !!up1.json && up1.json.code === 0 && !!rid1,
    `code=${up1.json && up1.json.code} msg=${up1.json && up1.json.message}`);
  check('O1b 新建库 checkup_report 自带 ocr_text / ocr_status / ocr_at 三列且初始为 null',
    !!r1 && 'ocr_text' in r1 && 'ocr_status' in r1 && 'ocr_at' in r1
    && r1.ocr_text === null && r1.ocr_status === null && r1.ocr_at === null,
    r1 ? `ocr_text=${JSON.stringify(r1.ocr_text)} ocr_status=${JSON.stringify(r1.ocr_status)} ocr_at=${JSON.stringify(r1.ocr_at)}` : 'N/A');
  if (!rid1) { console.log('上传失败，终止：' + JSON.stringify(up1.json).slice(0, 300)); cleanupAll(); process.exit(2); }

  const getReports = async (cid) => {
    const r = await rq('GET', `/api/v1/checkups/${cid}/reports?checkup_type=standard`);
    return (r.json && Array.isArray(r.json.data)) ? r.json.data : [];
  };
  const row1a = (await getReports('cs_009')).find((x) => x.id === rid1);
  check('O1c GET reports 读回行里也带三列（ocr_text 为 null）',
    !!row1a && 'ocr_text' in row1a && row1a.ocr_text === null && 'ocr_status' in row1a,
    row1a ? Object.keys(row1a).filter((k) => /^ocr_/.test(k)).join(',') : 'N/A');

  // ---------- O2 首次识别 ----------
  const t0 = Date.now();
  const ocr1 = await rq('POST', `/api/v1/checkups/reports/${rid1}/ocr`);
  const elapsed1 = Date.now() - t0;
  const d1 = ocr1.json && ocr1.json.data;
  const txt1 = (d1 && d1.text) || '';
  check('O2 首次 POST /checkups/reports/:id/ocr 返回 code:0 且 cached:false',
    !!ocr1.json && ocr1.json.code === 0 && !!d1 && d1.cached === false,
    `code=${ocr1.json && ocr1.json.code} cached=${d1 && d1.cached} 耗时=${elapsed1}ms engine_ms=${d1 && d1.ms}`);
  check('O2b 识别文本命中产检记录单关键字段（产检记录单 / 血压 / 胎心 / 血红蛋白）',
    /产检记录单/.test(txt1) && /血压/.test(txt1) && /胎心/.test(txt1) && /血红蛋白/.test(txt1) && /118\/76|118\s*\/\s*76/.test(txt1),
    `lines=${d1 && d1.lines && d1.lines.length} 字数=${txt1.length} 摘录=${JSON.stringify(txt1.slice(0, 40))}`);
  check('O2c 返回逐行框 lines（>= 8 行，每行带 text/box/score）',
    !!d1 && Array.isArray(d1.lines) && d1.lines.length >= 8
    && d1.lines.every((l) => typeof l.text === 'string' && typeof l.score === 'number' && Array.isArray(l.box) && l.box.length === 4),
    d1 && d1.lines ? `行数=${d1.lines.length} 首行=${JSON.stringify(d1.lines[0]).slice(0, 90)}` : 'N/A');

  // ---------- O3 落库 ----------
  const row1b = (await getReports('cs_009')).find((x) => x.id === rid1);
  check('O3 识别结果已落库：ocr_status=done、ocr_text 含长文本、ocr_at 有值',
    !!row1b && row1b.ocr_status === 'done' && typeof row1b.ocr_text === 'string'
    && row1b.ocr_text.indexOf('胎心率') !== -1 && !!row1b.ocr_at,
    row1b ? `status=${row1b.ocr_status} len=${(row1b.ocr_text || '').length} at=${row1b.ocr_at}` : 'N/A');

  // ---------- O4 缓存命中 ----------
  const t1 = Date.now();
  const ocr2 = await rq('POST', `/api/v1/checkups/reports/${rid1}/ocr`);
  const elapsed2 = Date.now() - t1;
  const d2 = ocr2.json && ocr2.json.data;
  check('O4 不带 force 再点一次：cached:true、文本一致、毫秒级返回（不重跑 OCR）',
    !!ocr2.json && ocr2.json.code === 0 && !!d2 && d2.cached === true && d2.text === txt1 && elapsed2 < 1500,
    `code=${ocr2.json && ocr2.json.code} cached=${d2 && d2.cached} 耗时=${elapsed2}ms 同文本=${!!d2 && d2.text === txt1}`);
  const row1c = (await getReports('cs_009')).find((x) => x.id === rid1);
  check('O4b 缓存命中不改写 ocr_at（没有偷偷重写库）',
    !!row1c && !!row1b && row1c.ocr_at === row1b.ocr_at,
    row1b && row1c ? `${row1b.ocr_at} → ${row1c.ocr_at}` : 'N/A');

  // ---------- O5 force=1 强制重跑 ----------
  const t2 = Date.now();
  const ocr3 = await rq('POST', `/api/v1/checkups/reports/${rid1}/ocr?force=1`);
  const elapsed3 = Date.now() - t2;
  const d3 = ocr3.json && ocr3.json.data;
  check('O5 force=1 强制重跑：cached:false，仍识别出胎心/血压（不是拿缓存糊弄）',
    !!ocr3.json && ocr3.json.code === 0 && !!d3 && d3.cached === false
    && /胎心/.test(d3.text || '') && /血压/.test(d3.text || ''),
    `code=${ocr3.json && ocr3.json.code} cached=${d3 && d3.cached} 耗时=${elapsed3}ms`);
  check('O5b 识别结果稳定：重跑文本与首跑一致（去空白后逐字比）', !!d3 && d3.text.replace(/\s+/g, '') === txt1.replace(/\s+/g, ''),
    d3 ? `首跑=${txt1.replace(/\s+/g, '').length}字 重跑=${d3.text.replace(/\s+/g, '').length}字` : 'N/A');

  // ---------- O6 不支持的图片格式（webp）----------
  const dummyWebp = Buffer.concat([Buffer.from('RIFF'), Buffer.from([0x20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(16)]);
  const upW = await uploadReport(PORT, 'cs_011', { checkup_type: 'standard', report_category: '其他' },
    'report.webp', 'image/webp', dummyWebp);
  const ridW = upW.json && upW.json.data && upW.json.data.id;
  check('O6 前置：webp 报告上传成功（分类为 image）', !!upW.json && upW.json.code === 0 && !!ridW,
    `code=${upW.json && upW.json.code} msg=${upW.json && upW.json.message}`);
  if (ridW) {
    const ocrW = await rq('POST', `/api/v1/checkups/reports/${ridW}/ocr`);
    const msgW = String((ocrW.json && ocrW.json.message) || '');
    check('O6b webp → code:1001 + 明确中文提示「暂不支持该图片格式识别」',
      !!ocrW.json && ocrW.json.code === 1001 && /暂不支持该图片格式识别/.test(msgW),
      `code=${ocrW.json && ocrW.json.code} msg=${msgW}`);
    const rowW = (await getReports('cs_011')).find((x) => x.id === ridW);
    check('O6c 格式不支持时记 ocr_status=failed、不写假文本',
      !!rowW && rowW.ocr_status === 'failed' && rowW.ocr_text === null,
      rowW ? `status=${rowW.ocr_status} text=${JSON.stringify(rowW.ocr_text)}` : 'N/A');
  }

  // ---------- O7 PDF ----------
  const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  const upP = await uploadReport(PORT, 'cs_012', { checkup_type: 'standard', report_category: '其他' },
    'scan.pdf', 'application/pdf', fakePdf);
  const ridP = upP.json && upP.json.data && upP.json.data.id;
  check('O7 前置：PDF 报告上传成功', !!upP.json && upP.json.code === 0 && !!ridP,
    `code=${upP.json && upP.json.code} msg=${upP.json && upP.json.message}`);
  if (ridP) {
    const ocrP = await rq('POST', `/api/v1/checkups/reports/${ridP}/ocr`);
    const msgP = String((ocrP.json && ocrP.json.message) || '');
    check('O7b PDF → code:1001「目前只支持图片记录单识别」',
      !!ocrP.json && ocrP.json.code === 1001 && /只支持图片记录单识别/.test(msgP),
      `code=${ocrP.json && ocrP.json.code} msg=${msgP}`);
    const rowP = (await getReports('cs_012')).find((x) => x.id === ridP);
    check('O7c PDF 不跑 OCR：ocr_status 仍为 null、ocr_text 仍为 null',
      !!rowP && rowP.ocr_status === null && rowP.ocr_text === null,
      rowP ? `status=${JSON.stringify(rowP.ocr_status)} text=${JSON.stringify(rowP.ocr_text)}` : 'N/A');
  }

  // ---------- O8 报告不存在 ----------
  const ocrN = await rq('POST', '/api/v1/checkups/reports/no-such-report-xyz/ocr');
  check('O8 报告不存在 → code:1001「报告不存在」',
    !!ocrN.json && ocrN.json.code === 1001 && ocrN.json.message === '报告不存在',
    `code=${ocrN.json && ocrN.json.code} msg=${ocrN.json && ocrN.json.message}`);

  // ---------- O9 并发合并：同一份报告同时点两次只跑一次 ----------
  const up2 = await uploadReport(PORT, 'cs_010', { checkup_type: 'standard', report_category: '其他', sub_item: 'B超' },
    'sample-checkup-2.png', 'image/png', sample);
  const rid2 = up2.json && up2.json.data && up2.json.data.id;
  check('O9 前置：第二份记录单图片上传成功', !!up2.json && up2.json.code === 0 && !!rid2,
    `code=${up2.json && up2.json.code}`);
  if (rid2) {
    const [a, b] = await Promise.all([
      rq('POST', `/api/v1/checkups/reports/${rid2}/ocr`),
      rq('POST', `/api/v1/checkups/reports/${rid2}/ocr`),
    ]);
    const ta = (a.json && a.json.data && a.json.data.text) || '';
    const tb = (b.json && b.json.data && b.json.data.text) || '';
    check('O9b 并发两次都成功且拿到同一份文本',
      !!a.json && a.json.code === 0 && !!b.json && b.json.code === 0 && ta.length > 0 && ta === tb,
      `a.code=${a.json && a.json.code} b.code=${b.json && b.json.code} 同文本=${ta === tb}`);
    await sleep(300);
    const doneLogs = srv.log.split('\n').filter((l) => l.indexOf(`报告 OCR 完成 ${rid2}`) !== -1);
    check('O9c 服务端日志里这份报告只出现 1 次「报告 OCR 完成」（_ocrInflight 合并生效）',
      doneLogs.length === 1, `出现 ${doneLogs.length} 次 :: ` + doneLogs.map((l) => l.trim().slice(0, 110)).join(' || '));
  }

  // =================== O10 老库升级：旧 checkup_report 无 OCR 列 ===================
  try {
    const initSqlJs = require(path.join(NODE_DIR, 'node_modules/sql.js'));
    const SQL = await initSqlJs();
    const old = new SQL.Database();
    old.run(`CREATE TABLE checkup_report (
      id TEXT PRIMARY KEY,
      checkup_id TEXT NOT NULL,
      checkup_type TEXT DEFAULT 'standard',
      filename TEXT NOT NULL,
      file_path TEXT NOT NULL,
      file_type TEXT NOT NULL,
      mime_type TEXT,
      file_size INTEGER DEFAULT 0,
      report_category TEXT DEFAULT '其他',
      sub_item TEXT,
      updated_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`);
    const oldStorage = path.join(T, 'old');
    const oldDbPath = path.join(oldStorage, 'old.db');
    fs.mkdirSync(oldStorage, { recursive: true });
    fs.writeFileSync(oldDbPath, Buffer.from(old.export()));
    old.close();

    const srv2 = await startServer(oldDbPath, PORT2, oldStorage);
    cleanupFns.push(srv2.stop);

    // 老库带上来的报告行：读出来必须多出三列（ADD COLUMN 补的，值为 null）
    const rq2 = (m, p, o) => req(PORT2, m, p, o);
    const upOld = await uploadReport(PORT2, 'cs_009', { checkup_type: 'standard', report_category: '其他' },
      'sample-old-db.png', 'image/png', sample);
    const oldRow = upOld.json && upOld.json.data;
    check('O10 旧库（无 OCR 列）升级启动后：新上传行自动带 ocr_text/ocr_status/ocr_at（值为 null）',
      !!upOld.json && upOld.json.code === 0 && !!oldRow
      && 'ocr_text' in oldRow && oldRow.ocr_text === null
      && 'ocr_status' in oldRow && oldRow.ocr_status === null
      && 'ocr_at' in oldRow && oldRow.ocr_at === null,
      oldRow ? `keys含ocr=${Object.keys(oldRow).filter((k) => /^ocr_/.test(k)).join(',')}` : `code=${upOld.json && upOld.json.code} msg=${upOld.json && upOld.json.message}`);

    if (oldRow && oldRow.id) {
      const ocrOld = await rq2('POST', `/api/v1/checkups/reports/${oldRow.id}/ocr`);
      const dOld = ocrOld.json && ocrOld.json.data;
      check('O10b 旧库升级后 OCR 全链路可用：POST ocr → code:0 且识别出胎心',
        !!ocrOld.json && ocrOld.json.code === 0 && !!dOld && /胎心/.test(dOld.text || ''),
        `code=${ocrOld.json && ocrOld.json.code} ms=${dOld && dOld.ms}`);
      const g2 = await rq2('GET', '/api/v1/checkups/cs_009/reports?checkup_type=standard');
      const row2 = ((g2.json && g2.json.data) || []).find((x) => x.id === oldRow.id);
      check('O10c 旧库升级后识别结果能正常落库读回（ocr_status=done）',
        !!row2 && row2.ocr_status === 'done' && typeof row2.ocr_text === 'string' && row2.ocr_text.indexOf('产检记录单') !== -1,
        row2 ? `status=${row2.ocr_status} len=${(row2.ocr_text || '').length}` : 'N/A');
    }
    srv2.stop();
  } catch (e) {
    check('O10 旧库升级验证执行', false, '异常: ' + e.message);
  }

  // =================== O11 源码静态护栏 ===================
  const rd = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  try {
    const routeSrc = rd('app/server/node/routes/checkup.js');
    check('O11 路由含 POST /checkups/reports/:id/ocr（归属校验 + pathGuard + runOcr + inflight 合并 + force）',
      /router\.post\('\/checkups\/reports\/:id\/ocr'/.test(routeSrc)
      && routeSrc.includes('pathGuard.isAllowed(resolvedPath)')
      && routeSrc.includes('mediaExec.runOcr(resolvedPath)')
      && routeSrc.includes('_ocrInflight')
      && routeSrc.includes("req.query.force === '1'")
      && routeSrc.includes("ocr_status = 'done'")
      && routeSrc.includes("'目前只支持图片记录单识别（PDF 请截图或上传图片）'"),
      '逐项命中');
    check('O11b 路由不把内部错误原文/服务端路径回给客户端（失败口径走 _ocrUserMessage）',
      routeSrc.includes('function _ocrUserMessage') && routeSrc.includes("return '识别失败，请稍后重试'")
      && routeSrc.includes('logger.warn(\'checkup\', `POST /checkups/reports/:id/ocr error:'),
      '_ocrUserMessage 命中');

    const execSrc = rd('app/server/node/services/media-exec.js');
    check('O11c media-exec：runOcr 走一次性子进程 + 独立超时（PJ_MEDIA_OCR_TIMEOUT_MS）',
      execSrc.includes('async function runOcr') && execSrc.includes("op: 'ocr'")
      && execSrc.includes('PJ_MEDIA_OCR_TIMEOUT_MS') && /module\.exports\s*=\s*\{[^}]*runOcr/.test(execSrc),
      '命中');
    const childSrc = rd('app/server/node/services/media-worker-child.js');
    check('O11d media-worker-child 处理 op:ocr（调 ocr-engine 并只回传文本/框）',
      childSrc.includes("case 'ocr'") && childSrc.includes("require(path.join(__dirname, 'ocr-engine'))"),
      '命中');

    const engineSrc = rd('app/server/node/services/ocr-engine.js');
    const netHits = (engineSrc.match(/require\(['"](https?|node:https?|net|tls|axios|node-fetch)['"]\)|fetch\s*\(|XMLHttpRequest|WebSocket/g) || []);
    check('O11e 引擎源码零联网调用（不 require http/https/net/axios，无 fetch）—— 零上云',
      netHits.length === 0, `命中=${netHits.length} ${netHits.slice(0, 3).join(',')}`);
    check('O11f 引擎走本地模型目录 models/ocr（det.onnx / rec.onnx / keys.txt），不写死机器路径',
      engineSrc.includes("'models'") && engineSrc.includes("'ocr'") && engineSrc.includes("'keys.txt'")
      && !/[A-Za-z]:\\\\Users|\/Users\/|\/home\//.test(engineSrc),
      '模型路径来自 __dirname');
    for (const f of ['det.onnx', 'rec.onnx', 'keys.txt']) {
      const p = path.join(NODE_DIR, 'models/ocr', f);
      check(`O11g 模型文件随仓库在位：models/ocr/${f}`,
        fs.existsSync(p) && fs.statSync(p).size > 1024, fs.existsSync(p) ? `${Math.round(fs.statSync(p).size / 1024)}KB` : '缺失');
    }

    const tsSrc = rd('frontend/src/api/checkup.ts');
    check('O11h 前端 API 有 ocrReport（POST /checkups/reports/:id/ocr）',
      tsSrc.includes('ocrReport') && tsSrc.includes('/ocr') && tsSrc.includes('force'),
      '命中');
    const vueSrc = rd('frontend/src/views/CheckupScheduleView.vue');
    check('O11i 前端预览弹窗有「识别文字」入口、结果面板、复制按钮与已缓存回填',
      vueSrc.includes('识别文字') && vueSrc.includes('report-ocr-panel') && vueSrc.includes('ocrReport')
      && vueSrc.includes('copyOcrText') && vueSrc.includes('ocr_status'),
      '命中');

    const dbSrc = rd('app/server/node/db.js');
    check('O11j db.js 三处齐（SCHEMA 新表 / 重建表 DDL / migrateDb 老库补列）',
      /CREATE TABLE IF NOT EXISTS checkup_report[\s\S]{0,1600}?ocr_text TEXT/.test(dbSrc)
      && /checkup_report__rebuild[\s\S]{0,700}?ocr_text TEXT/.test(dbSrc)
      && /checkup_report:\s*\{[\s\S]{0,200}?ocr_text:\s*null/.test(dbSrc),
      '命中');
    // cols 列表（重建时搬数据 + 前后摘要）绝不能含 ocr_ 列：老库没有，带进去会把外键修复打回退路
    const colsM = dbSrc.match(/checkup_report:\s*\{\s*\/\/[\s\S]*?cols:\s*\[([\s\S]*?)\]/);
    check('O11k 重建表 cols 列表不含 ocr_*（老库没这列，含了会让 INSERT…SELECT 报 no such column）',
      !!colsM && !/ocr_/.test(colsM[1]),
      colsM ? colsM[1].replace(/\s+/g, ' ').trim() : 'N/A');
  } catch (e) {
    check('O11 源码静态检查执行', false, '异常: ' + e.message);
  }

  // ---------- 收尾 ----------
  const pass = results.filter((r) => r.pass).length;
  const fail = results.length - pass;
  console.log('\n================ 结果 ================');
  for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  || ${r.detail}`);
  console.log(`\n通过 ${pass} / ${results.length}，失败 ${fail}`);
  cleanupAll();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('脚本异常:', e); process.exit(3); });