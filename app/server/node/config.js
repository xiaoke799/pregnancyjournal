const path = require('path');

// 日期格式校验正则（YYYY-MM-DD）。注意 JS 的 `$` 会匹配结尾换行前，必须额外卡长度。
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const BAD_TEXT_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;

function _validDateObj(d) {
  return d instanceof Date && Number.isFinite(d.getTime()) ? d : new Date();
}

function _cleanOneLine(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(BAD_TEXT_RE, ' ').trim();
  if (!s || Array.from(s).length > maxLen) return '';
  return s;
}

// 端口解析：只认纯十进制整数并卡 1..65535（allowZero 供设备/发现端口关闭用），非法一律回落默认值。
function parsePort(raw, fallback, allowZero = false) {
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw)) return fallback;
    if (raw === 0 && allowZero) return 0;
    return raw >= 1 && raw <= 65535 ? raw : fallback;
  }
  if (typeof raw !== 'string') return fallback;
  const s = raw.trim();
  if (!/^\d{1,5}$/.test(s)) return fallback;
  const n = Number(s);
  if (n === 0) return allowZero ? 0 : fallback;
  return n >= 1 && n <= 65535 ? n : fallback;
}

// 时区安全的日期校验：纯按年月日判断，不做本地时区→UTC 的转换。
// ⚠️ 旧实现 `new Date(str + 'T00:00:00')` 会按【本地时间】解析，再用 toISOString()（UTC）
// 取回日期；在东八区等 UTC 以东时区会把当天零点回退成前一天，导致**所有合法日期都判为非法**。
// 后果：POST /checkups 恒报「checkup_date 格式无效」，产检建档失败。
function isValidDate(dateStr) {
  if (typeof dateStr !== 'string' || dateStr.length !== 10 || !DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  if (y < 1900 || y > 2100) return false;
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  // setUTCFullYear 避开 Date.UTC(0..99) 被当成 1900+year 的历史坑；仍严格反推年月日
  const dt = new Date(0);
  dt.setUTCHours(0, 0, 0, 0);
  dt.setUTCFullYear(y, m - 1, d);
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// 本地日期 YYYY-MM-DD —— 运行时「今天」的唯一正确取法。
// ⚠️ 绝不能用 `new Date().toISOString().slice(0, 10)`：那是 **UTC**，
// 东八区（及所有 UTC 以东时区）在 00:00~08:00 会算成**前一天**。
// 受影响面：宫缩/胎动会话默认日期、提醒「今天到期」边界、照片归档目录、
// 每日记录默认日期、导出文件名 —— 均曾因此差一天（2026-09-25 统一修复）。
function localToday(d = new Date()) {
  const dt = _validDateObj(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`;
}

// 本地时间戳 "YYYY-MM-DDTHH-mm-ss"（文件名安全：不含冒号/点）。
// 与旧写法 `new Date().toISOString().replace(/[:.]/g,'-').slice(0,19)` 形状完全一致，
// 只是改用本地时间，避免备份/导出目录名在凌晨落到前一天。
function localFileTimestamp(d = new Date()) {
  const dt = _validDateObj(d);
  const p = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${p(dt.getMonth() + 1)}-${p(dt.getDate())}`
       + `T${p(dt.getHours())}-${p(dt.getMinutes())}-${p(dt.getSeconds())}`;
}

// 业务数据根目录：优先 STORAGE_DIR（cmd/main 已导出为 ${TRIM_PKGVAR}/data，持久化、可写），
// 否则退回 process.cwd()/data。
// ⚠️ 关键：生产环境 cwd 是 ${TRIM_APPDEST}/server/node（应用安装目录），
// 如果把照片/报告/导出/备份都写进去，会随升级被覆盖、且用户看不到文件。
const STORAGE_DIR = process.env.STORAGE_DIR || path.join(process.cwd(), 'data');

// 内置只读资源目录（随安装包发布）：checkup_schedule.json / recipes.json /
// food_safety_v3.json / default_checklist_*.json 等。
// ⚠️ 必须与 DATA_DIR 区分开：这些文件是「应用自带的静态知识库」，不是用户数据，
// 一旦被指到 STORAGE_DIR 就会全部读不到（表现为：食材安全空、待产清单初始化空、
// 菜谱只剩兜底数据、产检计划时间轴空）。
// 用 __dirname 解析，避免依赖 cwd（服务可能被以任意工作目录拉起）。
const ASSETS_DIR = process.env.ASSETS_DIR || path.join(__dirname, 'data');

// TRIM_DATA_SHARE_PATHS 的两种形态，/app-config/paths、/app-config/check-path 与下面的 SHARE_DIR
// 共用这一份解析（单一真源）：
//   · 分隔符清单（真机 fnOS 官方注入的是纯路径串，按 path.delimiter 分隔）
//   · JSON 数组：[{ path, label }] 或 ["/路径", …]（旧版 / 自测脚本注入）
// 分隔符必须用 path.delimiter：写死 ':' 会把 Windows 盘符 C:\… 从冒号处切碎（P3-60 同款）。
// JSON 形态下写死 split(':') 会把整串 JSON 当成一个路径：SHARE_DIR 成了不存在的怪目录，
// export.js 的备份落点与 _backupAllowedRoots 允许根跟着偏（P3-77）。
// 返回 [{ path, label }]；path 保留原始写法供展示，做越界判断前调用方再 path.resolve。
// 边界：只接受字符串/数组；单条去控制字符与 NUL、限长 4096；最多 32 条并按 path 去重。
const MAX_SHARE_PATHS = 32;
function sharePathEntries(raw) {
  if (raw == null) return [];
  if (typeof raw !== 'string' && !Array.isArray(raw)) return [];
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (typeof raw === 'string' && !s) return [];
  const out = [];
  const seen = new Set();
  const push = (p, label) => {
    if (out.length >= MAX_SHARE_PATHS) return;
    const cleanPath = _cleanOneLine(p, 4096);
    if (!cleanPath) return;
    if (seen.has(cleanPath)) return;
    seen.add(cleanPath);
    const lb = _cleanOneLine(label, 100) || path.basename(cleanPath) || cleanPath;
    const safeLabel = Array.from(lb).slice(0, 100).join('');
    out.push({ path: cleanPath, label: safeLabel });
  };
  if (Array.isArray(raw)) {
    for (const p of raw) {
      if (typeof p === 'string') push(p);
      else if (p && typeof p === 'object' && !Array.isArray(p)) push(p.path, p.label);
    }
    return out;
  }
  let parsed;
  let isJson = false;
  try { parsed = JSON.parse(s); isJson = true; } catch (e) { /* 不是 JSON：按分隔符清单解析 */ }
  if (Array.isArray(parsed)) {
    for (const p of parsed) {
      if (typeof p === 'string') push(p);
      else if (p && typeof p === 'object' && !Array.isArray(p)) push(p.path, p.label);
    }
    return out;
  }
  if (isJson) {
    // 单条 {"path":…,"label":…} 也接受；JSON 字符串/数字/null 不算清单，别按分隔符乱切
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) push(parsed.path, parsed.label);
    return out;
  }
  for (const p of s.split(path.delimiter)) push(p);
  return out;
}

// 应用共享目录（data-share，用户可在文件管理器中看到并手动取走备份/导出）
const SHARE_DIR = (sharePathEntries(process.env.TRIM_DATA_SHARE_PATHS)[0] || {}).path || '';

const config = {
  SHARE_DIR,
  sharePathEntries,
  STORAGE_DIR,
  // 内置只读知识库目录（菜谱/食材安全/待产清单/产检计划…）——只读，勿写入
  ASSETS_DIR,
  DATABASE_PATH: process.env.DATABASE_PATH || path.join(STORAGE_DIR, 'pregnancyjournal.db'),
  PHOTOS_DIR: process.env.PHOTOS_DIR || path.join(STORAGE_DIR, 'photos'),
  THUMBNAILS_DIR: process.env.THUMBNAILS_DIR || path.join(STORAGE_DIR, 'thumbnails'),
  MEDIA_DIR: process.env.MEDIA_DIR || path.join(STORAGE_DIR, 'media'),
  BACKUPS_DIR: process.env.BACKUPS_DIR || path.join(STORAGE_DIR, 'backups'),
  // 可写状态目录：wecom.json / daily_push_state.json / schedule_dates.json / uploads/ 等
  // 注意：这里**不是**内置资源目录，内置资源请用 config.ASSETS_DIR
  DATA_DIR: process.env.DATA_DIR || STORAGE_DIR,
  STATIC_DIR: process.env.STATIC_DIR || path.join(process.cwd(), 'ui'),
  PORT: parsePort(process.env.TRIM_SERVICE_PORT || process.env.PORT, 3867, false),
  TRIM_SERVICE_PORT: String(parsePort(process.env.TRIM_SERVICE_PORT || process.env.PORT, 3867, false)),
  APP_MODE: process.env.APP_MODE || 'dev',
  // 自建客户端（Android / iOS）专用端口（2026-12-13）。
  // 0 = 不监听。生产由 cmd/main 导出 PJ_DEVICE_PORT=7801。
  // 与统一网关并行：网关走 Unix Socket + NAS 登录态，这条走 TCP + 设备令牌。
  // ⚠️ 它是**面向公网**（经 Tailscale 等）的入口，所以鉴权不能省 —— 见 middleware/auth.js。
  DEVICE_PORT: parsePort(process.env.PJ_DEVICE_PORT, 0, true),
  // 局域网自动发现端口（UDP，2026-12-13）：手机在同一 Wi-Fi 下广播一句，
  // 本机回一句"我在这儿、端口多少"，省掉"输 IP、IP 变了还要重输"。
  // 默认 7802；0 = 不响应。只在「手机客户端」通道开启后才监听（与 DEVICE_PORT 同生共死）。
  DISCOVER_PORT: parsePort(process.env.PJ_DISCOVER_PORT, 7802, true),
  // 设备通道 HTTPS 预留（2026-12-24）：证书/私钥 PEM 文件路径，由部署环境变量注入。
  // 两者都配且可读 ⇒ 设备端口起 TLS（https）；缺任一或读取失败 ⇒ 回落纯 HTTP（现状不变）。
  // ⚠️ 证书/私钥属敏感凭据：路径走环境变量，文件不进仓库（CS-18/CS-28），代码里不写死任何绝对路径。
  // 注意：自签证书不被手机系统信任（客户端默认走系统 CA 校验）；要走真 TLS 需受信证书
  // （CA 签发，或 NAS 已导入受信根的证书）。
  DEVICE_TLS_CERT: process.env.PJ_DEVICE_TLS_CERT || '',
  DEVICE_TLS_KEY: process.env.PJ_DEVICE_TLS_KEY || '',
  // 独立 Web 访问端口（0.0.41）：默认关闭，开启后监听。
  // 0 = 由系统分配端口（仅供回归套件用）；生产默认 7803。
  // 公网反代由用户自行配置 HTTPS；同机反代建议 PJ_WEB_HOST=127.0.0.1。
  WEB_PORT: parsePort(process.env.PJ_WEB_PORT, 7803, true),
  WEB_HOST: process.env.PJ_WEB_HOST || '0.0.0.0',
  APP_VERSION: '0.0.40',
  // FnOS 统一网关模式：优先用 FNOS_SOCKET_PATH（由 cmd/main 导出）
  FNOS_SOCKET_PATH: process.env.FNOS_SOCKET_PATH || '',
  TRIM_APPDEST: process.env.TRIM_APPDEST || '',
  TRIM_PKGVAR: process.env.TRIM_PKGVAR || '',
  TRIM_DATA_SHARE_PATHS: process.env.TRIM_DATA_SHARE_PATHS || '',
  DATE_REGEX,
  isValidDate,
  localToday,
  localFileTimestamp,
  _parsePort: parsePort,
};

module.exports = config;
