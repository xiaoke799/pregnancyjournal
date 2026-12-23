const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const logger = require('../logger');

// 日志接口的访问控制。
//
// ⚠️ 原实现是 `if (!req.ip || req.ip === 'unknown') return true;`——
//    而真实部署下所有请求都从统一网关经 Unix Socket 进来，**根本没有 IP**，
//    于是这条「仅允许本地访问」的判定在线上等于恒真、形同虚设。
//    后来改成「按身份判定」；2026-09-30 上架前加固（B2）再收紧到**管理员**：
//    日志里有请求路径、用户 id、文件路径、日志目录，属**排查线索**而非用户数据，
//    普通账号既不该读、更不该清空。
//
// 判定逻辑统一收在 `middleware/auth.js`，本文件**不再自己写一份**：
//   · `requireAdmin` —— dev 放行 / 网关身份要求 is_admin / 直连本机内网视为可信 / 其余 403
//   · `isDirectLocal` —— 「直连本机内网」的**唯一出处**
// 本文件三条路由（GET /logs、GET /logs/stats、DELETE /logs）**全部**挂 requireAdmin。
// 历史教训：判定写在两处必然漂移 —— 上面那条 `!req.ip ⇒ 放行` 就是例子。
const { requireAdmin } = require('../middleware/auth');

// P3-127：日志读取/清理的输入与文件边界。
//   · lines / level / category / search 只收单值纯文本，数组、对象、控制字符、超长串不再
//     在 readJsonl 里触发 `.toUpperCase is not a function`（旧代码还会把异常当成 RAW 行硬塞回来）；
//   · RAW 行也必须过同一套 level/category/search 过滤，不能靠「不是 JSON」绕过筛选；
//   · listLogFiles 单个坏条目不再让整张文件列表变空；
//   · DELETE /logs 只清轮转历史（app.N.jsonl / error.N.jsonl），不再把刚清空并声称「保持存在」
//     的当前 app.jsonl / error.jsonl 以及同目录非日志文件一起 unlink 掉；
//   · stats 的 levelCounts 用 null-prototype 接收脏 level，`__proto__` / `constructor` 不再钻原型。
const ROTATED_LOG_RE = /^(app|error)\.\d+\.(jsonl|log)$/i;
const DEFAULT_LINES = 200;
const MAX_LINES = 5000;
const BAD_TEXT_GLOBAL_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g;
const FILTER_TEXT_GLOBAL_RE = /[\u0000-\u001f\u007f]/g;

/** 严格解析 lines：只认 1..5000 的纯数字串，非法/小数/科学计数/数组一律回默认 200。 */
function parseLinesParam(raw) {
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw) || raw < 0) return DEFAULT_LINES;
    if (raw < 1) return 1;
    return Math.min(raw, MAX_LINES);
  }
  if (typeof raw !== 'string') return DEFAULT_LINES;
  const s = raw.trim();
  if (!/^\d+$/.test(s)) return DEFAULT_LINES;
  const n = Number(s);
  if (!Number.isFinite(n)) return MAX_LINES;
  if (n < 1) return 1;
  if (n > MAX_LINES) return MAX_LINES;
  return n;
}

/** 过滤参数归一：只收单值字符串，去控制字符、去首尾空白、按码点限长；非法返回 null。 */
function cleanFilterText(raw, { maxLen = 200, upper = false } = {}) {
  if (typeof raw !== 'string') return null;
  let s = raw.replace(FILTER_TEXT_GLOBAL_RE, ' ').trim();
  if (!s) return null;
  const chars = Array.from(s);
  if (chars.length > maxLen) s = chars.slice(0, maxLen).join('');
  return upper ? s.toUpperCase() : s;
}

/** source 只认 app / error / all，其余（含数组/对象）按旧行为回落 app。 */
function parseSource(raw) {
  if (typeof raw !== 'string') return 'app';
  const s = raw.trim().toLowerCase();
  return (s === 'error' || s === 'all') ? s : 'app';
}

/** 读取 JSONL 日志文件末尾 N 行，支持级别/分类过滤 */
function readJsonl(filePath, lineCount, { level, category, search } = {}) {
  const n = parseLinesParam(lineCount);
  const levelFilter = cleanFilterText(level, { maxLen: 20, upper: true });
  const categoryFilter = cleanFilterText(category, { maxLen: 100 });
  const searchFilter = cleanFilterText(search, { maxLen: 200 });

  let content;
  try {
    content = fs.readFileSync(filePath, 'utf-8');
  } catch {
    return [];
  }
  const allLines = content.split(/\r?\n/).filter(Boolean);

  let lines = allLines;

  // 只读取最后 N 行进行过滤（避免大文件全量解析）
  const tailCount = Math.min(Math.max(n, 100), 5000);
  if (lines.length > tailCount) lines = lines.slice(-tailCount);

  const entries = [];
  for (const line of lines) {
    let entry;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        entry = parsed;
      } else {
        // JSON 合法但形状不是对象（null / 数字 / 字符串 / 数组）：按 RAW 行处理
        entry = { ts: '', level: 'RAW', msg: line };
      }
    } catch {
      // 非 JSON 行：按 RAW 行处理，但同样要过过滤条件
      entry = { ts: '', level: 'RAW', msg: line };
    }

    // 级别过滤：缺 level 的脏行不再蒙混过关
    if (levelFilter && String(entry.level || '').toUpperCase() !== levelFilter) continue;
    // 分类过滤：RAW / 缺 cat 的行不匹配任何分类
    if (categoryFilter) {
      const cat = typeof entry.cat === 'string' ? entry.cat.toLowerCase() : '';
      if (!cat || !cat.includes(categoryFilter.toLowerCase())) continue;
    }
    // 关键字搜索：按原始行文本匹配（保持既有搜索范围）
    if (searchFilter && !line.toLowerCase().includes(searchFilter.toLowerCase())) continue;
    entries.push(entry);
  }

  // 返回最后 lineCount 条
  return entries.slice(-n);
}

/** 获取所有可用日志文件列表（单个文件统计失败只跳过它，不拖垮整张表） */
function listLogFiles(logDir = logger.getLogDir()) {
  if (!logDir) return [];
  try {
    if (!fs.existsSync(logDir)) return [];
    const names = fs.readdirSync(logDir)
      .filter(f => f.endsWith('.jsonl') || f.endsWith('.log'));
    const out = [];
    for (const f of names) {
      try {
        const stat = fs.statSync(path.join(logDir, f));
        if (!stat.isFile()) continue;
        out.push({ name: f, size: stat.size, modified: stat.mtime.toISOString() });
      } catch {
        // 文件在 readdir 与 stat 之间被轮转/删除：跳过它
      }
    }
    return out.sort((a, b) => b.modified.localeCompare(a.modified));
  } catch {
    return [];
  }
}

/** 轮转历史日志文件名：app.1.jsonl / error.2.jsonl（以及旧 .log 形态） */
function isRotatedLogFile(name) {
  return typeof name === 'string' && ROTATED_LOG_RE.test(name);
}

/**
 * 清空当前 app/error 日志（保持文件存在），只删除轮转历史文件。
 * 不再对 logDir 里「名字带点」的文件做无差别 unlink。
 */
function clearLogFiles(logPaths, logDir) {
  for (const p of [logPaths && logPaths.app, logPaths && logPaths.error]) {
    if (p && fs.existsSync(p)) {
      // 清空而非删除，保持文件存在
      fs.writeFileSync(p, '');
    }
  }

  let removed = 0;
  if (logDir && fs.existsSync(logDir)) {
    for (const f of fs.readdirSync(logDir)) {
      if (!isRotatedLogFile(f)) continue;
      const full = path.join(logDir, f);
      try {
        const st = fs.lstatSync(full);
        if (st.isFile() || st.isSymbolicLink()) {
          fs.unlinkSync(full);
          removed++;
        }
      } catch {
        // 已被其他进程清理：忽略
      }
    }
  }
  return { removed };
}

/** 统计行列表里的 level 分布；脏 level 归 UNKNOWN，拒绝 __proto__ 等原型键。 */
function summarizeLevels(lines) {
  const counts = Object.create(null);
  for (const line of (Array.isArray(lines) ? lines : [])) {
    if (typeof line !== 'string') continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    let lv = typeof entry.level === 'string' ? entry.level.replace(BAD_TEXT_GLOBAL_RE, ' ').trim() : '';
    lv = Array.from(lv).slice(0, 20).join('');
    if (!lv || lv === '__proto__' || lv === 'constructor' || lv === 'prototype') lv = 'UNKNOWN';
    counts[lv] = (counts[lv] || 0) + 1;
  }
  return { ...counts };
}

// GET /api/v1/logs - 获取日志（管理员；日志属排查线索，见文件顶部说明）
router.get('/logs', requireAdmin, (req, res) => {
  try {
    const q = (req.query && typeof req.query === 'object') ? req.query : {};
    const lineCount = parseLinesParam(q.lines);
    const level = cleanFilterText(q.level, { maxLen: 20, upper: true });
    const category = cleanFilterText(q.category, { maxLen: 100 });
    const search = cleanFilterText(q.search, { maxLen: 200 });
    const source = parseSource(q.source); // app | error | all

    const logPaths = logger.getLogPaths();
    let entries = [];

    if (source === 'error') {
      entries = readJsonl(logPaths.error, lineCount, { level, category, search });
    } else if (source === 'all') {
      // 合并 app + error 日志，按时间排序
      const appEntries = readJsonl(logPaths.app, lineCount, { level, category, search });
      const errEntries = readJsonl(logPaths.error, lineCount, { level, category, search });
      entries = [...appEntries, ...errEntries]
        .sort((a, b) => String(a.ts || '').localeCompare(String(b.ts || '')))
        .slice(-lineCount);
    } else {
      entries = readJsonl(logPaths.app, lineCount, { level, category, search });
    }

    // 同时生成纯文本格式，兼容前端简单展示
    const logText = entries.map(e => {
      const ts = String(e.ts || '').substring(11, 19);
      const lvl = String(e.level || 'INFO').padEnd(5);
      const cat = e.cat || '-';
      const meta = Object.keys(e).filter(k => !['ts', 'level', 'cat', 'msg'].includes(k))
        .map(k => `${k}=${JSON.stringify(e[k])}`).join(' ');
      return `[${ts}] [${lvl}] [${cat}] ${e.msg || ''}${meta ? ' ' + meta : ''}`;
    }).join('\n');

    res.json({
      code: 0,
      data: {
        entries,
        logs: logText,
        count: entries.length,
        filters: { level, category, search, source },
        files: listLogFiles(),
        pid: process.pid,
        uptime: Math.floor(process.uptime()),
        memory: Math.round(process.memoryUsage().rss / 1024 / 1024) + 'MB',
        node_version: process.version,
        logDir: logger.getLogDir(),
      },
      message: 'success'
    });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// DELETE /api/v1/logs - 清空日志（管理员：普通账号不该有能力抹掉排查线索）
router.delete('/logs', requireAdmin, (req, res) => {
  try {
    const { init } = require('../logger');
    init(); // 确保日志目录存在

    const logPaths = logger.getLogPaths();
    clearLogFiles(logPaths, logger.getLogDir());

    logger.info('日志', '日志文件已清空');
    res.json({ code: 0, data: { cleared: true }, message: '日志已清空' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// GET /api/v1/logs/stats - 日志统计信息（管理员；会暴露日志文件路径与体量）
router.get('/logs/stats', requireAdmin, (req, res) => {
  try {
    const logPaths = logger.getLogPaths();
    const stats = { app: null, error: null };

    for (const key of ['app', 'error']) {
      const p = logPaths[key];
      try {
        if (p && fs.existsSync(p)) {
          const stat = fs.statSync(p);
          // 统计各级别数量（只扫描最后500行）
          const content = fs.readFileSync(p, 'utf-8');
          const all = content.split(/\r?\n/).filter(Boolean);
          const levelCounts = summarizeLevels(all.slice(-500));
          stats[key] = {
            size: stat.size,
            modified: stat.mtime.toISOString(),
            lines: all.length,
            levelCounts,
          };
        }
      } catch {
        // 单个日志文件不可读不影响另一份统计
        stats[key] = null;
      }
    }

    res.json({ code: 0, data: stats, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

module.exports = router;
module.exports._readJsonl = readJsonl;
module.exports._parseLines = parseLinesParam;
module.exports._cleanFilterText = cleanFilterText;
module.exports._parseSource = parseSource;
module.exports._listLogFiles = listLogFiles;
module.exports._isRotatedLogFile = isRotatedLogFile;
module.exports._clearLogFiles = clearLogFiles;
module.exports._summarizeLevels = summarizeLevels;