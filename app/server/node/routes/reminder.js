const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../logger');
const config = require('../config');
const rules = require('../services/reminder-rules');

// 提醒接口的统一失败出口：细节只进日志，固定中文回给前端（不吐 SQLite / 路径原文）。
function fail(res, action, e) {
  logger.error('reminder', `${action} error`, e);
  return res.json({ code: 1001, data: null, message: `${action}失败，请稍后重试` });
}

function readPregnancyId(raw) {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: false, message: 'pregnancy_id 为必填项' };
  }
  return rules.normalizePregnancyId(raw);
}

router.post('/reminders', (req, res) => {
  try {
    const checked = rules.validateCreate(req.body);
    if (!checked.ok) {
      return res.json({ code: 1001, data: null, message: checked.message });
    }
    const v = checked.value;
    logger.info('reminder', `POST /reminders - title=${v.title}, trigger_date=${v.trigger_date}, pregnancy_id=${v.pregnancy_id}`);

    // 先确认孕期档案存在：否则撞外键时只会得到一条内部错误，用户不知道是档案没了。
    const preg = db.queryOne('SELECT id FROM pregnancy WHERE id = ?', [v.pregnancy_id]);
    if (!preg) {
      logger.warn('reminder', `POST /reminders - pregnancy not found: ${v.pregnancy_id}`);
      return res.json({ code: 1001, data: null, message: '孕期档案不存在' });
    }

    const id = db.generateId();
    db.run(
      `INSERT INTO reminder (id, pregnancy_id, title, trigger_date, trigger_time,
       reminder_type, source_type, source_id, is_enabled, priority, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, v.pregnancy_id, v.title, v.trigger_date, v.trigger_time,
       v.reminder_type, v.source_type, v.source_id, v.is_enabled, v.priority, v.notes]
    );

    const reminder = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `POST /reminders - created id=${id}, title=${v.title}`);
    res.json({ code: 0, data: reminder, message: 'success' });
  } catch (e) {
    fail(res, '保存提醒', e);
  }
});

router.get('/reminders', (req, res) => {
  try {
    const pid = readPregnancyId(req.query.pregnancy_id);
    if (!pid.ok) {
      logger.warn('reminder', 'GET /reminders - invalid pregnancy_id');
      return res.json({ code: 1001, data: null, message: pid.message });
    }
    logger.info('reminder', `GET /reminders - pregnancy_id=${pid.value}`);

    const reminders = db.queryAll(
      'SELECT * FROM reminder WHERE pregnancy_id = ? ORDER BY trigger_date ASC, trigger_time ASC',
      [pid.value]
    );

    logger.info('reminder', `GET /reminders - returned ${reminders.length} reminders for pregnancy_id=${pid.value}`);
    res.json({ code: 0, data: reminders, message: 'success' });
  } catch (e) {
    fail(res, '获取提醒列表', e);
  }
});

router.get('/reminders/upcoming', (req, res) => {
  try {
    const pid = readPregnancyId(req.query.pregnancy_id);
    if (!pid.ok) {
      logger.warn('reminder', 'GET /reminders/upcoming - invalid pregnancy_id');
      return res.json({ code: 1001, data: null, message: pid.message });
    }

    // 边界用【本地】日期：toISOString 是 UTC，东八区凌晨会把「今天到期」的提醒漏掉。
    // days 只收纯十进制数字串：'3abc' / '1e2' / 数组都不再被 parseInt 部分解析；
    // 非法回默认 7 天，越界夹到 1–365，避免上界失效把未来提醒一次性全返回。
    const daysNum = rules.parseUpcomingDays(req.query.days);
    const today = config.localToday();
    const futureDate = new Date();
    futureDate.setDate(futureDate.getDate() + daysNum);
    const futureStr = config.localToday(futureDate);

    const reminders = db.queryAll(
      `SELECT * FROM reminder
       WHERE pregnancy_id = ?
         AND is_enabled = 1
         AND (is_triggered = 0 OR is_triggered IS NULL)
         AND trigger_date >= ?
         AND trigger_date <= ?
       ORDER BY trigger_date ASC, trigger_time ASC`,
      [pid.value, today, futureStr]
    );

    logger.info('reminder', `GET /reminders/upcoming - returned ${reminders.length} upcoming reminders for pregnancy_id=${pid.value}`);
    res.json({ code: 0, data: reminders, message: 'success' });
  } catch (e) {
    fail(res, '获取即将到来的提醒', e);
  }
});

router.get('/reminders/:id', (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    if (!id) return res.json({ code: 1001, data: null, message: '提醒不存在' });
    logger.info('reminder', `GET /reminders/${id}`);
    const reminder = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    if (!reminder) {
      logger.warn('reminder', `GET /reminders/${id} - not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }
    res.json({ code: 0, data: reminder, message: 'success' });
  } catch (e) {
    fail(res, '获取提醒', e);
  }
});

router.put('/reminders/:id', (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    logger.info('reminder', `PUT /reminders/${id} - fields=${req.body && typeof req.body === 'object' ? Object.keys(req.body).join(',') : ''}`);
    const existing = id ? db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]) : null;
    if (!existing) {
      logger.warn('reminder', `PUT /reminders/${id} - reminder not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }

    const checked = rules.validateUpdate(req.body);
    if (!checked.ok) {
      return res.json({ code: 1001, data: null, message: checked.message });
    }

    const updates = [];
    const params = [];
    for (const [field, value] of Object.entries(checked.value)) {
      updates.push(`${field} = ?`);
      params.push(value);
    }
    updates.push("updated_at = datetime('now')");
    params.push(id);

    db.run(`UPDATE reminder SET ${updates.join(', ')} WHERE id = ?`, params);

    const updated = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `PUT /reminders/${id} - updated ${updates.length} fields, is_completed=${updated?.is_completed}`);
    res.json({ code: 0, data: updated, message: 'success' });
  } catch (e) {
    fail(res, '更新提醒', e);
  }
});

router.delete('/reminders/:id', (req, res) => {
  try {
    const id = String(req.params.id || '').trim();
    logger.info('reminder', `DELETE /reminders/${id}`);
    const existing = id ? db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]) : null;
    if (!existing) {
      logger.warn('reminder', `DELETE /reminders/${id} - reminder not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }

    db.run('DELETE FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `DELETE /reminders/${id} - deleted successfully, title=${existing.title}`);
    res.json({ code: 0, data: null, message: '删除成功' });
  } catch (e) {
    fail(res, '删除提醒', e);
  }
});

module.exports = router;
module.exports.rules = rules;