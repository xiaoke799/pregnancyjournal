/**
 * 孕程记 - 结构化日志系统
 * 特性：异步批量写入、JSON 格式、级别过滤、文件轮转、分类输出
 */
const fs = require('fs');
const path = require('path');
const { Console } = require('console');

// ============ 配置 ============
const LOG_LEVELS = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, SILENT: 99 };

const CONFIG = {
  level: LOG_LEVELS[(process.env.LOG_LEVEL || 'INFO').toUpperCase()] ?? LOG_LEVELS.INFO,
  maxFileSize: 5 * 1024 * 1024, // 5MB 单文件上限
  maxFiles: 5,                  // 保留历史文件数
  flushInterval: 2000,          // 批量写入间隔(ms)
  enableConsole: true,
  enableFile: true,
};

// P3-127：日志入口的输入与降级边界。
//   · 级别统一大写并只认白名单，脏级别不再走 `level.padEnd` 抛错后把整条日志吞掉；
//   · 分类 / 消息压成单行并限长，避免一条含换行或超长栈的日志把单行 JSONL / 控制台打花；
//   · meta 不允许覆盖 ts/level/cat/msg，也不接受原型链危险键；循环引用时控制台与落盘都不再抛错。
const BAD_TEXT_TEST_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;
const BAD_TEXT_GLOBAL_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]+/g;
const MAX_CATEGORY_LEN = 60;
const MAX_MESSAGE_LEN = 4000;
const MAX_META_KEYS = 50;
const RESERVED_META_KEYS = new Set(['ts', 'level', 'cat', 'msg', '__proto__', 'constructor', 'prototype']);

function normalizeLevel(level) {
  if (typeof level === 'string') {
    const up = level.trim().toUpperCase();
    if (Object.prototype.hasOwnProperty.call(LOG_LEVELS, up)) return up;
  }
  return 'INFO';
}

function cleanLogText(value, maxLen, fallback) {
  let text;
  if (typeof value === 'string') text = value;
  else if (value === undefined || value === null) text = '';
  else if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') text = String(value);
  else {
    try { text = String(value); } catch (_) { text = ''; }
  }
  text = text.replace(BAD_TEXT_GLOBAL_RE, ' ').trim();
  const codepoints = Array.from(text);
  if (codepoints.length > maxLen) text = codepoints.slice(0, maxLen).join('');
  return text || fallback;
}

// ============ 状态 ============
let _logDir = null;
let _appLogPath = null;
let _errorLogPath = null;
let _writeQueue = [];
let _flushTimer = null;
let _writing = false;
let _ready = false;

/**
 * 本地时间的 ISO 风格时间戳（不带时区标记）。
 *
 * ⚠️ 不能用 `new Date().toISOString()`：那是 **UTC**，东八区日志会比实际晚 8 小时
 *    （9:11 的请求记成 1:11），排查问题时完全对不上用户口述的时间。
 *    日志是给人看的，按服务器本地时间记录；需要精确时点再结合 date 命令判断时区。
 */
function localTimestamp(d = new Date()) {
  const date = (d instanceof Date && Number.isFinite(d.getTime())) ? d : new Date();
  d = date;
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`;
}

// ============ 初始化 ============
function init(logDirectory) {
  if (_ready) return;

  // 优先使用传入目录，其次环境变量，最后默认
  _logDir = logDirectory
    || (process.env.TRIM_PKGVAR ? path.join(process.env.TRIM_PKGVAR, 'logs') : null)
    || path.join(process.cwd(), 'data', 'logs');

  try {
    if (!fs.existsSync(_logDir)) fs.mkdirSync(_logDir, { recursive: true });
    // 日志里有业务摘要与文件路径，属于用户隐私：目录只给应用用户进（Linux 生效，Windows 静默）
    try { fs.chmodSync(_logDir, 0o700); } catch (e) { /* ignore */ }
    _appLogPath = path.join(_logDir, 'app.jsonl');
    _errorLogPath = path.join(_logDir, 'error.jsonl');
    _ready = true;
    _startFlushTimer();
  } catch (e) {
    // 文件不可用时仅控制台输出
    _ready = false;
    console.error('[logger] 初始化写入失败:', e.message);
  }
}

function setLogFile(filePath) {
  // 兼容旧调用，推导目录
  if (filePath) {
    init(path.dirname(filePath));
  }
}

// ============ 核心写入 ============
function _startFlushTimer() {
  if (_flushTimer) clearInterval(_flushTimer);
  _flushTimer = setInterval(_flush, CONFIG.flushInterval);
  // 进程退出前确保刷出
  process.on('beforeExit', _flush);
}

function _flush() {
  // ⚠️ 本函数由 setInterval 调用：同步抛出会变成 uncaughtException → process.exit(1)。
  // JSON.stringify 在 meta 含循环引用时会抛，故整体兜底（日志绝不能反噬业务）。
  try {
    if (!_ready || _writing || _writeQueue.length === 0) return;

    _writing = true;
    const batch = _writeQueue.splice(0, _writeQueue.length);

    const appLines = [];
    const errorLines = [];

    for (const entry of batch) {
      let line;
      try {
        line = JSON.stringify(entry) + '\n';
      } catch (e) {
        // entry 的字段名是 cat / msg（旧降级模板写成 category/message，落出来全是 undefined）
        line = JSON.stringify({ ts: entry && entry.ts, level: entry && entry.level, cat: entry && entry.cat, msg: entry && entry.msg }) + '\n';
      }
      appLines.push(line);
      if (LOG_LEVELS[entry.level] >= LOG_LEVELS.ERROR) {
        errorLines.push(line);
      }
    }

    // 异步写入
    const tasks = [];
    if (appLines.length > 0) tasks.push(_appendFile(_appLogPath, appLines.join(''), true));
    if (errorLines.length > 0) tasks.push(_appendFile(_errorLogPath, errorLines.join(''), false));

    Promise.all(tasks).then(() => {
      _writing = false;
    }).catch((e) => {
      _writing = false;
      console.error('[logger] 写入失败:', e.message);
    });
  } catch (e) {
    _writing = false;
    try { console.error('[logger] flush 异常:', e && e.message); } catch (_) { /* ignore */ }
  }
}

function _appendFile(filePath, content, checkRotation) {
  return new Promise((resolve) => {
    const doWrite = () => fs.appendFile(filePath, content, (err) => {
      if (!err) {
        // 日志含用户隐私（健康摘要 / 文件路径）：追加后把权限收紧（首次创建时是 644）。
        // 每次写一次 chmod 是可接受的：写是 2 秒一批，不是每行一次。
        try { fs.chmodSync(filePath, 0o600); } catch (e) { /* ignore */ }
      }
      resolve(); // 静默失败，避免影响业务
    });

    // 写入后检查文件大小，超限时触发轮转
    if (checkRotation) {
      fs.stat(filePath, (err, stat) => {
        if (!err && stat.size > CONFIG.maxFileSize) {
          _rotate(filePath).then(doWrite);
        } else {
          doWrite();
        }
      });
    } else {
      doWrite();
    }
  });
}

function _rotate(filePath) {
  return new Promise((resolve) => {
    const dir = path.dirname(filePath);
    const base = path.basename(filePath, path.extname(filePath));
    const ext = path.extname(filePath);
    const nameAt = (i) => path.join(dir, `${base}.${i}${ext}`);

    // 目标形态：新建空的 app.jsonl，历史保留 app.1 .. app.maxFiles（app.1 最新）。
    // 顺序必须是「先删最旧的，再从后往前挪，最后把当前文件挪成 .1」。
    //
    // 🔴 旧实现（2026-12-07 修）从 i=maxFiles 开始：rename app.5→app.6 之后
    //    `if (i >= maxFiles)` 直接把 app.6 **删掉并 resolve** ⇒
    //    ① 链条第一步就结束，app.jsonl 永远不会被挪走（实测：6MB 仍留在 app.jsonl 上继续追加）；
    //    ② 只删掉了最旧的一份，历史文件越攒越少（实测 5 个变 4 个）。
    //    结果是 `maxFileSize` 这个 5MB 上限**形同虚设**，NAS 上日志无上限增长直到把盘写满。
    const step = (i) => {
      if (i >= 1) {
        // 当前位置没有文件就跳过（ENOENT 无妨），继续往前挪
        return fs.rename(nameAt(i), nameAt(i + 1), () => step(i - 1));
      }
      fs.rename(filePath, nameAt(1), () => resolve());
    };
    // maxFiles 个历史文件是上限：先删掉第 maxFiles 个（最旧），再挪 maxFiles-1 .. 1
    fs.unlink(nameAt(CONFIG.maxFiles), () => step(CONFIG.maxFiles - 1));
  });
}

// ============ 日志记录 API ============
function log(level, category, message, meta) {
  // 日志绝不能反噬业务：任何异常一律吞掉。
  // 历史事故：log.api 方法缺失，在 PDF 导出流的 doc.on('end') 回调里抛出，
  // 触发 uncaughtException → process.exit(1)，导致整个应用白板。
  try {
  const lvl = normalizeLevel(level);
  const levelVal = LOG_LEVELS[lvl];
  if (levelVal < CONFIG.level) return;

  const cat = cleanLogText(category, MAX_CATEGORY_LEN, 'app');
  const msg = cleanLogText(message, MAX_MESSAGE_LEN, '');
  const entry = {
    ts: localTimestamp(),
    level: lvl,
    cat,
    msg,
  };

  // 合并可选元数据（如 reqId、pregnancy_id 等）
  if (meta && typeof meta === 'object' && !Array.isArray(meta)) {
    // 移除undefined值，保留有效字段
    let added = 0;
    for (const [k, v] of Object.entries(meta)) {
      if (added >= MAX_META_KEYS) break;
      if (typeof k !== 'string' || !k || k.length > 64 || BAD_TEXT_TEST_RE.test(k)) continue;
      if (RESERVED_META_KEYS.has(k) || v === undefined) continue;
      entry[k] = v;
      added++;
    }
  }

  // 控制台输出（人类可读）
  if (CONFIG.enableConsole) {
    const ts = entry.ts.substring(11, 19); // HH:MM:SS
    const prefix = `[${ts}] [${lvl.padEnd(5)}] [${cat || '-'}]`;
    let metaText = '';
    if (meta) {
      try { metaText = JSON.stringify(meta); } catch (e) { metaText = '[meta 无法序列化]'; }
    }
    if (lvl === 'ERROR' || lvl === 'WARN') {
      console.error(prefix, msg, metaText);
    } else {
      console.log(prefix, msg, metaText);
    }
  }

  // 写入缓冲
  if (CONFIG.enableFile && _ready) {
    _writeQueue.push(entry);
  }
  } catch (e) {
    try { console.error('[logger] 写日志失败:', e && e.message); } catch (_) { /* 彻底静默 */ }
  }
}

// 便捷方法（兼容旧 API + 新方法）
const logger = {
  init,
  setLogFile,

  debug: (cat, msg, meta) => log('DEBUG', cat, msg, meta),
  info: (cat, msg, meta) => log('INFO', cat, msg, meta),
  warn: (cat, msg, meta) => log('WARN', cat, msg, meta),
  error: (cat, msg, meta) => log('ERROR', cat, msg, meta),

  // 启动/停止（语义化快捷）
  startup: (msg, meta) => log('INFO', '启动', msg, meta),
  shutdown: (msg, meta) => log('INFO', '停止', msg, meta),

  // 请求日志
  request: (reqInfo) => {
    try {
      // reqInfo: { id, method, path, status, ms, userId? }；null/畸形入参也不能把请求日志调用方打挂
      const info = reqInfo && typeof reqInfo === 'object' ? reqInfo : {};
      const status = Number.isFinite(Number(info.status)) ? Number(info.status) : 0;
      const ms = Number.isFinite(Number(info.ms)) ? Number(info.ms) : 0;
      const level = status >= 500 ? 'ERROR' : status >= 400 ? 'WARN' : 'INFO';
      log(level, 'HTTP', `${cleanLogText(info.method, 16, '-')} ${cleanLogText(info.path, 2048, '-')} → ${status} (${ms}ms)`, {
        reqId: info.id,
        status,
        ms,
        userId: info.userId,
      });
    } catch (_) { /* 日志绝不反噬业务 */ }
  },

  // 数据库迁移日志
  migrate: (catOrMsg, msg, meta) => {
    // 兼容两种调用：log.migrate('消息') 与 log.migrate('分类','消息',meta)
    if (msg === undefined) return log('INFO', '迁移', catOrMsg, meta);
    return log('INFO', catOrMsg, msg, meta);
  },

  // 数据库操作日志
  db: (msg, meta) => log('DEBUG', 'DB', msg, meta),

  // API/业务操作日志（导出、备份、恢复等）
  // 兼容 log.api('分类', '消息', meta) 调用；此前该方法缺失，
  // 导致 export.js 中 21 处 log.api(...) 抛 "log.api is not a function"，
  // 备份/导出/恢复全部失败。
  api: (cat, msg, meta) => log('INFO', cat, msg, meta),

  // 获取当前日志目录（供 logs 路由使用）
  getLogDir: () => _logDir,
  getLogPaths: () => ({ app: _appLogPath, error: _errorLogPath }),
  isReady: () => _ready,

  // 手动刷出（用于测试）,
  flush: () => { if (_writeQueue.length > 0) _flush(); },
  // 内部边界 helper（供 verify_config_ops_hardening.js 直接验证）
  _localTimestamp: localTimestamp,
  _normalizeLevel: normalizeLevel,
  _cleanLogText: cleanLogText,
};

module.exports = logger;
