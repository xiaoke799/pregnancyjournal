const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../logger');
const config = require('../config');

router.post('/reminders', (req, res) => {
  try {
    // priority：dashboard 用它把重要提醒排前面。此前**不接收**这个字段，
    // 导致前端即使传了也会被静默丢弃、永远停在默认值（属于"字段看着有、实际用不上"）。
    const { pregnancy_id, title, trigger_date, trigger_time, reminder_type,
            source_type, source_id, is_enabled, notes, priority } = req.body;
    const PRIORITIES = new Set(['high', 'medium', 'low']);
    const prio = PRIORITIES.has(priority) ? priority : 'medium';
    logger.info('reminder', `POST /reminders - title=${title}, trigger_date=${trigger_date}, pregnancy_id=${pregnancy_id}`);

    if (!pregnancy_id || !title) {
      logger.warn('reminder', 'POST /reminders - missing required fields: pregnancy_id or title');
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 和 title 为必填项' });
    }

    const id = db.generateId();
    db.run(
      `INSERT INTO reminder (id, pregnancy_id, title, trigger_date, trigger_time,
       reminder_type, source_type, source_id, is_enabled, priority, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, pregnancy_id, title, trigger_date || null, trigger_time || null,
       reminder_type || 'custom', source_type || null, source_id || null,
       is_enabled !== undefined ? (is_enabled ? 1 : 0) : 1, prio, notes || null]
    );

    const reminder = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `POST /reminders - created id=${id}, title=${title}`);
    res.json({ code: 0, data: reminder, message: 'success' });
  } catch (e) {
    logger.error('reminder', 'POST /reminders error', e);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/reminders', (req, res) => {
  try {
    const { pregnancy_id } = req.query;
    logger.info('reminder', `GET /reminders - pregnancy_id=${pregnancy_id}`);
    if (!pregnancy_id) {
      logger.warn('reminder', 'GET /reminders - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 为必填项' });
    }

    const reminders = db.queryAll(
      'SELECT * FROM reminder WHERE pregnancy_id = ? ORDER BY trigger_date ASC, trigger_time ASC',
      [pregnancy_id]
    );

    logger.info('reminder', `GET /reminders - returned ${reminders.length} reminders for pregnancy_id=${pregnancy_id}`);
    res.json({ code: 0, data: reminders, message: 'success' });
  } catch (e) {
    logger.error('reminder', `GET /reminders error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/reminders/upcoming', (req, res) => {
  try {
    const { pregnancy_id, days = 7 } = req.query;
    logger.info('reminder', `GET /reminders/upcoming - pregnancy_id=${pregnancy_id}, days=${days}`);
    if (!pregnancy_id) {
      logger.warn('reminder', 'GET /reminders/upcoming - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 为必填项' });
    }

    // 边界用【本地】日期：toISOString 是 UTC，东八区凌晨会把「今天到期」的提醒漏掉
    const today = config.localToday();
    // 🔴 days 必须夹取：原写法 `parseInt(days)` 没有 radix，也不限范围 ——
    //    `?days=abc` 得到 NaN，`setDate(NaN)` 让 futureDate 变成 Invalid Date，
    //    `localToday(Invalid)` 落成 `NaN-NaN-NaN` 传给 SQL。实测症状是**上界失效**：
    //    SQLite 按字符串比较，'2' < 'N'，任何正常日期都 `<= 'NaN-NaN-NaN'` 成立，
    //    于是「未来 7 天」变成「所有未来提醒一次性全返回」（200，不报错，只是窗口没了）。
    //    上限 365 天：再远也没有产品意义，且能挡住 `?days=1e9` 这类越界。
    const daysNum = Math.min(Math.max(parseInt(days, 10) || 7, 1), 365);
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
      [pregnancy_id, today, futureStr]
    );

    logger.info('reminder', `GET /reminders/upcoming - returned ${reminders.length} upcoming reminders for pregnancy_id=${pregnancy_id}`);
    res.json({ code: 0, data: reminders, message: 'success' });
  } catch (e) {
    logger.error('reminder', `GET /reminders/upcoming error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/reminders/:id', (req, res) => {
  try {
    const id = req.params.id;
    logger.info('reminder', `GET /reminders/${id}`);
    const reminder = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    if (!reminder) {
      logger.warn('reminder', `GET /reminders/${id} - not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }
    res.json({ code: 0, data: reminder, message: 'success' });
  } catch (e) {
    logger.error('reminder', `GET /reminders/:id error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.put('/reminders/:id', (req, res) => {
  try {
    const id = req.params.id;
    logger.info('reminder', `PUT /reminders/${id} - fields=${Object.keys(req.body).join(',')}`);
    const existing = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    if (!existing) {
      logger.warn('reminder', `PUT /reminders/${id} - reminder not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }

    const updates = [];
    const params = [];

    const fields = ['title', 'trigger_date', 'trigger_time', 'reminder_type',
                    'source_type', 'source_id', 'is_enabled', 'is_completed',
                    'is_triggered', 'priority', 'notes'];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        if (field === 'is_enabled' || field === 'is_completed' || field === 'is_triggered') {
          updates.push(`${field} = ?`);
          params.push(req.body[field] ? 1 : 0);
        } else {
          updates.push(`${field} = ?`);
          params.push(req.body[field]);
        }
      }
    }

    if (updates.length === 0) {
      return res.json({ code: 1001, data: null, message: '没有需要更新的字段' });
    }

    updates.push("updated_at = datetime('now')");
    params.push(id);

    db.run(`UPDATE reminder SET ${updates.join(', ')} WHERE id = ?`, params);

    const updated = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `PUT /reminders/${id} - updated ${updates.length} fields, is_completed=${updated?.is_completed}`);
    res.json({ code: 0, data: updated, message: 'success' });
  } catch (e) {
    logger.error('reminder', `PUT /reminders/${req.params.id} error`, e);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.delete('/reminders/:id', (req, res) => {
  try {
    const id = req.params.id;
    logger.info('reminder', `DELETE /reminders/${id}`);
    const existing = db.queryOne('SELECT * FROM reminder WHERE id = ?', [id]);
    if (!existing) {
      logger.warn('reminder', `DELETE /reminders/${id} - reminder not found`);
      return res.json({ code: 1001, data: null, message: '提醒不存在' });
    }

    db.run('DELETE FROM reminder WHERE id = ?', [id]);
    logger.info('reminder', `DELETE /reminders/${id} - deleted successfully, title=${existing.title}`);
    res.json({ code: 0, data: null, message: '删除成功' });
  } catch (e) {
    logger.error('reminder', `DELETE /reminders/${req.params.id} error`, e);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

module.exports = router;
