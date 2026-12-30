const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const fs = require('fs');
const path = require('path');
const os = require('os');
const log = require('../logger');
const { escapeCsv } = require('../services/csv.js');
const { buildStatsExport } = require('../services/stats-export.js');
// ── 重依赖「用到才加载」──────────────────────────────────────────────────────
// 2026-12-12 实测（node v22.23.2，本模块顶层 require 逐个加载）：
//   start 36MB → express 47 → sql.js 48 → pdfkit 57(+9) → pdf-lib 66(+9) → archiver 72(+6)
// 导出（PDF / 相册 / 检查单合集 / ZIP）是低频操作，却让这三个包从开机就常驻 +24MB。
// 改成首次调用时 require：闲时省 24MB，首次导出多几毫秒（用户无感）。
// 护栏：probe_export_lazy_requires（本文件顶层不得再出现这三个包的 require）。
let _pdfkit = null;
let _pdfLib = null;
let _archiver = null;
function pdfkit() {
  if (!_pdfkit) _pdfkit = require('pdfkit');
  return _pdfkit;
}
// pdfkit 只能「生成」新页，不能把已有 PDF 的页面并进来；检查单合集里用户上传的 PDF
// 原报告靠 pdf-lib 的 copyPages 按序拼接（纯 JS、无原生依赖）。
function pdfLib() {
  if (!_pdfLib) _pdfLib = require('pdf-lib');
  return _pdfLib;
}
function zipArchiver() {
  if (!_archiver) _archiver = require('archiver');
  return _archiver;
}
const pathGuard = require('../services/path-guard');
const diaryImages = require('../services/diary-images');
// fnOS 开放 API（授权目录实时查询 / 按用户查文件权限 / 语义化路径）。
// 官方文档：developer.fnnas.com/api/authorization/\*。所有能力都允许不可用，调用方必须降级。
const openApi = require('../services/open-api');
// 导出落点的「当前用户能不能写」判定（纯函数，三条分支见模块注释）
const writeGate = require('../services/export-write-gate');
// 备份文件的唯一化写入器（同源只复制一次、同名不同源加后缀、计数=真实落盘数）
const { createBackupFileWriter } = require('../services/backup-files');
const gestationalCalculator = require('../services/gestational-calculator');
const reportMeta = require('../services/report-meta');
// 恢复码：会覆盖数据的那 5 条接口先校验口令（防误恢复），见文件头注释
const restoreCode = require('../services/restore-code');
// 忘记恢复码的「清空」出口是本文件唯一挂管理员闸门的路由，用【具名】引入（别改成整体 require）
// 恢复码的查询/设置只接受网页端网关身份，设备令牌一律 403（设备不能探/改恢复码）
const { requireAdmin, requireBrowserUser } = require('../middleware/auth');
// app_config 的写都排队，避免与其它配置写撞车
const { serialize } = require('../services/write-queue');

/**
 * 整库导入/恢复成功后的统一收尾（0.0.41）：
 *   · Web 访问会话一律失效（恢复进来的旧配置/旧密码不能让既有浏览器会话继续有效）；
 *   · 按恢复后的 web_access_setting 重新对齐 Web 端口监听（该停的停、该起的起，异常不影响恢复结果）。
 * 这两步都是旁路安全动作，失败只记日志，绝不改写已完成的恢复响应。
 */
function _afterDbRestored(reason) {
  try {
    require('../services/web-access').revokeAllSessions(`db_restore:${reason}`, { by: 'system' });
  } catch (e) {
    log.warn('Web访问', `恢复后清空 Web 会话失败: ${e && e.message}`);
  }
  try {
    require('../services/web-channel').reconcile(`restore:${reason}`);
  } catch (e) {
    log.warn('Web访问', `恢复后对齐 Web 端口失败: ${e && e.message}`);
  }
}

// ============================================================================
// 破坏性操作的闸门（2026-12-07 定版：**身份闸门 → 恢复码**）
//
// 本文件的接口只分两档，**不要混**：
//   🔴 会覆盖/抹掉现有数据 ⇒ 必须带对**恢复码**（不是管理员）：
//      /restore、/restore-latest、/export/import-json、/export/import-dir、/export/restore-db。
//      这五条都走 `services/restore-code.js` 的 `checkOrMessage()`：
//      没设过码 ⇒ 拒绝（fail-closed）；码不对 ⇒ 403 且**一行数据都不动**。
//   🟢 其余全部只 verifyAuth —— 备份、导出（CSV / 日记 PDF / 相册 / 检查单）、目录浏览与下载、
//      信任授权目录、`/backup-db`。这些不动现有数据，属于日常功能，给家人用。
//
// 为什么不用 requireAdmin：家里共用一台 NAS，谁都不是外人；真实事故是「手滑点了恢复，
//   整库被旧备份盖掉」，而不是「有人越权」。用口令挡误触，比用身份挡更贴合实际。
//   （早先两版收口都试过管理员闸门，家人恢复不了自己的数据，反而成了障碍。）
//
// 仍保留管理员判定的地方（两处，都不参与「能不能恢复」的判断）：
//   - `/restore-code/reset`：**忘记恢复码**的出路。fail-closed 的代价是「忘了就永远恢复不了」，
//     所以给管理员留一个「清空恢复码」的出口。清空后**仍然不能恢复**（回到「没设码」），
//     必须先重设一个码 —— 出口只解开死锁，不拆闸门。
//   - `/permission-status` 的 `is_admin`、`/storage-info` 的 `diag`：诊断信息的可见性，
//     与「能不能恢复」无关。
// 🟡 /storage-info 只需 verifyAuth（日常字段：默认备份落点 / 授权目录 / 手动目录），
//    但它的 `diag` 含环境指纹（pid/uid/gid、Node 版本、TRIM_* 原始值、安装目录文件名），
//    由 `_canSeeDiagnostics(req)` 单独分档：只有管理员拿得到，普通成员回 null。
// ============================================================================

// 导入/恢复端点的最大请求体大小（50MB），防止内存耗尽
// ⚠️ 必须与 `server.js` 里 `express.json({ limit: '50mb' })` **保持一致**。
// 原来这里写 100MB，而 express 在 50MB 就已经 413 —— 用户传 60MB 备份时看到的是
// 「服务器内部错误」，而不是这一行的「导入数据过大」提示，两个上限各说各话。
const MAX_PAYLOAD_BYTES = 50 * 1024 * 1024;
const MAX_PAYLOAD_MB = Math.round(MAX_PAYLOAD_BYTES / 1024 / 1024);

/**
 * 恢复/导入侧 `data.json` 的体积上限（P2-3）。
 *
 * 列表侧早就有 8MB 门槛（`_BACKUP_META_MAX_JSON`），但那是「只取元信息、不解析」；
 * **真正把整份 data.json 读进来做 JSON.parse 的三个入口一个上限都没有**
 * （`/export/import-dir`、`/restore`、`/restore-latest`）。放一个几百 MB 的
 * data.json 进备份目录，JSON.parse 会先吃掉数倍于文件体积的堆，进程直接 OOM 重启 ——
 * 恢复现场变成「点了恢复 → 应用没了」。
 *
 * 64MB 对家庭数据是极大的余量（一胎九个月的全部记录 + 文本插图映射通常 < 5MB），
 * 超过它就明确拒绝，而不是赌内存够。
 */
const RESTORE_JSON_MAX_BYTES = 64 * 1024 * 1024;

/** 读备份 data.json：先看体积再解析。超限抛 code=JSON_TOO_LARGE，调用方按语义回文案。 */
function readBackupJson(dataFile) {
  const st = fs.statSync(dataFile);
  if (st.size > RESTORE_JSON_MAX_BYTES) {
    const err = new Error(
      `data.json 体积 ${Math.round(st.size / 1024 / 1024)}MB 超过上限 `
      + `${Math.round(RESTORE_JSON_MAX_BYTES / 1024 / 1024)}MB，已拒绝导入（避免撑爆内存）`
    );
    err.code = 'JSON_TOO_LARGE';
    throw err;
  }
  return JSON.parse(fs.readFileSync(dataFile, 'utf-8'));
}

// 相册 PDF 的内存口径（2026-12-06 压测）：峰值 RSS ≈ 源字节 × 2.1。
// pdfkit 必须把每张图的字节作为文档级 XObject 留着，bufferPages 关不掉；
// 整本导出按「全库」判上限，按周分册按「单册」判 —— 两处共用同一组常量。
const SRC_BYTES_LIMIT = 400 * 1024 * 1024;   // 约 80 张 5MB 原图
const PEAK_FACTOR = 2.1;

// 备份前置水位线（2026-12-08 加）：真机上单份完整备份约 380 MB，20G 数据盘写成 4 份就 99% 满。
// 盘满时后置校验只会回「备份校验失败，已删除损坏文件」，用户已经白等几分钟；
// 而且复制过程会顺手吃掉应用自己写库/写日志的空间。留 300 MB 缓冲，够一次小备份或一次回滚。
const MIN_FREE_BYTES_FOR_BACKUP = (() => {
  // 允许环境变量覆盖，只为护栏能造出「水位不足」的真实场景；
  // 生产不设这个变量，永远走 300 MB 默认线。
  const mb = Number(process.env.PJ_MIN_FREE_FOR_BACKUP_MB);
  return Number.isFinite(mb) && mb > 0 ? Math.floor(mb * 1024 * 1024) : 300 * 1024 * 1024;
})();

/**
 * 探一个路径所在文件系统的容量（best-effort）。
 * 宿主机不支持 statfs（老 Node / 特殊挂载）时回 null，调用方必须按「查不到就放行」处理 ——
 * 与 `/permission-status` 的降级口径一致：不能因为探不到就把「不能写」当结论。
 */
function probeDiskUsage(p) {
  try {
    if (!fs.statfsSync) return null;
    const st = fs.statfsSync(p);
    const total = Number(st.blocks) * Number(st.bsize);
    const free = Number(st.bavail) * Number(st.bsize);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(free)) return null;
    return {
      path: p,
      total_bytes: total,
      free_bytes: free,
      used_pct: Math.round(((total - free) / total) * 1000) / 10,
    };
  } catch (e) {
    return null;
  }
}
// 认证中间件：fnOS 部署下由统一网关（app 级 authMiddleware）注入已认证身份。
// ⚠️ 原实现是彻底的空操作（只打个 dev 日志就 next()），等于没有校验；
//    这里补一道「必须存在已认证身份」的兜底，避免该中间件退化成摆设：
//    · fnos 生产模式：authMiddleware 已强制要求网关 Header，这里再确认一次身份非空；
//    · dev 开发模式：authMiddleware 会兜底成 local_user，本地调试不受影响。
function verifyAuth(req, res, next) {
  const st = req.state || {};
  if (!st.user_id) {
    log.warn('安全', `verifyAuth 拒绝：缺少已认证身份 ${req.method} ${req.path}`);
    return res.status(401).json({ code: 401, data: null, message: 'Unauthorized' });
  }
  if (config.APP_MODE === 'dev' && st.auth_source === 'fallback') {
    log.warn('安全', 'verifyAuth：开发模式使用本地兜底身份（无网关 Header）');
  }
  next();
}

const ALL_TABLES = [
  'pregnancy', 'prenatal_checkup', 'custom_checkup', 'checkup_photo',
  'checkup_report', 'lab_result', 'daily_record', 'contraction_session',
  'contraction', 'pregnancy_photo', 'diary_entry', 'checklist',
  'checklist_item', 'reminder', 'fetal_movement_session', 'fetal_movement',
  'habit_checkin', 'supplement_checkin', 'app_config', 'schedule_dates',
  'dose_plan', 'dose_checkin',
  // 月子每日恢复记录（2026-12-11）。与 daily_record 分表，恢复时按本表整表替换；
  // 老备份没有这张表 ⇒ 按「缺表跳过」处理，不会清掉现有月子数据。
  'postpartum_record',
  // 推送流水（设置页「推送记录」与手动重试都读它）。补入备份：
  //  · 纯新增 —— 老备份里没有这张表，恢复时按「缺表跳过」处理，不会清空现有记录；
  //  · 新备份恢复时按「恢复至该备份状态」语义整表替换，与其它表一致。
  'push_log',
  // 手机端设备凭据（2026-12-13）。**只有 sha256 哈希**，明文令牌从不落库，
  // 所以备份里带着它不会泄露任何可直接用的凭据；恢复后已配对的手机继续可用。
  'device',
  // 增量同步的内部状态（2026-12-13）：
  //  · sync_receipt   —— op 回执（30 天），恢复后"重发过的 op"仍能判成重复；
  //  · sync_conflict  —— 未解决的冲突，恢复不能把"等人决定"的事吞掉；
  //  · sync_tombstone —— 删除留痕，恢复后手机端才能知道那些行是被删了而不是漏了；
  //  · sync_mute      —— 单行静音开关（恢复期间不许把"整表清空"当删除发出去）。
  // 恢复时会清空 tombstone 并把数据代次 +1，所以这几张表**只用来留档**，
  // 不会让手机端收到一堆假的删除。
  'sync_receipt', 'sync_conflict', 'sync_tombstone', 'sync_mute',
];

// 恢复备份里的 files/config/\* 时的落点分流：
//  · 可写状态文件（企业微信配置、推送状态）→ config.DATA_DIR（持久化目录）
//  · 内置只读知识库（菜谱/食材安全/产检计划）→ config.ASSETS_DIR（安装目录，写失败仅告警）
// ⚠️ 每新增一个「用户在界面上填写、存在 DATA_DIR 的配置文件」都必须登记进来，
// 否则恢复时会走 else 分支落到 ASSETS_DIR（安装目录）：那里随升级被覆盖，
// 用户填的东西等于没了。飞书渠道就是漏了这一条出的线上问题（2026-09-26 修）。
const WRITABLE_CONFIG_FILES = new Set([
  'wecom.json',
  'feishu.json',
  'dingtalk.json',
  'bark.json',
  'daily_push_state.json',
  'schedule_dates.json',
  // 用户在「备份/导出 → 手动指定目录」里添加的目录（写入测试通过才记下来）。
  // 同属用户填写的配置：不登记就会被当成内置资源写到安装目录，升级即丢。
  'trusted_dirs.json',
  // 自定义推送出口（多条 HTTP 接口 / 多个 Bark，2026-12-22 新增）。
  // 存在 DATA_DIR/push-custom.json：里面有用户填的推送地址、请求头与密钥。
  // 漏登记的后果：① 不进备份 ⇒ 换机恢复后自定义出口全丢；② 恢复时落到 ASSETS_DIR ⇒ 升级即丢。
  'push-custom.json',
  // 定时全量备份的配置与运行状态（2026-12-23 新增，services/backup-schedule.js 读写）。
  // 存 DATA_DIR/backup_schedule.json：里面有用户选的目标目录 / 频率 / 保留份数。
  // 漏登记的后果与上面相同：不进备份 ⇒ 换机恢复后定时备份设置全丢；恢复时落到 ASSETS_DIR ⇒ 升级即丢。
  'backup_schedule.json',
]);

// 内置知识库：随安装包发布、随升级更新的「只读资源」，不是用户数据。
// ⚠️ 恢复备份时**绝不覆盖**它们（只在文件缺失时补写）：
// 备份里带的往往是**旧版本**的副本（菜谱更少、食材库更薄、产检表结构更旧），
// 一旦覆盖，用户就会遇到「恢复了备份，内容反而退回旧版」——静默、无提示、且难以自查。
// 曾经踩过同类的「升级后内置知识库丢失」，正是同一类问题的另一面。
const BUILTIN_RESOURCE_FILES = new Set([
  'checkup_schedule.json', 'recipes.json', 'food_safety_v3.json',
  // 同类只读资源：产检子项旧名归一表、待产清单模板（随包发布、随升级更新，非用户数据）。
  // 目前备份侧不打包它们（见下方 configSources），登记在此是防御性的：
  // 一旦今后被纳入备份，恢复时也不会用旧副本把新版覆盖回去。
  'checkup_subitem_aliases.json',
  'default_checklist_hospital.json', 'default_checklist_confinement.json',
  'default_checklist_delivery_room.json',
]);

/**
 * 把备份里的 files/config/ 回写到 DATA_DIR / ASSETS_DIR。
 * @returns {{copied:number, kept:string[]}} copied = 真正写进去的个数；
 *   kept = **有意没覆盖**的内置知识库（recipes / food_safety 等随版本升级的只读资源）。
 *   2026-12-17 第 87 轮：原来只返回数字，于是「备份清单 25 个文件、恢复完只剩 22 个」的样子
 *   让用户以为丢了 3 份，实际是 3 个内置知识库被保留。数字必须能自证。
 */
function restoreConfigDir(srcConfigDir) {
  if (!fs.existsSync(srcConfigDir)) return { copied: 0, kept: [] };
  let n = 0;
  const skipped = [];
  for (const fn of fs.readdirSync(srcConfigDir)) {
    const src = path.join(srcConfigDir, fn);
    try {
      if (!fs.statSync(src).isFile()) continue;
      const destDir = WRITABLE_CONFIG_FILES.has(fn) ? config.DATA_DIR : config.ASSETS_DIR;
      const destPath = path.join(destDir, fn);
      if (BUILTIN_RESOURCE_FILES.has(fn) && fs.existsSync(destPath)) {
        skipped.push(fn);
        continue;
      }
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(src, destPath);
      n++;
    } catch (e) {
      log.warn('恢复', `配置文件回写失败 ${fn}: ${e.message}`);
    }
  }
  if (skipped.length) {
    log.info('恢复', `保留当前版本的内置知识库，未被旧备份覆盖: ${skipped.join(', ')}`);
  }
  return { copied: n, kept: skipped };
}


// 读一张表进备份/导出。
// 🔴 2026-12-11 修（台账 P2-1）：旧实现 `catch { return [] }` 把「读失败」和「表是空的」
//    混成同一件事 ⇒ 数据库读出错（锁超时、页损坏、SQL 变)时备份**少一整张表**仍然报成功，
//    用户拿到一份「看起来完整」的备份，恢复后才发现数据缺一块。
//    现在只对**表不存在**（老库结构漂移，属于预期）降级为空数组，其余错误一律抛出，
//    由路由的 catch 转成非 0 的业务码 —— 备份失败必须失败，不许静默残缺。
function readTable(table) {
  try {
    return db.queryAll(`SELECT * FROM ${table}`);
  } catch (e) {
    const msg = String((e && e.message) || e || '');
    const missingTable = /no such table/i.test(msg);
    if (!missingTable) {
      log.error('导出', `读取表 ${table} 失败（不是缺表，按失败处理）`, { error: msg });
      throw e;
    }
    log.warn('导出', `表 ${table} 不存在，按 0 行处理（老库结构漂移）`, { error: msg });
    return [];
  }
}

// 备份/导出可能的落点。**必须与 /backup、/export/backups、/restore-latest 的候选目录保持一致**，
// 否则会出现「列表里能看到备份，点恢复却提示超出备份目录范围」——生产环境（配了 data-share）必现。
function _backupAllowedRoots() {
  return [
    config.SHARE_DIR ? path.join(config.SHARE_DIR, 'backups') : null,
    config.BACKUPS_DIR,
    path.join(config.DATA_DIR || '.', 'backups'),
    path.join(config.PHOTOS_DIR || '.', '..', 'backups'),
  ].filter(Boolean).map(p => path.resolve(p));
}

// 解析系统注入的「冒号分隔路径列表」。
// 生产环境是 fnOS（Linux），路径形如 /vol1/@appshare/x，用 ':' 分隔没问题；
// 但 Windows 盘符自带冒号（C:\x），按 ':' 切会把路径切成两半，
// 所以本机开发/自测时改按 ';' 切（与 Windows PATH 风格一致）。
function _splitPathList(raw) {
  const s = String(raw || '').trim();
  if (!s) return [];
  const sep = process.platform === 'win32' ? ';' : ':';
  return s.split(sep).map(x => x.trim()).filter(Boolean);
}

// 用户在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里添加的文件夹。
// 系统通过 TRIM_DATA_ACCESSIBLE_PATHS 注入，manifest 的 disable_authorization_path=false
// 就是打开这个入口的开关（我们已经是 false）。**授权是用户动作，应用无权代替**。
// ⚠️ 环境变量只在进程启动时注入一次 ⇒ 用户中途授权后这里读不到（老版本必须重启应用）。
//    真正的解法是运行时调开放 API `trim.file.getSharedAccessibleFolders`（见 /permission-status
//    与 services/open-api.js）。本函数保留为「开放 API 不可用时」的同步兜底。
function _accessibleRoots() {
  return _splitPathList(process.env.TRIM_DATA_ACCESSIBLE_PATHS).map(p => path.resolve(p));
}

// 存储卷根目录（/vol1 ~ /vol10）。用于「用户还没在应用设置里授权任何目录」时的兜底：
// 仍能浏览并选择。真正的写入权限由飞牛的系统 ACL 把关（应用以专用低权限用户运行），
// 能写进去即说明该用户对该目录确实有写权限。
function _volumeRoots() {
  const out = [];
  for (let i = 1; i <= 10; i++) {
    const vol = `/vol${i}`;
    try { if (fs.existsSync(vol) && fs.statSync(vol).isDirectory()) out.push(vol); } catch { /* skip */ }
  }
  return out;
}

// 「导出备份到指定目录」允许写入的范围。
// = 备份落点 ∪ 用户授权目录 ∪ 共享目录 ∪ 存储卷根。
// **必须与 GET /browse-dir 能列出的 roots 保持一致**，否则用户会遇到「能选却提示不允许导出」。
// 老版本这里完全没校验，等于把「往任意路径写文件」暴露给了接口调用方。
function _exportAllowedRoots() {
  return [
    ..._backupAllowedRoots(),
    ..._accessibleRoots(),
    config.SHARE_DIR ? path.resolve(config.SHARE_DIR) : null,
    ..._volumeRoots(),
    // 用户手动指定、并通过了真实写入测试的目录（见 /trust-dir）
    ..._readTrustedDirs(),
  ].filter(Boolean).map(p => path.resolve(p));
}

// 「列出备份 / 一键恢复 / 指定目录恢复」时搜索 backup_* 子目录的范围（读侧）。
// = 备份落点 ∪ 用户授权目录 ∪ 手动确认目录 ∪ 共享目录根。
// 存在的意义：写侧（POST /backup）用 _exportAllowedRoots() 允许导出到授权目录，读侧若仍只认
// 备份落点，就会出现「导出提示成功、列表里却看不到、也无法恢复」——2026-09-23 修的就是这个。
// **刻意不含 /vol1~10 整个卷**：那是「导出」时的兜底可写范围，逐卷遍历找备份代价过高
// （卷下动辄几十万文件）。用户主动导出的备份必然落在上面这几类目录之内，所以够用。
function _backupSearchRoots() {
  const roots = [
    ..._backupAllowedRoots(),
    ..._accessibleRoots(),
    ..._readTrustedDirs(),
    config.SHARE_DIR ? path.resolve(config.SHARE_DIR) : null,
  ].filter(Boolean).map(p => path.resolve(p));
  // 去重：同一个目录可能同时命中多个来源（如 授权目录 = 共享目录）
  return [...new Set(roots)];
}

// ===== 备份「快照元信息」：真实体积 / 行数 / 文件数 / 内容时间（2026-12-08 04:40 轮）=====
// 起因是两个都只有真机才看得见的坑：
//  ① 旧 GET /export/backups 直接 `statSync(目录)`，size 恒为 4096（目录项本身的大小）。
//     真机上 576KB / 576KB / 380MB 三份备份在接口里长得一模一样，谁也判断不出「备份吃了多少盘」。
//  ② created_at 取目录 mtime ⇒ 把旧备份 `cp` 进备份目录，mtime 就变成「现在」，
//     /restore-latest 会认定它是最新的，静默把三个月前的数据盖回来。
//     （12-08 03:00 那次「9 月备份被恢复进生产库」，机制上是同一个错误。）
// 口径：内容时间以 data.json 的 `exported_at` 为准；缺 data.json / JSON 损坏（真·损坏备份）才退回 mtime，
// 这样损坏备份仍然能被 restore-latest 选中并给出「备份数据损坏」的明确报错，而不是被静默跳过。
const _BACKUP_META_MAX_JSON = 8 * 1024 * 1024; // 超过 8MB 的 data.json 不解析（只报体积与时间）

function _dirBytes(dir) {
  let total = 0;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries = [];
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const fp = path.join(cur, e.name);
      if (e.isDirectory()) { stack.push(fp); continue; }
      try { total += fs.statSync(fp).size; } catch { /* 单个文件读不到就不计入 */ }
    }
  }
  return total;
}

function _backupMeta(dirPath) {
  const meta = { size: 0, rows: null, files: null, snapshot_at: null, data_ok: false };
  try { meta.size = _dirBytes(dirPath); } catch { /* 留 0 */ }
  try {
    const st = fs.statSync(path.join(dirPath, 'data.json'));
    if (st.size > 0 && st.size <= _BACKUP_META_MAX_JSON) {
      const raw = JSON.parse(fs.readFileSync(path.join(dirPath, 'data.json'), 'utf-8'));
      if (raw && raw.tables && typeof raw.tables === 'object') {
        meta.data_ok = true;
        let rows = 0;
        for (const v of Object.values(raw.tables)) { if (Array.isArray(v)) rows += v.length; }
        meta.rows = rows;
        const fmTotal = raw.file_manifest ? Number(raw.file_manifest.total) : NaN;
        meta.files = Number.isFinite(fmTotal) ? fmTotal : null;
        if (typeof raw.exported_at === 'string' && !Number.isNaN(Date.parse(raw.exported_at))) {
          meta.snapshot_at = raw.exported_at;
        }
      }
    }
  } catch { /* 缺 data.json / 坏 JSON：下面退回 mtime */ }
  if (!meta.snapshot_at) {
    try { meta.snapshot_at = fs.statSync(dirPath).mtime.toISOString(); } catch { /* 留 null */ }
  }
  return meta;
}

/** 排序/挑「最新」的唯一键。列表与 restore-latest 必须共用，否则「列表第一份」≠「实际会被恢复的那份」。 */
function _backupSortKey(meta) {
  const t = Date.parse(meta && meta.snapshot_at);
  return Number.isNaN(t) ? 0 : t;
}

// 排查用：把「应用进程实际看到的环境」摊开。
// 背景：用户在飞牛应用中心给应用添加了授权目录，但应用这边读不到 —— 到底是
// ①环境变量根本没下发、②下发了下发成了别的名字、③还是应用启动早于授权（环境变量只在进程启动时注入）
// 光看代码猜不出来，必须让应用自己把真实值报出来。只回传 TRIM_* 路径/版本/用户名，
// 任何像 token/secret 的键一律打码，避免凭据外泄。
/**
 * 诊断信息只给管理员（dev 模式放行，与 middleware/auth.js 的 requireAdmin 同一口径）。
 * 🔴 `_buildDiagnostics()` 回的是 pid/uid/gid、Node 版本、全部 TRIM_* 环境变量原始值、
 *    应用安装目录与共享目录的文件名列表、网关注入的授权路径 —— 这些对排查
 *    「授权目录没下发」有用，但**不是每个家庭成员账号都该看到的环境指纹**。
 *    与 `/api/health` 的「匿名只回最小集」是同一条口径，别再让 `/storage-info` 当后门。
 */
function _canSeeDiagnostics(req) {
  if (config.APP_MODE === 'dev') return true;
  return (req.state || {}).is_admin === 'true';
}

function _buildDiagnostics() {
  const trimKeys = Object.keys(process.env).filter(k => k.startsWith('TRIM_')).sort();
  const envDump = {};
  for (const k of trimKeys) {
    if (/TOKEN|SECRET|PASS|KEY/i.test(k)) { envDump[k] = '(已隐藏)'; continue; }
    envDump[k] = process.env[k];
  }

  const appName = process.env.TRIM_APPNAME || 'pregnancyjournal';
  const appDir = `/var/apps/${appName}`;
  const appShareDir = path.join(appDir, 'share');
  const readDirSafe = (p) => {
    try { return fs.readdirSync(p).slice(0, 60); } catch (e) { return null; }
  };

  return {
    started_at: new Date(Date.now() - process.uptime() * 1000).toISOString(),
    uptime_sec: Math.round(process.uptime()),
    pid: process.pid,
    uid: typeof process.getuid === 'function' ? process.getuid() : null,
    gid: typeof process.getgid === 'function' ? process.getgid() : null,
    platform: process.platform,
    node: process.version,

    // 原始值 —— 空/null 就说明「系统没把这个变量给到应用进程」
    accessible_raw: process.env.TRIM_DATA_ACCESSIBLE_PATHS || null,
    accessible_parsed: _accessibleRoots(),
    share_raw: process.env.TRIM_DATA_SHARE_PATHS || null,

    trim_env: envDump,
    trim_env_keys: trimKeys,

    app_dir: appDir,
    app_dir_entries: readDirSafe(appDir),
    app_share_dir: appShareDir,
    app_share_entries: readDirSafe(appShareDir),
  };
}

// 「手动指定的导出目录」——用户自己在界面上填、并且通过真实写入测试的目录。
// 存在的意义：万一系统没把授权路径经 TRIM_DATA_ACCESSIBLE_PATHS 下发（或有延迟），
// 用户仍然能指定一个他自己确认过的目录，功能不至于完全不可用。
// 安全语义：写入测试就是授权凭证 —— 应用以专用低权限用户运行，
// 能真的写进去，说明系统确实给这个路径授过 ACL。
function _trustedDirsFile() {
  return path.join(config.DATA_DIR || '.', 'trusted_dirs.json');
}

function _readTrustedDirs() {
  try {
    const arr = JSON.parse(fs.readFileSync(_trustedDirsFile(), 'utf-8'));
    return Array.isArray(arr) ? arr.filter(p => typeof p === 'string' && p.trim()) : [];
  } catch (e) {
    return [];
  }
}

function _writeTrustedDirs(list) {
  try {
    const dir = path.dirname(_trustedDirsFile());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(_trustedDirsFile(), JSON.stringify([...new Set(list)].slice(0, 50), null, 2));
    return true;
  } catch (e) {
    log.warn('导出', '保存手动目录失败', { error: e.message });
    return false;
  }
}

/**
 * 判断 target 是否位于 roots 之内。
 *
 * 🔴 2026-12-11 审计 P3-1：原来只比 `path.resolve` 的前缀 —— 允许目录里放一个软链指向
 *    `/vol1` 外面，就能带着整个后端逻辑越界（读侧的 `path-guard` 早就 realpath 了，
 *    写侧却是「字面路径」，两侧口径不一致）。现在**字面路径与 realpath 都要落在 root 内**，
 *    软链一旦把真实位置带出去，realpath 这一支就判 false。
 */
function _isUnderAnyRoot(target, roots) {
  const candidates = [];
  const resolved = path.resolve(target);
  candidates.push(resolved);
  try { candidates.push(fs.realpathSync(resolved)); } catch (e) { /* 不存在就只比字面路径 */ }
  return roots.some((root) => {
    let realRoot = path.resolve(root);
    try { realRoot = fs.realpathSync(realRoot); } catch (e) { /* 同上 */ }
    return candidates.some((c) => c === realRoot || c.startsWith(realRoot + path.sep)
      || c === path.resolve(root) || c.startsWith(path.resolve(root) + path.sep));
  });
}

/** 路径所在存储空间的设备号（取最近的已存在祖先，目录可能还没建）。判断不了返回 null。 */
function _deviceIdOf(p) {
  let cur = path.resolve(p);
  for (let i = 0; i < 30; i += 1) {
    try { return fs.statSync(cur).dev; } catch (e) {
      const parent = path.dirname(cur);
      if (!parent || parent === cur) return null;
      cur = parent;
    }
  }
  return null;
}

/**
 * 两个路径是否在**同一个存储空间**（同盘 / 同一卷）。
 * 判据：`fs.statSync().dev` 相等（Linux 上 /vol1 与 /vol2 若是不同挂载点就是不同 dev；
 * 同一 btrfs 卷上的子卷 / 同一块盘上的不同目录 dev 相同 ⇒ 判为同盘，这正是要提醒用户的场景）。
 * 判断不了（平台不给 dev / 路径全不存在）返回 null —— 调用方按「不提示」处理，绝不把 null 当 false。
 */
function _sameStorageSpace(a, b) {
  if (!a || !b) return null;
  const da = _deviceIdOf(a);
  const db = _deviceIdOf(b);
  if (da == null || db == null) return null;
  return da === db;
}

/**
 * 「定时备份」落点体检（只读：不 mkdir、不写测试文件），给设置页卡片显示与保存前校验用：
 *   target_base      实际会写的目录（未指定 ⇒ 默认备份落点的候选里第一个存在的，否则第一个候选）
 *   target_is_default 是否用的默认落点
 *   target_allowed   目录是否在授权范围内（默认落点恒 true —— 它本来就在白名单里）
 *   same_disk        是否与数据目录（DATA_DIR）同一存储空间：true / false / null（判断不了）
 */
function inspectBackupTarget(rawDir) {
  const dataDir = config.DATA_DIR || config.STORAGE_DIR || '';
  if (rawDir && String(rawDir).trim()) {
    const target = path.resolve(String(rawDir).trim());
    return {
      target_base: target,
      target_is_default: false,
      target_allowed: _isUnderAnyRoot(target, _exportAllowedRoots()),
      same_disk: _sameStorageSpace(target, dataDir),
    };
  }
  const candidates = _backupAllowedRoots();
  const existing = candidates.find((c) => { try { return fs.existsSync(c); } catch (e) { return false; } });
  const target = existing || candidates[0] || '';
  return {
    target_base: target,
    target_is_default: true,
    target_allowed: true,
    same_disk: target ? _sameStorageSpace(target, dataDir) : null,
  };
}

// 表名 → 允许的列名白名单（防止 SQL 列名注入）
//
// ⚠️ 这份白名单同时决定了**恢复时会写回哪些列**：/restore-latest 先 `DELETE FROM 表`
// 再按白名单插入，因此**不在白名单里的列会被永久丢掉**（备份里有也白搭）。
// 加字段时务必同步这里，否则用户「恢复一次备份」就会静默少数据。
// 曾经漏掉：daily_record 的三围（bust/waist/hip）、diary_entry.title、reminder.priority。
const TABLE_COLUMNS = {
  pregnancy: ['id','last_period_date','conception_date','due_date','is_active','baby_name','delivery_date','delivery_type','created_at','updated_at'],
  prenatal_checkup: ['id','pregnancy_id','checkup_date','gestational_week','gestational_day','checkup_type','weight','blood_pressure','fetal_heart_rate','fundal_height','abdominal_circumference','hospital','notes','is_completed','is_recommended','created_at','updated_at'],
  custom_checkup: ['id','pregnancy_id','name','items','checkup_date','notes','is_completed','created_at','updated_at'],
  checkup_photo: ['id','checkup_id','file_path','thumbnail_path','note','created_at'],
  // ocr_text/ocr_status/ocr_at：2026-12-23 记录单 OCR。白名单漏登记 = 恢复一次备份把识别结果
  // 永久置空（verify_backup_schema_coverage 会当场拦）。
  checkup_report: ['id','checkup_id','checkup_type','filename','file_path','file_type','mime_type','file_size','report_category','sub_item','ocr_text','ocr_status','ocr_at','created_at','updated_at'],
  lab_result: ['id','checkup_id','category','item_name','value','unit','reference_min','reference_max','status','updated_at','created_at'],
  daily_record: ['id','pregnancy_id','record_date','weight','fetal_heart_rate','body_temperature','bust','waist','hip','gestational_sac','gestational_sac_size','fundal_height','abdominal_girth','fetal_position','cervical_length','amniotic_fluid_index','umbilical_sd','fetal_weight_est','blood_glucose_fasting','blood_glucose_1h','blood_glucose_2h','mood','mood_note','stool','stool_record','note','record_notes','sleep_start','sleep_end','diary_html','blood_pressure_systolic','blood_pressure_diastolic','sleep_hours','sleep_quality','symptoms','exercise_type','exercise_duration','exercise_intensity','diet_note','medication','edema_level','vaginal_discharge','skin_condition','urination_frequency','hcg_value','hcg_weeks','progesterone','estradiol','lh','hemoglobin','tsh','ferritin','vitamin_d','hba1c','bile_acid','uric_acid','uric_acid_period','supplement_record','intimacy_note','plan_text','plan_date','is_plan_done','water_intake','habit_text','contraction_count','contraction_interval','contraction_duration','contraction_pain','fetal_movement_count','fetal_movement_duration','intimacy_record','custom_records','created_at','updated_at'],
  // 月子每日恢复记录：列必须与 db.js 建表字段一一对应。
  // 漏登记 = 恢复备份后这些列被永久置空（CS-05），verify_backup_schema_coverage 会拦。
  postpartum_record: ['id','pregnancy_id','record_date','lochia_amount','lochia_color','wound_pain','breast_condition','body_temperature','weight','sleep_hours','mood','note','created_at','updated_at'],
  contraction_session: ['id','pregnancy_id','session_date','start_time','end_time','total_count','avg_duration','avg_interval','notes','created_at'],
  contraction: ['id','session_id','start_time','end_time','duration','interval_from_prev','created_at'],
  // tags：2026-12-11 相册自定义标签。白名单漏登记 = 恢复后所有标签被永久置空，
  // 所以加列的同一次改动必须同步这里（verify_backup_schema_coverage 会当场拦）。
  // is_cover：同一天加的「纪念相册封面」标记，同理必须登记 —— 漏了的话恢复后
  // 封面静默变回「没设」，用户只会觉得"我明明选过"。
  pregnancy_photo: ['id','pregnancy_id','checkup_id','photo_type','gestational_week','gestational_day','milestone_type','file_path','thumbnail_path','note','tags','media_type','is_cover','created_at','updated_at'],
  diary_entry: ['id','pregnancy_id','entry_date','gestational_week','title','content','mood','image_urls','created_at','updated_at'],
  checklist: ['id','pregnancy_id','type','name','created_at'],
  checklist_item: ['id','checklist_id','name','description','category','is_checked','is_custom','is_mandatory','sort_order','created_at','updated_at'],
  reminder: ['id','pregnancy_id','title','trigger_date','trigger_time','reminder_type','source_type','source_id','is_enabled','is_triggered','is_completed','priority','notes','created_at','updated_at'],
  schedule_dates: ['pregnancy_id','schedule_id','checkup_date','updated_at'],
  fetal_movement_session: ['id','pregnancy_id','session_date','start_time','end_time','total_count','notes','created_at'],
  fetal_movement: ['id','session_id','timestamp','created_at'],
  habit_checkin: ['id','pregnancy_id','date','items','notes','created_at','updated_at'],
  supplement_checkin: ['id','pregnancy_id','date','items','notes','created_at','updated_at'],
  dose_plan: ['id','pregnancy_id','kind','name','dosage','reminder_times','checkin_mode','frequency','weekdays','start_date','end_date','start_week','end_week','note','is_enabled','sort_order','created_at','updated_at'],
  dose_checkin: ['id','pregnancy_id','plan_id','date','scheduled_time','name_snapshot','dosage_snapshot','taken_at','created_at'],
  app_config: ['id','key','value','description','created_at','updated_at'],
  push_log: ['id','push_type','push_content','status','error_message','pushed_at','created_at','payload','channel'],
  // sign_key 有意进备份：它单独拿出来没有用（还得有 token 才能认证，而库里只有
  // token 的 sha256）。放进来的好处是「恢复备份后已配对的手机不用重配」。
  device: ['id','name','token_hash','sign_key','scope','created_at','last_seen_at','last_ip','revoked_at'],
  sync_receipt: ['op_id','device_id','table_name','row_id','result','detail','created_at'],
  sync_conflict: ['id','device_id','table_name','row_id','client_payload','base_updated_at','server_updated_at','created_at','resolved_at','resolution','resolved_by'],
  sync_tombstone: ['table_name','row_id','deleted_at'],
  sync_mute: ['id','muted'],
};

function sanitizeColumns(table, row) {
  const allowed = TABLE_COLUMNS[table];
  if (!allowed) return null;
  const sanitized = {};
  for (const [k, v] of Object.entries(row)) {
    if (allowed.includes(k)) sanitized[k] = v;
  }
  return sanitized;
}

// 路径锚定（写入侧，2026-09-30 上线前检查 阻塞1/2 同源修复）：
// file_path 类列只允许 ① 落在应用允许目录内，或 ② 备份 _file_map 里登记了
// 重写映射（恢复时会被改写到允许目录内）的旧路径。越界的**整行丢弃** ——
// 防止 import/restore 投毒把指针指向数据目录之外的任意文件（再经下载/删除读出或删掉）；
// 不能置 null：file_path 列是 NOT NULL，置空会让整行插入失败、导入计数失真。
// 返回该行走丢弃的原因列数（>0 = 该行不可信）。
/**
 * 派生路径列：**可以由本机重新生成**的路径（照片缩略图 / 视频封面）。
 *
 * 【为什么单列一张表（2026-12-17 第 87 轮，跨机器恢复实测抓到的丢数据）】
 * 备份为了不让体积翻倍，**不备份** `_thumb.jpg` 这类派生缩略图（恢复后由
 * services/media-backfill.js 重新生成）。但 `guardRowPaths()` 的判据是「这一行里
 * 每个路径列都必须①在本机允许目录内，或②在 _file_map 里登记过」——
 * 派生缩略图的旧路径两条都不满足（本机没这个目录、备份里也没登记），于是**整行被丢弃**。
 * 实测：从 nas-r46 拷到另一个目录后恢复 6 条相册记录，只回来 4 条 —— 照片本体文件
 * 静静地躺在盘上，记录却没了，界面上就是「照片不见了」，而且只在跨机器恢复时出现。
 *
 * 正确口径：派生列越界 → 置 null（恢复后自动重建），**不能连累整行**；
 * 主路径（file_path）越界且未登记 → 仍然整行丢弃（这是防投毒的底线，别放宽）。
 */
const DERIVABLE_PATH_COLUMNS = {
  pregnancy_photo: ['thumbnail_path'],
  checkup_photo: ['thumbnail_path'],
};

/** 把越界的派生列置 null（返回被清掉的列数），保证它们不会触发整行丢弃。 */
function stripDerivedPaths(table, row, fileMap) {
  const cols = DERIVABLE_PATH_COLUMNS[table];
  if (!cols) return 0;
  const sections = fileMap
    ? [fileMap.album, fileMap.media, fileMap.checkup_photos, fileMap.checkup_reports, fileMap.diary]
    : [];
  let stripped = 0;
  for (const col of cols) {
    const v = row[col];
    if (!v) continue;
    const mapped = sections.some((sec) => sec && Object.prototype.hasOwnProperty.call(sec, v));
    if (!mapped && !pathGuard.isAllowed(v)) { row[col] = null; stripped++; }
  }
  return stripped;
}

function guardRowPaths(table, row, fileMap) {
  const cols = pathGuard.PATH_COLUMNS[table];
  if (!cols) return 0;
  let bad = 0;
  const sections = fileMap ? [fileMap.album, fileMap.media, fileMap.checkup_photos, fileMap.checkup_reports, fileMap.diary] : [];
  for (const col of cols) {
    const v = row[col];
    if (!v) continue;
    const mapped = sections.some((sec) => sec && Object.prototype.hasOwnProperty.call(sec, v));
    if (!pathGuard.isAllowed(v) && !mapped) bad++;
  }
  return bad;
}

/**
 * 把一批行写进表。返回 {count, failed, dropped}。
 * ⚠️ 原来单行失败只 `log.warn` 后继续、且只返回成功数 —— 调用方据此以为「导入了 N 条」，
 * 实际上有行被悄悄丢掉，库里是**半新半旧**的状态。失败数必须传出，
 * 由调用方决定整体回滚（见三个导入入口）。
 */
function writeTable(table, rows, fileMap) {
  if (!rows || rows.length === 0) return { count: 0, failed: 0, dropped: 0, stripped: 0 };
  let count = 0;
  let droppedRows = 0;
  let strippedThumbs = 0;
  let failed = 0;
  for (const row of rows) {
    const sanitized = sanitizeColumns(table, row);
    if (!sanitized || Object.keys(sanitized).length === 0) continue;
    // 派生缩略图越界 → 置 null（恢复后重建），不牵连整行；主路径越界照旧丢行
    strippedThumbs += stripDerivedPaths(table, sanitized, fileMap);
    if (guardRowPaths(table, sanitized, fileMap) > 0) { droppedRows++; continue; }
    const keys = Object.keys(sanitized);
    const placeholders = keys.map(() => '?').join(',');
    const sql = `INSERT OR REPLACE INTO ${table} (${keys.join(',')}) VALUES (${placeholders})`;
    try {
      db.run(sql, keys.map(k => sanitized[k]));
      count++;
    } catch (e) {
      failed++;
      log.warn('导入', `${table} 行导入失败（调用方应整体回滚）`, { error: e.message });
    }
  }
  if (droppedRows) log.warn('安全', `导入路径锚定：${table} 丢弃 ${droppedRows} 行越界路径记录`);
  if (strippedThumbs) log.api('恢复', `${table}: ${strippedThumbs} 个越界缩略图路径已清空，将由 media-backfill 重建`);
  return { count, failed, dropped: droppedRows, stripped: strippedThumbs };
}

function copyFile(src, destDir) {
  try {
    if (!src || !fs.existsSync(src)) return null;
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
    const fileName = path.basename(src);
    const dest = path.join(destDir, fileName);
    if (src !== dest) fs.copyFileSync(src, dest);
    return dest;
  } catch (e) { log.warn('文件', `复制文件失败 ${src} → ${destDir}`, { error: e.message }); return null; }
}

function copyDirFiles(srcDir, destDir) {
  let count = 0;
  try {
    if (!fs.existsSync(srcDir)) return 0;
    if (!fs.existsSync(destDir)) fs.mkdirSync(destDir, { recursive: true });
    const files = fs.readdirSync(srcDir);
    for (const f of files) {
      const src = path.join(srcDir, f);
      const dest = path.join(destDir, f);
      if (fs.statSync(src).isFile()) { fs.copyFileSync(src, dest); count++; }
    }
  } catch (e) { log.warn('文件', `复制目录失败 ${srcDir} → ${destDir}`, { error: e.message }); }
  return count;
}

/**
 * 恢复时「文件该落在哪」的唯一判据（2026-12-09 真机对账逼出来的修法）。
 *
 * 症状：上传把照片写进 `photos/album/YYYY/MM/`，恢复却把同名文件平铺回 `photos/` 根，
 * 数据库里的路径也被改写成扁平路径 ⇒ 每恢复一次，原分层目录里就多留一份**没有任何
 * DB 行引用**的同内容副本（真机实测 5 个 / 约 6.3 MB，md5 与在用文件逐一相同）。
 * 而且 `photos/` 根同时存在「旧的扁平记录」与「新的分层记录」两套口径，越恢复越乱。
 *
 * 修法：原路径仍然合法（落在应用允许目录内，即同一台机器 / 同一个数据布局）时，
 * **原路径就是最终落点** —— 恢复退化成「覆盖回原位」，不搬动用户的目录结构，也不会
 * 复制出第二份。只有跨机器迁移（旧路径不属于本机允许目录）才回退到「根目录 + 文件名」
 * 的老行为，迁移兼容性不变。
 */
/**
 * 让出一次事件循环。
 *
 * 备份/恢复里大量同步复制会**独占事件循环**：心跳定时器一个 tick 都插不进来，
 * 于是「心跳逻辑改对了」也没用 —— 网关 300s 读超时照样掐断（2026-12-11 审计 P1-1 的第二半）。
 * 复制循环里每 N 个文件调一次 `await tick()`，只多几个空隙，复制语义不变（仍是逐个同步复制）。
 */
const tick = () => new Promise((resolve) => setImmediate(resolve));

function restoreTargetFor(oldPath, mappedName, rootDir) {
  const name = mappedName ? String(mappedName) : '';
  if (!name) return null;
  if (oldPath && typeof oldPath === 'string' && pathGuard.isAllowed(oldPath)) return oldPath;
  return path.join(rootDir, name);
}

/**
 * 把备份里 `files/<bucket>/` 下的文件逐个放回它该在的位置（不再整目录平铺到根）。
 * 文件的原路径从 `_file_map` 按文件名反查；反查不到（旧版备份 / 未登记）才平铺到 rootDir。
 * 递归遍历：备份里的 files/<bucket>/ 允许有子目录（新旧两种布局都认）。
 */
async function restoreBucketFiles(restoreDir, bucket, mapObj, rootDir, onFail) {
  const srcDir = path.join(restoreDir, 'files', bucket);
  if (!fs.existsSync(srcDir)) return 0;
  const oldPathByName = new Map();
  for (const [oldPath, name] of Object.entries(mapObj || {})) {
    if (!name) continue;
    const bn = path.basename(String(name));
    if (!oldPathByName.has(bn)) oldPathByName.set(bn, oldPath);
  }
  let count = 0;
  let seen = 0;
  const walk = async (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const src = path.join(dir, entry.name);
      if (entry.isDirectory()) { await walk(src); continue; }
      if (!entry.isFile()) continue;
      const target = restoreTargetFor(oldPathByName.get(entry.name), entry.name, rootDir);
      if (!target) continue;
      try {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.copyFileSync(src, target);
        // 权限跟随备份（备份统一 0600）：孕程相册不该出现 0644 的副本
        try { fs.chmodSync(target, fs.statSync(src).mode & 0o777); } catch (e) { /* Windows 静默 */ }
        count++;
      } catch (e) {
        // 🔴 P2-2：这里原来只 log.warn，响应里只有成功数 —— 用户看到「恢复完成: 155 条记录,
        //    300 个文件」，不会知道其中 4 张照片没复制成功（记录指向了不存在的文件）。
        //    失败必须能被调用方看见，由它在响应体与文案里体现。
        log.warn('恢复', `复制文件失败 ${src} → ${target}`, { error: e.message });
        if (typeof onFail === 'function') onFail(src, target, e.message);
      }
      // 每 20 个文件让出一次事件循环：否则整段同步复制期间心跳定时器根本没机会跑
      if (++seen % 20 === 0) await tick();
    }
  };
  try { await walk(srcDir); } catch (e) { log.warn('恢复', `遍历备份文件失败 ${srcDir}`, { error: e.message }); }
  return count;
}

async function copyDirContentsRecursive(srcBase, destBase, maxDepth = 20) {
  let count = 0;
  let seen = 0;
  try {
    if (!fs.existsSync(srcBase)) return 0;
    const items = fs.readdirSync(srcBase, { withFileTypes: true });
    for (const item of items) {
      const srcPath = path.join(srcBase, item.name);
      const destPath = path.join(destBase, item.name);
      if (item.isSymbolicLink()) continue; // 跳过符号链接，防止循环引用
      if (item.isFile()) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true });
        fs.copyFileSync(srcPath, destPath);
        count++;
        // 同上：恢复老备份的文件回填可能几千个文件，必须让事件循环喘口气
        if (++seen % 20 === 0) await tick();
      } else if (item.isDirectory() && maxDepth > 1) {
        count += await copyDirContentsRecursive(srcPath, destPath, maxDepth - 1);
      }
    }
  } catch (e) { log.warn('文件', `递归复制目录失败 ${srcBase}`, { error: e.message }); }
  return count;
}

function prepareInsertStatement(table, sampleRow) {
  if (!sampleRow) return { sql: '', params: () => [] };
  const keys = Object.keys(sampleRow);
  const placeholders = keys.map(() => '?').join(',');
  const sql = `INSERT OR REPLACE INTO ${table} (${keys.join(',')}) VALUES (${placeholders})`;
  return {
    sql,
    params: (row) => keys.map(k => row[k]),
  };
}

router.post('/export/full', verifyAuth, async (req, res) => {
  try {
    log.api('导出', '全量JSON导出开始');
    const exportData = { version: '1.0.0', exported_at: new Date().toISOString(), tables: {} };
    for (const table of ALL_TABLES) {
      exportData.tables[table] = readTable(table);
    }
    exportData.stats = {};
    for (const [k, v] of Object.entries(exportData.tables)) {
      exportData.stats[k] = v.length;
    }
    const photos = readTable('pregnancy_photo');
    exportData.photos = photos.filter(p => p.file_path && fs.existsSync(p.file_path)).map(p => p.file_path);
    log.api('导出', `全量导出完成`, { tables: Object.keys(exportData.stats).length, totalRows: Object.values(exportData.stats).reduce((a, b) => a + b, 0) });
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="pregnancyjournal-backup-${config.localToday()}.json"`);
    res.json({ code: 0, data: exportData, message: 'success' });
  } catch (error) {
    log.error('导出', '全量导出失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/export/with-photos', verifyAuth, async (req, res) => {
  try {
    log.api('导出', '全量+原图导出开始');
    const timestamp = config.localFileTimestamp();
    // 导出落盘目录：优先应用共享目录（用户可见），否则退回备份目录
    let exportBase = path.join(config.DATA_DIR || '.', 'backups');
    if (config.SHARE_DIR) {
      try {
        const d = path.join(config.SHARE_DIR, 'exports');
        fs.mkdirSync(d, { recursive: true });
        exportBase = d;
      } catch (e) { /* 共享目录不可写则回退 */ }
    }
    const exportDir = path.join(exportBase, `export_${timestamp}`);
    const photosDir = path.join(exportDir, 'photos');
    const mediaDir = path.join(exportDir, 'media');
    fs.mkdirSync(exportDir, { recursive: true });

    const exportData = { version: '1.0.0', exported_at: new Date().toISOString(), tables: {}, includes_photos: true };
    for (const table of ALL_TABLES) {
      exportData.tables[table] = readTable(table);
    }

    let photoCount = 0;
    const allPhotos = readTable('pregnancy_photo');
    for (const p of allPhotos) {
      if (p.file_path && fs.existsSync(p.file_path)) {
        const sub = p.media_type === 'video' ? mediaDir : photosDir;
        if (copyFile(p.file_path, sub)) photoCount++;
      }
      if (p.thumbnail_path && fs.existsSync(p.thumbnail_path)) {
        copyFile(p.thumbnail_path, photosDir);
      }
    }

    const checkupPhotos = readTable('checkup_photo');
    const reportsDir = path.join(exportDir, 'checkup_reports');
    for (const cp of checkupPhotos) {
      if (cp.file_path && fs.existsSync(cp.file_path)) copyFile(cp.file_path, reportsDir);
      if (cp.thumbnail_path && fs.existsSync(cp.thumbnail_path)) copyFile(cp.thumbnail_path, reportsDir);
    }

    const checkupReports = readTable('checkup_report');
    for (const cr of checkupReports) {
      if (cr.file_path && fs.existsSync(cr.file_path)) copyFile(cr.file_path, reportsDir);
    }

    fs.writeFileSync(path.join(exportDir, 'data.json'), JSON.stringify(exportData, null, 2));

    log.api('导出', `全量+原图导出完成`, { photos: photoCount, dir: exportDir });
    res.json({
      code: 0,
      data: {
        export_dir: exportDir,
        data_file: path.join(exportDir, 'data.json'),
        photos_dir: photosDir,
        total_photos: photoCount,
        created_at: new Date().toISOString(),
      },
      message: `导出完成: ${photoCount} 张照片`
    });
  } catch (error) {
    log.error('导出', '全量+原图导出失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.get('/export/download-dir', verifyAuth, (req, res) => {
  try {
    const exportDir = req.query.dir;
    if (!exportDir || !fs.existsSync(exportDir)) {
      return res.json({ code: 1001, data: null, message: '导出目录不存在' });
    }
    const resolved = path.resolve(exportDir);
    // 允许：备份落点 + 共享目录下的 exports（导出产物）
    const allowedRoots = _backupAllowedRoots();
    if (config.SHARE_DIR) allowedRoots.push(path.resolve(config.SHARE_DIR, 'exports'));
    if (!_isUnderAnyRoot(resolved, allowedRoots)) {
      return res.json({ code: 1001, data: null, message: '不允许访问该目录' });
    }
    const files = [];
    // 🔴 2026-12-11 审计 P2-4：这里原来用 `statSync`（**跟随软链**）递归，且没有深度与数量上限。
    //    共享目录里放一个指向 `/vol1` 的软链，这个接口就能把整卷的目录树 + 文件大小枚举出去；
    //    软链成环还会一路递归到栈溢出（整个进程 500）。
    //    现在：lstat 判断、软链整个跳过（与 copyDirContentsRecursive 同口径）、深度 20 层、
    //    最多 20000 个文件；被跳过的数量**回给调用方**，不静默截断。
    const MAX_WALK_DEPTH = 20;
    const MAX_WALK_FILES = 20000;
    const skipped = { symlink: 0, depth: 0, unreadable: 0, truncated: false };
    const walk = (dir, prefix = '', depth = 0) => {
      if (depth > MAX_WALK_DEPTH) { skipped.depth += 1; return; }
      let entries;
      try { entries = fs.readdirSync(dir); } catch (e) { skipped.unreadable += 1; return; }
      for (const f of entries) {
        if (files.length >= MAX_WALK_FILES) { skipped.truncated = true; return; }
        const fp = path.join(dir, f);
        let st;
        try { st = fs.lstatSync(fp); } catch (e) { skipped.unreadable += 1; continue; }
        if (st.isSymbolicLink()) { skipped.symlink += 1; continue; }
        if (st.isDirectory()) walk(fp, path.join(prefix, f), depth + 1);
        else if (st.isFile()) files.push({ name: path.join(prefix, f), size: st.size });
      }
    };
    walk(resolved);
    res.json({ code: 0, data: { dir: resolved, files, total: files.length, skipped }, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/export/import-json', async (req, res) => {
  try {
    const deny = await restoreCode.checkOrMessage((req.body || {}).restore_code, req.state && req.state.user_id);
    if (deny) return res.status(403).json({ code: 403, data: null, message: deny });
    // 🔴 兼容两种形状：`/export/full` 下载出来的是 `{code, data:{tables}}`（带信封），
    // 而这里原来只认顶层 `{tables}` —— 于是「导出→再导入」这条最自然的路径反而走不通，
    // 报「无效的导入数据」。两种都收，旧备份文件不用改。
    const raw = req.body || {};
    const importData = raw.tables ? raw : (raw.data && raw.data.tables ? raw.data : null);
    if (!importData) {
      return res.json({ code: 1001, data: null, message: '无效的导入数据（缺少 tables）' });
    }
    // 防止超大 payload 导致内存耗尽
    const payloadSize = JSON.stringify(importData).length;
    if (payloadSize > MAX_PAYLOAD_BYTES) {
      return res.json({ code: 1001, data: null, message: `导入数据过大（${Math.round(payloadSize / 1024 / 1024)}MB），上限 ${MAX_PAYLOAD_MB}MB；请改用「导出到目录」后做目录导入` });
    }
    log.api('导入', 'JSON导入开始', { version: importData.version });

    // 🔴 整个导入放在一个事务里：任何一行写失败就整体回滚。
    // 没有事务时，中途失败会留下「前几张表已导入、后面的没有」的半新半旧状态，
    // 而接口可能仍报「导入完成 N 条」——用户以为成功了，数据其实缺了一块。
    let totalRows = 0;
    let failedRows = 0;
    let droppedRows = 0;
    const results = {};
    db.beginTransaction();
    try {
      // 按 ALL_TABLES 的**声明顺序**（pregnancy 在最前）遍历，保证外键父行先写；
      // 不依赖 JSON 键顺序 —— 用户手工编辑/重排过的备份也能导入。
      for (const table of ALL_TABLES) {
        const rows = importData.tables[table];
        if (Array.isArray(rows)) {
          const r = writeTable(table, rows);
          results[table] = r.count;
          totalRows += r.count;
          failedRows += r.failed;
          droppedRows += r.dropped;
        }
      }
      if (failedRows > 0) throw new Error(`${failedRows} 行写入失败`);
      db.commitTransaction();
    } catch (e) {
      db.rollbackTransaction();
      log.error('导入', 'JSON导入失败，已整体回滚', { error: e.message });
      return res.json({ code: 1001, data: null, message: `导入失败，已整体回滚（原有数据未被修改）: ${e.message}` });
    }
    db.saveDb();
    _afterDbRestored('import_json');
    log.api('导入', `JSON导入完成`, { totalRows, tables: Object.keys(results).length, dropped: droppedRows });
    res.json({
      code: 0,
      data: { imported: true, total_rows: totalRows, dropped_rows: droppedRows, results },
      message: `导入完成: ${totalRows} 条记录`
        + (droppedRows ? `（另有 ${droppedRows} 条因文件路径不在本机允许目录内被跳过）` : ''),
    });
  } catch (error) {
    log.error('导入', 'JSON导入失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/export/import-dir', async (req, res) => {
  try {
    const deny = await restoreCode.checkOrMessage((req.body || {}).restore_code, req.state && req.state.user_id);
    if (deny) return res.status(403).json({ code: 403, data: null, message: deny });
    const importDir = req.query.dir || req.body.dir;
    if (!importDir || !fs.existsSync(importDir)) {
      return res.json({ code: 1001, data: null, message: '导入目录不存在' });
    }
    // 路径安全校验：仅允许从备份落点导入（与 /backup、/export/backups 保持一致）
    if (!_isUnderAnyRoot(importDir, _backupAllowedRoots())) {
      return res.json({ code: 1001, data: null, message: '不允许从该目录导入' });
    }
    log.api('导入', '目录导入开始', { dir: importDir });

    const dataFile = path.join(importDir, 'data.json');
    if (!fs.existsSync(dataFile)) {
      return res.json({ code: 1001, data: null, message: '目录中没有 data.json 文件' });
    }
    // P2-3：先卡体积再解析（原来直接 readFileSync + JSON.parse，超大文件会把进程撑爆）
    let importData;
    try {
      importData = readBackupJson(dataFile);
    } catch (e) {
      if (e.code === 'JSON_TOO_LARGE') return res.json({ code: 1001, data: null, message: e.message });
      return res.json({ code: 1001, data: null, message: '目录中的 data.json 格式错误或已损坏: ' + e.message });
    }

    // 与 /import-json 同口径：数据库写入整体事务化，一行失败就全回滚。
    // 文件复制无法跨盘回滚，所以先确保库是完整的；文件失败会在返回里体现（孤儿文件无害）。
    let totalRows = 0;
    let failedRows = 0;
    let droppedRows = 0;
    const results = {};
    db.beginTransaction();
    try {
      // 同上：按声明顺序写，保证外键父行（pregnancy）先落库
      for (const table of ALL_TABLES) {
        const rows = importData.tables[table];
        if (Array.isArray(rows)) {
          const r = writeTable(table, rows);
          results[table] = r.count;
          totalRows += r.count;
          failedRows += r.failed;
          droppedRows += r.dropped;
        }
      }
      if (failedRows > 0) throw new Error(`${failedRows} 行写入失败`);
      db.commitTransaction();
    } catch (e) {
      db.rollbackTransaction();
      log.error('导入', '目录导入失败，已整体回滚', { error: e.message });
      return res.json({ code: 1001, data: null, message: `目录导入失败，已整体回滚（原有数据未被修改）: ${e.message}` });
    }

    let photoCount = 0;
    const photosDir = path.join(importDir, 'photos');
    if (fs.existsSync(photosDir)) {
      const destPhotos = config.PHOTOS_DIR;
      photoCount += copyDirFiles(photosDir, destPhotos);
    }
    const mediaDir = path.join(importDir, 'media');
    if (fs.existsSync(mediaDir)) {
      const destMedia = config.MEDIA_DIR;
      photoCount += copyDirFiles(mediaDir, destMedia);
    }
    const reportsDir = path.join(importDir, 'checkup_reports');
    if (fs.existsSync(reportsDir)) {
      const destReports = path.join(config.PHOTOS_DIR, 'checkup_reports');
      photoCount += copyDirFiles(reportsDir, destReports);
    }

    // 路径重写：将导入数据中的旧绝对路径替换为本机路径
    // import-dir 使用旧版格式（photos/media/checkup_reports 目录），无 _file_map，
    // 需要根据文件名匹配来重写数据库路径
    function rewriteImportPaths(table, col, srcDir, destBase) {
      try {
        if (!fs.existsSync(srcDir)) return;
        const rows = db.queryAll(`SELECT id, ${col} FROM ${table}`);
        for (const row of rows) {
          const oldPath = row[col];
          if (!oldPath) continue;
          const fileName = path.basename(oldPath);
          if (fs.existsSync(path.join(srcDir, fileName)) && oldPath !== path.join(destBase, fileName)) {
            db.run(`UPDATE ${table} SET ${col} = ? WHERE id = ?`, [path.join(destBase, fileName), row.id]);
          }
        }
      } catch {}
    }
    rewriteImportPaths('pregnancy_photo', 'file_path', photosDir, config.PHOTOS_DIR);
    rewriteImportPaths('pregnancy_photo', 'thumbnail_path', photosDir, config.PHOTOS_DIR);
    rewriteImportPaths('checkup_photo', 'file_path', photosDir, config.PHOTOS_DIR);
    rewriteImportPaths('checkup_photo', 'thumbnail_path', photosDir, config.PHOTOS_DIR);
    rewriteImportPaths('checkup_report', 'file_path', reportsDir, path.join(config.PHOTOS_DIR, 'checkup_reports'));
    // 视频文件重写到 MEDIA_DIR
    try {
      const vids = db.queryAll("SELECT id, file_path FROM pregnancy_photo WHERE media_type = 'video'");
      for (const v of vids) {
        if (!v.file_path) continue;
        const fileName = path.basename(v.file_path);
        if (fs.existsSync(path.join(mediaDir, fileName))) {
          db.run("UPDATE pregnancy_photo SET file_path = ? WHERE id = ?", [path.join(config.MEDIA_DIR, fileName), v.id]);
        }
      }
    } catch {}

    db.saveDb();
    _afterDbRestored('import_dir');
    log.api('导入', `目录导入完成`, { totalRows, photos: photoCount, dropped: droppedRows });
    res.json({
      code: 0,
      data: { imported: true, total_rows: totalRows, photos: photoCount, dropped_rows: droppedRows, results },
      message: `导入完成: ${totalRows} 条记录, ${photoCount} 张照片`
        + (droppedRows ? `（另有 ${droppedRows} 条因文件路径不在本机允许目录内被跳过）` : ''),
    });
  } catch (error) {
    log.error('导入', '目录导入失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/export/category', verifyAuth, async (req, res) => {
  try {
    const { category, pregnancy_id } = req.body || {};
    if (!category) {
      return res.json({ code: 1001, data: null, message: '缺少 category 参数' });
    }

    const exportData = { version: '1.0.0', category, exported_at: new Date().toISOString(), tables: {} };

    switch (category) {
      case 'daily_records':
        exportData.tables.daily_record = db.queryAll('SELECT * FROM daily_record' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        break;
      case 'diary':
        exportData.tables.diary_entry = db.queryAll('SELECT * FROM diary_entry' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        break;
      case 'checkups':
        exportData.tables.prenatal_checkup = db.queryAll('SELECT * FROM prenatal_checkup' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        exportData.tables.custom_checkup = db.queryAll('SELECT * FROM custom_checkup' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        exportData.tables.checkup_photo = readTable('checkup_photo');
        exportData.tables.checkup_report = readTable('checkup_report');
        exportData.tables.lab_result = readTable('lab_result');
        break;
      case 'checklists':
        const clIds = db.queryAll('SELECT id FROM checklist' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []).map(r => r.id);
        exportData.tables.checklist = clIds.map(id => db.queryOne('SELECT * FROM checklist WHERE id = ?', [id])).filter(Boolean);
        exportData.tables.checklist_item = [];
        for (const cid of clIds) {
          const items = db.queryAll('SELECT * FROM checklist_item WHERE checklist_id = ?', [cid]);
          exportData.tables.checklist_item.push(...items);
        }
        break;
      case 'contractions':
        exportData.tables.contraction_session = db.queryAll('SELECT * FROM contraction_session' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        exportData.tables.contraction = readTable('contraction');
        break;
      case 'fetal_movements':
        exportData.tables.fetal_movement_session = db.queryAll('SELECT * FROM fetal_movement_session' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        exportData.tables.fetal_movement = readTable('fetal_movement');
        break;
      case 'photos':
        exportData.tables.pregnancy_photo = db.queryAll('SELECT * FROM pregnancy_photo' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        break;
      case 'reminders':
        exportData.tables.reminder = db.queryAll('SELECT * FROM reminder' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        break;
      case 'habits':
        exportData.tables.habit_checkin = db.queryAll('SELECT * FROM habit_checkin' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        exportData.tables.supplement_checkin = db.queryAll('SELECT * FROM supplement_checkin' + (pregnancy_id ? ' WHERE pregnancy_id = ?' : ''), pregnancy_id ? [pregnancy_id] : []);
        break;
      default:
        return res.json({ code: 1001, data: null, message: `未知分类: ${category}` });
    }

    for (const [k, v] of Object.entries(exportData.tables)) {
      exportData.tables[k] = v;
    }

    log.api('导出', `分类导出: ${category}`);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="pregnancy-${category}-${config.localToday()}.json"`);
    res.json({ code: 0, data: exportData, message: 'success' });
  } catch (error) {
    log.error('导出', '分类导出失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/export/backup-db', verifyAuth, async (req, res) => {
  try {
    const dbPath = config.DATABASE_PATH;
    if (!fs.existsSync(dbPath)) {
      return res.json({ code: 1001, data: null, message: '数据库文件不存在' });
    }
    const backupsDir = path.join(config.DATA_DIR || '.', 'backups');
    if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });

    // ⚠️ 本模块是「内存 SQLite + 每 30 秒整库落盘」，直接复制文件可能拿到**最多 30 秒前的状态**：
    // 用户刚写完记录就点备份，备份里会少掉最新数据（且毫无提示）。
    // 先强制落盘一次，保证备份内容与当前内存状态一致。
    try { db.saveDb(); } catch (e) { log.warn('备份', `强制落盘失败（备份可能偏旧）: ${e.message}`); }

    const timestamp = config.localFileTimestamp();
    const backupPath = path.join(backupsDir, `backup_${timestamp}.db`);
    fs.copyFileSync(dbPath, backupPath);
    // 🔴 备份完必须**自己打开验证一遍**：磁盘写满 / 复制中断会留下半截文件，
    // 而只看 size>0 会照报「备份成功」——直到用户真要恢复时才发现是坏文件。
    const verifyErr = db.probeDbFile(fs.readFileSync(backupPath));
    if (verifyErr) {
      try { fs.unlinkSync(backupPath); } catch (e) { /* 删不掉也比留着坏文件强 */ }
      log.error('备份', `备份校验失败，已删除坏文件: ${verifyErr}`, { path: backupPath });
      return res.json({ code: 1001, data: null, message: `备份校验失败（${verifyErr}），已删除损坏文件。请检查磁盘空间后重试` });
    }
    const size = fs.statSync(backupPath).size;
    // 备份里同样是孕期健康数据：权限收紧到仅应用用户可读写
    try { fs.chmodSync(backupPath, 0o600); } catch (e) { /* Windows 上静默 */ }
    log.api('备份', `数据库备份完成（已校验）`, { path: backupPath, size });
    res.json({ code: 0, data: { backup_path: backupPath, size, created_at: new Date().toISOString() }, message: '备份成功' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// 防并发：两个管理员同时点「恢复」时，两边都会各自备份当前库再覆盖 ——
// 后完成的那次会用「对方恢复了一半的库」当回滚点，互相踩。加个模块级闸门，第二个直接拒绝。
let _restoringDb = false;

router.post('/export/restore-db', async (req, res) => {
  // 恢复码必须在**置锁之前**验：码错了直接退回，否则 `_restoringDb` 会一直为 true，
  // 之后所有人（包括知道码的人）都恢复不了，只能重启进程才能解开。
  {
    const deny = await restoreCode.checkOrMessage((req.body || {}).restore_code, req.state && req.state.user_id);
    if (deny) return res.status(403).json({ code: 403, data: null, message: deny });
  }
  if (_restoringDb) {
    return res.json({ code: 1001, data: null, message: '正在恢复中，请等上一次恢复完成后再试' });
  }
  _restoringDb = true;
  try {
    const backupPath = req.body.backup_path || req.query.backup_path;
    if (!backupPath || !fs.existsSync(backupPath)) {
      return res.json({ code: 1001, data: null, message: '备份文件不存在' });
    }
    // 路径安全校验：仅允许恢复 backups 目录下的 .db 文件
    const resolvedBackup = path.resolve(backupPath);
    const backupsDir = path.join(config.DATA_DIR || '.', 'backups');
    if (!resolvedBackup.startsWith(path.resolve(backupsDir) + path.sep) && resolvedBackup !== path.resolve(backupsDir)) {
      return res.json({ code: 1001, data: null, message: '不允许从该路径恢复数据库' });
    }
    if (!resolvedBackup.endsWith('.db')) {
      return res.json({ code: 1001, data: null, message: '备份文件必须是 .db 格式' });
    }
    const dbPath = config.DATABASE_PATH;
    const backupsDirForPre = path.join(config.DATA_DIR || '.', 'backups');

    // 🔴 覆盖当前库**之前**先验一遍备份：坏文件一旦盖上去，
    // 就只能靠回滚副本和 reloadFromFile 的异常来兜 —— 那是第二道防线，不该当第一道。
    const precheckErr = db.probeDbFile(fs.readFileSync(resolvedBackup));
    if (precheckErr) {
      log.error('恢复', `备份文件校验未通过，未做任何改动: ${precheckErr}`, { path: resolvedBackup });
      return res.json({ code: 1001, data: null, message: `备份文件校验未通过（${precheckErr}），当前数据未做任何改动` });
    }

    // P3-72：整库文件替换会连 app_config 里的恢复码哈希一起换成备份里的值；
    // 先快照本机恢复码，重载成功后再回写（与 /restore、/restore-latest 同口径）。
    const codeSnap = await restoreCode.snapshotForRestore();

    const timestamp = config.localFileTimestamp();
    const preRestore = path.join(backupsDirForPre, `pre_restore_${timestamp}.db`);
    // 回滚副本也要先落盘，否则「恢复失败回滚」会把数据退回到最多 30 秒前的状态
    try { db.saveDb(); } catch (e) { log.warn('恢复', `回滚副本落盘失败: ${e.message}`); }
    if (fs.existsSync(dbPath)) fs.copyFileSync(dbPath, preRestore);

    // ⚠️ 本模块是「内存 SQLite + 每 30 秒整库落盘」。
    // 只覆盖文件而不重载内存的话，最迟 30 秒后 saveDb() 就会把**恢复前的旧数据**写回去，
    // 恢复被静默撤销（接口却报成功）。所以：加锁 → 覆盖 → 重载内存；失败则回滚并重载。
    db.lockDb();
    try {
      fs.copyFileSync(resolvedBackup, dbPath);
      await db.reloadFromFile();
      await restoreCode.reapplyAfterRestore(codeSnap);
    } catch (e) {
      let rolledBack = false;
      try {
        if (fs.existsSync(preRestore)) {
          fs.copyFileSync(preRestore, dbPath);
          await db.reloadFromFile();
          rolledBack = true;
        }
      } catch (e2) {
        log.error('恢复', `回滚失败: ${e2.message}`);
      }
      db.unlockDb();
      return res.json({
        code: 1001, data: null,
        message: `恢复失败（${e.message}）${rolledBack ? '，已回滚到恢复前的数据' : '，且回滚失败，请立即用 ${preRestore} 手动恢复'}`,
      });
    }
    db.unlockDb();
    db.saveDb();

    // 回滚副本只留最近 5 份：每恢复一次就堆一份整库，不清理会慢慢吃满持久目录
    try {
      const olds = fs.readdirSync(backupsDirForPre)
        .filter((n) => /^pre_restore_.*\.db$/i.test(n))
        .sort();
      for (const n of olds.slice(0, Math.max(0, olds.length - 5))) {
        fs.unlinkSync(path.join(backupsDirForPre, n));
      }
    } catch (e) { log.warn('恢复', `清理旧回滚副本失败: ${e.message}`); }

    // 整库文件替换没有"逐行删除"，不会产生假的删除留痕；但数据整体倒退了，
    // 增量游标已失去意义：把数据代次 +1，让手机端清缓存全量重拉。
    db.bumpSyncEpoch();
    _afterDbRestored('restore_db');
    log.api('恢复', `数据库恢复完成（已重载内存）`, { from: backupPath });
    res.json({ code: 0, data: { restored: true, pre_restore_backup: preRestore }, message: '恢复成功，已立即生效（无需重启）' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  } finally {
    _restoringDb = false;
  }
});

router.get('/export/backups', verifyAuth, async (req, res) => {
  try {
    // 与「备份」及「一键恢复」保持一致：搜 _backupSearchRoots()
    // （含用户授权目录 / 手动确认目录）——否则导出到授权目录的备份在这里看不到。
    const candidates = _backupSearchRoots();
    const allBackups = [];
    for (const base of candidates) {
      if (!fs.existsSync(base)) continue;
      try {
        const dirs = fs.readdirSync(base)
          .filter(f => f.startsWith('backup_'))
          .map(f => {
            const fp = path.join(base, f);
            try {
              const st = fs.statSync(fp);
              if (!st.isDirectory()) return null; // backup_ 也可能是文件，不是备份
              const meta = _backupMeta(fp);
              return {
                name: f,
                path: fp,
                size: meta.size,              // 真实占用（递归求和），不是目录项大小
                created_at: st.mtime.toISOString(),
                snapshot_at: meta.snapshot_at, // 内容时间（data.json 的 exported_at），排序/挑最新都用它
                rows: meta.rows,               // 备份里的记录行数；损坏备份为 null
                files: meta.files,
                data_ok: meta.data_ok,
              };
            } catch { return null; }
          })
          .filter(Boolean);
        allBackups.push(...dirs);
      } catch {}
    }
    // 去重（同一目录可能同时命中多个搜索范围），再按**内容时间**倒序（与 /restore-latest 同一把尺子）
    const seenPaths = new Set();
    const uniqueBackups = allBackups.filter((b) => {
      if (seenPaths.has(b.path)) return false;
      seenPaths.add(b.path);
      return true;
    });
    uniqueBackups.sort((a, b) => _backupSortKey(b) - _backupSortKey(a)
      || String(b.name).localeCompare(String(a.name)));
    res.json({ code: 0, data: uniqueBackups, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * 破坏性入口互斥闸（P3-5）。
 *
 * 备份 / 恢复 / 一键恢复三个入口原来各管各的：两个恢复能同时跑（互相覆盖同一批文件），
 * 备份和恢复也能同时跑（备份读到一半库被恢复清空）。家庭场景里「手滑点两下」比想象中常见，
 * 而这类并发的后果不是报错，是**数据错了还报成功**。
 *
 * 释放挂 `res` 的 finish/close：中途任何一个 return 都不会把闸门卡死。
 * 1 小时的兜底过期只为防「连接一直挂着」的极端情况。
 */
const _destructiveBusy = { name: null, since: 0 };
const DESTRUCTIVE_STALE_MS = 60 * 60 * 1000;

/**
 * 拿闸（2026-12-23 拆出）：返回当前占着闸的任务名（= busy），拿到则返回 null。
 * 拆出原因：「定时备份」没有 HTTP res 可供挂 finish/close 释放，需要在 service 侧
 * try/finally 里自己释放；手动与定时**必须共用同一把闸**（见 runScheduledBackupOnce）。
 */
function _acquireDestructiveGate(name) {
  if (_destructiveBusy.name && Date.now() - _destructiveBusy.since < DESTRUCTIVE_STALE_MS) {
    return _destructiveBusy.name;
  }
  _destructiveBusy.name = name;
  _destructiveBusy.since = Date.now();
  return null;
}

function _releaseDestructiveGate(name) {
  if (_destructiveBusy.name === name) {
    _destructiveBusy.name = null;
    _destructiveBusy.since = 0;
  }
}

function _withDestructiveGate(res, name) {
  const busy = _acquireDestructiveGate(name);
  if (busy) return busy;
  const release = () => _releaseDestructiveGate(name);
  res.on('finish', release);
  res.on('close', release);
  return null;
}

/**
 * 备份主体的业务错误（带 code）：路由层把它原样翻成 { code, data, message }。
 * 1001 通用 / 1002 建目录失败 / 1003 越权或当前账号无写权限。
 * 入参用 { code, message, data? } 对象形态：让 message 保持 `message: '…'` 字面量，
 * probe_user_msg_paths 的静态扫描（R1 绝对路径 / R2 路径插值）才看得见这些文案。
 */
function _backupError(detail) {
  const e = new Error(detail.message);
  e.isBackupError = true;
  e.code = detail.code || 1001;
  e.data = detail.data === undefined ? null : detail.data;
  return e;
}

/**
 * 全量备份主体（2026-12-23 抽出）：POST /backup（手动）与「定时备份」共用这一份实现。
 * 同一套落点校验 / 磁盘水位预检 / 建目录失败文案 / 逐表读库 / 文件写入器 / 清单统计 / data.json 落盘；
 * 两条路只差两处：目录名前缀（手动 backup_ / 定时 backup_sched_）与日志标签。
 * 失败一律 throw（见 _backupError）；返回 { data, message } 与 POST /backup 的响应体同形。
 */
async function runFullBackup(rawDir, opts = {}) {
  const dir = typeof rawDir === 'string' ? rawDir : '';
  const prefix = opts.prefix || 'backup_';
  const logTag = opts.logTag || '备份';
  const uid = opts.uid;
  log.info('export/备份', `全量备份开始, userDir=${dir || '(auto)'}, prefix=${prefix}`);

  // 确定备份目录：用户指定 > SHARE_DIR/backups > BACKUPS_DIR > DATA_DIR/backups > PHOTOS_DIR/../backups
  let backupBase;
  if (dir.trim()) {
    backupBase = path.resolve(dir);
      // 路径安全校验：只允许写到「备份落点 / 用户授权目录 / 共享目录」之内。
    // 老版本这里只做 path.resolve() 不做校验，等于把任意路径写入的入口暴露给了接口调用方。
    if (!_isUnderAnyRoot(backupBase, _exportAllowedRoots())) {
      log.warn('备份', `拒绝导出到未授权目录: ${backupBase}`);
      throw _backupError({
        code: 1003,
        // ⚠️ 文案里不能带绝对路径：带 /vol1 的 message 会被 server.js 出口脱敏整句换成
        //    「操作失败，请稍后重试」，这段「去哪里授权」的引导就白写了（LESSONS L-057）。
        message: '不允许导出到这个文件夹：它不在应用的授权范围内。请先在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里添加该文件夹，再回到本页面选择。',
      });
    }
    log.info('export/备份', `使用用户指定目录: ${backupBase}`);
    // 第二道闸（官方 FAQ：不能只凭「路径在 /vol* 之下」就认定授权）：
    // 落点若只靠整卷兜底进来（不在授权目录/共享目录/备份落点/手动确认目录之内），
    // 再问一次开放 API「当前登录的飞牛账号对这个目录有没有写权限」。
    // 降级口径与 /permission-status 一致：查不到（null）就放行，由系统 ACL 兜底；
    // 只有明确回「不可写」才拒，绝不因为「查不到」把正常导出挡死。
    // 定时备份（uid 为空）没有「当前登录账号」可问 ⇒ 跳过这一道，落盘由系统 ACL 兜底。
    if (uid && !_isUnderAnyRoot(backupBase, _backupSearchRoots())) {
      const probeRoot = writeGate.nearestExisting(backupBase);
      const acl = await openApi.checkUserACL(uid, [probeRoot]).catch(() => null);
      const gate = writeGate.decideWriteGate({
        explicit: false,
        aclRow: Array.isArray(acl) ? acl[0] : null,
      });
      if (!gate.allow) {
        log.warn('备份', `当前账号对 ${backupBase} 无写权限（ACL），拒绝导出`);
        // 同样不带绝对路径（见上一条注释）：会被出口脱敏整句替换掉。
        throw _backupError({
          code: 1003,
          message: '当前登录的飞牛账号在这个文件夹里没有写权限。请换一个文件夹，或先在飞牛文件管理器里给自己开权限；也可以直接用应用默认的备份位置。',
        });
      }
    }
  } else {
      // 按优先级尝试可写目录：
      // ① 应用共享目录（用户可在文件管理器看到并取走备份）
      // ② 持久化备份目录 ③ 业务数据目录 ④ 照片目录旁
      const candidates = [
        config.SHARE_DIR ? path.join(config.SHARE_DIR, 'backups') : null,
        config.BACKUPS_DIR,
        path.join(config.DATA_DIR || '.', 'backups'),
        path.join(config.PHOTOS_DIR || '.', '..', 'backups'),
      ].filter(Boolean);
      backupBase = null;
      for (const c of candidates) {
        try { fs.mkdirSync(c, { recursive: true }); backupBase = c; break; }
        catch { /* 继续尝试下一个 */ }
      }
      if (!backupBase) {
        throw _backupError({ code: 1001, message: '无法创建备份目录，请检查存储权限' });
      }
    }
    // 🔴 前置水位检查（2026-12-08 真机撞到数据盘 99% 满之后补上）。
    //    只有后置校验是不够的：盘满时它能报「备份校验失败，已删除损坏文件」，
    //    但用户已经白等几分钟的复制，而且复制期间应用自己写库/写日志的空间也被吃掉。
    //    所以在**第一次创建备份目录之前**先探一次盘；探不到（statfs 不可用）就放行，
    //    绝不因为「查不到」就拒绝备份 —— 与 /permission-status 的降级口径一致。
    const diskBefore = probeDiskUsage(backupBase);
    if (diskBefore && diskBefore.free_bytes < MIN_FREE_BYTES_FOR_BACKUP) {
      const freeMb = Math.floor(diskBefore.free_bytes / 1048576);
      const needMb = Math.floor(MIN_FREE_BYTES_FOR_BACKUP / 1048576);
      log.warn('export/备份', `磁盘空间不足，拒绝备份: ${backupBase} 剩余 ${freeMb}MB`);
      throw _backupError({
        code: 1001,
        data: { free_bytes: diskBefore.free_bytes, need_bytes: MIN_FREE_BYTES_FOR_BACKUP },
        // ⚠️ 文案里**不能带绝对路径**：server.js 的出口脱敏会把含 /vol1 的 message
        //    整句换成「操作失败，请稍后重试」，用户就看不到「磁盘满」这个真实原因了
        //    （2026-12-08 护栏 C 段真链路抓到）。路径只进日志。
        message: `磁盘剩余空间不足：备份目录所在存储空间只剩 ${freeMb} MB，备份至少需要 ${needMb} MB。请先清理旧备份或换一个存储空间再试。`,
      });
    }

    const ts = config.localFileTimestamp();
    // 目录名前缀：手动 backup_ / 定时 backup_sched_（保留策略只认后者，绝不碰手动备份与用户原始备份）
    let backupDir = path.join(backupBase, `${prefix}${ts}`);
    // 🔴 P3-5：时间戳只到秒。同一秒里点两下「立即备份」，两次会写进**同一个目录**，
    //    文件互相覆盖、data.json 只剩最后一份 ⇒ 两个「成功」的备份混成半新半旧的一坨。
    //    目录已存在就加后缀，宁可多一份也不要合并。
    if (fs.existsSync(backupDir)) {
      let n = 2;
      while (fs.existsSync(`${backupDir}-${n}`)) n += 1;
      backupDir = `${backupDir}-${n}`;
      log.warn('备份', '同一秒内重复备份，目录已存在，改用带序号的目录', { dir: backupDir });
    }
    // 🔴 建目录失败要自己接住（2026-12-08 真机实测抓到）：
    //    「授权范围内但不许写」的目录（例如用户自己的家目录）能过 _isUnderAnyRoot，
    //    真的 mkdir 才炸 EACCES。原来它落到外层 catch 的 `error.message`，
    //    里面带绝对路径 ⇒ 被出口脱敏换成「操作失败，请稍后重试」，用户完全不知道该做什么。
    try {
      fs.mkdirSync(backupDir, { recursive: true });
    } catch (mkErr) {
      log.error('备份', `创建备份目录失败: ${backupBase}`, { error: mkErr.message });
      throw _backupError({
        code: 1002,
        message: '无法在这个文件夹里创建备份目录：应用对该位置没有写权限。请在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里把该文件夹加入授权，或换一个位置（例如默认的共享备份目录）。',
      });
    }

    log.api(logTag, '全量备份开始', { dir: backupDir });

    const exportData = {
      version: '2.1.0',
      exported_at: new Date().toISOString(),
      app_name: 'pregnancyjournal',
      tables: {},
      file_manifest: { total: 0, by_type: {} },
      // 文件路径映射表：旧绝对路径 -> 备份中的相对路径（用于跨机器恢复时重写数据库路径）
      // album=相册图片、media=相册视频（须与恢复时的落点分流一致，见下方第 1 步）
      _file_map: { album: {}, media: {}, checkup_photos: {}, checkup_reports: {}, config: {} },
    };

    for (const table of ALL_TABLES) {
      exportData.tables[table] = readTable(table);
    }

    // ====== 文件写入器（唯一化：同源只复制一次、同名不同源加后缀）======
    // 2026-12-17 第 87 轮：原来这里每次复制就 count++，于是「库里有重复记录」「两行指向
    // 同一个文件」会把清单数吹大（实测清单 26 / 落盘 23）；同名不同源还会静默互相覆盖，
    // 恢复后两条记录显示同一张图。计数与命名规则统一收进 services/backup-files.js。
    // async 的理由（审计 P1-1）：相册几百个文件逐个同步复制时事件循环被独占，
    // 心跳定时器插不进来 ⇒ 网关 300s 照样断。写入器每 20 个文件让出一次（tick）。
    const backupFiles = createBackupFileWriter({ dir: backupDir, log, tick });

    // ====== 1. 相册媒体 → files/album（图片）/ files/media（视频） ======
    // ⚠️ 视频必须与图片**分流到不同子目录**：恢复时 files/album/ → PHOTOS_DIR、
    // files/media/ → MEDIA_DIR，这与数据库里「视频路径改写到 MEDIA_DIR」的口径一致。
    // 旧实现把视频也塞进 files/album/，恢复后文件落在 photos/ 而记录指向 media/，
    // 只能靠 media-backfill 的文件名自愈兜底才能显示 —— 能救回，但不规范。
    let albumCount = 0;
    let mediaCount = 0;
    const allPhotos = readTable('pregnancy_photo');
    for (const p of allPhotos) {
      if (p.file_path) {
        const isVideo = p.media_type === 'video';
        const fn = await backupFiles.add(p.file_path, isVideo ? 'media' : 'album');
        if (fn) {
          if (isVideo) { exportData._file_map.media[p.file_path] = fn; mediaCount++; }
          else { exportData._file_map.album[p.file_path] = fn; albumCount++; }
        }
      }
      // 我们自己生成的 `_thumb.jpg` 缩略图是**可再生**的派生文件，不进备份（否则每份备份都会
      // 白白大出几十上百 MB）；恢复之后由 services/media-backfill.js 自动补回来。
      // 🔴 映射值必须**逐字等于**包里实际的文件名：恢复时用 `path.join(目标目录, 映射值)`
      //    当最终路径。原实现写 `thumb_${fn}`、文件却按 basename 存 ⇒ 视频缩略图
      //    （thumb_xxx.jpg，不以 `_thumb.jpg` 结尾，逃过了上面的派生过滤）恢复后指向
      //    `thumb_thumb_xxx.jpg` 这个从不存在的名字，缩略图 404 直到下次重启被自愈。
      const isDerivedThumb = /_thumb\.jpg$/i.test(p.thumbnail_path || '');
      if (p.thumbnail_path && p.thumbnail_path !== p.file_path && !isDerivedThumb) {
        // 🔴 视频封面（poster_<uuid>.jpg）必须跟着视频进 files/media（2026-12-08 数据层排查抓到）：
        //    原来无条件塞 files/album，恢复时 files/album → PHOTOS_DIR、thumbnail_path 也被
        //    改写到 PHOTOS_DIR —— 视频本体在 media/、封面却在 photos/，正是上一轮
        //    healThumbPaths 要治的那种漂移，被「备份→恢复」这条链路每次重新造出来。
        //    图片仍走 album（它的缩略图本来就与照片同目录）。
        const bucket = thumbBucketFor(p);
        const fn = await backupFiles.add(p.thumbnail_path, bucket);
        if (fn) {
          exportData._file_map[bucket][p.thumbnail_path] = fn;
          // isVideo 的作用域在上面那个 if 里，这里只能按 bucket 记账
          if (bucket === 'media') mediaCount++; else albumCount++;
        }
      }
    }
    // manifest 由写入器给出（= 真实落盘文件数），albumCount / mediaCount 只用于日志
    log.api(logTag, '相册与封面已复制', { album: albumCount, media: mediaCount });

    // ====== 2. 产检照片 → files/checkup_photos/<filename> ======
    const checkupPhotos = readTable('checkup_photo');
    for (const cp of checkupPhotos) {
      if (cp.file_path) {
        const fn = await backupFiles.add(cp.file_path, 'checkup_photos');
        if (fn) exportData._file_map.checkup_photos[cp.file_path] = fn;
      }
      if (cp.thumbnail_path && cp.thumbnail_path !== cp.file_path) {
        const fn = await backupFiles.add(cp.thumbnail_path, 'checkup_photos');
        // 同上：映射值 = 实际文件名，不能加前缀（否则恢复后指向不存在的路径）
        if (fn) exportData._file_map.checkup_photos[cp.thumbnail_path] = fn;
      }
    }

    // ====== 3. 检查报告文件 → files/checkup_reports/<filename> ======
    const checkupReports = readTable('checkup_report');
    for (const cr of checkupReports) {
      if (cr.file_path) {
        const fn = await backupFiles.add(cr.file_path, 'checkup_reports');
        if (fn) exportData._file_map.checkup_reports[cr.file_path] = fn;
      }
    }

    // ====== 3b. 日记插图 → files/diary/<filename> ======
    // 日记插图是以 **URL（文件名）** 存在正文 HTML 里的，所以只要保住**同名文件**即可，
    // 不需要改写任何数据库内容。此前完全没纳入备份 ⇒ 恢复后日记里的图会全丢。
    exportData._file_map.diary = {};
    try {
      const diaryDir = path.join(config.PHOTOS_DIR, 'diary');
      const diaryFiles = fs.existsSync(diaryDir) ? fs.readdirSync(diaryDir) : [];
      for (const name of diaryFiles) {
        const src = path.join(diaryDir, name);
        const fn = await backupFiles.add(src, 'diary');
        if (fn) exportData._file_map.diary[name] = fn;
      }
    } catch (e) {
      log.warn('文件', `备份日记插图失败: ${e.message}`);
    }

    // ====== 4. 配置文件 → files/config/ （确保跨机器迁移完整） ======
    // 注意分流：wecom.json 是「可写状态文件」（在 DATA_DIR），
    // 其余是「内置只读知识库」（在 ASSETS_DIR）。
    // ⚠️ 必须与上面的 WRITABLE_CONFIG_FILES 保持同步：
    // 这里漏一个，该配置就**不进备份**（用户填的推送地址/密钥恢复后丢失）；
    // 那边漏一个，恢复时会写错目录（落到安装目录、下次升级被冲掉）。
    // 飞书渠道两个都漏了，2026-09-26 一并补上。
    const configSources = [
      { name: 'wecom.json', srcPath: path.join(config.DATA_DIR, 'wecom.json') },
      { name: 'feishu.json', srcPath: path.join(config.DATA_DIR, 'feishu.json') },
      { name: 'dingtalk.json', srcPath: path.join(config.DATA_DIR, 'dingtalk.json') },
      { name: 'bark.json', srcPath: path.join(config.DATA_DIR, 'bark.json') },
      { name: 'daily_push_state.json', srcPath: path.join(config.DATA_DIR, 'daily_push_state.json') },
      { name: 'schedule_dates.json', srcPath: path.join(config.DATA_DIR, 'schedule_dates.json') },
      { name: 'trusted_dirs.json', srcPath: path.join(config.DATA_DIR, 'trusted_dirs.json') },
      // 自定义推送出口（多个接口 / 多个 Bark）：不打包 ⇒ 恢复后用户配的出口、请求头、密钥全没了。
      { name: 'push-custom.json', srcPath: path.join(config.DATA_DIR, 'push-custom.json') },
      // 定时全量备份的配置与运行状态（与 WRITABLE_CONFIG_FILES 必须成对登记）
      { name: 'backup_schedule.json', srcPath: path.join(config.DATA_DIR, 'backup_schedule.json') },
      { name: 'checkup_schedule.json', srcPath: path.join(config.ASSETS_DIR, 'checkup_schedule.json') },
      { name: 'recipes.json', srcPath: path.join(config.ASSETS_DIR, 'recipes.json') },
      { name: 'food_safety_v3.json', srcPath: path.join(config.ASSETS_DIR, 'food_safety_v3.json') },
    ];
    let configCount = 0;
    for (const cf of configSources) {
      if (fs.existsSync(cf.srcPath)) {
        const fn = await backupFiles.add(cf.srcPath, 'config');
        if (fn) { exportData._file_map.config[cf.name] = fn; configCount++; }
      }
    }

    // 🔴 清单必须以**写入器的真实落盘数**为准：原来是每次复制 `count++`，库里两行指向
    //    同一个文件就数两遍（2026-12-17 实测清单 26 / 落盘 23，且 59 轮曾把它误解释成
    //    「指向已删文件的旧行」—— 实际是重复引用）。清单数一旦吹大，用户按清单核对备份
    //    永远对不上，也就无法判断这份备份是不是完整的。
    exportData.file_manifest = backupFiles.stats();
    const missingRefs = backupFiles.missing();
    const failedRefs = backupFiles.failed();
    if (missingRefs.total > 0) {
      log.warn('备份', '有记录引用的文件已不在磁盘上，未进备份', missingRefs.by_type);
    }
    if (failedRefs.total > 0) {
      log.warn('备份', '有文件读取/复制失败，未进备份', failedRefs.by_type);
    }
    // 清单里缺文件只是警告（原文件本来就可能被用户手动删掉），备份仍算成功；
    // 结果句里把缺了多少写明，别让用户以为备份完整（tail 在返回体外拼好）。

    fs.writeFileSync(path.join(backupDir, 'data.json'), JSON.stringify(exportData, null, 2));
    // 备份包整体权限收敛（目录 0700 / 文件 0600）：data.json 里是最全的一份健康数据，
    // 不能让默认 umask（644）决定它的可见范围。
    try { fs.chmodSync(path.join(backupDir, 'data.json'), 0o600); } catch (e) { /* Windows 静默 */ }
    try { fs.chmodSync(backupDir, 0o700); } catch (e) { /* Windows 静默 */ }

    let totalRows = 0;
    const stats = {};
    for (const [k, v] of Object.entries(exportData.tables)) {
      stats[k] = v.length;
      totalRows += v.length;
    }

    log.api(logTag, '全量备份完成', {
      dir: backupDir,
      rows: totalRows,
      files: exportData.file_manifest.total,
      missing: missingRefs.total,
      failed: failedRefs.total,
    });
    // 清单里有「少掉的」必须在结果句里说出来：清单数=落盘数之后，少掉的那部分不会再
    // 藏在「26 vs 23」这种差额里，而是明写原因（原文件已不在 / 读取失败），
    // 否则用户以为备份完整、直到恢复那天才发现照片缺几张。
    let tail = '';
    if (missingRefs.total > 0) {
      tail += `；另有 ${missingRefs.total} 条记录的原文件已不在 NAS 上（可能被手动删除），未进备份`;
    }
    if (failedRefs.total > 0) {
      tail += `；${failedRefs.total} 个文件读取/复制失败，未进备份（详见应用日志）`;
    }
    return {
      data: {
        dir: backupDir,
        total_rows: totalRows,
        files: exportData.file_manifest,
        file_missing: missingRefs,
        file_failed: failedRefs,
        stats,
        created_at: new Date().toISOString(),
      },
      message: `备份完成: ${totalRows} 条记录, ${exportData.file_manifest.total} 个文件${tail}`,
    };
}

// 手动备份入口：与抽出前逐字段同形（code / data / message 与业务码 1001 / 1002 / 1003 都不变）
router.post('/backup', verifyAuth, async (req, res) => {
  const busy = _withDestructiveGate(res, '备份');
  if (busy) {
    return res.json({ code: 1001, data: null, message: `已经有一个「${busy}」任务在进行中，请等它结束后再操作（不要重复点击）` });
  }
  try {
    const { dir } = req.body || {};
    const out = await runFullBackup(dir, { uid: req.state && req.state.user_id });
    res.json({ code: 0, data: out.data, message: out.message });
  } catch (error) {
    if (error && error.isBackupError) {
      return res.json({ code: error.code || 1001, data: error.data || null, message: error.message });
    }
    log.error('备份', '全量备份失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * 「定时备份」专用入口（供 services/backup-schedule.js 调用）。
 * 与 POST /backup 共用同一把互斥闸与同一份备份主体（runFullBackup），只换前缀与日志标签。
 * 闸被占用（手动备份/恢复正在跑）时抛 retryLater：调度器据此**不记当天已尝试**，
 * 下一分钟再试 —— 手动任务总会结束，不该因为撞车就白白跳过一整天的备份。
 */
async function runScheduledBackupOnce(rawDir) {
  const gateName = '定时备份';
  const busy = _acquireDestructiveGate(gateName);
  if (busy) {
    const err = _backupError({ code: 1001, message: `已经有一个「${busy}」任务在进行中，稍后会自动重试` });
    err.retryLater = true;
    throw err;
  }
  try {
    return await runFullBackup(rawDir, { prefix: 'backup_sched_', logTag: '定时备份' });
  } finally {
    _releaseDestructiveGate(gateName);
  }
}

// ============================================================================
// 定时全量备份（2026-12-23）：
//   GET  /backup/schedule           读配置 + 运行状态 + 下次时间 + 落点体检（含「是否与数据同盘」）
//   PUT  /backup/schedule           保存配置（开关 / 频率 / 时间 / 目标目录 / 保留份数）
//   POST /backup/schedule/run-now   立即按当前配置跑一次（不看时间与开关）
//
// 权限与 POST /backup 同档（verifyAuth，不锁管理员）：手动备份被拍板为「全家日常功能」，
// 这组接口只是同一件事按时间自动做，不另立身份闸门；安全边界同样靠落点授权范围 + 系统 ACL。
// message 一律不带绝对路径（路径只放 data 里）—— 带 /vol* 的 message 会被出口脱敏整句替换。
// ============================================================================
const backupSchedule = require('../services/backup-schedule');

router.get('/backup/schedule', verifyAuth, (req, res) => {
  try {
    const st = backupSchedule.getStatus();
    // ?preview=1&dir=<路径> 只做「预览体检」（设置页改了目录还没保存时看是否同盘/授权），
    // 不落盘、不改配置；preview=1 且 dir 为空 = 预览「改回默认位置」的落点。
    let target;
    if (req.query.preview === '1') {
      target = inspectBackupTarget(typeof req.query.dir === 'string' ? req.query.dir.trim() : '');
    } else {
      target = inspectBackupTarget(st.config.dir);
    }
    res.json({ code: 0, data: { ...st, ...target }, message: 'success' });
  } catch (e) {
    log.warn('定时备份', `读取定时备份设置失败: ${e.message}`);
    res.json({ code: 1001, data: null, message: '读取定时备份设置失败，请稍后重试' });
  }
});

router.put('/backup/schedule', verifyAuth, (req, res) => {
  try {
    // 先做字段校验（频率/时间/保留份数），再校验目录落点（与 POST /backup 的第一道闸同口径）
    const cfg = backupSchedule.validateConfigInput(req.body || {});
    if (cfg.dir && !_isUnderAnyRoot(cfg.dir, _exportAllowedRoots())) {
      return res.json({
        code: 1003,
        data: null,
        message: '这个文件夹不在应用的授权范围内，不能存定时备份。请先在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里添加该文件夹，或改用默认备份位置。',
      });
    }
    const st = backupSchedule.saveConfig(cfg);
    const target = inspectBackupTarget(st.config.dir);
    res.json({
      code: 0,
      data: { ...st, ...target },
      message: st.config.enabled ? '定时备份已保存' : '定时备份已保存（当前为关闭状态）',
    });
  } catch (e) {
    res.json({ code: e.code || 1001, data: null, message: e.message || '保存定时备份设置失败' });
  }
});

router.post('/backup/schedule/run-now', verifyAuth, async (req, res) => {
  try {
    const out = await backupSchedule.runNow();
    if (out.ok) return res.json({ code: 0, data: out.data, message: out.message || '定时备份已完成' });
    return res.json({ code: out.code || 1001, data: out.data || null, message: out.message || '定时备份失败' });
  } catch (e) {
    log.error('定时备份', '手动触发定时备份失败', { error: e.message });
    res.json({ code: 1001, data: null, message: '定时备份失败，请稍后重试或查看应用日志' });
  }
});

// ============================================================================
// 恢复码（2026-12-07）：恢复前的「二次确认」，挡误点，不挡人
//
// 四条口子：
//   GET  /restore-code/status  → 有没有设过码（前端据此显示「设置」还是「修改」）
//   POST /restore-code         → 设置 / 修改（修改必须带 old_code，否则等于把闸门白送掉）
//   POST /restore-code/reset   → **忘记码的唯一出路**：清空（仅管理员）。清空后仍不能恢复，
//                                必须先重设一个 —— 出口只解死锁，不拆闸门
//   恢复类 5 条                → 入参带 restore_code，由 checkOrMessage 统一判
// 码本身只存 sha256，不落明文（app_config 会随备份导出，明文等于把确认变成自动通过）。
// ============================================================================
router.get('/restore-code/status', requireBrowserUser, async (req, res) => {
  try {
    res.json({ code: 0, data: { has_code: await restoreCode.hasCode() }, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/restore-code', requireBrowserUser, (req, res) => serialize(async () => {
  try {
    const { code, old_code } = req.body || {};
    const uid = req.state && req.state.user_id;
    if (await restoreCode.hasCode()) {
      const deny = await restoreCode.checkOrMessage(old_code, uid);
      if (deny) {
        return res.status(403).json({ code: 403, data: null, message: '原恢复码不对，未修改（' + deny + '）' });
      }
    }
    const bad = restoreCode.validate(code);
    if (bad) return res.json({ code: 1001, data: null, message: bad });
    await restoreCode.setCode(code);
    log.api('恢复码', '恢复码已更新');
    res.json({ code: 0, data: { has_code: true }, message: '恢复码已保存' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
}));

/**
 * 清空恢复码（忘记码时的唯一出路）。**仅管理员**。
 * ⚠️ 清空 ≠ 放行：`has_code=false` 之后 checkOrMessage 仍然拒绝恢复，必须先重设。
 *    所以这个接口的存在不降低「误点恢复」的防护强度，只是不让用户被一个忘掉的码锁死。
 */
router.post('/restore-code/reset', requireAdmin, (req, res) => serialize(async () => {
  try {
    if (!(await restoreCode.hasCode())) {
      return res.json({ code: 0, data: { has_code: false }, message: '还没有设置恢复码，无需重置' });
    }
    await restoreCode.clearCode();
    const who = (req.state && req.state.username) || '';
    log.api('恢复码', `恢复码已被管理员清空${who ? '（' + who + '）' : ''}：需重新设置后才能恢复数据`);
    res.json({ code: 0, data: { has_code: false }, message: '恢复码已清空：请重新设置一个恢复码，之后才能恢复数据' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
}));

/**
 * GET /restore/preview —— 恢复**前**把「要覆盖成什么样」摆出来（只读，不动任何数据）。
 *
 * 【为什么需要】2026-12-08 巡检记下的真实缺口：`POST /restore`（指定目录恢复）对
 * 「这是一份三个月前的旧备份」没有任何提示 —— 用户手滑选错就静默覆盖，界面只回
 * 「恢复完成：155 条记录」。`/restore-latest` 早已在成功消息里带了
 * `snapshot_at` / `snapshot_age_days` 与旧快照警告，但那是**覆盖之后**才看到的，
 * 只能算事后告知；`/restore` 则连这个都没有。
 *
 * 这个接口让前端能在**覆盖之前**做二次确认。口径与 `/restore`、`/restore-latest`
 * 共用 `_backupMeta()`（同一个「快照时间/行数/体积」判据），避免三处各算一套。
 *
 * 🔴 只读：不加恢复码校验（它不改动任何数据，与 GET /export/backups 同档），
 *    但路径范围校验照旧 —— 不允许拿它探测备份范围之外的目录。
 */
router.get('/restore/preview', verifyAuth, (req, res) => {
  try {
    const dir = (req.query || {}).dir;
    if (!dir) return res.json({ code: 1001, data: null, message: '请指定备份目录路径' });
    const restoreDir = path.resolve(String(dir));
    if (!fs.existsSync(restoreDir)) {
      return res.json({ code: 1001, data: null, message: '这个备份目录不存在（可能已被移走或删掉）。请在备份列表里重新选一个可用的。' });
    }
    if (!_isUnderAnyRoot(restoreDir, _backupSearchRoots())) {
      return res.json({ code: 1001, data: null, message: '不允许查看该目录，超出备份目录范围' });
    }
    if (!fs.existsSync(path.join(restoreDir, 'data.json'))) {
      return res.json({ code: 1001, data: null, message: '目录中没有 data.json 文件' });
    }

    const meta = _backupMeta(restoreDir);
    const snapshotAt = meta.snapshot_at;
    const snapshotAgeDays = snapshotAt
      ? Math.floor((Date.now() - Date.parse(snapshotAt)) / 86400000)
      : null;
    // 当前库里有多少行：让用户看到「会被替换掉多少」。只读 COUNT，不锁库。
    let currentRows = null;
    try {
      let n = 0;
      for (const t of ALL_TABLES) {
        try { n += db.queryOne(`SELECT COUNT(*) AS c FROM ${t}`).c; } catch { /* 缺表跳过 */ }
      }
      currentRows = n;
    } catch { /* 库未就绪就留 null，前端按「未知」显示 */ }

    // 旧快照警告的门槛与 /restore-latest 保持一致（7 天），别两处各定一个数
    const isOld = snapshotAgeDays !== null && snapshotAgeDays >= 7;
    res.json({
      code: 0,
      data: {
        backup_dir: restoreDir,
        backup_name: path.basename(restoreDir),
        snapshot_at: snapshotAt,
        snapshot_age_days: snapshotAgeDays,
        is_old_snapshot: isOld,
        rows: meta.rows,
        files: meta.files,
        size: meta.size,
        data_ok: meta.data_ok,
        current_rows: currentRows,
      },
      message: isOld
        ? `这是一份 ${snapshotAgeDays} 天前的旧快照（${meta.rows == null ? '行数未知' : meta.rows + ' 条记录'}）。恢复后这段时间的新记录不在里面，现有数据会被它整体覆盖。`
        : (meta.rows == null ? '备份可恢复，但读不到行数摘要。' : `备份含 ${meta.rows} 条记录，恢复后现有数据会被它整体覆盖。`),
    });
  } catch (error) {
    log.error('恢复', '恢复预检失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/restore', async (req, res) => {
  try {
    const busy = _withDestructiveGate(res, '恢复');
    if (busy) {
      return res.json({ code: 1001, data: null, message: `已经有一个「${busy}」任务在进行中，请等它结束后再操作（不要重复点击）` });
    }
    const deny = await restoreCode.checkOrMessage((req.body || {}).restore_code, req.state && req.state.user_id);
    if (deny) return res.status(403).json({ code: 403, data: null, message: deny });
    const { dir } = req.body || {};
    log.info('export/恢复', `POST /restore 开始, dir=${dir}`);
    if (!dir) return res.json({ code: 1001, data: null, message: '请指定恢复目录路径' });
    const restoreDir = path.resolve(dir);
    if (!fs.existsSync(restoreDir)) {
      log.warn('export/恢复', `恢复目录不存在: ${restoreDir}`);
      return res.json({ code: 1001, data: null, message: '这个备份目录不存在（可能已被移走或删掉）。请在备份列表里重新选一个可用的。' });
    }
    // 路径安全校验：沿用「备份搜索范围」（= 备份落点 ∪ 授权目录 ∪ 手动确认目录 ∪ 共享目录），
    // 与 POST /backup 的可写范围、GET /export/backups 的可见范围三方对齐；
    // 否则会出现「导出到授权目录成功 → 列表能看见 → 点恢复却说超出范围」。
    if (!_isUnderAnyRoot(restoreDir, _backupSearchRoots())) {
      return res.json({ code: 1001, data: null, message: '不允许从该目录恢复，超出备份目录范围' });
    }

    const dataFile = path.join(restoreDir, 'data.json');
    if (!fs.existsSync(dataFile)) return res.json({ code: 1001, data: null, message: '目录中没有 data.json 文件' });

    log.api('恢复', '全量恢复开始', { dir: restoreDir });
    db.lockDb();
    let importData;
    try {
      importData = readBackupJson(dataFile);   // P2-3：超过 64MB 直接拒绝，不 JSON.parse
    } catch (parseErr) {
      db.unlockDb();
      if (parseErr.code === 'JSON_TOO_LARGE') return res.json({ code: 1001, data: null, message: parseErr.message });
      return res.json({ code: 1001, data: null, message: '备份文件格式错误或已损坏: ' + parseErr.message });
    }
    if (!importData || !importData.tables || typeof importData.tables !== 'object') {
      db.unlockDb();
      return res.json({ code: 1001, data: null, message: '备份文件数据结构无效，缺少 tables 字段' });
    }

    // ====== 1. 导入数据库表数据（事务保护） ======
    // 🔴 P2-5：恢复码属于「这台机器」，不属于备份 —— 先记下当前码，恢复完回写，
    //    否则 app_config 整表回滚会把码退回备份里那份（早于设码就变成「没设码」）。
    const codeSnap = await restoreCode.snapshotForRestore();
    // 路径映射表要提前取：写入时要用它放行「会被重写到允许目录」的旧路径（路径锚定），
    // 事务之外还要用它决定文件复制落点（与库内路径必须同一口径，否则又一次漂移）。
    const fileMap = importData._file_map || { album: {}, media: {}, checkup_photos: {}, checkup_reports: {}, config: {}, diary: {} };
    let totalRows = 0;
    let droppedRows = 0;
    let strippedThumbs = 0;
    const results = {};
    try {
      // 恢复是「整表清空再灌」：那一刻的删除不是用户删的，不能变成发给手机的删除通知
      db.setSyncMute(true);
      db.beginTransaction();
      // 按声明顺序写（父表在前）：恢复是 DELETE + 重写，顺序错会撞外键
      for (const table of ALL_TABLES) {
        // 🔴 「键是否存在」≠「行数是否为 0」（2026-12-11 审计 P1-2）。
        //   键在、值是空数组 ⇒ 备份当时这张表就是空的 ⇒ 必须照常 DELETE（= 恢复成备份状态）
        //   键不在          ⇒ 老版本备份根本没导出这张表 ⇒ 跳过，不许把现有数据清空
        // 原先只看 rows.length，把这两种情况混成一件：「空表」被当成「缺表」跳过。后果不对称 ——
        //   有 pregnancy 外键的 13 张子表会被 DELETE FROM pregnancy 的级联清空，
        //   没有外键的 7 张（checkup_report / checkup_photo / lab_result / contraction_session …）
        //   却原样留着 ⇒「恢复成功」之后既不是备份状态也不是恢复前状态，还会造出
        //   checkup_id 指向已不存在产检的悬空行（界面上看不到，检查单合集导出却会全带上）。
        const present = Object.prototype.hasOwnProperty.call(importData.tables, table);
        if (!present) continue;                 // 老备份缺表：保持现有数据
        const rows = importData.tables[table];
        if (!Array.isArray(rows)) {             // 备份里写坏了：同样保持，但要留痕
          log.warn('恢复', `tables.${table} 不是数组，已跳过该表（保持现有数据）`);
          continue;
        }
        // 与 /restore-latest 保持一致：**先清空该表再按备份写入**（=「恢复到该备份的状态」）。
        // 原实现只做 INSERT OR REPLACE（合并语义）：备份之后新建的记录不会消失，
        // 用户会以为"我恢复过了"却发现数据没变回去 —— 两个恢复入口语义不同，极易误解。
        db.run(`DELETE FROM ${table}`);
        const r = writeTable(table, rows, fileMap);
        results[table] = r.count;
        totalRows += r.count;
        // 被路径锚定丢掉的行不算「失败」（路径在本机本来就读不到，写了也是坏行），
        // 但**绝不能静默**：恢复会先清空该表，用户必须知道少了几行。
        droppedRows += r.dropped;
        strippedThumbs += r.stripped || 0;
        // 🔴 这里是「先 DELETE 再写入」：writeTable 静默跳过的行必须让整个事务回滚，
        // 否则就是「表被清空、只写回一部分」——比不恢复更糟。
        if (r.failed > 0) throw new Error(`${table}: ${r.failed} 行写入失败（该表已清空，必须回滚）`);
      }

      // ====== 2. 路径映射表（跨机器迁移核心） ======

      // ====== 3. 重写数据库中的绝对路径 → 本机路径 ======
      // 口径与文件复制完全一致：同一台机器上原路径合法 ⇒ 不改写（原路径就是原位），
      // 跨机器才按「根目录 + 文件名」改写。
      function rewriteTablePaths(table, pathColumn, mapObj, newBaseDir) {
        const rows = db.queryAll(`SELECT id, ${pathColumn} FROM ${table}`);
        for (const row of rows) {
          const oldPath = row[pathColumn];
          if (oldPath && mapObj[oldPath]) {
            const newPath = restoreTargetFor(oldPath, mapObj[oldPath], newBaseDir);
            if (newPath && newPath !== oldPath) {
              db.run(`UPDATE ${table} SET ${pathColumn} = ? WHERE id = ?`, [newPath, row.id]);
            }
          }
        }
      }

      // 3a. 先缓存视频的路径映射（在通用重写前读取原始旧路径）
      // 新版备份把视频放进 _file_map.media；旧备份把视频也放在 _file_map.album —— 两者都要认。
      const videoPathUpdates = [];
      const videoThumbUpdates = [];
      const videoRows = db.queryAll('SELECT id, file_path, thumbnail_path FROM pregnancy_photo WHERE media_type = \'video\'');
      for (const r of videoRows) {
        const mapped = (fileMap.media && fileMap.media[r.file_path]) || (fileMap.album && fileMap.album[r.file_path]);
        if (r.file_path && mapped) {
          const target = restoreTargetFor(r.file_path, mapped, config.MEDIA_DIR);
          if (target && target !== r.file_path) videoPathUpdates.push({ id: r.id, newPath: target });
        }
        // 🔴 视频封面也要落到 MEDIA_DIR（2026-12-08）：通用重写只认 album ⇒ 封面被搬到
        //    PHOTOS_DIR，视频本体却在 MEDIA_DIR，恢复一次就制造一次路径漂移。
        //    只认 media 映射（新版备份）；旧备份的封面在 files/album 里，保持原行为，
        //    由启动时的 healThumbPaths 再对齐。
        const mappedThumb = fileMap.media && fileMap.media[r.thumbnail_path];
        if (r.thumbnail_path && mappedThumb) {
          const target = restoreTargetFor(r.thumbnail_path, mappedThumb, config.MEDIA_DIR);
          if (target && target !== r.thumbnail_path) videoThumbUpdates.push({ id: r.id, newPath: target });
        }
      }

      // 3b. 相册照片：file_path + thumbnail_path → PHOTOS_DIR
      rewriteTablePaths('pregnancy_photo', 'file_path', fileMap.album, config.PHOTOS_DIR);
      rewriteTablePaths('pregnancy_photo', 'thumbnail_path', fileMap.album, config.PHOTOS_DIR);

      // 3c. 将视频路径从 PHOTOS_DIR 覆盖到 MEDIA_DIR（必须放在通用重写之后）
      for (const v of videoPathUpdates) {
        db.run('UPDATE pregnancy_photo SET file_path = ? WHERE id = ?', [v.newPath, v.id]);
      }
      for (const vt of videoThumbUpdates) {
        db.run('UPDATE pregnancy_photo SET thumbnail_path = ? WHERE id = ?', [vt.newPath, vt.id]);
      }
      // 产检照片
      rewriteTablePaths('checkup_photo', 'file_path', fileMap.checkup_photos, config.PHOTOS_DIR);
      rewriteTablePaths('checkup_photo', 'thumbnail_path', fileMap.checkup_photos, config.PHOTOS_DIR);
      // 检查报告：基准必须是 **files/checkup_reports 落地的那一层**（见下面 4c 的
      // copyDirFiles → PHOTOS_DIR/checkup_reports），不是 PHOTOS_DIR 根。
      // 🔴 2026-12-09 真机实测：这里原来写 config.PHOTOS_DIR，而文件被复制到
      //    PHOTOS_DIR/checkup_reports/ ⇒ 恢复完成后 checkup_report.file_path 指向一个
      //    不存在的文件，检查单页下载 404，直到下次启动被 media-backfill 的「路径自愈」
      //    按 basename 找回来才恢复（日志里那条 `路径自愈: xxx.pdf → …/checkup_reports/…pdf`
      //    就是它）。恢复接口自己就会重写路径，不该靠重启兜底。
      rewriteTablePaths('checkup_report', 'file_path', fileMap.checkup_reports,
        path.join(config.PHOTOS_DIR, 'checkup_reports'));

      db.commitTransaction();
    } catch (txError) {
      db.rollbackTransaction();
      db.setSyncMute(false);
      db.unlockDb();
      log.error('恢复', '全量恢复事务回滚', { error: txError.message });
      return res.json({ code: 1001, data: null, message: `恢复失败（已回滚）: ${txError.message}` });
    }
    db.setSyncMute(false);

    // ====== 4. 复制文件到本机对应目录 ======
    // ⚠️ 一律走 restoreBucketFiles（按 _file_map 回原位），**不再 copyDirFiles 平铺到根**：
    //    平铺会让 `photos/album/YYYY/MM/` 里的原文件变成无人引用的副本，恢复一次多一份。
    //    库内路径（上面第 3 步）与本步落点必须同一判据，否则又是「记录指向一个不存在的文件」。
    let fileCount = 0;
    // 内置知识库（recipes / food_safety_v3 / checkup_schedule）按当前版本保留、不覆盖旧备份里的：
    // 它们随应用升级，用三个月前的备份盖回去等于把食谱/安全库退回旧版。数字要能解释差额。
    let keptBuiltinCount = 0;
    // P2-2：文件复制失败要能被用户看见（只进日志等于没发生）
    const fileFailures = [];
    const onFail = (src, dest, msg) => fileFailures.push({ file: path.basename(src), error: msg });

    // 4a. 相册照片 files/album/ → PHOTOS_DIR（原路径合法则回原位）
    fileCount += await restoreBucketFiles(restoreDir, 'album', fileMap.album, config.PHOTOS_DIR, onFail);

    // 4a-2. 相册视频 files/media/ → MEDIA_DIR
    // 新版备份把视频分流到此处；旧备份的视频仍在 files/album/ 里（随 4a 按 album 映射回原位，
    // 旧路径合法时直接落回 media/ 原处，跨机器时才平铺到 PHOTOS_DIR 并由 media-backfill 自愈）。
    fileCount += await restoreBucketFiles(restoreDir, 'media', fileMap.media, config.MEDIA_DIR, onFail);

    // 4b. 产检照片 files/checkup_photos/ → PHOTOS_DIR
    fileCount += await restoreBucketFiles(restoreDir, 'checkup_photos', fileMap.checkup_photos, config.PHOTOS_DIR, onFail);

    // 4c. 检查报告 files/checkup_reports/ → PHOTOS_DIR/checkup_reports/（未登记的平铺兜底仍在这里）
    fileCount += await restoreBucketFiles(restoreDir, 'checkup_reports', fileMap.checkup_reports,
      path.join(config.PHOTOS_DIR, 'checkup_reports'), onFail);

    // 4d. 配置文件 files/config/ → 按类型分流（可写状态 → DATA_DIR；内置资源 → ASSETS_DIR）
    const srcConfigDir = path.join(restoreDir, 'files', 'config');
    const configRestore = restoreConfigDir(srcConfigDir);
    fileCount += configRestore.copied;
    if (configRestore.kept.length) keptBuiltinCount = configRestore.kept.length;

    // 4d-2. 日记插图 files/diary/ → PHOTOS_DIR/diary/
    // 文件名必须保持原样：日记正文里的 <img src> 存的就是这个文件名，改名会让插图全部失效。
    fileCount += await restoreBucketFiles(restoreDir, 'diary', fileMap.diary || {},
      path.join(config.PHOTOS_DIR, 'diary'), onFail);

    // 4e. 兼容旧版备份结构（files/ 直接递归复制）
    const legacyFilesDir = path.join(restoreDir, 'files');
    if (fs.existsSync(legacyFilesDir) && !importData._file_map) {
      // 只有在没有 _file_map 时才走旧逻辑（说明是旧版备份）
      fileCount += await copyDirContentsRecursive(legacyFilesDir, config.PHOTOS_DIR);
    }

    // 4f. 兼容更旧的 photos/media/checkup_reports 目录
    const legacyPhotosDir = path.join(restoreDir, 'photos');
    if (fs.existsSync(legacyPhotosDir)) fileCount += copyDirFiles(legacyPhotosDir, config.PHOTOS_DIR);
    const legacyMediaDir = path.join(restoreDir, 'media');
    if (fs.existsSync(legacyMediaDir)) fileCount += copyDirFiles(legacyMediaDir, config.MEDIA_DIR);
    const legacyReportsDir = path.join(restoreDir, 'checkup_reports');
    if (fs.existsSync(legacyReportsDir)) fileCount += copyDirFiles(legacyReportsDir, path.join(config.PHOTOS_DIR, 'checkup_reports'));

    // ⚠️ 顺序不能颠倒：saveDb() 内部遇到 _dbLocked 会直接 return，
    // 写在 unlockDb() 前面等于根本没保存 —— 恢复结果只存在于内存，
    // 要等下一个 30 秒定时落盘才真正上盘，这中间重启/停止应用就前功尽弃，
    // 而接口已经回报「恢复完成」了。
    // P2-5：把恢复前的恢复码回写（含「本机本来没设码」⇒ 不要装上备份里那个码）
    await restoreCode.reapplyAfterRestore(codeSnap);
    db.unlockDb();
    db.saveDb();
    // 恢复后的两件事（见 db.js 里的注释）：删掉本次恢复自己造出来的"删除"，
    // 再把数据代次 +1 —— 手机端下次拉取看到代次变了就清缓存全量重拉，
    // 否则它会一直拿着"恢复前才有、恢复后已不存在"的记录。
    db.clearSyncTombstones();
    db.bumpSyncEpoch();
    _afterDbRestored('restore');
    log.api('恢复', '全量恢复完成', { rows: totalRows, files: fileCount, dropped: droppedRows, strippedThumbs, failed: fileFailures.length });
    // 🔴 与 /restore-latest 同一口径：必须说清「恢复的是哪一份、什么时候的快照」。
    //    2026-12-08 巡检记下的缺口 —— 这里原来只回「恢复完成: 155 条记录」，
    //    用户恢复完根本不知道是三个月前的还是昨晚的，手滑选错也看不出来。
    //    （预检接口 GET /restore/preview 负责「覆盖前」确认，这里负责「覆盖后」告知。）
    const doneMeta = _backupMeta(restoreDir);
    const snapshotAt = doneMeta.snapshot_at;
    const snapshotAgeDays = snapshotAt
      ? Math.floor((Date.now() - Date.parse(snapshotAt)) / 86400000)
      : null;
    res.json({
      code: 0,
      data: {
        total_rows: totalRows, files: fileCount, dropped_rows: droppedRows, results,
        thumbs_rebuilt: strippedThumbs,
        files_failed: fileFailures.length, files_failed_samples: fileFailures.slice(0, 5),
        backup_dir: restoreDir, backup_name: path.basename(restoreDir),
        snapshot_at: snapshotAt, snapshot_age_days: snapshotAgeDays,
      },
      message: `恢复完成: ${totalRows} 条记录, ${fileCount} 个文件`
        + (snapshotAt ? `（来自 ${path.basename(restoreDir)}，快照时间 ${String(snapshotAt).slice(0, 16).replace('T', ' ')}${snapshotAgeDays && snapshotAgeDays >= 1 ? `，距今 ${snapshotAgeDays} 天` : ''}）` : `（来自 ${path.basename(restoreDir)}）`)
        + (snapshotAgeDays && snapshotAgeDays >= 7 ? `。⚠️ 这是一份 ${snapshotAgeDays} 天前的旧快照：恢复后这段时间的新记录不在里面，旧数据已由本次覆盖。` : '')
        + (droppedRows ? `（另有 ${droppedRows} 条记录因文件路径不在本机允许目录内被跳过，未写入）` : '')
        + (strippedThumbs ? `（${strippedThumbs} 张旧缩略图路径已作废，恢复后自动重建）` : '')
        + (keptBuiltinCount ? `（${keptBuiltinCount} 个内置知识库按当前版本保留，未被旧备份覆盖）` : '')
        + (fileFailures.length ? `。⚠️ 有 ${fileFailures.length} 个文件复制失败（记录已恢复但对应文件缺失），可重试恢复或检查磁盘权限` : ''),
    });
  } catch (error) {
    db.unlockDb();
    log.error('恢复', '全量恢复失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

const CSV_FIELDS = [
  { key: 'record_date', label: '日期' },
  { key: 'weight', label: '体重(kg)' },
  { key: 'bust', label: '胸围(cm)' },
  { key: 'waist', label: '腰围(cm)' },
  { key: 'hip', label: '臀围(cm)' },
  { key: 'blood_pressure_systolic', label: '收缩压' },
  { key: 'blood_pressure_diastolic', label: '舒张压' },
  { key: 'blood_glucose_fasting', label: '空腹血糖' },
  { key: 'blood_glucose_1h', label: '餐后1h血糖' },
  { key: 'blood_glucose_2h', label: '餐后2h血糖' },
  { key: 'body_temperature', label: '体温(℃)' },
  { key: 'fetal_heart_rate', label: '胎心率(bpm)' },
  { key: 'hcg_value', label: 'HCG' },
  { key: 'progesterone', label: '孕酮(ng/mL)' },
  { key: 'estradiol', label: '雌二醇(pg/mL)' },
  { key: 'lh', label: '促黄体生成素(mIU/mL)' },
  // 产检 / B超测量（2026-12-22 补全遗漏的记录字段）
  { key: 'gestational_sac', label: '孕囊平均直径(mm)' },
  { key: 'gestational_sac_size', label: '孕囊大小(mm)' },
  { key: 'fundal_height', label: '宫高(cm)' },
  { key: 'abdominal_girth', label: '腹围(cm)' },
  { key: 'fetal_position', label: '胎位' },
  { key: 'cervical_length', label: '宫颈长度(mm)' },
  { key: 'amniotic_fluid_index', label: '羊水指数(cm)' },
  { key: 'umbilical_sd', label: '脐动脉S/D' },
  { key: 'fetal_weight_est', label: '胎儿估重(g)' },
  // 孕期常见化验（2026-12-22 补全遗漏的记录字段）
  { key: 'hemoglobin', label: '血红蛋白(g/L)' },
  { key: 'tsh', label: '促甲状腺激素(mIU/L)' },
  { key: 'ferritin', label: '铁蛋白(ng/mL)' },
  { key: 'vitamin_d', label: '维生素D(ng/mL)' },
  { key: 'hba1c', label: '糖化血红蛋白(%)' },
  { key: 'bile_acid', label: '总胆汁酸(μmol/L)' },
  { key: 'uric_acid', label: '尿酸(μmol/L)' },
  { key: 'sleep_hours', label: '睡眠时长(h)' },
  { key: 'sleep_quality', label: '睡眠质量' },
  { key: 'sleep_start', label: '入睡时间' },
  { key: 'sleep_end', label: '起床时间' },
  { key: 'water_intake', label: '饮水量(ml)' },
  { key: 'exercise_type', label: '运动类型' },
  { key: 'exercise_duration', label: '运动时长(min)' },
  { key: 'exercise_intensity', label: '运动强度' },
  { key: 'fetal_movement_count', label: '胎动次数' },
  { key: 'fetal_movement_duration', label: '胎动时长(min)' },
  { key: 'contraction_count', label: '宫缩次数' },
  { key: 'mood', label: '心情(1-5)' },
  { key: 'mood_note', label: '心情备注' },
  { key: 'symptoms', label: '症状' },
  { key: 'diet_note', label: '饮食备注' },
  { key: 'medication', label: '用药记录' },
  { key: 'supplement_record', label: '营养补充' },
  { key: 'intimacy_note', label: '爱爱记录' },
  { key: 'stool_record', label: '排便情况' },
  { key: 'diary_html', label: '日记正文' },
  { key: 'note', label: '旧日记/备注' },
  { key: 'stool', label: '排便' },
  { key: 'edema_level', label: '水肿等级' },
  { key: 'vaginal_discharge', label: '分泌物' },
  { key: 'skin_condition', label: '皮肤状况' },
  { key: 'urination_frequency', label: '尿频' },
  { key: 'hcg_weeks', label: 'HCG孕周' },
  { key: 'uric_acid_period', label: '尿酸周期' },
  { key: 'plan_text', label: '今日计划' },
  { key: 'plan_date', label: '计划日期' },
  { key: 'habit_text', label: '习惯打卡' },
  { key: 'contraction_interval', label: '宫缩间隔(分)' },
  { key: 'contraction_duration', label: '宫缩持续(秒)' },
  { key: 'contraction_pain', label: '宫缩疼痛感' },
  { key: 'intimacy_record', label: '爱爱详情' },
  // 自定义记录条目每天的取值（2026-12-22）：JSON 对象 { <记录项id>: 值 }
  { key: 'custom_records', label: '自定义记录' },
];

// CSV 转义（含公式注入防护）已抽到 services/csv.js，便于单独测试

/**
 * 自定义记录条目（2026-12-22 用户需求）：daily_record.custom_records 是一列 JSON
 * （{ <记录项id>: 值 }），直接进 CSV 没人看得懂 ⇒ 翻成「名称：值；名称：值」。
 * 定义从 app_config（custom_record_types）读；读不到定义 / 坏 JSON 时退回原文（不丢数据）。
 */
function describeCustomRecords(raw, typesById) {
  if (raw == null || raw === '') return '';
  let map = null;
  try { map = JSON.parse(raw); } catch (e) { return String(raw); }
  if (!map || typeof map !== 'object' || Array.isArray(map)) return String(raw);
  const parts = [];
  for (const [id, v] of Object.entries(map)) {
    if (v == null || v === '') continue;
    const t = typesById[id];
    const name = t ? t.name : id;
    const val = String(v) + (t && t.kind === 'number' && t.unit ? ' ' + t.unit : '');
    parts.push(name + '：' + val);
  }
  return parts.join('；');
}

router.get('/export/csv', verifyAuth, async (req, res) => {
  try {
    const pregnancyId = req.query.pregnancy_id;
    const dateFrom = req.query.date_from;
    const dateTo = req.query.date_to;

    let sql = 'SELECT * FROM daily_record WHERE 1=1';
    const params = [];
    if (pregnancyId) { sql += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
    if (dateFrom) { sql += ' AND record_date >= ?'; params.push(dateFrom); }
    if (dateTo) { sql += ' AND record_date <= ?'; params.push(dateTo); }
    sql += ' ORDER BY record_date ASC';

    const stmt = db.getDb().prepare(sql);
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();

    // 轻量预检（手机端下载前先问一句「有没有数据」）：只回报条数，不生成文件
    if (req.query.check === '1') {
      return res.json({ code: 0, data: { count: rows.length }, message: 'success' });
    }

    if (rows.length === 0) {
      return res.json({ code: 1001, data: null, message: '没有可导出的记录数据' });
    }

    // 自定义记录条目的定义（名称 / 单位）：把 custom_records 的 JSON 翻成可读文本
    const customTypesById = {};
    try {
      const cfgRow = db.queryOne('SELECT value FROM app_config WHERE key = ?', ['custom_record_types']);
      const arr = cfgRow && cfgRow.value ? JSON.parse(cfgRow.value) : [];
      if (Array.isArray(arr)) for (const t of arr) if (t && t.id && t.name) customTypesById[t.id] = t;
    } catch (e) { /* 读不到定义就按原样输出 */ }

    const header = CSV_FIELDS.map(f => f.label).join(',');
    const csvLines = [header];
    for (const row of rows) {
      csvLines.push(CSV_FIELDS.map(f => escapeCsv(f.key === 'custom_records' ? describeCustomRecords(row.custom_records, customTypesById) : row[f.key])).join(','));
    }

    const csvContent = '\uFEFF' + csvLines.join('\n');
    const filename = `孕程记_健康记录_${config.localToday()}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    // 中文文件名要用 RFC 5987 的 filename* 形式；只给一个 URL 编码的 filename 会让浏览器
    // 把文件名显示成一串 %E5%AD%95…（前端改成「直接让浏览器下载」后，文件名完全由这里决定）
    res.setHeader('Content-Disposition', `attachment; filename="pregnancyjournal-records-${config.localToday()}.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(csvContent);

    log.api('CSV导出', '成功', { count: rows.length });
  } catch (error) {
    log.error('CSV导出', '失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * 统计汇总 + 每日记录清单导出（2026-12-29 用户需求）。
 * 与 /export/csv 的「宽表原始数据」互补：这里直接给可读结论（统计汇总）和
 * 「哪天记录了哪些」（每日清单，含自定义条目 / 当天产检 / 当天日记）。
 * hidden_types 由前端传入当前设备的隐藏记录项，保证导出与统计页看到的一致。
 */
router.get('/export/stats-csv', verifyAuth, async (req, res) => {
  try {
    const pregnancyId = String(req.query.pregnancy_id || '').trim().slice(0, 128);
    const dateFrom = String(req.query.date_from || '').trim();
    const dateTo = String(req.query.date_to || '').trim();
    if ((dateFrom && !config.isValidDate(dateFrom)) || (dateTo && !config.isValidDate(dateTo))) {
      return res.json({ code: 1001, data: null, message: '日期格式不正确，应为 YYYY-MM-DD' });
    }
    if (dateFrom && dateTo && dateFrom > dateTo) {
      return res.json({ code: 1001, data: null, message: '开始日期不能晚于结束日期' });
    }
    const hiddenTypes = String(req.query.hidden_types || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s && s.length <= 64)
      .slice(0, 300);

    // 先解析孕期档案：未传 pregnancy_id 时回落到当前孕期，后续所有查询都用同一个 id，
    // 避免「档案取了最新孕期、记录却把其它孕期混进来」。
    let pregnancy = null;
    try {
      if (pregnancyId) pregnancy = db.queryOne('SELECT * FROM pregnancy WHERE id = ?', [pregnancyId]);
      else pregnancy = db.queryOne('SELECT * FROM pregnancy ORDER BY is_active DESC, created_at DESC LIMIT 1');
    } catch (e) { /* 没建档也能导出：孕周留空 */ }
    const effectivePid = pregnancyId || (pregnancy && pregnancy.id ? String(pregnancy.id) : '');

    // 一次取该孕期全部每日记录，由 buildStatsExport 按 date_from/date_to 过滤：
    // 这样「体重较孕期首条」在选近 7/30/90 天导出时仍以全孕期第一条体重为基准（与统计页一致）。
    let sql = 'SELECT * FROM daily_record WHERE 1=1';
    const params = [];
    if (effectivePid) { sql += ' AND pregnancy_id = ?'; params.push(effectivePid); }
    sql += ' ORDER BY record_date ASC';
    const rows = db.queryAll(sql, params);

    // 自定义记录条目定义（名称 / 类型 / 单位），与 /export/csv 同一来源
    let customTypes = [];
    try {
      const cfgRow = db.queryOne('SELECT value FROM app_config WHERE key = ?', ['custom_record_types']);
      const arr = cfgRow && cfgRow.value ? JSON.parse(cfgRow.value) : [];
      if (Array.isArray(arr)) {
        customTypes = arr.filter((t) => t && typeof t === 'object' && t.id && t.name
          && ['number', 'text', 'option'].includes(t.kind));
      }
    } catch (e) { /* 坏配置按无自定义项处理 */ }

    // 当天的产检 / 日记也进每日清单（对应记录页日历的红/绿点）；表缺失或查询失败不拖垮导出
    let checkups = [];
    let diaries = [];
    try {
      // 取全部字段，供「三、产检记录」输出体重/血压/胎心/宫高/腹围与备注
      let csql = 'SELECT * FROM prenatal_checkup WHERE 1=1';
      const cparams = [];
      if (effectivePid) { csql += ' AND pregnancy_id = ?'; cparams.push(effectivePid); }
      if (dateFrom) { csql += ' AND checkup_date >= ?'; cparams.push(dateFrom); }
      if (dateTo) { csql += ' AND checkup_date <= ?'; cparams.push(dateTo); }
      csql += ' ORDER BY checkup_date ASC';
      checkups = db.queryAll(csql, cparams);
    } catch (e) { checkups = []; }
    try {
      let dsql = 'SELECT entry_date, title FROM diary_entry WHERE 1=1';
      const dparams = [];
      if (effectivePid) { dsql += ' AND pregnancy_id = ?'; dparams.push(effectivePid); }
      if (dateFrom) { dsql += ' AND entry_date >= ?'; dparams.push(dateFrom); }
      if (dateTo) { dsql += ' AND entry_date <= ?'; dparams.push(dateTo); }
      dsql += ' ORDER BY entry_date ASC';
      diaries = db.queryAll(dsql, dparams);
    } catch (e) { diaries = []; }

    const today = config.localToday();
    const out = buildStatsExport({
      rows, pregnancy, customTypes, hiddenTypes, checkups, diaries, today, dateFrom, dateTo,
    });

    // 手机端下载前预检：只回报有没有可导出的日期
    if (req.query.check === '1') {
      return res.json({ code: 0, data: { count: out.dayCount }, message: 'success' });
    }
    if (out.dayCount === 0) {
      return res.json({ code: 1001, data: null, message: '没有可导出的记录' });
    }

    const csvContent = '\uFEFF' + out.lines.join('\n');
    const filename = `孕程记_统计与每日清单_${today}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="pregnancyjournal-stats-${today}.csv"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.send(csvContent);

    log.api('统计导出', '成功', { days: out.dayCount, summary: out.summaryCount, alerts: out.alertCount });
  } catch (error) {
    log.error('统计导出', '失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

function _htmlToPlainText(html) {
  const ENT = {
    nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
    ndash: '–', mdash: '—', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
    middot: '·', ensp: ' ', emsp: ' ', thinsp: ' ', copy: '©', reg: '®', trade: '™',
    deg: '°', times: '×', divide: '÷', le: '≤', ge: '≥', ne: '≠',
  };
  return String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    // 历史富文本可能从网页复制夹带脚本/样式；正文只留可读文字，别把 CSS/JS 当日记印出去
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?\s*>/gi, '\n')
    .replace(/<\s*hr\s*\/?\s*>/gi, '\n')
    .replace(/<\s*\/\s*(?:p|div|h[1-6]|li|blockquote|tr|table|ul|ol|pre)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        try { return String.fromCodePoint(cp); } catch { return ''; }
      }
      const v = ENT[e.toLowerCase()];
      return v === undefined ? m : v;
    })
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function _plainDiaryText(raw) {
  const s = String(raw || '');
  return /<\/?[a-z][^>]*>/i.test(s) ? _htmlToPlainText(s) : s;
}

/**
 * TipTap JSON 拍平成纯文本。
 * ⚠️ 旧实现把每个 text 节点都当独立段落用 '\n' 拼：一段话里只要局部加粗/斜体，
 *    「今天」+<strong>「很开心」</strong>+「。」就被拆成三行；正常段落之间反倒没有真正的
 *    块级换行。这里按节点类型区分 inline 与 block：inline 直接拼接，块之间换行，
 *    hardBreak 保留换行，列表项带项目符号/序号，图片节点不输出文字（插图另外嵌入）。
 */
function _tiptapInlineText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'text') return String(node.text || '');
  if (node.type === 'hardBreak') return '\n';
  if (node.type === 'image') return '';
  if (Array.isArray(node.content)) return node.content.map(_tiptapInlineText).join('');
  return '';
}

function _tiptapBlockText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (node.type === 'doc') {
    return (node.content || []).map(_tiptapBlockText).filter(Boolean).join('\n');
  }
  if (node.type === 'bulletList' || node.type === 'orderedList') {
    return (node.content || []).map((item, idx) => {
      const body = _tiptapBlockText(item);
      if (!body) return '';
      const prefix = node.type === 'orderedList' ? `${idx + 1}. ` : '• ';
      return prefix + body.replace(/\n/g, '\n' + ' '.repeat(prefix.length));
    }).filter(Boolean).join('\n');
  }
  if (node.type === 'listItem' || node.type === 'blockquote') {
    return (node.content || []).map(_tiptapBlockText).filter(Boolean).join('\n');
  }
  if (node.type === 'heading' || node.type === 'paragraph') return _tiptapInlineText(node);
  if (node.type === 'codeBlock') {
    return (node.content || []).map(n => (n && typeof n.text === 'string') ? n.text : '').join('');
  }
  if (Array.isArray(node.content)) {
    return node.content.map(_tiptapBlockText).filter(Boolean).join('\n');
  }
  return _tiptapInlineText(node);
}

function extractTextFromTiptap(jsonContent) {
  try {
    if (!jsonContent) return '';
    let doc = jsonContent;
    if (typeof jsonContent === 'string') {
      try {
        doc = JSON.parse(jsonContent);
      } catch (e) {
        // 历史日记 / 富文本直接存 HTML 字符串（NAS 真机 2026-09-26 那篇就是 <h3>…</h3><p></p>）：
        // JSON.parse 失败后按 HTML/纯文本处理，PDF 里不再印出尖括号标签。
        return _plainDiaryText(jsonContent);
      }
    }
    if (typeof doc === 'string') return _plainDiaryText(doc);
    if (!doc || typeof doc !== 'object') return _plainDiaryText(doc);
    const text = Array.isArray(doc)
      ? doc.map(_tiptapBlockText).filter(Boolean).join('\n')
      : _tiptapBlockText(doc);
    return String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } catch {
    return _plainDiaryText(jsonContent);
  }
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// ========== PDF 字体查找 ==========
// 随包自带的开源中文字体（SIL OFL 1.1，见 assets/fonts/OFL.txt）。
// ⚠️ 2026-12-25 真机乱码事故：NAS 系统只装了 DroidSansFallbackFull.ttf，它只有 CJK 字形、
// 缺基本拉丁与数字（fc-query 实测 charset 只有 U+0020 后直接跳到 U+0E3F）——pdfkit 用它生成
// 日记/纪念册/检查单封面时，中文能显示但所有数字、英文、日期都变成方框（□）。
// 所以必须优先使用随包字体（Noto Sans SC：中文 + 拉丁 + 数字 + 标点完整覆盖）。
const BUNDLED_PDF_FONT = path.join(__dirname, '..', 'assets', 'fonts', 'NotoSansSC-Regular.otf');
function findChineseFont() {
  const singleFace = [
    BUNDLED_PDF_FONT,
    '/usr/share/fonts/truetype/droid/DroidSansFallbackFull.ttf',
    '/usr/share/fonts/truetype/wqy/wqy-microhei.ttf',
    '/usr/share/fonts/truetype/wqy/wqy-zenhei.ttf',
    '/usr/share/fonts/truetype/arphic/uming.ttf',
    '/usr/share/fonts/opentype/noto/NotoSansCJKsc-Regular.otf',
    '/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttf',
    'C:/Windows/Fonts/simhei.ttf',
    'C:/Windows/Fonts/Deng.ttf',
    'C:/Windows/Fonts/simkai.ttf',
    'C:/Windows/Fonts/simfang.ttf',
  ];
  const collections = [
    ['/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc', 'Noto Sans CJK SC'],
    ['/usr/share/fonts/truetype/noto/NotoSansCJK-Regular.ttc', 'Noto Sans CJK SC'],
    ['/usr/share/fonts/truetype/wqy/wqy-microhei.ttc', 'WenQuanYi Micro Hei'],
    ['/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc', 'WenQuanYi Zen Hei'],
    ['/System/Library/Fonts/PingFang.ttc', 'PingFang SC'],
    ['/System/Library/Fonts/STHeiti Light.ttc', 'Heiti SC'],
    ['C:/Windows/Fonts/msyh.ttc', 'Microsoft YaHei'],
    ['C:/Windows/Fonts/simsun.ttc', 'SimSun'],
  ];
  for (const fp of singleFace) {
    try { if (fs.existsSync(fp)) return { path: fp, family: null }; } catch { /* next */ }
  }
  for (const [fp, family] of collections) {
    try { if (fs.existsSync(fp)) return { path: fp, family }; } catch { /* next */ }
  }
  return null;
}

// 注册中文字体（兼容 .ttc 集合）
function registerChineseFont(doc, font) {
  if (!font) return false;
  try {
    if (font.family) doc.registerFont('Chinese', font.path, font.family);
    else doc.registerFont('Chinese', font.path);
    // 字形覆盖检测：决定写进 PDF 前要不要丢弃字体里根本没有的字符。
    // 检测失败不阻断注册，退回下面的静态 emoji 正则兜底。
    try {
      const check = _glyphCheckerForFont(font);
      if (check) doc.__pjFontHasGlyph = check;
    } catch (e) {
      log.warn('导出', `字体字形覆盖检测不可用(${path.basename(String(font.path))}): ${e.message}`);
    }
    return true;
  } catch (e) {
    log.warn('导出', `注册中文字体失败(${font.path}): ${e.message}`);
    return false;
  }
}

// 字体里没有的字符（彩色 emoji、私人区、变体选择符、零宽/双向控制符）写进 PDF 会变成
// 方框（□）、空白页或者让文字方向错乱。用真实的 fontkit 字体面判断 codepoint 有没有字形：
// 有字形的 ✓ ★ ♥ 等符号保留，没有的 emoji 丢弃；检测不到字体时才退回静态区间正则。
let _pdfFontkitLib = null;
const _pdfGlyphCheckerCache = new Map();
function _glyphCheckerForFont(font) {
  if (!font || !font.path) return null;
  const key = `${font.path}|${font.family || ''}`;
  if (_pdfGlyphCheckerCache.has(key)) return _pdfGlyphCheckerCache.get(key);
  let checker = null;
  try {
    if (!_pdfFontkitLib) _pdfFontkitLib = require('fontkit');
    const face = font.family
      ? _pdfFontkitLib.openSync(font.path, font.family)
      : _pdfFontkitLib.openSync(font.path);
    if (face && Array.isArray(face.characterSet)) {
      // 只留「有字形的码点集合」并立刻释放字体面（fontkit 对象 ~8MB），
      // 避免一次导出后长期把字体二进制挂在模块缓存里；Set 约 1MB 且查询 O(1)。
      const supported = new Set(face.characterSet);
      checker = (cp) => cp === 0x09 || cp === 0x0A || cp === 0x0D || supported.has(cp);
    } else if (face && typeof face.hasGlyphForCodePoint === 'function') {
      const memo = new Map();
      checker = (cp) => {
        if (cp === 0x09 || cp === 0x0A || cp === 0x0D) return true;
        if (!memo.has(cp)) {
          let ok = false;
          try { ok = !!face.hasGlyphForCodePoint(cp); } catch (_) { ok = false; }
          memo.set(cp, ok);
        }
        return memo.get(cp);
      };
    }
  } catch (e) {
    checker = null;
  }
  _pdfGlyphCheckerCache.set(key, checker);
  return checker;
}

// 零宽、双向控制、变体选择符等不可见格式字符：无论字体是否“有字形”都应该剥掉。
const PDF_FORMAT_CHAR_RE = /[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\u20D0-\u20FF\uFE00-\uFE0F\uFEFF\u{E0000}-\u{E007F}]/gu;
// 没有字体字形检测时的静态兜底：去掉 emoji 与符号区只留中文/拉丁/常用标点。
const PDF_EMOJI_RE = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}\u{20E3}]/gu;
function pdfSafeText(text, doc) {
  if (typeof text !== 'string') return text;
  let out = text.replace(PDF_FORMAT_CHAR_RE, '');
  const hasGlyph = doc && doc.__pjFontHasGlyph;
  if (typeof hasGlyph === 'function') {
    let kept = '';
    for (const ch of out) {
      const cp = ch.codePointAt(0);
      if (cp === 0x0A || cp === 0x0D || cp === 0x09 || cp === 0x20 || hasGlyph(cp)) kept += ch;
    }
    return kept;
  }
  out = out.replace(PDF_EMOJI_RE, '');
  return out;
}
function installPdfTextSanitizer(doc) {
  if (!doc || doc.__pjPdfTextSanitized || typeof doc.text !== 'function') return;
  const origText = doc.text.bind(doc);
  doc.text = function (text, ...args) {
    return origText(pdfSafeText(text, doc), ...args);
  };
  doc.__pjPdfTextSanitized = true;
}

// 按 Unicode 码点截断（而不是 UTF-16 code unit），避免把代理对切成半个乱码字符。
function _pdfClipChars(text, max) {
  const chars = Array.from(String(text == null ? '' : text));
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('');
}

// 页脚 / 页码角标画在底部页边距里（y > PH - bottomMargin）。pdfkit 的 doc.text 在
// y + 行高超过 page.maxY() 时会自动 addPage —— 之前“每页加页脚”的循环因此每页都多长出
// 一张空白页，页脚反而全印在空白页上（2026-12-25 真机日记 PDF 2 页变 4 页、相册 6 页变 20 页）。
// 画这类内容时临时放开 bottom margin，并关掉自动换行，画完恢复。
function pdfTextInMargin(doc, text, x, y, options = {}) {
  const page = doc.page;
  const oldBottom = page.margins.bottom;
  page.margins.bottom = 0;
  try {
    return doc.text(text, x, y, { ...options, lineBreak: false });
  } finally {
    page.margins.bottom = oldBottom;
  }
}

// ========== 日记 PDF 导出（真正 PDF） ==========
// 注意：当前实现在内存中累积全部 PDF chunk 后发送。若数据量极大（数百篇长日记/照片），
// 可能占用较多内存。后续可考虑改用流式响应（pipe）以降低内存峰值。
// ---- 日记 PDF 插图（2026-12-11）----
// 日记正文里的图是 TipTap 内联 <img>，此前 PDF 只导文字 —— 用户「导出来给家里人看」时，
// 最想看的恰恰是那几张照片。三级上限（单张/单篇/全篇）与相册、合集同一套思路：
// 不设总量闸门，一本带 200 张图的日记能直接把 NAS 内存打爆（历史事故的同类形态）。
const DIARY_PDF_MAX_IMAGE_BYTES = 15 * 1024 * 1024;   // 单张 15MB
const DIARY_PDF_MAX_TOTAL_BYTES = 120 * 1024 * 1024;  // 全篇图片总量 120MB（相册闸门是 300MB）
const DIARY_PDF_MAX_IMAGES = 9;                       // 单篇最多 9 张（再多也不像日记了）

/** 从正文 HTML 里按出现顺序取 <img src> —— 口径统一在 services/diary-images（删除清盘也用同一份） */
function _diaryImageSrcs(content) {
  return diaryImages.srcsFromContent(content);
}

/**
 * 导出时一篇日记的插图清单：正文里内联的 <img> 在前，再补上只写进 image_urls 的历史图。
 * 老接口 / 手工导入的日记可能只在 image_urls 里留了图、正文没有 <img>；只扫正文会漏图。
 * 返回 src 字符串（可能是完整 URL 或纯文件名），去重口径复用 diary-images.fileNameOf。
 */
function _diaryRowImageSrcs(row) {
  const out = _diaryImageSrcs(row && row.content);
  try {
    const seen = new Set(out.map(s => diaryImages.fileNameOf(s)).filter(Boolean));
    for (const name of diaryImages.namesOfRow(row)) {
      if (seen.has(name)) continue;
      seen.add(name);
      out.push(name);
    }
  } catch (e) { /* 读不出 image_urls 不影响正文里的图 */ }
  return out;
}

/**
 * <img src> → 磁盘文件（不存在/不合法返回 null）。
 *
 * 只认 diary 目录下的「纯文件名」：正文 content 可能来自导入/恢复的备份 JSON，
 * src 里塞 `../../etc/passwd` 时绝不能让 PDF 把数据目录外的文件嵌进去下载出去 ——
 * 与相册 `_albumImageCandidates` 同一判据（pathGuard 是闸门，fs.existsSync 不是）。
 * pdfkit 只吃 JPEG/PNG，webp/heic 一律跳过（HEIC 上传时已转 JPEG 并存原图）。
 */
function _diaryImageFile(src) {
  try {
    const base = diaryImages.fileNameOf(src);
    if (!base) return null;
    if (!/\.(jpe?g|png)$/i.test(base)) return null; // pdfkit 只吃 JPEG/PNG
    const full = diaryImages.filePathOf(base);
    if (!full) return null;
    if (!pathGuard.isAllowed(full)) return null;
    if (!fs.existsSync(full)) return null;
    const size = fs.statSync(full).size;
    if (!size || size > DIARY_PDF_MAX_IMAGE_BYTES) return null;
    return { file: full, size };
  } catch (e) {
    return null;
  }
}

/**
 * 图片在 PDF 里的**显示**尺寸（2026-12-30 用户反馈：竖拍照片导出被拉扁）。
 *
 * pdfkit 会解析 JPEG 的 EXIF orientation，并在排版时对 orientation 5–8 内部交换宽高
 * 再旋转（见 pdfkit ImagesMixin.image：`if (image.orientation > 4) [width, height] = [height, width]`）。
 * 调用方若仍用原始的 img.width / img.height 算缩放和版面框，就会给出横卧的框，
 * 手机竖拍（orientation=6/7/8）的照片会被压成宽扁一张。
 * 这里返回与 pdfkit 实际绘制一致的显示宽高；PNG / 无 EXIF 的照片 orientation 缺省，按原尺寸。
 */
function _displayBoxOf(img) {
  const w = Number(img && img.width) || 0;
  const h = Number(img && img.height) || 0;
  if (img && img.orientation > 4) return { w: h, h: w };
  return { w, h };
}

router.get('/export/diary-pdf', verifyAuth, async (req, res) => {
  try {
    const pregnancyId = req.query.pregnancy_id;
    const dateFrom = req.query.date_from;
    const dateTo = req.query.date_to;

    let sql = "SELECT * FROM diary_entry WHERE 1=1";
    const params = [];
    if (pregnancyId) { sql += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
    if (dateFrom) { sql += ' AND entry_date >= ?'; params.push(dateFrom); }
    if (dateTo) { sql += ' AND entry_date <= ?'; params.push(dateTo); }
    sql += ' ORDER BY entry_date ASC';

    const stmt = db.getDb().prepare(sql);
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    stmt.free();

    // 轻量预检（手机端下载前先问一句「有没有数据」）：只回报条数，不生成文件
    if (req.query.check === '1') {
      return res.json({ code: 0, data: { count: rows.length }, message: 'success' });
    }

    if (rows.length === 0) {
      return res.json({ code: 1001, data: null, message: '没有可导出的日记内容' });
    }

    const font = findChineseFont();
    const doc = new (pdfkit())({ size: 'A4', margins: { top: 50, bottom: 50, left: 55, right: 55 }, bufferPages: true });
    installPdfTextSanitizer(doc);
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));

    // 注册中文字体（.ttc 集合需传字族名）
    const fontOk = registerChineseFont(doc, font);

    const PW = 595.28; // A4 width
    const PH = 841.89; // A4 height
    const ML = 55, MR = 55, MT = 50, MB = 50;
    const CW = PW - ML - MR; // content width
    const fontName = fontOk ? 'Chinese' : 'Helvetica';
    const titleFont = fontName;
    const bodyFont = fontName;

    // ---- 封面页 ----
    doc.fontSize(32).font(titleFont).fillColor('#e91e63')
      .text('孕程日记', 0, 200, { align: 'center', width: PW });
    doc.moveDown(0.8);
    doc.fontSize(13).fillColor('#666').font(bodyFont)
      .text(`共 ${rows.length} 篇日记`, { align: 'center', width: PW });
    doc.text(`导出时间：${new Date().toLocaleString('zh-CN')}`, { align: 'center', width: PW });
    doc.moveDown(3);

    // ---- 分隔线 + 换页 ----
    doc.addPage();

    const moodMap = { '1': '很差', '2': '不好', '3': '一般', '4': '不错', '5': '很好' };

    // 孕周：新保存的日记已落库；改版前的老日记是 0，这里按 LMP 兜底算
    // （PDF 是给家里人看的成品，不能因为老数据就整栏空着）。
    const weekCache = new Map();
    const weekOf = (row) => {
      const pid = row && row.pregnancy_id;
      if (!pid) return 0;
      if (!weekCache.has(pid)) {
        const p = db.queryOne('SELECT last_period_date FROM pregnancy WHERE id = ?', [pid]);
        weekCache.set(pid, p && p.last_period_date ? p.last_period_date : '');
      }
      const lmp = weekCache.get(pid);
      if (!lmp) return 0;
      const age = gestationalCalculator.calculateGestationalAge(lmp, row.entry_date);
      return age.valid ? age.weeks : 0;
    };
    let diaryImgBytes = 0;
    let diaryImgSkipped = 0;

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const plainText = extractTextFromTiptap(row.content);
      const bodyText = pdfSafeText(plainText, doc) || '(无内容)';
      const diaryTitle = pdfSafeText(_plainDiaryText(row.title || '').replace(/\s+/g, ' ').trim(), doc);

      // 检查剩余空间，不够则换页（预留日期条 + 标题 + 正文最少几行，别把标题孤零零留在页底）
      if (doc.y > PH - MB - 160) doc.addPage();

      // 日期标签（圆角矩形背景）：日期/心情都限长，导入的脏数据不能把 24pt 色条顶破
      const dateStr = _pdfClipChars(String(row.entry_date || ''), 20);
      const weekNum = Number(row.gestational_week) || weekOf(row) || 0;
      const weekStr = weekNum ? `孕${weekNum}周` : '';
      const moodRaw = row.mood ? (moodMap[row.mood] || String(row.mood)) : '';
      const moodStr = moodRaw ? _pdfClipChars(pdfSafeText(moodRaw, doc), 12) : '';

      // 绘制日期背景条
      const startY = doc.y;
      doc.save();
      doc.roundedRect(ML, startY, CW, 24, 4).fill('#fce4ec');
      doc.restore();

      doc.font(titleFont).fontSize(12).fillColor('#c2185b')
        .text(dateStr, ML + 10, startY + 5, { continued: true, width: CW - 20 });

      if (weekStr) {
        doc.font(bodyFont).fontSize(10).fillColor('#999')
          .text(`  (${weekStr})`, { continued: moodStr ? true : false });
      }
      if (moodStr) {
        doc.font(bodyFont).fontSize(10).fillColor('#666')
          .text(`  ${moodStr}`);
      }

      doc.y = startY + 30;

      // 标题：老版本导出完全没画 title，用户写下的标题在 PDF 里丢失；单行截断防顶坏版式
      if (diaryTitle) {
        doc.font(titleFont).fontSize(15).fillColor('#333')
          .text(diaryTitle, ML + 14, doc.y, { width: CW - 18, height: 22, ellipsis: true });
        doc.moveDown(0.2);
      } else {
        doc.moveDown(0.3);
      }

      // 正文内容 - 左侧色条 + 文字区域
      // 先量正文高度再画色条：跨页长日记不能等 doc.text 翻完页才用最后一页的 doc.y 算高度
      //（旧写法在长文跨页时会把色条画到末页的错误位置，首页反而没有色条）。
      const bodyStartY = doc.y;
      doc.save();
      doc.font(bodyFont).fontSize(12);
      const bodyH = doc.heightOfString(bodyText, { width: CW - 18, lineGap: 5 });
      const barHeight = Math.max(30, Math.min(bodyH, PH - MB - bodyStartY));
      doc.rect(ML, bodyStartY, 3, barHeight).fill('#e91e63');
      doc.restore();
      doc.font(bodyFont).fontSize(12).fillColor('#333')
        .text(bodyText, ML + 14, bodyStartY, {
          width: CW - 18,
          lineGap: 5,
        });

      doc.moveDown(0.8);

      // ---- 插图（按正文顺序 + 历史 image_urls，单篇最多 9 张，全篇总量封顶）----
      let placed = 0;
      let skipped = 0;
      for (const src of _diaryRowImageSrcs(row)) {
        if (placed >= DIARY_PDF_MAX_IMAGES) { skipped += 1; continue; }
        const hit = _diaryImageFile(src);
        if (!hit) { skipped += 1; continue; }
        if (diaryImgBytes + hit.size > DIARY_PDF_MAX_TOTAL_BYTES) { skipped += 1; continue; }
        try {
          const img = doc.openImage(hit.file);
          const box = _displayBoxOf(img);
          const maxW = CW - 18;
          // 单张最高 260pt：再高一张图就占满整页，后面的日记全被挤到下一页
          const maxH = Math.min(260, PH - MT - MB - 40);
          const scale = Math.min(1, maxW / box.w, maxH / box.h);
          const w = Math.max(1, box.w * scale);
          const h = Math.max(1, box.h * scale);
          if (doc.y + h > PH - MB - 20) doc.addPage();
          doc.image(hit.file, ML + 14, doc.y, { width: w, height: h });
          doc.y += h + 8;
          diaryImgBytes += hit.size;
          placed += 1;
        } catch (e) {
          skipped += 1;
          log.warn('日记PDF导出', `插图跳过: ${path.basename(hit.file)} ${e.message}`);
        }
      }
      diaryImgSkipped += skipped;
      if (skipped) {
        doc.font(bodyFont).fontSize(9).fillColor('#999')
          .text(`（本篇另有 ${skipped} 张图未嵌入：仅支持 JPEG/PNG，或超出体积/张数上限）`,
            ML + 14, doc.y, { width: CW - 18 });
        doc.moveDown(0.4);
      }

      // 条目间分隔线
      if (i < rows.length - 1) {
        doc.save();
        doc.moveTo(ML, doc.y).lineTo(PW - MR, doc.y)
          .strokeColor('#f0f0f0').lineWidth(1).stroke();
        doc.restore();
        doc.moveDown(0.5);
      }
    }

    // ---- 页脚（每页添加） ==========
    const pages = doc.bufferedPageRange();
    for (let p = 0; p < pages.count; p++) {
      doc.switchToPage(p);
      doc.font(bodyFont).fontSize(9).fillColor('#bbb');
      pdfTextInMargin(doc,
        `— 孕程记 v${config.APP_VERSION || '0.0.28'} —   第 ${p + 1} / ${pages.count} 页`,
        ML, PH - 35, { align: 'center', width: CW });
    }

    // ⚠️ 下面两个回调在 try/catch 之外执行，抛出即 uncaughtException
    // → server.js 的 process.exit(1) → 整个应用白板（历史事故就是这里）。
    // 触发场景：① 客户端中途断开（导出大相册时切页/关标签）→ res 已关闭或头已发送；
    //           ② pdfkit 内部错误（如字体子集）→ 无 error 监听会被 Node 抛成未处理事件。
    doc.on('error', (e) => {
      log.error('日记PDF导出', 'pdfkit 流错误', { error: e.message });
      if (!res.headersSent) {
        try { res.json({ code: 1001, data: null, message: e.message }); } catch (_) { /* 客户端已断开 */ }
      }
    });

    // 先挂 end 监听再 end()：避免流实现同步触发 end 时漏掉响应回调
    doc.on('end', () => {
      try {
        const pdfBuf = Buffer.concat(chunks);
        const filename = `孕程记_日记_${config.localToday()}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        // 中文名用 RFC 5987 的 filename*（否则浏览器显示一串 %E5%AD…）
        res.setHeader('Content-Disposition', `attachment; filename="pregnancyjournal-diary-${config.localToday()}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.setHeader('Content-Length', pdfBuf.length);
        res.send(pdfBuf);
        log.api('日记PDF导出', '成功', { count: rows.length, size: pdfBuf.length, image_bytes: diaryImgBytes, images_skipped: diaryImgSkipped });
      } catch (e) {
        // 客户端断开时 setHeader/send 会抛 ERR_HTTP_HEADERS_SENT，绝不能让它在回调里冒泡
        log.error('日记PDF导出', '响应失败', { error: e.message });
        if (!res.headersSent) {
          try { res.json({ code: 1001, data: null, message: e.message }); } catch (_) { /* ignore */ }
        }
      }
    });

    doc.end();
  } catch (error) {
    log.error('日记PDF导出', '失败', { error: error.message });
    if (!res.headersSent) res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * 相册 PDF 的图片候选：登记原路径 → 缩略图，**且必须落在应用允许目录内**。
 * 与检查单合集 `_ckImageCandidates` 同一判据：file_path 可能被 import/restore 投毒
 * （写侧已用 guardRowPaths 拦，读侧仍要再查一次 —— 否则一条投毒行就能把数据目录之外的
 * 本地图片嵌进 PDF 下载出去）。不能用 fs.existsSync 当唯一闸门。
 */
function _albumImageCandidates(p) {
  const out = [];
  for (const cand of [p && p.file_path, p && p.thumbnail_path]) {
    if (!cand) continue;
    const q = path.resolve(String(cand));
    if (out.includes(q)) continue;
    if (pathGuard.isAllowed(q)) out.push(q);
  }
  return out;
}

/**
 * 生成一本相册 PDF：整本导出与「按孕周分册」共用同一套版式。
 * ⚠️ pdfkit 必须把每张图的字节作为文档级 XObject 留着，bufferPages 关不掉这部分。
 * 但**输出**那一份可以省：
 *   · opts.outStream 给了 → chunk 直接写文件流（带背压），不再 chunks[] + concat，
 *     也不返回大 Buffer ⇒ 分册导出峰值只锚在单本周册；
 *   · 没给 → 返回整本 Buffer（整本导出要一次性 res.send，保持原行为）。
 */
function _buildAlbumPdf(photos, font, opts = {}) {
  return new Promise((resolve, reject) => {
    const title = opts.title || '孕程纪念相册';
    const subtitle = opts.subtitle || `共 ${photos.length} 张珍贵瞬间`;
    const epilogue = opts.epilogue || '— 全文完 —';
    const outStream = opts.outStream || null;
    const doc = new (pdfkit())({ size: 'A4', margins: { top: 45, bottom: 45, left: 45, right: 45 }, bufferPages: true });
    installPdfTextSanitizer(doc);
    const chunks = [];
    if (outStream) {
      outStream.on('error', reject);
      outStream.on('finish', () => resolve(null));
      // 用标准流管线交给 Node 处理背压；自己 pause/resume pdfkit 会在 drain 竞态下卡住。
      doc.pipe(outStream);
    } else {
      doc.on('data', chunk => chunks.push(chunk));
    }

    const fontOk = registerChineseFont(doc, font);

    const PW = 595.28, PH = 841.89;
    const ML = 45, MR = 45, MT = 45, MB = 45;
    const CW = PW - ML - MR;
    const fontName = fontOk ? 'Chinese' : 'Helvetica';

    // ---- 封面 ----
    // 固定版式页面上的文字都限高 + ellipsis：自定义书名/副标题再长也不会挤爆版心，
    // 更不会让 pdfkit 自动 addPage（封面多翻出一张空白页、后续页脚页码全错位）。
    doc.fontSize(32).font(fontName).fillColor('#7b1fa2')
      .text(title, 0, 200, { align: 'center', width: PW, height: 44, ellipsis: true });
    doc.moveDown(0.8);
    doc.fontSize(13).fillColor('#666').font(fontName)
      .text(subtitle, { align: 'center', width: PW, height: 20, ellipsis: true });
    doc.text(`生成时间：${new Date().toLocaleString('zh-CN')}`, { align: 'center', width: PW, height: 18, ellipsis: true });

    // ---- 封面照片（2026-12-11）----
    // 用户没指定封面时这段整块跳过，输出与老版本逐字节同构（e2e_album_pdf 断言
    // 「恰好 1 张图片」用的就是没设封面的数据，换实现时别顺手把封面也画上去）。
    if (opts.coverPhoto) {
      const coverH = 300;
      const coverY = Math.min(Math.round(doc.y) + 26, PH - MB - coverH - 10);
      let coverDone = false;
      for (const imgPath of _albumImageCandidates(opts.coverPhoto)) {
        if (!fs.existsSync(imgPath)) continue;
        try {
          doc.image(imgPath, ML, coverY, { fit: [CW, coverH], align: 'center', valign: 'center' });
          coverDone = true;
          break;
        } catch (e) {
          log.warn('相册PDF', `封面嵌入失败，尝试下一个候选: ${path.basename(imgPath)} (${e.message})`);
        }
      }
      if (!coverDone) {
        // 封面图放不进去不是致命问题：留一行说明，别让整次导出失败
        doc.font(fontName).fontSize(10).fillColor('#bbb')
          .text('[封面照片无法放进 PDF]', 0, coverY + coverH / 2, { align: 'center', width: PW });
      }
    }

    doc.moveDown(3);

    doc.addPage();

    // ---- 每张照片一页 ----
    for (let i = 0; i < photos.length; i++) {
      const photo = photos[i];

      // 分页保护：如果剩余空间不足则换页
      if (doc.y > PH - MB - 450) doc.addPage();

      // 标题区：孕周信息
      const weekLabel = photo.gestational_week != null
        ? `第 ${photo.gestational_week} 周` + (photo.gestational_day ? `+${photo.gestational_day} 天` : '')
        : '';
      const typeLabel = photo.milestone_type || photo.photo_type || '';

      doc.font(fontName).fontSize(16).fillColor('#7b1fa2')
        .text(`${weekLabel}${typeLabel ? ' · ' + typeLabel : ''}`, ML, MT,
          { width: CW, height: 21, ellipsis: true });

      // 日期
      const photoDate = photo.created_at ? String(photo.created_at).slice(0, 10) : '';
      if (photoDate) {
        doc.font(fontName).fontSize(10).fillColor('#999')
          .text(photoDate, ML, doc.y + 2, { width: CW, height: 14, ellipsis: true });
      }
      doc.moveDown(0.5);

      // 图片区域
      const imgX = ML;
      const imgY = doc.y;
      const imgW = CW;
      const imgH = 380; // 固定图片高度

      // 依次尝试：原图 → 缩略图。
      // pdfkit 只能嵌 JPEG / PNG（其它格式直接抛 Unknown image format），所以 WebP/GIF/BMP/AVIF 这类
      // 原图嵌不进去时，退而用我们的 JPEG 缩略图 —— 总比整页留个「图片无法加载」的框强。
      const candidates = _albumImageCandidates(photo);
      let embedded = false;
      for (const imgPath of candidates) {
        if (!fs.existsSync(imgPath)) continue;
        try {
          doc.image(imgPath, imgX, imgY, { width: imgW, height: imgH, fit: [imgW, imgH], align: 'center', valign: 'center' });
          embedded = true;
          break;
        } catch (e) {
          log.warn('相册PDF', `嵌入失败，尝试下一个候选: ${path.basename(imgPath)} (${e.message})`);
        }
      }
      if (!embedded) {
        const anyExists = candidates.some((p) => fs.existsSync(p));
        doc.save();
        doc.rect(imgX, imgY, imgW, imgH).fillAndStroke('#f5f5f5', '#ddd');
        doc.font(fontName).fontSize(12).fillColor('#999')
          .text(anyExists ? '[这张照片的格式无法放进 PDF]' : '[图片文件不存在]', imgX, imgY + imgH / 2 - 8, { width: imgW, align: 'center' });
        doc.restore();
      }

      // 描述文字
      // 固定一页一图版式：照片备注最长可到 2000 字（见 photo.js），不限高时余下几十行会让
      // pdfkit 自动 addPage，多出无标题/无角标的续页甚至空白页（2026-12-25 压测：1 张图 4 页）。
      // 备注区域截止到页码角标上方，超出用省略号截断；版面永远保持 封面 + 每图一页 + 尾页。
      const descY = imgY + imgH + 12;
      const noteMaxH = Math.max(16, PH - MB - 40 - descY);
      if (photo.note) {
        doc.font(fontName).fontSize(11).fillColor('#555')
          .text(pdfSafeText(String(photo.note), doc), ML, descY,
            { width: CW, lineGap: 3, height: noteMaxH, ellipsis: true });
      }

      // 页码角标（画在底部页边距内，不能触发自动换页）
      doc.font(fontName).fontSize(9).fillColor('#ccc');
      pdfTextInMargin(doc, `${i + 1} / ${photos.length}`, PW - MR - 60, PH - MB - 22,
        { width: 60, align: 'right' });

      if (i < photos.length - 1) doc.addPage();
    }

    // ---- 尾页 ----
    doc.addPage();
    doc.fontSize(22).font(fontName).fillColor('#7b1fa2')
      .text(epilogue, 0, 300, { align: 'center', width: PW });
    doc.moveDown(2);
    doc.fontSize(11).fillColor('#999')
      .text(`共 ${photos.length} 张照片`, { align: 'center', width: PW });

    // ---- 页脚 ----
    const pages = doc.bufferedPageRange();
    for (let p = 0; p < pages.count; p++) {
      doc.switchToPage(p);
      doc.font(fontName).fontSize(9).fillColor('#bbb');
      pdfTextInMargin(doc,
        `— 孕程记 v${config.APP_VERSION || '0.0.28'} —   第 ${p + 1} / ${pages.count} 页`,
        ML, PH - 35, { align: 'center', width: CW });
    }

    doc.on('error', reject);

    doc.on('end', () => {
      if (!outStream) resolve(Buffer.concat(chunks));
    });
    doc.end();
  });
}

// ========== 纪念相册 PDF 导出 ==========
// 注意：同 diary-pdf，大量照片时内存占用较高，后续可改用流式响应优化
router.get('/export/album-pdf', verifyAuth, async (req, res) => {
  try {
    const pregnancyId = req.query.pregnancy_id;

    let sql = 'SELECT * FROM pregnancy_photo WHERE media_type IS NULL OR media_type != \'video\'';
    const params = [];
    if (pregnancyId) { sql += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
    sql += ' ORDER BY gestational_week ASC, gestational_day ASC, created_at ASC';

    const stmt = db.getDb().prepare(sql);
    if (params.length) stmt.bind(params);
    const photos = [];
    while (stmt.step()) photos.push(stmt.getAsObject());
    stmt.free();

    // 🔴 内存护栏（2026-12-06 压测得出）：相册 PDF 的峰值 RSS ≈ 输出 PDF 体积 × 2.05
    // （实测 30/60/90 张 5.4MB 原图 → 415/736/1038MB；PNG 走流式解码，不线性，另说）。
    // pdfkit 必须把每张图片的字节作为文档级 XObject 保留，`bufferPages` 关不掉这部分，
    // 所以「内存 ≈ 输出大小」是 PDF 的本质。NAS 常见 4GB：一次性导 300 张 5MB 照片 ≈ 3.2GB，
    // 会把整台 NAS 拖到 OOM。这里按**原图累计字节**给出上限并明确说怎么绕过去。
    let srcBytes = 0;
    for (const p of photos) {
      if (srcBytes > SRC_BYTES_LIMIT) break;     // 已超就不必再 stat 了
      srcBytes += _albumFileSize(p);             // 越界路径按 0 计（与 _buildAlbumPdf 读的口径一致）
    }
    const overLimit = srcBytes > SRC_BYTES_LIMIT;

    // 轻量预检（手机端下载前先问一句「有没有数据」）：只回报统计，不生成文件
    if (req.query.check === '1') {
      return res.json({
        code: 0,
        data: {
          count: photos.length,
          src_bytes: srcBytes,
          over_limit: overLimit,
          est_peak_mb: Math.round((srcBytes * PEAK_FACTOR) / 1024 / 1024),
        },
        message: 'success',
      });
    }

    if (photos.length === 0) {
      return res.json({ code: 1001, data: null, message: '没有可导出的照片' });
    }
    if (overLimit) {
      return res.json({
        code: 1001,
        data: { count: photos.length, src_bytes: srcBytes, est_peak_mb: Math.round((srcBytes * PEAK_FACTOR) / 1024 / 1024) },
        message: `照片总大小 ${Math.round(srcBytes / 1024 / 1024)}MB，一次导出预计占用约 ${Math.round((srcBytes * PEAK_FACTOR) / 1024 / 1024)}MB 内存，可能拖垮 NAS。请分批导出（每次约 80 张以内，可用孕期周数筛选）`,
      });
    }

    // 封面照片（2026-12-11）：用户在相册里「设为封面」的那张。
    // 没设 / 那张已被删 ⇒ coverPhoto 为 null，页面行为与以前完全一致（纯文字封面），
    // 不给导出新增失败路径。视频不会出现在这份列表里（上面 SQL 已排除 media_type='video'，
    // PUT 也拒绝把视频设为封面），所以这里不必再判 media_type。
    const coverPhoto = photos.find((p) => Number(p.is_cover) === 1) || null;
    const font = findChineseFont();
    const pdfBuf = await _buildAlbumPdf(photos, font, { coverPhoto });
    const filename = `孕程记_纪念相册_${config.localToday()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    // 中文名用 RFC 5987 的 filename*（否则浏览器显示一串 %E5%AD…）
    res.setHeader('Content-Disposition', `attachment; filename="pregnancyjournal-album-${config.localToday()}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Length', pdfBuf.length);
    res.send(pdfBuf);
    log.api('相册PDF导出', '成功', { count: photos.length, size: pdfBuf.length });
  } catch (error) {
    log.error('相册PDF导出', '失败', { error: error.message });
    if (!res.headersSent) res.json({ code: 1001, data: null, message: error.message });
  }
});

// ========== 相册「按孕周分册」导出（周册 + 每 4 孕周一组，流式 ZIP） ==========
//
// 口径（2026-12-06 定稿，别和 CK_CHAPTERS 混）：
//   · 周册 = 一个 gestational_week 一本 PDF；分组目录 = 每 4 孕周一个文件夹
//     （第 01–04 周 … 第 37–40 周），是**均匀归档**，不是纪念册的孕早/中/晚叙事章节。
//   · 一夹 = 4 孕周 = 28 天，不是日历月（40 孕周 = 280 天，比 9 个自然月长）。
//   · 服务端只归档、不合并 PDF：把「合成单文件月册」留给用户，省掉 pdf-lib copyPages、
//     字体子集重复嵌入、页码重排与整本驻留。
//   · 峰值锚在**单本周册**：逐本 _buildAlbumPdf → 落临时文件 → archive.file() 流式读，
//     任何时刻内存里只有一本；ZIP 由 archiver 流式写出，不持 Buffer 数组。
const WEEK_MAX = 45;
const WEEKS_PER_GROUP = 4;
const _p2 = (n) => String(n).padStart(2, '0');

/**
 * 孕周归一（相册 / 检查单两种分册产物共用的唯一真源）：
 * 空 / 0 / 非数 / 超范围一律归到「未标注孕周」，绝不进文件名或 SQL。
 */
function _weekKeyOf(v) {
  const w = Number(v);
  return Number.isFinite(w) && w >= 1 && w <= WEEK_MAX ? Math.floor(w) : null;
}

function _albumWeekOf(p) { return _weekKeyOf(p && p.gestational_week); }

function _weekGroupName(week) {
  const g = Math.floor((week - 1) / WEEKS_PER_GROUP);
  return `第 ${_p2(g * WEEKS_PER_GROUP + 1)}–${_p2((g + 1) * WEEKS_PER_GROUP)} 周`;
}

function _albumFileSize(p) {
  // 只统计「允许目录内、真实存在」的原图：越界路径既不计入内存闸门，也不会被读进 PDF
  const fp = p && p.file_path ? path.resolve(String(p.file_path)) : '';
  if (!fp || !pathGuard.isAllowed(fp)) return 0;
  try { return fs.statSync(fp).size; } catch (e) { return 0; }
}

/** 单周超过 SRC_BYTES_LIMIT 时按字节自适应拆册（单张就超限也独占一册，不会死循环）。 */
function _splitAlbumByBytes(photos) {
  const parts = [];
  let cur = [];
  let bytes = 0;
  for (const p of photos) {
    const sz = _albumFileSize(p);
    if (cur.length && bytes + sz > SRC_BYTES_LIMIT) { parts.push({ photos: cur, bytes }); cur = []; bytes = 0; }
    cur.push(p);
    bytes += sz;
  }
  if (cur.length) parts.push({ photos: cur, bytes });
  return parts;
}

function _collectAlbumPhotos(pregnancyId) {
  let sql = 'SELECT * FROM pregnancy_photo WHERE media_type IS NULL OR media_type != \'video\'';
  const params = [];
  if (pregnancyId) { sql += ' AND pregnancy_id = ?'; params.push(pregnancyId); }
  sql += ' ORDER BY gestational_week ASC, gestational_day ASC, created_at ASC';
  const stmt = db.getDb().prepare(sql);
  if (params.length) stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

/** 只做分组与 stat，不解析图片、不生成文件（手机端 check=1 预检用）。 */
function _albumWeeklyPlan(photos) {
  const byWeek = new Map();
  for (const p of photos) {
    const w = _albumWeekOf(p);
    if (!byWeek.has(w)) byWeek.set(w, []);
    byWeek.get(w).push(p);
  }
  const weeks = [...byWeek.keys()]
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b))
    .map((w) => {
      const list = byWeek.get(w);
      const parts = _splitAlbumByBytes(list);
      const bytes = parts.reduce((s, x) => s + x.bytes, 0);
      return {
        week: w,
        group: w === null ? '未标注孕周' : _weekGroupName(w),
        photos: list.length,
        parts,
        bytes,
        est_peak_mb: Math.round((parts.reduce((m, x) => Math.max(m, x.bytes), 0) * PEAK_FACTOR) / 1024 / 1024),
      };
    });
  const groups = [];
  for (const w of weeks) {
    let g = groups.find((x) => x.name === w.group);
    if (!g) { g = { name: w.group, weeks: 0, photos: 0, files: 0 }; groups.push(g); }
    g.weeks++;
    g.photos += w.photos;
    g.files += w.parts.length;
  }
  return { weeks, groups };
}

/**
 * GET /export/album-weekly-zip —— 按孕周分册的相册 ZIP
 *   ?check=1  轻量预检：只回报分组/册数/体积，不生成任何文件
 * 不需要 requireAdmin：产出就是用户在应用里本来就能看到的照片（见文件头鉴权分档）。
 */
router.get('/export/album-weekly-zip', verifyAuth, async (req, res) => {
  let tmp = '';
  let aborted = false;
  let pendingStream = null;
  try {
    const photos = _collectAlbumPhotos(req.query.pregnancy_id);
    const plan = _albumWeeklyPlan(photos);
    const totalBytes = plan.weeks.reduce((s, w) => s + w.bytes, 0);
    const totalFiles = plan.weeks.reduce((s, w) => s + w.parts.length, 0);

    if (req.query.check === '1') {
      return res.json({
        code: 0,
        data: {
          count: photos.length,
          total_bytes: totalBytes,
          total_files: totalFiles,
          weeks: plan.weeks.map((w) => ({
            week: w.week, group: w.group, photos: w.photos,
            parts: w.parts.length, src_bytes: w.bytes, est_peak_mb: w.est_peak_mb,
          })),
          groups: plan.groups,
        },
        message: 'success',
      });
    }
    if (!photos.length) return res.json({ code: 1001, data: null, message: '没有可导出的照片' });

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-album-weekly-'));
    // 客户端中断 / 响应结束都要清：临时目录只放本次生成的周册，不影响用户数据。
    // 🔴 writableFinished=false 的 close 只可能是客户端断开（正常完成是 true）。
    //    这时必须置 aborted：否则「清理完临时目录」之后循环还在逐本生成，
    //    一本 8MB 的册要几秒，45 张/15 册能白烧 250s CPU（反复点取消就成了放大器）。
    //    先 destroy 正在写的流，再删目录 —— Windows 上句柄没关时 rmSync 会失败留残骸。
    const cleanup = () => {
      if (!res.writableFinished) aborted = true;
      if (pendingStream) {
        try { pendingStream.destroy(); } catch (e) { /* ignore */ }
        pendingStream = null;
      }
      try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    };
    res.on('close', cleanup);

    const filename = `孕程记_纪念相册_按孕周分册_${config.localToday()}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition',
      `attachment; filename="pregnancyjournal-album-weekly-${config.localToday()}.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`);

    const archive = zipArchiver()('zip', { zlib: { level: 6 } });
    archive.on('warning', (e) => log.warn('相册按孕周分册', `打包警告：${e.message}`));
    archive.on('error', (e) => {
      log.error('相册按孕周分册', '打包失败', { error: e.message });
      if (!res.headersSent) res.status(500).json({ code: 1001, data: null, message: e.message });
      else res.destroy(e);
    });
    archive.pipe(res);

    const font = findChineseFont();
    const cell = (s) => String(s == null ? '' : s).replace(/[\r\n\t]/g, ' ').slice(0, 200);
    const lines = ['序号\t归档路径\t孕周\t照片数\t原图字节\t说明'];
    let seq = 0;
    let made = 0;
    for (const w of plan.weeks) {
      const base = w.week === null ? '未标注孕周' : `第 ${_p2(w.week)} 周`;
      for (let i = 0; i < w.parts.length; i++) {
        // 断连后最多把手上这一本写完（Node 单线程，同步渲染中途收不到 close 事件），
        // 但绝不再开下一本；archive.abort() 释放排队中的 file() 任务。
        if (aborted) {
          log.warn('相册按孕周分册', '客户端已断开，停止生成剩余分册');
          try { archive.abort(); } catch (e) { /* ignore */ }
          return;
        }
        const part = w.parts[i];
        const bookName = `${base}${i ? ` (${i + 1})` : ''}.pdf`;
        const tmpFile = path.join(tmp, `book-${++seq}.pdf`);
        const ws = fs.createWriteStream(tmpFile);
        pendingStream = ws;
        // 🔴 流式写临时文件：不产生整本 Buffer，也就不会有「N 本册的 Buffer 等 GC」堆积。
        await _buildAlbumPdf(part.photos, font, {
          title: w.week === null ? '未标注孕周' : `第 ${_p2(w.week)} 周`,
          subtitle: `共 ${part.photos.length} 张珍贵瞬间`,
          epilogue: '— 本册完 —',
          outStream: ws,
        });
        pendingStream = null;
        const name = `${w.group}/${bookName}`;
        // PDF 里已是 JPEG，再压缩只会白烧 CPU（实测 level 6 让 45 张跑 4 分钟）⇒ store。
        archive.file(tmpFile, { name, store: true });   // 流式只读，不把全部周册握在内存里
        lines.push([seq, cell(name), cell(base), part.photos.length, part.bytes,
          i ? `该周超过 ${Math.round(SRC_BYTES_LIMIT / 1024 / 1024)}MB，自动拆为第 ${i + 1} 册` : ''].join('\t'));
        made++;
      }
    }
    lines.push('');
    lines.push(`共 ${plan.weeks.length} 个孕周 / ${plan.groups.length} 个分组 / ${made} 本册；每 ${WEEKS_PER_GROUP} 孕周一组（28 天），不是日历月。`);
    lines.push('服务端只归档不合并 PDF；如需单文件月册，请用桌面端 PDF 工具自行合并。');
    archive.append(Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8'), { name: '清单.txt' });
    await archive.finalize();
    log.api('相册按孕周分册', '成功', { weeks: plan.weeks.length, files: made, total_bytes: totalBytes });
  } catch (error) {
    if (pendingStream) { try { pendingStream.destroy(); } catch (e) { /* ignore */ } }
    if (aborted) {
      // 客户端断开不是导出失败
      log.warn('相册按孕周分册', '客户端已断开，停止生成剩余分册');
      return;   // 别把 EPIPE 记成产品错误
    }
    log.error('相册按孕周分册', '失败', { error: error.message });
    if (!res.headersSent) {
      if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
      res.json({ code: 1001, data: null, message: error.message });
    } else res.destroy(error);
  }
});

// 校验并记住一个「手动指定的导出目录」。
// 只接受真实可写的目录：做一次真实写入再删除，写不进去就明确告诉用户
// 「应用没有这个目录的写权限」以及该去哪里授权，而不是让他导出时才发现失败。
router.post('/trust-dir', verifyAuth, async (req, res) => {
  try {
    const { dir } = req.body || {};
    if (!dir || typeof dir !== 'string' || !dir.trim()) {
      return res.json({ code: 1001, data: null, message: '请填写目录路径' });
    }
    const target = path.resolve(dir.trim());

    if (!fs.existsSync(target)) {
      log.warn('导出', `手动目录不存在: ${target}`);
      return res.json({ code: 1001, data: null, message: '这个文件夹不存在。请确认它还在、路径没写错（建议用文件管理器复制完整路径再粘贴）。' });
    }
    let isDir = false;
    try { isDir = fs.statSync(target).isDirectory(); } catch (e) { /* 下面统一报错 */ }
    if (!isDir) {
      log.warn('导出', `手动指定的不是目录: ${target}`);
      return res.json({ code: 1001, data: null, message: '填写的路径指向的是一个文件，不是文件夹。请改成文件夹路径。' });
    }

    const probe = path.join(target, `.pj_write_test_${Date.now()}`);
    try {
      fs.writeFileSync(probe, 'ok');
      fs.unlinkSync(probe);
    } catch (e) {
      log.warn('导出', `手动目录写入测试失败: ${target}`, { error: e.message });
      return res.json({
        code: 1002,
        data: null,
        message: '应用没有这个文件夹的写权限。请在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里把该文件夹加入授权，或换一个位置。',
      });
    }

    const list = _readTrustedDirs();
    if (!list.includes(target)) list.push(target);
    _writeTrustedDirs(list);
    log.api('导出', '已确认并记住手动指定的导出目录', { dir: target });

    res.json({ code: 0, data: { dir: target, trusted_dirs: _readTrustedDirs() }, message: '目录可写，已加入可用位置' });
  } catch (error) {
    log.error('导出', 'trust-dir 失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// 设置页首屏用：告诉前端「默认备份落在哪」「用户授权了哪些目录」。
// 目的是让上层能区分两种状态——还没授权（给操作引导）/ 已授权（直接列出来可选）。
router.get('/storage-info', verifyAuth, (req, res) => {
  try {
    const shareDir = config.SHARE_DIR || '';
    const shareBackups = shareDir ? path.join(shareDir, 'backups') : '';

    // 默认备份落点 = 后端 /backup 不带 dir 时会用的那个目录（与候选顺序保持一致）
    const candidates = [
      shareBackups || null,
      config.BACKUPS_DIR,
      path.join(config.DATA_DIR || '.', 'backups'),
    ].filter(Boolean);
    let defaultBackupDir = '';
    for (const c of candidates) {
      try { fs.mkdirSync(c, { recursive: true }); fs.accessSync(c, fs.constants.W_OK); defaultBackupDir = c; break; }
      catch { /* 试下一个 */ }
    }

    let shareBackupsWritable = false;
    if (shareBackups) {
      try { fs.mkdirSync(shareBackups, { recursive: true }); fs.accessSync(shareBackups, fs.constants.W_OK); shareBackupsWritable = true; }
      catch { /* 无写权限 */ }
    }

    const authorizedDirs = _accessibleRoots().map(p => {
      let canRW = false;
      let exists = false;
      try { exists = fs.existsSync(p); } catch { /* 访问失败 */ }
      try { fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch { /* 可读不可写 */ }
      return { path: p, name: path.basename(p) || p, canRW, exists };
    });

    res.json({
      code: 0,
      data: {
        share_dir: shareDir,
        default_backup_dir: defaultBackupDir,
        share_backups_writable: shareBackupsWritable,
        authorized_dirs: authorizedDirs,
        // 用户手动指定、写入测试通过的目录
        trusted_dirs: _readTrustedDirs(),
        // 备份落点所在盘的水位（2026-12-08 加）。真机上 20G 盘被 4 份 380MB 备份打到 99%，
        // 备份直接失败而界面没有任何预兆；这里给前端一个可显示的数字，探不到就是 null。
        disk: probeDiskUsage(defaultBackupDir || shareBackups || (shareDir || '.')),
        // manifest 的 disable_authorization_path=false ⇒ 应用设置页有「授权目录」入口
        authorization_enabled: true,
        // 授权目录读不到时的排查依据，界面上有个「点这里排查」可以直接看。
        // 🔴 只给管理员：前端是 v-if="diag"，普通成员拿到 null ⇒ 排查区自动收起，
        //    上面这几个日常字段（默认落点 / 授权目录 / 手动目录）一个都不少。
        diag: _canSeeDiagnostics(req) ? _buildDiagnostics() : null,
      },
      message: 'success',
    });
  } catch (error) {
    log.error('存储信息', error.message);
    res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * 「我能导出到哪儿、以谁的身份写」——文件导出的权限体检（2026-12-07 按官方文档重做）。
 *
 * 老实现的三个硬伤，全部来自「只信启动时注入的环境变量」：
 *   ① 用户在应用中心授权目录后**必须重启应用**才生效（环境变量只在启动时注入一次）；
 *   ② 判定能不能写，用的是**应用用户**（package user）的 ACL，不是**当前登录用户**的权限
 *      —— 官方文档原话：「应用拥有文件访问权限，不代表当前用户也有权限」，
 *      于是会出现「导出成功、用户自己在文件管理里打不开」的假成功；
 *   ③ 界面直接展示 `/vol1/1000/xxx`，用户对不上号。
 *
 * 现在按官方开放 API 补齐（声明见 config/resource 的 api-scope）：
 *   - `trim.file.getSharedAccessibleFolders`：运行时拿授权目录 ⇒ 不必重启；
 *   - `trim.file.checkUserACL`：按当前用户 uid 判 readable / writable；
 *   - `trim.file.convertPath`：转成「存储空间1/xxx 的文件/yyy」这类展示路径。
 *
 * 🔴 降级原则：开放 API 不可用（非 fnOS、socket 不通、token 缺失、scope 未生效）时，
 *    接口照样返回 200，`open_api.available=false` + 退回环境变量结果，
 *    绝不因为「查不到」就把「不能写」当成结论 —— 前端据此只是少显示一个徽标。
 */
router.get('/permission-status', verifyAuth, async (req, res) => {
  try {
    const uid = req.state && req.state.user_id;
    const force = String(req.query.refresh || '') === '1';
    const lang = String(req.query.lang || 'zh-CN');

    const envRoots = _accessibleRoots();
    // 🔴 2026-12-11 审计 P2-7：这个接口最坏要串起 getSharedAccessibleFolders + checkUserACL
    //    + 两次 convertPaths（整批失败还会逐条补），每次 2.5s 超时 —— 实测最坏 32.5s，
    //    超过前端 30s 全局超时，于是「查个权限」也会弹「服务端可能仍在处理，请勿重复操作」。
    //    现在给整段一个 8s 预算：每次调用只拿剩余时间，且互不依赖的两次调用并行。
    const BUDGET_MS = 8000;
    const deadline = Date.now() + BUDGET_MS;
    const left = () => Math.max(500, deadline - Date.now());
    const shareDirNow = config.SHARE_DIR ? path.resolve(config.SHARE_DIR) : '';

    const [liveFolders, shareSemanticMap] = await Promise.all([
      openApi.getSharedAccessibleFolders({ force, timeoutMs: left() }),
      shareDirNow ? (openApi.convertPaths([shareDirNow], lang, left()) || {}) : Promise.resolve({}),
    ]);
    const liveRoots = liveFolders.map(p => path.resolve(p));

    const envSet = new Set(envRoots);
    const merged = [...new Set([...liveRoots, ...envRoots])];

    // 当前用户 ACL（一次批量查，避免逐目录打桩）
    // 当前用户 ACL 与语义化路径互不依赖 ⇒ 并行；两次都只用剩余预算
    const [aclList, semanticMapRaw] = await Promise.all([
      openApi.checkUserACL(uid, merged, left()),
      openApi.convertPaths(merged, lang, left()),
    ]);
    const aclMap = new Map((aclList || []).map(x => [x.path, x]));

    const semanticMap = semanticMapRaw || {};
    const shareDir = shareDirNow;
    const shareSemantic = shareDir ? ((shareSemanticMap || {})[shareDir] || '') : '';

    const items = merged.map(p => {
      let exists = false;
      let appCanWrite = false;
      try { exists = fs.existsSync(p); } catch { /* 忽略 */ }
      try { fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK); appCanWrite = true; } catch { /* 忽略 */ }
      const acl = aclMap.get(p) || null;
      return {
        path: p,
        name: path.basename(p) || p,
        semantic: semanticMap[p] || '',
        source: envSet.has(p) && liveRoots.includes(p) ? 'runtime+startup' : (liveRoots.includes(p) ? 'runtime' : 'startup'),
        exists,
        app_can_write: appCanWrite,
        // null = 开放 API 不可用，前端不要据此画「只读」
        user_can_read: acl ? acl.readable === true : null,
        user_can_write: acl ? acl.writable === true : null,
      };
    });

    res.json({
      code: 0,
      data: {
        uid,
        // 只用来决定「诊断信息给不给」（后端 diag 字段本身也会被裁成 null）；
        // 备份 / 导出 / 恢复的可见性不再依赖它 —— 恢复由恢复码把关，见文件头。
        is_admin: _canSeeDiagnostics(req),
        items,
        env_count: envRoots.length,
        live_count: liveRoots.length,
        share_dir: shareDir,
        share_semantic: shareSemantic,
        open_api: openApi.status(),
        // 给界面直接用的一句话，省得前端再拼
        hint: items.length
          ? ''
          : '还没有授权目录。到「飞牛应用中心 → 孕程记 → 应用设置 → 授权目录」添加一个文件夹后，点「刷新授权目录」即可，无需重启应用。',
      },
      message: 'success',
    });
  } catch (error) {
    log.error('导出台账', error.message);
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.get('/browse-dir', verifyAuth, (req, res) => {
  try {
    let dirPath = req.query.path || '/'

    // 先解码 URL 编码（防止 %2e%2e 等编码绕过）
    try { dirPath = decodeURIComponent(dirPath); } catch {}

    const isRootQuery = (dirPath === '/' || dirPath === '');

    // 安全校验 1：禁止路径遍历和敏感目录访问
    const normalized = path.normalize(dirPath).replace(/\\/g, '/');
    const sensitivePatterns = ['/etc/', '/proc', '/sys/', '/dev/', 'C:\\Windows\\', 'C:\\Program Files', 'C:\\ProgramData'];
    // ⚠️ normalized 里的分隔符已被统一成 '/'，所以比对前必须把模式也改成 '/'。
    //    原实现直接拿 'C:\\Windows\\'（实际是 C:\Windows\）去比 'C:/Windows/...' —— 永不相等，
    //    Windows 上这条敏感目录闸一直是**摆设**（只剩后面的「超出授权范围」在兜）。
    const lowerPath = normalized.toLowerCase();
    // 两边都按「前缀 + 结尾分隔符」比较：`C:\Windows` 这个写法没有结尾斜杠，
    // 光换成 '/' 仍会与 'c:/windows/' 比不中（本套件第一次跑就被这条抓住）。
    const isSensitive = sensitivePatterns.some(
      (p) => (lowerPath + '/').startsWith(p.replace(/\\/g, '/').toLowerCase()));
    if (isSensitive) {
      return res.json({ code: 1001, data: null, message: '不允许访问系统敏感目录' });
    }

    // 安全校验 3：收集允许的根目录列表，用于后续路径锚定校验
    const allowedRoots = [];

    const roots = [];

    // 飞牛系统：检测用户授权目录 (TRIM_DATA_ACCESSIBLE_PATHS, V1.1.8+)
    const accPaths = _splitPathList(process.env.TRIM_DATA_ACCESSIBLE_PATHS);
    if (accPaths.length) {
      for (const p of accPaths) {
        try {
          if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
            let canRW = false;
            try { fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch {}
            const dirName = path.basename(p) || p;   // 不用 split('/')：Windows 盘符路径里没有 /，会取到整条路径
            roots.push({
              name: `授权-${dirName}`,
              path: p,
              isRoot: true,
              canRW,
              type: 'accessible',
              desc: '用户授权目录',
            });
            allowedRoots.push(p);
          }
        } catch { /* skip */ }
      }
    }

    // 飞牛系统：检测应用共享目录 (TRIM_DATA_SHARE_PATHS / data-share)
    const shPaths = _splitPathList(process.env.TRIM_DATA_SHARE_PATHS);
    if (shPaths.length) {
      for (const p of shPaths) {
        try {
          if (fs.existsSync(p) && fs.statSync(p).isDirectory()) {
            let canRW = false;
            try { fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch {}
            const dirName = path.basename(p) || p;   // 不用 split('/')：Windows 盘符路径里没有 /，会取到整条路径
            roots.push({
              name: `共享-${dirName}`,
              path: p,
              isRoot: true,
              canRW,
              type: 'share',
              desc: '应用共享目录',
            });
            allowedRoots.push(p);
          }
        } catch { /* skip */ }
      }
    }

    // 兜底：用户还没在应用设置里授权任何目录时，仍然可以浏览并选择存储卷
    for (const vol of _volumeRoots()) {
      let canRW = false;
      try { fs.accessSync(vol, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch { /* 只读 */ }
      roots.push({
        name: canRW ? `存储 ${vol}` : `存储 ${vol}（只读）`,
        path: vol,
        isRoot: true,
        canRW,
        type: 'volume',
        desc: canRW ? '存储卷' : '无写权限',
      });
      allowedRoots.push(vol);
    }

    // 用户手动指定过、且写入测试通过的目录（见 POST /trust-dir）
    for (const p of _readTrustedDirs()) {
      try {
        if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) continue;
        let canRW = false;
        try { fs.accessSync(p, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch { /* 只读 */ }
        roots.push({
          name: `自选-${path.basename(p) || p}`,
          path: p,
          isRoot: true,
          canRW,
          type: 'trusted',
          desc: '你手动指定的目录',
        });
        allowedRoots.push(p);
      } catch { /* skip */ }
    }

    // 开发模式：如果没有找到任何根目录，使用当前工作目录
    if (roots.length === 0) {
      const cwd = process.cwd();
      roots.push({
        name: `工作目录 (${cwd})`,
        path: cwd,
        isRoot: true,
        canRW: true,
        type: 'dev',
        desc: '开发模式默认目录',
      });
      allowedRoots.push(cwd);
    }

    // 安全校验 4（核心防御）：路径锚定 — 确保 dirPath 解析后在允许的根目录内
    const resolvedDir = path.resolve(normalized);
    const isWithinAllowedRoot = allowedRoots.some(root =>
      resolvedDir === path.resolve(root) || resolvedDir.startsWith(path.resolve(root) + path.sep)
    );
    if (!isWithinAllowedRoot && dirPath !== '/') {
      return res.json({ code: 1001, data: null, message: '不允许访问该目录，超出授权范围' });
    }

    // 根请求只用来取「可选的起点目录列表」（roots），不列 / 下面的系统目录
    if (isRootQuery) {
      return res.json({ code: 0, data: { current: '/', items: [], roots, canRW: false } });
    }

    if (!fs.existsSync(dirPath)) {
      return res.json({ code: 0, data: { current: dirPath, items: [], roots, canRW: false } });
    }

    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      return res.json({ code: 0, data: { current: dirPath, items: [], roots, canRW: false } });
    }

    let canRW = false;
    try { fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK); canRW = true; } catch {}

    const items = fs.readdirSync(dirPath, { withFileTypes: true })
      .filter(d => d.isDirectory() && !d.name.startsWith('.'))
      .map(d => {
        const fullPath = path.join(dirPath, d.name);
        let itemCanRW = false;
        try { fs.accessSync(fullPath, fs.constants.R_OK | fs.constants.W_OK); itemCanRW = true; } catch {}
        return {
          name: d.name,
          path: fullPath,
          isDir: true,
          canRW: itemCanRW,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));

    res.json({ code: 0, data: { current: dirPath, items, roots, canRW } });
  } catch (error) {
    log.error('目录浏览', error.message);
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// ========== 一键恢复（自动查找最新备份） ==========
router.post('/restore-latest', async (req, res) => {
  try {
    const busy = _withDestructiveGate(res, '一键恢复');
    if (busy) {
      return res.json({ code: 1001, data: null, message: `已经有一个「${busy}」任务在进行中，请等它结束后再操作（不要重复点击）` });
    }
    const deny = await restoreCode.checkOrMessage((req.body || {}).restore_code, req.state && req.state.user_id);
    if (deny) return res.status(403).json({ code: 403, data: null, message: deny });
    log.info('export/恢复', `POST /restore-latest 开始（一键恢复）`);
    // 与 GET /export/backups 共用同一份搜索范围（含用户授权目录 / 手动确认目录），
    // 否则「导出备份到指定位置」产生的备份在这里找不到。
    const candidates = _backupSearchRoots();

    let latestBackup = null;
    let latestKey = -1;
    for (const base of candidates) {
      if (!fs.existsSync(base)) continue;
      try {
        const dirs = fs.readdirSync(base).filter(name => name.startsWith('backup_'));
        for (const name of dirs) {
          const candidate = path.join(base, name);
          try { if (!fs.statSync(candidate).isDirectory()) continue; } catch { continue; }
          // 🔴 与 GET /export/backups 同一把尺子：按 data.json 的 exported_at 判新旧，
          //    不按目录 mtime。用 mtime 的话，用户把旧备份 `cp` 进来（抢救/整理时很常见），
          //    它的 mtime 就是「现在」⇒ 一键恢复静默拿三个月前的数据盖掉当前数据。
          //    损坏备份（缺 data.json / 坏 JSON）在 _backupMeta 里退回 mtime，
          //    仍然会被选中，然后在这里后面的校验里明确报「备份数据损坏」。
          const key = _backupSortKey(_backupMeta(candidate));
          if (key > latestKey) {
            latestKey = key;
            latestBackup = candidate;
          }
        }
      } catch { /* 继续下一个 */ }
    }

    if (!latestBackup) {
      return res.json({ code: 1001, data: null, message: '未找到任何备份，请先创建备份' });
    }
    log.api('恢复', '一键恢复开始', { dir: latestBackup });
    // 把「恢复的是哪一份、什么时候的快照」一并算出来：成功消息里要说清楚，
    // 否则用户恢复完只看到「155 条记录」，根本不知道是三个月前的还是昨晚的。
    const pickedMeta = _backupMeta(latestBackup);
    const snapshotAt = pickedMeta.snapshot_at;
    const snapshotAgeDays = snapshotAt
      ? Math.floor((Date.now() - Date.parse(snapshotAt)) / 86400000)
      : null;

    // 读取 data.json
    const dataFile = path.join(latestBackup, 'data.json');
    if (!fs.existsSync(dataFile)) {
      return res.json({ code: 1001, data: null, message: '备份数据损坏：缺少 data.json' });
    }

    let importData;
    try {
      importData = readBackupJson(dataFile);   // P2-3：与 /restore 同口径，先卡体积
    } catch (parseErr) {
      if (parseErr.code === 'JSON_TOO_LARGE') return res.json({ code: 1001, data: null, message: parseErr.message });
      return res.json({ code: 1001, data: null, message: '备份文件格式错误或已损坏: ' + parseErr.message });
    }
    if (!importData || !importData.tables || typeof importData.tables !== 'object') {
      return res.json({ code: 1001, data: null, message: '备份数据结构无效，缺少 tables 字段' });
    }

    // ⚠️ 加锁必须放在**所有校验通过之后**。
    // 锁定后 db.js 里的 30 秒自动落盘（setInterval(saveDb)）会被 saveDb 的
    // `if (_savingDb || _dbLocked) return;` 直接跳过；一旦某个提前 return 漏了解锁，
    // 此后所有写入就只进内存、永不落盘，而接口仍然返回成功 —— 静默数据丢失。
    // （2026-09-23 修的正是这个：本函数原先在"缺 data.json""JSON 解析失败"两个分支漏解锁。）
    // 与 POST /restore 的加锁位置保持一致，不要再往上挪。
    db.lockDb();

    // P2-5：与 POST /restore 同口径 —— 先记下本机的恢复码，恢复完回写
    const codeSnap = await restoreCode.snapshotForRestore();

    // ====== 1. 清空表并重新插入 + 2. 路径重写（全量事务保护） ======
    let totalRows = 0;
    let droppedRows = 0;
    let strippedThumbs = 0;
    const results = {};
    let restoreOk = false;
    // 路径映射表要提前取：写入时要用它放行「会被重写到允许目录」的旧路径（路径锚定），
    // 事务之外还要用它决定文件复制落点（与库内路径必须同一口径）。
    const fileMap = importData._file_map || { album: {}, media: {}, checkup_photos: {}, checkup_reports: {}, config: {}, diary: {} };

    try {
      db.setSyncMute(true);
      db.beginTransaction();

      // 🔴 与 /import-json、/import-dir、/restore 同口径：按 ALL_TABLES 的声明顺序
      //    （父表 pregnancy 在最前）遍历，不依赖 data.json 的键顺序。
      //    原来用 Object.entries(importData.tables)：子表排在前面时，先 DELETE 再 INSERT
      //    会撞外键约束 → 整本恢复报「FOREIGN KEY constraint failed」并回滚。
      //    表名白名单语义不变（2026-09-30 上线前检查 #12）：ALL_TABLES 本身就是白名单，
      //    DELETE FROM ${table} 只拼这里的常量，备份里多出来的表名自然被忽略 ——
      //    但要留痕，别让投毒表名静默消失（原实现在这里有 warn，换顺序时不能顺手丢掉）。
      for (const t of Object.keys(importData.tables)) {
        if (!ALL_TABLES.includes(t)) log.warn('安全', `restore-latest 跳过未知表: ${t}`);
      }
      for (const table of ALL_TABLES) {
        // 「键在但为空」= 备份当时就是空的 ⇒ 必须 DELETE（恢复成备份状态）；
        // 「键不在」= 老备份没导出这张表 ⇒ 跳过，保持现有数据。
        // 与 POST /restore 同一口径（2026-12-11 审计 P1-2），两处不许再各自解释一遍。
        const present = Object.prototype.hasOwnProperty.call(importData.tables, table);
        if (!present) continue;
        const rows = importData.tables[table];
        if (!Array.isArray(rows)) {
          log.warn('恢复', `restore-latest: tables.${table} 不是数组，已跳过该表（保持现有数据）`);
          continue;
        }
        try {
          db.run(`DELETE FROM ${table}`);
          let inserted = 0;
          if (rows.length > 0) {
            // 使用白名单过滤列名，防止备份数据包含恶意/多余列
            // 与 POST /restore 同口径（2026-12-17 第 87 轮）：派生缩略图越界先置 null 再判越界，
            // 否则「缩略图在旧机器目录」会把整条照片记录丢掉（文件在盘上、记录没了）。
            const sanitizedRows = rows.map((r) => {
              const sr = sanitizeColumns(table, r);
              if (sr) strippedThumbs += stripDerivedPaths(table, sr, fileMap);
              return sr;
            }).filter(Boolean)
              .filter((sr) => guardRowPaths(table, sr, fileMap) === 0);
            const dropped = rows.length - sanitizedRows.length;
            if (dropped > 0) log.warn('安全', `restore-latest 路径锚定：${table} 丢弃 ${dropped} 行越界路径记录`);
            if (sanitizedRows.length > 0) {
              const insertStmt = prepareInsertStatement(table, sanitizedRows[0]);
              for (const row of sanitizedRows) {
                db.run(insertStmt.sql, insertStmt.params(row));
              }
            }
            inserted = sanitizedRows.length;
            droppedRows += dropped;
          }
          // 回报「真正写进去的行数」，不是备份里声明的行数 —— 两者在路径锚定丢弃后不相等，
          // 用 rows.length 会让用户以为全恢复了（实际少了几行）。
          results[table] = inserted;
          totalRows += inserted;
        } catch (e) {
          results[table] = `ERROR: ${e.message}`;
          throw e; // 任一表失败则整体回滚
        }
      }

      // ====== 路径重写（同一事务内） ======
      // fileMap 已在写入表数据前声明（路径锚定要用），这里直接用。

      // 先缓存视频的路径映射（在通用重写前读取原始旧路径）
      // 新版备份把视频放进 _file_map.media；旧备份把视频也放在 _file_map.album —— 两者都要认。
      const videoUpdates = [];
      const videoThumbUpdates = [];
      try {
        const vids = db.queryAll("SELECT id, file_path, thumbnail_path FROM pregnancy_photo WHERE media_type = 'video'");
        for (const v of vids) {
          const mapped = (fileMap.media && fileMap.media[v.file_path]) || (fileMap.album && fileMap.album[v.file_path]);
          if (v.file_path && mapped) {
            const target = restoreTargetFor(v.file_path, mapped, config.MEDIA_DIR);
            if (target && target !== v.file_path) videoUpdates.push({ id: v.id, newPath: target });
          }
          // 视频封面回到 MEDIA_DIR（与 /restore 同步，2026-12-08）
          const mappedThumb = fileMap.media && fileMap.media[v.thumbnail_path];
          if (v.thumbnail_path && mappedThumb) {
            const target = restoreTargetFor(v.thumbnail_path, mappedThumb, config.MEDIA_DIR);
            if (target && target !== v.thumbnail_path) videoThumbUpdates.push({ id: v.id, newPath: target });
          }
        }
      } catch {}

      function rewritePaths(table, col, mapObj, baseDir) {
        try {
          const rows = db.queryAll(`SELECT id, ${col} FROM ${table}`);
          for (const row of rows) {
            const oldPath = row[col];
            if (oldPath && mapObj[oldPath]) {
              const newPath = restoreTargetFor(oldPath, mapObj[oldPath], baseDir);
              if (newPath && newPath !== oldPath) {
                db.run(`UPDATE ${table} SET ${col} = ? WHERE id = ?`, [newPath, row.id]);
              }
            }
          }
        } catch {}
      }
      rewritePaths('pregnancy_photo', 'file_path', fileMap.album, config.PHOTOS_DIR);
      rewritePaths('pregnancy_photo', 'thumbnail_path', fileMap.album, config.PHOTOS_DIR);

      // 将视频路径覆盖到 MEDIA_DIR
      for (const vu of videoUpdates) {
        db.run("UPDATE pregnancy_photo SET file_path = ? WHERE id = ?", [vu.newPath, vu.id]);
      }
      for (const vt of videoThumbUpdates) {
        db.run("UPDATE pregnancy_photo SET thumbnail_path = ? WHERE id = ?", [vt.newPath, vt.id]);
      }
      rewritePaths('checkup_photo', 'file_path', fileMap.checkup_photos, config.PHOTOS_DIR);
      rewritePaths('checkup_photo', 'thumbnail_path', fileMap.checkup_photos, config.PHOTOS_DIR);
      // 检查报告：与 /restore 同一口径 —— 基准是 files/checkup_reports 的落点目录
      // （见下面「文件恢复」段的 PHOTOS_DIR/checkup_reports），写 PHOTOS_DIR 根会造出不存在的路径。
      rewritePaths('checkup_report', 'file_path', fileMap.checkup_reports,
        path.join(config.PHOTOS_DIR, 'checkup_reports'));

      db.commitTransaction();
      restoreOk = true;
    } catch (txError) {
      db.rollbackTransaction();
      db.setSyncMute(false);
      db.unlockDb();
      log.error('恢复', '一键恢复事务回滚', { error: txError.message });
      return res.json({ code: 1001, data: null, message: `恢复失败（已回滚）: ${txError.message}` });
    }
    db.setSyncMute(false);

    // ====== 3. 文件恢复（按类型分发到正确目录，与 restore 一致） ======
    // ⚠️ 与 /restore 同步（2026-12-09）：一律 restoreBucketFiles 按 _file_map 回原位，
    //    不再 copyDirFiles 平铺到根 —— 否则「上传落分层目录 / 恢复落根」每次恢复多留一份孤儿副本。
    let fileCount = 0;
    let keptBuiltinCount = 0;

    // P2-2：与 /restore 同口径 —— 复制失败必须进响应体，不能只进日志
    const fileFailures = [];
    const onFail = (src, dest, msg) => fileFailures.push({ file: path.basename(src), error: msg });

    // 相册照片 → PHOTOS_DIR（原路径合法则回原位）
    fileCount += await restoreBucketFiles(latestBackup, 'album', fileMap.album, config.PHOTOS_DIR, onFail);
    // 相册视频 → MEDIA_DIR（新版备份的分流目录；旧备份的视频在 files/album/ 里，随 album 映射处理）
    fileCount += await restoreBucketFiles(latestBackup, 'media', fileMap.media, config.MEDIA_DIR, onFail);
    // 产检照片 → PHOTOS_DIR
    fileCount += await restoreBucketFiles(latestBackup, 'checkup_photos', fileMap.checkup_photos, config.PHOTOS_DIR, onFail);
    // 检查报告 → PHOTOS_DIR/checkup_reports/（未登记的平铺兜底仍在这里）
    fileCount += await restoreBucketFiles(latestBackup, 'checkup_reports', fileMap.checkup_reports,
      path.join(config.PHOTOS_DIR, 'checkup_reports'), onFail);
    // 配置文件 → 按类型分流（可写状态 → DATA_DIR；内置资源 → ASSETS_DIR）
    const srcConfig = path.join(latestBackup, 'files', 'config');
    const configRestore2 = restoreConfigDir(srcConfig);
    fileCount += configRestore2.copied;
    keptBuiltinCount = configRestore2.kept.length;

    // 日记插图 → PHOTOS_DIR/diary/
    // 文件名必须保持原样：日记正文的 <img src> 存的就是这个文件名，改名会让插图全部失效。
    // ⚠️ 这一步原来只在 /restore 里有、/restore-latest 漏了 ⇒ 用户用「一键恢复」时
    //    日记正文回来了但插图全 404（同一功能两个平行实现、改一处漏一处的老毛病）。
    fileCount += await restoreBucketFiles(latestBackup, 'diary', fileMap.diary || {},
      path.join(config.PHOTOS_DIR, 'diary'), onFail);

    // 兼容旧版备份（无 _file_map 时递归复制）
    const filesDir = path.join(latestBackup, 'files');
    if (fs.existsSync(filesDir) && !importData._file_map) {
      fileCount += await copyDirContentsRecursive(filesDir, config.PHOTOS_DIR);
    }

    // 同上：必须先解锁再落盘，否则 saveDb() 被 _dbLocked 挡掉，恢复只落在内存里
    // P2-5：先回写本机的恢复码，再解锁落盘（否则这次回写不会被保存）
    await restoreCode.reapplyAfterRestore(codeSnap);
    db.unlockDb();
    db.saveDb();
    // 与 /restore 同口径：清掉本次恢复自己造的删除留痕，并把数据代次 +1
    db.clearSyncTombstones();
    db.bumpSyncEpoch();
    _afterDbRestored('restore_latest');
    log.api('恢复', '一键恢复完成', { dir: latestBackup, rows: totalRows, files: fileCount, dropped: droppedRows, strippedThumbs, failed: fileFailures.length });
    res.json({
      code: 0,
      data: {
        restored_rows: totalRows, files: fileCount, dropped_rows: droppedRows,
        thumbs_rebuilt: strippedThumbs,
        files_failed: fileFailures.length, files_failed_samples: fileFailures.slice(0, 5),
        backup_dir: latestBackup, backup_name: path.basename(latestBackup),
        snapshot_at: snapshotAt, snapshot_age_days: snapshotAgeDays,
        results,
      },
      message: `恢复完成：${totalRows} 条记录，${fileCount} 个文件`
        + (snapshotAt ? `（来自 ${path.basename(latestBackup)}，快照时间 ${String(snapshotAt).slice(0, 16).replace('T', ' ')}${snapshotAgeDays && snapshotAgeDays >= 1 ? `，距今 ${snapshotAgeDays} 天` : ''}）` : `（来自 ${path.basename(latestBackup)}）`)
        + (snapshotAgeDays && snapshotAgeDays >= 7 ? `。⚠️ 这是一份 ${snapshotAgeDays} 天前的旧快照：恢复后这段时间的新记录不在里面，旧数据已由本次覆盖。` : '')
        + (droppedRows ? `；另有 ${droppedRows} 条记录因文件路径不在本机允许目录内被跳过` : '')
        + (strippedThumbs ? `；${strippedThumbs} 张旧缩略图路径已作废，恢复后自动重建` : '')
        + (keptBuiltinCount ? `；${keptBuiltinCount} 个内置知识库按当前版本保留，未被旧备份覆盖` : '')
        + (fileFailures.length ? `。⚠️ 有 ${fileFailures.length} 个文件复制失败（记录已恢复但对应文件缺失），可重试恢复或检查磁盘权限` : ''),
    });
  } catch (error) {
    db.unlockDb();
    log.error('恢复', '一键恢复失败', { error: error.message });
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// ============================================================================
// 检查单 PDF 合集 —— 把全部产检上传的检查报告单汇总成一本
//
// 生成顺序是「先规划页序 → 再生成 → 最后拼接」，三步不能颠倒：
//   ⓪ 预探测：逐份确认文件是否可读、PDF 原件有几页，据此算出每份在整本里的起始页码
//      与总页数。目录页码、封面统计都由这份规划表来；事后再补必然对不上。
//   ① pdfkit 生成 base.pdf：封面 + 目录 + 「图片页 / 降级占位页」。
//      🔴 成功并入的 PDF 原件**不生成占位页** —— 否则 copyPages 会把这些最终被丢弃
//         的页对象一并复制进 context，白白膨胀文件（pdf-lib 会序列化 context 里
//         所有间接对象，哪怕没挂到页面树上）。
//   ② pdf-lib 按规划顺序拼页：图片/占位页取 base.pdf，PDF 报告直接 copyPages 原页。
//      读不出来 / 加密 / 损坏 ⇒ 用提示页代替，**绝不整本失败**。
//   ③ 拼接后核对实际页数 === 规划页数，不一致直接报错，避免目录页码骗人。
// 中文（封面、目录、标题）全部由 pdfkit + findChineseFont 画；pdf-lib 只画纯数字页码，
// 避免再引 fontkit 和一套中文字体嵌入逻辑。
//
// 路径安全：file_path 可能被 import/restore 投毒，读取前一律 pathGuard.isAllowed()。
// 体积安全：老数据 file_size 可能是 0，一律用「DB 值与磁盘 stat 取大者」兜底。
// 流安全：pdfkit 用 Promise 包住 data / error / end，排版里的同步抛错也会被 reject，
//         不会像早期日记·相册 PDF 那样在 try/catch 之外变成 uncaughtException 打死进程。
// ============================================================================
const CK_PW = 595.28, CK_PH = 841.89;
const CK_L = 45, CK_R = 45, CK_T = 50, CK_B = 50;
const CK_CW = CK_PW - CK_L - CK_R;
const CK_TOC_PER_PAGE = 22;
const CK_MAX_SINGLE = 50 * 1024 * 1024;    // 与上传上限一致
// 300MB 的依据（2026-12-06 实测）：pdf-lib `copyPages` 的峰值 RSS ≈ 原文件体积 × **2.1**
//（5 / 10 / 20 份 5.4MB PDF → 峰值 160 / 237 / 307MB，增量 71 / 149 / 217MB）。
// 优化前是 3.2×（94/179/323MB）：所有原件被缓存在 it._pdfDoc 上常驻 + 输出后又 Buffer.from
// 复制了一整本。改成「逐份加载→复制→释放 + 零拷贝输出」后降到 2.1，已是理论下限
//（输出字节 + save() 序列化副本，PDF 必须整本驻留）。
// 300MB 对应峰值约 630MB，4GB NAS 安全。
const CK_MAX_TOTAL = 300 * 1024 * 1024;    // 防御：整本一次性驻留内存的上限
// 🔴 原始文件包是 archiver 流式打包，不会把全部文件读进内存 ⇒ 不能沿用 PDF 的 300MB 闸门。
//    否则「超限 → 提示去下载原始文件 → 原始文件也超限」成死胡同，整个孕期攒的照片一张都拿不出来。
const CK_MAX_ZIP_TOTAL = 1024 * 1024 * 1024;

function _ckReadJsonArray(name) {
  try {
    const p = path.join(config.ASSETS_DIR, name);
    if (!fs.existsSync(p)) return [];
    const v = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return Array.isArray(v) ? v : [];
  } catch (e) {
    log.warn('检查单合集', `读取 ${name} 失败：${e.message}`);
    return [];
  }
}

function _ckQueryAll(sql) {
  const st = db.getDb().prepare(sql);
  const out = [];
  while (st.step()) out.push(st.getAsObject());
  st.free();
  return out;
}

function _ckIsPdf(r) {
  // 唯一真源：与列表接口 / 下载接口共用 services/report-meta，避免这里再长出一
  // 套「只看 file_type 或只看 mime」的判定（两份口径漂移过一次就够疼了）。
  return reportMeta.classifyReport(r).isPdf;
}

function _ckWeekFromDate(dateStr, lmp) {
  if (!dateStr || !lmp) return null;
  const a = Date.parse(String(dateStr).slice(0, 10) + 'T00:00:00');
  const b = Date.parse(String(lmp).slice(0, 10) + 'T00:00:00');
  if (!isFinite(a) || !isFinite(b) || a < b) return null;
  return Math.floor((a - b) / 86400000 / 7);
}

/** 排期 / 自定义产检 / 实际日期 / 末次月经只读一次，两种来源共用同一套口径。 */
function _ckContext() {
  const schedMap = new Map(_ckReadJsonArray('checkup_schedule.json')
    .filter(s => s && s.id).map(s => [String(s.id), s]));
  const customMap = new Map(_ckQueryAll('SELECT id, name, checkup_date FROM custom_checkup')
    .map(c => [String(c.id), c]));
  const dateMap = new Map();
  for (const d of _ckQueryAll('SELECT schedule_id, checkup_date FROM schedule_dates')) {
    const k = String(d.schedule_id || '');
    if (!k) continue;
    // 同一排期可能挂多份孕期档案，取最早的日期作为排序依据
    if (!dateMap.has(k) || String(d.checkup_date) < dateMap.get(k)) dateMap.set(k, String(d.checkup_date));
  }
  let lmp = '';
  try {
    const p = _ckQueryAll('SELECT last_period_date FROM pregnancy WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1');
    if (p.length) lmp = String(p[0].last_period_date || '');
  } catch { /* 老库缺列也不该拦住导出 */ }
  return { schedMap, customMap, dateMap, lmp };
}

/**
 * 把一行 checkup_report / checkup_photo 归一成统一的「纪念册条目」。
 *
 * 🔴 checkup_photo 是老版本遗留表（现在前端已无入口），列比 report 少一半：
 *    没有 filename / file_type / mime_type / file_size / checkup_type / report_category。
 *    这里只做**读时补齐** —— 一个字都不写回数据库，也不改文件；老数据原样留在原处。
 *    checkup_id 既可能是 cs_001（标准排期），也可能是 UUID（自定义产检），两者都要认。
 */
function _ckEnrichRow(r, ctx, source) {
  const isPhoto = source === 'photo';
  const fp = String(r.file_path || '');
  const filename = isPhoto ? path.basename(fp) : String(r.filename || '');
  const ext = path.extname(filename).toLowerCase();
  const fileType = isPhoto ? ext.slice(1) : String(r.file_type || '');
  const checkupType = isPhoto
    ? (/^cs_[A-Za-z0-9_-]+$/i.test(String(r.checkup_id || '')) ? 'standard' : 'custom')
    : String(r.checkup_type || 'standard');
  const normalized = {
    ...r, filename, file_path: fp, file_type: fileType,
    mime_type: r.mime_type || '', file_size: Number(r.file_size) || 0,
  };
  const meta = reportMeta.classifyReport(normalized);

  const isCustom = checkupType === 'custom';
  const id = String(r.checkup_id || '');
  const s = ctx.schedMap.get(id), c = ctx.customMap.get(id);
  let title, week = null, weekLabel = '', date = null;
  if (isCustom) {
    title = (c && c.name) || '自定义产检';
    date = (c && c.checkup_date) || null;
    week = _ckWeekFromDate(date, ctx.lmp);
    if (week != null) weekLabel = `第 ${week} 周`;
  } else {
    title = (s && s.name) || '产检';
    week = s && s.week_start != null ? Number(s.week_start) : null;
    weekLabel = (s && s.week_range) || (week != null ? `第 ${week} 周` : '');
    date = ctx.dateMap.get(id) || null;
  }
  const created = String(r.created_at || '');
  return {
    ...normalized,
    checkup_type: checkupType,
    report_category: isPhoto ? '产检照片' : String(r.report_category || '其他'),
    sub_item: r.sub_item || null,
    _source: source,
    _note: isPhoto ? String(r.note || '') : '',
    _kind: meta.kind,
    _mime: meta.mime,
    _isPdf: _ckIsPdf(normalized),
    _title: String(title),
    _weekLabel: String(weekLabel || ''),
    _date: date ? String(date).slice(0, 10) : '',
    _sortWeek: week == null || !isFinite(week) ? 9999 : week,
    _sortDate: date ? String(date).slice(0, 10) : (created.slice(0, 10) || '9999-99-99'),
    _sortCreated: created,
  };
}

/** 排序口径唯一真源：孕周 → 实际/上传日期 → 创建时间 → id。 */
function _ckSortItems(items) {
  items.sort((a, b) => a._sortWeek - b._sortWeek
    || a._sortDate.localeCompare(b._sortDate)
    || a._sortCreated.localeCompare(b._sortCreated)
    || String(a.id).localeCompare(String(b.id)));
  return items;
}

/** 逐章节收录：三类老数据都不落下（报告 / 老版产检照片），表缺列时只记告警不中断。 */
function _collectCheckupReports() {
  const ctx = _ckContext();
  return _ckSortItems(_ckQueryAll('SELECT * FROM checkup_report')
    .map(r => _ckEnrichRow(r, ctx, 'report')));
}

/** 纪念册数据源 = 检查单报告 + 老版产检照片。全程只读，不写库、不动文件。 */
function _collectKeepsakeItems() {
  const ctx = _ckContext();
  const items = _ckQueryAll('SELECT * FROM checkup_report')
    .map(r => _ckEnrichRow(r, ctx, 'report'));
  try {
    // 老库可能有这张表但没数据；也可能表结构更旧、少了 note 等列 —— 都按「有啥读啥」处理
    for (const r of _ckQueryAll('SELECT * FROM checkup_photo')) {
      items.push(_ckEnrichRow(r, ctx, 'photo'));
    }
  } catch (e) {
    log.warn('孕期纪念册', `老版产检照片读取失败（不阻断导出）：${e.message}`);
  }
  return _ckSortItems(items);
}

// 章节口径：孕早/中/晚期按周次切，推算不出孕周的自定义产检与旧数据统一进「其他记录」，
// 保证**任何一条老数据都有归属**，不会因为缺字段被静默丢掉。
const CK_CHAPTERS = [
  { key: 'early', name: '孕早期', range: '第 1–13 周', note: '从两道杠，到第一次听见心跳' },
  { key: 'mid', name: '孕中期', range: '第 14–27 周', note: '每一次产检，都是一次见面' },
  { key: 'late', name: '孕晚期', range: '第 28 周起', note: '收拾好行李，等你来这个世界' },
  { key: 'other', name: '其他记录', range: '未标注孕周', note: '没能归类的那些，也一样珍贵' },
];

function _ckChapterOf(week) {
  const w = Number(week);
  if (!isFinite(w) || w <= 0 || w >= 9999) return 'other';
  if (w <= 13) return 'early';
  if (w <= 27) return 'mid';
  return 'late';
}

/**
 * 把排序后的条目编成「章节扉页 + 条目 + 结语页」的展示序列。
 * 扉页与结语做成**伪条目**，这样现有的「先规划页序 → 生成 base → 拼接」三步链路
 * 完全不用改：它们各占一页，页码与目录自然来自同一张规划表。
 * 纯函数，护栏可直接注入真跑。
 */
function _ckGroupByChapter(items) {
  const groups = new Map(CK_CHAPTERS.map(c => [c.key, []]));
  for (const it of items) groups.get(_ckChapterOf(it._sortWeek)).push(it);
  const display = [];
  const chapters = [];
  const section = (extra) => ({
    _isSection: true, _isPdf: false, filename: '', file_path: '', file_size: 0,
    _weekLabel: '', _date: '', _sortWeek: 0, _sortDate: '', _sortCreated: '',
    report_category: '', sub_item: null, _source: 'section',
    ...extra,
  });
  for (const c of CK_CHAPTERS) {
    const list = groups.get(c.key) || [];
    if (!list.length) continue;
    chapters.push({ ...c, count: list.length, startIndex: display.length });
    display.push(section({
      id: `section-${c.key}`, _sectionKind: 'chapter', _title: c.name,
      _sectionRange: c.range, _sectionNote: c.note, _sectionCount: list.length,
    }));
    display.push(...list);
  }
  display.push(section({
    id: 'section-epilogue', _sectionKind: 'epilogue', _title: '写给这段旅程',
  }));
  return { displayItems: display, chapters, groups };
}

/** 只允许读数据目录内的文件；import/restore 投毒的绝对路径在这里被挡下。 */
function _ckSafePath(r) {
  if (!r || !r.file_path) return '';
  const p = path.resolve(String(r.file_path));
  return pathGuard.isAllowed(p) && fs.existsSync(p) ? p : '';
}

/**
 * 一份旧记录「实际能读到」的文件候选：登记原路径 → HEIC 兄弟 .jpg → thumbnail。
 *
 * 🔴 不能因为登记路径失效就早退：老版本把 HEIC 转成同名 .jpg、或只留下
 *    thumbnail_path 的记录，恰恰就是原路径找不到的那一批。早退会让纪念册出空白页，
 *    原始文件包也取不回 —— 「最后一道保险」反而漏掉最需要兜底的数据。
 */
function _ckImageCandidates(r) {
  const out = [];
  const add = (cand) => {
    if (!cand) return;
    const q = path.resolve(String(cand));
    if (pathGuard.isAllowed(q) && fs.existsSync(q) && !out.includes(q)) out.push(q);
  };
  const fp = String((r && r.file_path) || '');
  add(fp);                                     // 登记的原路径优先
  add(fp.replace(/\.(heic|heif)$/i, '.jpg'));   // HEIC 转码后的同名兄弟
  add(r && r.thumbnail_path);                  // 老版产检照片的转码 / 缩略副本
  return out;
}

/**
 * 老数据 file_size 可能是 0（早期版本没写、或导入时没带），磁盘 stat 才是真相。
 * 取两者较大值：既不低估总量防护，也不会因为 DB 值虚高把正常导出拦掉。
 * 纯函数，护栏可直接注入调用。
 */
function _ckBookTotalSize(items) {
  return items.reduce((n, it) => n + Math.max(
    Number(it.file_size) || 0,
    Number(it._size) || 0,
  ), 0);
}

/** 把「路径 + 磁盘体积」一次性挂到 items 上，后面预探测与预检共用，避免反复 stat。 */
function _ckPrepareSizes(items) {
  for (const it of items) {
    const p = _ckSafePath(it);
    it._path = p;
    // 原始文件包实际打包的文件：登记原路径优先，失效时退回候选链里的转码副本 / 缩略图。
    // 与纪念册显示共用 _ckImageCandidates，保证「看得见」和「取得回」是同一份口径。
    const candidates = _ckImageCandidates(it);
    it._originPath = candidates[0] || '';
    it._originIsOriginal = !!p && it._originPath === p;
    // 体积防护必须覆盖真正会被读进内存 / 打包的那一份，不能只 stat 登记路径。
    try { it._size = it._originPath ? fs.statSync(it._originPath).size : 0; } catch { it._size = 0; }
  }
  return items;
}

/**
 * 目录页码规划：spans[i] 是第 i 份报告在整本里占几页（PDF 原件可能多页）。
 * 纯函数 —— 页码错了用户按目录翻不到报告，所以这一小段必须能被护栏直接跑。
 */
function _ckPlanPageNumbers(spans, coverPages) {
  let page = coverPages + 1;
  return spans.map(span => {
    const n = Math.max(1, Number(span) || 1);
    const start = page;
    page += n;
    return { start, span: n, label: n > 1 ? `P.${start}–${page - 1}` : `P.${start}` };
  });
}

/** 封面孕期信息：口径复用 dashboard 的 gestationalCalculator，不另写一套推算。 */
function _ckPregnancyInfo() {
  try {
    const rows = _ckQueryAll(
      'SELECT last_period_date, due_date, baby_name FROM pregnancy WHERE is_active = 1 ORDER BY created_at ASC LIMIT 1');
    const p = rows[0];
    if (!p || !p.last_period_date) return { text: '' };
    const lmp = String(p.last_period_date).slice(0, 10);
    const due = p.due_date ? String(p.due_date).slice(0, 10) : '';
    const parts = [`末次月经 ${lmp}`];
    if (due) parts.push(`预产期 ${due}`);
    const age = gestationalCalculator.calculateGestationalAge(lmp, config.localToday());
    if (age && isFinite(age.weeks) && age.totalDays >= 0 && age.weeks <= 45) {
      parts.push(`当前孕 ${age.weeks} 周${age.days ? ` ${age.days} 天` : ''}`);
    }
    if (p.baby_name) parts.push(`小名 ${String(p.baby_name).slice(0, 20)}`);
    return { text: parts.join(' · ') };
  } catch (e) {
    log.warn('检查单合集', `孕期信息读取失败，封面略过：${e.message}`);
    return { text: '' };
  }
}

/**
 * ⓪ 预探测 + 页序规划。
 * 同时把能读的 PDF 原件解析后缓存在 it._pdfDoc：② 直接用它 copyPages，
 * 不再二次读盘 —— 否则两次读到不同版本时，页数会与目录里写好的页码对不上。
 */
async function _ckPlanBook(items, opts = {}) {
  _ckPrepareSizes(items);
  // 章节扉页 / 结语页是伪条目，不占目录行，也不能算进「共 N 份」
  const contentCount = items.filter(i => !i._isSection).length;
  const tocPages = Math.max(1, Math.ceil(contentCount / CK_TOC_PER_PAGE));
  const coverPages = 1 + tocPages;
  let basePage = coverPages;          // base.pdf 里下一张可用页（0-based）
  const entries = [];
  let pdfOriginals = 0, pdfPages = 0, degraded = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it._isSection) {
      entries.push({
        index: i, kind: it._sectionKind === 'epilogue' ? 'epilogue' : 'chapter',
        span: 1, placeholder: '', basePage: basePage++,
      });
      continue;
    }
    let kind = 'image', span = 1, placeholder = '';

    if (it._isPdf) {
      kind = 'pdf';
      let ok = false;
      if (it._path && it._size > 0 && it._size <= CK_MAX_SINGLE) {
        try {
          const bytes = fs.readFileSync(it._path);
          if (bytes.slice(0, 5).toString('latin1') === '%PDF-') {
            // 🔴 只取页数，**不缓存 PDFDocument**（2026-12-06 压测）：
            //    原实现把所有原件解析后挂在 it._pdfDoc 上，合并期常驻内存 = N × 解剖开销
            //    （实测 20 份 5.4MB PDF 峰值系数 3.2×）。改成合并时逐份加载、用完即弃。
            const doc = await pdfLib().PDFDocument.load(bytes, { updateMetadata: false });
            const n = doc.getPageCount();
            if (n > 0) {
              it._pdfPages = n;
              span = n;
              ok = true;
              pdfOriginals++;
              pdfPages += n;
            }
          }
        } catch (e) {
          log.warn('检查单合集', `PDF 原件预读失败，改用提示页：${it.filename} (${e.message})`);
        }
      }
      if (!ok) {
        kind = 'fallback';
        degraded++;
        placeholder = '这份 PDF 检查报告的原文件无法读取（可能损坏、加密或已被移动）。\n请在应用内单独下载查看原文件。';
      }
    }

    // 成功并入的 PDF 原件不占 base.pdf 的页；其余（图片 / 降级）各占一页。
    const needsBase = kind !== 'pdf';
    entries.push({ index: i, kind, span, placeholder, basePage: needsBase ? basePage++ : null });
  }

  const pageNums = _ckPlanPageNumbers(entries.map(e => e.span), coverPages);
  entries.forEach((e, i) => Object.assign(e, pageNums[i]));
  const totalPages = coverPages + entries.reduce((n, e) => n + e.span, 0);

  return {
    entries, coverPages, tocPages, totalPages, basePageCount: basePage,
    style: opts.style || 'collection',
    // 周册会给每本单独起书名；不传时与旧「整本」口径逐字一致。
    bookTitle: opts.bookTitle || (opts.style === 'keepsake' ? '孕程记 · 孕期纪念册' : '孕程记 · 产检检查单合集'),
    chapters: opts.chapters || [],
    stats: {
      total: contentCount,
      image: items.filter(i => !i._isPdf && !i._isSection).length,
      reports: items.filter(i => i._source === 'report' && !i._isSection).length,
      photos: items.filter(i => i._source === 'photo' && !i._isSection).length,
      pdfOriginals, pdfPages, degraded,
      totalBytes: _ckBookTotalSize(items),
    },
    pregnancy: _ckPregnancyInfo(),
  };
}

/** 章节扉页 / 结语页：纪念册的"呼吸感"，也把统计与降级情况如实告诉用户。 */
function _ckDrawSectionPage(doc, F, it, plan) {
  if (it._sectionKind === 'chapter') {
    doc.save();
    doc.rect(CK_L, 150, CK_CW, 540).fill('#faf6fc');
    doc.restore();
    doc.font(F).fontSize(12).fillColor('#b07ac4')
      .text('孕 程 记 · 孕 期 纪 念 册', 0, 225, { align: 'center', width: CK_PW });
    doc.font(F).fontSize(38).fillColor('#7b1fa2')
      .text(it._title, 0, 295, { align: 'center', width: CK_PW });
    doc.font(F).fontSize(15).fillColor('#8e6aa0')
      .text(it._sectionRange || '', 0, 360, { align: 'center', width: CK_PW });
    doc.font(F).fontSize(12).fillColor('#999')
      .text(it._sectionNote || '', 0, 405, { align: 'center', width: CK_PW });
    doc.font(F).fontSize(11).fillColor('#aaa')
      .text(`本章收录 ${it._sectionCount} 份记录`, 0, 470, { align: 'center', width: CK_PW });
    return;
  }
  const s = (plan && plan.stats) || {};
  doc.font(F).fontSize(30).fillColor('#7b1fa2')
    .text(it._title, 0, 205, { align: 'center', width: CK_PW });
  const lines = [
    `这段孕期，一共留下 ${s.total || 0} 份记录`,
    `检查单 ${s.reports || 0} 份 · 产检照片 ${s.photos || 0} 张`,
    `PDF 原件 ${s.pdfOriginals || 0} 份（并入 ${s.pdfPages || 0} 页）`,
  ];
  lines.forEach((t, i) => doc.font(F).fontSize(13).fillColor('#666')
    .text(t, 0, 295 + i * 32, { align: 'center', width: CK_PW }));
  if (plan && plan.pregnancy && plan.pregnancy.text) {
    doc.font(F).fontSize(11).fillColor('#999')
      .text(plan.pregnancy.text, CK_L, 420, { align: 'center', width: CK_CW, height: 18, ellipsis: true });
  }
  doc.font(F).fontSize(12).fillColor('#7b1fa2')
    .text('愿每一次翻看，都还记得当时的心情。', 0, 485, { align: 'center', width: CK_PW });
  if (s.degraded) {
    doc.font(F).fontSize(10).fillColor('#c0392b')
      .text(`有 ${s.degraded} 份 PDF 原件无法并入，已用提示页代替；原文件仍可在应用内或原始文件包里找到。`,
        CK_L, 550, { align: 'center', width: CK_CW });
  }
}

/** 画「一份报告一页」的标题 + 图片；降级报告画提示页。 */
function _ckDrawReportPage(doc, F, it, entry, placeholderText, plan) {
  if (it._isSection) { _ckDrawSectionPage(doc, F, it, plan); return; }
  // 检查单报告页标题/元信息/文件名都限高 + ellipsis：自定义产检名或导入的很长文件名
// 不能把固定坐标的下一行盖住，更不能把内容顶出页面触发 pdfkit 自动加页（会让页序校验失败）。
  doc.font(F).fontSize(14).fillColor('#7b1fa2')
    .text(`${String(entry.index + 1).padStart(2, '0')}  ${it._title}`, CK_L, CK_T,
      { width: CK_CW, height: 20, ellipsis: true });
  const meta = [it._weekLabel, it._date, it.report_category, it.sub_item].filter(Boolean).join(' · ');
  doc.font(F).fontSize(10).fillColor('#888')
    .text(meta || ' ', CK_L, CK_T + 24, { width: CK_CW, height: 14, ellipsis: true });
  doc.font(F).fontSize(9).fillColor('#aaa')
    .text(`原文件：${_pdfClipChars(it.filename || '', 60)}`, CK_L, CK_T + 42,
      { width: CK_CW, height: 13, ellipsis: true });
  const imgY = CK_T + 70;
  const imgH = CK_PH - imgY - CK_B - 34;

  if (placeholderText) {
    doc.save();
    doc.rect(CK_L, imgY, CK_CW, imgH).fillAndStroke('#f7f7f7', '#ddd');
    doc.font(F).fontSize(12).fillColor('#999')
      .text(placeholderText, CK_L, imgY + imgH / 2 - 24, { width: CK_CW, align: 'center' });
    doc.restore();
    return;
  }

  // pdfkit 只认 JPEG / PNG；WebP·GIF·BMP·AVIF 原图嵌不进时逐个试候选，
  // 全失败就明确画占位框，不留空白页（与相册 PDF 同口径）。
  let embedded = false;
  for (const p of _ckImageCandidates(it)) {
    try {
      doc.image(p, CK_L, imgY, { fit: [CK_CW, imgH], align: 'center', valign: 'center' });
      embedded = true;
      break;
    } catch (e) {
      log.warn('检查单合集', `图片嵌入失败，试下一个候选：${path.basename(p)} (${e.message})`);
    }
  }
  if (!embedded) {
    const exists = _ckImageCandidates(it).length > 0;
    doc.save();
    doc.rect(CK_L, imgY, CK_CW, imgH).fillAndStroke('#f7f7f7', '#ddd');
    doc.font(F).fontSize(12).fillColor('#999')
      .text(exists ? '[这张检查单的格式无法放进 PDF，请在应用内单独下载]'
        : '[检查单原文件不存在，可能已被删除或移动]',
        CK_L, imgY + imgH / 2 - 10, { width: CK_CW, align: 'center' });
    doc.restore();
  }
}

/** 纪念册封面：孕期信息 + 收录统计，所有数字都出自规划表，不另算一套。 */
function _ckDrawKeepsakeCover(doc, F, plan) {
  const s = plan.stats;
  doc.save();
  doc.rect(0, 0, CK_PW, CK_PH).fill('#fdf9fe');
  doc.rect(CK_L + 8, 120, CK_CW - 16, 600).lineWidth(1).stroke('#e8d8ef');
  doc.restore();
  doc.font(F).fontSize(12).fillColor('#b07ac4')
    .text('P R E G N A N C Y   M E M O R I E S', 0, 180, { align: 'center', width: CK_PW });
  doc.font(F).fontSize(36).fillColor('#7b1fa2')
    .text('孕 期 纪 念 册', 0, 250, { align: 'center', width: CK_PW });
  doc.font(F).fontSize(14).fillColor('#8e6aa0')
    .text('每一次产检 · 每一张照片 · 每一份报告', 0, 315, { align: 'center', width: CK_PW });
  if (plan.pregnancy.text) {
    doc.font(F).fontSize(11).fillColor('#777')
      .text(plan.pregnancy.text, CK_L + 20, 385,
        { align: 'center', width: CK_CW - 40, height: 18, ellipsis: true });
  }
  doc.font(F).fontSize(12).fillColor('#666')
    .text(`共收录 ${s.total} 份记录 · 检查单 ${s.reports} 份 · 产检照片 ${s.photos} 张`,
      0, 440, { align: 'center', width: CK_PW });
  doc.font(F).fontSize(11).fillColor('#888')
    .text(`PDF 原件 ${s.pdfOriginals} 份（${s.pdfPages} 页） · 合计 ${plan.totalPages} 页`,
      0, 466, { align: 'center', width: CK_PW });
  doc.font(F).fontSize(10).fillColor('#aaa')
    .text(`制作于 ${new Date().toLocaleDateString('zh-CN')}`, 0, 520, { align: 'center', width: CK_PW });
  if (s.degraded) {
    doc.font(F).fontSize(10).fillColor('#c0392b')
      .text(`有 ${s.degraded} 份 PDF 原件无法并入，已用提示页代替`, CK_L, 560,
        { align: 'center', width: CK_CW });
  }
}

/** ① pdfkit 生成 base.pdf：封面 + 目录 + 章节扉页 + 图片页/降级提示页 + 结语页。 */
function _buildCheckupBasePdf(items, font, plan) {
  return new Promise((resolve, reject) => {
    const doc = new (pdfkit())({
      size: 'A4', bufferPages: true,
      margins: { top: CK_T, bottom: CK_B, left: CK_L, right: CK_R },
    });
    installPdfTextSanitizer(doc);
    const chunks = [];
    doc.on('data', c => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve({ buf: Buffer.concat(chunks) }));
    try {
      const F = registerChineseFont(doc, font) ? 'Chinese' : 'Helvetica';
      const s = plan.stats;
      // ---- 封面（固定坐标，避免 doc.text 自动翻页打乱页号）----
      if (plan.style === 'keepsake') {
        _ckDrawKeepsakeCover(doc, F, plan);
      } else {
      doc.font(F).fontSize(28).fillColor('#7b1fa2')
        .text(plan.bookTitle || '孕程记 · 产检检查单合集', 0, 200,
          { align: 'center', width: CK_PW, height: 36, ellipsis: true });
      doc.font(F).fontSize(13).fillColor('#666')
        .text(`共 ${s.total} 份检查报告 · 合计 ${plan.totalPages} 页`, 0, 250, { align: 'center', width: CK_PW });
      if (plan.pregnancy.text) {
        doc.font(F).fontSize(11).fillColor('#777')
          .text(plan.pregnancy.text, 0, 280, { align: 'center', width: CK_PW, height: 18, ellipsis: true });
      }
      doc.font(F).fontSize(10).fillColor('#999')
        .text(`PDF 原件 ${s.pdfOriginals} 份（并入 ${s.pdfPages} 页） · 图片 ${s.image} 份`,
          0, 308, { align: 'center', width: CK_PW });
      doc.font(F).fontSize(10).fillColor('#999')
        .text(`生成时间：${new Date().toLocaleString('zh-CN')}`, 0, 330, { align: 'center', width: CK_PW });
      if (s.degraded) {
        doc.font(F).fontSize(11).fillColor('#c0392b')
          .text(`有 ${s.degraded} 份 PDF 原件无法并入，已用提示页代替；请在应用内单独下载原文件。`,
            CK_L, 372, { width: CK_CW, align: 'center' });
      }
      } // /非纪念册封面

      // ---- 目录（固定行数手动分页，页码直接取规划表）----
      const contentEntries = plan.entries.filter(e => !items[e.index]._isSection);
      for (let p = 0; p < plan.tocPages; p++) {
        doc.addPage();
        doc.font(F).fontSize(18).fillColor('#7b1fa2')
          .text(plan.style === 'keepsake'
            ? `目录 · 这段孕期的 ${contentEntries.length} 份记录（${p + 1} / ${plan.tocPages}）`
            : `目录（${p + 1} / ${plan.tocPages}）`, CK_L, CK_T,
          { width: CK_CW, height: 26, ellipsis: true });
        const slice = contentEntries.slice(p * CK_TOC_PER_PAGE, (p + 1) * CK_TOC_PER_PAGE);
        slice.forEach((e, j) => {
          const y = CK_T + 44 + j * 26;
          const it = items[e.index];
          const line = [
            String(p * CK_TOC_PER_PAGE + j + 1).padStart(2, '0'),
            it._weekLabel || it._date || '—',
            it._title,
            [it.report_category, it.sub_item].filter(Boolean).join('/') || '其他',
            e.kind === 'pdf' ? 'PDF原页' : (e.kind === 'fallback' ? '提示页' : '图片'),
          ].join('  ·  ');
          // 右侧留出页码列，主行不能占满整宽，否则页码会被盖住
          doc.font(F).fontSize(10).fillColor('#444')
            .text(_pdfClipChars(line, 92), CK_L, y, { width: CK_CW - 66, height: 13, ellipsis: true });
          doc.font(F).fontSize(9).fillColor('#7b1fa2')
            .text(e.label, CK_PW - CK_R - 62, y + 1, { width: 62, align: 'right' });
          doc.font(F).fontSize(8).fillColor('#aaa')
            .text(_pdfClipChars(it.filename || '', 70), CK_L + 14, y + 13,
              { width: CK_CW - 80, height: 11, ellipsis: true });
        });
      }

      // ---- 报告页：成功并入的 PDF 原件在这里不生成任何页 ----
      for (const e of plan.entries) {
        if (e.basePage == null) continue;
        doc.addPage();
        _ckDrawReportPage(doc, F, items[e.index], e, e.placeholder, plan);
      }
      doc.end();
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * ② pdf-lib 按规划顺序拼页：图片/提示页来自 base.pdf，PDF 报告直接复制原页。
 *    opts.outStream 给「按孕周分册」用：整本书写完就直接落临时文件，不返回 Buffer，
 *    于是任何时刻内存里只有**一册**（不传时保持整本导出的旧行为）。
 */
async function _mergeCheckupParts(baseBuf, items, plan, opts = {}) {
  const baseDoc = await pdfLib().PDFDocument.load(baseBuf);
  if (baseDoc.getPageCount() !== plan.basePageCount) {
    throw new Error(`检查单合集页序不一致：base.pdf ${baseDoc.getPageCount()} 页，规划 ${plan.basePageCount} 页`);
  }
  const out = await pdfLib().PDFDocument.create();
  // base.pdf 里的每一页最终都会用到（封面 / 目录 / 图片页 / 降级提示页），
  // 没有「成功 PDF 的废弃占位页」混进 context 变成孤立对象。
  const basePages = await out.copyPages(baseDoc, baseDoc.getPageIndices());
  for (let p = 0; p < plan.coverPages; p++) out.addPage(basePages[p]);

  let merged = 0, failed = 0;
  for (const e of plan.entries) {
    const it = items[e.index];
    if (e.kind === 'pdf' && it._pdfPages > 0) {
      // 逐份加载 → 复制 → 立刻释放：峰值只保留「当前这一份原件」。
      // 页数必须与预探测一致，否则说明文件在导出期间被换过 —— 直接报错，不出一本页码错乱的书。
      let src = await pdfLib().PDFDocument.load(fs.readFileSync(it._path), { updateMetadata: false });
      if (src.getPageCount() !== it._pdfPages) {
        throw new Error(`PDF 原件在导出期间发生变化（页数 ${src.getPageCount()} ≠ ${it._pdfPages}），请重新导出：${it.filename}`);
      }
      const pages = await out.copyPages(src, src.getPageIndices());
      pages.forEach(pg => out.addPage(pg));
      src = null;
      merged++;
    } else {
      out.addPage(basePages[e.basePage]);
      if (e.kind === 'fallback') failed++;
    }
  }

  const n = out.getPageCount();
  if (n !== plan.totalPages) {
    throw new Error(`检查单合集页数不一致：实际 ${n} 页，目录规划 ${plan.totalPages} 页`);
  }

  const s = plan.stats;
  // 文档元数据：既是 PDF 阅读器里给用户看的属性，也是护栏能机读的规划结果。
  out.setTitle(plan.bookTitle || (plan.style === 'keepsake' ? '孕程记 · 孕期纪念册' : '孕程记 · 产检检查单合集'));
  out.setAuthor('孕程记');
  const chapterInfo = plan.style === 'keepsake' && plan.chapters.length
    ? ` · 章节 ${plan.chapters.length} 个(照片 ${s.photos} 张)` : '';
  out.setSubject(`共 ${s.total} 份 · 合计 ${n} 页 · PDF 原件 ${s.pdfOriginals} 份(${s.pdfPages} 页)`
    + ` · 图片 ${s.image} 份 · 降级 ${failed} 份` + chapterInfo);
  out.setCreationDate(new Date());
  out.setModificationDate(new Date());

  // 页码只画纯数字，避开 pdf-lib 标准字体不支持中文的问题
  const helv = await out.embedFont(pdfLib().StandardFonts.Helvetica);
  out.getPages().forEach((pg, i) => {
    pg.drawText(`${i + 1} / ${n}`, {
      x: Math.max(10, pg.getWidth() / 2 - 24), y: 20, size: 9,
      font: helv, color: pdfLib().rgb(0.72, 0.72, 0.72),
    });
  });
  // 🔴 零拷贝：out.save() 已是完整字节，再 Buffer.from(uint8) 会**复制整本书**
  //    （300MB 的书就是白吃 300MB）。Buffer.from(arrayBuffer, offset, length) 只是视图。
  const saved = await out.save();
  const buf = Buffer.from(saved.buffer, saved.byteOffset, saved.byteLength);
  if (opts.outStream) {
    // 一册写完立刻交给文件流；等 finish 再返回，保证下一册开跑前这一册已不再被引用。
    await new Promise((resolve, reject) => {
      opts.outStream.on('error', reject);
      opts.outStream.on('finish', resolve);
      opts.outStream.end(buf);
    });
    return { buf: null, merged, failed, pages: n };
  }
  return { buf, merged, failed, pages: n };
}

/**
 * GET /export/checkup-reports-pdf —— 全部产检的检查单合集
 *   ?check=1  手机端预检：只回报条数，不生成文件（与日记/相册 PDF 同口径）
 * 不需要 requireAdmin：产出就是用户在应用里本来就能看到的内容（见文件头鉴权分档）。
 */
router.get('/export/checkup-reports-pdf', verifyAuth, async (req, res) => {
  try {
    const items = _collectCheckupReports();
    // 🔴 体积防护必须早于 _ckPlanBook：预探测会把所有 PDF 原件读进内存并解析，
    //    等规划完再判「超限」时，300MB+ 早就吃进来了。这里只 stat，不读文件内容。
    const totalSize = _ckBookTotalSize(_ckPrepareSizes(items));
    if (req.query.check === '1') {
      // 手机端预检保持轻量：不解析 PDF、不生成文件，只统计条数与磁盘体积
      return res.json({
        code: 0,
        data: {
          count: items.length,
          pdf_count: items.filter(i => i._isPdf).length,
          image_count: items.filter(i => !i._isPdf).length,
          total_bytes: totalSize,
          over_limit: totalSize > CK_MAX_TOTAL,
        },
        message: 'success',
      });
    }
    if (!items.length) {
      return res.json({ code: 1001, data: null, message: '还没有上传检查单，先去产检页上传几份再导出' });
    }
    if (totalSize > CK_MAX_TOTAL) {
      return res.json({
        code: 1001, data: null,
        message: `检查单合计约 ${(totalSize / 1024 / 1024).toFixed(0)} MB，超过单次导出上限，请先清理大文件`,
      });
    }

    const plan = await _ckPlanBook(items);

    const font = findChineseFont();
    const { buf: baseBuf } = await _buildCheckupBasePdf(items, font, plan);
    const { buf, merged, failed, pages } = await _mergeCheckupParts(baseBuf, items, plan);

    const filename = `孕程记_检查单合集_${config.localToday()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="pregnancyjournal-checkups-${config.localToday()}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Length', buf.length);
    res.send(buf);
    log.api('检查单合集导出', '成功', {
      count: items.length, merged, failed, pages, size: buf.length,
      planned_pages: plan.totalPages, degraded: plan.stats.degraded,
    });
  } catch (error) {
    log.error('检查单合集导出', '失败', { error: error.message });
    if (!res.headersSent) res.json({ code: 1001, data: null, message: error.message });
  }
});

// ============================================================================
// 检查单合集「按孕周分册」导出（与相册共用归档口径，流式 ZIP）
//
// 口径（2026-12-06 定稿，别和 CK_CHAPTERS 的孕早/中/晚叙事章节混）：
//   · 一个孕周一本册，每 4 孕周一个文件夹；推不出孕周的统一进「未标注孕周」。
//   · 每本册是一本**完整的小合集**（封面 + 目录 + 图片/提示页 + PDF 原件原页），
//     目录页码由 _ckPlanBook 按这一册单独规划，不是从整本页码里截一段。
//   · 峰值锚在单册：逐本「规划 → base.pdf → copyPages → 落临时文件 → archive.file()」，
//     任何时刻内存里只有一册；单周超过 CK_WEEK_BYTES_LIMIT 会自动拆册。
//   · 服务端逐册归档、不合成整本；整本导出仍由旧路由 /export/checkup-reports-pdf 提供。
// ============================================================================
// 单册原文件字节上限：合并期峰值 ≈ 原文件 × 2.1（2026-12-06 实测），120MB ⇒ 约 250MB；
// 上传单份上限 CK_MAX_SINGLE 是 50MB ⇒ 任何一份原件都必然装得进某一册，不会卡死循环。
const CK_WEEK_BYTES_LIMIT = 120 * 1024 * 1024;
const CK_PEAK_FACTOR = 2.1;

function _ckItemSize(it) {
  return Math.max(Number(it && it.file_size) || 0, Number(it && it._size) || 0);
}

/** 与相册 _splitAlbumByBytes 同构；单份就超限时也独占一册，不会死循环。 */
function _splitCheckupByBytes(items) {
  const parts = [];
  let cur = [], bytes = 0;
  for (const it of items) {
    const sz = _ckItemSize(it);
    if (cur.length && bytes + sz > CK_WEEK_BYTES_LIMIT) { parts.push({ items: cur, bytes }); cur = []; bytes = 0; }
    cur.push(it);
    bytes += sz;
  }
  if (cur.length) parts.push({ items: cur, bytes });
  return parts;
}

/** 与相册 _albumWeeklyPlan 同构：只分组 + stat，不读文件内容、不解析 PDF。 */
function _ckWeeklyPlan(items) {
  const byWeek = new Map();
  for (const it of items) {
    const w = _weekKeyOf(it._sortWeek);
    if (!byWeek.has(w)) byWeek.set(w, []);
    byWeek.get(w).push(it);
  }
  const weeks = [...byWeek.keys()]
    .sort((a, b) => (a === null ? 1 : b === null ? -1 : a - b))
    .map((w) => {
      const list = byWeek.get(w);
      const parts = _splitCheckupByBytes(list);
      const bytes = parts.reduce((s, x) => s + x.bytes, 0);
      return {
        week: w,
        group: w === null ? '未标注孕周' : _weekGroupName(w),
        reports: list.length,
        parts,
        bytes,
        pdf_count: list.filter((i) => i._isPdf).length,
        est_peak_mb: Math.round((parts.reduce((m, x) => Math.max(m, x.bytes), 0) * CK_PEAK_FACTOR) / 1024 / 1024),
      };
    });
  const groups = [];
  for (const w of weeks) {
    let g = groups.find((x) => x.name === w.group);
    if (!g) { g = { name: w.group, weeks: 0, reports: 0, files: 0 }; groups.push(g); }
    g.weeks++;
    g.reports += w.reports;
    g.files += w.parts.length;
  }
  return { weeks, groups };
}

/**
 * GET /export/checkup-weekly-zip —— 按孕周分册的检查单合集 ZIP
 *   ?check=1  轻量预检：只回报分组/册数/体积，不生成任何文件
 * 不需要 requireAdmin：产出就是用户在应用里本来就能看到的检查单（见文件头鉴权分档）。
 */
router.get('/export/checkup-weekly-zip', verifyAuth, async (req, res) => {
  let tmp = '';
  let aborted = false;
  let pendingStream = null;
  try {
    const items = _collectCheckupReports();
    _ckPrepareSizes(items);
    const plan = _ckWeeklyPlan(items);
    const totalBytes = plan.weeks.reduce((s, w) => s + w.bytes, 0);
    const totalFiles = plan.weeks.reduce((s, w) => s + w.parts.length, 0);
    const overLimit = totalBytes > CK_MAX_ZIP_TOTAL;

    if (req.query.check === '1') {
      return res.json({
        code: 0,
        data: {
          count: items.length,
          pdf_count: items.filter((i) => i._isPdf).length,
          image_count: items.filter((i) => !i._isPdf).length,
          total_bytes: totalBytes,
          total_files: totalFiles,
          over_limit: overLimit,
          weeks: plan.weeks.map((w) => ({
            week: w.week, group: w.group, reports: w.reports,
            parts: w.parts.length, src_bytes: w.bytes, est_peak_mb: w.est_peak_mb,
          })),
          groups: plan.groups,
        },
        message: 'success',
      });
    }
    if (!items.length) return res.json({ code: 1001, data: null, message: '还没有上传检查单，先去产检页上传几份再导出' });
    if (overLimit) {
      return res.json({
        code: 1001, data: null,
        message: `检查单合计约 ${(totalBytes / 1024 / 1024).toFixed(0)} MB，超过单次打包上限，请分批保存或下载原始文件包`,
      });
    }

    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-checkup-weekly-'));
    // 与相册分册同一口径：客户端断开时先关正在写的流、删临时目录，并置 aborted
    // 让生成循环尽快收手（否则 20 份/15 册会在没人下载的情况下白跑完）。
    const cleanup = () => {
      if (!res.writableFinished) aborted = true;
      if (pendingStream) {
        try { pendingStream.destroy(); } catch (e) { /* ignore */ }
        pendingStream = null;
      }
      try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    };
    res.on('close', cleanup);

    const filename = `孕程记_检查单合集_按孕周分册_${config.localToday()}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition',
      `attachment; filename="pregnancyjournal-checkup-weekly-${config.localToday()}.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`);

    const archive = zipArchiver()('zip', { zlib: { level: 6 } });
    archive.on('warning', (e) => log.warn('检查单按孕周分册', `打包警告：${e.message}`));
    archive.on('error', (e) => {
      log.error('检查单按孕周分册', '打包失败', { error: e.message });
      if (!res.headersSent) res.status(500).json({ code: 1001, data: null, message: e.message });
      else res.destroy(e);
    });
    archive.pipe(res);

    const font = findChineseFont();
    const cell = (s) => String(s == null ? '' : s).replace(/[\r\n\t]/g, ' ').slice(0, 200);
    const lines = ['序号\t归档路径\t孕周\t份数\t原件字节\t并入PDF原页\t降级\t说明'];
    let seq = 0, made = 0;
    for (const w of plan.weeks) {
      const base = w.week === null ? '未标注孕周' : `第 ${_p2(w.week)} 周`;
      for (let i = 0; i < w.parts.length; i++) {
        if (aborted) {
          log.warn('检查单按孕周分册', '客户端已断开，停止生成剩余分册');
          try { archive.abort(); } catch (e) { /* ignore */ }
          return;
        }
        const part = w.parts[i];
        const bookName = `${base}${i ? ` (${i + 1})` : ''}.pdf`;
        const tmpFile = path.join(tmp, `book-${++seq}.pdf`);
        const ws = fs.createWriteStream(tmpFile);
        pendingStream = ws;
        const onePlan = await _ckPlanBook(part.items, { bookTitle: `孕程记 · 检查单合集 · ${base}` });
        const { buf: baseBuf } = await _buildCheckupBasePdf(part.items, font, onePlan);
        const { merged, failed } = await _mergeCheckupParts(baseBuf, part.items, onePlan, { outStream: ws });
        pendingStream = null;
        const name = `${w.group}/${bookName}`;
        // 册内已含压缩过的 PDF 原件 / JPEG，再压缩只会白烧 CPU ⇒ store。
        archive.file(tmpFile, { name, store: true });   // 流式只读，不把全部周册握在内存里
        lines.push([seq, cell(name), cell(base), part.items.length, part.bytes,
          merged, failed, i ? `该周超过 ${Math.round(CK_WEEK_BYTES_LIMIT / 1024 / 1024)}MB，自动拆为第 ${i + 1} 册` : ''].join('\t'));
        made++;
      }
    }
    lines.push('');
    lines.push(`共 ${plan.weeks.length} 个孕周 / ${plan.groups.length} 个分组 / ${made} 本册；每 ${WEEKS_PER_GROUP} 孕周一组（28 天），不是日历月。`);
    lines.push('每册是独立的完整合集（封面 + 目录 + 报告页），目录页码按本册单独编号。');
    lines.push('服务端逐册归档、不合成整本 PDF；如需单文件合集，请用旧版「检查单合集」导出或桌面端 PDF 工具自行合并。');
    archive.append(Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8'), { name: '清单.txt' });
    await archive.finalize();
    log.api('检查单按孕周分册', '成功', { weeks: plan.weeks.length, files: made, total_bytes: totalBytes });
  } catch (error) {
    if (pendingStream) { try { pendingStream.destroy(); } catch (e) { /* ignore */ } }
    if (aborted) {
      // 客户端断开不是导出失败
      log.warn('检查单按孕周分册', '客户端已断开，停止生成剩余分册');
      return;   // 别把 EPIPE 记成产品错误
    }
    log.error('检查单按孕周分册', '失败', { error: error.message });
    if (!res.headersSent) {
      if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* ignore */ } }
      res.json({ code: 1001, data: null, message: error.message });
    } else res.destroy(error);
  }
});

// ============================================================================
// 孕期纪念册 + 原始文件包
//
// 🔴 零写入承诺（用户明确要求「不能把旧版本数据搞丢」）：
//    · 只读 checkup_report / checkup_photo / custom_checkup / schedule_dates /
//      pregnancy 五张表和内置排期 JSON，不 INSERT / UPDATE / DELETE；
//    · 不改表结构、不加列、不新建表（新表会漏登记备份白名单）；
//    · 不移动 / 重命名 / 删除任何原文件，ZIP 用 archiver.file() 流式只读；
//    · 老数据 file_size=0、HEIC 兄弟 .jpg、两种落盘目录、cs_/UUID 两类 checkup_id、
//      checkup_photo 缺列，统一由 _ckEnrichRow **读时补齐**，不回写。
//    第 88 套护栏会在真后端导出前后逐表 + 逐文件哈希比对，证明这件事。
// ============================================================================

/** ZIP 内相对路径：章节 / 孕周 / 序号-原文件名；每段都净化，绝不产生 .. 或绝对路径。 */
function _ckZipName(it, seq) {
  const clean = (s) => String(s || '')
    .replace(/[\x00-\x1f\x7f]/g, '_')          // 控制字符 / NUL 不进归档路径
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '_').replace(/^\.+/, '_')
    .slice(0, 80).replace(/[. ]+$/g, '_')      // 截断后可能又留下尾部点/空格（Windows 解压会出错）
    || 'x';
  const c = CK_CHAPTERS.find(x => x.key === _ckChapterOf(it._sortWeek)) || CK_CHAPTERS[3];
  const dir = `${String(CK_CHAPTERS.indexOf(c) + 1).padStart(2, '0')}-${clean(c.name)}`;
  const sub = clean(it._weekLabel || it._date || '未标注孕周');
  return `${dir}/${sub}/${String(seq).padStart(3, '0')}-${clean(it.filename || 'file')}`;
}

/** 两种产物共用的轻量预检：只 stat，不读文件内容、不解析 PDF。 */
function _ckPreflight(items) {
  return { totalBytes: _ckBookTotalSize(_ckPrepareSizes(items)) };
}

/**
 * GET /export/checkup-keepsake-pdf —— 孕期纪念册（检查单 + 老版产检照片）
 *   ?check=1 手机端预检：只回报份数 / 章节 / 体积，不生成文件。
 * 旧路由 /export/checkup-reports-pdf 保留，老客户端与既有导出仍然可用。
 */
router.get('/export/checkup-keepsake-pdf', verifyAuth, async (req, res) => {
  try {
    const items = _collectKeepsakeItems();
    const { totalBytes } = _ckPreflight(items);
    if (req.query.check === '1') {
      const g = _ckGroupByChapter(items);
      return res.json({
        code: 0,
        data: {
          count: items.length,
          report_count: items.filter(i => i._source === 'report').length,
          photo_count: items.filter(i => i._source === 'photo').length,
          pdf_count: items.filter(i => i._isPdf).length,
          image_count: items.filter(i => !i._isPdf).length,
          chapters: g.chapters.map(c => ({ key: c.key, name: c.name, count: c.count })),
          total_bytes: totalBytes,
          over_limit: totalBytes > CK_MAX_TOTAL,
        },
        message: 'success',
      });
    }
    if (!items.length) {
      return res.json({ code: 1001, data: null, message: '还没有检查单或产检照片，先去产检页上传几份再做纪念册' });
    }
    if (totalBytes > CK_MAX_TOTAL) {
      return res.json({
        code: 1001, data: null,
        message: `检查单合计约 ${(totalBytes / 1024 / 1024).toFixed(0)} MB，超过单次导出上限，请先下载原始文件包分批保存`,
      });
    }

    const g = _ckGroupByChapter(items);
    const plan = await _ckPlanBook(g.displayItems, { style: 'keepsake', chapters: g.chapters });
    const { buf: baseBuf } = await _buildCheckupBasePdf(g.displayItems, findChineseFont(), plan);
    const { buf, merged, failed, pages } = await _mergeCheckupParts(baseBuf, g.displayItems, plan);

    const filename = `孕程记_孕期纪念册_${config.localToday()}.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition',
      `attachment; filename="pregnancyjournal-keepsake-${config.localToday()}.pdf"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Content-Length', buf.length);
    res.send(buf);
    log.api('孕期纪念册导出', '成功', {
      count: plan.stats.total, photos: plan.stats.photos,
      chapters: g.chapters.length, merged, failed, pages, size: buf.length,
    });
  } catch (error) {
    log.error('孕期纪念册导出', '失败', { error: error.message });
    if (!res.headersSent) res.json({ code: 1001, data: null, message: error.message });
  }
});

/**
 * GET /export/checkup-reports-zip —— 原始文件包
 *
 * 存在意义：PDF 里嵌不进去的老格式（WebP / HEIC / 加密 PDF / 损坏文件）也能原样取出；
 * 这是「旧数据一个都不能丢」的最后一道保险。全程流式只读，不改动任何原文件。
 */
router.get('/export/checkup-reports-zip', verifyAuth, async (req, res) => {
  try {
    const items = _collectKeepsakeItems();
    const { totalBytes } = _ckPreflight(items);
    const readable = items.filter(it => it._originPath);
    const missing = items.filter(it => !it._originPath);
    if (req.query.check === '1') {
      return res.json({
        code: 0,
        data: {
          count: items.length, readable: readable.length, missing: missing.length,
          total_bytes: totalBytes, over_limit: totalBytes > CK_MAX_ZIP_TOTAL,
        },
        message: 'success',
      });
    }
    if (!items.length) {
      return res.json({ code: 1001, data: null, message: '还没有检查单或产检照片可打包' });
    }
    if (totalBytes > CK_MAX_ZIP_TOTAL) {
      return res.json({ code: 1001, data: null, message: `原始文件合计约 ${(totalBytes / 1024 / 1024).toFixed(0)} MB，超过单次打包上限` });
    }
    if (!readable.length) {
      return res.json({ code: 1001, data: null, message: '所有原文件都不在允许目录或已丢失，应用里的记录仍在' });
    }

    const filename = `孕程记_检查单原始文件_${config.localToday()}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition',
      `attachment; filename="pregnancyjournal-checkups-${config.localToday()}.zip"; filename*=UTF-8''${encodeURIComponent(filename)}`);

    const archive = zipArchiver()('zip', { zlib: { level: 6 } });
    archive.on('warning', e => log.warn('原始文件包', `打包警告：${e.message}`));
    archive.on('error', e => {
      log.error('原始文件包', '失败', { error: e.message });
      if (!res.headersSent) res.status(500).json({ code: 1001, data: null, message: e.message });
      else res.destroy(e);
    });
    archive.pipe(res);

    // 清单字段来自老数据（文件名 / 备注可能是导入进来的），制表符与换行会伪造整行，
    // 所以逐格净化；「打包文件」写实际入包的那个，不能让转码副本冒充登记的原件。
    const cell = (s) => String(s == null ? '' : s)
      .replace(/[\r\n\t\\]/g, ' ').replace(/[\x00-\x1f\x7f]/g, '').slice(0, 200);
    const lines = ['序号\t归档路径\t孕周\t日期\t来源表\t登记文件名\t打包文件\t说明'];
    readable.forEach((it, i) => {
      const name = _ckZipName(it, i + 1);
      archive.file(it._originPath, { name });   // 只读：绝不修改 / 移动 / 删除原文件
      const sourceLabel = it._source === 'photo' ? '产检照片(checkup_photo)' : '检查单(checkup_report)';
      const via = it._originIsOriginal ? '原文件' : '转码副本/缩略图';
      lines.push([i + 1, cell(name), cell(it._weekLabel), cell(it._date), sourceLabel,
        cell(it.filename), cell(path.basename(it._originPath)), via].join('\t'));
    });
    if (missing.length) {
      lines.push('');
      lines.push(`以下 ${missing.length} 份记录的原文件未找到或不在允许目录，未打包（应用里的记录仍在）：`);
      for (const it of missing) lines.push(`  ${cell(it.filename) || '(无文件名)'}  ${cell(it.file_path)}`);
    }
    archive.append(Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8'), { name: '清单.txt' });
    await archive.finalize();
    log.api('原始文件包导出', '成功', { count: readable.length, missing: missing.length });
  } catch (error) {
    log.error('原始文件包导出', '失败', { error: error.message });
    if (!res.headersSent) res.json({ code: 1001, data: null, message: error.message });
  }
});

// 导出必须放在文件末尾：本文件有 20 条路由，中途导出虽然在语法上没错
//    （导出的是同一个 router 引用），但会让后来的人在「导出点之后」新增路由时
//    误以为已经接不上，也让「这个模块到底挂了哪些路由」无法一眼看全。
// PDF 排版/文本清洗辅助的只读导出：供回归套件直接做纯函数与产物级断言，不改变路由行为。
router._findChineseFont = findChineseFont;
router._pdfSafeText = pdfSafeText;
router._installPdfTextSanitizer = installPdfTextSanitizer;
router._pdfClipChars = _pdfClipChars;
router._extractTextFromTiptap = extractTextFromTiptap;
router._htmlToPlainText = _htmlToPlainText;
router._diaryRowImageSrcs = _diaryRowImageSrcs;
router._displayBoxOf = _displayBoxOf;
router._buildAlbumPdf = _buildAlbumPdf;
router._buildCheckupBasePdf = _buildCheckupBasePdf;

module.exports = router;

/**
 * 相册缩略图/封面在备份里的归属目录：视频 → media（与视频本体同目录），
 * 其余 → album（与照片本体同目录）。
 * 🔴 2026-12-08 数据层排查：原来无条件放 album，恢复后视频封面被写进 PHOTOS_DIR、
 *    thumbnail_path 也指过去 ⇒ 每做一次「备份→恢复」就重新制造一次路径漂移
 *    （视频在 media/、封面在 photos/，还留下 5 份重复文件）。
 */
function thumbBucketFor(photo) {
  return photo && photo.media_type === 'video' ? 'media' : 'album';
}
// 供套件断言这条分流规则（不改变路由行为）
router._thumbBucketFor = thumbBucketFor;
// 供「定时备份」服务（services/backup-schedule.js）调用：与 POST /backup 共用实现与互斥闸
router.runFullBackup = runFullBackup;
router.runScheduledBackupOnce = runScheduledBackupOnce;
// 供套件直接断言同盘判定 / 落点体检（不改变路由行为）
router._sameStorageSpace = _sameStorageSpace;
router._inspectBackupTarget = inspectBackupTarget;



