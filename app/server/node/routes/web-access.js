/**
 * Web 访问管理路由（仅飞牛网关管理员，0.0.41）
 *
 * 挂在 /api/v1 下；Web 通道在 middleware/web-gate.js 已把 /api/v1/web-access/* 整体拒绝，
 * 这里每个路由再挂 requireGatewayAdmin（纵深防御，dev 模式下 Web 通道也不会误放行）：
 *   GET  /web-access/config              配置/监听/会话/最近审计（无密码哈希、无会话令牌/CSRF）
 *   POST /web-access/config              开关、模式（局域网 / 公网反代）、公网地址、免责声明确认
 *   POST /web-access/password            设置/修改/重置访问密码（吊销全部 Web 会话）
 *   POST /web-access/sessions/:id/revoke 踢出单台 Web 会话
 *   POST /web-access/sessions/revoke-all 踢出全部 Web 会话
 *
 * 【稳定性】配置写与密码写都过 write-queue.serialize；监听失败回滚开关并如实返回错误；
 * 关闭/改密/恢复数据库都会清空 Web 会话。所有错误信息不回显密码、哈希、Cookie 或 CSRF。
 */

const express = require('express');
const router = express.Router();
const log = require('../logger');
const db = require('../db');
const webAccess = require('../services/web-access');
const webChannel = require('../services/web-channel');
const webAudit = require('../services/web-audit');
const { DISCLAIMER_VERSION } = require('../services/web-disclaimer');
const { requireGatewayAdmin } = require('../middleware/auth');
const { serialize } = require('../services/write-queue');

function _isPlainObject(o) {
  return o !== null && typeof o === 'object' && !Array.isArray(o);
}

function _operator(req) {
  const s = req.state || {};
  const uid = typeof s.user_id === 'string' ? s.user_id.slice(0, 128) : '';
  const by = (typeof s.username === 'string' && s.username.trim())
    ? s.username.trim().slice(0, 80)
    : (uid || 'admin');
  return { by, uid };
}

function _statusData() {
  return { ...webChannel.status(), audit: webAudit.tail(20) };
}

function _fail(res, status, code, message) {
  return res.status(status).json({ code, data: null, message });
}

router.get('/web-access/config', requireGatewayAdmin, (req, res) => {
  try {
    return res.json({ code: 0, data: _statusData(), message: 'success' });
  } catch (e) {
    log.error('Web访问', '读取 Web 访问配置失败', { error: e && e.message });
    return _fail(res, 500, 1001, '读取 Web 访问配置失败，请稍后重试');
  }
});

router.post('/web-access/config', requireGatewayAdmin, async (req, res) => {
  const body = req.body;
  if (!_isPlainObject(body)) return _fail(res, 400, 400, '请求体必须是 JSON 对象');
  if ('enabled' in body && typeof body.enabled !== 'boolean') return _fail(res, 400, 400, 'enabled 必须是布尔值');
  if ('public_mode' in body && typeof body.public_mode !== 'boolean') return _fail(res, 400, 400, 'public_mode 必须是布尔值');
  if ('public_origin' in body && typeof body.public_origin !== 'string') return _fail(res, 400, 400, 'public_origin 必须是字符串');
  if ('disclaimer_accepted' in body && typeof body.disclaimer_accepted !== 'boolean') {
    return _fail(res, 400, 400, 'disclaimer_accepted 必须是布尔值');
  }

  const operator = _operator(req);
  try {
    const out = await serialize(async () => {
      const prev = webAccess.readSetting();
      const nextMode = 'public_mode' in body ? body.public_mode : prev.public_mode;
      const nextEnabled = 'enabled' in body ? body.enabled : prev.enabled;
      const rawOrigin = 'public_origin' in body ? body.public_origin : prev.public_origin;
      let nextOrigin = '';
      if (nextMode) {
        const norm = webAccess.normalizePublicOrigin(rawOrigin);
        if (!norm.ok) {
          // 只有「保持/开启服务」时才必须给出合法公网地址；关闭操作必须永远可用，
          // 不能让历史损坏/被手改过的 public_origin 把管理员锁死在「关不掉」的状态。
          if (nextEnabled) return { error: { status: 400, code: 400, message: norm.message } };
          nextOrigin = '';
        } else {
          nextOrigin = norm.value;
        }
      }
      const nowIso = new Date().toISOString();

      let ack = prev.disclaimer_ack;
      if (body.disclaimer_accepted === true) {
        ack = { version: DISCLAIMER_VERSION, at: nowIso, by: operator.by, uid: operator.uid };
      }
      const ackOk = !!(ack && ack.version === DISCLAIMER_VERSION);
      const transitioningToPublic = nextMode && (!prev.public_mode || !prev.enabled);
      if (nextMode && nextEnabled) {
        if (!ackOk || (transitioningToPublic && body.disclaimer_accepted !== true)) {
          return {
            error: {
              status: 400,
              code: 400,
              message: '开启公网反代模式前，需要先阅读并勾选同意《免责声明与隐私说明》',
            },
          };
        }
      }

      if (nextEnabled) {
        if (!webAccess.hasPassword()) {
          return { error: { status: 409, code: 1003, message: '请先设置访问密码，再开启 Web 访问' } };
        }
        if (nextMode && prev.password_public_grade !== true) {
          return {
            error: {
              status: 409,
              code: 1003,
              message: '公网反代模式要求访问密码至少 10 位且不是常见弱口令，请先重新设置访问密码',
            },
          };
        }
      }

      const modeChanged = nextMode !== prev.public_mode;
      const originChanged = nextMode && nextOrigin !== prev.public_origin;
      const next = {
        ...prev,
        enabled: nextEnabled,
        public_mode: nextMode,
        public_origin: nextOrigin,
        disclaimer_ack: ack,
        enabled_at: nextEnabled ? (prev.enabled && prev.enabled_at ? prev.enabled_at : nowIso) : prev.enabled_at,
        updated_at: nowIso,
        updated_by: operator.by,
      };
      webAccess.writeSetting(next);
      // 安全相关配置（开关/模式/公网地址/免责声明确认）返回前同步落盘：
      // 避免「接口报已关闭、进程立刻被杀/断电后重启又变成开启」或公网模式被回退。
      try { db.saveDb(); } catch (e) { /* saveDb 内部已记错误；不影响本次响应 */ }

      if (!nextEnabled) {
        webChannel.stopListener();
        const revoked = prev.enabled || modeChanged || originChanged
          ? webAccess.revokeAllSessions('web_disabled', { by: operator.by, audit: false })
          : 0;
        try {
          webAudit.record(prev.enabled ? 'disable' : 'config_change', {
            by: operator.by,
            uid: operator.uid,
            public_mode: nextMode,
            revoked_sessions: revoked,
          });
        } catch (e) { /* ignore */ }
        return { ok: true, message: prev.enabled ? 'Web 访问已关闭，所有 Web 会话已失效' : 'Web 访问配置已保存' };
      }

      // 开启/更新；监听失败要回滚到上一次配置，避免留下「开关开着但端口没起来」的假状态
      const started = await webChannel.startListener();
      if (!started.ok) {
        try { webAccess.writeSetting(prev); db.saveDb(); } catch (e) { /* 回滚失败也要如实返回错误 */ }
        try {
          webAudit.record('enable_fail', {
            by: operator.by,
            uid: operator.uid,
            reason: started.reason || 'listen-failed',
            public_mode: nextMode,
          });
        } catch (e) { /* ignore */ }
        const msg = started.reason === 'listen-failed'
          ? '开启失败：Web 端口可能已被占用或监听地址不可用，请检查 PJ_WEB_PORT / PJ_WEB_HOST 后重试'
          : '开启失败：Web 访问配置未就绪，请检查访问密码、公网地址、免责声明与端口配置';
        return { error: { status: 409, code: 1004, message: msg } };
      }

      if (!prev.enabled || modeChanged || originChanged) {
        // 公网地址或模式变化会改变 Cookie 作用域/Origin 校验口径：旧会话一律失效；
        // 从「已关闭」重新开启时也强制清一次（防异常退出遗留的旧会话文件借开启复活）。
        const revoked = webAccess.revokeAllSessions('web_config_changed', { by: operator.by, audit: false });
        try {
          webAudit.record('config_change', {
            by: operator.by,
            uid: operator.uid,
            public_mode: nextMode,
            public_url: nextOrigin,
            revoked_sessions: revoked,
          });
        } catch (e) { /* ignore */ }
      }
      try {
        webAudit.record(prev.enabled ? 'config_update' : 'enable', {
          by: operator.by,
          uid: operator.uid,
          public_mode: nextMode,
          public_url: nextOrigin,
          port: started.port,
        });
      } catch (e) { /* ignore */ }
      return { ok: true, message: prev.enabled ? 'Web 访问配置已更新' : 'Web 访问已开启' };
    });

    if (out && out.error) return _fail(res, out.error.status, out.error.code, out.error.message);
    return res.json({ code: 0, data: _statusData(), message: out.message || 'success' });
  } catch (e) {
    log.error('Web访问', '保存 Web 访问配置失败', { error: e && e.message });
    return _fail(res, 500, 1001, '保存 Web 访问配置失败，请稍后重试');
  }
});

router.post('/web-access/password', requireGatewayAdmin, async (req, res) => {
  const body = req.body;
  if (!_isPlainObject(body)) return _fail(res, 400, 400, '请求体必须是 JSON 对象');
  if (typeof body.password !== 'string') return _fail(res, 400, 400, '请输入访问密码');
  if (body.public_mode !== undefined && typeof body.public_mode !== 'boolean') {
    return _fail(res, 400, 400, 'public_mode 必须为布尔值');
  }
  const operator = _operator(req);
  try {
    const out = await serialize(async () => {
      const r = await webAccess.setPassword(body.password, { by: operator.by, publicMode: body.public_mode === true });
      if (!r.ok) return { error: { status: 400, code: 400, message: r.message } };
      // setPassword 内部已写一条 password_set 审计（含 by），这里不再重复写第二条同义事件
      return { ok: true, public_grade: r.public_grade === true };
    });
    if (out && out.error) return _fail(res, out.error.status, out.error.code, out.error.message);
    const msg = out.public_grade
      ? '访问密码已设置，所有 Web 会话已失效'
      : '访问密码已设置（当前为局域网强度），所有 Web 会话已失效；开启公网反代模式需要至少 10 位且非常见弱口令的密码';
    return res.json({ code: 0, data: _statusData(), message: msg });
  } catch (e) {
    log.error('Web访问', '设置访问密码失败', { error: e && e.message });
    return _fail(res, 500, 1001, '设置访问密码失败，请稍后重试');
  }
});

router.post('/web-access/sessions/:id/revoke', requireGatewayAdmin, async (req, res) => {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!/^[0-9a-f]{8,32}$/.test(id)) return _fail(res, 400, 400, '会话标识不合法');
  const operator = _operator(req);
  try {
    const out = await serialize(async () => {
      const ok = webAccess.revokeSessionById(id);
      if (!ok) return { error: { status: 404, code: 404, message: '该会话不存在或已失效' } };
      try { webAudit.record('kick', { by: operator.by, uid: operator.uid, session_id: id }); } catch (e) { /* ignore */ }
      return { ok: true };
    });
    if (out && out.error) return _fail(res, out.error.status, out.error.code, out.error.message);
    return res.json({ code: 0, data: _statusData(), message: '已踢出该 Web 会话' });
  } catch (e) {
    log.error('Web访问', '踢出 Web 会话失败', { error: e && e.message });
    return _fail(res, 500, 1001, '踢出会话失败，请稍后重试');
  }
});

router.post('/web-access/sessions/revoke-all', requireGatewayAdmin, async (req, res) => {
  const operator = _operator(req);
  try {
    const out = await serialize(async () => {
      const count = webAccess.revokeAllSessions('manual_revoke_all', { by: operator.by, audit: true });
      return { count };
    });
    return res.json({ code: 0, data: { ..._statusData(), revoked_count: out.count }, message: `已踢出全部 Web 会话（${out.count} 个）` });
  } catch (e) {
    log.error('Web访问', '踢出全部 Web 会话失败', { error: e && e.message });
    return _fail(res, 500, 1001, '踢出全部会话失败，请稍后重试');
  }
});

module.exports = router;