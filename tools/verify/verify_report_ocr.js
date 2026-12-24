/**
 * 验证：记录单 OCR（NAS 本地识别、零上云）—— 2026-12-23
 *
 * 验证点（真 server + 真库 + 真 HTTP + 真 OCR 子进程）：
 *   O1  上传记录单图片 → 报告行自带 ocr_text/ocr_status/ocr_at 三列且初始为 NULL
 *   O2  首次 POST /checkups/reports/:id/ocr → 同步返回识别文本（产检记录单关键字段）
 *   O3  结果落库：GET reports 读回 ocr_status='done' / ocr_text / ocr_at
 *   O4  缓存：不带 force 再点一次直接回上次结果（cached:true，毫秒级、不再跑 OCR）
 *   O5  force=1 强制重跑 → cached:false，结果仍正确；重跑时原件已损坏 → 明确提示且不覆盖上一次好结果
 *   O6  不支持的图片格式（webp）→ 明确中文提示；ocr_status 记 failed、不写假文本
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
      check('O15d 空文本再点命中缓存（cached:true、毫秒级、不把空图每次都重跑 OCR）',
        !!ocrBlank2.json && ocrBlank2.json.code === 0 && !!dB2 && dB2.cached === true && dB2.text === '' && elB < 1500,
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