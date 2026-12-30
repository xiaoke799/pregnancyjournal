/**
 * 独立 Web 通道的入口闸门（0.0.41）
 *
 * 只在 `req._webChannel === true`（services/web-channel.js 监听的 7803 端口）时由
 * middleware/auth.js 调用。与统一网关/设备通道完全隔离：
 *   · 进入 Express 前已删除全部 X-Trim-*；这里不读取、也不信任任何网关身份头；
 *   · 网关/7801 端口不认 Web Cookie（其它分支不会调用本模块）；
 *   · 匿名面只留：登录页/静态资源（GET/HEAD）、登录接口、状态与免责声明、最小健康检查；
 *     `/docs`、`/openapi.json`、`/redoc`、`/pair.html`、`/pair.js`、`/ws`、`/config` 在 Web 端口一律拒绝，
 *     且按 decode + POSIX normalize 后的规范路径判定（拦掉 `%2e`、`.`、`//` 等路由等价写法）；
 *   · 已登录会话：所有写请求必须同时通过「同源/Sec-Fetch-Site/公网 Origin」与会话级
 *     `X-PJ-CSRF` 请求头校验，再交给最小权限矩阵（services/web-guard.js）；
 *   · 公网反代模式强制 HTTPS：非 HTTPS 的 API 请求 403、页面请求跳转到配置的公网地址，
 *     仅保留最小健康检查供本机探活；HTTPS 响应带 HSTS。
 */

const webAccess = require('../services/web-access');
const webGuard = require('../services/web-guard');
const webAudit = require('../services/web-audit');

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// 与 server.js 全局兜底保持一致，确保闸门提前返回的 JSON 响应也带完整 CSP。
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'";

function _canonicalOrLower(rawPath) {
  const n = webGuard.normalizePathForGate(rawPath);
  return n.ok ? n.path : String(rawPath || '').split('?')[0].toLowerCase();
}

function _json(res, status, body, extraHeaders) {
  res.status(status);
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) for (const [k, v] of Object.entries(extraHeaders)) res.setHeader(k, v);
  return res.end(JSON.stringify(body));
}

function _isHealth(pathLower) {
  const p = _canonicalOrLower(pathLower);
  return p === '/api/health';
}

function _isAnonApi(method, pathLower) {
  const p = _canonicalOrLower(pathLower);
  if ((method === 'GET' || method === 'HEAD') && _isHealth(p)) return true;
  if ((method === 'GET' || method === 'HEAD') && (p === '/api/v1/web-auth/status' || p === '/api/v1/web-auth/disclaimer')) return true;
  if (method === 'POST' && p === '/api/v1/web-auth/login') return true;
  return false;
}

/** 配置是否处于「可安全对外服务」的状态（单一真源在 services/web-access.js）。 */
function isRunnableSetting(setting) {
  return webAccess.isRunnableSetting(setting);
}

function _blockedStatic(pathLower) {
  const p = _canonicalOrLower(pathLower);
  if (p === '/docs' || p.startsWith('/docs/')) return true;
  if (p === '/openapi.json' || p === '/redoc' || p.startsWith('/redoc/')) return true;
  if (/^\/pair(\.html|\.js)?$/i.test(p)) return true;
  if (p === '/ws' || p.startsWith('/ws/')) return true;
  // FnOS 应用清单（iframe/gatewayPrefix 元数据）只给桌面网关用，Web 通道无需暴露
  if (p === '/config') return true;
  return false;
}

/**
 * 尝试把有效 Web 会话挂到 req 上（用于 status / health 这类「匿名可访问、已登录返回更多」的路由）。
 * 无效/缺失会话不报错、不阻断；调用方决定缓存头与响应。
 */
function _attachSessionIfValid(req, res, setting, meta) {
  if (!isRunnableSetting(setting)) return null;
  const token = webAccess.getSessionTokenFromRequest(req, meta.secure);
  if (!token) return null;
  const session = webAccess.findSession(token);
  if (!session) {
    try { res.setHeader('Set-Cookie', webAccess.buildClearCookies()); } catch (e) { /* ignore */ }
    return null;
  }
  req._webSession = session;
  req.state = {
    user_id: 'web',
    is_admin: 'false',
    username: '家庭访问',
    auth_source: 'web',
    web_session_id: session.id,
    web_session: session,
  };
  return session;
}

function webGate(req, res, next) {
  const method = String(req.method || 'GET').toUpperCase();

  // 纵深防御：即使 web-channel 入口忘了删，这里再删一遍网关头
  delete req.headers['x-trim-userid'];
  delete req.headers['x-trim-isadmin'];
  delete req.headers['x-trim-username'];

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // COOP 只在安全上下文（HTTPS 反代 / 本机 loopback）下发：纯 HTTP 局域网 IP 下浏览器会忽略并打 console error。
  // 判定口径与 TLS/HSTS 一致：可信反代 X-Forwarded-Proto=https 或本机回环 Host。
  const meta = webAccess.getRequestMeta(req);
  req._webMeta = meta;
  const hostHeader = String(req.headers.host || '').trim().toLowerCase();
  const loopbackHost = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(hostHeader);
  if (meta.secure || loopbackHost) res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  req.state = { user_id: '', is_admin: 'false', username: '', auth_source: 'none' };

  const norm = webGuard.normalizePathForGate(req.path);
  if (!norm.ok) {
    return _json(res, 400, { code: 400, data: null, message: '请求路径不合法' });
  }
  const apiPath = norm.path;
  const isApi = apiPath === '/api' || apiPath.startsWith('/api/');

  const setting = webAccess.readSetting();

  // 公网模式：HTTPS 强制（由可信反代的 X-Forwarded-Proto 或 TLS socket 判定）
  if (setting.public_mode) {
    if (meta.secure) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    } else if (!((method === 'GET' || method === 'HEAD') && _isHealth(apiPath))) {
      if (isApi) {
        return _json(res, 403, { code: 403, data: null, message: '公网反代模式要求通过 HTTPS 访问，请检查反向代理与可信代理配置' });
      }
      if (method === 'GET' || method === 'HEAD') {
        // 只用校验通过的归一地址跳转；配置损坏时宁可直接拒绝，也不能重定向到 '/' 造成 HTTP 死循环
        let target = '';
        try {
          const normPub = webAccess.normalizePublicOrigin(setting.public_origin);
          if (normPub.ok) target = normPub.value || '';
        } catch (e) { /* ignore */ }
        if (!target) {
          return _json(res, 403, { code: 403, data: null, message: '公网反代模式的访问地址配置无效，请管理员在桌面端重新保存 Web 访问设置' });
        }
        try { res.setHeader('Cache-Control', 'no-store'); res.redirect(302, target); } catch (e) { res.statusCode = 403; res.end('HTTPS required'); }
        return;
      }
      return _json(res, 403, { code: 403, data: null, message: '公网反代模式要求通过 HTTPS 访问' });
    }
  }

  // 最小健康检查：匿名可用，且不要求配置就绪；带有效会话 Cookie 时补充脱敏 db 摘要（供前端体检）。
  if (isApi && (method === 'GET' || method === 'HEAD') && _isHealth(apiPath)) {
    _attachSessionIfValid(req, res, setting, meta);
    return next();
  }

  // 非 API 静态资源：严禁文档/配对页/WS 路径；只放 GET/HEAD
  if (!isApi) {
    if (_blockedStatic(apiPath)) {
      return _json(res, 404, { code: 404, data: null, message: '资源不存在' });
    }
    if (method === 'GET' || method === 'HEAD') return next();
    return _json(res, 404, { code: 404, data: null, message: '资源不存在' });
  }

  // 匿名 API（状态/免责声明/登录入口）：status 匿名可读，但带有效会话时必须识别登录态
  // （登录页刷新/主界面启动都靠它恢复 authenticated + 会话级 csrf_token）。
  if (method === 'GET' || method === 'HEAD') {
    if (apiPath === '/api/v1/web-auth/disclaimer') return next();
    if (apiPath === '/api/v1/web-auth/status') {
      _attachSessionIfValid(req, res, setting, meta);
      return next();
    }
    if (isApi) {
      // 其它匿名 GET：继续走下面的会话强制（返回 401），不在这里放行
    }
  }
  if (method === 'POST' && apiPath === '/api/v1/web-auth/login') {
    if (!isRunnableSetting(setting)) {
      return _json(res, 503, { code: 503, data: null, message: 'Web 访问尚未就绪：请管理员在飞牛桌面检查开关、访问密码与免责声明确认状态' });
    }
    return next();
  }

  // 其余 API 都必须先满足「服务就绪」
  if (!isRunnableSetting(setting)) {
    return _json(res, 503, { code: 503, data: null, message: 'Web 访问尚未就绪或已关闭，请管理员在飞牛桌面检查配置' });
  }

  const token = webAccess.getSessionTokenFromRequest(req, meta.secure);
  const session = token ? webAccess.findSession(token) : null;
  if (!session) {
    if (token) res.setHeader('Set-Cookie', webAccess.buildClearCookies());
    return _json(res, 401, { code: 401, data: null, message: '请先登录家庭访问' });
  }

  req.state = {
    user_id: 'web',
    is_admin: 'false',
    username: '家庭访问',
    auth_source: 'web',
    web_session_id: session.id,
    web_session: session,
  };
  req._webSession = session;

  // 写请求：浏览器同源校验 + 会话级 CSRF 令牌（缺一不可）
  if (MUTATING.has(method)) {
    if (!webAccess.isSameOriginRequest(req, setting)) {
      try { webAudit.record('csrf_fail', { ip: meta.ip, path: apiPath, reason: 'origin', by: 'web' }); } catch (e) { /* ignore */ }
      return _json(res, 403, { code: 403, data: null, message: '请求来源校验失败，请刷新页面后重试' });
    }
    const providedRaw = req.headers[webAccess.CSRF_HEADER];
    const provided = Array.isArray(providedRaw) ? providedRaw[0] : providedRaw;
    if (!webAccess.verifyCsrf(session, provided)) {
      try { webAudit.record('csrf_fail', { ip: meta.ip, path: apiPath, reason: 'token', by: 'web' }); } catch (e) { /* ignore */ }
      return _json(res, 403, { code: 403, data: null, message: 'CSRF 校验失败，请刷新页面后重试' });
    }
  }

  // 最小权限矩阵
  const perm = webGuard.checkWebPermission(method, apiPath);
  if (!perm.allowed) {
    return _json(res, 403, { code: 403, data: null, message: 'Web 访问仅支持日常记录与页面导出；备份恢复、目录管理、设备配对、推送、日志与 Web 访问配置请在飞牛桌面中操作' });
  }

  return next();
}

module.exports = { webGate, isRunnableSetting, _isAnonApi, _blockedStatic, CSP };