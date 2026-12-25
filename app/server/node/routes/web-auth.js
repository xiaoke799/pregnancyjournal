/**
 * Web 访问登录会话路由（挂在 /api/v1 下，0.0.41）
 *
 *   GET  /web-auth/status     登录页/前端壳层用：当前通道、是否已登录、公开展示信息；
 *                             已登录的 Web 会话会拿到会话级 csrf_token（仅内存/sessionStorage）
 *   GET  /web-auth/disclaimer 免责声明全文（唯一真源 services/web-disclaimer.js）
 *   POST /web-auth/login      家庭访问密码登录（仅 Web 端口；失败限流 + 来源校验）
 *   POST /web-auth/logout     退出当前 Web 会话（Web 闸门已校验会话 + CSRF）
 *
 * 这里不返回任何密码哈希/令牌哈希；登录成功只把会话令牌写入 HttpOnly Cookie，
 * csrf_token 单独在 JSON 中返回给前端用于后续请求头。
 */

const express = require('express');
const router = express.Router();
const config = require('../config');
const log = require('../logger');
const webAccess = require('../services/web-access');
const webChannel = require('../services/web-channel');
const webAudit = require('../services/web-audit');
const disclaimer = require('../services/web-disclaimer');

const _blockedAudit = new Map(); // key -> last audit ms（防止攻击刷满审计文件）

function _auditBlockedThrottled(key, fields) {
  const now = Date.now();
  const last = _blockedAudit.get(key) || 0;
  if (now - last < 60000) return;
  if (_blockedAudit.size > 500) _blockedAudit.clear();
  _blockedAudit.set(key, now);
  try { webAudit.record('login_blocked', fields); } catch (e) { /* ignore */ }
}

function _jsonError(res, status, code, message, data) {
  return res.status(status).json({ code, data: data === undefined ? null : data, message });
}

router.get('/web-auth/disclaimer', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ code: 0, data: disclaimer.getDisclaimer(), message: 'success' });
});

router.get('/web-auth/status', (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    const st = webAccess.readSetting();
    const summary = disclaimer.getDisclaimerSummary();
    const base = {
      disclaimer_version: summary.version,
      disclaimer_short: summary.short,
      disclaimer_title: summary.title,
      enabled: st.enabled,
      public_mode: st.public_mode,
      public_origin: st.public_origin || '',
      runnable: webAccess.isRunnableSetting(st),
      has_password: webAccess.hasPassword(),
    };
    if (req._webChannel) {
      const authed = req.state && req.state.auth_source === 'web' && req._webSession;
      const data = {
        ...base,
        channel: 'web',
        authenticated: !!authed,
        is_admin: false,
        can_manage_web: false,
        username: authed ? '家庭访问' : '',
        csrf_token: authed ? req._webSession.csrf : null,
        session_id: authed ? req._webSession.id : null,
        absolute_expires_at: authed ? new Date(req._webSession.expires_at).toISOString() : null,
        idle_days: Math.round(webAccess.IDLE_MS / 86400000),
        absolute_days: Math.round(webAccess.ABSOLUTE_MS / 86400000),
      };
      return res.json({ code: 0, data, message: 'success' });
    }
    const rs = req.state || {};
    const gatewayAdmin = config.APP_MODE === 'dev'
      ? true
      : (rs.auth_source === 'gateway' && rs.is_admin === 'true');
    const data = {
      ...base,
      channel: 'gateway',
      authenticated: !!rs.user_id,
      auth_source: rs.auth_source || 'none',
      is_admin: gatewayAdmin,
      can_manage_web: gatewayAdmin,
      username: rs.username || '',
      csrf_token: null,
      session_id: null,
    };
    return res.json({ code: 0, data, message: 'success' });
  } catch (e) {
    log.error('Web访问', '读取状态失败', { error: e && e.message });
    return _jsonError(res, 500, 1001, '读取访问状态失败，请稍后重试');
  }
});

router.post('/web-auth/login', async (req, res) => {
  if (!req._webChannel) {
    return _jsonError(res, 403, 403, '请通过 Web 访问入口登录家庭访问');
  }
  try {
    const setting = webAccess.readSetting();
    if (!webAccess.isRunnableSetting(setting)) {
      return _jsonError(res, 503, 503, 'Web 访问尚未就绪：请管理员在飞牛桌面检查开关、访问密码与免责声明确认状态');
    }
    const meta = req._webMeta || webAccess.getRequestMeta(req);

    const lim = webAccess.checkLoginLimit(meta.ip);
    if (lim.blocked) {
      res.setHeader('Retry-After', String(lim.retryAfterSec));
      _auditBlockedThrottled(`${lim.scope}:${meta.ip}`, { ip: meta.ip, scope: lim.scope, path: 'login' });
      return _jsonError(res, 429, 429, `尝试过于频繁，请 ${Math.max(1, Math.ceil(lim.retryAfterSec / 60))} 分钟后再试`, { retry_after_s: lim.retryAfterSec });
    }

    // 登录入口没有会话级 CSRF 令牌，用 Sec-Fetch-Site / Origin 挡住跨站登录请求
    if (!webAccess.isSameOriginRequest(req, setting)) {
      try { webAudit.record('login_fail', { ip: meta.ip, reason: 'origin' }); } catch (e) { /* ignore */ }
      return _jsonError(res, 403, 403, '登录请求来源校验失败，请刷新页面后重试');
    }

    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return _jsonError(res, 400, 400, '请求体必须是 JSON 对象');
    }
    const password = body.password;
    if (typeof password !== 'string' || !password) {
      return _jsonError(res, 400, 400, '请输入访问密码');
    }
    if (password.length > 128) {
      return _jsonError(res, 400, 400, '访问密码不正确');
    }

    const ok = await webAccess.verifyPassword(password);
    if (!ok) {
      const after = webAccess.recordLoginFailure(meta.ip);
      try {
        webAudit.record('login_fail', {
          ip: meta.ip,
          reason: 'bad_password',
          blocked: !!after.blocked,
          scope: after.scope || '',
        });
      } catch (e) { /* ignore */ }
      if (after.blocked) {
        res.setHeader('Retry-After', String(after.retryAfterSec));
        return _jsonError(res, 429, 429, `密码错误次数过多，已临时限制；${Math.max(1, Math.ceil(after.retryAfterSec / 60))} 分钟后再试`, { retry_after_s: after.retryAfterSec });
      }
      return _jsonError(res, 401, 401, '访问密码不正确');
    }

    webAccess.recordLoginSuccess(meta.ip);
    // 登录轮换：浏览器带着旧会话 Cookie 时，旧会话立即失效，换发新令牌
    const oldToken = webAccess.getSessionTokenFromRequest(req, meta.secure);
    if (oldToken) {
      try { webAccess.revokeSessionByToken(oldToken); } catch (e) { /* ignore */ }
    }
    const sess = webAccess.createSession({
      ip: meta.ip,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
    });
    res.setHeader('Set-Cookie', webAccess.buildSessionCookie(sess.token, { secure: meta.secure }));
    try {
      webAudit.record('login_success', {
        ip: meta.ip,
        session_id: sess.session.id,
        public_mode: setting.public_mode === true,
        via_proxy: meta.trusted_proxy === true,
      });
    } catch (e) { /* ignore */ }
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      code: 0,
      data: {
        authenticated: true,
        csrf_token: sess.csrf,
        session_id: sess.session.id,
        expires_at: new Date(sess.session.expires_at).toISOString(),
        idle_days: Math.round(webAccess.IDLE_MS / 86400000),
        absolute_days: Math.round(webAccess.ABSOLUTE_MS / 86400000),
        status: webChannel.status(),
      },
      message: '登录成功',
    });
  } catch (e) {
    log.error('Web访问', '登录处理异常', { error: e && e.message });
    return _jsonError(res, 500, 1001, '登录失败，请稍后重试');
  }
});

router.post('/web-auth/logout', (req, res) => {
  if (!req._webChannel) {
    return _jsonError(res, 403, 403, '仅 Web 会话支持退出家庭访问');
  }
  try {
    const meta = req._webMeta || webAccess.getRequestMeta(req);
    const session = req._webSession;
    const token = webAccess.getSessionTokenFromRequest(req, meta.secure);
    if (token) webAccess.revokeSessionByToken(token);
    res.setHeader('Set-Cookie', webAccess.buildClearCookie({ secure: meta.secure }));
    res.setHeader('Cache-Control', 'no-store');
    try { webAudit.record('logout', { ip: meta.ip, session_id: session ? session.id : '' }); } catch (e) { /* ignore */ }
    return res.json({ code: 0, data: { logged_out: true }, message: '已退出家庭访问' });
  } catch (e) {
    log.error('Web访问', '退出登录失败', { error: e && e.message });
    return _jsonError(res, 500, 1001, '退出失败，请稍后重试');
  }
});

module.exports = router;