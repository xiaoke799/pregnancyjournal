/**
 * 恢复码：恢复/导入前的「二次确认」，防的是**误点**，不是防人。
 *
 * 为什么不是管理员闸门（2026-12-07 定版）：
 * 家里共用同一个 NAS，谁都不是外人；真正的事故形态是「手滑点了恢复，整库被旧备份盖掉」。
 * 所以把闸门从「身份」换成「口令」——任何账号只要输对恢复码就能恢复，但没人会手滑输对。
 *
 * 存的是 `sha256(salt + code)`，不存明文：`app_config` 会随备份一起被导出，
 *   明文口令跟着备份包流出去，等于把「确认」变成「自动通过」。
 *   盐是固定串（不是密钥）：这里防的是「读备份包直接看到码」，不是防离线爆破。
 *
 * fail-closed：**没设过恢复码就一律不许恢复**。否则「还没设码」会变成最容易被误触的窗口期。
 *
 * 忘了码怎么办（2026-12-07 补）：fail-closed 的代价是「忘了就永远恢复不了」，所以留了一个
 *   `clearCode()` —— 只由管理员从设置页触发（`POST /restore-code/reset`），清空后回到
 *   「没设码」状态：**仍然不能直接恢复**，得先重设一个码。这样既解开了死锁，又没把闸门拆掉。
 *
 * 连续输错就暂停（同一 uid 连错 5 次 → 60 秒）：防的是「家人之间互相试」和脚本瞎撞，
 *   不是防离线爆破（码本身不短于 4 位、盐是公开的，这里不做密码学级防护）。
 *   计数放内存：重启清零可以接受 —— 它是限速，不是账本。
 *
 * P3-124 边界加固：
 *   · normalize 只接受字符串/有限数字；对象/数组/布尔/符号不再被 String() 变成 `[object Object]` 等
 *     假恢复码（旧实现下 `verify({})` 会把 `[object object]` 当有效输入参与计数）；
 *   · 失败计数 Map 有上限（500）：旧实现任意 uid（对象也会被 String 成同一个 key）都能无限塞桶；
 *     lockLeft 改成只读查询，不再为未知 uid 创建空桶；
 *   · setCode 自己先 validate，非法码不会落成哈希（防绕过路由直接调用写入空码）；
 *   · setCodeHash / reapplyAfterRestore 只接受 64 位 sha256 hex，损坏快照一律不装回闸门。
 */
const crypto = require('crypto');
const db = require('../db');
const log = require('../logger');

const KEY = 'restore_code_hash';
const SALT = 'pregnancyjournal:restore:';
const MAX_FAILS = 5;
const LOCK_MS = 60 * 1000;
const MAX_TRACKED = 500;
const MAX_UID_CHARS = 128;
const BAD_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const HASH_RE = /^[0-9a-f]{64}$/;

/** uid → { n: 连续失败次数, until: 解禁时间戳 } */
const fails = new Map();

function _uidKey(uid) {
  if (uid === null || uid === undefined || uid === '') return 'anon';
  if (typeof uid !== 'string' && typeof uid !== 'number') return 'anon';
  if (typeof uid === 'number' && !Number.isFinite(uid)) return 'anon';
  const s = String(uid).replace(BAD_TEXT, '').trim().slice(0, MAX_UID_CHARS);
  return s || 'anon';
}

function _pruneBuckets(now) {
  for (const [k, b] of fails) {
    if (b && b.n === 0 && b.until <= now) fails.delete(k);
  }
}

function bucket(uid) {
  const key = _uidKey(uid);
  let b = fails.get(key);
  if (!b) {
    if (fails.size >= MAX_TRACKED) _pruneBuckets(Date.now());
    if (fails.size >= MAX_TRACKED) {
      const oldest = fails.keys().next().value;
      if (oldest !== undefined) fails.delete(oldest);
    }
    b = { n: 0, until: 0 };
    fails.set(key, b);
  }
  return b;
}

/** 剩余锁定毫秒数（0 = 没锁）；只读查询，不为未知 uid 建桶 */
function lockLeft(uid) {
  const b = fails.get(_uidKey(uid));
  if (!b) return 0;
  const until = Number.isFinite(b.until) ? b.until : 0;
  return Math.max(0, until - Date.now());
}

/** 只留字母数字，去空格：用户抄码时容易多打空格、大小写混着写 */
function normalize(code) {
  if (typeof code === 'number') {
    if (!Number.isFinite(code)) return '';
    code = String(code);
  }
  if (typeof code !== 'string') return '';
  return code.replace(/\s+/g, '').toLowerCase().slice(0, 64);
}

function digest(code) {
  return crypto.createHash('sha256').update(SALT + normalize(code)).digest('hex');
}

/** 码的格式：4–20 位，只允许字母数字（含中文/符号会让「抄错」和「看起来对」都变多） */
function validate(code) {
  if (typeof code !== 'string' && !(typeof code === 'number' && Number.isFinite(code))) {
    return '恢复码只能用字母和数字';
  }
  const c = normalize(code);
  if (c.length < 4) return '恢复码至少 4 位';
  if (c.length > 20) return '恢复码最多 20 位';
  if (!/^[a-z0-9]+$/.test(c)) return '恢复码只能用字母和数字';
  return null;
}

async function getHash() {
  const row = await db.queryOne('SELECT value FROM app_config WHERE key = ?', [KEY]);
  return row && typeof row.value === 'string' && row.value ? row.value : null;
}

async function hasCode() {
  return !!(await getHash());
}

/** 写入/重置（调用方负责先校验旧码；这里只管落库，且必须走 serialize） */
async function setCode(code) {
  const err = validate(code);
  if (err) throw Object.assign(new Error(err), { code: 'ERESTORECODE' });
  const value = digest(code);
  await setCodeHash(value);
}

/** 校验：没设码 → false（配合 status 里的 has_code 给出「先设码」的提示） */
async function verify(code) {
  const hash = await getHash();
  if (!hash) return false;
  if (!HASH_RE.test(hash)) return false;
  const normalized = normalize(code);
  if (!normalized) return false;
  const input = digest(normalized);
  // 定长比较，避免拿耗时当旁路（这里不是高敏场景，但白送的成本没必要省）
  try {
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(input, 'hex'));
  } catch {
    return false;
  }
}

/** 清空恢复码（忘记时由管理员触发）：回到「没设码」= 仍然不能恢复，必须重设 */
async function clearCode() {
  await db.run('DELETE FROM app_config WHERE key = ?', [KEY]);
  fails.clear();
}

/**
 * 恢复前的快照 + 恢复后的回写（2026-12-11 审计 P2-5）。
 *
 * 问题：恢复会把 `app_config` **整表**回滚到备份里那份，于是恢复码哈希也退回去了 ——
 *   用户「设码之后」做的那份备份被恢复时，码会变成更早的码（或者干脆变回「没设码」）。
 *   两种结果都很糟：前者是「我输的是现在的码，它说不对」；后者是 fail-closed 的闸门
 *   变成「必须先重设一个码」，而用户以为自己的码还好使。
 *
 * 语义：**恢复码属于这台机器，不属于备份。** 恢复前是什么，恢复后就还是什么 ——
 *   备份里那个哈希一律丢弃（当前机器没设码，就保持没设码）。
 */
async function snapshotForRestore() {
  const row = await db.queryOne('SELECT value FROM app_config WHERE key = ?', [KEY]);
  return row && typeof row.value === 'string' && HASH_RE.test(row.value) ? row.value : null;
}

async function reapplyAfterRestore(snapValue) {
  if (typeof snapValue === 'string' && HASH_RE.test(snapValue)) {
    await setCodeHash(snapValue);
  } else {
    // 备份里带着码、本机本来没设：不能凭空装上一个「谁也不知道的码」；
    // 快照损坏（不是 64 位 hex）也按没设码处理，绝不把坏值写回闸门。
    await db.run('DELETE FROM app_config WHERE key = ?', [KEY]);
  }
}

/** 直接写哈希（不经过 digest），回写快照用；只接受 64 位 sha256 hex */
async function setCodeHash(value) {
  if (typeof value !== 'string' || !HASH_RE.test(value)) {
    throw Object.assign(new Error('恢复码哈希格式无效'), { code: 'ERESTORECODE' });
  }
  const existing = await db.queryOne('SELECT id FROM app_config WHERE key = ?', [KEY]);
  if (existing) {
    await db.run('UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [value, existing.id]);
  } else {
    await db.run(
      'INSERT INTO app_config (id, key, value, created_at, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [db.generateId(), KEY, value]
    );
  }
}

/**
 * 路由里统一用这一句：把「没设码 / 码不对 / 格式不对 / 连错被暂停」合成一条可读的 403。
 * 返回 null 表示通过。`uid` 用来记连续失败次数（不传就记在公共桶上）。
 *
 * 🔴 读配置失败也必须算「不通过」（fail-closed）：数据库没就绪时如果放行，
 *    等于在最早的那几秒里把闸门拆了；宁可恢复不了，也不能误恢复。
 */
async function checkOrMessage(code, uid) {
  try {
    if (!(await hasCode())) return '还没有设置恢复码：请先到「设置 → 数据备份与恢复 → 恢复码」设置一个，再来恢复';
    const left = lockLeft(uid);
    if (left > 0) {
      return `恢复码连续输错 ${MAX_FAILS} 次，已暂停 ${Math.ceil(left / 1000)} 秒（没有改动任何数据）`;
    }
    const normalizedInput = normalize(code);
    if (!normalizedInput) return '请输入恢复码';
    if (!(await verify(code))) {
      const b = bucket(uid);
      b.n += 1;
      if (b.n >= MAX_FAILS) {
        b.n = 0;
        b.until = Date.now() + LOCK_MS;
        log.warn('恢复码', '连续输错达到上限，暂停 60 秒', { uid: _uidKey(uid) });
        return `恢复码不对，且已连续输错 ${MAX_FAILS} 次：暂停 60 秒（没有改动任何数据）`;
      }
      return `恢复码不对，已取消恢复（没有改动任何数据，还可试 ${MAX_FAILS - b.n} 次）`;
    }
    // 对了一次就把连错计数清掉：家人偶尔手滑不该攒着
    const b = bucket(uid);
    b.n = 0;
    b.until = 0;
    return null;
  } catch (e) {
    // 🔴 异常详情只进日志，不回给前端：`e.message` 里可能是库路径、SQL 语句
    //    （dev 模式没有 server.js 那层脱敏），而且对用户也毫无可操作性 ——
    //    他能做的只有「再试一次 / 看日志」，一句通用话就够。
    log.error('恢复码', '校验时发生异常（已按不通过处理）', { error: e && e.message });
    return '恢复码校验失败，已取消恢复（没有改动任何数据）。如持续出现，请查看应用日志';
  }
}

module.exports = {
  hasCode, setCode, clearCode, verify, validate, checkOrMessage, normalize,
  snapshotForRestore, reapplyAfterRestore, setCodeHash,
  MAX_FAILS, LOCK_MS, MAX_TRACKED,
  _uidKey, _bucketCount: () => fails.size,
};