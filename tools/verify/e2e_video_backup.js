/**
 * 相册「视频」备份/恢复落点 e2e（2026-09-26 新增）
 *
 * 防的是什么（旧缺陷）：
 *   备份 POST /backup 把**所有** pregnancy_photo（含视频）都塞进 files/album/；
 *   恢复时 files/album/ → PHOTOS_DIR，但数据库里视频路径又被改写到 MEDIA_DIR。
 *   结果：恢复后文件在 photos/、记录指向 media/ —— 只能靠 media-backfill 的文件名自愈兜底。
 *   修复后：备份按 media_type 分流（图片→files/album、视频→files/media），恢复各归各位。
 *
 * 覆盖点：
 *   1. 视频上传落在 MEDIA_DIR、图片落在 PHOTOS_DIR（前置事实基线）
 *   2. 备份目录结构：视频进 files/media/、图片进 files/album/；data.json._file_map 对应分流
 *   3. 删掉文件 + 记录后恢复 → 视频真的回到 MEDIA_DIR 且记录路径指向它（不再依赖自愈）
 *   4. 向后兼容：**旧布局**备份（视频在 files/album/、_file_map.album）仍能恢复、不丢文件
 *   5. 检查报告（2026-12-09）：恢复后 checkup_report.file_path 必须落在
 *      PHOTOS_DIR/checkup_reports —— 与 copyDirFiles 的落点同目录，恢复完立刻可下载，
 *      不靠启动时的「路径自愈」兜底
 *
 * 用法：node e2e_video_backup.js
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-video-e2e');
const PORT = Number(process.env.PJ_TCP_PORT || 38491);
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
      res.on('end', () => { try { resolve({ status: res.statusCode, json: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, json: null, raw: data }); } });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

/** 手工拼 multipart/form-data（不引第三方依赖） */
function uploadMulti(fileName, mime, buf, fields) {
  const boundary = '----pjvid' + Math.random().toString(16).slice(2);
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
  if (cond) { pass++; console.log(`  [OK]   ${name}${extra ? '  ' + extra : ''}`); }
  else { fail++; console.log(`  [FAIL] ${name}${extra ? '  ← ' + extra : ''}`); }
}
const under = (p, dir) => !!p && path.resolve(p).startsWith(path.resolve(dir) + path.sep);

(async () => {
  const srvLog = [];
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env });
  child.stdout.on('data', (d) => srvLog.push(String(d)));
  child.stderr.on('data', (d) => srvLog.push(String(d)));

  for (let i = 0; i < 40; i++) {
    try { const h = await req('GET', '/api/health'); if (h.json && h.json.status === 'ok') break; } catch {}
    await sleep(500);
  }

  // 🔴 2026-12-07：/restore 改成了恢复码闸门（防误点），没设码一律 403。
  //    这里先设测试码，恢复 payload 带上它；不许绕过闸门来让套件变绿。
  const RESTORE_CODE = 'vtest1234';
  {
    const arm = await req('POST', '/api/v1/restore-code', { code: RESTORE_CODE });
    if (!(arm.json && arm.json.code === 0)) { console.error('设置恢复码失败:', arm.raw); process.exit(2); }
  }

  try {
    const p = await req('POST', '/api/v1/pregnancies', { last_period_date: '2026-01-01', baby_name: '视频备份测试' });
    const pid = p.json && p.json.data && p.json.data.id;
    if (!pid) throw new Error('建孕期失败: ' + JSON.stringify(p.json));

    console.log('\n########## 1. 上传一个「视频」和一个「图片」 ##########');
    // 内容是否为真 mp4/jpg 不重要：路由按 Content-Type 判定媒体类型，不校验magic bytes
    const vUp = await uploadMulti('movie.mp4', 'video/mp4', Buffer.from('FAKE_MP4_' + Date.now()), {
      pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-20', note: '视频',
    });
    const iUp = await uploadMulti('shot.jpg', 'image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xd9]), {
      pregnancy_id: pid, photo_type: 'milestone', photo_date: '2026-09-20', note: '图片',
    });
    const vRow = vUp.json && vUp.json.data;
    const iRow = iUp.json && iUp.json.data;
    check('视频上传成功且落在 MEDIA_DIR', !!vRow && vRow.media_type === 'video' && under(vRow.file_path, MEDIA_DIR),
      vRow ? vRow.file_path : JSON.stringify(vUp.json));
    check('图片上传成功且落在 PHOTOS_DIR', !!iRow && iRow.media_type !== 'video' && under(iRow.file_path, PHOTOS_DIR),
      iRow ? iRow.file_path : JSON.stringify(iUp.json));
    if (!vRow || !iRow) throw new Error('上传未返回记录');

    console.log('\n########## 2. 备份：检查视频/图片是否分流到不同子目录 ##########');
    const bk = await req('POST', '/api/v1/backup', { dir: AUTH_DIR });
    check('备份成功', bk.json && bk.json.code === 0, JSON.stringify(bk.json && bk.json.message));
    const bkDir = bk.json && bk.json.data && bk.json.data.dir;
    const vName = path.basename(vRow.file_path);
    const iName = path.basename(iRow.file_path);
    check('视频进了 files/media/', bkDir ? fs.existsSync(path.join(bkDir, 'files', 'media', vName)) : false,
      bkDir ? path.join(bkDir, 'files', 'media', vName) : 'no bkDir');
    check('图片进了 files/album/', bkDir ? fs.existsSync(path.join(bkDir, 'files', 'album', iName)) : false,
      bkDir ? path.join(bkDir, 'files', 'album', iName) : 'no bkDir');
    const dataJson = path.join(bkDir || '', 'data.json');
    const raw = fs.existsSync(dataJson) ? JSON.parse(fs.readFileSync(dataJson, 'utf-8')) : null;
    check('data.json 的 _file_map.media 记录了视频', !!(raw && raw._file_map && raw._file_map.media && raw._file_map.media[vRow.file_path]));
    check('data.json 的 _file_map.album 记录了图片', !!(raw && raw._file_map && raw._file_map.album && raw._file_map.album[iRow.file_path]));

    // 🔴 2026-12-08：视频封面在备份里必须跟视频同目录（files/media），否则恢复时
    //    files/album → PHOTOS_DIR 会把封面搬回 photos/、thumbnail_path 跟着漂。
    //    这条只断分流规则本身，不依赖本机有没有 ffmpeg（假 mp4 抽不出帧就不连锁断言）。
    const thumbBucketFor = require(path.join(NODE_DIR, 'routes/export'))._thumbBucketFor;
    check('视频封面归入 files/media（与视频同目录）', typeof thumbBucketFor === 'function' && thumbBucketFor({ media_type: 'video' }) === 'media');
    check('图片缩略图归入 files/album（与照片同目录）', typeof thumbBucketFor === 'function' && thumbBucketFor({ media_type: 'image' }) === 'album');

    // 🔴 2026-12-09 用户拍板「视频封面不用多帧择优」：现状就是 ffmpeg 抽一帧（-frames:v 1），
    //    不做「事后再多抽几帧挑最清楚的」——那要先在设备上确认 ffmpeg、还要人回头看图判断，
    //    成本远大于收益。这条钉住「仍是一帧」，防止有人以「更美观」为名悄悄改成多帧拼接。
    const posterSrc = fs.readFileSync(path.join(NODE_DIR, 'services/video-poster.js'), 'utf-8');
    check('抽帧仍是单帧（-frames:v 1）', /'-frames:v',\s*'1'/.test(posterSrc));
    check('没有多帧择优/帧混合（无 select= / tblend / merge）',
      !/select=/.test(posterSrc) && !/tblend/.test(posterSrc) && !/\bmergeFrames\b/.test(posterSrc));

    console.log('\n########## 3. 删掉记录与文件 → 恢复 → 视频必须回到 MEDIA_DIR ##########');
    await req('DELETE', `/api/v1/photos/${vRow.id}`);
    await req('DELETE', `/api/v1/photos/${iRow.id}`);
    check('删除后视频文件已不在磁盘', !fs.existsSync(vRow.file_path));
    check('删除后图片文件已不在磁盘', !fs.existsSync(iRow.file_path));

    const rl = await req('POST', '/api/v1/restore', { dir: bkDir, restore_code: RESTORE_CODE });
    check('恢复成功', rl.json && rl.json.code === 0, JSON.stringify(rl.json && rl.json.message));

    const list = await req('GET', `/api/v1/photos?pregnancy_id=${pid}`);
    const arr = (list.json && list.json.data && (list.json.data.items || list.json.data.list)) || (Array.isArray(list.json && list.json.data) ? list.json.data : []);
    const rv = arr.find((x) => x.media_type === 'video');
    const ri = arr.find((x) => x.media_type !== 'video');
    check('视频记录回来了', !!rv, JSON.stringify(arr.map((x) => x.media_type)));
    check('视频文件真的恢复到 MEDIA_DIR（不再靠自愈）', !!rv && under(rv.file_path, MEDIA_DIR) && fs.existsSync(rv.file_path),
      rv ? rv.file_path : 'no row');
    check('图片文件恢复到 PHOTOS_DIR', !!ri && under(ri.file_path, PHOTOS_DIR) && fs.existsSync(ri.file_path),
      ri ? ri.file_path : 'no row');
    // 封面若真的存在（本机有 ffmpeg 时才会抽帧），必须与视频同在 MEDIA_DIR，
    // 且不能在 PHOTOS_DIR 里再留一份 —— 那是「备份→恢复」重造路径漂移的直接证据。
    if (rv && rv.thumbnail_path && rv.thumbnail_path !== rv.file_path) {
      const thumbName = path.basename(rv.thumbnail_path);
      check('视频封面恢复到 MEDIA_DIR', under(rv.thumbnail_path, MEDIA_DIR) && fs.existsSync(rv.thumbnail_path), rv.thumbnail_path);
      check('PHOTOS_DIR 里没有重复的视频封面', !fs.existsSync(path.join(PHOTOS_DIR, thumbName)), thumbName);
    } else {
      console.log('  [SKIP] 本机未抽帧（无 ffmpeg/假 mp4），封面落点靠真机 + 分流规则断言覆盖');
      // 未抽帧时不许把 thumbnail_path 留成一个不存在的 `thumb_*.jpg`（见过真机 404）
      check('未抽帧时 thumbnail_path 回退到原文件', !!rv && rv.thumbnail_path === rv.file_path && fs.existsSync(rv.thumbnail_path),
        rv ? rv.thumbnail_path : 'no row');
    }

    console.log('\n########## 4. 向后兼容：旧布局备份（视频放在 files/album/）仍可恢复 ##########');
    const oldDir = path.join(AUTH_DIR, 'backup_OLD_LAYOUT');
    fs.mkdirSync(path.join(oldDir, 'files', 'album'), { recursive: true });
    const oldVName = 'old_video_' + Date.now() + '.mp4';
    fs.writeFileSync(path.join(oldDir, 'files', 'album', oldVName), Buffer.from('OLD_MP4'));
    // 造一条只有 pregnancy_photo 的备份（其余表不动，避免误清其它数据）
    const oldPid = pid;
    const oldVidId = 'oldvid_' + Date.now();
    const oldPath = path.join(MEDIA_DIR, '2026', '09', oldVName);
    const oldBackup = {
      version: '2.1.0', exported_at: new Date().toISOString(), app_name: 'pregnancyjournal',
      tables: { pregnancy_photo: [{ id: oldVidId, pregnancy_id: oldPid, photo_type: 'milestone', file_path: oldPath, thumbnail_path: oldPath, media_type: 'video', created_at: '2026-09-20', updated_at: '2026-09-20' }] },
      file_manifest: { total: 1, by_type: { album: 1 } },
      _file_map: { album: { [oldPath]: oldVName }, checkup_photos: {}, checkup_reports: {}, config: {} },
    };
    fs.writeFileSync(path.join(oldDir, 'data.json'), JSON.stringify(oldBackup, null, 2));

    const rl2 = await req('POST', '/api/v1/restore', { dir: oldDir, restore_code: RESTORE_CODE });
    check('旧布局备份恢复不报错', rl2.json && rl2.json.code === 0, JSON.stringify(rl2.json && rl2.json.message));
    const oldLanded = fs.existsSync(path.join(PHOTOS_DIR, oldVName)) || fs.existsSync(oldPath);
    check('旧布局的视频文件没有丢（落在 PHOTOS_DIR，可由自愈找回）', oldLanded,
      'photos=' + fs.existsSync(path.join(PHOTOS_DIR, oldVName)) + ' media=' + fs.existsSync(oldPath));

    console.log('\n########## 5. 检查报告：恢复后 file_path 必须与文件落点是同一处 ##########');
    // 🔴 2026-12-09 真机抓到：/restore 与 /restore-latest 都把 checkup_report.file_path
    //    重写成 PHOTOS_DIR/<basename>，而文件实际被复制到 PHOTOS_DIR/checkup_reports/<basename>
    //    —— 差一层目录 ⇒ 恢复后检查单下载 404，只能等下次启动被 media-backfill「路径自愈」。
    //    这条用例只断言「恢复完就能用」，判据是**库内路径 == 文件真实落点**，而不是某个写死的目录。
    // 🔴 2026-12-09 第二轮：恢复改成「同机原路径就是原位」（见 export.js restoreTargetFor），
    //    所以同一个文件恢复到哪儿由它自己原来的路径决定，这里收紧成**逐字相等 + 不许留第二份**：
    //    老行为会平铺一份到 PHOTOS_DIR/checkup_reports/（真机上正是那批孤儿副本的来源）。
    //    checkup_report 故意不声明外键（见 db.js 注释），所以这份最小备份只需一行。
    const ckDir = path.join(AUTH_DIR, 'backup_REPORT_LAYOUT');
    fs.mkdirSync(path.join(ckDir, 'files', 'checkup_reports'), { recursive: true });
    const ckName = 'rep_' + Date.now() + '.pdf';
    const ckBuf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<<>>\n%%EOF\n');
    fs.writeFileSync(path.join(ckDir, 'files', 'checkup_reports', ckName), ckBuf);
    // 备份时的「旧绝对路径」：真实上传落在 PHOTOS_DIR/checkups/<checkup_id>/reports/
    const ckOldAbs = path.join(PHOTOS_DIR, 'checkups', 'ck_e2e', 'reports', ckName);
    const ckId = 'rep_e2e_' + Date.now();
    fs.writeFileSync(path.join(ckDir, 'data.json'), JSON.stringify({
      version: '2.1.0', exported_at: new Date().toISOString(), app_name: 'pregnancyjournal',
      tables: {
        checkup_report: [{
          id: ckId, checkup_id: 'ck_e2e', checkup_type: 'ultrasound', filename: ckName,
          file_path: ckOldAbs, file_type: 'pdf', mime_type: 'application/pdf',
          file_size: ckBuf.length, report_category: 'B超', created_at: '2026-09-20',
        }],
      },
      file_manifest: { total: 1, by_type: { checkup_reports: 1 } },
      _file_map: { album: {}, media: {}, checkup_photos: {}, checkup_reports: { [ckOldAbs]: ckName }, config: {} },
    }, null, 2));
    check('前提：该报告文件当前不在磁盘（结论只可能来自这次恢复）', !fs.existsSync(ckOldAbs));

    const rl3 = await req('POST', '/api/v1/restore', { dir: ckDir, restore_code: RESTORE_CODE });
    check('含检查报告的备份恢复成功', rl3.json && rl3.json.code === 0, JSON.stringify(rl3.json && rl3.json.message));

    const repRes = await req('GET', '/api/v1/checkups/ck_e2e/reports');
    const repRow = ((repRes.json && repRes.json.data) || []).find((x) => x.id === ckId);
    const repPath = repRow && repRow.file_path;
    check('恢复后 file_path 指向真实存在的文件（不再靠重启自愈）',
      !!repPath && fs.existsSync(repPath), String(repPath));
    check('恢复后 file_path 逐字回到原路径（库内路径 == 文件真实落点）',
      !!repPath && repPath === ckOldAbs, `${repPath} vs ${ckOldAbs}`);
    check('恢复没在 PHOTOS_DIR 根或 checkup_reports/ 留下同内容副本',
      !fs.existsSync(path.join(PHOTOS_DIR, 'checkup_reports', ckName)) &&
      !fs.existsSync(path.join(PHOTOS_DIR, ckName)), ckName);
    const dl = await req('GET', `/api/v1/checkups/reports/${ckId}/download`);
    check('恢复后立刻能下载原件（200，不用重启）', dl.status === 200, 'status=' + dl.status);

    // /restore-latest 里有第二份「路径重写」实现（历史重复代码），必须同一口径。
    // 把这份备份的 mtime 推到未来，确保它就是 restore-latest 会选中的最新一份。
    const future = new Date(Date.now() + 120000);
    fs.utimesSync(ckDir, future, future);
    const rl4 = await req('POST', '/api/v1/restore-latest', { restore_code: RESTORE_CODE });
    const rl4Dir = String((rl4.json && rl4.json.data && rl4.json.data.backup_dir) || '');
    check('一键恢复选中这份报告备份并成功',
      !!(rl4.json && rl4.json.code === 0) && rl4Dir.includes('backup_REPORT_LAYOUT'), rl4Dir);
    const repRes2 = await req('GET', '/api/v1/checkups/ck_e2e/reports');
    const repRow2 = ((repRes2.json && repRes2.json.data) || []).find((x) => x.id === ckId);
    check('一键恢复后 file_path 同样逐字回到原路径且文件存在',
      !!repRow2 && repRow2.file_path === ckOldAbs && fs.existsSync(repRow2.file_path),
      String(repRow2 && repRow2.file_path));
  } catch (e) {
    fail++;
    console.log('\n[FATAL] ' + e.message);
    console.log(srvLog.join('').slice(-1500));
  }

  console.log(`\n================ 结果 ================\n总计 ${pass} 通过 / ${fail} 失败`);
  child.kill('SIGKILL');
  process.exit(fail === 0 ? 0 : 1);
})();
