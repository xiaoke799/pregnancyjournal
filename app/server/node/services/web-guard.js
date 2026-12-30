/**
 * Web 访问权限矩阵（最小权限）
 *
 * Web 会话（家庭访问密码登录）只开放：日常记录、相册、产检、日记、统计、用药/清单/提醒等
 * 业务读写，以及页面级 PDF / CSV / 相册 / 纪念册导出（GET）。
 *
 * 以下维护/破坏面即使拿到 Web 会话也必须拒绝（服务端强制，前端只是同步隐藏入口）：
 *   · 整库备份/恢复、导入 JSON/目录、恢复 DB、备份列表/定时备份
 *   · 恢复码查询/设置/重置、恢复预览
 *   · NAS 目录浏览/信任目录/存储信息/权限诊断/目录配置（app-config 全部）
 *   · 软件日志、数据对账（NAS 侧）、推送渠道与密钥、自定义推送、同步接口、设备配对与通道开关
 *   · Web 访问自身的配置/密码/会话管理（只允许飞牛网关管理员操作）
 *
 * 采用「导出白名单 + 高风险前缀黑名单」双保险：/export/ 下只有列出的页面级 GET 导出放行，
 * 其余一律拒绝（新增危险导出接口无需改这里也能默认拦住）。
 */

const path = require('path');

const WEB_EXPORT_ALLOWED = new Set([
  '/api/v1/export/csv',
  '/api/v1/export/diary-pdf',
  '/api/v1/export/album-pdf',
  '/api/v1/export/album-weekly-zip',
  '/api/v1/export/checkup-reports-pdf',
  '/api/v1/export/checkup-weekly-zip',
  '/api/v1/export/checkup-keepsake-pdf',
  '/api/v1/export/checkup-reports-zip',
]);

const FORBIDDEN_PREFIXES = [
  '/api/v1/backup',
  '/api/v1/restore',
  '/api/v1/restore-latest',
  '/api/v1/restore-code',
  '/api/v1/browse-dir',
  '/api/v1/trust-dir',
  // NAS 目录浏览/直接按路径导入（相册、检查单、通用文件浏览）：会枚举 NAS 授权目录并读取任意路径，
  // 仅留给飞牛桌面内的管理员/本地网页；Web 会话只能走浏览器本地上传。
  '/api/v1/files',
  '/api/v1/photos/nas',
  '/api/v1/photos/from-nas',
  '/api/v1/storage-info',
  '/api/v1/permission-status',
  '/api/v1/app-config',
  '/api/v1/logs',
  '/api/v1/devices',
  '/api/v1/sync',
  '/api/v1/audit',
  '/api/v1/push',
  '/api/v1/wecom',
  '/api/v1/feishu',
  '/api/v1/dingtalk',
  '/api/v1/bark',
  '/api/v1/uploads',
  '/api/v1/web-access',
];

/**
 * 把请求路径统一成「闸门判定用」的规范形态。
 *
 * 为什么不能只看 req.path 原文：
 *   · 静态文件中间件会先 decodeURIComponent 并折叠 `.`/`//`，所以
 *     `/pair%2ehtml`、`/%2e/pair.html`、`//pair.js` 在 Express 里实际会命中 pair.html/pair.js；
 *     但原文字符串比较拦不住这些等价路径（真机复现过）。
 *   · API 层同理，避免编码/重复斜杠绕过前缀黑名单或导出白名单。
 *
 * 返回 `{ ok:false }` 表示路径非法（坏编码、反斜杠、NUL 或 `..` 段），调用方应直接拒绝。
 */
function normalizePathForGate(rawPath) {
  const raw = String(rawPath || '').split('?')[0].split('#')[0];
  if (!raw.startsWith('/')) return { ok: false, path: '/' };
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch (e) { return { ok: false, path: raw.toLowerCase() }; }
  if (decoded.includes('\0') || decoded.includes('\\')) return { ok: false, path: decoded.toLowerCase() };
  if (/(^|\/)\.\.(\/|$)/.test(decoded)) return { ok: false, path: decoded.toLowerCase() };
  // Windows 会静默吃掉段尾的 `.` / 空格，并解析 `file::$DATA` 这类 NTFS 备用数据流：
  // `/pair.html.`、`/config.`、`/pair.html::$DATA` 在 Windows 上可能命中被禁静态文件，
  // 而 Linux（NAS）不会。统一把这类非规范段判为非法（纯 `.` 段保留给下面的 normalize 折叠，旧用例依赖它）。
  for (const seg of decoded.split('/')) {
    if (seg.includes(':')) return { ok: false, path: decoded.toLowerCase() };
    if (seg.length > 1 && /[. ]$/.test(seg)) return { ok: false, path: decoded.toLowerCase() };
  }
  let p = path.posix.normalize(decoded);
  if (!p.startsWith('/')) p = '/' + p;
  p = p.replace(/\/+$/, '');
  return { ok: true, path: (p || '/').toLowerCase() };
}

function _normPath(pathStr) {
  const n = normalizePathForGate(pathStr);
  return n.ok ? n.path : (String(pathStr || '/').split('?')[0].toLowerCase() || '/');
}

function _under(p, prefix) {
  return p === prefix || p.startsWith(prefix + '/');
}

/**
 * @returns {{ allowed: boolean, reason: string, matched?: string }}
 */
function checkWebPermission(method, rawPath) {
  const norm = normalizePathForGate(rawPath);
  if (!norm.ok) return { allowed: false, reason: 'invalid-path', matched: 'invalid-path' };
  const p = norm.path;
  const m = String(method || 'GET').toUpperCase();
  if (p === '/api/v1/export' || p.startsWith('/api/v1/export/')) {
    if ((m === 'GET' || m === 'HEAD') && WEB_EXPORT_ALLOWED.has(p)) {
      return { allowed: true, reason: 'page-export' };
    }
    return { allowed: false, reason: 'export-not-allowed', matched: '/api/v1/export' };
  }
  // 任何 `.../from-nas` 路由（如 /checkups/:id/reports/from-nas）都按路径读取 NAS 文件，
  // 用后缀规则兜住带动态 id 的路径及未来新增的同类入口。
  if (p.endsWith('/from-nas')) {
    return { allowed: false, reason: 'nas-path-import', matched: '*from-nas' };
  }
  for (const prefix of FORBIDDEN_PREFIXES) {
    if (_under(p, prefix)) return { allowed: false, reason: 'forbidden-prefix', matched: prefix };
  }
  return { allowed: true, reason: 'daily' };
}

function webPermissionGate(req, res, next) {
  const r = checkWebPermission(req.method, req.path);
  if (!r.allowed) {
    return res.status(403).json({
      code: 403,
      data: null,
      message: 'Web 访问仅支持日常记录与页面导出；备份恢复、目录管理、设备配对、推送、日志与 Web 访问配置请在飞牛桌面中操作',
    });
  }
  return next();
}

module.exports = {
  WEB_EXPORT_ALLOWED,
  FORBIDDEN_PREFIXES,
  normalizePathForGate,
  checkWebPermission,
  webPermissionGate,
};