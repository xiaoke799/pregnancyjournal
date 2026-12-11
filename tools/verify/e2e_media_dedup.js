/**
 * 上传内容去重 e2e（2026-12-10 新增）
 *
 * 防的是什么（真机实测的缺陷）：
 *   同一条 78 MB 视频被上传 5 次，`data/media` 下就是 5 份**逐字节相同**的文件，
 *   合计 390 MB、占 data 目录 99% —— 单份备份因此 380 MB，20G 盘写 4 份就到 99%。
 *   上传链路一直按 UUID 落盘，没有任何内容判定。
 *
 * 覆盖点（每一条都对应一种会"看着没问题、其实在膨胀"的形态）：
 *   1. 同一段视频传 3 次 → 3 条记录、盘上 1 份字节（记录数不变，不能吞记录）
 *   2. 同一张图传 2 次 → 2 条记录、盘上 1 份字节，且缩略图路径也复用
 *   3. 不同内容、同名文件 → **不许**误合并（两条各自独立的文件）
 *   4. 删掉其中一条共享记录 → 文件**必须留着**（否则别的记录变裂图），另一条仍能读取
 *   5. 删掉最后一条引用 → 文件才真正删除（不留孤儿）
 *   6. 删光后再传同一内容 → 索引自愈，重新落盘（不能拿死路径去复用）
 *
 * 用法：node e2e_media_dedup.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-media-dedup-e2e');
const PORT = Number(process.env.PJ_TCP_PORT || 38571);
const AUTH_DIR = path.join(T, 'authorized');
const PHOTOS_DIR = path.join(T, 'photos');
const MEDIA_DIR = path.join(T, 'media');

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(AUTH_DIR, { recursive: true });

const env = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR,
  MEDIA_DIR,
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
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* 二进制/非 JSON */ }
        resolve({ status: res.statusCode, json, raw: data });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function uploadMulti(fileName, mime, buf, fields) {
  const boundary = '----pjdedup' + Math.random().toString(16).slice(2);
  const parts = [];
  for (const [k, v] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
  }
  parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: ${mime}\r\n\r\n`));
  parts.push(buf);
  parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
  const body = Buffer.concat(parts);
    return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: '/api/v1/photos', method: 'POST',
      headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length },
    }, (res) => {
      let d = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (d += c));
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, json: null, raw: d }); } });
    });
    r.on('error', reject);
    r.write(body);
    r.end();
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log(`  [OK]   ${name}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ← ' + extra : ''}`); }
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

(async () => {
  const srvLog = [];
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env });
  child.stdout.on('data', (d) => srvLog.push(String(d)));
  child.stderr.on('data', (d) => srvLog.push(String(d)));
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) { /* gone */ } };
  process.on('exit', cleanup);

  let up = false;
  for (let i = 0; i < 60; i++) {
    try { const h = await req('GET', '/api/health'); if (h.json && h.json.status === 'ok') { up = true; break; } } catch (e) { /* 还没起 */ }
    await sleep(300);
  }
  if (!up) { console.error('服务未起来\n' + srvLog.join('').slice(-2000)); process.exit(2); }

  const VIDEO_BUF = Buffer.concat([Buffer.from('FAKE_MP4_HEADER'), crypto.randomBytes(2 * 1024 * 1024)]);
  const VIDEO_MD5 = crypto.createHash('sha256').update(VIDEO_BUF).digest('hex');
  const IMG_BUF = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), crypto.randomBytes(64 * 1024), Buffer.from([0xff, 0xd9])]);

  try {
    console.log('\n########## 0. 源码形态（防"被删掉"——行为套件只能证明现在对，这份证明接线还在） ##########');
    const photoSrc = fs.readFileSync(path.join(NODE_DIR, 'routes/photo.js'), 'utf8');
    const dedupSrc = fs.readFileSync(path.join(NODE_DIR, 'services/media-dedup.js'), 'utf8');
    check('上传路径调用了 adoptUploadedFile', /mediaDedup\.adoptUploadedFile\(/.test(photoSrc));
    check('删除路径先问 otherRefCount 再 unlink',
      photoSrc.indexOf('mediaDedup.otherRefCount(') > 0 &&
      photoSrc.indexOf('mediaDedup.otherRefCount(') < photoSrc.indexOf('fs.unlinkSync(photo.file_path)'));
    check('索引键是 sha256 + size（不许只用文件名/大小）', /PRIMARY KEY \(sha256, size\)/.test(dedupSrc));
    check('去重出错要 fail-open（优化不能把上传拖死）',
      /内容去重失败（按未去重继续上传）/.test(photoSrc) &&
      photoSrc.indexOf('内容去重失败（按未去重继续上传）') > photoSrc.indexOf('mediaDedup.adoptUploadedFile('));

    const p = await req('POST', '/api/v1/pregnancies', { last_period_date: '2026-01-01', baby_name: '去重测试' });
    const pid = p.json && p.json.data && p.json.data.id;
    if (!pid) throw new Error('建孕期失败: ' + JSON.stringify(p.json));

    console.log('\n########## 1. 同一段视频传 3 次 ##########');
    const vRows = [];
    for (let i = 0; i < 3; i++) {
      const r = await uploadMulti('movie.mp4', 'video/mp4', VIDEO_BUF, {
        pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-26', note: `第${i + 1}次`,
      });
      check(`第 ${i + 1} 次视频上传 code=0`, r.json && r.json.code === 0, JSON.stringify(r.json));
      if (r.json && r.json.data) vRows.push(r.json.data);
    }
    const vPaths = [...new Set(vRows.map((r) => r.file_path))];
    const mp4 = walk(MEDIA_DIR).filter((f) => /\.mp4$/i.test(f));
    check('3 条记录指向**同一个**文件路径', vPaths.length === 1 && vRows.length === 3, `paths=${vPaths.join('|')}`);
    check('盘上只有 1 份 mp4 字节', mp4.length === 1, `files=${mp4.length}`);
    if (mp4.length === 1) check('留存的字节与上传内容一致', sha(mp4[0]) === VIDEO_MD5);
    check('3 条记录都还能读到文件（复用后没变裂图）',
      (await Promise.all(vRows.map((r) => req('GET', `/api/v1/photos/${r.id}/file`)))).every((x) => x.status === 200));

    console.log('\n########## 2. 同一张图传 2 次 ##########');
    const i1 = await uploadMulti('shot.jpg', 'image/jpeg', IMG_BUF, { pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-26', note: '图1' });
    const i2 = await uploadMulti('shot.jpg', 'image/jpeg', IMG_BUF, { pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-26', note: '图2' });
    const iRow1 = i1.json && i1.json.data;
    const iRow2 = i2.json && i2.json.data;
    check('两次图片上传都 code=0', !!(iRow1 && iRow2 && i1.json.code === 0 && i2.json.code === 0));
    check('图片两条记录同路径', iRow1 && iRow2 && iRow1.file_path === iRow2.file_path, `${iRow1 && iRow1.file_path} | ${iRow2 && iRow2.file_path}`);
    const jpgs = walk(PHOTOS_DIR).filter((f) => /\.jpe?g$/i.test(f));
    check('盘上只有 1 份 jpg 字节', jpgs.length === 1, `files=${jpgs.length} → ${jpgs.map((x) => path.basename(x)).join(',')}`);

    console.log('\n########## 3. 不同内容同名文件：不许误合并 ##########');
    const d1 = await uploadMulti('shot.jpg', 'image/jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), crypto.randomBytes(64 * 1024)]), { pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-26', note: '不同内容' });
    const dRow = d1.json && d1.json.data;
    check('不同内容上传成功', !!(dRow && d1.json.code === 0));
    check('不同内容没有被合并到已有一份', dRow && iRow1 && dRow.file_path !== iRow1.file_path, `${dRow && dRow.file_path}`);
    check('不同内容占位后盘上是 2 份 jpg', walk(PHOTOS_DIR).filter((f) => /\.jpe?g$/i.test(f)).length === 2);

    console.log('\n########## 4. 删一条共享记录：文件必须留着 ##########');
    const del1 = await req('DELETE', `/api/v1/photos/${vRows[1].id}`);
    check('删掉共享的第 2 条成功', del1.json && del1.json.code === 0, JSON.stringify(del1.json));
    check('文件仍在盘上（没被连坐删掉）', mp4.length === 1 && fs.existsSync(mp4[0]));
    const stillRead = await req('GET', `/api/v1/photos/${vRows[0].id}/file`);
    check('剩下那条仍能读到文件', stillRead.status === 200);

    console.log('\n########## 5. 删掉最后一条引用：文件才真删 ##########');
    await req('DELETE', `/api/v1/photos/${vRows[0].id}`);
    await req('DELETE', `/api/v1/photos/${vRows[2].id}`);
    check('最后一条删完后文件已移除', !fs.existsSync(mp4[0]), mp4[0]);
    check('删完后 media 目录无残留 mp4', walk(MEDIA_DIR).filter((f) => /\.mp4$/i.test(f)).length === 0);

    console.log('\n########## 6. 删光后再传同一内容：索引自愈 ##########');
    const again = await uploadMulti('movie.mp4', 'video/mp4', VIDEO_BUF, { pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-26', note: '再来一次' });
    const againRow = again.json && again.json.data;
    check('重新上传成功', !!(againRow && again.json.code === 0));
    check('重新落盘（没复用一条已删除的死路径）', againRow && fs.existsSync(againRow.file_path), againRow && againRow.file_path);

    console.log('\n########## 7. 汇总 ##########');
    const all = await req('GET', `/api/v1/photos?pregnancy_id=${pid}`);
    const rows = (all.json && all.json.data) || [];
    const refs = new Set(rows.map((r) => r.file_path));
    const diskFiles = walk(PHOTOS_DIR).concat(walk(MEDIA_DIR));
    check('记录数符合预期（3 视频里删了 2、图 3 条）', rows.length === 4, `rows=${rows.length}`);
    check('盘上文件数 == 记录里的去重路径数（无孤儿）', diskFiles.length === refs.size, `disk=${diskFiles.length} refs=${refs.size}`);
  } catch (e) {
    fail++;
    console.error('异常：', e && e.message);
  } finally {
    cleanup();
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  if (fail) { console.log('服务端日志尾部：\n' + srvLog.join('').slice(-3000)); }
  process.exit(fail ? 1 : 0);
})();
