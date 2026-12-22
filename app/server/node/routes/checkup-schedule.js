const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../logger');

// 产检时间表：唯一数据源 = 随包发布的只读资源 checkup_schedule.json（config.ASSETS_DIR）
// 原内嵌 DEFAULT_SCHEDULE 数组已移除，改为读该文件；产检页 / 首页 / 推送 / 导出 共用此一份。
const fs = require('fs');
const path = require('path');
const config = require('../config');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js / CS-26
const { serialize } = require('../services/write-queue');
const checkupIdentity = require('../services/checkup-identity');

let _scheduleCache = null;
let _scheduleMtime = -1;
function getSchedule() {
  try {
    const jsonPath = path.join(config.ASSETS_DIR, 'checkup_schedule.json');
    const mtime = fs.existsSync(jsonPath) ? fs.statSync(jsonPath).mtimeMs : 0;
    if (_scheduleCache && _scheduleMtime === mtime) return _scheduleCache;
    const list = mtime ? JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) : [];
    _scheduleCache = Array.isArray(list) ? list : [];
    _scheduleMtime = mtime;
    return _scheduleCache;
  } catch (e) {
    logger.error('checkup-schedule', 'load checkup_schedule.json failed', e);
    return _scheduleCache || [];
  }
}

// 本地日期统一由 config.localToday() 提供（唯一实现，避免各处再写一份）。
// ⚠️ 不能用 new Date().toISOString().split('T')[0] —— 那是 UTC，东八区 00:00~08:00 会差一天，
// 会导致「前端按本地算的完成日期」与「后端记录里的完成日期」对不上。

// P3-75（2026-12-22）：本文件所有 catch / 写失败分支错误口径统一 —— 只 logger.error 留痕，
//   响应 message 回固定中文文案，不再拼 error.message / updateErr.message / insertErr.message 原文
//   （SQLite 原文是英文且可能带内部细节）；PUT /:item_id/complete 另补「孕期档案不存在」预检（同 P3-73）。
router.get('/checkup-schedule/completed-weeks', async (req, res) => {
  try {
    const { pregnancy_id } = req.query;
    logger.info('checkup-schedule', `GET /completed-weeks - pregnancy_id=${pregnancy_id}`);
    if (!pregnancy_id) {
      logger.warn('checkup-schedule', 'GET /completed-weeks - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id参数' });
    }
    const completedCheckups = await db.queryAll(
      'SELECT gestational_week FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1',
      [pregnancy_id]
    );
    logger.info('checkup-schedule', `GET /completed-weeks - found ${completedCheckups.length} completed weeks`);
    res.json({
      code: 0,
      data: completedCheckups.map(c => c.gestational_week),
      message: 'success'
    });
  } catch (error) {
    logger.error('checkup-schedule', 'GET /completed-weeks error', error);
    res.json({ code: 1001, data: null, message: '获取已完成孕周失败，请稍后重试' });
  }
});

router.get('/checkup-schedule', async (req, res) => {
  try {
    const { pregnancy_id } = req.query;
    logger.info('checkup-schedule', `GET /checkup-schedule - pregnancy_id=${pregnancy_id}`);
    const schedule = getSchedule();

    // ⚠️ 未传 pregnancy_id（用户还没建档/还没选孕期）时也返回排期本体，
    // 只是不带完成状态 —— 保证产检页在任何情况下都有内容，不会白屏/空白。
    if (!pregnancy_id) {
      const plain = schedule.map(item => ({ ...item, is_completed: false, is_recommended: true, completed_at: null }));
      logger.info('checkup-schedule', `GET /checkup-schedule - no pregnancy_id, returned ${plain.length} items (no status)`);
      return res.json({ code: 0, data: plain, message: 'success' });
    }

    // 完成判定取【周区间命中】∪【条目 id 命中】两条口径，互为兜底：
    //   - 周区间命中：老口径，兼容用户在产检页外自行添加的记录；
    //   - 条目 id 命中：从 notes 里的 [cs_00X] 标记取（那条标记正是「标记完成」的去重键）。
    // 之所以要加第二条：排期孕周若发生调整（如 cs_001 早孕检查由第 5 周校正为第 6 周），
    // 老记录写入的 gestational_week 可能已不在新区间内，但标记本身仍明确指向同一条目。
    const completedCheckups = await db.queryAll(
      'SELECT gestational_week, notes, checkup_date, checkup_type FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1',
      [pregnancy_id]
    );
    // ⚠️ tag 是「序号」不是身份（F4，2026-12-10）：排期从 16 条校正为 15 条后序号前移，
    //    老记录里的 [cs_00X] 会指到邻居项目上。判定统一走 checkupIdentity.summarizeCompleted：
    //    记录自述（周数/类型）与条目对不上就视为陈旧标记，不参与判定，改由周区间命中接管。
    const identity = checkupIdentity.summarizeCompleted(completedCheckups, schedule);
    const completedWeeks = identity.weeks;
    const completedItemIds = identity.ids;
    const completedAtById = identity.atById;

    const itemsWithStatus = schedule.map(item => {
      const weekStart = item.week_start || 0;
      const weekEnd = item.week_end || item.week_start || 0;
      const hitByWeek = Array.from({ length: weekEnd - weekStart + 1 }, (_, i) => weekStart + i)
        .some(w => completedWeeks.has(w));
      const isCompleted = hitByWeek || completedItemIds.has(item.id);
      return {
        ...item,
        is_completed: isCompleted,
        is_recommended: !isCompleted,
        // 实际完成日期（YYYY-MM-DD），未完成/推导不出时为 null。前端优先用用户手填的「完成日期」。
        completed_at: completedAtById[item.id] || null,
      };
    });

    logger.info('checkup-schedule', `GET /checkup-schedule - returned ${itemsWithStatus.length} items`);
    res.json({ code: 0, data: itemsWithStatus, message: 'success' });
  } catch (error) {
    logger.error('checkup-schedule', 'GET /checkup-schedule error', error);
    res.json({ code: 1001, data: null, message: '获取产检时间表失败，请稍后重试' });
  }
});

router.put('/checkup-schedule/:item_id/complete', (req, res) => serialize(async () => {
  try {
    const { item_id } = req.params;
    const { pregnancy_id } = req.query;
    logger.info('checkup-schedule', `PUT /:item_id/complete - pregnancy_id=${pregnancy_id}, item_id=${item_id}`);

    if (!pregnancy_id) {
      logger.warn('checkup-schedule', 'PUT /:item_id/complete - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id参数' });
    }

    // P3-75（2026-12-22）：pregnancy_id 只判空、不验存在 —— 真 server 实测传不存在的档案时，
    //   INSERT 撞外键，回 HTTP 500 + SQLite 原文「插入失败: FOREIGN KEY constraint failed」。
    //   与 POST /schedule-date（P3-73）同口径：先在 pregnancy 表里确认档案存在再往下走。
    const pregRow = await db.queryOne('SELECT id FROM pregnancy WHERE id = ?', [pregnancy_id]);
    if (!pregRow) {
      logger.warn('checkup-schedule', `PUT /:item_id/complete - pregnancy not found: ${pregnancy_id}`);
      return res.json({ code: 1001, data: null, message: '孕期档案不存在' });
    }

    // 先定位条目（后面的「陈旧标记」校验要用它当基准）
    var schedule = getSchedule();
    var item = null;
    for (var si = 0; si < schedule.length; si++) {
      if (schedule[si].id === item_id) { item = schedule[si]; break; }
    }
    if (!item) {
      logger.warn('checkup-schedule', `PUT /:item_id/complete - item not found: ${item_id}`);
      return res.json({ code: 1001, data: null, message: '产检项目不存在: ' + item_id });
    }

    // 检查是否已经标记过（同一个 tag）。
    // ⚠️ F4（2026-12-10）：[cs_00X] 是序号不是身份。序号前移后，老记录可能带着本 tag
    //    却自述成另一项检查（周数/类型都对不上）。这种陈旧记录**不许**直接置 1 ——
    //    置了之后界面会把完成状态挂到别的检查上；正确做法是另建一条属于本条目的记录。
    var existing = null;
    try {
      existing = db.queryOne(
        'SELECT id, is_completed, notes, checkup_type, gestational_week FROM prenatal_checkup WHERE pregnancy_id = ? AND notes LIKE ? LIMIT 1',
        [pregnancy_id, '%从产检时间表标记完成%' + item_id + '%']
      );
    } catch (queryErr) {
      logger.error('checkup-schedule', 'PUT /:item_id/complete queryOne error', queryErr);
    }
    if (existing && !checkupIdentity.tagIsFresh(existing, item)) {
      logger.warn('checkup-schedule',
        `PUT /:item_id/complete - 陈旧标记不认领（id=${existing.id}, week=${existing.gestational_week}, type=${existing.checkup_type}），另建新记录`);
      existing = null;
    }

    if (existing && existing.is_completed === 1) {
      logger.info('checkup-schedule', `PUT /:item_id/complete - already marked complete (id=${existing.id})`);
      return res.json({
        code: 0,
        data: { checkup_id: existing.id, item_id: item_id, is_completed: true, already_marked: true },
        message: '已标记完成'
      });
    }

    var weekStart = item.week_start || 0;
    var itemNames = [];
    var itemsArr = item.items || [];
    for (var ii = 0; ii < itemsArr.length; ii++) {
      var iname = typeof itemsArr[ii] === 'string' ? itemsArr[ii] : (itemsArr[ii].name || '');
      if (iname) itemNames.push(iname);
    }
    var itemNamesStr = itemNames.join(', ');
    var checkupId = existing ? existing.id : db.generateId();
    var nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19);

    if (existing) {
      // 更新已有记录
      try {
        await db.run(
          'UPDATE prenatal_checkup SET is_completed = 1, updated_at = ? WHERE id = ?',
          [nowStr, checkupId]
        );
        logger.info('checkup-schedule', `PUT /:item_id/complete - updated existing record (id=${checkupId})`);
      } catch (updateErr) {
        logger.error('checkup-schedule', 'PUT /:item_id/complete update error', updateErr);
        return res.status(500).json({ code: 1001, data: null, message: '更新完成状态失败，请稍后重试' });
      }
    } else {
      // 新建记录 - 使用JS计算的日期避免sql.js兼容问题
      try {
        await db.run(
          "INSERT INTO prenatal_checkup (id, pregnancy_id, checkup_date, gestational_week, gestational_day, checkup_type, notes, is_completed, is_recommended, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, 1, 1, ?, ?)",
          [
            checkupId,
            pregnancy_id,
            config.localToday(),
            weekStart,
            item.name || item.title || '',
            '从产检时间表标记完成: ' + itemNamesStr + ' [' + item_id + ']',
            nowStr,
            nowStr
          ]
        );
        logger.info('checkup-schedule', `PUT /:item_id/complete - inserted new record (id=${checkupId})`);
      } catch (insertErr) {
        logger.error('checkup-schedule', 'PUT /:item_id/complete insert error', insertErr);
        return res.status(500).json({ code: 1001, data: null, message: '标记完成失败，请稍后重试' });
      }
    }

    logger.info('checkup-schedule', `PUT /:item_id/complete - success, checkup_id=${checkupId}, item_id=${item_id}`);
    res.json({
      code: 0,
      data: { checkup_id: checkupId, item_id: item_id, is_completed: true },
      message: '标记完成成功'
    });
  } catch (error) {
    logger.error('checkup-schedule', 'PUT /:item_id/complete unexpected error', error);
    res.status(500).json({ code: 1001, data: null, message: '服务器内部错误，请稍后重试' });
  }
}));

// 取消完成（撤销「标记完成」，给误按兜底）
// 只回退【本应用「标记完成」自己产生的记录】——判定依据是 notes 里那句 MARK，
// 用户手动添加/自己写了备注的产检记录一律不碰，避免误删用户数据。
// 「标记完成」当时顺带写的完成日期也会一起清掉，但仅当它正好等于被撤销那条记录的日期
// （即确认是我们自动写的）；用户手填的完成日期保留不动。
router.delete('/checkup-schedule/:item_id/complete', (req, res) => serialize(async () => {
  try {
    const { item_id } = req.params;
    const { pregnancy_id } = req.query;
    logger.info('checkup-schedule', `DELETE /:item_id/complete - pregnancy_id=${pregnancy_id}, item_id=${item_id}`);

    if (!pregnancy_id) {
      logger.warn('checkup-schedule', 'DELETE /:item_id/complete - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id参数' });
    }

    const MARK = '从产检时间表标记完成';
    const completed = await db.queryAll(
      'SELECT id, checkup_date, notes, gestational_week FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1',
      [pregnancy_id]
    );

    // 主口径：notes 里同时带 MARK 和 [本条目的 id] —— 就是「标记完成」写的那条
    const markerId = '[' + item_id + ']';
    let targets = completed.filter(r => {
      const n = String((r && r.notes) || '');
      return n.indexOf(MARK) !== -1 && n.indexOf(markerId) !== -1;
    });

    // 兜底口径：极早期版本写的记录可能没带 [cs_00X] 标记，只在孕周区间上命中。
    // 仍然要求带 MARK 字样（确认是本应用生成的），且不带动任何 [cs_xxx] 标记（否则属于别的条目）。
    if (!targets.length) {
      let item = null;
      try { item = getSchedule().find(s => s.id === item_id) || null; } catch (schedErr) {
        logger.warn('checkup-schedule', `DELETE /:item_id/complete - getSchedule failed: ${schedErr.message}`);
      }
      if (item) {
        const ws = item.week_start || 0;
        const we = item.week_end || item.week_start || 0;
        targets = completed.filter(r => {
          const n = String((r && r.notes) || '');
          if (n.indexOf(MARK) === -1) return false;
          if (/\[cs_[A-Za-z0-9_-]+\]/.test(n)) return false;
          const w = Number(r && r.gestational_week);
          return Number.isFinite(w) && w >= ws && w <= we;
        });
      }
    }

    if (!targets.length) {
      logger.info('checkup-schedule', `DELETE /:item_id/complete - no app-generated record to undo for ${item_id}`);
      return res.json({
        code: 0,
        data: { item_id, is_completed: false, changed: 0, date_cleared: null, reason: 'not_found' },
        message: '没有可取消的完成记录'
      });
    }

    const nowStr = new Date().toISOString().replace('T', ' ').substring(0, 19);
    for (const t of targets) {
      await db.run('UPDATE prenatal_checkup SET is_completed = 0, updated_at = ? WHERE id = ?', [nowStr, t.id]);
    }

    // ⚠️ 撤销后重算该项按显示口径是否**仍然**完成。
    // 显示层判定是「周区间命中 ∪ 标记命中」，其中「周区间命中」会把**用户自己填写的**
    // 产检记录也算进去 —— 那是真实做过的检查，不该被「取消完成」动掉。
    // 于是存在这种情况：用户手填过该孕周的记录，点「标记完成」再点「取消完成」，
    // 自动记录确实被撤销了，但界面刷新回来依然是「已完成」—— 用户视角就是
    // 「提示已取消，状态却没变」。这里把真实结果带回给前端，让它给出准确的文案，
    // 而不是「成功提示 + 状态原地不动」的自相矛盾。
    let stillCompleted = false;
    try {
      const item = getSchedule().find(s => s.id === item_id) || null;
      if (item) {
        const ws = item.week_start || 0;
        const we = item.week_end || item.week_start || 0;
        const undoneIds = new Set(targets.map(t => t.id));
        const remaining = await db.queryAll(
          'SELECT gestational_week FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1',
          [pregnancy_id]
        );
        stillCompleted = remaining.some(r => {
          if (undoneIds.has(r.id)) return false; // id 不在查询里也没关系，被撤销的已置 0
          const w = Number(r && r.gestational_week);
          return Number.isFinite(w) && w >= ws && w <= we;
        });
      }
    } catch (stillErr) {
      logger.warn('checkup-schedule', `DELETE /:item_id/complete - still_completed check failed: ${stillErr.message}`);
    }

    // 清「标记完成」顺带写的完成日期（仅当它等于被撤销记录的日期）
    let dateCleared = null;
    try {
      await db.run(`
        CREATE TABLE IF NOT EXISTS schedule_dates (
          pregnancy_id TEXT NOT NULL,
          schedule_id TEXT NOT NULL,
          checkup_date TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          PRIMARY KEY (pregnancy_id, schedule_id),
          FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
        )
      `);
      const autoDays = new Set(targets.map(t => String((t && t.checkup_date) || '').slice(0, 10)));
      const sd = await db.queryOne(
        'SELECT checkup_date FROM schedule_dates WHERE pregnancy_id = ? AND schedule_id = ?',
        [pregnancy_id, item_id]
      );
      if (sd && autoDays.has(String(sd.checkup_date || '').slice(0, 10))) {
        await db.run('DELETE FROM schedule_dates WHERE pregnancy_id = ? AND schedule_id = ?', [pregnancy_id, item_id]);
        dateCleared = String(sd.checkup_date).slice(0, 10);
      }
    } catch (dateErr) {
      logger.warn('checkup-schedule', `DELETE /:item_id/complete - clear schedule_date failed: ${dateErr.message}`);
    }

    logger.info('checkup-schedule', `DELETE /:item_id/complete - undone ${targets.length} record(s), date_cleared=${dateCleared}, still_completed=${stillCompleted}`);
    res.json({
      code: 0,
      data: {
        item_id,
        // still_completed=true 时显示层仍会判为完成（用户手填的记录命中该孕周），
        // 前端据此决定本地状态与提示文案 —— 不要盲目把界面置成未完成。
        is_completed: stillCompleted,
        changed: targets.length,
        date_cleared: dateCleared,
        still_completed: stillCompleted,
      },
      message: stillCompleted ? '已撤销本页标记，但该项仍有你填写的产检记录' : '已取消完成'
    });
  } catch (error) {
    logger.error('checkup-schedule', 'DELETE /:item_id/complete unexpected error', error);
    res.status(500).json({ code: 1001, data: null, message: '服务器内部错误，请稍后重试' });
  }
}));

// 设置产检实际完成日期
// P3-73（2026-12-22）：入参原先零校验 —— 真 server 实测：`date` 传 '2026-02-30'（不存在的日历日）/
//   'abc' / '2026-8-1' / 20260901（数字）/ true / [2026,8,1]（数组）都回 code:0 并原样落库
//   （数组被 sql.js 绑成 {"0":234,"1":8,"2":1} 对象、true 落成 "1"）；传对象时 catch 回 code:1002 且
//   响应里连 message 字段都没有（sql.js 抛的是字符串，error.message === undefined，JSON.stringify 会丢掉该键）；
//   `schedule_id` 传不存在的 'no_such_item' 或 5000 字符也照写（孤儿行：产检页不显示，导出/推送仍会扫到）；
//   `pregnancy_id` 不存在时把 SQLite 原文 "FOREIGN KEY constraint failed" 回给客户端。
//   现在：三个字段都必须是字符串；date 过 config.isValidDate（与 POST /checkups 同一判据）；
//   schedule_id 必须在当前排期表里（与 PUT /:item_id/complete「产检项目不存在」同口径）；
//   pregnancy_id 必须在 pregnancy 表里（与 pregnancy.js / postpartum.js「孕期档案不存在」同口径）；
//   不合法一律 code:1001 + 中文原因、不落库；catch 只进日志，回固定文案，不再透出 error.message。
router.post('/checkup-schedule/schedule-date', async (req, res) => {
  try {
    const body = req.body || {};
    const { pregnancy_id, schedule_id, date } = body;
    logger.info('checkup-schedule', `POST /schedule-date - pregnancy_id=${pregnancy_id}, schedule_id=${schedule_id}, date=${date}`);
    if (!pregnancy_id || !schedule_id || !date) {
      logger.warn('checkup-schedule', 'POST /schedule-date - missing required params');
      return res.json({ code: 1001, data: null, message: '参数缺失' });
    }
    if (typeof pregnancy_id !== 'string' || typeof schedule_id !== 'string' || typeof date !== 'string') {
      logger.warn('checkup-schedule', 'POST /schedule-date - non-string params');
      return res.json({ code: 1001, data: null, message: '参数格式不正确：pregnancy_id / schedule_id / date 须为字符串' });
    }
    if (!config.isValidDate(date)) {
      logger.warn('checkup-schedule', `POST /schedule-date - invalid date: ${date}`);
      return res.json({ code: 1001, data: null, message: 'date 不是合法日期（应为 YYYY-MM-DD）' });
    }
    const scheduleItem = getSchedule().find(s => s && s.id === schedule_id);
    if (!scheduleItem) {
      logger.warn('checkup-schedule', `POST /schedule-date - schedule item not found: ${schedule_id.slice(0, 60)}`);
      return res.json({ code: 1001, data: null, message: '产检项目不存在: ' + schedule_id.slice(0, 60) });
    }
    const preg = await db.queryOne('SELECT id FROM pregnancy WHERE id = ?', [pregnancy_id]);
    if (!preg) {
      logger.warn('checkup-schedule', `POST /schedule-date - pregnancy not found: ${pregnancy_id}`);
      return res.json({ code: 1001, data: null, message: '孕期档案不存在' });
    }

    // 确保 schedule_dates 表存在
    await db.run(`
      CREATE TABLE IF NOT EXISTS schedule_dates (
        pregnancy_id TEXT NOT NULL,
        schedule_id TEXT NOT NULL,
        checkup_date TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        PRIMARY KEY (pregnancy_id, schedule_id),
        FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
      )
    `);

    // upsert
    await db.run(
      `INSERT INTO schedule_dates (pregnancy_id, schedule_id, checkup_date)
       VALUES (?, ?, ?)
       ON CONFLICT(pregnancy_id, schedule_id) DO UPDATE SET checkup_date = excluded.checkup_date, updated_at = datetime('now')`,
      [pregnancy_id, schedule_id, date]
    );

    logger.info('checkup-schedule', `POST /schedule-date - success, schedule_id=${schedule_id}, date=${date}`);
    res.json({ code: 0, data: { schedule_id, date }, message: '设置成功' });
  } catch (error) {
    logger.error('checkup-schedule', 'POST /schedule-date error', error);
    res.json({ code: 1002, data: null, message: '设置失败，请稍后重试' });
  }
});

// 获取所有已设置的产检日期
router.get('/checkup-schedule/dates', async (req, res) => {
  try {
    const { pregnancy_id } = req.query;
    logger.info('checkup-schedule', `GET /dates - pregnancy_id=${pregnancy_id}`);
    if (!pregnancy_id) {
      logger.warn('checkup-schedule', 'GET /dates - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id' });
    }

    const rows = await db.queryAll(
      'SELECT schedule_id, checkup_date FROM schedule_dates WHERE pregnancy_id = ?',
      [pregnancy_id]
    );

    const dates = {};
    for (const row of rows) {
      dates[row.schedule_id] = row.checkup_date;
    }

    logger.info('checkup-schedule', `GET /dates - returned ${rows.length} dates`);
    res.json({ code: 0, data: dates });
  } catch (error) {
    logger.error('checkup-schedule', 'GET /dates error', error);
    res.json({ code: 1002, data: null, message: '获取产检日期失败，请稍后重试' });
  }
});

module.exports = router;
