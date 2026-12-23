/**
 * 分块上传接口（2026-12-13，v0.0.39）—— 只对已配对的自建客户端开放。
 *
 * 四步形状与设计理由见 `services/chunked-upload.js` 文件头。这里只做 HTTP 层：
 * 解析参数、把服务的错误翻译成 {code, message}、把"还差多少"如实回给客户端。
 *
 * ⚠️ 为什么每个入口都要 `deviceOnly`：网页端（网关）没有理由往这里传东西，
 *    它是给弱网手机准备的；放开等于给网页多一条绕过 multer 体积限制的路。
 */

const express = require('express');
const router = express.Router();
const chunked = require('../services/chunked-upload');
const logger = require('../logger');

function deviceOnly(req, res, next) {
  if (!req._deviceChannel) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: '分块上传只对已配对的自建客户端开放',
    });
  }
  const devId = req.state && req.state.device_id;
  if (typeof devId !== 'string' || !devId.trim()) {
    return res.status(403).json({ code: 403, data: null, message: '设备身份缺失，请重新配对' });
  }
  next();
}

function _fail(res, e) {
  // 只把服务层有意抛出的业务错误（带合法 HTTP 4xx/5xx 整数 status）回给客户端；其余未预期异常
  // （fs 报错原文、TypeError、坏 status…）一律记日志 + 固定 500 文案，绝不透出 e.message：
  // Node 的 fs 错误原文带 DATA_DIR 绝对路径（fnos 模式还有 server.js 出口脱敏兜底，dev 模式 / 设备端口这层就是唯一防线）。
  const status = e && Number.isInteger(e.status) && e.status >= 400 && e.status <= 599 ? e.status : 0;
  if (!status) {
    logger.warn('上传', `分块上传未预期异常: ${e && e.message ? e.message : e}`);
    return res.status(500).json({ code: 1001, data: null, message: '上传服务暂时不可用，请稍后重试' });
  }
  const message = typeof e.message === 'string' && e.message ? e.message : '上传失败';
  const body = { code: status === 404 ? 1006 : 1001, data: null, message };
  // 409 一律附上"服务端已收到的字节数"：客户端据此续传，而不是从头再来
  if (status === 409 && typeof e.offset === 'number' && Number.isFinite(e.offset)) body.data = { offset: e.offset };
  // 存储类临时失败（磁盘满 / 只读 / 权限）：显式告诉客户端「字节先留着，等会儿再试」（Android 读 body.retryable）
  if (e.retryable === true) body.retryable = true;
  return res.status(status).json(body);
}

// 1) 建会话：声明整份文件的 size 与 sha256
router.post('/uploads', deviceOnly, (req, res) => {
  try {
    const b = req.body;
    if (!b || typeof b !== 'object' || Array.isArray(b)) {
      return res.status(400).json({ code: 1001, data: null, message: '请求体必须是 JSON 对象（含 filename / size / sha256）' });
    }
    const out = chunked.create({
      deviceId: req.state.device_id,
      filename: b.filename,
      mime: b.mime,
      size: b.size,
      sha256: b.sha256,
      target: b.target,
    });
    res.json({ code: 0, data: out, message: 'success' });
  } catch (e) {
    logger.warn('上传', `建分块会话失败: ${e.message}`);
    _fail(res, e);
  }
});

// 2) 问一句收到哪了（断线重连 / 切后台回来先调这个）
router.get('/uploads/:id', deviceOnly, (req, res) => {
  try {
    const out = chunked.stat(req.params.id, req.state.device_id);
    if (!out) return res.status(404).json({ code: 1006, data: null, message: '上传会话不存在或已过期' });
    res.json({ code: 0, data: out, message: 'success' });
  } catch (e) {
    _fail(res, e);
  }
});

// 3) 追加一块：请求体是原始字节（application/octet-stream），offset 放在查询串里
//    —— 进 pathWithQuery ⇒ 进签名，改 offset 签名就不过。
router.put('/uploads/:id', deviceOnly, (req, res) => {
  try {
    // 只收纯十进制非负整数：Number('')=0、Number('0x10')=16、Number('1e2')=100、Number(['1'])=1 ——
    // 隐式转换会把「没写 offset」「写成别的进制 / 科学计数」当成合法偏移。空串和数组直接 400。
    const rawOffset = req.query.offset;
    const offsetOk = typeof rawOffset === 'string' && /^\d+$/.test(rawOffset) && Number.isSafeInteger(Number(rawOffset));
    if (!offsetOk) {
      return res.status(400).json({ code: 1001, data: null, message: 'offset 必须是非负整数（放在查询串里）' });
    }
    const offset = Number(rawOffset);
    // express.raw 只对 application/octet-stream 生效；不是 Buffer 说明客户端没按约定发
    const buf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!buf) {
      return res.status(415).json({
        code: 1001,
        data: null,
        message: '这一块要用 Content-Type: application/octet-stream 发送原始字节',
      });
    }
    const out = chunked.append(req.params.id, req.state.device_id, offset, buf);
    res.json({ code: 0, data: out, message: 'success' });
  } catch (e) {
    _fail(res, e);
  }
});

// 4) 收尾：总字节数 + sha256 校验
router.post('/uploads/:id/complete', deviceOnly, async (req, res) => {
  try {
    const out = await chunked.complete(req.params.id, req.state.device_id);
    // 审计：这张（敏感）照片是谁传的、多大。只记元数据，不记文件名之外的任何内容。
    try {
      require('../services/device-audit').record('upload', {
        device_id: req.state.device_id,
        bytes: out && (out.size || out.bytes || out.total_bytes),
        upload_id: req.params.id,
        ip: req.ip,
      });
    } catch (e) { /* ignore */ }
    res.json({ code: 0, data: out, message: 'success' });
  } catch (e) {
    logger.warn('上传', `分块收尾失败: ${e.message}`);
    _fail(res, e);
  }
});

// 放弃（用户取消 / 换了一张图）：删掉服务端那半截，别占着盘
router.delete('/uploads/:id', deviceOnly, (req, res) => {
  try {
    const ok = chunked.abort(req.params.id, req.state.device_id);
    if (!ok) return res.status(404).json({ code: 1006, data: null, message: '上传会话不存在或已过期' });
    res.json({ code: 0, data: null, message: 'success' });
  } catch (e) {
    _fail(res, e);
  }
});

module.exports = router;