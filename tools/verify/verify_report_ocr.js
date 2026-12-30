/**
 * 验证：记录单 OCR（NAS 本地识别、零上云）—— 2026-12-23
 *
 * 验证点（真 server + 真库 + 真 HTTP + 真 OCR 子进程）：
 *   O1  上传记录单图片 → 报告行自带 ocr_text/ocr_status/ocr_at 三列且初始为 NULL
 *   O2  首次 POST /checkups/reports/:id/ocr → 同步返回识别文本（产检记录单关键字段）
 *   O3  结果落库：GET reports 读回 ocr_status='done' / ocr_text / ocr_at
 *   O4  缓存：不带 force 再点一次直接回上次结果（cached:true，日志无新增 OCR 完成记录）
 *   O5  force=1 强制重跑 → cached:false，结果仍正确；重跑时原件已损坏 → 明确提示且不覆盖上一次好结果
 *   O6  不支持的图片格式（gif）→ 明确中文提示；ocr_status 记 failed、不写假文本
 *   O18 WebP 真实解码识别成功（原误判为不支持）+ 返回 7 项结构化字段/报告日期 + 缓存与列表行都带 fields
 *   O19 孕囊超声/多指标检验样张真 OCR：三径+均值、8 项化验；O20 确认后写入日常记录并读回、二次确认只改勾选项
 *   O7  PDF → 明确提示只支持图片记录单（不跑 OCR、状态不动）
 *   O8  报告不存在 → 「报告不存在」
 *   O9  同一份报告并发点两次 → 只跑一次 OCR（_ocrInflight 合并），两边都拿到文本
 *   O10 老库升级：旧 checkup_report（无 OCR 列）启动时自动补列，随后 OCR 全链路可用
 *   O11 源码静态：路由护栏（pathGuard / runOcr / inflight）、引擎不联网、前端入口在、备份白名单含 OCR 列
 *   O16 手机同步隔离：pull 不返回 ocr_*（检查报告只同步元数据）、push 夹带 ocr_* 被忽略不覆盖识别结果
 *   O17 无参 POST 兼容：POST /ocr 带 JSON `null` / 空体也能命中缓存（旧前端 axios.post(url, null)），畸形 JSON 仍 400
 *   O12 子进程超时：PJ_MEDIA_OCR_TIMEOUT_MS 极小 → 「识别超时…」且队列不卡死
 *   O13 手机竖拍：EXIF Orientation=6 的 JPEG 自动转正；Orientation=8 且 XMP 排在 Exif 前也能转正
 *   O14 解码守卫：>30MB 拒收；损坏/改后缀假图统一中文口径；PNG/JPEG 头部声称超过 4000 万像素直接拒
 *   O15 空图（纯白、认不出字）：落库 ocr_status='done' + 空文本；再点命中缓存（不把空图每次都重跑 OCR）
 *
 * 用法：node verify_report_ocr.js   （本机约 23 秒，主要耗在 8 次真 OCR；2 核 NAS 会更久）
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
const PORT3 = PORT + 6;

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

function makeEnv(dbPath, port, storage, extraEnv = {}) {
  return {
    ...process.env,
    ...extraEnv,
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

function walkFiles(dir, out = []) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) walkFiles(p, out);
    else out.push(p);
  }
  return out;
}

async function startServer(dbPath, port, storage, extraEnv = {}) {
  const SHIM = path.join(VERIFY_DIR, 'tcp_shim.js');
  fs.mkdirSync(storage, { recursive: true });
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: makeEnv(dbPath, port, storage, extraEnv), stdio: ['ignore', 'pipe', 'pipe'],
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
  const pregRes = await rq('POST', '/api/v1/pregnancies', {
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ last_period_date: '2026-05-01', due_date: '2027-02-05' }),
  });
  const pregId = pregRes.json && pregRes.json.data && pregRes.json.data.id;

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
  const doneBeforeCache = srv.log.split('\n').filter((l) => l.indexOf(`报告 OCR 完成 ${rid1}`) !== -1).length;
  const ocr2 = await rq('POST', `/api/v1/checkups/reports/${rid1}/ocr`);
  const elapsed2 = Date.now() - t1;
  const d2 = ocr2.json && ocr2.json.data;
  const doneAfterCache = srv.log.split('\n').filter((l) => l.indexOf(`报告 OCR 完成 ${rid1}`) !== -1).length;
  const cacheReran = doneAfterCache !== doneBeforeCache;
  check('O4 不带 force 再点一次：cached:true、文本一致、不重跑 OCR（服务端日志无新增完成记录）',
    !!ocr2.json && ocr2.json.code === 0 && !!d2 && d2.cached === true && d2.text === txt1 && !cacheReran,
    `code=${ocr2.json && ocr2.json.code} cached=${d2 && d2.cached} 耗时=${elapsed2}ms 同文本=${!!d2 && d2.text === txt1} 重跑=${cacheReran}（完成日志 ${doneBeforeCache}→${doneAfterCache}）`);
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

  // ---------- O5c force 重跑撞上坏原件：明确提示，且不覆盖上一次的好结果 ----------
  // 落盘名形如「血常规_20261223_sample-checkup_afdb4ce4.png」（见 report-meta.buildStoredName）
  const rid1Dir = path.join(MAIN_STORAGE, 'photos', 'checkups', 'cs_009', 'reports');
  const rid1Files = fs.existsSync(rid1Dir) ? walkFiles(rid1Dir).filter((p) => /_sample-checkup_[0-9a-f]{8}\.png$/.test(path.basename(p))) : [];
  const rid1File = rid1Files[0];
  check('O5c 前置：能在存储目录按可读文件名找到第一份报告原件', !!rid1File && rid1Files.length === 1, rid1File ? path.basename(rid1File) : `未找到（${rid1Dir}）`);
  if (rid1File) {
    const goodBytes = fs.readFileSync(rid1File);
    fs.writeFileSync(rid1File, Buffer.from('corrupted-not-an-image'));
    const ocrBad = await rq('POST', `/api/v1/checkups/reports/${rid1}/ocr?force=1`);
    const msgBad = String((ocrBad.json && ocrBad.json.message) || '');
    check('O5c force=1 重跑但原件已损坏 → code:1001 +「图片解码失败，请换一张图片或截图后重试」',
      !!ocrBad.json && ocrBad.json.code === 1001 && msgBad === '图片解码失败，请换一张图片或截图后重试',
      `code=${ocrBad.json && ocrBad.json.code} msg=${msgBad}`);
    const row1d = (await getReports('cs_009')).find((x) => x.id === rid1);
    check('O5d force 重跑失败不覆盖上一次的好结果：ocr_status 仍 done、ocr_text 与首跑逐字一致',
      !!row1d && row1d.ocr_status === 'done' && row1d.ocr_text === txt1,
      row1d ? `status=${row1d.ocr_status} 文本一致=${row1d.ocr_text === txt1}` : 'N/A');
    fs.writeFileSync(rid1File, goodBytes); // 还原原件，保持现场干净
  }

  // ---------- O13 手机竖拍：EXIF 旋转标记自动转正再识别 ----------
  try {
    const { PNG } = require(path.join(NODE_DIR, 'node_modules/pngjs'));
    const jpeg = require(path.join(NODE_DIR, 'node_modules/jpeg-js'));
    const src = PNG.sync.read(sample);
    const W = src.width, H = src.height;

    // 生成「传感器里存的是横图 + EXIF Orientation」的 JPEG：
    //   orient=6：raw = 正图逆时针 90°（engine 显示时顺时针转回）
    //   orient=8：raw = 正图顺时针 90°（engine 显示时逆时针转回）
    //   xmpFirst：在 Exif APP1 前插一段非 Exif 的 APP1（iPhone/修图软件会这么排），确认识别器会继续往后找
    const makeExifJpeg = (orient, xmpFirst) => {
      const rw = H, rh = W;
      const raw = Buffer.alloc(rw * rh * 4);
      for (let y = 0; y < rh; y++) {
        for (let x = 0; x < rw; x++) {
          const sx = orient === 6 ? (W - 1 - y) : y;
          const sy = orient === 6 ? x : (H - 1 - x);
          const si = (sy * W + sx) * 4, di = (y * rw + x) * 4;
          raw[di] = src.data[si]; raw[di + 1] = src.data[si + 1]; raw[di + 2] = src.data[si + 2]; raw[di + 3] = 255;
        }
      }
      const jpg = jpeg.encode({ data: raw, width: rw, height: rh }, 90).data;
      // TIFF（小端）：IFD0 只有一个条目 0x0112 Orientation SHORT=orient
      const tiff = Buffer.from([
        0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00,
        0x12, 0x01, 0x03, 0x00, 0x01, 0x00, 0x00, 0x00, orient, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x00, 0x00,
      ]);
      const payload = Buffer.concat([Buffer.from('Exif\0\0', 'binary'), tiff]);
      const seg = Buffer.alloc(4);
      seg[0] = 0xFF; seg[1] = 0xE1; seg.writeUInt16BE(payload.length + 2, 2);
      const parts = [jpg.subarray(0, 2)];
      if (xmpFirst) {
        const xmp = Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"/>', 'binary');
        const xseg = Buffer.alloc(4);
        xseg[0] = 0xFF; xseg[1] = 0xE1; xseg.writeUInt16BE(xmp.length + 2, 2);
        parts.push(xseg, xmp);
      }
      parts.push(seg, payload, jpg.subarray(2));
      return Buffer.concat(parts);
    };
    const checkOcrKeys = (ocrRes, label, extra) => {
      const d = ocrRes.json && ocrRes.json.data;
      const t = (d && d.text) || '';
      check(label, !!ocrRes.json && ocrRes.json.code === 0 && /产检记录单/.test(t) && /血压/.test(t) && /胎心/.test(t)
        && d.lines && d.lines.length >= 8,
        `code=${ocrRes.json && ocrRes.json.code} lines=${d && d.lines && d.lines.length} ms=${d && d.ms} ${extra || ''} 摘录=${JSON.stringify(t.slice(0, 30))}`);
    };

    const exif6 = makeExifJpeg(6, false);
    const upE = await uploadReport(PORT, 'cs_013', { checkup_type: 'standard', report_category: '其他', sub_item: 'B超' },
      'exif-orient6.jpg', 'image/jpeg', exif6);
    const ridE = upE.json && upE.json.data && upE.json.data.id;
    check('O13 前置：带 EXIF Orientation=6 的竖拍 JPEG 上传成功',
      !!upE.json && upE.json.code === 0 && !!ridE, `code=${upE.json && upE.json.code} size=${exif6.length}`);
    if (ridE) checkOcrKeys(await rq('POST', `/api/v1/checkups/reports/${ridE}/ocr`),
      'O13b EXIF Orientation=6 的 JPEG 自动转正后识别出关键字段（产检记录单 / 血压 / 胎心）');

    const exif8 = makeExifJpeg(8, true);
    const upE8 = await uploadReport(PORT, 'cs_015', { checkup_type: 'standard', report_category: '其他', sub_item: '血常规' },
      'exif-orient8-xmp-first.jpg', 'image/jpeg', exif8);
    const ridE8 = upE8.json && upE8.json.data && upE8.json.data.id;
    check('O13c 前置：Orientation=8 且 XMP APP1 排在 Exif 前的 JPEG 上传成功',
      !!upE8.json && upE8.json.code === 0 && !!ridE8, `code=${upE8.json && upE8.json.code} size=${exif8.length}`);
    if (ridE8) checkOcrKeys(await rq('POST', `/api/v1/checkups/reports/${ridE8}/ocr`),
      'O13d Orientation=8 + XMP 在前：仍读到 Exif 并自动转正，识别出关键字段');
  } catch (e) {
    check('O13 EXIF 旋转验证执行', false, '异常: ' + e.message);
  }

  // ---------- O6 不支持的图片格式（gif；2026-12-25 起 webp 已支持）----------
  const dummyGif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(20)]);
  const upW = await uploadReport(PORT, 'cs_011', { checkup_type: 'standard', report_category: '其他' },
    'report.gif', 'image/gif', dummyGif);
  const ridW = upW.json && upW.json.data && upW.json.data.id;
  check('O6 前置：gif 报告上传成功（分类为 image）', !!upW.json && upW.json.code === 0 && !!ridW,
    `code=${upW.json && upW.json.code} msg=${upW.json && upW.json.message}`);
  if (ridW) {
    const ocrW = await rq('POST', `/api/v1/checkups/reports/${ridW}/ocr`);
    const msgW = String((ocrW.json && ocrW.json.message) || '');
    check('O6b gif → code:1001 + 明确中文提示「暂不支持该图片格式识别」并列出 JPG/PNG/WebP',
      !!ocrW.json && ocrW.json.code === 1001 && /暂不支持该图片格式识别/.test(msgW) && /JPG \/ PNG \/ WebP/.test(msgW),
      `code=${ocrW.json && ocrW.json.code} msg=${msgW}`);
    const rowW = (await getReports('cs_011')).find((x) => x.id === ridW);
    check('O6c 格式不支持时记 ocr_status=failed、不写假文本',
      !!rowW && rowW.ocr_status === 'failed' && rowW.ocr_text === null,
      rowW ? `status=${rowW.ocr_status} text=${JSON.stringify(rowW.ocr_text)}` : 'N/A');
  }

  // ---------- O18 WebP 解码识别 + 结构化字段（2026-12-25：用户截图上传后实际是 WebP）----------
  const webpSample = fs.readFileSync(path.join(VERIFY_DIR, 'fixtures/ocr/sample-checkup.webp'));
  const upWebp = await uploadReport(PORT, 'cs_018', { checkup_type: 'standard', report_category: '其他', sub_item: '血常规' },
    'sample-checkup.webp', 'image/webp', webpSample);
  const ridWebp = upWebp.json && upWebp.json.data && upWebp.json.data.id;
  check('O18 前置：WebP 记录单上传成功', !!upWebp.json && upWebp.json.code === 0 && !!ridWebp,
    `code=${upWebp.json && upWebp.json.code} msg=${upWebp.json && upWebp.json.message}`);
  if (ridWebp) {
    const ocrWb = await rq('POST', `/api/v1/checkups/reports/${ridWebp}/ocr`);
    const dw = ocrWb.json && ocrWb.json.data;
    const wf = (k) => ((dw && dw.fields) || []).find((x) => x.key === k) || {};
    check('O18b WebP 走 WASM 解码真识别成功（cached:false、文本含产检记录单/血红蛋白）',
      !!ocrWb.json && ocrWb.json.code === 0 && !!dw && dw.cached === false
      && /产检记录单/.test(dw.text || '') && /血红蛋白/.test(dw.text || '') && Array.isArray(dw.lines) && dw.lines.length >= 8,
      `code=${ocrWb.json && ocrWb.json.code} cached=${dw && dw.cached} lines=${dw && dw.lines && dw.lines.length} ms=${dw && dw.ms}`);
    const fws = (dw && dw.fields) || [];
    check('O18c 返回 7 项结构化字段且数值正确（胎心 148/体重 58.6/血压 118·76/宫高 26/腹围 92/血红蛋白 112）',
      fws.length === 7
      && wf('fetal_heart_rate').value === 148 && wf('weight').value === 58.6
      && wf('blood_pressure_systolic').value === 118 && wf('blood_pressure_diastolic').value === 76
      && wf('fundal_height').value === 26 && wf('abdominal_girth').value === 92
      && wf('hemoglobin').value === 112 && wf('hemoglobin').unit === 'g/L',
      `n=${fws.length} ` + fws.map((x) => `${x.key}=${x.value}${x.unit || ''}`).join(' '));
    check('O18d 报告单日期取出 2026-12-20', dw && dw.record_date === '2026-12-20', `date=${dw && dw.record_date}`);
    const ocrWb2 = await rq('POST', `/api/v1/checkups/reports/${ridWebp}/ocr`);
    const dw2 = ocrWb2.json && ocrWb2.json.data;
    check('O18e 缓存命中仍返回同样的 fields/record_date（前端回看不再跑 OCR）',
      !!dw2 && dw2.cached === true && dw2.record_date === '2026-12-20'
      && JSON.stringify(dw2.fields) === JSON.stringify(fws),
      `cached=${dw2 && dw2.cached} n=${dw2 && dw2.fields && dw2.fields.length}`);
    const rowWb = (await getReports('cs_018')).find((x) => x.id === ridWebp);
    check('O18f GET reports 行附带 ocr_fields(7) 与 ocr_record_date=2026-12-20',
      !!rowWb && Array.isArray(rowWb.ocr_fields) && rowWb.ocr_fields.length === 7
      && rowWb.ocr_record_date === '2026-12-20' && rowWb.ocr_fields.some((x) => x.key === 'hemoglobin' && x.value === 112),
      rowWb ? `fields=${rowWb.ocr_fields && rowWb.ocr_fields.length} date=${rowWb.ocr_record_date}` : 'N/A');

    // ---------- O20 用户在确认弹窗点「确认添加到记录」后的真实写库链路 ----------
    if (pregId && fws.length) {
      const json = (m, pth, obj) => rq(m, pth, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
      const recDate = dw.record_date || '2026-12-20';
      const saveBody = { pregnancy_id: pregId, record_date: recDate };
      for (const f of fws) saveBody[f.key] = f.value; // 与前端 saveOcrFieldsToRecords 一致：按 key 原值写
      const saveRes = await json('POST', '/api/v1/daily-records', saveBody);
      check('O20 确认后的 7 项 OCR 字段一次写入日常记录成功（POST /daily-records code:0）',
        !!saveRes.json && saveRes.json.code === 0,
        `code=${saveRes.json && saveRes.json.code} msg=${saveRes.json && saveRes.json.message}`);
      const got1 = await rq('GET', `/api/v1/daily-records/by-date/${recDate}?pregnancy_id=${encodeURIComponent(pregId)}`);
      const rec1 = got1.json && got1.json.data;
      check('O20b 日常记录读回与识别值一致：胎心 148 / 体重 58.6 / 血压 118·76 / 宫高 26 / 腹围 92 / 血红蛋白 112',
        !!rec1 && Number(rec1.fetal_heart_rate) === 148 && Number(rec1.weight) === 58.6
        && Number(rec1.blood_pressure_systolic) === 118 && Number(rec1.blood_pressure_diastolic) === 76
        && Number(rec1.fundal_height) === 26 && Number(rec1.abdominal_girth) === 92 && Number(rec1.hemoglobin) === 112,
        rec1 ? `fhr=${JSON.stringify(rec1.fetal_heart_rate)} wt=${JSON.stringify(rec1.weight)} bp=${JSON.stringify(rec1.blood_pressure_systolic)}/${JSON.stringify(rec1.blood_pressure_diastolic)} fh=${JSON.stringify(rec1.fundal_height)} ag=${JSON.stringify(rec1.abdominal_girth)} hb=${JSON.stringify(rec1.hemoglobin)}` : `status=${got1.status}`);
      // 同一天再确认一次、只勾了血红蛋白并修正为 113：不能把其它刚写入的项清空
      const saveRes2 = await json('POST', '/api/v1/daily-records', { pregnancy_id: pregId, record_date: recDate, hemoglobin: 113 });
      const got2 = await rq('GET', `/api/v1/daily-records/by-date/${recDate}?pregnancy_id=${encodeURIComponent(pregId)}`);
      const rec2 = got2.json && got2.json.data;
      check('O20c 同日期二次确认只改勾选项（血红蛋白→113），其它已写入项保留',
        !!saveRes2.json && saveRes2.json.code === 0 && !!rec2 && rec2.hemoglobin === 113
        && rec2.fetal_heart_rate === 148 && rec2.weight === 58.6 && rec2.fundal_height === 26,
        rec2 ? `hb=${rec2.hemoglobin} fhr=${rec2.fetal_heart_rate} wt=${rec2.weight} fh=${rec2.fundal_height}` : 'N/A');
    } else {
      check('O20 确认后写入日常记录（前置：孕期档案 + WebP 识别字段）', false, `pregId=${pregId} fields=${fws.length}`);
    }
  }

  // ---------- O19 孕囊三径 + 多项检验单（真实图片走完整 HTTP，验证几类报告都能抽）----------
  const sacSample = fs.readFileSync(path.join(VERIFY_DIR, 'fixtures/ocr/sample-sac-report.jpg'));
  const upSac = await uploadReport(PORT, 'cs_019', { checkup_type: 'standard', report_category: '其他', sub_item: 'B超' },
    'sample-sac-report.jpg', 'image/jpeg', sacSample);
  const ridSac = upSac.json && upSac.json.data && upSac.json.data.id;
  check('O19 前置：孕囊超声样张上传成功', !!upSac.json && upSac.json.code === 0 && !!ridSac,
    `code=${upSac.json && upSac.json.code}`);
  if (ridSac) {
    const ocrSac = await rq('POST', `/api/v1/checkups/reports/${ridSac}/ocr`);
    const ds = ocrSac.json && ocrSac.json.data;
    const fsac = ((ds && ds.fields) || []).find((x) => x.key === 'gestational_sac_size') || {};
    check('O19b 孕囊三径抽为一项（14×13×10 mm，mean 12.3），不会误抽 S/D 等其它字段',
      !!ds && ds.fields && ds.fields.length === 1 && fsac.value === '14×13×10' && fsac.mean === 12.3
      && fsac.kind === 'sac' && ds.record_date === '2026-12-24',
      `n=${ds && ds.fields && ds.fields.length} value=${fsac.value} mean=${fsac.mean} date=${ds && ds.record_date}`);
  }
  const labsSample = fs.readFileSync(path.join(VERIFY_DIR, 'fixtures/ocr/sample-labs-report.jpg'));
  const upLabs = await uploadReport(PORT, 'cs_020', { checkup_type: 'standard', report_category: '其他', sub_item: '抽血' },
    'sample-labs-report.jpg', 'image/jpeg', labsSample);
  const ridLabs = upLabs.json && upLabs.json.data && upLabs.json.data.id;
  check('O19c 前置：多指标检验样张上传成功', !!upLabs.json && upLabs.json.code === 0 && !!ridLabs,
    `code=${upLabs.json && upLabs.json.code}`);
  if (ridLabs) {
    const ocrLabs = await rq('POST', `/api/v1/checkups/reports/${ridLabs}/ocr`);
    const dl = ocrLabs.json && ocrLabs.json.data;
    const lf = (k) => ((dl && dl.fields) || []).find((x) => x.key === k) || {};
    check('O19d 检验单一次抽出 8 项（Hb 112 / HbA1c 5.4 / 空腹血糖 5.1 / TSH 2.35 / 铁蛋白 38.5 / 维D 31.2 / 胆汁酸 3.2 / 尿酸 268）',
      !!dl && dl.fields && dl.fields.length === 8
      && lf('hemoglobin').value === 112 && lf('hba1c').value === 5.4
      && lf('blood_glucose_fasting').value === 5.1 && lf('tsh').value === 2.35
      && lf('ferritin').value === 38.5 && lf('vitamin_d').value === 31.2
      && lf('bile_acid').value === 3.2 && lf('uric_acid').value === 268,
      `n=${dl && dl.fields && dl.fields.length} ` + ((dl && dl.fields) || []).map((x) => `${x.key}=${x.value}`).join(' '));
  }

  // ---------- O7 损坏/伪装 PDF（2026-12-25：PDF 已支持，损坏文件走明确中文错误）----------
  const fakePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
  const upP = await uploadReport(PORT, 'cs_012', { checkup_type: 'standard', report_category: '其他' },
    'broken-scan.pdf', 'application/pdf', fakePdf);
  const ridP = upP.json && upP.json.data && upP.json.data.id;
  check('O7 前置：损坏的 PDF 报告仍可上传（上传层不做 PDF 解析）', !!upP.json && upP.json.code === 0 && !!ridP,
    `code=${upP.json && upP.json.code} msg=${upP.json && upP.json.message}`);
  if (ridP) {
    const ocrP = await rq('POST', `/api/v1/checkups/reports/${ridP}/ocr`);
    const msgP = String((ocrP.json && ocrP.json.message) || '');
    check('O7b 损坏/伪装 PDF → code:1001「PDF 文件无法打开，可能已损坏或不是有效的 PDF」',
      !!ocrP.json && ocrP.json.code === 1001 && msgP === 'PDF 文件无法打开，可能已损坏或不是有效的 PDF',
      `code=${ocrP.json && ocrP.json.code} msg=${msgP}`);
    const rowP = (await getReports('cs_012')).find((x) => x.id === ridP);
    check('O7c 损坏 PDF 不写假文本：ocr_status=failed、ocr_text 仍为 null',
      !!rowP && rowP.ocr_status === 'failed' && rowP.ocr_text === null,
      rowP ? `status=${JSON.stringify(rowP.ocr_status)} text=${JSON.stringify(rowP.ocr_text)}` : 'N/A');
  }

  // =================== O21 PDF 记录单识别（2026-12-25）：数字文字层 / 扫描 OCR / 混合 / 加密 / 空 PDF / 截断 ===================
  try {
    const ocrPdfSvc = require(path.join(NODE_DIR, 'services/ocr-pdf'));
    const engSvc = require(path.join(NODE_DIR, 'services/ocr-engine'));
    const fx = (name) => path.join(VERIFY_DIR, 'fixtures/ocr', name);
    const pdfDir = path.join(T, 'pdf-direct');
    fs.mkdirSync(pdfDir, { recursive: true });
    const json = (m, pth, obj) => rq(m, pth, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
    const uploadPdfAs = async (filename, buf, subItem = '抽血') => {
      const up = await uploadReport(PORT, 'cs_009', {
        checkup_type: 'standard', report_category: '其他', sub_item: subItem,
      }, filename, 'application/pdf', buf);
      return { up, rid: up.json && up.json.data && up.json.data.id };
    };
    const keyMap = (data) => {
      const m = {};
      for (const f of ((data && data.fields) || [])) m[f.key] = f;
      return m;
    };

    // ---- 纯函数 / 服务直调（不经 HTTP 的边界与截断）----
    check('O21a PDF 文字层可用性判定：正常报告 true、乱码/空页 false',
      ocrPdfSvc._isUsableText('产前检查检验报告单 血红蛋白 112 g/L') === true
      && ocrPdfSvc._isUsableText('血红蛋白检测报告\ufffd\ufffd\ufffd\ufffd\ufffd\ufffd') === false
      && ocrPdfSvc._isUsableText('') === false && ocrPdfSvc._isUsableText('\ufffd\ufffd\ufffd') === false,
      '命中');
    const scA4 = ocrPdfSvc._renderScale(595, 842);
    const scHuge = ocrPdfSvc._renderScale(10000, 10000);
    check('O21b 渲染尺度：A4 → 长边 2000px；异常超大页受 1600 万像素上限约束；0 尺寸拒绝',
      Math.abs(scA4 - 2000 / 842) < 1e-6 && scHuge > 0 && 10000 * 10000 * scHuge * scHuge <= 16 * 1024 * 1024 * 1.001
      && ocrPdfSvc._renderScale(0, 842) === 0,
      `A4 scale=${scA4.toFixed(3)} huge scale=${scHuge.toFixed(4)}`);
    const rgb2 = ocrPdfSvc._rgbaToRgb(new Uint8Array([10, 20, 30, 255, 40, 50, 60, 128]), 2, 1);
    check('O21c RGBA→RGB 去 alpha：字节序正确（R,G,B 连续）',
      rgb2.length === 6 && rgb2[0] === 10 && rgb2[1] === 20 && rgb2[2] === 30 && rgb2[3] === 40 && rgb2[4] === 50 && rgb2[5] === 60,
      Array.from(rgb2).join(','));

    const spaced = await engSvc.recognizeDocument(fx('sample-spaced-digital.pdf'));
    const spacedEx = require(path.join(NODE_DIR, 'services/ocr-fields')).extractFields(spaced.text);
    check('O21d 分列绘制的数字 PDF（内容流数值在前）仍按版面行归并：engine=pdf-text、4 项化验、不栅格',
      spaced.engine === 'pdf-text' && spaced.raster_pages === 0 && spacedEx.items.length === 4
      && spacedEx.items.some((x) => x.key === 'hemoglobin' && x.value === 112)
      && spacedEx.items.some((x) => x.key === 'hba1c' && x.value === 5.2),
      `engine=${spaced.engine} raster=${spaced.raster_pages} fields=${spacedEx.items.map((x) => x.key + '=' + x.value).join(',')}`);

    const truncRender = await ocrPdfSvc.recognizePdf(fx('sample-scan-2pages.pdf'), { maxRenderPages: 1 });
    const truncRenderEx = require(path.join(NODE_DIR, 'services/ocr-fields')).extractFields(truncRender.text);
    check('O21e 扫描页上限（maxRenderPages=1）：只 OCR 第 1 页，文本注明「扫描页仅识别前 1 页」，不混入第 2 页内容',
      truncRender.engine === 'pdf-ocr' && truncRender.raster_pages === 1 && truncRender.page_count === 2
      && /检验报告单/.test(truncRender.text) && !/超声检查报告单/.test(truncRender.text)
      && /扫描页仅识别前 1 页，其余 1 页未识别/.test(truncRender.text)
      && truncRenderEx.items.length === 8 && !truncRenderEx.items.some((x) => x.key === 'gestational_sac_size'),
      `engine=${truncRender.engine} raster=${truncRender.raster_pages} fields=${truncRenderEx.items.length} tail=${truncRender.text.slice(-40)}`);

    const truncText = await ocrPdfSvc.recognizePdf(fx('sample-scan-2pages.pdf'), { maxTextPages: 1 });
    check('O21f 总页数上限（maxTextPages=1）：只处理第 1 页，文本注明「PDF 共 2 页，仅处理前 1 页」',
      truncText.page_count === 2 && truncText.pages === 1 && /PDF 共 2 页，仅处理前 1 页/.test(truncText.text)
      && !/超声检查报告单/.test(truncText.text),
      `pages=${truncText.pages}/${truncText.page_count} tail=${truncText.text.slice(-40)}`);

    const blankPdfDirect = await ocrPdfSvc.recognizePdf(fx('sample-blank.pdf'));
    check('O21g 空白 PDF（无文字层、无图片）：OCR 也认不出字 → engine=pdf-text、text 为空、不抛异常',
      blankPdfDirect.ok === true && blankPdfDirect.engine === 'pdf-text' && blankPdfDirect.text === ''
      && blankPdfDirect.raster_pages <= 1, `engine=${blankPdfDirect.engine} len=${blankPdfDirect.text.length}`);

    const errOf = async (fn) => { try { await fn(); return ''; } catch (e) { return e.message; } };
    const zeroPdf = path.join(pdfDir, 'zero.pdf'); fs.writeFileSync(zeroPdf, Buffer.alloc(0));
    const txtPdf = path.join(pdfDir, 'fake.txt'); fs.writeFileSync(txtPdf, 'not a pdf');
    const bigPdf = path.join(pdfDir, 'big.pdf'); fs.writeFileSync(bigPdf, Buffer.alloc(30 * 1024 * 1024 + 1, 0x25));
    const mZero = await errOf(() => ocrPdfSvc.recognizePdf(zeroPdf));
    const mTxt = await errOf(() => ocrPdfSvc.recognizePdf(txtPdf));
    const mBig = await errOf(() => ocrPdfSvc.recognizePdf(bigPdf));
    const mMiss = await errOf(() => ocrPdfSvc.recognizePdf(path.join(pdfDir, 'nope.pdf')));
    const mEnc = await errOf(() => ocrPdfSvc.recognizePdf(fx('sample-encrypted.pdf')));
    check('O21h PDF 守卫错误口径：空文件/伪装非 PDF/超过 30MB/不存在/加密 全部中文明确',
      mZero === 'PDF 文件为空，无法识别'
      && mTxt === 'PDF 文件无法打开，可能已损坏或不是有效的 PDF'
      && mBig === 'PDF 超过 30MB，无法识别'
      && mMiss === 'PDF 文件无法打开，可能已损坏或不是有效的 PDF'
      && mEnc === '该 PDF 已加密，请先解除密码后重试，或截图上传',
      `zero=${mZero} txt=${mTxt} big=${mBig} miss=${mMiss} enc=${mEnc}`);
    try { fs.rmSync(bigPdf, { force: true }); } catch (e) { /* ignore */ }

    // ---- HTTP 全链路：数字 PDF ----
    const digitalBuf = fs.readFileSync(fx('sample-digital-report.pdf'));
    const uD = await uploadPdfAs('digital-simple-report.pdf', digitalBuf);
    check('O21i 前置：数字 PDF 上传成功', !!uD.up.json && uD.up.json.code === 0 && !!uD.rid,
      `code=${uD.up.json && uD.up.json.code} msg=${uD.up.json && uD.up.json.message}`);
    let digitalFields = [];
    if (uD.rid) {
      const od = await rq('POST', `/api/v1/checkups/reports/${uD.rid}/ocr`);
      const dd = od.json && od.json.data;
      const fm = keyMap(dd);
      digitalFields = (dd && dd.fields) || [];
      check('O21j 数字 PDF：code 0 / cached false / engine=pdf-text / pages=1，秒级不走 OCR',
        !!od.json && od.json.code === 0 && !!dd && dd.cached === false && dd.engine === 'pdf-text'
        && dd.pages === 1 && dd.page_count === 1 && Array.isArray(dd.lines) && dd.lines.length >= 10,
        `code=${od.json && od.json.code} engine=${dd && dd.engine} pages=${dd && dd.pages} lines=${dd && dd.lines && dd.lines.length} ms=${dd && dd.ms}`);
      check('O21k 数字 PDF 抽出 13 项（含括号缩写 HGB/HbA1c/TSH 与孕囊/血压/胎心/体重/宫高/腹围/胎位）且日期=2026-12-20',
        digitalFields.length === 13 && dd.record_date === '2026-12-20'
        && fm.hemoglobin && fm.hemoglobin.value === 112 && fm.hemoglobin.unit === 'g/L'
        && fm.hba1c && fm.hba1c.value === 5.2 && fm.blood_glucose_fasting && fm.blood_glucose_fasting.value === 4.6
        && fm.tsh && fm.tsh.value === 2.15 && fm.ferritin && fm.ferritin.value === 38.5
        && fm.gestational_sac_size && fm.gestational_sac_size.value === '14×13×10' && fm.gestational_sac_size.mean === 12.3
        && fm.fetal_heart_rate && fm.fetal_heart_rate.value === 148
        && fm.weight && fm.weight.value === 58.6
        && fm.blood_pressure_systolic && fm.blood_pressure_systolic.value === 118
        && fm.blood_pressure_diastolic && fm.blood_pressure_diastolic.value === 76
        && fm.fundal_height && fm.fundal_height.value === 26 && fm.abdominal_girth && fm.abdominal_girth.value === 92
        && fm.fetal_position && fm.fetal_position.value === '头位',
        `n=${digitalFields.length} date=${dd && dd.record_date} ` + digitalFields.map((x) => `${x.key}=${x.value}`).join(' '));
      const od2 = await rq('POST', `/api/v1/checkups/reports/${uD.rid}/ocr`);
      const dd2 = od2.json && od2.json.data;
      check('O21l 数字 PDF 缓存命中：cached true、fields/record_date 与首次一致（不再读 PDF）',
        !!od2.json && od2.json.code === 0 && !!dd2 && dd2.cached === true && dd2.record_date === '2026-12-20'
        && JSON.stringify(dd2.fields) === JSON.stringify(digitalFields),
        `cached=${dd2 && dd2.cached} n=${dd2 && dd2.fields && dd2.fields.length}`);
      const rowD = (await getReports('cs_009')).find((x) => x.id === uD.rid);
      check('O21m 报告列表回填 PDF 的 ocr_fields（13 项）与 ocr_record_date=2026-12-20、ocr_status=done',
        !!rowD && rowD.ocr_status === 'done' && rowD.ocr_record_date === '2026-12-20'
        && Array.isArray(rowD.ocr_fields) && rowD.ocr_fields.length === 13
        && rowD.ocr_fields.some((x) => x.key === 'tsh' && x.value === 2.15),
        rowD ? `n=${rowD.ocr_fields && rowD.ocr_fields.length} date=${rowD.ocr_record_date}` : 'N/A');
    }

    // ---- HTTP：表格数字 PDF（检验单行）----
    const uT = await uploadPdfAs('digital-table-report.pdf', fs.readFileSync(fx('sample-digital-table.pdf')));
    if (uT.rid) {
      const ot = await rq('POST', `/api/v1/checkups/reports/${uT.rid}/ocr`);
      const dt = ot.json && ot.json.data;
      const ft = keyMap(dt);
      check('O21n 数字表格 PDF：engine=pdf-text、4 项（Hb 108 / HbA1c 5.4 / TSH 2.36 / 铁蛋白 36.2）且日期=2026-12-21',
        !!ot.json && ot.json.code === 0 && !!dt && dt.engine === 'pdf-text' && dt.cached === false
        && (dt.fields || []).length === 4 && dt.record_date === '2026-12-21'
        && ft.hemoglobin && ft.hemoglobin.value === 108 && ft.hba1c && ft.hba1c.value === 5.4
        && ft.tsh && ft.tsh.value === 2.36 && ft.ferritin && ft.ferritin.value === 36.2,
        `n=${dt && dt.fields && dt.fields.length} date=${dt && dt.record_date} ` + ((dt && dt.fields) || []).map((x) => `${x.key}=${x.value}`).join(' '));
    }

    // ---- HTTP：扫描版 PDF（无文字层 → 渲染 + PP-OCRv4）----
    const uS = await uploadPdfAs('scan-labs-report.pdf', fs.readFileSync(fx('sample-scan-report.pdf')));
    check('O21o 前置：扫描版 PDF 上传成功', !!uS.up.json && uS.up.json.code === 0 && !!uS.rid,
      `code=${uS.up.json && uS.up.json.code}`);
    let scanFields = [];
    if (uS.rid) {
      const os1 = await rq('POST', `/api/v1/checkups/reports/${uS.rid}/ocr`);
      const dsc = os1.json && os1.json.data;
      const fs1 = keyMap(dsc);
      scanFields = (dsc && dsc.fields) || [];
      check('O21p 扫描 PDF：engine=pdf-ocr / raster_pages=1 / cached false，文本含检验报告单与血红蛋白',
        !!os1.json && os1.json.code === 0 && !!dsc && dsc.engine === 'pdf-ocr' && dsc.raster_pages === 1 && dsc.cached === false
        && /检验报告单/.test(dsc.text || '') && /血红蛋白/.test(dsc.text || '')
        && Array.isArray(dsc.lines) && dsc.lines.length >= 10,
        `code=${os1.json && os1.json.code} engine=${dsc && dsc.engine} lines=${dsc && dsc.lines && dsc.lines.length} ms=${dsc && dsc.ms}`);
      check('O21q 扫描 PDF 抽出 8 项化验且日期=2026-12-24（Hb 112 / HbA1c 5.4 / 空腹血糖 5.1 / TSH 2.35 / 铁蛋白 38.5 / 维D 31.2 / 胆汁酸 3.2 / 尿酸 268）',
        scanFields.length === 8 && dsc.record_date === '2026-12-24'
        && fs1.hemoglobin && fs1.hemoglobin.value === 112 && fs1.hba1c && fs1.hba1c.value === 5.4
        && fs1.blood_glucose_fasting && fs1.blood_glucose_fasting.value === 5.1
        && fs1.tsh && fs1.tsh.value === 2.35 && fs1.ferritin && fs1.ferritin.value === 38.5
        && fs1.vitamin_d && fs1.vitamin_d.value === 31.2 && fs1.bile_acid && fs1.bile_acid.value === 3.2
        && fs1.uric_acid && fs1.uric_acid.value === 268,
        `n=${scanFields.length} date=${dsc && dsc.record_date} ` + scanFields.map((x) => `${x.key}=${x.value}`).join(' '));
      const os2 = await rq('POST', `/api/v1/checkups/reports/${uS.rid}/ocr`);
      const dsc2 = os2.json && os2.json.data;
      check('O21r 扫描 PDF 缓存命中：cached true，fields/record_date 一致',
        !!os2.json && os2.json.code === 0 && !!dsc2 && dsc2.cached === true && dsc2.record_date === '2026-12-24'
        && JSON.stringify(dsc2.fields) === JSON.stringify(scanFields),
        `cached=${dsc2 && dsc2.cached} n=${dsc2 && dsc2.fields && dsc2.fields.length}`);

      // 确认后写入日常记录（与前端确认弹窗同一 POST /daily-records 路径）
      if (pregId && scanFields.length) {
        const recDate = dsc.record_date || '2026-12-24';
        const saveBody = { pregnancy_id: pregId, record_date: recDate };
        for (const f of scanFields) saveBody[f.key] = f.value;
        const saved = await json('POST', '/api/v1/daily-records', saveBody);
        check('O21s 扫描 PDF 的 8 项字段确认后一次写入日常记录成功（POST /daily-records code:0）',
          !!saved.json && saved.json.code === 0, `code=${saved.json && saved.json.code} msg=${saved.json && saved.json.message}`);
        const gotP = await rq('GET', `/api/v1/daily-records/by-date/${recDate}?pregnancy_id=${encodeURIComponent(pregId)}`);
        const recP = gotP.json && gotP.json.data;
        check('O21t 日常记录读回与 PDF 识别值一致（Hb 112 / HbA1c 5.4 / 空腹 5.1 / TSH 2.35 / 铁蛋白 38.5 / 维D 31.2 / 胆汁酸 3.2 / 尿酸 268）',
          !!recP && Number(recP.hemoglobin) === 112 && Number(recP.hba1c) === 5.4
          && Number(recP.blood_glucose_fasting) === 5.1 && Number(recP.tsh) === 2.35
          && Number(recP.ferritin) === 38.5 && Number(recP.vitamin_d) === 31.2
          && Number(recP.bile_acid) === 3.2 && Number(recP.uric_acid) === 268,
          recP ? `hb=${recP.hemoglobin} a1c=${recP.hba1c} glu=${recP.blood_glucose_fasting} tsh=${recP.tsh} ferr=${recP.ferritin} vd=${recP.vitamin_d} ba=${recP.bile_acid} ua=${recP.uric_acid}` : `status=${gotP.status}`);
      }
    }

    // ---- HTTP：混合 PDF（少量可见文字 + 整页图片 → 文字层抽不出字段且有图片对象 → 栅格回退）----
    const uH = await uploadPdfAs('hybrid-report.pdf', fs.readFileSync(fx('sample-hybrid-report.pdf')), 'B超');
    if (uH.rid) {
      const oh = await rq('POST', `/api/v1/checkups/reports/${uH.rid}/ocr`);
      const dh = oh.json && oh.json.data;
      const fh = keyMap(dh);
      check('O21u 混合 PDF：文字层可用但无字段且含图片 → 栅格回退，engine=pdf-hybrid、抽到孕囊 14×13×10、日期=2026-12-24',
        !!oh.json && oh.json.code === 0 && !!dh && dh.engine === 'pdf-hybrid' && dh.cached === false
        && (dh.fields || []).length === 1 && fh.gestational_sac_size && fh.gestational_sac_size.value === '14×13×10'
        && dh.record_date === '2026-12-24' && /超声检查报告单/.test(dh.text || ''),
        `code=${oh.json && oh.json.code} engine=${dh && dh.engine} n=${dh && dh.fields && dh.fields.length} date=${dh && dh.record_date}`);
    }

    // ---- HTTP：2 页扫描 PDF 并发合并 + 两页内容都进字段 ----
    const u2 = await uploadPdfAs('scan-2pages-report.pdf', fs.readFileSync(fx('sample-scan-2pages.pdf')), 'B超');
    if (u2.rid) {
      const [a2, b2] = await Promise.all([
        rq('POST', `/api/v1/checkups/reports/${u2.rid}/ocr`),
        rq('POST', `/api/v1/checkups/reports/${u2.rid}/ocr`),
      ]);
      const da2 = a2.json && a2.json.data;
      const db2 = b2.json && b2.json.data;
      const f2 = keyMap(da2);
      check('O21v 2 页扫描 PDF 并发两次合并为一次识别：都成功、文本一致、pages=2/raster_pages=2、合并两页字段（9 项）',
        !!a2.json && a2.json.code === 0 && !!b2.json && b2.json.code === 0
        && !!da2 && da2.text === (db2 && db2.text) && da2.engine === 'pdf-ocr'
        && da2.pages === 2 && da2.page_count === 2
        && (da2.fields || []).length === 9
        && f2.gestational_sac_size && f2.gestational_sac_size.value === '14×13×10'
        && f2.hemoglobin && f2.hemoglobin.value === 112 && f2.tsh && f2.tsh.value === 2.35
        && da2.record_date === '2026-12-24',
        `a.code=${a2.json && a2.json.code} b.code=${b2.json && b2.json.code} 同文本=${da2 && db2 && da2.text === db2.text} n=${da2 && da2.fields && da2.fields.length} ` + ((da2 && da2.fields) || []).map((x) => `${x.key}=${x.value}`).join(' '));
      await sleep(300);
      const done2 = srv.log.split('\n').filter((l) => l.indexOf(`报告 OCR 完成 ${u2.rid}`) !== -1);
      check('O21w 2 页扫描 PDF 并发只跑一次（日志「报告 OCR 完成」出现 1 次，含 engine=pdf-ocr pages=2）',
        done2.length === 1 && /engine=pdf-ocr pages=2/.test(done2[0]),
        `出现 ${done2.length} 次 :: ` + done2.map((l) => l.trim().slice(0, 130)).join(' || '));
    }

    // ---- HTTP：加密 PDF → 明确中文错误、不写假文本、不污染缓存 ----
    const uE = await uploadPdfAs('encrypted-report.pdf', fs.readFileSync(fx('sample-encrypted.pdf')));
    if (uE.rid) {
      const oe = await rq('POST', `/api/v1/checkups/reports/${uE.rid}/ocr`);
      const msgE = String((oe.json && oe.json.message) || '');
      check('O21x 加密 PDF → code:1001「该 PDF 已加密，请先解除密码后重试，或截图上传」',
        !!oe.json && oe.json.code === 1001 && msgE === '该 PDF 已加密，请先解除密码后重试，或截图上传',
        `code=${oe.json && oe.json.code} msg=${msgE}`);
      const rowE = (await getReports('cs_009')).find((x) => x.id === uE.rid);
      check('O21y 加密 PDF 失败：ocr_status=failed、ocr_text 仍为 null（不写假文本）',
        !!rowE && rowE.ocr_status === 'failed' && rowE.ocr_text === null,
        rowE ? `status=${rowE.ocr_status} text=${JSON.stringify(rowE.ocr_text)}` : 'N/A');
      const oe2 = await rq('POST', `/api/v1/checkups/reports/${uE.rid}/ocr`);
      check('O21z 加密 PDF 重试仍给同一中文提示（失败不缓存坏结果）',
        !!oe2.json && oe2.json.code === 1001 && oe2.json.message === '该 PDF 已加密，请先解除密码后重试，或截图上传',
        `code=${oe2.json && oe2.json.code} msg=${oe2.json && oe2.json.message}`);
    }

    // ---- HTTP：空白 PDF → 空文本 done + 缓存命中（与空图同一语义）----
    const uB = await uploadPdfAs('blank-report.pdf', fs.readFileSync(fx('sample-blank.pdf')));
    if (uB.rid) {
      const ob = await rq('POST', `/api/v1/checkups/reports/${uB.rid}/ocr`);
      const dbl = ob.json && ob.json.data;
      check('O21aa 空白 PDF：code 0、text 为空、fields=[]、record_date=null、engine=pdf-text',
        !!ob.json && ob.json.code === 0 && !!dbl && dbl.text === '' && Array.isArray(dbl.fields)
        && dbl.fields.length === 0 && dbl.record_date === null && dbl.engine === 'pdf-text',
        `code=${ob.json && ob.json.code} text=${JSON.stringify(dbl && dbl.text)} engine=${dbl && dbl.engine}`);
      const rowB = (await getReports('cs_009')).find((x) => x.id === uB.rid);
      const ob2 = await rq('POST', `/api/v1/checkups/reports/${uB.rid}/ocr`);
      const dbl2 = ob2.json && ob2.json.data;
      check('O21ab 空白 PDF 落库 done + 空文本；再点命中缓存（不重复解析）',
        !!rowB && rowB.ocr_status === 'done' && rowB.ocr_text === ''
        && !!dbl2 && dbl2.cached === true && dbl2.text === '',
        rowB ? `status=${rowB.ocr_status} 第二次cached=${dbl2 && dbl2.cached}` : 'N/A');
    }
  } catch (e) {
    check('O21 PDF 记录单识别验证执行', false, '异常: ' + (e && e.stack ? e.stack.split('\n').slice(0, 3).join(' | ') : e.message));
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

  // =================== O12 子进程超时：口径友好、队列不卡死 ===================
  try {
    const toStorage = path.join(T, 'timeout');
    const srv3 = await startServer(path.join(toStorage, 'pj.db'), PORT3, toStorage, { PJ_MEDIA_OCR_TIMEOUT_MS: '40' });
    cleanupFns.push(srv3.stop);
    const rq3 = (m, p, o) => req(PORT3, m, p, o);
    const upTO = await uploadReport(PORT3, 'cs_003', { checkup_type: 'standard', report_category: '其他' },
      'timeout-sample.png', 'image/png', sample);
    const ridTO = upTO.json && upTO.json.data && upTO.json.data.id;
    check('O12 前置：超时实例上传记录单成功', !!upTO.json && upTO.json.code === 0 && !!ridTO,
      `code=${upTO.json && upTO.json.code}`);
    if (ridTO) {
      const tTO = Date.now();
      const ocrTO = await rq3('POST', `/api/v1/checkups/reports/${ridTO}/ocr`);
      const elTO = Date.now() - tTO;
      const msgTO = String((ocrTO.json && ocrTO.json.message) || '');
      check('O12b 超过 PJ_MEDIA_OCR_TIMEOUT_MS → code:1001「识别超时，请稍后重试或换一张更小的图片」且很快返回',
        !!ocrTO.json && ocrTO.json.code === 1001 && msgTO === '识别超时，请稍后重试或换一张更小的图片' && elTO < 15000,
        `code=${ocrTO.json && ocrTO.json.code} 耗时=${elTO}ms msg=${msgTO}`);
      const gTO = await rq3('GET', '/api/v1/checkups/cs_003/reports?checkup_type=standard');
      const rowTO = ((gTO.json && gTO.json.data) || []).find((x) => x.id === ridTO);
      check('O12c 超时记 ocr_status=failed、ocr_text 仍为 null（不写假文本）',
        !!rowTO && rowTO.ocr_status === 'failed' && rowTO.ocr_text === null,
        rowTO ? `status=${rowTO.ocr_status} text=${JSON.stringify(rowTO.ocr_text)}` : 'N/A');
      // 超时后子进程被杀掉、串行队列要恢复：同一实例再点一次仍然快速超时（不是永久卡住）
      const tTO2 = Date.now();
      const ocrTO2 = await rq3('POST', `/api/v1/checkups/reports/${ridTO}/ocr`);
      const elTO2 = Date.now() - tTO2;
      const msgTO2 = String((ocrTO2.json && ocrTO2.json.message) || '');
      check('O12d 超时一次后队列恢复：再点一次仍快速返回「识别超时」（不是卡死/500）',
        !!ocrTO2.json && ocrTO2.json.code === 1001 && /识别超时/.test(msgTO2) && elTO2 < 15000,
        `code=${ocrTO2.json && ocrTO2.json.code} 耗时=${elTO2}ms`);
      const h3 = await rq3('GET', '/api/health');
      check('O12e 超时被杀的是子进程，服务本身仍健康', h3.status === 200, `http=${h3.status}`);
      // 队列等待也计入超时预算：同时点两份 → 第二个在队列里就超时（不再起第二个子进程）
      const upTO2 = await uploadReport(PORT3, 'cs_004', { checkup_type: 'standard', report_category: '其他' },
        'timeout-2.png', 'image/png', sample);
      const ridTO2 = upTO2.json && upTO2.json.data && upTO2.json.data.id;
      if (ridTO2) {
        const [q1, q2] = await Promise.all([
          rq3('POST', `/api/v1/checkups/reports/${ridTO}/ocr`),
          rq3('POST', `/api/v1/checkups/reports/${ridTO2}/ocr`),
        ]);
        const qm1 = String((q1.json && q1.json.message) || '');
        const qm2 = String((q2.json && q2.json.message) || '');
        check('O12f 同时点两份（超时 40ms）：两份都回「识别超时」，排队那份不再白起子进程',
          !!q1.json && q1.json.code === 1001 && /识别超时/.test(qm1)
          && !!q2.json && q2.json.code === 1001 && /识别超时/.test(qm2)
          && srv3.log.indexOf('排队超时') !== -1,
          `msg1=${qm1} msg2=${qm2} 日志含排队超时=${srv3.log.indexOf('排队超时') !== -1}`);
      }
    }
    srv3.stop();
  } catch (e) {
    check('O12 超时路径验证执行', false, '异常: ' + e.message);
  }

  // =================== O14 解码守卫（>30MB / 假图 / 超大分辨率）===================
  try {
    const eng = require(path.join(NODE_DIR, 'services/ocr-engine'));
    const big = path.join(T, 'too-big.png');
    fs.writeFileSync(big, Buffer.alloc(30 * 1024 * 1024 + 16));
    let msgBig = '';
    try { eng.decodeImage(big); } catch (e) { msgBig = e.message; }
    fs.rmSync(big, { force: true });
    check('O14 超过 30MB 的图片：解码前就拒绝「图片超过 30MB，无法识别」',
      /^图片超过 30MB/.test(msgBig), msgBig);
    const badFile = path.join(T, 'fake.png');
    fs.writeFileSync(badFile, Buffer.from('this is definitely not a png file'));
    let msgBad = '';
    try { eng.decodeImage(badFile); } catch (e) { msgBad = e.message; }
    check('O14b 内容损坏/改后缀的假 PNG：统一抛中文解码失败口径（不透出解码库英文内报错）',
      msgBad === '图片解码失败，请换一张图片或截图后重试', msgBad);

    // 分辨率炸弹：文件只有几十字节，文件头却声称 20000×20000（解码即 1.6GB RGBA）→ 不解码直接拒
    const fakePngHuge = path.join(T, 'huge-header.png');
    const sig = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
    const ihdr = Buffer.alloc(8 + 13 + 4);
    ihdr.writeUInt32BE(13, 0); ihdr.write('IHDR', 4, 'ascii');
    ihdr.writeUInt32BE(20000, 8); ihdr.writeUInt32BE(20000, 12);
    ihdr[16] = 8; ihdr[17] = 2; // bit depth 8, RGB
    fs.writeFileSync(fakePngHuge, Buffer.concat([sig, ihdr]));
    let msgPngHuge = '';
    try { eng.decodeImage(fakePngHuge); } catch (e) { msgPngHuge = e.message; }
    check('O14c PNG 头部声称 20000×20000（>4000 万像素）→ 解码前拒绝「图片分辨率过大（20000×20000）…」',
      msgPngHuge === '图片分辨率过大（20000×20000），请压缩或裁剪后再识别', msgPngHuge);

    const fakeJpgHuge = path.join(T, 'huge-header.jpg');
    // SOI + SOF0（高 12000 / 宽 12000）+ EOI，仅头部
    const sof = Buffer.from([0xFF, 0xC0, 0x00, 0x0B, 0x08,
      (12000 >> 8) & 0xFF, 12000 & 0xFF, (12000 >> 8) & 0xFF, 12000 & 0xFF, 0x01, 0x01, 0x11, 0x00]);
    fs.writeFileSync(fakeJpgHuge, Buffer.concat([Buffer.from([0xFF, 0xD8]), sof, Buffer.from([0xFF, 0xD9])]));
    let msgJpgHuge = '';
    try { eng.decodeImage(fakeJpgHuge); } catch (e) { msgJpgHuge = e.message; }
    check('O14d JPEG SOF 声称 12000×12000（>4000 万像素）→ 解码前拒绝「图片分辨率过大（12000×12000）…」',
      msgJpgHuge === '图片分辨率过大（12000×12000），请压缩或裁剪后再识别', msgJpgHuge);

    // 同一张「头部像素超限」的假 PNG 走完整 HTTP 链路：上传口不拦（它不解码），OCR 路由把中文口径原样回给前端
    const upHuge = await uploadReport(PORT, 'cs_016', { checkup_type: 'standard', report_category: '其他' },
      'huge-header.png', 'image/png', Buffer.concat([sig, ihdr]));
    const ridHuge = upHuge.json && upHuge.json.data && upHuge.json.data.id;
    check('O14e 前置：头部像素超限的 PNG 可正常上传（上传口不做像素解码）',
      !!upHuge.json && upHuge.json.code === 0 && !!ridHuge, `code=${upHuge.json && upHuge.json.code}`);
    if (ridHuge) {
      const ocrH = await rq('POST', `/api/v1/checkups/reports/${ridHuge}/ocr`);
      const msgH = String((ocrH.json && ocrH.json.message) || '');
      check('O14f 接口原样回「图片分辨率过大（20000×20000），请压缩或裁剪后再识别」（白名单放行新口径）',
        !!ocrH.json && ocrH.json.code === 1001 && msgH === '图片分辨率过大（20000×20000），请压缩或裁剪后再识别',
        `code=${ocrH.json && ocrH.json.code} msg=${msgH}`);
      const rowH = (await getReports('cs_016')).find((x) => x.id === ridHuge);
      check('O14g 分辨率超限记 ocr_status=failed、不写假文本',
        !!rowH && rowH.ocr_status === 'failed' && rowH.ocr_text === null,
        rowH ? `status=${rowH.ocr_status} text=${JSON.stringify(rowH.ocr_text)}` : 'N/A');
    }
  } catch (e) {
    check('O14 解码守卫检查执行', false, '异常: ' + e.message);
  }

  // =================== O15 空图（纯白、认不出字）：done 后能命中缓存 ===================
  try {
    const { PNG } = require(path.join(NODE_DIR, 'node_modules/pngjs'));
    const blankPng = new PNG({ width: 320, height: 200 });
    blankPng.data.fill(255); // 全白，没有任何字
    const blankBuf = PNG.sync.write(blankPng);
    const upBlank = await uploadReport(PORT, 'cs_014', { checkup_type: 'standard', report_category: '其他' },
      'blank-white.png', 'image/png', blankBuf);
    const ridBlank = upBlank.json && upBlank.json.data && upBlank.json.data.id;
    check('O15 前置：纯白空图上上传成功', !!upBlank.json && upBlank.json.code === 0 && !!ridBlank,
      `code=${upBlank.json && upBlank.json.code} size=${blankBuf.length}`);
    if (ridBlank) {
      const ocrBlank = await rq('POST', `/api/v1/checkups/reports/${ridBlank}/ocr`);
      const dB = ocrBlank.json && ocrBlank.json.data;
      check('O15b 纯白图识别：code:0、文本为空、lines=0（不是报错）',
        !!ocrBlank.json && ocrBlank.json.code === 0 && !!dB && dB.text === '' && Array.isArray(dB.lines) && dB.lines.length === 0,
        `code=${ocrBlank.json && ocrBlank.json.code} text=${JSON.stringify(dB && dB.text)} lines=${dB && dB.lines && dB.lines.length}`);
      const rowB = (await getReports('cs_014')).find((x) => x.id === ridBlank);
      check('O15c 空文本也落库：ocr_status=done、ocr_text=\'\'、ocr_at 有值',
        !!rowB && rowB.ocr_status === 'done' && rowB.ocr_text === '' && !!rowB.ocr_at,
        rowB ? `status=${rowB.ocr_status} text=${JSON.stringify(rowB.ocr_text)}` : 'N/A');
      const tB = Date.now();
      const ocrBlank2 = await rq('POST', `/api/v1/checkups/reports/${ridBlank}/ocr`);
      const elB = Date.now() - tB;
      const dB2 = ocrBlank2.json && ocrBlank2.json.data;
      check('O15d 空文本再点命中缓存（cached:true、不把空图每次都重跑 OCR）',
        !!ocrBlank2.json && ocrBlank2.json.code === 0 && !!dB2 && dB2.cached === true && dB2.text === '',
        `cached=${dB2 && dB2.cached} 耗时=${elB}ms`);
      const doneBlankLogs = srv.log.split('\n').filter((l) => l.indexOf(`报告 OCR 完成 ${ridBlank}`) !== -1);
      check('O15e 空图只真跑过一次 OCR（「报告 OCR 完成」日志恰好 1 条）',
        doneBlankLogs.length === 1, `出现 ${doneBlankLogs.length} 次`);
    }
  } catch (e) {
    check('O15 空图缓存验证执行', false, '异常: ' + e.message);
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
      && routeSrc.includes('mediaExec.runOcr(resolvedPath, { kind: meta.kind })')
      && routeSrc.includes('_ocrInflight')
      && routeSrc.includes("req.query.force === '1'")
      && routeSrc.includes("ocr_status = 'done'")
      && routeSrc.includes("meta.kind !== 'image' && meta.kind !== 'pdf'")
      && routeSrc.includes("'目前只支持图片或 PDF 记录单识别'")
      && routeSrc.includes('^PDF (?:超过|文件无法打开|文件为空|没有可识别的页面|页面渲染失败)')
      && routeSrc.includes('/^该 PDF/'),
      '逐项命中');
    check('O11b 路由不把内部错误原文/服务端路径回给客户端（失败口径走 _ocrUserMessage）',
      routeSrc.includes('function _ocrUserMessage') && routeSrc.includes("return '识别失败，请稍后重试'")
      && routeSrc.includes('logger.warn(\'checkup\', `POST /checkups/reports/:id/ocr error:'),
      '_ocrUserMessage 命中');

    const execSrc = rd('app/server/node/services/media-exec.js');
    check('O11c media-exec：runOcr 走一次性子进程 + 独立超时（PJ_MEDIA_OCR_TIMEOUT_MS）；超时预算含排队等待',
      execSrc.includes('async function runOcr') && execSrc.includes("op: 'ocr'")
      && execSrc.includes('PJ_MEDIA_OCR_TIMEOUT_MS') && /module\.exports\s*=\s*\{[^}]*runOcr/.test(execSrc)
      && execSrc.includes('排队超时') && execSrc.includes('timeoutMs - (Date.now() - t0)'),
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
    // 2026-12-25：确认弹窗「逐项勾选 → 写日常记录」。NCheckbox 必须在 naive-ui 的具名 import 里，
    // 漏了 Vue 会把 <n-checkbox> 当未知元素静默不渲染（真机浏览器实测抓到过，纯 build/tsc 不报错）。
    check('O11s 前端 OCR 确认弹窗：NCheckbox 已具名导入 + 勾选/改值/日期 + dailyRecordApi.upsert + 孕囊只发 size',
      /import\s*\{[^}]*\bNCheckbox\b[^}]*\}\s*from\s*'naive-ui'/.test(vueSrc)
      && /<n-checkbox\s+v-model:checked="item\.checked"/.test(vueSrc)
      && vueSrc.includes('showOcrRecordDialog') && vueSrc.includes('ocrFieldDrafts') && vueSrc.includes('ocrSacMeanHint')
      && vueSrc.includes('OCR_NUM_RANGES') && vueSrc.includes('dailyRecordApi.upsert')
      && /payload\.gestational_sac_size\s*=\s*size/.test(vueSrc)
      && !/payload\.gestational_sac\s*=/.test(vueSrc),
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

    // 备份恢复白名单：漏登记 ocr_* = 恢复一次备份识别结果永久丢（独立套件 verify_backup_schema_coverage 也会守）
    const exportSrc = rd('app/server/node/routes/export.js');
    const expColsM = exportSrc.match(/checkup_report:\s*\[([\s\S]*?)\]/);
    check('O11l 备份/恢复列白名单 TABLE_COLUMNS.checkup_report 含 ocr_text / ocr_status / ocr_at',
      !!expColsM && /'ocr_text'/.test(expColsM[1]) && /'ocr_status'/.test(expColsM[1]) && /'ocr_at'/.test(expColsM[1]),
      expColsM ? expColsM[1].replace(/\s+/g, ' ').trim().slice(0, 160) : 'N/A');

    // 前端竞态：慢请求回来时若用户已切到另一份报告/关了弹窗，不许把旧结果写进当前界面
    check('O11m 前端 recognizePreviewReport 有「仍停在同一份报告」守卫（防旧识别结果串到新报告）',
      vueSrc.includes('previewReport.value.id === report.id') && vueSrc.includes('if (isActive()) ocrLoading.value = false'),
      '命中');
    check('O11n 解码失败统一成中文口径 + 分辨率上限 4000 万像素（引擎预检、路由白名单放行两个新口径）',
      engineSrc.includes("'图片解码失败，请换一张图片或截图后重试'")
      && engineSrc.includes('MAX_PIXELS = 40000000')
      && /图片分辨率过大/.test(engineSrc)
      && routeSrc.includes('^暂不支持|^图片超过|^图片解码失败|^图片分辨率过大'),
      '命中');
    check('O11o 缓存判据是「done + 文本是字符串」而非「文本非空」（空图 done 后也能命中缓存）',
      routeSrc.includes("report.ocr_status === 'done' && typeof report.ocr_text === 'string'"),
      '命中');
    check('O11p 前端复制对局域网 http（非安全上下文）有 execCommand 兜底',
      vueSrc.includes("document.execCommand('copy')") && vueSrc.includes('window.isSecureContext'),
      '命中');
    check('O11q 前端打开上次识别失败的报告会提示可重试（ocr_status===\'failed\' 且无文本）',
      vueSrc.includes("report.ocr_status === 'failed' ? '上次识别没有成功"),
      '命中');
    check('O11r EXIF 扫描不会在第一段非 Exif APP1（XMP）就放弃（继续扫后续段）',
      /不是 Exif（例如 XMP）或没找到 Orientation/.test(engineSrc) && !/if \(marker === 0xe1\) \{[\s\S]{0,900}?return 1;\s*\}\s*if \(marker === 0xda/.test(engineSrc),
      '命中');

    // 2026-12-25：PDF 记录单识别（文字层 + 扫描页渲染 OCR）静态护栏
    const pdfSrc = rd('app/server/node/services/ocr-pdf.js');
    const pdfNetHits = (pdfSrc.match(/require\(['"](https?|node:https?|net|tls|axios|node-fetch)['"]\)|fetch\s*\(|XMLHttpRequest|WebSocket/g) || []);
    check('O11t PDF 服务：本地 pdfium WASM、文字层优先 + 扫描页渲染 OCR、零联网、不写死机器路径',
      pdfSrc.includes("require('@hyzyla/pdfium')") && pdfSrc.includes('PDFiumLibrary.init')
      && pdfSrc.includes('page.render(') && pdfSrc.includes('createRgbRecognizer')
      && pdfSrc.includes("engine: engineName") && pdfSrc.includes('DEFAULT_MAX_PAGES = 20')
      && pdfSrc.includes('DEFAULT_MAX_RENDER_PAGES = 5') && pdfSrc.includes('MAX_RENDER_PIXELS = 16 * 1024 * 1024')
      && pdfNetHits.length === 0 && !/[A-Za-z]:\\\\Users|\/Users\/|\/home\//.test(pdfSrc)
      && pdfSrc.includes("'该 PDF 已加密，请先解除密码后重试，或截图上传'")
      && pdfSrc.includes("'PDF 超过 30MB，无法识别'"),
      `netHits=${pdfNetHits.length}`);
    check('O11u 引擎/子进程/执行器统一走 recognizeDocument：.pdf 或 kind=pdf → ocr-pdf，图片仍走原 OCR',
      engineSrc.includes('async function recognizeDocument') && engineSrc.includes("require('./ocr-pdf').recognizePdf")
      && engineSrc.includes('async function createRgbRecognizer') && engineSrc.includes('async function recognizeRgbBatch')
      && childSrc.includes("engine.recognizeDocument(job.src, opts)") && childSrc.includes('engine: r.engine')
      && execSrc.includes("require('./ocr-engine').recognizeDocument(srcPath, options)")
      && /OCR_TIMEOUT_MS = _timeoutFromEnv\('PJ_MEDIA_OCR_TIMEOUT_MS', 240000\)/.test(execSrc),
      '命中');
    check('O11v 前端 PDF 入口已放开：OCR 面板/按钮不再排除 PDF，有 PDF 专用提示与更长的请求超时',
      !vueSrc.includes('!isPdfReport(previewReport)')
      && vueSrc.includes('正在识别 PDF，多页扫描件可能需要 1–3 分钟')
      && vueSrc.includes('请对照报告原件核对')
      && vueSrc.includes('PDF 数字版通常几秒完成')
      && /timeout:\s*260000/.test(tsSrc),
      '命中');
  } catch (e) {
    check('O11 源码静态检查执行', false, '异常: ' + e.message);
  }

  // =================== O16 手机同步隔离：OCR 字段只留在 NAS（检查报告同步的只是元数据）===================
  try {
    const pullUrl = `/api/v1/sync/pull?since=${encodeURIComponent('1970-01-01 00:00:00')}&tables=checkup_report&limit=500`;
    const pu = await rq('GET', pullUrl);
    const syncRows = (pu.json && pu.json.data && pu.json.data.tables && pu.json.data.tables.checkup_report) || [];
    const pr = syncRows.find((x) => x.id === rid1);
    check('O16 同步拉取仍下发 checkup_report 元数据（filename 等），但剥离 ocr_text / ocr_status / ocr_at',
      !!pu.json && pu.json.code === 0 && !!pr && typeof pr.filename === 'string'
      && !('ocr_text' in pr) && !('ocr_status' in pr) && !('ocr_at' in pr),
      pr ? `keys=${Object.keys(pr).join(',')}` : `code=${pu.json && pu.json.code} rows=${syncRows.length} msg=${pu.json && pu.json.message}`);
    if (pr) {
      const opId = 'ocr-sync-probe-' + Date.now();
      const push = await rq('POST', '/api/v1/sync/push', {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ops: [{
          op_id: opId, table: 'checkup_report', id: rid1, base_updated_at: pr.updated_at,
          data: { id: rid1, filename: pr.filename, ocr_text: 'FAKE-OCR', ocr_status: 'failed', ocr_at: '2000-01-01 00:00:00' },
        }] }),
      });
      const applied = (push.json && push.json.data && push.json.data.applied) || [];
      check('O16b 手机 push 夹带 ocr_* 字段不拒收（按服务器说了算忽略，同 updated_at/created_at）',
        !!push.json && push.json.code === 0 && applied.includes(opId),
        `code=${push.json && push.json.code} applied=${applied.length} msg=${push.json && push.json.message}`);
      const rowAfter = (await getReports('cs_009')).find((x) => x.id === rid1);
      check('O16c push 里的 ocr_text/ocr_status/ocr_at 被丢弃：识别结果原样保留（done + 原文）',
        !!rowAfter && rowAfter.ocr_status === 'done' && rowAfter.ocr_text === txt1,
        rowAfter ? `status=${rowAfter.ocr_status} 文本一致=${rowAfter.ocr_text === txt1}` : 'N/A');
    }
    const syncSrc = rd('app/server/node/services/sync.js');
    check('O16d 源码：NAS_ONLY_COLUMNS 登记 checkup_report 的 ocr_*，_applyUpsert 与 pull 两处都过滤',
      syncSrc.includes("NAS_ONLY_COLUMNS = { checkup_report: ['ocr_text', 'ocr_status', 'ocr_at'] }")
      && /_applyUpsert[\s\S]{0,300}NAS_ONLY_COLUMNS\[table\]/.test(syncSrc)
      && /NAS_ONLY_COLUMNS\[t\][\s\S]{0,400}delete c\[k\]/.test(syncSrc),
      '命中');
  } catch (e) {
    check('O16 同步隔离验证执行', false, '异常: ' + e.message);
  }

  // =================== O17 无参 POST 的 JSON body 兼容（2026-12-25 真机：点「识别文字」报请求体不是合法的 JSON）===================
  try {
    const ocrUrl = `/api/v1/checkups/reports/${rid1}/ocr`;
    const nullBody = await rq('POST', ocrUrl, {
      headers: { 'Content-Type': 'application/json', 'Content-Length': '4' },
      body: 'null',
    });
    const nd = nullBody.json && nullBody.json.data;
    check('O17 旧前端形态：POST /ocr 带 JSON `null` body（axios.post(url, null)）→ 200/code 0 命中缓存，不再 400',
      nullBody.status === 200 && !!nullBody.json && nullBody.json.code === 0
      && !!nd && nd.cached === true && nd.text === txt1,
      `http=${nullBody.status} code=${nullBody.json && nullBody.json.code} cached=${nd && nd.cached} msg=${nullBody.json && nullBody.json.message}`);
    const emptyBody = await rq('POST', ocrUrl, {
      headers: { 'Content-Type': 'application/json', 'Content-Length': '0' },
      body: '',
    });
    const ed = emptyBody.json && emptyBody.json.data;
    check('O17b 空体 + Content-Type: application/json（网关补 Content-Length:0 的形态）同样放行命中缓存',
      emptyBody.status === 200 && !!emptyBody.json && emptyBody.json.code === 0
      && !!ed && ed.cached === true && ed.text === txt1,
      `http=${emptyBody.status} code=${emptyBody.json && emptyBody.json.code} msg=${emptyBody.json && emptyBody.json.message}`);
    const objBody = await rq('POST', ocrUrl, {
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const od = objBody.json && objBody.json.data;
    check('O17c 新前端形态：POST /ocr 传 `{}` 正常命中缓存',
      objBody.status === 200 && !!objBody.json && objBody.json.code === 0 && !!od && od.cached === true,
      `http=${objBody.status} code=${objBody.json && objBody.json.code} msg=${objBody.json && objBody.json.message}`);
    const badBody = await rq('POST', ocrUrl, {
      headers: { 'Content-Type': 'application/json' },
      body: '{bad',
    });
    check('O17d 反例：同一路径畸形 JSON `{bad` 仍 400「请求体不是合法的 JSON」（只放行 null/空体）',
      badBody.status === 400 && !!badBody.json && badBody.json.code === 400
      && /请求体不是合法的 JSON/.test(String(badBody.json.message || '')),
      `http=${badBody.status} msg=${badBody.json && badBody.json.message}`);
    const tsSrc = rd('frontend/src/api/checkup.ts');
    const at = tsSrc.indexOf('ocrReport:');
    const call = at >= 0 ? tsSrc.slice(at, at + 600) : '';
    check('O17e 源码：前端 ocrReport 传 `{}` 而非 `null`；server.js 仅对 OCR 路径放行 null/空体',
      /\/ocr`, \{\}/.test(call) && !/\/ocr`, null/.test(call)
      && /_OCR_REPORT_POST_RE/.test(rd('app/server/node/server.js')),
      '命中');
  } catch (e) {
    check('O17 无参 POST JSON 兼容验证执行', false, '异常: ' + e.message);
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