// 视频封面（首帧）回归 —— 相册网格不再拉整段视频（2026-12-08）
//
// 背景：相册网格此前对视频用 `<video :src=原文件 + '#t=0.5'>`，等于**每段视频都拉整个文件**。
// 真机实测 2026-09 那段是 77,964,162 B —— 一屏 5 段就是几百 MB。
// 现在后端用 ffmpeg 抽一帧存 `poster_<base>.jpg`，thumbnail_path 指向它。
//
// 这套守的是「无声降级」那条线：
//   S 静态：上传分支真的调了抽帧、失败时仍保留原文件兜底；回填不再把视频排除；删除会连带清封面
//   U 单元：没有 ffmpeg / 文件不存在 / 产出为空 → 一律 ok:false，**绝不假装成功**
//   F 前端：视频瓦片优先用封面图，取不到才退回 <video> 取首帧，再退占位图标
//   R 运行期：本机有 ffmpeg 时才真抽一帧验证（没有就明说未执行，不算通过）
const path = require('path');
const fs = require('fs');

const ENV = require('./_env');
const REPO = ENV.REPO;
const APP = path.join(REPO, 'app', 'server', 'node');
const TMP = path.join(ENV.TMP, 'tmp_video_poster');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

let PASS = 0;
let FAIL = 0;
let SKIP = 0;

function ok(cond, label, detail) {
  if (cond) { PASS += 1; console.log(`  ✅ ${label}`); }
  else { FAIL += 1; console.log(`  🔴 ${label}${detail ? '  → ' + detail : ''}`); }
}
function skip(label, why) {
  SKIP += 1;
  console.log(`  ⏭  ${label}  → ${why}`);
}

const videoPoster = require(path.join(APP, 'services', 'video-poster.js'));

(async () => {
  console.log('【S】静态：接线与兜底');
  const photoSrc = fs.readFileSync(path.join(APP, 'routes', 'photo.js'), 'utf-8');
  ok(/require\('\.\.\/services\/video-poster'\)/.test(photoSrc), '上传路由引入 video-poster');
  ok(/finalMediaType === 'video'[\s\S]{0,200}videoPoster\.makePoster\(destPath\)/.test(photoSrc),
    '视频分支调用 makePoster（不是把所有类型都当图片）');
  // ⚠️ 这条别写成字面量。photo.js 在 2026-12-10 14:41 把「if (poster.ok) thumbnail_path = poster.path;」
  //    重构成「先算 newThumb、成功才赋值」（同一行为、变量名不同），字面量断言随即变红 —— 假红一次。
  //    改成守**语义**：每处 `= poster.path` 都必须落在 `if (poster.ok)` 里；再用反例当场证明它抓得住 bug。
  function unguardedPosterPathAssign(src) {
    const bad = [];
    const re = /= poster\.path/g;
    let m;
    while ((m = re.exec(src))) {
      const before = src.slice(Math.max(0, m.index - 90), m.index);
      if (!/if \(poster\.ok\)/.test(before)) bad.push(before.concat(src.slice(m.index, m.index + 12)).replace(/\s+/g, ' ').trim());
    }
    return bad;
  }
  const unguarded = unguardedPosterPathAssign(photoSrc);
  ok(unguarded.length === 0, '抽帧成功才改写封面（= poster.path 只在 if (poster.ok) 里）', unguarded.join(' | '));
  ok(/if \(poster\.ok\)[\s\S]{0,40}= poster\.path;/.test(photoSrc), '能看到 ok 分支里真的赋值（不是靠别处凑出来）');
  // 反例：去掉闸门的写法必须被同一条判定判红 —— 否则这条绿灯守不住任何东西
  ok(unguardedPosterPathAssign('const poster = videoPoster.makePoster(destPath); newThumb = poster.path;').length === 1,
    '反例：无闸门就改写封面 → 判定必须变红');
  ok(/视频封面未生成（保留原文件兜底）/.test(photoSrc),
    '抽帧失败时有显式 warn，且不改 thumbnail_path（保持原文件兜底）');
  // 只看上传分支：删除路由里会故意把 photo.thumbnail_path 置空（仅删记录不动文件），
  // 那是另一件事，不能拿它来判上传路径
  const uploadSlice = sliceBetween(photoSrc, "router.post('/photos'", "router.get('/photos'");
  ok(!/thumbnail_path = null/.test(uploadSlice), '上传失败路径不会把 thumbnail_path 置空');

  const backfillSrc = fs.readFileSync(path.join(APP, 'services', 'media-backfill.js'), 'utf-8');
  ok(!/WHERE media_type IS NULL OR media_type != 'video'/.test(backfillSrc),
    '回填不再把视频排除在外（老视频也要补封面）');
  ok(/videoPoster\.makePoster\(row\.file_path\)/.test(backfillSrc), '回填对视频走抽帧');
  ok(/videoPoster\.resolveFfmpeg\(\)/.test(backfillSrc), '回填前先探测 ffmpeg（没有就不排任务，避免空转）');

  // 🔴 2026-12-08 真机抓到：`scale=480:-2` 是固定宽度，竖屏 720×1280 会出 480×853
  //    （最长边反而变大、体积 19KB），与「缩到最长边 480」的意图相反。手机视频多是竖屏。
  const vpSrc = fs.readFileSync(path.join(APP, 'services', 'video-poster.js'), 'utf-8');
  ok(/scale=\$\{maxSide\}:\$\{maxSide\}:force_original_aspect_ratio=decrease/.test(vpSrc),
    '缩放用 maxSide×maxSide 盒子约束（横屏 480×270，竖屏 270×480）');
  ok(!/scale=\$\{maxSide\}:-2/.test(vpSrc), '不再用固定宽度 scale=480:-2（竖屏会变 480×853）');

function sliceBetween(src, from, to) {
  const i = src.indexOf(from);
  if (i < 0) return '';
  const j = src.indexOf(to, i + from.length);
  return src.slice(i, j < 0 ? src.length : j);
}

// ⚠️ 2026-12-11：切片终点不能再用 `DELETE FROM pregnancy_photo`。
//    删除路由为修 TOCTOU 把顺序改成了「先删库记录、再删文件」，DELETE 语句挪到了 unlink 之前 ⇒
//    拿它当终点会把要检查的 unlink 块切在外面，报假红（红在护栏自己身上，代码是对的）。
//    改成切到**下一条路由**（`router.get('/photos/:id/file'`），检的是整段删除逻辑。
function deleteSlice(src) {
  return sliceBetween(src, "router.delete('/photos/:id'", "router.get('/photos/:id/file'");
}
// 顺序护栏：库记录必须先删，再动文件。反过来（先 unlink 后 DELETE）中间那段时间
// GET /file 还能读到记录却打不开文件、并发上传也可能复用一个马上被删的路径。
function deleteOrderBroken(src) {
  const s = deleteSlice(src);
  const iDb = s.indexOf('DELETE FROM pregnancy_photo');
  const iUn = s.indexOf('unlinkSync(');
  return !(iDb >= 0 && iUn >= 0 && iDb < iUn);
}

const del = deleteSlice(photoSrc);
  ok(!!del && /thumbnail_path/.test(del) && /unlinkSync\(photo\.thumbnail_path\)/.test(del),
    '删除照片时连带删掉封面文件（封面就是 thumbnail_path）');
  ok(!!del && /mediaDedup\.otherRefCount\(/.test(del),
    '共享引用未归零就不删文件（去重后一份字节可能被多条记录指着）');
  ok(!deleteOrderBroken(photoSrc), '先删库记录、再删文件（TOCTOU：不留「有记录没文件」的窗口）');
  // 反例：把 unlink 挪到 DELETE 之前，同一条判定必须变红
  ok(deleteOrderBroken("router.delete('/photos/:id', async (req,res)=>{ fs.unlinkSync(p); await db.run('DELETE FROM pregnancy_photo WHERE id = ?',[id]); });\nrouter.get('/photos/:id/file', ()=>{});"),
    '反例：先删文件后删记录 → 顺序判定必须变红');
  // 反例：删除路由整段不见了（改坏/改名）也必须红，不能因为「切不到」而静默放行
  ok(deleteOrderBroken("router.get('/x', ()=>{})"), '反例：删除路由缺失 → 顺序判定必须变红');

  const thumbRoute = sliceBetween(photoSrc, "router.get('/photos/:id/thumbnail'", 'module.exports');
  ok(!!thumbRoute && /let thumbPath = photo\.thumbnail_path;/.test(thumbRoute),
    '/thumbnail 仍以 thumbnail_path 优先');
  ok(!!thumbRoute && /thumbPath = photo\.file_path;/.test(thumbRoute),
    '没有封面时回退原文件（老数据行为不变）');

  console.log('');
  console.log('【U】单元：fail-closed');
  ok(/function posterPathFor/.test(videoPoster.toString?.() || '') || typeof videoPoster.posterPathFor === 'function',
    '导出 posterPathFor');
  const vfake = path.join(TMP, 'a.mov');
  fs.writeFileSync(vfake, 'not a real video');
  const p = videoPoster.posterPathFor(vfake);
  ok(p.endsWith(path.join('poster_a.jpg')), '封面命名 = poster_<base>.jpg（与照片的 thumb_ 前缀区分）', p);

  const miss = videoPoster.makePoster(path.join(TMP, 'nope.mp4'));
  ok(miss.ok === false, '文件不存在 → ok:false（不抛错）', JSON.stringify(miss));

  // 用不存在的 ffmpeg 路径模拟「机器上没有 ffmpeg」：必须干净失败，不能抛异常、不能留下假文件
  const noff = videoPoster.makePoster(vfake, { bin: path.join(TMP, 'no-such-ffmpeg') });
  ok(noff.ok === false, '没有可用 ffmpeg → ok:false');
  ok(!fs.existsSync(videoPoster.posterPathFor(vfake)), '失败时不留半截封面文件');
  ok(typeof noff.reason === 'string' && noff.reason.length > 0, '失败要带 reason（便于日志定位）', noff.reason);

  console.log('');
  console.log('【F】前端：视频瓦片优先封面');
  const vue = fs.readFileSync(path.join(REPO, 'frontend', 'src', 'views', 'AlbumView.vue'), 'utf-8');
  ok(/thumbnailUrl\(item\.id\)/.test(vue.split('video-thumb-wrapper')[1] || ''),
    '视频瓦片用 thumbnailUrl（走封面，不再直接拉原文件）');
  ok(/onVideoPosterError/.test(vue) && /_posterFailed/.test(vue),
    '封面加载失败有回退标记');
  ok(/_posterFailed[^\n]*\n[\s\S]{0,400}v-else-if="!item\._videoFailed"/.test(vue.replace(/&quot;/g, '"')),
    '封面失败 → 退回 <video> 取首帧（不是直接给灰瓦片）');

  console.log('');
  console.log('【R】运行期：真抽一帧（需要本机有 ffmpeg）');
  const ff = videoPoster.resolveFfmpeg();
  if (!ff) {
    skip('真实抽帧', '本机无 ffmpeg（NAS 上有 /usr/bin/ffmpeg，真机已验）');
  } else {
    const { spawnSync } = require('child_process');
    const vid = path.join(TMP, 'src.mp4');
    const gen = spawnSync(ff, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'color=c=red:s=320x240:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', vid], { timeout: 30000 });
    if (gen.status !== 0 || !fs.existsSync(vid)) {
      skip('真实抽帧', 'ffmpeg 生成测试视频失败（可能缺 libx264）');
    } else {
      const r = videoPoster.makePoster(vid);
      ok(r.ok === true, '真视频能抽出封面', JSON.stringify(r));
      if (r.ok) {
        const buf = fs.readFileSync(r.path);
        ok(buf.length > 1000, '封面不是空文件', `${buf.length} B`);
        ok(buf[0] === 0xff && buf[1] === 0xd8, '封面是合法 JPEG（magic FFD8）');
        ok(fs.statSync(r.path).size < fs.statSync(vid).size, '封面明显小于原视频');
      }
    }
  }

  console.log('');
  console.log(`==== 结果：${PASS} 通过 / ${FAIL} 失败${SKIP ? ` / ${SKIP} 项未执行` : ''} ====`);
  process.exit(FAIL === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
