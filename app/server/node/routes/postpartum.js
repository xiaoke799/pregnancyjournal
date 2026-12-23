/**
 * 月子（产后 42 天）：倒计时 + 妈妈每日恢复记录。
 *
 * 设计口径（别在别处再写一套）：
 *  · 分娩日期/方式存在 pregnancy 上（delivery_date / delivery_type）——
 *    一条孕期档案对应一次分娩，不再单开「月子档案」表，避免两份状态漂移。
 *  · 每日恢复记录落 postpartum_record，(pregnancy_id, record_date) 唯一：
 *    同一天再保存是**覆盖**，不是新增。否则倒计时页会出现两条「今天」，
 *    用户改了体重却看到旧值，还以为没保存成功。
 *  · 日期一律走本地日期（config.localToday / config.isValidDate），不碰 UTC。
 *  · 42 天是**日历天**：分娩当天算第 1 天。禁止写未来日期 ——
 *    月子记录是"已经发生的事"，允许写未来只会让倒计时出现幻觉数据。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const logger = require('../logger');
// ⚠️ 写路由必须进队列：这里每条都是「先查重/查旧值 → 再写」的多语句写。
//    两个并发保存撞在一起，查重和插入之间会漏进第二条记录，倒计时页就出现两个「今天」。
const { serialize } = require('../services/write-queue');

const TOTAL_DAYS = 42;

const LOCHIA_AMOUNTS = ['少', '中', '多'];
const LOCHIA_COLORS = ['鲜红', '暗红', '褐色', '淡黄', '白色'];
const BREAST_CONDITIONS = ['正常', '胀痛', '皲裂', '红肿'];
const DELIVERY_TYPES = ['顺产', '剖宫产', '其他'];

/** 可写入的字段（列名白名单）。顺序同时用于 INSERT。 */
const FIELDS = [
  'lochia_amount', 'lochia_color', 'wound_pain', 'breast_condition',
  'body_temperature', 'weight', 'sleep_hours', 'mood', 'note',
];

const NUMERIC_FIELDS = ['wound_pain', 'body_temperature', 'weight', 'sleep_hours', 'mood'];

function fail(res, message) {
  return res.json({ code: 1001, data: null, message });
}

function ok(res, data, message = 'success') {
  return res.json({ code: 0, data, message });
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const NUMBER_RE = /^-?\d+(?:\.\d+)?$/;

/** UTC 日历天差（只按年月日算，绕开时区/夏令时）；非法日期返回 null 不猜。 */
function dayDiff(from, to) {
  if (!config.isValidDate(from) || !config.isValidDate(to)) return null;
  const [y1, m1, d1] = from.split('-').map(Number);
  const [y2, m2, d2] = to.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}

/**
 * 严格数值解析：只接受有限 number 或纯十进制数字字符串。
 * `Number(true) === 1`、`Number('0x5') === 5`、`Number(' ') === 0` 都不该被当成用户填的数字。
 */
function parseStrictNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || !NUMBER_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** pregnancy_id 只接受非空字符串；数组/对象等非法入参不要丢给 db 层再报内部错。 */
function parsePregnancyId(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim();
}

/**
 * 读时归一：老库补出来的列可能是 TEXT（SQLite 按列亲和性存字符串）。
 * 只影响读取出口，不改任何用户数据 —— 与 daily-record 的归一同一口径。
 */
function shape(row) {
  if (!row || typeof row !== 'object') return row;
  for (const f of NUMERIC_FIELDS) {
    if (typeof row[f] === 'string' && row[f].trim() !== '') {
      const n = Number(row[f]);
      if (Number.isFinite(n)) row[f] = n;
    }
  }
  return row;
}

function getPregnancy(pregnancyId) {
  if (typeof pregnancyId !== 'string' || !pregnancyId) return null;
  return db.queryOne('SELECT * FROM pregnancy WHERE id = ?', [pregnancyId]);
}

/** 计算倒计时；delivery_date 缺失或库里是坏日期时返回全 null，不猜。 */
function countdown(pregnancy, today) {
  const out = {
    total_days: TOTAL_DAYS,
    day_index: null,
    days_left: null,
    phase: 'unknown',       // unknown | before | confinement | after
    progress_percent: 0,
  };
  if (!pregnancy || !pregnancy.delivery_date) return out;
  if (!config.isValidDate(pregnancy.delivery_date) || !config.isValidDate(today)) return out;
  const diff = dayDiff(pregnancy.delivery_date, today);
  if (diff === null) return out;
  const idx = diff + 1;
  out.day_index = idx;
  if (idx < 1) {
    out.phase = 'before';
    out.days_left = TOTAL_DAYS;
    return out;
  }
  out.days_left = Math.max(0, TOTAL_DAYS - idx);
  out.phase = idx <= TOTAL_DAYS ? 'confinement' : 'after';
  out.progress_percent = Math.min(100, Math.round((idx / TOTAL_DAYS) * 100));
  return out;
}

/** 单字段校验：返回 { value } 或 { error }。未传（undefined）视为「不改」。 */
function checkField(key, raw) {
  if (raw === null || raw === '') return { value: null };
  switch (key) {
    case 'lochia_amount':
      return LOCHIA_AMOUNTS.includes(raw) ? { value: raw } : { error: `恶露量只能是 ${LOCHIA_AMOUNTS.join('/')}` };
    case 'lochia_color':
      return LOCHIA_COLORS.includes(raw) ? { value: raw } : { error: `恶露颜色只能是 ${LOCHIA_COLORS.join('/')}` };
    case 'breast_condition':
      return BREAST_CONDITIONS.includes(raw) ? { value: raw } : { error: `乳房情况只能是 ${BREAST_CONDITIONS.join('/')}` };
    case 'wound_pain': {
      const n = parseStrictNumber(raw);
      if (n === null || !Number.isInteger(n) || n < 0 || n > 10) return { error: '伤口疼痛应为 0–10 的整数' };
      return { value: n };
    }
    case 'body_temperature': {
      const n = parseStrictNumber(raw);
      if (n === null || n < 30 || n > 45) return { error: '体温应在 30–45 ℃ 之间' };
      return { value: Math.round(n * 10) / 10 };
    }
    case 'weight': {
      const n = parseStrictNumber(raw);
      if (n === null || n < 20 || n > 300) return { error: '体重应在 20–300 kg 之间' };
      return { value: Math.round(n * 10) / 10 };
    }
    case 'sleep_hours': {
      const n = parseStrictNumber(raw);
      if (n === null || n < 0 || n > 24) return { error: '睡眠时长应在 0–24 小时之间' };
      return { value: Math.round(n * 10) / 10 };
    }
    case 'mood': {
      const n = parseStrictNumber(raw);
      if (n === null || !Number.isInteger(n) || n < 1 || n > 5) return { error: '心情应为 1–5 的整数' };
      return { value: n };
    }
    case 'note': {
      if (typeof raw !== 'string') return { error: '备注应为文本' };
      const s = raw.trim();
      if (s.length > 500) return { error: '备注最多 500 字' };
      return { value: s || null };
    }
    default:
      return { error: `未知字段 ${key}` };
  }
}

// ==========================================================================
// 概览：倒计时 + 今天的记录 + 最近记录
// ==========================================================================
router.get('/postpartum/summary', (req, res) => {
  try {
    const pregnancyId = parsePregnancyId(req.query.pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');

    const today = config.localToday();
    const cd = countdown(pregnancy, today);

    const todayRecord = db.queryOne(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy.id, today]
    );
    const recent = db.queryAll(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? ORDER BY record_date DESC LIMIT 7',
      [pregnancy.id]
    ).map(shape);
    const total = db.queryOne(
      'SELECT COUNT(*) AS c FROM postpartum_record WHERE pregnancy_id = ?',
      [pregnancy.id]
    );

    ok(res, {
      pregnancy_id: pregnancy.id,
      baby_name: pregnancy.baby_name || null,
      delivery_date: pregnancy.delivery_date || null,
      delivery_type: pregnancy.delivery_type || null,
      today,
      ...cd,
      today_record: shape(todayRecord || null),
      recent,
      record_count: (total && total.c) || 0,
    });
  } catch (e) {
    logger.error('postpartum', `GET /postpartum/summary error: ${e.message}`);
    fail(res, '获取月子概览失败，请稍后重试');
  }
});

// ==========================================================================
// 分娩信息（月子开始的前提）
// ==========================================================================
router.put('/postpartum/profile', (req, res) => serialize(async () => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const { pregnancy_id, delivery_date, delivery_type } = body;
    const pregnancyId = parsePregnancyId(pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');

    if (delivery_date !== undefined && delivery_date !== null && delivery_date !== '') {
      if (!config.isValidDate(delivery_date)) return fail(res, '分娩日期不合法（应为 YYYY-MM-DD）');
      if (delivery_date > config.localToday()) return fail(res, '分娩日期不能晚于今天');
      // 分娩不可能早于末次月经：LMP 合法时挡掉这种明显矛盾，避免倒计时变成几百天。
      if (config.isValidDate(pregnancy.last_period_date) && delivery_date < pregnancy.last_period_date) {
        return fail(res, `分娩日期不能早于末次月经日期（${pregnancy.last_period_date}）`);
      }
    }
    if (delivery_type !== undefined && delivery_type !== null && delivery_type !== '') {
      if (!DELIVERY_TYPES.includes(delivery_type)) {
        return fail(res, `分娩方式只能是 ${DELIVERY_TYPES.join('/')}`);
      }
    }

    const updates = [];
    const params = [];
    if (delivery_date !== undefined) {
      updates.push('delivery_date = ?');
      params.push(delivery_date || null);
    }
    if (delivery_type !== undefined) {
      updates.push('delivery_type = ?');
      params.push(delivery_type || null);
    }
    if (!updates.length) return fail(res, '没有要更新的字段');

    updates.push("updated_at = datetime('now')");
    params.push(pregnancy.id);
    await db.run(`UPDATE pregnancy SET ${updates.join(', ')} WHERE id = ?`, params);

    const fresh = getPregnancy(pregnancy.id);
    const today = config.localToday();
    ok(res, {
      pregnancy_id: fresh.id,
      delivery_date: fresh.delivery_date || null,
      delivery_type: fresh.delivery_type || null,
      ...countdown(fresh, today),
    });
  } catch (e) {
    logger.error('postpartum', `PUT /postpartum/profile error: ${e.message}`);
    fail(res, '保存分娩信息失败，请稍后重试');
  }
}));

// ==========================================================================
// 记录列表
// ==========================================================================
router.get('/postpartum/records', (req, res) => {
  try {
    const pregnancyId = parsePregnancyId(req.query.pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');

    let limit = Number(req.query.limit || 30);
    if (!Number.isInteger(limit) || limit < 1) limit = 30;
    limit = Math.min(limit, 100);

    const rows = db.queryAll(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? ORDER BY record_date DESC LIMIT ?',
      [pregnancy.id, limit]
    ).map(shape);
    ok(res, rows);
  } catch (e) {
    logger.error('postpartum', `GET /postpartum/records error: ${e.message}`);
    fail(res, '获取月子记录失败，请稍后重试');
  }
});

// ==========================================================================
// 单日记录（月子页补记/修改历史日期时读回）
// ==========================================================================
router.get('/postpartum/records/:record_date', (req, res) => {
  try {
    const pregnancyId = parsePregnancyId(req.query.pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');
    const recordDate = String(req.params.record_date || '');
    if (!DATE_RE.test(recordDate) || !config.isValidDate(recordDate)) {
      return fail(res, '记录日期不合法（应为 YYYY-MM-DD）');
    }
    const row = db.queryOne(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy.id, recordDate]
    );
    // 没记过不是错误：返回 null，让前端展示空表单，而不是弹一个红条
    ok(res, shape(row || null));
  } catch (e) {
    logger.error('postpartum', `GET /postpartum/records/:date error: ${e.message}`);
    fail(res, '获取月子记录失败，请稍后重试');
  }
});

// ==========================================================================
// 写入 / 覆盖某一天
// ==========================================================================
router.put('/postpartum/records/:record_date', (req, res) => serialize(async () => {
  try {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const pregnancyId = parsePregnancyId(body.pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');

    const recordDate = String(req.params.record_date || '');
    if (!DATE_RE.test(recordDate) || !config.isValidDate(recordDate)) {
      return fail(res, '记录日期不合法（应为 YYYY-MM-DD）');
    }
    const today = config.localToday();
    if (recordDate > today) return fail(res, '不能记录未来的日期');
    // 未填分娩日期就写月子记录 = 没有起点的第 N 天，概览只能给 phase=unknown，
    // 这类行永远回到不了正确的倒计时里，属于幻觉数据。UI 用 v-if 挡了入口，
    // 但 API 直连能写 —— 闸门放在后端，前端挡不住的地方由这里兜住。
    if (!pregnancy.delivery_date) return fail(res, '请先填写分娩日期，再记录月子');
    if (!config.isValidDate(pregnancy.delivery_date)) {
      return fail(res, '分娩日期数据异常，请先重新填写分娩信息');
    }
    if (recordDate < pregnancy.delivery_date) {
      return fail(res, `分娩（${pregnancy.delivery_date}）之前的日期不记月子`);
    }

    const values = {};
    for (const key of FIELDS) {
      if (body[key] === undefined) continue;   // 未传 = 不改（支持部分更新）
      const r = checkField(key, body[key]);
      if (r.error) return fail(res, r.error);
      values[key] = r.value;
    }

    const existing = db.queryOne(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy.id, recordDate]
    );

    if (existing) {
      const keys = Object.keys(values);
      if (!keys.length) return ok(res, shape(existing), '没有要更新的字段');
      const sets = keys.map(k => `${k} = ?`).join(', ');
      await db.run(
        `UPDATE postpartum_record SET ${sets}, updated_at = datetime('now') WHERE id = ?`,
        [...keys.map(k => values[k]), existing.id]
      );
      const fresh = db.queryOne('SELECT * FROM postpartum_record WHERE id = ?', [existing.id]);
      return ok(res, shape(fresh));
    }

    // 空对象/只有未知字段时不能插一条全 NULL 的“幽灵记录”，让列表多出一个打不开的日期。
    if (!Object.keys(values).length) return fail(res, '请至少填写一项恢复记录');

    // 新增：没传的字段落 NULL
    const cols = ['id', 'pregnancy_id', 'record_date', ...FIELDS];
    const placeholders = cols.map(() => '?').join(', ');
    const params = [
      db.generateId(), pregnancy.id, recordDate,
      ...FIELDS.map(f => (values[f] === undefined ? null : values[f])),
    ];
    await db.run(`INSERT INTO postpartum_record (${cols.join(', ')}) VALUES (${placeholders})`, params);
    const fresh = db.queryOne(
      'SELECT * FROM postpartum_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy.id, recordDate]
    );
    ok(res, shape(fresh));
  } catch (e) {
    logger.error('postpartum', `PUT /postpartum/records error: ${e.message}`);
    fail(res, '保存月子记录失败，请稍后重试');
  }
}));

// ==========================================================================
// 删除某一天
// ==========================================================================
router.delete('/postpartum/records/:record_date', (req, res) => serialize(async () => {
  try {
    const pregnancyId = parsePregnancyId(req.query.pregnancy_id);
    if (!pregnancyId) return fail(res, '缺少有效的 pregnancy_id');
    const pregnancy = getPregnancy(pregnancyId);
    if (!pregnancy) return fail(res, '孕期档案不存在');
    const recordDate = String(req.params.record_date || '');
    if (!DATE_RE.test(recordDate) || !config.isValidDate(recordDate)) {
      return fail(res, '记录日期不合法（应为 YYYY-MM-DD）');
    }
    const existing = db.queryOne(
      'SELECT id FROM postpartum_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy.id, recordDate]
    );
    if (!existing) return fail(res, '该日期没有记录');
    await db.run('DELETE FROM postpartum_record WHERE id = ?', [existing.id]);
    ok(res, { record_date: recordDate, deleted: true });
  } catch (e) {
    logger.error('postpartum', `DELETE /postpartum/records error: ${e.message}`);
    fail(res, '删除月子记录失败，请稍后重试');
  }
}));

module.exports = router;
module.exports.TOTAL_DAYS = TOTAL_DAYS;