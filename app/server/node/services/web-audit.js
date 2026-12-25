/**
 * Web 访问审计（与 services/device-audit.js 同一套落盘口径）
 *
 * 记录：登录成功/失败、退出、踢出会话、修改密码、开关/模式/公网地址变更、
 * 数据库恢复导致的会话失效等。只记元数据（动作、时间、来源 IP、管理员名、结果/原因代码），
 * **绝不**写密码、Cookie、CSRF、会话哈希或密码哈希。
 *
 * 落盘：`<DATA_DIR>/audit-web-access.log`，0600；单文件 2MB 轮转一份 `.1`。
 * 审计写失败一律只 warn，不影响业务请求。
 */
const fs = require('fs');
const path = require('path');
const config = require('../config');
const log = require('../logger');

const FILE_MODE = 0o600;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FIELD_CHARS = 200;
const BAD_TEXT_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SECRET_KEY = /token|csrf|cookie|pass(word)?|hash|secret|credential|authorization/i;

function _cleanText(v, max = MAX_FIELD_CHARS) {
  return Array.from(String(v).replace(BAD_TEXT_RE, ' ')).slice(0, max).join('').trim();
}

function _file() {
  const dir = config.DATA_DIR || config.STORAGE_DIR || '.';
  return path.join(dir, 'audit-web-access.log');
}

function _rotateIfNeeded(file) {
  try {
    const st = fs.statSync(file);
    if (st.size < MAX_BYTES) return;
    const bak = file + '.1';
    try { fs.unlinkSync(bak); } catch (e) { /* 没有旧档就算了 */ }
    fs.renameSync(file, bak);
  } catch (e) { /* 文件还不存在 / 没权限读：交给 append 去报 */ }
}

function _clean(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return out;
  for (const [k, v] of Object.entries(fields)) {
    if (DANGEROUS_KEYS.has(k) || typeof k !== 'string' || !k || k.length > 64) continue;
    if (v === undefined || v === null || v === '') continue;
    if (SECRET_KEY.test(k)) continue; // 凭据类键无论调用方怎么写都不落盘
    if (typeof v === 'string') out[k] = _cleanText(v);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'bigint') out[k] = _cleanText(v);
  }
  return out;
}

/**
 * @param {string} action login_success | login_fail | login_blocked | logout | kick | revoke_all
 *   | password_set | config_change | enable | disable | listen_fail | restore_invalidate
 * @param {object} fields 只放元数据
 */
function record(action, fields) {
  const row = Object.assign(
    { ts: new Date().toISOString(), action: _cleanText(typeof action === 'string' || typeof action === 'number' ? action : '', 64) || 'unknown' },
    _clean(fields)
  );
  const line = JSON.stringify(row) + '\n';
  const file = _file();
  try {
    _rotateIfNeeded(file);
    if (process.platform === 'win32') {
      fs.appendFileSync(file, line);
    } else {
      fs.appendFileSync(file, line, { mode: FILE_MODE });
      try { fs.chmodSync(file, FILE_MODE); } catch (e) { /* 权限改不动不阻断审计 */ }
    }
  } catch (e) {
    log.warn('审计', `写入 Web 访问审计失败: ${e.message}`);
  }
}

function tail(n = 20) {
  const limit = Number.isInteger(n) ? Math.min(Math.max(n, 1), 200) : 20;
  try {
    const txt = fs.readFileSync(_file(), 'utf8');
    const rows = txt.split('\n').filter(Boolean).slice(-limit);
    return rows.map((s) => {
      try {
        const v = JSON.parse(s);
        return v && typeof v === 'object' && !Array.isArray(v) ? v : { raw: _cleanText(s, 500) };
      } catch (e) {
        return { raw: _cleanText(s, 500) };
      }
    });
  } catch (e) {
    return [];
  }
}

module.exports = { record, tail, MAX_BYTES, FILE_MODE };