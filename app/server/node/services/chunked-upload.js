/**
 * 分块上传 / 断点续传（2026-12-13，v0.0.39）
 *
 * 【为什么要有这条通道】
 * 手机端传照片、产检报告、视频时走的是**一次 POST 到底**的 multipart：4G 上 30MB 原图
 * 传了 80% 断了，只能从头再来；相册视频现在单文件上限 500MB（约 4K 短视频），
 * 切后台被系统杀掉、地铁里信号跳一下，同样全废。
 * 网页端在同一个 Wi-Fi 下体会不到这个问题，手机端是常态。
 *
 * 【形状】四步，全部要签名（设备端口上本来就每请求必签）：
 *   1. `POST /api/v1/uploads`                {filename, mime, size, sha256} → {upload_id, chunk_size}
 *   2. `PUT  /api/v1/uploads/:id?offset=N`   请求体 = 这一块的原始字节（application/octet-stream）
 *      —— offset 必须等于服务端当前已收字节数，否则 409 + 当前 offset（客户端据此续传）
 *   3. `GET  /api/v1/uploads/:id`            → {offset, size}（断线重连后先问一句）
 *   4. `POST /api/v1/uploads/:id/complete`   校验总字节数与 sha256 → 状态变 ready
 *   然后带着 `X-PJ-Staged-Upload: <upload_id>` 调**原来那个上传接口**
 *   （`POST /photos`、`POST /daily-records/diary-image`、`POST /checkups/:id/reports`），
 *   由它们照旧做去重 / 转码 / 缩略图 / 入库。
 *
 * 【为什么收尾要复用原接口，而不是在完成时直接入库】
 * 那三个接口里塞着内容去重、HEIC 转码、缩略图、路径闸门、字段校验……在"完成"里再写一遍
 * 就是第二份真源，两边一定会走偏。这里只负责"把字节安全地攒齐并验明正身"，
 * 把一份本地临时文件交给原来的 multer 包装（`req.file` 形状完全一致）。
 *
 * 【完整性靠什么保证】
 *   · sha256 在**创建会话时**声明（那一刻的请求是签名的）；
 *   · 每一块的上传请求也是签名的，摘要覆盖这一块的原始字节；
 *   · 完成时把攒好的文件流式算一遍 sha256，与声明值比对，不符直接废掉会话；
 *   · 因此"消费"这一跳即使不带文件体（请求体为空）也不影响完整性 —— 字节早就验过了。
 *
 * 【失败与清理】
 *   · 会话 24 小时不用就删（看「最后活动时间」= 目录与 part 文件的较新 mtime，不是建会话时间）；
 *     已完成但没被消费的暂存文件 6 小时删；
 *   · 清理由本模块的每小时定时器负责（unref，不拖住进程退出）：server.js 只在启动时清一次，
 *     NAS 一跑几个月不重启，光靠启动清理等于没清（2026-12-21 P3-21）；
 *   · 会话绑 device_id：别的设备拿到 upload_id 也用不了（还要令牌 + 签名）；
 *   · 目录在 DATA_DIR 下（持久化、升级不丢），启动时也会清一遍过期的。
 *   · 底层 fs 异常归一（P3-42）：ENOENT（会话/part 被并发清掉）→ 404；存储类 errno → 500 + 人话 + retryable:true；
 *     原始 errno 与路径只进服务端日志，绝不写进回给客户端的 message。
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const logger = require('../logger');

/** 单文件上限：与 photo.js 的 multer fileSize 保持一致（photo.js 直接引用本常量，改这里即可） */
const MAX_BYTES = 500 * 1024 * 1024;
/** 推荐的块大小：4MB。手机端按这个切，弱网下重传代价可控 */
const CHUNK_SIZE = 4 * 1024 * 1024;
/** 单块硬上限：比推荐值留一倍余量，防止有人一块塞超大字节打爆内存 */
const MAX_CHUNK_BYTES = 8 * 1024 * 1024;

/**
 * 各业务口子的真实体积上限（与 photo.js / daily-record.js / checkup.js 的 multer + staged 闸门一致）。
 * 分块 init 据此在传字节之前就拒掉超口子的文件：一个 60MB 的检查单报告若等到收尾才被 50MB
 * 闸门驳回，前面好几块白传了。init 只是 fail-fast，收尾 `attachStaged` 仍按真实闸门再验一次。
 */
const TARGET_MAX_BYTES = {
  photo: 500 * 1024 * 1024,
  diary_image: 5 * 1024 * 1024,
  checkup_report: 50 * 1024 * 1024,
};

/** 未声明目标 / 目标不在表里时，回退到通用 500MB 上限。 */
function capForTarget(target) {
  if (typeof target !== 'string') return MAX_BYTES;
  const t = target.trim();
  // hasOwn 防止 target='toString' / 'constructor' 命中原型链上的函数
  return Object.prototype.hasOwnProperty.call(TARGET_MAX_BYTES, t) ? TARGET_MAX_BYTES[t] : MAX_BYTES;
}
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const STAGING_TTL_MS = 6 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SESSION_ROOT = path.join(config.DATA_DIR, '.upload-sessions');
const STAGING_ROOT = path.join(config.DATA_DIR, '.upload-staging');

function _ensureDirs() {
  for (const d of [SESSION_ROOT, STAGING_ROOT]) {
    try {
      if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
      fs.chmodSync(d, 0o700); // 里面是孕期照片/产检报告，与 .upload-tmp 同口径
    } catch (e) { /* 运行时再建 */ }
  }
}
_ensureDirs();

function _sessionDir(id) {
  return path.join(SESSION_ROOT, id);
}
function _partPath(id) {
  return path.join(_sessionDir(id), 'part');
}
function _metaPath(id) {
  return path.join(_sessionDir(id), 'meta.json');
}

function _readMeta(id) {
  try {
    const raw = fs.readFileSync(_metaPath(id), 'utf8');
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function _writeMeta(id, meta) {
  const p = _metaPath(id);
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(meta), { mode: 0o600 });
  fs.renameSync(tmp, p);
}

function _sizeOf(p) {
  try { return fs.statSync(p).size; } catch (e) { return 0; }
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (b) => h.update(b));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

/** 只留文件名，去掉任何目录成分；按 Unicode 码点截 120（不劈开 emoji），扩展名保留（业务层按扩展名判类型） */
const BAD_NAME_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff<>:"|?*]/g;
function _safeName(name) {
  const source = (typeof name === 'string' || typeof name === 'number') ? String(name) : '';
  let base = source.replace(/\\/g, '/').split('/').pop() || '';
  base = base.replace(BAD_NAME_RE, '').trim();
  if (!base || base === '.' || base === '..' || /^\.+$/.test(base)) base = 'upload.bin';
  const chars = Array.from(base);
  if (chars.length > 120) {
    const extChars = Array.from(path.extname(base)).slice(0, 10);
    const ext = extChars.length > 1 ? extChars.join('') : '';
    base = chars.slice(0, 120 - ext.length).join('').trim() + ext;
  }
  return base || 'upload.bin';
}

/** 暂存文件名用的扩展名：只留安全短后缀（.png / .jpg / .heic），其余回空串，避免怪字符进路径 */
function _safeExt(filename) {
  const ext = path.extname(String(filename || ''));
  if (!ext || ext.length > 12) return '';
  return /^\.[A-Za-z0-9]{1,11}$/.test(ext) ? ext : '';
}

function _safeMime(mime) {
  if (typeof mime !== 'string' || /[\u0000-\u001f\u007f]/.test(mime)) return 'application/octet-stream';
  const cleaned = mime.trim().slice(0, 120);
  return /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/.test(cleaned) ? cleaned : 'application/octet-stream';
}

function _rmDir(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* 失败留待 TTL 清理 */ }
}

// ============ fs 异常归一（2026-12-22，P3-42）============
// 底层 fs 报错的原文带绝对路径（`ENOENT: ... open 'D:\...\.upload-sessions\<id>\part'`）：
//   ① 把 DATA_DIR 的目录结构漏给客户端（dev 模式 / 设备端口直接回 e.message；fnos 模式虽被
//      server.js 出口脱敏换成通用「操作失败，请稍后重试」，但原来那句真实原因也跟着丢了）；
//   ② 客户端分不清「会话没了、重新 init」与「NAS 暂时写不进、字节先留着等会儿再试」。
// 与 routes/photo.js 的 storageFailureOf 同一口径，服务层把 fs 异常翻成带 status 的业务错误：
//   · ENOENT —— 会话目录 / part 在两次系统调用之间被清掉（prune 到期、另一请求 abort、consume 搬走）
//     ⇒ 404「上传会话不存在或已过期」，客户端重新 init；
//   · 存储类 errno（ENOSPC/EACCES/EROFS…）⇒ 500 + 人话 + retryable:true（客户端据此保留字节等重试）；
//   · 其余（EISDIR/ENOTDIR…）⇒ 500 + 固定文案；原始 errno 与路径只进服务端日志。
const STORAGE_ERRNOS = new Set(['EPERM', 'EACCES', 'EROFS', 'ENOSPC', 'EDQUOT', 'EIO', 'EMFILE', 'ENFILE']);

function _fsFailure(e, what, opts) {
  const errno = String((e && e.code) || '');
  const raw = e && e.message ? e.message : String(e);
  // create() 传 { gone: false }：刚建会话没有「会话不存在」一说，ENOENT 只可能是存储根目录不可用 ⇒ 走通用 500
  const allowGone = !(opts && opts.gone === false);
  if (errno === 'ENOENT' && allowGone) {
    logger.warn('上传', `${what}失败：会话或分块文件已不在 [ENOENT] ${raw}`);
    return Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });
  }
  if (STORAGE_ERRNOS.has(errno)) {
    const message = (errno === 'ENOSPC' || errno === 'EDQUOT')
      ? 'NAS 磁盘空间不足，上传暂存没有写进去'
      : (errno === 'EROFS' || errno === 'EACCES' || errno === 'EPERM')
        ? 'NAS 上的上传暂存目录暂时不能写入（权限或只读）'
        : 'NAS 写入失败，上传暂存没有写进去';
    logger.warn('上传', `${what}失败（可重试）[${errno}]: ${raw}`);
    return Object.assign(new Error(message), { status: 500, retryable: true });
  }
  logger.warn('上传', `${what}失败[${errno || 'ERR'}]: ${raw}`);
  return Object.assign(new Error('上传暂存写入失败，请稍后重试'), { status: 500 });
}

/**
 * 建一个上传会话。
 * @param {string} [target] 目标口子：'photo' | 'diary_image' | 'checkup_report'；
 *   不传或认不出时回退通用 500MB。init 按该口子的真实上限 fail-fast。
 * @returns {{ upload_id:string, offset:number, chunk_size:number, max_bytes:number }}
 */
function create({ deviceId, filename, mime, size, sha256, target }) {
  if (typeof deviceId !== 'string' || !deviceId.trim()) throw Object.assign(new Error('缺少设备身份'), { status: 403 });
  // 只收 JSON 数字里的正整数。别用 Number(size) 隐式转换：Number(true)=1、Number([5])=5、
  // Number('100')=100 都会把非法类型放进来；1.5 这种小数更糟 —— append 只能整字节加、
  // complete 要求 got === meta.size，这个会话永远收不完，客户端对着它反复续传直到 24h TTL。
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
    throw Object.assign(new Error('size 必须是正整数（字节）'), { status: 400 });
  }
  const total = size;
  const cap = capForTarget(target);
  if (total > cap) {
    throw Object.assign(new Error(`文件过大：该口子最大 ${Math.floor(cap / 1048576)}MB`), { status: 413 });
  }
  const declared = String(sha256 || '').trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(declared)) {
    throw Object.assign(new Error('sha256 必须是 64 位十六进制（整份文件的 sha256）'), { status: 400 });
  }
  const id = crypto.randomUUID();
  const dir = _sessionDir(id);
  const safeFilename = _safeName(filename);
  const targetName = typeof target === 'string' ? target.trim() : '';
  const knownTarget = Object.prototype.hasOwnProperty.call(TARGET_MAX_BYTES, targetName) ? targetName : null;
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(_partPath(id), Buffer.alloc(0), { mode: 0o600 });
    _writeMeta(id, {
      device_id: deviceId.trim(),
      filename: safeFilename,
      mime: _safeMime(mime),
      target: knownTarget,
      size: total,
      sha256: declared,
      state: 'open',
      created_at: Date.now(),
    });
  } catch (e) {
    // 半截会话（建了目录没写成 part/meta）不留在盘上：_readMeta 读不到，只会变成 24h 后才清的空壳
    _rmDir(dir);
    throw _fsFailure(e, '创建分块会话', { gone: false });
  }
  logger.info('上传', `分块会话已创建: ${id} size=${total} name=${safeFilename}`);
  return { upload_id: id, offset: 0, chunk_size: CHUNK_SIZE, max_bytes: cap };
}

/** 取一个会话（校验归属）。找不到 / 不属于本设备 → null（对外统一"会话不存在"）。 */
function _getOwned(id, deviceId) {
  if (typeof id !== 'string' || !ID_RE.test(id)) return null;
  if (typeof deviceId !== 'string' || !deviceId.trim()) return null;
  const meta = _readMeta(id);
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  // 盘上的 meta 形状校验：坏文件（手改 / 半截写）按「会话不存在」处理，避免后面对 undefined 做运算
  if (meta.device_id !== deviceId.trim()) return null;
  if (!Number.isSafeInteger(meta.size) || meta.size <= 0) return null;
  if (typeof meta.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(meta.sha256)) return null;
  if (typeof meta.filename !== 'string' || typeof meta.mime !== 'string') return null;
  if (meta.state !== 'open' && meta.state !== 'ready') return null;
  return meta;
}

function stat(id, deviceId) {
  const meta = _getOwned(id, deviceId);
  if (!meta) return null;
  return {
    upload_id: id,
    offset: _sizeOf(_partPath(id)),
    size: meta.size,
    state: meta.state,
    chunk_size: CHUNK_SIZE,
  };
}

/**
 * 追加一块。
 * @returns {{ offset:number, received:number }}
 * @throws status 409 时带 offset（客户端据此续传）
 */
function append(id, deviceId, offset, buf) {
  const meta = _getOwned(id, deviceId);
  if (!meta) throw Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });
  if (meta.state !== 'open') {
    throw Object.assign(new Error('这个会话已经收完，不能再追加'), { status: 409, offset: meta.size });
  }
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw Object.assign(new Error('请求体为空：这一块要放原始字节'), { status: 400 });
  }
  if (buf.length > MAX_CHUNK_BYTES) {
    throw Object.assign(new Error(`单块过大：最大 ${Math.floor(MAX_CHUNK_BYTES / 1048576)}MB`), { status: 413 });
  }
  const part = _partPath(id);
  const current = _sizeOf(part);
  if (!Number.isSafeInteger(offset) || offset < 0) {
    throw Object.assign(new Error('offset 必须是非负整数'), { status: 400, offset: current });
  }
  if (offset !== current) {
    // 断点续传的关键：告诉客户端"我这儿到哪了"，它从那儿接着发，别从头再来
    throw Object.assign(new Error(`偏移不对：服务端已收到 ${current} 字节`), { status: 409, offset: current });
  }
  if (current + buf.length > meta.size) {
    throw Object.assign(new Error('这一块超出了声明的文件大小'), { status: 400, offset: current });
  }
  try {
    fs.appendFileSync(part, buf);
  } catch (e) {
    // 目录在 _getOwned 与这里之间被 prune/abort 清掉 → ENOENT → 404 会话不存在（不是 400 + 路径原文）
    throw _fsFailure(e, '追加分块');
  }
  const received = current + buf.length;
  return { offset: received, received };
}

/**
 * 收尾：总字节数 + sha256 都要对上。
 * 不符 → 废掉会话（内容已经不可能是用户那张图了，留着只会让人反复续传出坏文件）。
 */
async function complete(id, deviceId) {
  const meta = _getOwned(id, deviceId);
  if (!meta) throw Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });
  const part = _partPath(id);
  const got = _sizeOf(part);
  if (meta.state === 'ready') return { upload_id: id, offset: got, size: meta.size, ready: true };
  if (got !== meta.size) {
    throw Object.assign(
      new Error(`还没收完：已收 ${got} / ${meta.size} 字节`),
      { status: 409, offset: got },
    );
  }
  let actual;
  try {
    actual = await sha256File(part);
  } catch (e) {
    throw _fsFailure(e, '校验分块内容');
  }
  if (actual !== meta.sha256) {
    _rmDir(_sessionDir(id));
    logger.warn('上传', `分块内容校验失败，会话已作废: ${id}（声明 ${meta.sha256.slice(0, 12)}… 实际 ${actual.slice(0, 12)}…）`);
    throw Object.assign(new Error('文件内容校验失败（sha256 不符），请重新上传'), { status: 400 });
  }
  try {
    _writeMeta(id, { ...meta, state: 'ready', verified_at: Date.now() });
  } catch (e) {
    throw _fsFailure(e, '写会话状态');
  }
  logger.info('上传', `分块会话校验通过: ${id} size=${meta.size}`);
  return { upload_id: id, offset: got, size: meta.size, ready: true };
}

/**
 * 消费一个已就绪的会话：把攒好的字节搬到一个暂存文件，交出 {path, originalname, mimetype, size}。
 * 交出去之后会话目录就删了 —— 同一个 upload_id 不能被用第二次（否则一份字节能入库两条记录，
 * 去重索引会指向被搬走的路径）。
 */
function consume(id, deviceId) {
  const meta = _getOwned(id, deviceId);
  if (!meta) throw Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });
  if (meta.state !== 'ready') {
    throw Object.assign(new Error('这个上传还没完成校验（先调 /complete）'), { status: 409 });
  }
  const part = _partPath(id);
  if (!fs.existsSync(part)) {
    // meta 还在、part 却没了（盘上被并发清理 / 搬走）：会话已经交不出字节 → 清掉空壳回 404，别留到 24h TTL
    _rmDir(_sessionDir(id));
    throw Object.assign(new Error('上传会话不存在或已过期'), { status: 404 });
  }
  const ext = _safeExt(meta.filename);
  const staged = path.join(STAGING_ROOT, `${crypto.randomUUID()}${ext}`);
  try {
    fs.renameSync(part, staged);
  } catch (e) {
    // part 在 existsSync 与 rename 之间被删掉 → 同为「会话已不在」（顺手清空壳）；part 还在就别误删会话
    if (e && e.code === 'ENOENT' && !fs.existsSync(part)) _rmDir(_sessionDir(id));
    throw _fsFailure(e, '交接暂存文件');
  }
  try { fs.chmodSync(staged, 0o600); } catch (e) { /* Windows 无害 */ }
  _rmDir(_sessionDir(id));
  return {
    path: staged,
    originalname: meta.filename,
    mimetype: meta.mime,
    size: meta.size,
  };
}

function abort(id, deviceId) {
  const meta = _getOwned(id, deviceId);
  if (!meta) return false;
  _rmDir(_sessionDir(id));
  return true;
}

/**
 * 会话目录的「最后活动时间」。
 * 目录 mtime 只在建目录 / rename meta.json 时变；每追加一块是 appendFileSync(part)，
 * 只更新 part 文件自己的 mtime。只拿目录 mtime 算 TTL 会把「传了一天、刚又续上一块」
 * 的会话当成 24 小时没用过删掉（口径是「24 小时不用就删」，不是「建了 24 小时就删」）。
 */
function _lastActiveMs(dir) {
  let dirStat;
  try { dirStat = fs.statSync(dir); } catch (e) { return 0; }
  let last = dirStat.mtimeMs;
  try {
    const partStat = fs.statSync(path.join(dir, 'part'));
    if (partStat.mtimeMs > last) last = partStat.mtimeMs;
  } catch (e) { /* part 不在就按目录时间 */ }
  return last;
}

/** 启动/定时清理：过期会话、没被消费的暂存文件（两个根互不牵连，一个失败不影响另一个继续清） */
function prune(now = Date.now()) {
  let removed = 0;
  try {
    for (const name of fs.readdirSync(SESSION_ROOT)) {
      try {
        const dir = path.join(SESSION_ROOT, name);
        const last = _lastActiveMs(dir);
        if (!last) continue;
        if (now - last > SESSION_TTL_MS) { _rmDir(dir); removed += 1; }
      } catch (e) { continue; }
    }
  } catch (e) {
    logger.warn('上传', `清理过期上传会话失败：${e.message}`);
  }
  try {
    for (const name of fs.readdirSync(STAGING_ROOT)) {
      try {
        const p = path.join(STAGING_ROOT, name);
        let st;
        try { st = fs.statSync(p); } catch (e) { continue; }
        if (!st.isFile()) continue;
        if (now - st.mtimeMs > STAGING_TTL_MS) {
          try { fs.unlinkSync(p); removed += 1; } catch (e) { /* ignore */ }
        }
      } catch (e) { continue; }
    }
  } catch (e) {
    logger.warn('上传', `清理上传暂存文件失败：${e.message}`);
  }
  if (removed) logger.info('上传', `清理过期上传会话 ${removed} 项`);
  return removed;
}

let _pruneTimer = null;

/**
 * 每小时清一次过期会话 / 暂存文件。**模块加载即启动**，幂等。
 * 为什么不放在 server.js：server.js 只在启动时调一次 prune()，而 NAS 进程可能几个月不重启；
 * 断在 80% 的会话（最大 500MB）和收尾后没入库的暂存照片会一直躺在 DATA_DIR 里。
 * unref()：定时器不拖住进程退出（CLI / 测试里 require 本模块也不会挂住）。
 */
function startPruneTimer(intervalMs = PRUNE_INTERVAL_MS) {
  if (_pruneTimer) return _pruneTimer;
  const n = Number(intervalMs);
  const ms = Number.isFinite(n) && n > 0 ? Math.max(10, Math.floor(n)) : PRUNE_INTERVAL_MS;
  _pruneTimer = setInterval(() => {
    try { prune(); } catch (e) { /* prune 内部已记日志 */ }
  }, ms);
  if (typeof _pruneTimer.unref === 'function') _pruneTimer.unref();
  return _pruneTimer;
}

function stopPruneTimer() {
  if (_pruneTimer) { clearInterval(_pruneTimer); _pruneTimer = null; }
}

/**
 * 给三个上传接口共用的挂钩：请求里带 `X-PJ-Staged-Upload` 就把分块攒好的文件塞进 `req.file`。
 *
 * @param opts.maxBytes 该接口自己的上限（日记插图 5MB、报告 50MB、相册 500MB）
 * @param opts.check    额外的类型判定，返回 {ok:true} 或 {ok:false, message}
 * @returns true = 已接管（调用方不要再跑 multer）；false = 不是分块收尾，照旧走 multer
 */
function attachStaged(req, res, next, opts = {}) {
  const raw = req.headers['x-pj-staged-upload'];
  if (!raw) return false;
  const id = Array.isArray(raw) ? raw[0] : raw;
  if (typeof id !== 'string') return false;
  const uploadId = id.trim();
  const fail = (status, message, extra) => {
    res.status(status).json(Object.assign({ code: status === 404 ? 1006 : 1001, data: null, message }, extra || {}));
    return true;
  };
  // 分块上传只对设备端口开放：网关/网页请求带这个头没有任何理由，直接拒
  if (!req._deviceChannel) return fail(403, '分块上传只对已配对的自建客户端开放');
  let file;
  try {
    file = consume(uploadId, req.state && req.state.device_id);
  } catch (e) {
    // 带数字 status 的才是服务层有意给的业务错误（consume 的 fs 异常已在 _fsFailure 归一）；
    // 其余未预期异常只记日志、回固定 500 文案 —— e.message 可能是带绝对路径的 fs 原文，不能透给客户端
    if (!e || typeof e.status !== 'number') {
      logger.warn('上传', `分块收尾未预期异常: ${e && e.message ? e.message : e}`);
      return fail(500, '上传服务暂时不可用，请稍后重试');
    }
    return fail(e.status, e.message, e.retryable === true ? { retryable: true } : null);
  }
  const rawMax = Number(opts.maxBytes);
  const maxBytes = Number.isFinite(rawMax) && rawMax > 0 ? Math.floor(rawMax) : MAX_BYTES;
  if (file.size > maxBytes) {
    try { fs.unlinkSync(file.path); } catch (e) { /* ignore */ }
    return fail(413, `文件过大：最大 ${Math.floor(maxBytes / 1048576)}MB`);
  }
  if (typeof opts.check === 'function') {
    let verdict = null;
    try {
      verdict = opts.check(file);
    } catch (e) {
      logger.warn('上传', `分块收尾类型判定异常: ${e && e.message ? e.message : e}`);
      try { fs.unlinkSync(file.path); } catch (err) { /* ignore */ }
      return fail(500, '上传服务暂时不可用，请稍后重试');
    }
    if (verdict && verdict.ok === false) {
      try { fs.unlinkSync(file.path); } catch (e) { /* ignore */ }
      return fail(400, typeof verdict.message === 'string' && verdict.message ? verdict.message : '不支持的文件类型');
    }
  }
  req.file = file;
  req._stagedUploadId = uploadId;
  logger.info('上传', `分块会话已交付给业务接口: ${uploadId} → ${path.basename(file.path)} (${file.size} B)`);
  next();
  return true;
}

startPruneTimer();

module.exports = {
  MAX_BYTES,
  CHUNK_SIZE,
  MAX_CHUNK_BYTES,
  TARGET_MAX_BYTES,
  SESSION_TTL_MS,
  STAGING_TTL_MS,
  PRUNE_INTERVAL_MS,
  capForTarget,
  create,
  stat,
  append,
  complete,
  consume,
  abort,
  prune,
  startPruneTimer,
  stopPruneTimer,
  attachStaged,
  sha256File,
  _roots: { SESSION_ROOT, STAGING_ROOT },
};