/**
 * 设备动作审计（2026-12-13）
 *
 * 【它回答什么问题】
 * 「昨天凌晨三点，是不是有人用配对码把我手机挤出登录了？」
 * 「这张照片是谁传的？什么时候？多大？」
 * 「通道是我自己开的，还是被人用脚本打开的？」
 *
 * 业务日志（info.log）记的是"发生了什么"，会滚动、会清、混在几千条请求里；
 * 这里只记**设备通道相关的那几件事**，独立文件、只追加，便于事后一眼看完。
 *
 * 【只记元数据】
 * 动作、时间、来源 IP、设备名/ID、字节数、sha256 前 12 位、结果。
 * **不记**令牌、签名密钥、配对码原文、照片内容、日记正文、任何字段级数据。
 * 理由很直接：审计文件会和备份一起离开这台机器，它不应该是第二个泄密点。
 *
 * 【落盘口径】
 * `<DATA_DIR>/audit-device.log`，0600（与 services/data-perms.js 的 0600/0700 口径一致）；
 * 单文件超过 2MB 就轮转成 `.1`（只留一份历史，够回答"最近发生了什么"）。
 * 写失败一律吞掉并 warn：审计不能把业务请求搞挂。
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

function _cleanText(v, max = MAX_FIELD_CHARS) {
  return Array.from(String(v).replace(BAD_TEXT_RE, ' ')).slice(0, max).join('').trim();
}

function _file() {
  const dir = config.DATA_DIR || config.STORAGE_DIR || '.';
  return path.join(dir, 'audit-device.log');
}

function _rotateIfNeeded(file) {
  try {
    const st = fs.statSync(file);
    if (st.size < MAX_BYTES) return;
    const bak = file + '.1';
    try { fs.unlinkSync(bak); } catch (e) { /* 没旧的就算了 */ }
    fs.renameSync(file, bak);
  } catch (e) { /* 文件还不存在 / 没权限读：交给 append 去报 */ }
}

/**
 * 记一条。
 * @param {string} action  pair | revoke | revoke_all | channel_on | channel_off | allow_public | upload | guard_block | token_invalid
 * @param {object} fields  只放元数据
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
      // 首次创建就用 0600，避免"先 0644 后 chmod"之间那一小段可读窗口
      fs.appendFileSync(file, line, { mode: FILE_MODE });
      try { fs.chmodSync(file, FILE_MODE); } catch (e) { /* 权限改不动就别让审计失败 */ }
    }
  } catch (e) {
    log.warn('审计', `写入审计日志失败: ${e.message}`);
  }
}

/** 去掉 undefined/null 之外，也挡掉明显是凭据的键（防手误把 token 传进来） */
const SECRET_KEY = /token|sign_?key|secret|password|code$|authorization|cookie|credential/i;
function _clean(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)) return out;
  for (const [k, v] of Object.entries(fields)) {
    if (DANGEROUS_KEYS.has(k) || typeof k !== 'string' || !k || k.length > 64) continue;
    if (v === undefined || v === null || v === '') continue;
    if (SECRET_KEY.test(k)) continue;   // 凭据类键一律不落盘
    if (typeof v === 'string') out[k] = _cleanText(v);
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
    else if (typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'bigint') out[k] = _cleanText(v);
    // 对象 / 数组 / 函数 / Symbol 不落盘：避免 JSON.stringify 抛错或把整棵树/大对象写进来
  }
  return out;
}

/** 读最近 N 条（网页端「手机客户端」页可以显示，暂时只给接口用） */
function tail(n = 20) {
  const limit = Number.isInteger(n) ? Math.min(Math.max(n, 1), 500) : 20;
  const file = _file();
  try {
    const txt = fs.readFileSync(file, 'utf8');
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