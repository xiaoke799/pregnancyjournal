/**
 * 用药 / 营养补充「医嘱计划」+ 每日打卡。
 *
 * 数据落点：dose_plan（方案，一次配置）+ dose_checkin（按天打卡，plan_id + date 唯一）。
 * 「今天该不该吃」的判定全部交给 services/dose-plan-service.js —— 本文件不做第二套规则。
 */
const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const dosePlan = require('../services/dose-plan-service');
// 🔴 事务与 commit/rollback 必须在同一个队列任务里（见 write-queue.js）：
// await db.run 会让出 microtask，并发请求进来时 beginTransaction 直接抛错，
// 外层 catch 的 rollback 会把前一个请求未提交的事务一起回滚。
const { serialize } = require('../services/write-queue');

const KINDS = ['medication', 'supplement'];
const FREQS = ['daily', 'interval2', 'weekdays'];

function fail(res, message) {
  return res.json({ code: 1001, data: null, message });
}

function ok(res, data, message = '成功') {
  return res.json({ code: 0, data, message });
}

/** 日期参数：留空 = 今天；传了就必须是真实存在的 YYYY-MM-DD（不能把 2026-02-30 静默当今天）。 */
function resolveDateParam(v) {
  if (v === undefined || v === null || v === '') return { value: config.localToday() };
  if (typeof v !== 'string') return { error: 'date 格式应为 YYYY-MM-DD' };
  const s = v.trim();
  if (!config.isValidDate(s)) return { error: 'date 格式应为 YYYY-MM-DD' };
  return { value: s };
}

function normDate(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v !== 'string') return undefined;
  const s = v.trim();
  return config.isValidDate(s) ? s : undefined;      // undefined = 传了但格式不对
}

function normInt(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 45 ? n : undefined;
}

function normReminderTimes(v) {
  const raw = dosePlan.toPlainArray(v);
  if (raw === null) return { error: '提醒时间格式不对（应为 HH:mm）' };
  // 只要有一个非法项就拒绝，不能静默丢掉它（用户以为 08:00 和 12:00 都设了，实际只存了一个）
  for (const item of raw) {
    if (typeof item !== 'string' || !dosePlan.isValidTimeStr(item)) {
      return { error: '提醒时间格式不对（应为 HH:mm）' };
    }
  }
  const times = Array.from(new Set(raw.map((t) => t.trim()))).sort();
  if (times.length > 6) return { error: '提醒时间点最多 6 个' };
  return { value: JSON.stringify(times.length ? times : dosePlan.DEFAULT_TIMES) };
}

function normWeekdays(v) {
  const raw = dosePlan.toPlainArray(v);
  if (raw === null) return { error: 'weekdays 应为 1~7 的整数数组' };
  const parsed = raw.map((item) => dosePlan.parseWeekday(item));
  if (parsed.some((n) => n === null)) return { error: 'weekdays 只能包含 1~7 的整数' };
  const days = Array.from(new Set(parsed)).sort((a, b) => a - b);
  return { value: JSON.stringify(days) };
}

function normEnabled(v) {
  if (v === true || v === 1 || v === '1') return 1;
  if (v === false || v === 0 || v === '0') return 0;
  return undefined;
}

/** 校验并归一化方案入参；返回 { values } 或 { error } */
function normalizePlanBody(body, { partial = false } = {}) {
  const b = body || {};
  const out = {};

  if (!partial || b.kind !== undefined) {
    const kind = partial ? b.kind : (b.kind || 'medication');
    if (!KINDS.includes(kind)) return { error: 'kind 只能是 medication 或 supplement' };
    out.kind = kind;
  }
  if (!partial || b.name !== undefined) {
    const name = String(b.name || '').trim();
    if (!name) return { error: '缺少名称' };
    if (name.length > 40) return { error: '名称过长（最多 40 字）' };
    out.name = name;
  }
  if (b.dosage !== undefined) out.dosage = String(b.dosage || '').trim().slice(0, 40);

  if (b.reminder_times !== undefined) {
    const r = normReminderTimes(b.reminder_times);
    if (r.error) return { error: r.error };
    out.reminder_times = r.value;
  }
  if (b.frequency !== undefined) {
    if (!FREQS.includes(b.frequency)) return { error: 'frequency 只能是 daily / interval2 / weekdays' };
    out.frequency = b.frequency;
  }
  if (b.weekdays !== undefined) {
    const r = normWeekdays(b.weekdays);
    if (r.error) return { error: r.error };
    out.weekdays = r.value;
  }
  for (const k of ['start_date', 'end_date']) {
    if (b[k] !== undefined) {
      const d = normDate(b[k]);
      if (d === undefined) return { error: `${k} 格式应为 YYYY-MM-DD` };
      out[k] = d;
    }
  }
  for (const k of ['start_week', 'end_week']) {
    if (b[k] !== undefined) {
      const n = normInt(b[k]);
      if (n === undefined) return { error: `${k} 应为 0~45 的整数` };
      out[k] = n;
    }
  }
  if (out.start_date && out.end_date && out.start_date > out.end_date) {
    return { error: '开始日期不能晚于结束日期' };
  }
  if (out.start_week != null && out.end_week != null && out.start_week > out.end_week) {
    return { error: '开始孕周不能大于结束孕周' };
  }
  if (b.note !== undefined) out.note = String(b.note || '').trim().slice(0, 120);
  if (b.is_enabled !== undefined) {
    const flag = normEnabled(b.is_enabled);
    if (flag === undefined) return { error: 'is_enabled 只能是 0 或 1' };
    out.is_enabled = flag;
  }
  if (b.sort_order !== undefined) {
    const n = Number(b.sort_order);
    out.sort_order = Number.isInteger(n) ? n : 0;
  }
  return { values: out };
}

// ============ 方案 ============
router.get('/dose-plans', async (req, res) => {
  try {
    const { pregnancy_id } = req.query;
    if (!pregnancy_id) return fail(res, '缺少pregnancy_id参数');
    const list = db.queryAll(
      'SELECT * FROM dose_plan WHERE pregnancy_id = ? ORDER BY sort_order ASC, created_at ASC',
      [pregnancy_id]
    );
    return ok(res, list.map((p) => ({
      ...p,
      reminder_times: dosePlan.planTimes(p),
      weekdays: dosePlan.normalizeWeekdayList(p.weekdays),
    })));
  } catch (error) {
    return fail(res, error.message);
  }
});

router.post('/dose-plans', (req, res) => serialize(async () => {
  try {
    const { pregnancy_id } = req.body || {};
    if (!pregnancy_id) return fail(res, '缺少必要参数pregnancy_id');
    const { values, error } = normalizePlanBody(req.body);
    if (error) return fail(res, error);

    // ⚠️「隔天」必须有明确的锚点日，否则不能用 created_at 兜底：
    //    SQLite 的 CURRENT_TIMESTAMP 是 **UTC**，而今天用的是 config.localToday()（本地）。
    //    UTC+8 在 00:00~08:00 建的隔天方案会被算成「昨天建」⇒ 今天变成不吃的那天，
    //    等于第一天就被跳过。这里显式钉一个本地起始日。
    if ((values.frequency || 'daily') === 'interval2' && !values.start_date) {
      values.start_date = config.localToday();
    }
    // 自动补的锚点也可能晚于用户填的结束日期（例如结束日期填了昨天）——补完再校验一次
    if (values.start_date && values.end_date && values.start_date > values.end_date) {
      return fail(res, '开始日期不能晚于结束日期');
    }
    // ⚠️「每周指定」一个都不勾 = 服务层不过滤 = 每天都提醒（上线前检查 #5）
    if (values.frequency === 'weekdays' && !dosePlan.safeJsonArray(values.weekdays).length) {
      return fail(res, '每周指定至少要勾一天');
    }

    const id = db.generateId();
    const cols = ['id', 'pregnancy_id', ...Object.keys(values)];
    const marks = cols.map(() => '?').join(', ');
    const args = [id, pregnancy_id, ...Object.values(values)];
    db.beginTransaction();
    await db.run(
      `INSERT INTO dose_plan (${cols.join(', ')}, created_at, updated_at) VALUES (${marks}, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      args
    );
    db.commitTransaction();
    return ok(res, { id }, '创建成功');
  } catch (error) {
    // 孤儿 pregnancy_id 的外键错误保持原样抛给 server.js 脱敏中间件（t13_error_sanitize 依赖此探针）
    db.rollbackTransaction();
    return fail(res, error.message);
  }
}));

router.put('/dose-plans/:id', (req, res) => serialize(async () => {
  try {
    const { id } = req.params;
    const existing = await db.queryOne('SELECT * FROM dose_plan WHERE id = ?', [id]);
    if (!existing) return fail(res, '方案不存在');

    const { values, error } = normalizePlanBody(req.body, { partial: true });
    if (error) return fail(res, error);
    // 先挡「没有任何字段」：否则下面给隔天方案自动补锚时，空 PUT 会偷偷改掉 start_date
    if (!Object.keys(values).length) return fail(res, '没有需要更新的字段');

    // ⚠️「隔天」锚点（上线前检查 #4）：POST 会钉 start_date，PUT 曾漏掉 ——
    //    前端每次保存都带 start_date（可能为 null），PUT 原样写库后服务层以
    //    「查询日」为锚，差值恒为 0 ⇒ 隔天方案变成每天都提醒。
    //    这里按「改后频率」补锚：沿用旧锚，旧记录没有锚就钉今天。
    const effFreq = values.frequency !== undefined ? values.frequency : existing.frequency;
    // 注意条件用 falsy：前端保存时显式传 start_date: null，normDate 会原样放行 null
    if (effFreq === 'interval2' && !values.start_date) {
      values.start_date = existing.start_date || config.localToday();
    }
    // 部分更新也要把「本次改的值」和「旧的另一半」合起来校验，不能让区间翻转落库
    if (values.start_date !== undefined || values.end_date !== undefined) {
      const start = values.start_date !== undefined ? values.start_date : existing.start_date;
      const end = values.end_date !== undefined ? values.end_date : existing.end_date;
      if (start && end && String(start).slice(0, 10) > String(end).slice(0, 10)) {
        return fail(res, '开始日期不能晚于结束日期');
      }
    }
    if (values.start_week !== undefined || values.end_week !== undefined) {
      const startW = values.start_week !== undefined ? values.start_week : existing.start_week;
      const endW = values.end_week !== undefined ? values.end_week : existing.end_week;
      if (startW !== null && startW !== undefined && startW !== ''
        && endW !== null && endW !== undefined && endW !== ''
        && Number.isFinite(Number(startW)) && Number.isFinite(Number(endW))
        && Number(startW) > Number(endW)) {
        return fail(res, '开始孕周不能大于结束孕周');
      }
    }
    // ⚠️「每周指定」一个都不勾 = 每天都提醒（上线前检查 #5）。
    //    PUT 是部分更新：本次没传 weekdays 就看旧值，改后仍为空则拒绝。
    if (effFreq === 'weekdays') {
      const effWeekdays = values.weekdays !== undefined
        ? dosePlan.safeJsonArray(values.weekdays)
        : dosePlan.safeJsonArray(existing.weekdays);
      if (!effWeekdays.length) return fail(res, '每周指定至少要勾一天');
    }

    const keys = Object.keys(values);
    const updates = keys.map((k) => `${k} = ?`);
    db.beginTransaction();
    await db.run(
      `UPDATE dose_plan SET ${updates.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [...keys.map((k) => values[k]), id]
    );
    db.commitTransaction();
    return ok(res, { id }, '更新成功');
  } catch (error) {
    db.rollbackTransaction();
    return fail(res, error.message);
  }
}));

router.delete('/dose-plans/:id', (req, res) => serialize(async () => {
  try {
    const { id } = req.params;
    const existing = await db.queryOne('SELECT id FROM dose_plan WHERE id = ?', [id]);
    if (!existing) return fail(res, '方案不存在');

    // ⚠️ 打卡记录显式删：PRAGMA foreign_keys 在 db.export() 之后会被重置，
    //    不能指望 ON DELETE CASCADE 一定生效（历史踩过）。
    db.beginTransaction();
    await db.run('DELETE FROM dose_checkin WHERE plan_id = ?', [id]);
    await db.run('DELETE FROM dose_plan WHERE id = ?', [id]);
    db.commitTransaction();
    return ok(res, { id }, '删除成功');
  } catch (error) {
    db.rollbackTransaction();
    return fail(res, error.message);
  }
}));

// ============ 今日待办 ============
router.get('/dose-today', async (req, res) => {
  try {
    const { pregnancy_id, date } = req.query;
    if (!pregnancy_id) return fail(res, '缺少pregnancy_id参数');
    const dateParam = resolveDateParam(date);
    if (dateParam.error) return fail(res, dateParam.error);
    const d = dateParam.value;
    const items = dosePlan.buildTodayList(pregnancy_id, d);
    return ok(res, {
      date: d,
      items,
      total: items.length,
      taken: items.filter((i) => i.taken).length,
    });
  } catch (error) {
    return fail(res, error.message);
  }
});

// ============ 打卡 / 撤销 ============
router.post('/dose-checkins', (req, res) => serialize(async () => {
  try {
    const { pregnancy_id, plan_id, date } = req.body || {};
    if (!pregnancy_id || !plan_id) return fail(res, '缺少必要参数pregnancy_id或plan_id');
    const dateParam = resolveDateParam(date);
    if (dateParam.error) return fail(res, dateParam.error);
    const d = dateParam.value;

    const plan = await db.queryOne('SELECT * FROM dose_plan WHERE id = ? AND pregnancy_id = ?', [plan_id, pregnancy_id]);
    if (!plan) return fail(res, '方案不存在');
    // 只有「当天按医嘱该服」的方案才允许打卡；停用/超出起止范围/非指定星期一律拒绝
    if (!dosePlan.isPlanDueOn(plan, d, dosePlan.gestationalWeekOn(pregnancy_id, d))) {
      return fail(res, '该方案当天不在服药计划内');
    }

    // 读放在事务之外（与 habit-checkin / supplement-checkin 同一口径）
    const existing = await db.queryOne(
      'SELECT id FROM dose_checkin WHERE plan_id = ? AND date = ?',
      [plan_id, d]
    );
    if (existing) {
      return ok(
        res,
        { id: existing.id, duplicated: true },
        d === config.localToday() ? '今天已经打过卡了' : '该日期已经打过卡了'
      );
    }

    const id = db.generateId();
    db.beginTransaction();
    await db.run(
      'INSERT INTO dose_checkin (id, pregnancy_id, plan_id, date, taken_at, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [id, pregnancy_id, plan_id, d]
    );
    db.commitTransaction();
    return ok(res, { id }, '打卡成功');
  } catch (error) {
    db.rollbackTransaction();
    return fail(res, error.message);
  }
}));

router.delete('/dose-checkins', (req, res) => serialize(async () => {
  try {
    const { plan_id, date } = req.query;
    if (!plan_id) return fail(res, '缺少plan_id参数');
    const dateParam = resolveDateParam(date);
    if (dateParam.error) return fail(res, dateParam.error);
    const d = dateParam.value;
    const plan = await db.queryOne('SELECT id FROM dose_plan WHERE id = ?', [plan_id]);
    if (!plan) return fail(res, '方案不存在');
    db.beginTransaction();
    await db.run('DELETE FROM dose_checkin WHERE plan_id = ? AND date = ?', [plan_id, d]);
    db.commitTransaction();
    return ok(res, { plan_id, date: d }, '已撤销');
  } catch (error) {
    db.rollbackTransaction();
    return fail(res, error.message);
  }
}));

module.exports = router;