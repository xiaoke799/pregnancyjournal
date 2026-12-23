/**
 * 上传落盘后的逐字节校验 —— 2026-12-13
 *
 * 【为什么还需要这一层】
 * 请求签名（services/device-sign.js）对 multipart 只能锁 `Content-Length` 与路径：
 * 把几百 MB 的请求体先读进内存再算一遍 sha256 不划算，所以文件字节本身**没进签名**。
 * 后果是：同一个 Wi-Fi 下能改包的人，可以在不改大小的前提下把照片内容整体换掉
 * （等长替换），签名照样通过 —— 数据"传进来了"，但不是你要传的那份。
 *
 * 这里的做法：客户端在头里声明 `X-PJ-File-Sha256`（这份文件字节的 sha256），
 * 该头**参与签名**（见 device-sign.js 的 multipart 摘要规则），
 * 服务端落盘后自己算一遍，对不上就删文件并 400。
 * 于是「改文件内容」和「改声明值」两条路都堵上了：
 *   · 改内容 ⇒ 算出来对不上；
 *   · 改声明值 ⇒ 签名对不上（声明值在签名串里）。
 *
 * 【只在设备通道生效】
 * 网页端（走飞牛网关、携带 NAS 登录态）不受影响：它本来就是浏览器直传，
 * 没有共享密钥可签，强迫它带这个头只会把网页版弄坏。
 */

const crypto = require('crypto');
const fs = require('fs');
const log = require('../logger');

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    if (typeof filePath !== 'string' || !filePath) {
      reject(Object.assign(new Error('无效的文件路径'), { code: 'EINVAL' }));
      return;
    }
    const h = crypto.createHash('sha256');
    const rs = fs.createReadStream(filePath);
    rs.on('data', (d) => h.update(d));
    rs.on('error', reject);
    rs.on('end', () => resolve(h.digest('hex')));
  });
}

function _collectFiles(req) {
  const out = [];
  const seen = new Set();
  const add = (f) => {
    if (!f || typeof f.path !== 'string' || !f.path || seen.has(f.path)) return;
    seen.add(f.path);
    out.push(f);
  };
  add(req.file);
  if (req.files) {
    const groups = Array.isArray(req.files) ? req.files : Object.values(req.files);
    for (const g of groups) {
      if (Array.isArray(g)) {
        for (const f of g) add(f);
      } else add(g);
    }
  }
  return out;
}

function _dropFiles(files) {
  for (const f of files) {
    try { if (f && typeof f.path === 'string' && f.path) fs.unlinkSync(f.path); } catch (e) { /* 临时文件清不掉不影响判定 */ }
  }
}

/**
 * 放在 multer 之后、业务处理之前。非设备通道直接放行。
 */
async function verifyUploadedFile(req, res, next) {
  if (!req._deviceChannel) return next();
  const declared = String(req.headers['x-pj-file-sha256'] || '').trim().toLowerCase();
  const files = _collectFiles(req);
  if (!files.length) return next(); // 没带文件：让路由自己回「请上传文件」

  // 一次一个文件：多个文件的摘要没法用一个头表达，硬凑就要改成"逗号分隔的顺序约定"，
  // 那是给自己埋一个"顺序错了却看起来正常"的坑。客户端一张一张传即可。
  if (files.length > 1) {
    _dropFiles(files);
    return res.status(400).json({ code: 400, data: null, message: '设备通道一次只能上传一个文件' });
  }
  // 声明值本身必须是 64 位 hex：空值 / 数组拼接 / 非 hex 直接拒，不再走到「算了文件才说不一致」
  if (!/^[0-9a-f]{64}$/.test(declared)) {
    _dropFiles(files);
    return res.status(400).json({
      code: 1005,
      data: null,
      message: '文件校验失败：缺少或非法的 X-PJ-File-Sha256（需 64 位十六进制）',
    });
  }

  let actual;
  try {
    actual = await sha256File(files[0].path);
  } catch (e) {
    _dropFiles(files);
    log.error('上传', `读取临时文件失败: ${e.message}`);
    return res.status(500).json({ code: 500, data: null, message: '上传失败，请重试' });
  }

  if (actual !== declared) {
    _dropFiles(files);
    log.warn('上传', '文件内容与声明的 sha256 不一致，已丢弃', { declared, actual });
    return res.status(400).json({
      code: 1005,
      data: null,
      message: '文件校验失败：内容与声明的 sha256 不一致（可能被中途篡改），请重传',
    });
  }
  return next();
}

module.exports = { verifyUploadedFile, sha256File };