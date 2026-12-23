#!/usr/bin/env node
/**
 * P3-125 媒体与领域基础服务 8 模块边界加固套件
 *
 * 覆盖：
 *   A media-types.js：原型链键（.constructor 等）、非字符串 / 控制字符 / 超长路径、冻结映射
 *   B sync-tables.js：表清单 / 元数据冻结不可篡改、labelOf 非字符串、未知表名
 *   C heic.js：路径入参、opts null/数组、源目录/过大/空文件、目标目录/软链 fail-closed、
 *              已有普通缓存复用、同级原图只认普通文件
 *   D image-thumb.js：opts null/数组、maxSide/quality 非法回落与夹取、PNG/JPEG 尺寸探针、
 *                     原子临时文件清理、非字符串路径
 *   E video-poster.js：posterPathFor / makePoster 非法入参、opts null、脏参数回落、
 *                      ffmpeg 失败不留正式封面/临时文件、reason 清洗截断
 *   F media-exec.js：环境超时严格解析、结果归一、非法路径短路、_spawnJob 异常超时预算、
 *                   队列上限 / 输出上限常量、stats/_drain
 *   G media-worker-child.js（真实 spawn 子进程）：非法任务形状/op/src、超大 stdin 拒绝、
 *                     JSON 解析失败兜底、peak_mb 合法
 *   H dose-plan-service.js：parseWeekday 严格十进制、planTimes 非字符串/超长列表、
 *                           localDateOf 非字符串、isPlanDueOn 数组/字符串布尔/对象频率/孕周边界
 *
 * 支持 PJ_MD_* 环境变量指向改前副本做 Red Check；不写真实数据库，只调纯函数与临时目录。
 */
'use strict';

process.env.TZ = 'Asia/Shanghai';
process.env.APP_MODE = process.env.APP_MODE || 'dev';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const ENV = require('./_env');
const SERVER = ENV.SERVER_DIR;

function pick(envName, fileName) {
  const v = process.env[envName];
  return v ? path.resolve(process.cwd(), v) : path.join(SERVER, 'services', fileName);
}

const mediaTypes = require(pick('PJ_MD_MEDIATYPES', 'media-types.js'));
const syncTables = require(pick('PJ_MD_SYNCTABLES', 'sync-tables.js'));
const heic = require(pick('PJ_MD_HEIC', 'heic.js'));
const imageThumb = require(pick('PJ_MD_IMAGETHUMB', 'image-thumb.js'));
const videoPoster = require(pick('PJ_MD_VIDEOPOSTER', 'video-poster.js'));
const mediaExec = require(pick('PJ_MD_MEDIAEXEC', 'media-exec.js'));
const doseSvc = require(pick('PJ_MD_DOSE', 'dose-plan-service.js'));
const CHILD = pick('PJ_MD_CHILD', 'media-worker-child.js');

const T = path.join(os.tmpdir(), `pj-media-domain-hardening-${process.pid}`);
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

let pass = 0;
let fail = 0;
const failures = [];
function check(name, cond, extra) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    failures.push(name + (extra !== undefined ? ` ← ${extra}` : ''));
    console.log(`  ✗ ${name}${extra !== undefined ? ' ← ' + extra : ''}`);
  }
}
function safe(fn) {
  try { return { value: fn(), threw: false }; } catch (e) { return { threw: true, error: e }; }
}
const BAD_CTRL = /[\u0000-\u001f\u007f]/;

function runChild(input, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let c;
    try {
      c = spawn(process.execPath, [CHILD], { cwd: path.dirname(CHILD), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      return resolve({ spawnError: e.message });
    }
    let out = '';
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    const timer = setTimeout(() => { try { c.kill('SIGKILL'); } catch (e) { /* ignore */ } done({ timeout: true, out }); }, timeoutMs);
    timer.unref?.();
    c.stdout.setEncoding('utf8');
    c.stdout.on('data', (d) => { if (out.length < 4 * 1024 * 1024) out += d; });
    c.stderr.setEncoding('utf8');
    c.stderr.on('data', () => { /* ignore */ });
    c.on('error', (e) => { clearTimeout(timer); done({ spawnError: e.message }); });
    c.on('close', () => {
      clearTimeout(timer);
      const line = out.split('\n').reverse().find((l) => l.includes('__PJ_MEDIA_RESULT__'));
      if (!line) return done({ noResult: out.slice(-200) });
      try {
        const body = line.slice(line.indexOf('__PJ_MEDIA_RESULT__') + '__PJ_MEDIA_RESULT__'.length);
        return done({ result: JSON.parse(body) });
      } catch (e) {
        return done({ badJson: line.slice(-200) });
      }
    });
    c.stdin.on('error', () => { /* 子进程提前退出可能 EPIPE */ });
    c.stdin.end(input);
  });
}

(async () => {
  console.log('\n【A】media-types');
  check('A1 .jpg 映射不变且大小写不敏感', mediaTypes.mimeOf('a.jpg') === 'image/jpeg' && mediaTypes.mimeOf('A.JPEG') === 'image/jpeg');
  check('A2 .ts / .pdf / 无扩展名 / 未知扩展名', mediaTypes.mimeOf('a.ts') === 'video/mp2t' && mediaTypes.mimeOf('a.pdf') === 'application/pdf' && mediaTypes.mimeOf('noext') === null && mediaTypes.mimeOf('a.webp2') === null);
  check('A3 原型链键 .constructor 不返回函数', mediaTypes.mimeOf('photo.constructor') === null, String(mediaTypes.mimeOf('photo.constructor')));
  check('A4 原型链键 .toString / .valueOf 不返回函数', mediaTypes.mimeOf('a.toString') === null && mediaTypes.mimeOf('a.valueOf') === null);
  check('A5 非字符串入参返回 null 不抛错', mediaTypes.mimeOf(null) === null && mediaTypes.mimeOf(123) === null && mediaTypes.mimeOf({}) === null && mediaTypes.mimeOf(['a.jpg']) === null);
  check('A6 控制字符 / 超长路径返回 null', mediaTypes.mimeOf('a.jpg\u0000') === null && mediaTypes.mimeOf('x'.repeat(5000) + '.jpg') === null);
  check('A7 超长扩展名（>16）返回 null', mediaTypes.mimeOf('a.' + 'j'.repeat(32)) === null);
  check('A8 MIME_BY_EXT 无原型且冻结、条目不可改', Object.getPrototypeOf(mediaTypes.MIME_BY_EXT) === null && Object.isFrozen(mediaTypes.MIME_BY_EXT));
  const mtMutation = safe(() => { mediaTypes.MIME_BY_EXT['.jpg'] = 'text/html'; });
  check('A9 运行期改写映射无效（严格模式抛错/静默失败都不改值）', mediaTypes.mimeOf('a.jpg') === 'image/jpeg', mtMutation.error ? mtMutation.error.message : 'ok');

  console.log('\n【B】sync-tables');
  check('B1 labelOf 已知表返回中文', syncTables.labelOf('pregnancy') === '孕期' && syncTables.labelOf('checkup_report') === '检查报告');
  check('B2 labelOf 未知表原样返回', syncTables.labelOf('custom_unknown') === 'custom_unknown');
  check('B3 labelOf 非字符串返回空串', syncTables.labelOf(123) === '' && syncTables.labelOf(null) === '' && syncTables.labelOf({}) === '');
  check('B4 TABLES 与每条元数据冻结', Object.isFrozen(syncTables.TABLES) && Object.isFrozen(syncTables.TABLES.pregnancy) && Object.isFrozen(syncTables.TABLES.checkup_report));
  const stAdd = safe(() => { syncTables.TABLES.device = { mode: 'upsert', label: '设备' }; });
  const stMode = safe(() => { syncTables.TABLES.contraction.mode = 'upsert'; });
  check('B5 运行期不能往白名单塞凭据表 / 改模式', !('device' in syncTables.TABLES) && syncTables.TABLES.contraction.mode === 'append', stAdd.error ? 'threw' : 'silent');
  check('B6 upsert/append 表清单非空且互斥', syncTables.upsertTables().length > 0 && syncTables.appendTables().length > 0 && syncTables.upsertTables().every((t) => syncTables.TABLES[t].mode === 'upsert') && syncTables.appendTables().every((t) => syncTables.TABLES[t].mode === 'append'));

  console.log('\n【C】heic');
  check('C1 displayPathFor 合法路径换 .jpg', heic.displayPathFor('/data/a.HEIC') === '/data/a.jpg' && heic.displayPathFor('/data/noext') === '/data/noext.jpg');
  check('C2 displayPathFor 非字符串 / 控制字符返回空串', heic.displayPathFor(null) === '' && heic.displayPathFor(123) === '' && heic.displayPathFor({}) === '' && heic.displayPathFor('/a\u0000.heic') === '');
  check('C3 isHeicFile 只认原始字符串', heic.isHeicFile('a.heic') && heic.isHeicFile('A.HEIF') && !heic.isHeicFile(new String('a.heic')) && !heic.isHeicFile(null) && !heic.isHeicFile(123));
  const badHeic = path.join(T, 'bad.heic');
  fs.writeFileSync(badHeic, Buffer.from('not a real heic'));
  const rNullOpts = await heic.convertToJpeg(badHeic, null).catch((e) => ({ threw: e.message }));
  check('C4 convertToJpeg(src, null) 不抛错并返回 ok:false', rNullOpts && rNullOpts.ok === false && !rNullOpts.threw, JSON.stringify(rNullOpts).slice(0, 120));
  const rArrOpts = await heic.convertToJpeg(badHeic, []).catch((e) => ({ threw: e.message }));
  check('C5 convertToJpeg(src, []) 不抛错', rArrOpts && rArrOpts.ok === false && !rArrOpts.threw);
  const dirHeic = path.join(T, 'dir.heic');
  fs.mkdirSync(dirHeic);
  const rDir = await heic.convertToJpeg(dirHeic);
  check('C6 源路径是目录 → ok:false 且明确不是普通文件', rDir.ok === false && /普通文件/.test(rDir.error || ''), JSON.stringify(rDir));
  const emptyHeic = path.join(T, 'empty.heic');
  fs.writeFileSync(emptyHeic, '');
  const rEmpty = await heic.convertToJpeg(emptyHeic);
  check('C7 空源文件 → ok:false 文件为空', rEmpty.ok === false && /为空/.test(rEmpty.error || ''), JSON.stringify(rEmpty));
  let rHuge = { ok: null, error: 'no MAX_INPUT_BYTES export' };
  if (Number.isSafeInteger(heic.MAX_INPUT_BYTES) && heic.MAX_INPUT_BYTES > 0) {
    const hugeHeic = path.join(T, 'huge.heic');
    const hfd = fs.openSync(hugeHeic, 'w');
    fs.ftruncateSync(hfd, heic.MAX_INPUT_BYTES + 1);
    fs.closeSync(hfd);
    rHuge = await heic.convertToJpeg(hugeHeic);
  }
  check('C8 源文件超 MAX_INPUT_BYTES → ok:false 跳过转码', rHuge.ok === false && /过大/.test(rHuge.error || ''), JSON.stringify(rHuge));
  const destDirSrc = path.join(T, 'destdir.heic');
  fs.writeFileSync(destDirSrc, Buffer.from('x'));
  const destDir = path.join(T, 'destdir.jpg');
  fs.mkdirSync(destDir);
  const rDestDir = await heic.convertToJpeg(destDirSrc);
  check('C9 目标同名路径是目录 → fail-closed 不返回缓存', rDestDir.ok === false && /目标路径/.test(rDestDir.error || '') && fs.statSync(destDir).isDirectory(), JSON.stringify(rDestDir));
  const cacheSrc = path.join(T, 'cached.heic');
  fs.writeFileSync(cacheSrc, Buffer.from('x'));
  const cacheDst = path.join(T, 'cached.jpg');
  fs.writeFileSync(cacheDst, Buffer.from('cached-content'));
  const rCached = await heic.convertToJpeg(cacheSrc);
  check('C10 已有普通同名 jpg → 幂等复用 cached:true 且不改内容', rCached.ok === true && rCached.cached === true && fs.readFileSync(cacheDst, 'utf8') === 'cached-content', JSON.stringify(rCached));
  const sibSrc = path.join(T, 'sib.jpg');
  fs.writeFileSync(sibSrc, Buffer.from('x'));
  fs.writeFileSync(path.join(T, 'sib.heic'), Buffer.from('x'));
  fs.mkdirSync(path.join(T, 'sib.heif'));
  const sibs = heic.siblingOriginals(sibSrc);
  check('C11 siblingOriginals 只收普通文件、不把目录当原图', sibs.length === 1 && path.basename(sibs[0]) === 'sib.heic', JSON.stringify(sibs));
  check('C12 siblingOriginals 非字符串 / 空返回空数组', Array.isArray(heic.siblingOriginals(null)) && heic.siblingOriginals(null).length === 0 && heic.siblingOriginals(123).length === 0);

  console.log('\n【D】image-thumb');
  check('D1 thumbPathFor 合法路径生成 _thumb.jpg', imageThumb.thumbPathFor('/a/b.jpg') === '/a/b_thumb.jpg' && imageThumb.thumbPathFor('/a/b.PNG') === '/a/b_thumb.jpg');
  check('D2 thumbPathFor 非字符串 / 控制字符返回空串', imageThumb.thumbPathFor(null) === '' && imageThumb.thumbPathFor(123) === '' && imageThumb.thumbPathFor('/a\u0000.jpg') === '');
  check('D3 canGenerate 仅 JPEG/PNG 且拒绝非字符串', imageThumb.canGenerate('a.jpg') && imageThumb.canGenerate('a.PNG') && !imageThumb.canGenerate('a.webp') && !imageThumb.canGenerate(123) && !imageThumb.canGenerate(null));
  const PNG = require(path.join(SERVER, 'node_modules/pngjs')).PNG;
  const pngPath = path.join(T, 'big.png');
  const p = new PNG({ width: 800, height: 400 });
  for (let i = 0; i < p.data.length; i += 4) { p.data[i] = 20; p.data[i + 1] = 180; p.data[i + 2] = 90; p.data[i + 3] = 255; }
  fs.writeFileSync(pngPath, PNG.sync.write(p));
  const nNullOpts = safe(() => imageThumb.makeThumbnail(pngPath, null));
  check('D4 makeThumbnail(src, null) 不抛错并按默认参数生成', !nNullOpts.threw && !!nNullOpts.value && fs.existsSync(nNullOpts.value), nNullOpts.error ? nNullOpts.error.message : String(nNullOpts.value));
  const jpegLib = require(path.join(SERVER, 'node_modules/jpeg-js'));
  if (nNullOpts.value) {
    const d = jpegLib.decode(fs.readFileSync(nNullOpts.value), { useTArray: true });
    check('D5 默认 maxSide=640 → 800x400 缩成 640x320', d.width === 640 && d.height === 320, `${d.width}x${d.height}`);
  } else { check('D5 默认 maxSide=640 → 800x400 缩成 640x320', false, '未生成'); }
  const nNan = safe(() => imageThumb.makeThumbnail(pngPath, { maxSide: NaN, quality: NaN }));
  check('D6 maxSide/quality 为 NaN → 回落默认并成功生成', !nNan.threw && !!nNan.value && fs.existsSync(nNan.value), nNan.error ? nNan.error.message : String(nNan.value));
  const nSmall = safe(() => imageThumb.makeThumbnail(pngPath, { maxSide: 1, quality: 0 }));
  let nSmallDim = null;
  if (nSmall.value) {
    const d = jpegLib.decode(fs.readFileSync(nSmall.value), { useTArray: true });
    nSmallDim = Math.max(d.width, d.height);
  }
  check('D7 maxSide 低于下限夹到 16、quality 夹到 1', !nSmall.threw && nSmall.value && nSmallDim === 16, `maxSide=${nSmallDim}`);
  const nArr = safe(() => imageThumb.makeThumbnail(pngPath, []));
  check('D8 opts 为数组不抛错', !nArr.threw && !!nArr.value);
  check('D9 PNG / JPEG 尺寸探针导出且能读尺寸', typeof imageThumb._pngDimensions === 'function' && typeof imageThumb._jpegDimensions === 'function' && (() => { const b = Buffer.alloc(24); b[0] = 0x89; b[1] = 0x50; b[2] = 0x4e; b[3] = 0x47; b.writeUInt32BE(10000, 16); b.writeUInt32BE(10000, 20); const d = imageThumb._pngDimensions(b); return d && d.w === 10000 && d.h === 10000; })());
  const blockPng = path.join(T, 'blocked.png');
  fs.copyFileSync(pngPath, blockPng);
  fs.mkdirSync(path.join(T, 'blocked_thumb.jpg'));
  const nBlocked = safe(() => imageThumb.makeThumbnail(blockPng));
  const leftoverTmp = fs.readdirSync(T).filter((n) => n.startsWith('blocked_thumb.jpg.tmp-'));
  check('D10 目标路径被目录占用 → 返回 null 且清理临时文件不留半成品', !nBlocked.threw && nBlocked.value === null && leftoverTmp.length === 0, JSON.stringify(leftoverTmp));
  const nDir = imageThumb.makeThumbnail(T);
  check('D11 源路径是目录 → 返回 null', nDir === null);
  check('D12 常量导出 MAX_PIXELS=40000000', imageThumb.MAX_PIXELS === 40000000);

  console.log('\n【E】video-poster');
  const pNullPath = safe(() => videoPoster.posterPathFor(null));
  check('E1 posterPathFor(null) 返回空串不抛错', !pNullPath.threw && pNullPath.value === '');
  const pObjPath = safe(() => videoPoster.posterPathFor(123));
  check('E2 posterPathFor(123) 返回空串不抛错', !pObjPath.threw && pObjPath.value === '');
  check('E3 posterPathFor 正常视频命名 poster_<base>.jpg', videoPoster.posterPathFor('/a/b/c.mov').endsWith(path.join('poster_c.jpg')));
  const fakeVid = path.join(T, 'fake.mp4');
  fs.writeFileSync(fakeVid, 'not a video');
  const eNullOpts = safe(() => videoPoster.makePoster(fakeVid, null));
  check('E4 makePoster(video, null) 不抛错且返回对象', !eNullOpts.threw && eNullOpts.value && typeof eNullOpts.value.ok === 'boolean');
  const eBadInput = safe(() => videoPoster.makePoster(null, null));
  check('E5 makePoster(null, null) → ok:false', !eBadInput.threw && eBadInput.value.ok === false);
  const eDir = safe(() => videoPoster.makePoster(T));
  check('E6 makePoster(目录) → ok:false', !eDir.threw && eDir.value.ok === false);
  const eNoFf = videoPoster.makePoster(fakeVid, { bin: path.join(T, 'no-such-ffmpeg'), seekSeconds: NaN, maxSide: -5, quality: 1e9 });
  check('E7 无 ffmpeg + 脏参数 → ok:false 且 reason 非空', eNoFf.ok === false && typeof eNoFf.reason === 'string' && eNoFf.reason.length > 0, JSON.stringify(eNoFf));
  const tmpLeft = fs.readdirSync(T).filter((n) => n.startsWith('.poster_tmp_') || n === 'poster_fake.jpg');
  check('E8 失败后既无正式封面也无临时文件残留', tmpLeft.length === 0, JSON.stringify(tmpLeft));
  const safeReason = typeof videoPoster._safeReason === 'function' ? videoPoster._safeReason : null;
  const cleaned = safeReason ? safeReason('a\u0000b\nc' + 'x'.repeat(500)) : null;
  check('E9 _safeReason 清洗控制字符并截 300 码点', typeof cleaned === 'string' && !BAD_CTRL.test(cleaned) && Array.from(cleaned).length <= 300 && cleaned.length > 0, JSON.stringify(cleaned && cleaned.slice(0, 40)));

  console.log('\n【F】media-exec');
  const envName = 'PJ_MD_TEST_TIMEOUT';
  const savedEnv = process.env[envName];
  const tf = mediaExec._timeoutFromEnv;
  const testTf = (raw, fallback) => {
    if (typeof tf !== 'function') return null;
    if (raw === undefined) delete process.env[envName]; else process.env[envName] = raw;
    return tf(envName, fallback);
  };
  check('F1 _timeoutFromEnv 导出且合法正整数生效', typeof tf === 'function' && testTf('40', 90000) === 40 && testTf(' 120 ', 90000) === 120);
  check('F2 非数字 / 0 / 负数 / 科学计数 / 超上限回落默认', testTf('abc', 90000) === 90000 && testTf('0', 90000) === 90000 && testTf('-5', 90000) === 90000 && testTf('1e2', 90000) === 90000 && testTf('3600001', 90000) === 90000);
  check('F3 空值 / 未设置回落默认', testTf('', 12345) === 12345 && testTf(undefined, 12345) === 12345);
  if (savedEnv === undefined) delete process.env[envName]; else process.env[envName] = savedEnv;
  check('F4 超时常量均为正安全整数', [mediaExec.THUMB_TIMEOUT_MS, mediaExec.HEIC_TIMEOUT_MS, mediaExec.OCR_TIMEOUT_MS].every((n) => Number.isSafeInteger(n) && n > 0));
  check('F5 输出上限 / 队列上限常量为设计值', mediaExec.MAX_STDOUT_CHARS === 2 * 1024 * 1024 && mediaExec.MAX_QUEUE_DEPTH === 64);
  const normBad = [null, [], 'x', 42].map((v) => typeof mediaExec._normalizeResult === 'function' ? mediaExec._normalizeResult(v) : null);
  check('F6 _normalizeResult 对 null/数组/标量返回 ok:false + reason', normBad.every((r) => r && r.ok === false && typeof r.reason === 'string' && r.reason.length > 0), JSON.stringify(normBad));
  const normDirty = typeof mediaExec._normalizeResult === 'function' ? mediaExec._normalizeResult({ ok: true, reason: 'a\u0000b\nc', error: 'e\u0007f', peak_mb: 12 }) : null;
  check('F7 _normalizeResult 清洗 reason/error 控制字符、ok 严格布尔', normDirty && normDirty.ok === true && normDirty.reason === 'a b c' && normDirty.error === 'e f');
  const rHeicBad = await mediaExec.convertHeic(123);
  check('F8 convertHeic 非字符串路径直接返回 ok:false（无效的文件路径）', rHeicBad && rHeicBad.ok === false && /无效/.test(rHeicBad.error || ''), JSON.stringify(rHeicBad));
  const rOcrBad = await mediaExec.runOcr(null);
  check('F9 runOcr 非法路径直接返回 ok:false（无效的文件路径）', rOcrBad && rOcrBad.ok === false && /无效/.test(rOcrBad.reason || ''), JSON.stringify(rOcrBad));
  const rThumbBad = await mediaExec.makeThumbnail({});
  check('F10 makeThumbnail 非法路径返回 null', rThumbBad === null);
  const t0 = Date.now();
  const rSpawn = typeof mediaExec._spawnJob === 'function'
    ? await mediaExec._spawnJob({ op: 'unknown-op' }, NaN)
    : { ok: null, error: 'no _spawnJob export' };
  const elapsed = Date.now() - t0;
  check('F11 _spawnJob 超时 NaN 时回落预算、子进程正常返回未知任务且不误判超时', rSpawn && rSpawn.ok === false && elapsed < 5000 && !rSpawn.timeout && /未知任务/.test((rSpawn.error || rSpawn.reason || '')), `elapsed=${elapsed}ms ${JSON.stringify(rSpawn).slice(0, 120)}`);
  mediaExec._resetStats();
  const st0 = mediaExec.stats();
  check('F12 stats / _resetStats / _drain 形状稳定', st0 && typeof st0.runs === 'number' && typeof st0.queue === 'number' && typeof mediaExec._drain === 'function');
  await mediaExec._drain();

  console.log('\n【G】media-worker-child（真实子进程）');
  const g1 = await runChild(JSON.stringify({ op: 123 }));
  check('G1 op 非字符串 → ok:false error 恰为「未知任务」', g1.result && g1.result.ok === false && g1.result.error === '未知任务', JSON.stringify(g1).slice(0, 160));
  const g2 = await runChild('null');
  check('G2 任务为 null → ok:false 任务格式无效', g2.result && g2.result.ok === false && /任务格式无效/.test(g2.result.error || ''), JSON.stringify(g2).slice(0, 160));
  const g3 = await runChild(JSON.stringify({ op: 'unknown-op' }));
  check('G3 未知 op → ok:false error 含「未知任务」且 peak_mb 为合法非负数', g3.result && g3.result.ok === false && /未知任务/.test(g3.result.error || '') && Number.isFinite(g3.result.peak_mb) && g3.result.peak_mb >= 0, JSON.stringify(g3).slice(0, 160));
  const g4 = await runChild(JSON.stringify({ op: 'thumb', src: 123 }));
  check('G4 thumb 非字符串 src → error 无效的文件路径', g4.result && g4.result.ok === false && /无效的文件路径/.test(g4.result.error || ''), JSON.stringify(g4).slice(0, 160));
  const g5 = await runChild(JSON.stringify({ op: 'heic', src: null }));
  check('G5 heic null src → error 无效的文件路径', g5.result && g5.result.ok === false && /无效的文件路径/.test(g5.result.error || ''), JSON.stringify(g5).slice(0, 160));
  const g6 = await runChild('{bad json');
  check('G6 非法 JSON → ok:false error 字符串且无控制字符', g6.result && g6.result.ok === false && typeof g6.result.error === 'string' && !BAD_CTRL.test(g6.result.error), JSON.stringify(g6).slice(0, 160));
  const g7 = await runChild(JSON.stringify({ op: 'thumb', pad: 'x'.repeat(1024 * 1024 + 128) }));
  check('G7 stdin 超 1MB 上限 → ok:false 含「上限」', g7.result && g7.result.ok === false && /上限/.test(g7.result.error || ''), JSON.stringify(g7).slice(0, 160));
  const g8 = await runChild(JSON.stringify({ op: 'thumb', src: path.join(T, 'nope.jpg') }));
  check('G8 不存在的 jpg → ok:false path:null 且不抛错', g8.result && g8.result.ok === false && g8.result.path === null, JSON.stringify(g8).slice(0, 160));

  console.log('\n【H】dose-plan-service');
  const BASE = { kind: 'supplement', name: 'x', frequency: 'daily', weekdays: '[]', start_date: null, end_date: null, created_at: '2026-09-30 01:00:00', is_enabled: 1 };
  check('H1 parseWeekday 仍接受 1..7 与纯数字串', doseSvc.parseWeekday(1) === 1 && doseSvc.parseWeekday(7) === 7 && doseSvc.parseWeekday('7') === 7 && doseSvc.parseWeekday(' 3 ') === 3);
  check('H2 parseWeekday 拒绝 0x2 / 1e0 / +1 / 2.0 / 空串 / 布尔', doseSvc.parseWeekday('0x2') === null && doseSvc.parseWeekday('1e0') === null && doseSvc.parseWeekday('+1') === null && doseSvc.parseWeekday('2.0') === null && doseSvc.parseWeekday('') === null && doseSvc.parseWeekday(true) === null);
  const evilTimes = [{ toString() { throw new Error('boom'); } }, ['08:00'], 123, null, '09:00', ' 20:00 '];
  const pt = safe(() => doseSvc.planTimes({ reminder_times: evilTimes }));
  check('H3 planTimes 不调用对象 toString、只收字符串并 trim', !pt.threw && pt.value.join(',') === '09:00,20:00', pt.error ? pt.error.message : JSON.stringify(pt.value));
  const manyTimes = Array.from({ length: 65 }, (_, i) => `${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}`);
  const ptMany = doseSvc.planTimes({ reminder_times: manyTimes });
  check('H4 planTimes 数组超过 64 项 → 回落默认 08:00', ptMany.length === 1 && ptMany[0] === '08:00', JSON.stringify(ptMany.slice(0, 3)));
  const ptBad = doseSvc.planTimes({ reminder_times: '{坏值' });
  check('H5 planTimes 非法 JSON 回落默认', ptBad.length === 1 && ptBad[0] === '08:00');
  const h6 = safe(() => [doseSvc.localDateOf(123), doseSvc.localDateOf(['2026-09-30']), doseSvc.localDateOf({}), doseSvc.localDateOf(null)]);
  check('H6 localDateOf 非字符串入参返回空串', !h6.threw && h6.value.every((v) => v === ''), h6.error ? h6.error.message : JSON.stringify(h6.value));
  check('H7 localDateOf 合法字符串行为不变', doseSvc.localDateOf('2026-09-29 23:37:00') === '2026-09-30' && doseSvc.localDateOf('2026-09-30') === '2026-09-30' && doseSvc.localDateOf('2026-02-30') === '');
  check('H8 isPlanDueOn 数组 / 非对象返回 false', doseSvc.isPlanDueOn([], '2026-09-30', 20) === false && doseSvc.isPlanDueOn('x', '2026-09-30', 20) === false && doseSvc.isPlanDueOn(null, '2026-09-30', 20) === false);
  check('H9 is_enabled 字符串 true/false / 2 不再冒充启用', doseSvc.isPlanDueOn({ ...BASE, is_enabled: 'true' }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, is_enabled: 'false' }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, is_enabled: 2 }, '2026-09-30', 20) === false);
  check('H10 is_enabled 1 / "1" / true / undefined 仍启用', doseSvc.isPlanDueOn(BASE, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, is_enabled: '1' }, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, is_enabled: true }, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, is_enabled: undefined }, '2026-09-30', 20) === true);
  check('H11 frequency 为数组 / 对象不冒充 daily', doseSvc.isPlanDueOn({ ...BASE, frequency: ['daily'] }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, frequency: { toString: () => 'daily' } }, '2026-09-30', 20) === false);
  check('H12 空 / null frequency 仍按默认 daily', doseSvc.isPlanDueOn({ ...BASE, frequency: '' }, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, frequency: null }, '2026-09-30', 20) === true);
  check('H13 start_week 为 true / 0x10 / 1e1 / 数组 / 空白串判不 due', doseSvc.isPlanDueOn({ ...BASE, start_week: true }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, start_week: '0x10' }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, start_week: '1e1' }, '2026-09-30', 15) === false && doseSvc.isPlanDueOn({ ...BASE, start_week: [] }, '2026-09-30', 20) === false && doseSvc.isPlanDueOn({ ...BASE, start_week: '   ' }, '2026-09-30', 20) === false);
  check('H14 start_week / end_week 纯数字串仍生效', doseSvc.isPlanDueOn({ ...BASE, start_week: '20', end_week: '20' }, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, start_week: '20' }, '2026-09-30', 19) === false);
  check('H15 week 为字符串 / NaN / Infinity 返回 false；null/undefined 不校孕周', doseSvc.isPlanDueOn(BASE, '2026-09-30', '20') === false && doseSvc.isPlanDueOn(BASE, '2026-09-30', NaN) === false && doseSvc.isPlanDueOn(BASE, '2026-09-30', Infinity) === false && doseSvc.isPlanDueOn({ ...BASE, start_week: 99 }, '2026-09-30', null) === true && doseSvc.isPlanDueOn({ ...BASE, start_week: 99 }, '2026-09-30', undefined) === true);
  check('H16 weekdays 里的 0x2 不再被当周二', doseSvc.isPlanDueOn({ ...BASE, frequency: 'weekdays', weekdays: '["0x2"]' }, '2026-09-29', 20) === false && doseSvc.isPlanDueOn({ ...BASE, frequency: 'weekdays', weekdays: '[2]' }, '2026-09-29', 20) === true);
  check('H17 基础 daily/weekdays/interval2 口径未回退', doseSvc.isPlanDueOn(BASE, '2026-09-30', 20) === true && doseSvc.isPlanDueOn({ ...BASE, frequency: 'weekdays', weekdays: '[]' }, '2026-10-05', 20) === false && doseSvc.isPlanDueOn({ ...BASE, frequency: 'interval2', start_date: null, created_at: '2026-09-29 23:37:00' }, '2026-10-01', 20) === false);

  console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
  if (fail) { console.log('失败项：'); for (const f of failures) console.log('  - ' + f); }
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('FATAL', e && e.stack ? e.stack : e);
  try { fs.rmSync(T, { recursive: true, force: true }); } catch (_) { /* ignore */ }
  process.exit(1);
});