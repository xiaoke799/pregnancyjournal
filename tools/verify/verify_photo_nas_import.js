/**
 * 相册「从 NAS 导入」回归（2026-12-25 用户反馈：相册不能从 NAS 导入）
 *
 * 覆盖：
 *  B  目录浏览：虚拟根 / 授权目录 / 子目录 / 仅图片+视频 / 排除 PDF/TXT/隐藏文件
 *  S  安全：路径白名单、软链/junction 指向目录外、目录/空文件/TIFF/PDF/非法字段全部拒绝且不落库
 *  I  导入：JPEG 入库（元信息/标签/孕周/日期/缩略图）、HEIC 转 JPEG、视频走 MEDIA_DIR、
 *          相同内容去重复用同一文件、删除共享引用不误删、删除全部后文件清理
 *  F  前端静态：AlbumView 有「从 NAS 选择」入口/浏览器/多选/批量导入；photoApi 有 browseNas/importFromNas
 */
const path = require('path');
const fs = require('fs');
const http = require('http');
const ENV = require('./_env');

const TMP = path.join(ENV.TMP, 'photo_nas_import');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
const SHARE = path.join(TMP, 'share');
const OUTSIDE = path.join(TMP, 'outside');
fs.mkdirSync(SHARE, { recursive: true });
fs.mkdirSync(OUTSIDE, { recursive: true });
// 必须在 require 后端 config/db/route 之前把存储与授权目录指到临时目录
process.env.STORAGE_DIR = path.join(TMP, 'data');
process.env.DATA_DIR = path.join(TMP, 'data');
process.env.PHOTOS_DIR = path.join(TMP, 'data', 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'data', 'media');
process.env.THUMBNAILS_DIR = path.join(TMP, 'data', 'thumbnails');
process.env.DATABASE_PATH = path.join(TMP, 'data', 'test.db');
process.env.TRIM_DATA_SHARE_PATHS = SHARE;
process.env.TRIM_DATA_ACCESSIBLE_PATHS = '';
delete process.env.APP_MODE;
process.env.APP_MODE = 'dev';

const express = ENV.serverRequire('express');
const db = require(path.join(ENV.SERVER_DIR, 'db.js'));
const config = require(path.join(ENV.SERVER_DIR, 'config.js'));
const photoRouter = require(path.join(ENV.SERVER_DIR, 'routes', 'photo.js'));

let PASS = 0, FAIL = 0;
const failures = [];
function ok(cond, label, detail) {
  if (cond) { PASS++; console.log('  PASS ' + label); }
  else { FAIL++; failures.push(label + (detail ? ' :: ' + detail : '')); console.log('  FAIL ' + label + (detail ? ' :: ' + detail : '')); }
}

function req(port, method, p, body) {
  return new Promise((resolve) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({
      host: '127.0.0.1', port, path: p, method,
      headers: data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {},
    }, (resp) => {
      let s = '';
      resp.on('data', (c) => s += c);
      resp.on('end', () => {
        let json = null; try { json = JSON.parse(s); } catch (e) { /* ignore */ }
        resolve({ status: resp.statusCode, json, text: s });
      });
    });
    r.on('error', (e) => resolve({ status: 0, json: null, text: 'ERR ' + e.message }));
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  await db.initDb();
  await db.run("INSERT INTO pregnancy (id, last_period_date, due_date) VALUES ('pg-nas','2026-01-01','2026-10-08')");

  // 夹具：两张真实 JPEG 内容（第二张用同一份字节验证去重）、HEIC、假 MP4、PDF/TXT/隐藏文件/空文件
  const jpg = path.join(ENV.FIXTURES, 'ocr', 'sample-sac-report.jpg');
  fs.copyFileSync(jpg, path.join(SHARE, 'photo1.jpg'));
  fs.mkdirSync(path.join(SHARE, 'sub'), { recursive: true });
  fs.copyFileSync(jpg, path.join(SHARE, 'sub', 'photo1-copy.JPG'));
  fs.copyFileSync(path.join(ENV.HEIC_DIR, 'sample.heic'), path.join(SHARE, 'sample.heic'));
  fs.writeFileSync(path.join(SHARE, 'clip.mp4'), Buffer.from([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50]));
  fs.writeFileSync(path.join(SHARE, 'report.pdf'), '%PDF-1.4 fake');
  fs.writeFileSync(path.join(SHARE, 'notes.txt'), 'not media');
  fs.writeFileSync(path.join(SHARE, '.hidden.jpg'), fs.readFileSync(jpg));
  fs.writeFileSync(path.join(SHARE, 'empty.jpg'), Buffer.alloc(0));
  fs.writeFileSync(path.join(SHARE, 'pic.tiff'), Buffer.from([0x49, 0x49, 42, 0]));
  fs.copyFileSync(jpg, path.join(OUTSIDE, 'secret.jpg'));

  let linkMade = false;
  const linkPath = path.join(SHARE, 'link-out');
  try { fs.symlinkSync(OUTSIDE, linkPath, process.platform === 'win32' ? 'junction' : 'dir'); linkMade = true; } catch (e) { linkMade = false; }

  const app = express();
  app.use(express.json());
  app.use('/api/v1', photoRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const port = server.address().port;

  console.log('【B】目录浏览 /photos/nas/browse');
  {
    const root = await req(port, 'GET', '/api/v1/photos/nas/browse?path=%2F');
    ok(root.status === 200 && root.json && root.json.code === 0 && Array.isArray(root.json.data.entries), '虚拟根可访问', root.text.slice(0, 200));
    const roots = (root.json && root.json.data && root.json.data.entries) || [];
    const shareEntry = roots.find((e) => e.type === 'dir' && e.path === SHARE.replace(/\\/g, '/'));
    ok(!!shareEntry, '虚拟根列出授权共享目录（渲染为 / 分隔路径）', JSON.stringify(roots).slice(0, 300));
    ok(roots.length === 1 && roots[0].path === SHARE.replace(/\\/g, '/'), '虚拟根只展示已配置的可访问目录（不摆 /vol1、/home、/share 这类真机读不了的卷根）', JSON.stringify(roots).slice(0, 300));

    const dir = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(SHARE));
    ok(dir.json && dir.json.code === 0 && dir.json.data.path === SHARE.replace(/\\/g, '/'), '浏览授权目录返回规范化路径', dir.text.slice(0, 200));
    const names = ((dir.json && dir.json.data && dir.json.data.entries) || []).map((e) => e.name);
    ok(names.includes('photo1.jpg') && names.includes('sample.heic') && names.includes('clip.mp4'), '列出图片与视频', JSON.stringify(names));
    ok(names.includes('sub') && dir.json.data.entries[0].type === 'dir', '目录排在文件前', JSON.stringify(names));
    ok(!names.includes('report.pdf') && !names.includes('notes.txt') && !names.includes('pic.tiff') && !names.includes('.hidden.jpg'), '排除 PDF/TXT/TIFF/隐藏文件', JSON.stringify(names));
    ok(!names.includes('link-out'), '指向授权目录外的 junction 不在浏览结果中出现', JSON.stringify(names));

    const sub = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(path.join(SHARE, 'sub')));
    ok(sub.json && sub.json.code === 0 && sub.json.data.entries.some((e) => e.name === 'photo1-copy.JPG'), '可进入子目录（大写扩展名也识别）', sub.text.slice(0, 240));
    ok(sub.json.data.parent === SHARE.replace(/\\/g, '/'), 'parent 指回父目录', sub.json.data.parent);

    const bad = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(OUTSIDE));
    ok(bad.json && bad.json.code === 1001 && /不在允许范围/.test(bad.json.message), '拒绝浏览授权目录之外', bad.text.slice(0, 160));
    const trav = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(SHARE + '/../outside'));
    ok(trav.json && trav.json.code === 1001, '拒绝 .. 路径穿越', trav.text.slice(0, 160));
    if (linkMade) {
      const lk = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(linkPath));
      ok(lk.json && lk.json.code === 1001, '拒绝跟随指向目录外的 junction', lk.text.slice(0, 160));
    } else {
      console.log('  SKIP 当前环境无法创建 junction，软链浏览拒绝未执行');
    }
    const miss = await req(port, 'GET', '/api/v1/photos/nas/browse?path=' + encodeURIComponent(path.join(SHARE, 'nope')));
    ok(miss.json && miss.json.code === 1001 && /不存在/.test(miss.json.message), '授权目录内不存在的目录回「目录不存在」（不误报越界）', miss.text.slice(0, 160));
  }

  console.log('【S】from-nas 输入/安全校验（拒绝且不落库）');
  {
    const before = await db.queryOne('SELECT COUNT(*) AS n FROM pregnancy_photo');
    const cases = [
      ['缺路径', { pregnancy_id: 'pg-nas', photo_type: 'belly' }, /路径/],
      ['路径类型错误', { nas_path: 123, pregnancy_id: 'pg-nas', photo_type: 'belly' }, /路径/],
      ['路径包含 NUL', { nas_path: SHARE + '/photo1.jpg\0x', pregnancy_id: 'pg-nas', photo_type: 'belly' }, /路径/],
      ['缺必填 pregnancy_id/photo_type', { nas_path: path.join(SHARE, 'photo1.jpg') }, /缺少必填字段/],
      ['photo_type 类型错误', { nas_path: path.join(SHARE, 'photo1.jpg'), pregnancy_id: 'pg-nas', photo_type: 3 }, /字段类型/],
      ['越界路径', { nas_path: path.join(OUTSIDE, 'secret.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /不在允许范围/],
      ['越界且不存在的路径', { nas_path: path.join(OUTSIDE, 'no-such-file-xyz.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /不在允许范围/],
      ['目录伪装文件名', { nas_path: path.join(SHARE, 'sub'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /不在允许范围|不是普通文件/],
      ['空文件', { nas_path: path.join(SHARE, 'empty.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /为空/],
      ['TIFF 拒收', { nas_path: path.join(SHARE, 'pic.tiff'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /TIFF/],
      ['PDF 拒收', { nas_path: path.join(SHARE, 'report.pdf'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /仅支持图片和视频/],
      ['TXT 拒收', { nas_path: path.join(SHARE, 'notes.txt'), pregnancy_id: 'pg-nas', photo_type: 'belly' }, /仅支持图片和视频/],
      ['非法日期', { nas_path: path.join(SHARE, 'photo1.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly', photo_date: '2026/01/01' }, /日期格式/],
      ['非法孕周', { nas_path: path.join(SHARE, 'photo1.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly', gestational_week: -1 }, /孕周或孕天/],
      ['描述类型错误', { nas_path: path.join(SHARE, 'photo1.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly', note: { a: 1 } }, /字段格式/],
    ];
    for (const [label, body, re] of cases) {
      const r = await req(port, 'POST', '/api/v1/photos/from-nas', body);
      ok(r.json && r.json.code === 1001 && re.test(String(r.json.message || '')), `拒绝：${label}`, r.text.slice(0, 180));
    }
    if (linkMade) {
      const r = await req(port, 'POST', '/api/v1/photos/from-nas', { nas_path: path.join(linkPath, 'secret.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly' });
      ok(r.json && r.json.code === 1001, '拒绝：经目录外 junction 导入 secret.jpg', r.text.slice(0, 180));
    }
    const after = await db.queryOne('SELECT COUNT(*) AS n FROM pregnancy_photo');
    ok(Number(before.n) === Number(after.n), '所有拒绝分支均未写入 pregnancy_photo', `${before.n} → ${after.n}`);
  }

  console.log('【I】真实导入 / 去重 / 删除');
  const imported = [];
  {
    const src = path.join(SHARE, 'photo1.jpg');
    const r1 = await req(port, 'POST', '/api/v1/photos/from-nas', {
      nas_path: src, pregnancy_id: 'pg-nas', photo_type: 'belly', photo_date: '2099-02-01',
      gestational_week: 20, note: 'NAS 导入测试', tags: '孕肚, B超',
    });
    const row = r1.json && r1.json.data;
    ok(r1.json && r1.json.code === 0 && row && row.id, 'JPEG 从 NAS 导入成功', r1.text.slice(0, 260));
    if (row) {
      imported.push(row);
      ok(row.pregnancy_id === 'pg-nas' && row.photo_type === 'belly' && row.media_type === 'image', '字段落库：pregnancy_id/photo_type/媒体类型=image', JSON.stringify(row).slice(0, 260));
      ok(row.created_at === '2099-02-01' && Number(row.gestational_week) === 20, 'photo_date 与孕周落库', `${row.created_at} / ${row.gestational_week}`);
      ok(row.note === 'NAS 导入测试' && row.tags === '孕肚,B超', '描述与标签归一后落库', `${row.note} / ${row.tags}`);
      ok(fs.existsSync(row.file_path) && row.file_path.startsWith(config.PHOTOS_DIR), '副本落在相册目录内', row.file_path);
      ok(row.thumbnail_path && fs.existsSync(row.thumbnail_path), '缩略图已生成（走与上传相同管线）', row.thumbnail_path);
      const f = await req(port, 'GET', `/api/v1/photos/${row.id}/file`);
      ok(f.status === 200, '导入后 GET /photos/:id/file 可读回', String(f.status));
      const t = await req(port, 'GET', `/api/v1/photos/${row.id}/thumbnail`);
      ok(t.status === 200, '导入后 GET /photos/:id/thumbnail 可读回', String(t.status));
    }

    const r2 = await req(port, 'POST', '/api/v1/photos/from-nas', {
      nas_path: path.join(SHARE, 'sub', 'photo1-copy.JPG'), pregnancy_id: 'pg-nas', photo_type: 'baby',
    });
    const row2 = r2.json && r2.json.data;
    ok(r2.json && r2.json.code === 0 && row2 && row2.id && row.id !== row2.id, '子目录同名内容（大写 .JPG）可导入', r2.text.slice(0, 200));
    if (row2) {
      imported.push(row2);
      ok(row2.file_path === row.file_path && row2.thumbnail_path === row.thumbnail_path, '相同内容去重复用同一文件与缩略图', `${row2.file_path} vs ${row.file_path}`);
      ok(row2.media_type === 'image' && row2.photo_type === 'baby', '大写 .JPG 仍判为 image（不靠小写扩展名）', `${row2.media_type}/${row2.photo_type}`);
    }

    const r3 = await req(port, 'POST', '/api/v1/photos/from-nas', {
      nas_path: path.join(SHARE, 'sample.heic'), pregnancy_id: 'pg-nas', photo_type: 'belly', photo_date: '2099-02-02',
    });
    const row3 = r3.json && r3.json.data;
    ok(r3.json && r3.json.code === 0 && row3 && row3.id, 'HEIC 从 NAS 导入成功', r3.text.slice(0, 240));
    if (row3) {
      imported.push(row3);
      ok(/\.jpg$/i.test(row3.file_path) && fs.existsSync(row3.file_path), 'HEIC 自动转 JPEG 入库', row3.file_path);
      const origHeic = row3.file_path.replace(/\.jpg$/i, '.heic');
      ok(fs.existsSync(origHeic), 'HEIC 原图保留（与上传口径一致）', origHeic);
      ok(row3.media_type === 'image', 'HEIC 媒体类型 image', row3.media_type);
    }

    const r4 = await req(port, 'POST', '/api/v1/photos/from-nas', {
      nas_path: path.join(SHARE, 'clip.mp4'), pregnancy_id: 'pg-nas', photo_type: 'video', media_type: 'image', photo_date: '2099-02-03',
    });
    const row4 = r4.json && r4.json.data;
    ok(r4.json && r4.json.code === 0 && row4 && row4.id, 'MP4 从 NAS 导入成功', r4.text.slice(0, 240));
    if (row4) {
      imported.push(row4);
      ok(row4.media_type === 'video', '视频类型由服务端按文件判定（不被 client media_type=image 降级）', row4.media_type);
      ok(row4.file_path.startsWith(config.MEDIA_DIR) && fs.existsSync(row4.file_path), '视频副本落在 MEDIA_DIR 内', row4.file_path);
      ok(row4.thumbnail_path && fs.existsSync(row4.thumbnail_path), '视频封面路径有效（无 ffmpeg 时回退原文件）', row4.thumbnail_path);
    }

    const r5 = await req(port, 'POST', '/api/v1/photos/from-nas', {
      nas_path: path.join(SHARE, 'photo1.jpg'), pregnancy_id: 'pg-nas', photo_type: 'belly', tags: ['标签A', '标签B'],
    });
    const row5 = r5.json && r5.json.data;
    ok(r5.json && r5.json.code === 0 && row5 && row5.tags === '标签A,标签B', 'tags 数组入参也按同一归一入库', r5.text.slice(0, 240));
    if (row5) imported.push(row5);

    const beforeDelCount = await db.queryOne('SELECT COUNT(*) AS n FROM pregnancy_photo');
    ok(Number(beforeDelCount.n) === imported.length, '导入后记录数量与预期一致', `${beforeDelCount.n}`);

    const sharedFile = row && row.file_path;
    if (row && row2) {
      const d1 = await req(port, 'DELETE', `/api/v1/photos/${row.id}`);
      ok(d1.json && d1.json.code === 0 && fs.existsSync(sharedFile), '删除共享记录之一：文件仍在（不误删另一条还在引用的照片）', d1.text.slice(0, 120));
      imported.splice(imported.indexOf(row), 1);
      const d2 = await req(port, 'DELETE', `/api/v1/photos/${row2.id}`);
      ok(d2.json && d2.json.code === 0 && fs.existsSync(sharedFile), '删除第二条引用：仍有一条引用时共享文件保留', d2.text.slice(0, 120));
      imported.splice(imported.indexOf(row2), 1);
    }
    // 清掉剩余测试记录，核对全部文件（含 HEIC 原图、缩略图/封面）不残留
    for (const rec of imported.slice()) {
      const d = await req(port, 'DELETE', `/api/v1/photos/${rec.id}`);
      ok(d.json && d.json.code === 0, `清理测试记录 ${rec.id}`, d.text.slice(0, 100));
      imported.splice(imported.indexOf(rec), 1);
    }
    ok(!!sharedFile && !fs.existsSync(sharedFile), '清理全部引用后共享文件被清理', sharedFile || '');
    const remain = await db.queryOne('SELECT COUNT(*) AS n FROM pregnancy_photo');
    ok(Number(remain.n) === 0, '清理后 pregnancy_photo 归零', String(remain.n));
    const leftover = [];
    const walk = (dir) => {
      if (!fs.existsSync(dir)) return;
      for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, ent.name);
        if (ent.isDirectory()) walk(p); else leftover.push(p);
      }
    };
    walk(config.PHOTOS_DIR); walk(config.MEDIA_DIR); walk(config.THUMBNAILS_DIR);
    ok(leftover.length === 0, '删除后相册/媒体/缩略图目录无测试文件残留', leftover.slice(0, 5).join(' | '));
  }

  console.log('【F】前端接线静态断言');
  {
    const albumSrc = fs.readFileSync(path.join(ENV.REPO, 'frontend/src/views/AlbumView.vue'), 'utf8');
    const apiSrc = fs.readFileSync(path.join(ENV.REPO, 'frontend/src/api/photo.ts'), 'utf8');
    ok(/从 NAS 选择/.test(albumSrc) && /openNasPicker/.test(albumSrc), '上传弹窗有「从 NAS 选择」入口');
    ok(/showNasPicker/.test(albumSrc) && /navigateNas/.test(albumSrc) && /nasFileEntries/.test(albumSrc), '有 NAS 目录浏览弹窗与目录导航');
    ok(/toggleNasEntry/.test(albumSrc) && /toggleSelectAllCurrent/.test(albumSrc) && /nasSelected/.test(albumSrc), '支持多选（含跨目录保留选中 / 全选本层）');
    ok(/handleNasImportSubmit/.test(albumSrc) && /photoApi\.importFromNas/.test(albumSrc), '上传提交支持走 NAS 批量导入');
    ok(/nasFiles\.length \? '导入' : '上传'/.test(albumSrc), '主按钮随来源切换为「导入」');
    ok(/photoApi\.browseNas/.test(albumSrc), '浏览调用 photoApi.browseNas');
    ok(/browseNas:\s*\(path/.test(apiSrc) && /\/photos\/nas\/browse/.test(apiSrc), 'photoApi 暴露 NAS 浏览接口');
    ok(/importFromNas:\s*\(payload/.test(apiSrc) && /\/photos\/from-nas/.test(apiSrc), 'photoApi 暴露 from-nas 导入接口');
    const nasSvcSrc = fs.readFileSync(path.join(ENV.SERVER_DIR, 'services', 'nas-media.js'), 'utf8');
    ok(/飞牛应用中心 → 孕程记 → 授权目录/.test(nasSvcSrc) && /function canListDir/.test(nasSvcSrc) && /explicitRoots\(\)/.test(nasSvcSrc), '无权限目录回可操作授权提示，虚拟根只列 explicitRoots 中真正可列的目录');
    ok(/nas-pick-hint/.test(albumSrc) && /暂无可访问的文件夹/.test(albumSrc), '相册 NAS 浏览器有授权引导与空根提示');
    ok(/:percentage="nasImportPercent"/.test(albumSrc) && /const nasImportPercent = computed/.test(albumSrc) && !/:percentage="100"[^>]*\n[^<]*nasImportLabel/.test(albumSrc), 'NAS 导入进度按已完成条数推进，不固定 100%');
    ok(/nasSelected\.value = nasFiles\.value\.slice\(\)/.test(albumSrc), '再次打开 NAS 选择器沿用已选文件（不清空后静默覆盖）');
    const checkupRouteSrc = fs.readFileSync(path.join(ENV.SERVER_DIR, 'routes', 'checkup.js'), 'utf8');
    ok(/NAS_PERM_DENIED_MSG/.test(checkupRouteSrc) && /_canListNasDir/.test(checkupRouteSrc) && /_explicitNasRoots/.test(checkupRouteSrc), '产检 /files/browse 同样过滤不可读卷根并给授权提示');
    ok(/nasMedia\.parentOf\(normalized\)/.test(checkupRouteSrc) && !/const parentPath = _isNasPathSafe\(absParent\)/.test(checkupRouteSrc), '产检 /files/browse 也走显式根上层回虚拟根（不是文件系统父目录）');
    const checkupViewSrc = fs.readFileSync(path.join(ENV.REPO, 'frontend/src/views/CheckupScheduleView.vue'), 'utf8');
    ok(/nasError/.test(checkupViewSrc) && /只显示应用能访问的目录/.test(checkupViewSrc) && /暂无可访问的文件夹/.test(checkupViewSrc), '产检 NAS 浏览器展示失败原因/重试与授权引导');
    // 服务直测：配了但不可读/不存在的显式根时，虚拟根不回退去摆不可读通用卷根
    {
      const nasSvc = require(path.join(ENV.SERVER_DIR, 'services', 'nas-media.js'));
      const savedShare = process.env.TRIM_DATA_SHARE_PATHS, savedAcc = process.env.TRIM_DATA_ACCESSIBLE_PATHS;
      process.env.TRIM_DATA_SHARE_PATHS = path.join(TMP, 'missing-share');
      process.env.TRIM_DATA_ACCESSIBLE_PATHS = '';
      const r = nasSvc.browse('/');
      ok(r.code === 0 && r.data.entries.length === 0, '显式根全都不可列时虚拟根返回空列表（不回退通用卷根）', JSON.stringify(r).slice(0, 200));
      // 2026-12-25 全面审查：显式授权根/共享根点「上层」必须回虚拟根，不能拼出 /vol1/@appshare 这类未授权父目录
      process.env.TRIM_DATA_ACCESSIBLE_PATHS = '/vol1/1000/Photos';
      ok(nasSvc.parentOf('/vol1/1000/Photos') === '/', '授权根的上层回虚拟根（不是 /vol1/1000）', nasSvc.parentOf('/vol1/1000/Photos'));
      process.env.TRIM_DATA_ACCESSIBLE_PATHS = '';
      process.env.TRIM_DATA_SHARE_PATHS = '/vol1/@appshare/pregnancyjournal';
      ok(nasSvc.parentOf('/vol1/@appshare/pregnancyjournal') === '/', '共享根的上层回虚拟根（不是 /vol1/@appshare）', nasSvc.parentOf('/vol1/@appshare/pregnancyjournal'));
      ok(nasSvc.parentOf('/') === null, '虚拟根没有上层');
      process.env.TRIM_DATA_SHARE_PATHS = savedShare; process.env.TRIM_DATA_ACCESSIBLE_PATHS = savedAcc;
    }
  }

  server.close();
  console.log(`\n==== 结果：${PASS} 通过 / ${FAIL} 失败 ====`);
  if (FAIL) console.log('FAILED:\n' + failures.join('\n'));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(FAIL ? 1 : 0);
})().catch((e) => { console.error('FATAL', e && e.stack || e); process.exit(1); });