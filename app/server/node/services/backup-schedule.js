/**
 * 定时全量备份（2026-12-23 用户反馈：「硬盘搞崩了，修复回来之后 app 运行不起来了，能否出个定时备份功能？」）
 *
 * 【为什么单独做，而不是把现有的「每日自动备份」改一改】
 *   db.js 的 runAutoBackup() 只备 **SQLite 单个库文件**，而且固定写在
 *   `STORAGE_DIR/backups/auto-YYYY-MM-DD.db` —— 与数据库本身在同一个目录、同一块盘。
 *   盘坏 = 数据 + 备份一起没；它挡得住「库写坏了/误删了一行」，挡不住「硬盘崩了」。
 *   要扛硬盘损坏，必须把**完整备份（记录 + 相册/视频 + 检查单原件 + 配置）**定时写到
 *   **另一块存储空间**上的用户目录里。这个服务就是做这件事。
 *
 * 【与手动备份的关系】
 *   备份主体只有一份：routes/export.js 的 runFullBackup()（POST /backup 与这里共用，
 *   同一套落点校验 / 磁盘水位预检 / 建目录失败文案 / 逐表读库 / 文件写入器 / 清单统计）。
 *   本服务只负责：读配置 → 判断「到点了没」→ 调 export 的定时入口 → 记结果 → 按保留份数
 *   清理**自己生成的**旧份。目录名前缀 `backup_sched_`（同样以 backup_ 开头 ⇒ 设置页的
 *   备份列表与「一键恢复」照常认得它；保留策略只认这个前缀 ⇒ 绝不碰手动备份与用户原始备份）。
 *
 * 【调度口径】
 *   · 开关默认关；频率 daily（每天）/ weekly（每周几）/ every_n_days（每 N 天），时间 HH:MM（本地时间）。
 *   · 进程每分钟 tick 一次（`PJ_SCHED_BACKUP_TICK_MS` 可覆盖，0 = 只留手动触发，测试用）。
 *   · 进程在计划时刻没开着（NAS 关机/应用重启）⇒ 当天开机后、只要过了点且今天还没跑过，补跑一次。
 *   · 同一天只尝试一次（失败也不反复重试，次日再试）；但「撞上手动备份/恢复正在跑」不算尝试
 *     （retryLater），下一分钟接着试。
 *   · 到期/失败只写日志与状态，**绝不抛出去影响正常使用**。
 *
 * 【状态与配置】
 *   一个文件 DATA_DIR/backup_schedule.json：{ version, config, state }（先写 tmp 再 rename + 0600）。
 *   它已登记进 export.js 的 WRITABLE_CONFIG_FILES / configSources ⇒ 会进备份、恢复回 DATA_DIR。
 */
'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
const log = require('../logger');

const SCOPE = '定时备份';
const STORE_FILE = 'backup_schedule.json';
const SCHED_PREFIX = 'backup_sched_';
const DEFAULT_TICK_MS = 60 * 1000;
const MAX_KEEP = 10;
const MIN_EVERY_DAYS = 2;
const MAX_EVERY_DAYS = 30;
const FREQUENCIES = ['daily', 'weekly', 'every_n_days'];
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

const DEFAULT_CONFIG = Object.freeze({
  enabled: false,
  frequency: 'daily',
  weekday: 1,          // 1=周一 … 7=周日（ISO 口径；JS 的 getDay() 0=周日 要转）
  every_days: 3,
  time: '03:30',
  dir: '',             // '' = 默认备份落点（与 POST /backup 不传 dir 时同一套候选）
  keep: 3,             // 只保留最近 N 份「定时备份」
});

function storePath() {
  return path.join(config.DATA_DIR || '.', STORE_FILE);
}

function emptyState() {
  return {
    anchor_at: null,          // 启用/改期时刻（ISO）：当天的计划时刻早于它就顺延到下一周期
    last_attempt_day: null,   // 本地日期 YYYY-MM-DD：最后一次尝试（成功或失败）
    last_attempt_at: null,
    last_success_day: null,
    last_success_at: null,
    last_result: null,        // { ok, trigger, code, message, dir, base_dir, rows, files, pruned, at }
    run_count: 0,
  };
}

function emptyStore() {
  return { version: 1, config: { ...DEFAULT_CONFIG }, state: emptyState() };
}

function httpError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** 宽松补齐默认值（读文件用；脏数据不带进调度器） */
function sanitizeConfig(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const keep = Number(r.keep);
  const everyDays = Number(r.every_days);
  const weekday = Number(r.weekday);
  return {
    enabled: r.enabled === true,
    frequency: FREQUENCIES.includes(r.frequency) ? r.frequency : DEFAULT_CONFIG.frequency,
    weekday: Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 ? weekday : DEFAULT_CONFIG.weekday,
    every_days: Number.isInteger(everyDays) && everyDays >= MIN_EVERY_DAYS && everyDays <= MAX_EVERY_DAYS
      ? everyDays : DEFAULT_CONFIG.every_days,
    time: TIME_RE.test(String(r.time || '')) ? String(r.time) : DEFAULT_CONFIG.time,
    dir: typeof r.dir === 'string' ? r.dir.trim() : '',
    keep: Number.isInteger(keep) && keep >= 1 && keep <= MAX_KEEP ? keep : DEFAULT_CONFIG.keep,
  };
}

function sanitizeState(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  const str = (v) => (typeof v === 'string' && v.trim() ? v : null);
  const lr = (r.last_result && typeof r.last_result === 'object') ? {
    ok: r.last_result.ok === true,
    trigger: String(r.last_result.trigger || ''),
    code: Number.isFinite(Number(r.last_result.code)) ? Number(r.last_result.code) : 0,
    message: String(r.last_result.message || '').slice(0, 500),
    dir: typeof r.last_result.dir === 'string' ? r.last_result.dir : '',
    base_dir: typeof r.last_result.base_dir === 'string' ? r.last_result.base_dir : '',
    rows: Number.isFinite(Number(r.last_result.rows)) ? Number(r.last_result.rows) : null,
    files: Number.isFinite(Number(r.last_result.files)) ? Number(r.last_result.files) : null,
    pruned: Number.isFinite(Number(r.last_result.pruned)) ? Math.max(0, Number(r.last_result.pruned)) : 0,
    at: str(r.last_result.at),
  } : null;
  const rc = Number(r.run_count);
  return {
    anchor_at: str(r.anchor_at),
    last_attempt_day: str(r.last_attempt_day),
    last_attempt_at: str(r.last_attempt_at),
    last_success_day: str(r.last_success_day),
    last_success_at: str(r.last_success_at),
    last_result: lr,
    run_count: Number.isFinite(rc) && rc >= 0 ? Math.floor(rc) : 0,
  };
}

/** 读盘（不抛）：文件坏/缺都给默认值 + error 文案；调度 tick 不会因为坏文件抛异常 */
function readStoreLenient() {
  const file = storePath();
  try {
    if (!fs.existsSync(file)) return { store: emptyStore(), error: null };
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return {
      store: { version: 1, config: sanitizeConfig(raw && raw.config), state: sanitizeState(raw && raw.state) },
      error: null,
    };
  } catch (e) {
    return { store: emptyStore(), error: e.message };
  }
}

function writeStore(store) {
  const file = storePath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // 先写临时文件再 rename：NAS 上断电/容器重启不罕见，半截 JSON 会让下次读失败。
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  try { fs.chmodSync(tmp, 0o600); } catch (e) { /* Windows 上静默 */ }
  fs.renameSync(tmp, file);
}

/** 严格校验（PUT 保存用）：任何一项不合法都抛 1003，不静默改成默认值 */
function validateConfigInput(input) {
  const src = (input && typeof input === 'object') ? input : {};
  const errors = [];
  const frequency = String(src.frequency == null ? DEFAULT_CONFIG.frequency : src.frequency);
  if (!FREQUENCIES.includes(frequency)) errors.push('频率只能是：每天 / 每周 / 每 N 天');
  const time = String(src.time == null ? '' : src.time).trim();
  if (!TIME_RE.test(time)) errors.push('时间格式应为 HH:MM（例如 03:30）');
  const rawDir = typeof src.dir === 'string' ? src.dir.trim() : (src.dir == null ? '' : String(src.dir).trim());
  if (rawDir) {
    if (rawDir.length > 500) errors.push('备份目录路径过长');
    else if (!path.isAbsolute(rawDir)) errors.push('备份目录需填写完整路径（从根目录 / 或盘符开始）');
  }
  const keep = src.keep == null ? DEFAULT_CONFIG.keep : Number(src.keep);
  if (!Number.isInteger(keep) || keep < 1 || keep > MAX_KEEP) errors.push(`保留份数需为 1–${MAX_KEEP} 的整数`);
  let weekday = src.weekday == null ? DEFAULT_CONFIG.weekday : Number(src.weekday);
  if (frequency === 'weekly' && (!Number.isInteger(weekday) || weekday < 1 || weekday > 7)) {
    errors.push('每周的星期几需为 1–7（1=周一，7=周日）');
  }
  if (!Number.isInteger(weekday) || weekday < 1 || weekday > 7) weekday = DEFAULT_CONFIG.weekday;
  let everyDays = src.every_days == null ? DEFAULT_CONFIG.every_days : Number(src.every_days);
  if (frequency === 'every_n_days' && (!Number.isInteger(everyDays) || everyDays < MIN_EVERY_DAYS || everyDays > MAX_EVERY_DAYS)) {
    errors.push(`每隔天数需为 ${MIN_EVERY_DAYS}–${MAX_EVERY_DAYS} 的整数`);
  }
  if (!Number.isInteger(everyDays) || everyDays < MIN_EVERY_DAYS || everyDays > MAX_EVERY_DAYS) everyDays = DEFAULT_CONFIG.every_days;
  if (errors.length) {
    const e = httpError(1003, errors[0]);
    e.errors = errors;
    throw e;
  }
  return {
    enabled: src.enabled === true,
    frequency,
    weekday,
    every_days: everyDays,
    time,
    dir: rawDir ? path.resolve(rawDir) : '',
    keep,
  };
}

// ===== 本地日期 / 时间小工具（全部按本地时区，绝不用 toISOString 取日期）=====

function pad2(n) { return String(n).padStart(2, '0'); }

function dateStr(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function isoWeekday(d) {
  const w = d.getDay();
  return w === 0 ? 7 : w;
}

function dayNumber(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / 86400000);
}

function daysBetween(a, b) {
  const na = dayNumber(a);
  const nb = dayNumber(b);
  if (na == null || nb == null) return null;
  return nb - na;
}

function parseHM(time) {
  const m = TIME_RE.exec(String(time || ''));
  if (!m) return { h: 3, m: 30, minutes: 210 };
  return { h: Number(m[1]), m: Number(m[2]), minutes: Number(m[1]) * 60 + Number(m[2]) };
}

function candidateAt(now, hm, offsetDays = 0) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, hm.h, hm.m, 0, 0);
}

function anchorMsOf(state) {
  const t = state && state.anchor_at ? Date.parse(state.anchor_at) : NaN;
  return Number.isFinite(t) ? t : NaN;
}

/**
 * 纯函数：以 now 这一刻看，「该不该现在跑」。
 *   · 关闭 / 今天已经尝试过 / 没到点 ⇒ false
 *   · 今天的计划时刻 <= 启用时刻（当天刚开、点已过）⇒ false（不会一保存就立刻跑）
 *   · daily ⇒ 到点即 true；weekly ⇒ 今天是指定星期几；every_n_days ⇒ 距上次成功（没有则从启用当天算）≥ N 天
 */
function isDue(cfg, state, now = new Date()) {
  if (!cfg || cfg.enabled !== true) return false;
  const today = dateStr(now);
  if (state && state.last_attempt_day === today) return false;
  const hm = parseHM(cfg.time);
  if (now.getHours() * 60 + now.getMinutes() < hm.minutes) return false;
  const am = anchorMsOf(state);
  if (Number.isFinite(am) && candidateAt(now, hm).getTime() <= am) return false;
  if (cfg.frequency === 'weekly') return isoWeekday(now) === cfg.weekday;
  if (cfg.frequency === 'every_n_days') {
    const base = (state && state.last_success_day)
      || (Number.isFinite(am) ? dateStr(new Date(am)) : null);
    if (!base) return true;
    const n = daysBetween(base, today);
    return n != null && n >= cfg.every_days;
  }
  return cfg.frequency === 'daily';
}

/**
 * 纯函数：下次会在什么时候跑（ISO UTC 字符串；关闭/算不出 → null）。
 * 展示用：与 isDue 同一套口径（已到点但还没跑 ⇒ 返回 now，界面会显示「即将执行」）。
 */
function nextRunAt(cfg, state, now = new Date()) {
  if (!cfg || cfg.enabled !== true) return null;
  if (isDue(cfg, state, now)) return now.toISOString();
  const hm = parseHM(cfg.time);
  const am = anchorMsOf(state);
  const baseDay = (state && state.last_success_day)
    || (Number.isFinite(am) ? dateStr(new Date(am)) : null);
  for (let i = 0; i < 400; i += 1) {
    const cand = candidateAt(now, hm, i);
    if (cand.getTime() <= now.getTime()) continue;
    if (Number.isFinite(am) && cand.getTime() <= am) continue;
    const ds = dateStr(cand);
    if (state && state.last_attempt_day === ds) continue;
    if (cfg.frequency === 'weekly') {
      if (isoWeekday(cand) === cfg.weekday) return cand.toISOString();
      continue;
    }
    if (cfg.frequency === 'every_n_days') {
      if (!baseDay) return cand.toISOString();
      const n = daysBetween(baseDay, ds);
      if (n != null && n >= cfg.every_days) return cand.toISOString();
      continue;
    }
    if (cfg.frequency === 'daily') return cand.toISOString();
    return cand.toISOString();
  }
  return null;
}

/** 设置页卡片 / GET 接口用：配置 + 状态 + 下次时间（文件坏时也给默认值 + store_error，界面仍可保存覆盖） */
function getStatus(now = new Date()) {
  const { store, error } = readStoreLenient();
  return {
    config: store.config,
    state: store.state,
    store_error: error || null,
    next_run_at: nextRunAt(store.config, store.state, now),
    due_now: isDue(store.config, store.state, now),
    server_now: now.toISOString(),
  };
}

/**
 * 保存配置（PUT）。只有「启用」或「频率/时间」变化时才重置 anchor：
 * 不然改一下保留份数也会把「每 N 天」的计时重新拨回今天。
 */
function saveConfig(input, now = new Date()) {
  const next = validateConfigInput(input);
  const { store } = readStoreLenient();
  const old = store.config;
  const state = { ...store.state };
  const cadenceChanged = old.frequency !== next.frequency || old.time !== next.time
    || old.weekday !== next.weekday || old.every_days !== next.every_days;
  if (!next.enabled) state.anchor_at = null;
  else if (!old.enabled || cadenceChanged || !state.anchor_at) state.anchor_at = now.toISOString();
  writeStore({ version: 1, config: next, state: sanitizeState(state) });
  log.info(SCOPE, '定时备份配置已保存', {
    enabled: next.enabled, frequency: next.frequency, time: next.time, keep: next.keep, has_dir: !!next.dir,
  });
  return getStatus(now);
}

/** 只改 state（在 await 备份完成后回写；重新读盘合并，避免把期间用户改过的 config 冲掉） */
function updateState(mutator) {
  const { store } = readStoreLenient();
  let nextState;
  try { nextState = mutator({ ...store.state }); } catch (e) { nextState = store.state; }
  try {
    writeStore({ version: 1, config: store.config, state: sanitizeState(nextState) });
  } catch (e) {
    log.warn(SCOPE, `保存定时备份运行状态失败: ${e.message}`);
  }
}

/**
 * 只清理**定时备份自己生成的**旧份：目录名必须以 backup_sched_ 开头。
 * 手动 `backup_*`、用户自己拷进来的备份、备份目录里的任何其它东西一律不碰。
 * 按目录名排序（时间戳 YYYY-MM-DDTHH-mm-ss 可字典序比较，同秒的 -2 后缀排后面 = 更新），
 * 删掉最旧的、超过 keep 份的那部分。删除失败只记 warn 继续删下一份。
 */
function pruneOldScheduled(baseDir, keep) {
  const deleted = [];
  if (!baseDir) return { deleted, kept: 0 };
  const n = Number(keep);
  const keepN = Number.isInteger(n) && n >= 1 && n <= MAX_KEEP ? n : DEFAULT_CONFIG.keep;
  let names = [];
  try {
    names = fs.readdirSync(baseDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && d.name.startsWith(SCHED_PREFIX))
      .map((d) => d.name)
      .sort();
  } catch (e) {
    log.warn(SCOPE, `清理旧定时备份时列目录失败: ${e.message}`);
    return { deleted, kept: 0 };
  }
  const excess = names.length - keepN;
  if (excess <= 0) return { deleted, kept: names.length };
  for (const name of names.slice(0, excess)) {
    try {
      fs.rmSync(path.join(baseDir, name), { recursive: true, force: true });
      deleted.push(name);
    } catch (e) {
      log.warn(SCOPE, `删除旧定时备份失败（跳过）: ${name}`, { error: e.message });
    }
  }
  return { deleted, kept: names.length - deleted.length };
}

/**
 * 真跑一次「定时备份」：调 export 的共用入口 → 记结果 → 按 keep 清理旧份。
 * trigger: 'timer'（到点自动）/ 'manual'（设置页「立即执行一次」）。
 * 永远不 throw：失败写进 state.last_result 并返回 { ok:false, code, message }。
 */
async function execute(trigger = 'timer', now = new Date()) {
  const { store, error } = readStoreLenient();
  if (error) log.warn(SCOPE, `配置读取失败，按默认配置执行: ${error}`);
  const cfg = store.config;
  const day = dateStr(now);
  const iso = now.toISOString();
  try {
    // 懒加载：export.js 是路由文件（启动时由 server.js 加载并挂载），这里不能顶层 require 它，
    // 否则形成「路由 require 服务、服务 require 路由」的循环。
    const exportRoute = require('../routes/export');
    if (!exportRoute || typeof exportRoute.runScheduledBackupOnce !== 'function') {
      throw httpError(1001, '定时备份暂不可用（备份模块未能加载），请查看应用日志');
    }
    const out = await exportRoute.runScheduledBackupOnce(cfg.dir || undefined);
    const backupDir = (out && out.data && out.data.dir) ? out.data.dir : '';
    const baseDir = backupDir ? path.dirname(backupDir) : '';
    const prunedInfo = pruneOldScheduled(baseDir, cfg.keep);
    const filesTotal = out && out.data && out.data.files ? out.data.files.total : null;
    const rows = out && out.data ? out.data.total_rows : null;
    updateState((prev) => ({
      ...prev,
      last_attempt_day: day,
      last_attempt_at: iso,
      last_success_day: day,
      last_success_at: iso,
      run_count: (Number(prev.run_count) || 0) + 1,
      last_result: {
        ok: true, trigger, code: 0, message: out.message || '',
        dir: backupDir, base_dir: baseDir, rows, files: filesTotal,
        pruned: prunedInfo.deleted.length, at: iso,
      },
    }));
    log.api(SCOPE, '定时备份完成', {
      dir: backupDir, rows, files: filesTotal, pruned: prunedInfo.deleted.length, trigger,
    });
    return {
      ok: true, code: 0, data: out.data, message: out.message || '定时备份完成',
      pruned: prunedInfo.deleted, kept: prunedInfo.kept,
    };
  } catch (err) {
    if (err && err.retryLater) {
      // 撞上手动备份/恢复：不算「今天已尝试」，下一分钟再试
      log.warn(SCOPE, `本次跳过（另有任务在进行）: ${err.message}`);
      return { ok: false, retry_later: true, code: err.code || 1001, data: null, message: err.message };
    }
    const code = (err && err.code) || 1001;
    const message = String((err && err.message) || '定时备份失败').slice(0, 500);
    updateState((prev) => ({
      ...prev,
      last_attempt_day: day,
      last_attempt_at: iso,
      last_result: {
        ok: false, trigger, code, message,
        dir: '', base_dir: '', rows: null, files: null, pruned: 0, at: iso,
      },
    }));
    log.warn(SCOPE, `定时备份失败（不影响正常使用）: ${message}`, { trigger, code });
    return { ok: false, code, data: (err && err.data) || null, message };
  }
}

/** 设置页「立即执行一次」：不看时间、不看开关（开关关着也允许试跑一次） */
async function runNow(now = new Date()) {
  return execute('manual', now);
}

let _ticking = false;
let _lastTickErr = '';

/**
 * 调度器的一次 tick（每分钟调用；测试可直接传入固定 now）。
 * 重入闸：上一次还没跑完（完整备份可能要几分钟）直接跳过，绝不并发起第二份。
 */
async function tickScheduledBackup(now = new Date()) {
  if (_ticking) return { ran: false, reason: 'ticking' };
  _ticking = true;
  try {
    const { store, error } = readStoreLenient();
    if (error) {
      if (_lastTickErr !== error) {
        _lastTickErr = error;
        log.warn(SCOPE, `定时备份配置读取失败，已跳过本次检查: ${error}`);
      }
      return { ran: false, reason: 'store_error' };
    }
    _lastTickErr = '';
    if (!isDue(store.config, store.state, now)) return { ran: false, reason: 'not_due' };
    const out = await execute('timer', now);
    return {
      ran: true, ok: out.ok, retry_later: !!out.retry_later,
      code: out.code || 0, message: out.message || '',
    };
  } catch (e) {
    // 到点任务出任何岔子都不许往上抛（定时器回调里的未捕获异常会走 uncaughtException）
    log.warn(SCOPE, `定时备份调度异常（不影响正常使用）: ${e.message}`);
    return { ran: false, reason: 'error', message: e.message };
  } finally {
    _ticking = false;
  }
}

let _timer = null;

/** 启动每分钟 tick（server.js 在 listen 之后调用；`.unref()` 不拖住进程退出） */
function startTimer() {
  if (_timer) return _timer;
  const raw = Number(process.env.PJ_SCHED_BACKUP_TICK_MS);
  const intervalMs = Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_TICK_MS;
  if (!intervalMs) return null; // 0 = 明确关闭自动 tick（只留 HTTP 手动触发；测试用）
  _timer = setInterval(() => {
    tickScheduledBackup().catch((e) => log.warn(SCOPE, `tick 异常: ${e.message}`));
  }, intervalMs);
  if (typeof _timer.unref === 'function') _timer.unref();
  return _timer;
}

function stopTimer() {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
}

module.exports = {
  STORE_FILE,
  SCHED_PREFIX,
  DEFAULT_CONFIG,
  MAX_KEEP,
  storePath,
  readStoreLenient,
  getStatus,
  validateConfigInput,
  saveConfig,
  isDue,
  nextRunAt,
  pruneOldScheduled,
  execute,
  runNow,
  tickScheduledBackup,
  startTimer,
  stopTimer,
  // 供套件直接断言内部口径（不改变运行行为）
  _internal: { dateStr, isoWeekday, daysBetween, parseHM, sanitizeConfig, sanitizeState },
};