const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const fs = require('fs');
const path = require('path');
const gestationalCalculator = require('../services/gestational-calculator');
const logger = require('../logger');
const checkupIdentity = require('../services/checkup-identity');
const carry = require('../services/session-carry');
const rollup = require('../services/daily-rollup');

function formatDate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function loadJsonFile(filename) {
  // 内置只读知识库（checkup_schedule.json 等）→ ASSETS_DIR，不是可写数据目录
  var filePath = path.join(config.ASSETS_DIR, filename);
  if (fs.existsSync(filePath)) {
    try {
      return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (e) {
      // 知识库损坏 → 该模块数据缺席，而不是整个看板 500
      logger.warn('dashboard', '知识库解析失败，按空处理: ' + filename + '（' + e.message + '）');
      return null;
    }
  }
  return null;
}

router.get('/dashboard/events', async function(req, res) {
  try {
    var pregnancy_id = req.query.pregnancy_id;
    var days = req.query.days || 14;
    if (!pregnancy_id) {
      logger.warn('dashboard', 'GET /dashboard/events - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id参数' });
    }
    logger.info('dashboard', `GET /dashboard/events - pregnancy_id=${pregnancy_id}, days=${days}`);
    // 🔴 与 reminder.js 同一条边界：`parseInt(days)` 无 radix、无夹取。
    //    `?days=abc` ⇒ NaN ⇒ Invalid Date ⇒ 上界 `NaN-NaN-NaN`；SQLite 字符串比较下
    //    任何日期都 <= 'NaN-NaN-NaN'，窗口失效，**所有未来事件一次性全返回**。
    var daysNum = Math.min(Math.max(parseInt(days, 10) || 14, 1), 365);
    var today = new Date();
    var futureDate = new Date(today);
    futureDate.setDate(futureDate.getDate() + daysNum);
    var todayStr = formatDate(today);
    var futureStr = formatDate(futureDate);
    var threeDaysAgo = new Date(today);
    threeDaysAgo.setDate(threeDaysAgo.getDate() - 3);
    var threeDaysAgoStr = formatDate(threeDaysAgo);
    var events = [];
    var reminders = await db.queryAll(
      'SELECT * FROM reminder WHERE pregnancy_id = ? AND is_enabled = 1 AND trigger_date BETWEEN ? AND ? ORDER BY trigger_date ASC',
      [pregnancy_id, todayStr, futureStr]
    );
    logger.info('dashboard', `dashboard/events - ${reminders.length} reminders in date range`);
    reminders.forEach(function(r) {
      events.push({
        id: 'reminder_' + r.id,
        event_type: 'reminder',
        source_type: 'reminder',
        source_id: r.id,
        title: r.title || r.content,
        date: r.trigger_date,
        time: r.trigger_time || '',
        icon: 'bell',
        priority: r.priority || 'medium',
        action_url: '/reminders/' + r.id,
        is_completed: !!r.is_completed
      });
    });
    var checkupScheduleEv = loadJsonFile('checkup_schedule.json');
    var scheduleItemsEv = Array.isArray(checkupScheduleEv) ? checkupScheduleEv : [];
    if (scheduleItemsEv.length > 0) {
      var preg = await db.queryOne('SELECT last_period_date FROM pregnancy WHERE id = ?', [pregnancy_id]);
      var lmpStr = preg ? preg.last_period_date : null;
      for (var si = 0; si < scheduleItemsEv.length; si++) {
        var item = scheduleItemsEv[si];
        var weekStart = item.week_start || 0;
        var estDate = '';
        if (lmpStr) {
          var lmp = new Date(lmpStr);
          lmp.setDate(lmp.getDate() + weekStart * 7);
          estDate = formatDate(lmp);
        }
        if (!estDate || estDate < todayStr) continue;
        if (estDate > futureStr) continue;
        var completed = await db.queryOne(
          'SELECT id FROM prenatal_checkup WHERE pregnancy_id = ? AND gestational_week >= ? AND gestational_week <= ? AND is_completed = 1 LIMIT 1',
          [pregnancy_id, weekStart, item.week_end || weekStart]
        );
        if (completed) continue;
        events.push({
          id: 'checkup_' + item.id,
          event_type: 'checkup_schedule',
          source_type: 'checkup_schedule',
          source_id: item.id,
          title: item.name || item.title,
          date: estDate,
          time: '',
          icon: 'stethoscope',
          priority: 'high',
          action_url: '/checkup-schedule',
          is_completed: false
        });
      }
    }
    var alertRecords = await db.queryAll(
      'SELECT * FROM daily_record WHERE pregnancy_id = ? AND record_date BETWEEN ? AND ? ORDER BY record_date DESC',
      [pregnancy_id, threeDaysAgoStr, todayStr]
    );
    alertRecords.forEach(function(record) {
      var hasAlert = false;
      var alertTitle = '';
      // ⚠️ 阈值一律用 **>=**（含边界），不是 `>`：
      //   ① 临床口径本来就是「≥」——妊娠期高血压 = 收缩压 ≥140 和/或 舒张压 ≥90 mmHg；
      //      孕期空腹血糖 ≥5.1；餐后 2h 控制目标上限 6.7（达到上限即应提示）。
      //   ② 同一份数据在记录列表 `RecordList.vue` 里是 `>= 140 || >= 90`、空腹 `< 5.1` 才算正常，
      //      这里若用 `>`，血压正好 140/90、空腹正好 5.1 就会出现
      //      「记录列表标红偏高、首页时间轴一声不响」的两处打架。
      //   ③ 血压计/血糖仪读数常常正好卡在整数或一位小数，压线漏报的代价最高。
      //   护栏：`tools/verify/probe_alert_threshold.js`
      if (record.blood_pressure_systolic >= 140 || (record.blood_pressure_diastolic && record.blood_pressure_diastolic >= 90)) {
        hasAlert = true;
        alertTitle = '血压偏高';
      }
      if (record.blood_glucose_fasting && record.blood_glucose_fasting >= 5.1) {
        hasAlert = true;
        alertTitle = alertTitle ? alertTitle + '+空腹血糖偏高' : '空腹血糖偏高';
      }
      if (record.blood_glucose_2h && record.blood_glucose_2h >= 6.7) {
        hasAlert = true;
        alertTitle = alertTitle ? alertTitle + '+餐后血糖偏高' : '餐后血糖偏高';
      }
      if (hasAlert) {
        events.push({
          id: 'alert_' + record.id,
          event_type: 'record_alert',
          source_type: 'daily_record',
          source_id: record.id,
          title: record.record_date + ' ' + alertTitle,
          date: record.record_date,
          time: '',
          icon: 'warning',
          priority: 'high',
          action_url: '/records/' + record.id,
          is_completed: false
        });
      }
    });
    events.sort(function(a, b) {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.priority === 'high' && b.priority !== 'high') return -1;
      if (b.priority === 'high' && a.priority !== 'high') return 1;
      return 0;
    });
    logger.info('dashboard', `GET /dashboard/events - total ${events.length} events (${reminders.length} reminders, ${events.length - reminders.length} checkups/alerts)`);
    res.json({ code: 0, data: events, message: 'success' });
  } catch (error) {
    logger.error('dashboard', `GET /dashboard/events error: ${error.message}`);
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.get('/dashboard', async function(req, res) {
  try {
    var pregnancy_id = req.query.pregnancy_id;
    if (!pregnancy_id) {
      logger.warn('dashboard', 'GET /dashboard - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id参数' });
    }
    logger.info('dashboard', `GET /dashboard - pregnancy_id=${pregnancy_id}`);
    var todayStr = formatDate(new Date());
    var monthLater = new Date();
    monthLater.setDate(monthLater.getDate() + 30);
    var monthLaterStr = formatDate(monthLater);
    var weekLater = new Date();
    weekLater.setDate(weekLater.getDate() + 7);
    var weekLaterStr = formatDate(weekLater);
    var pregnancy = await db.queryOne('SELECT * FROM pregnancy WHERE id = ?', [pregnancy_id]);
    if (!pregnancy) {
      logger.warn('dashboard', `GET /dashboard - pregnancy not found for id=${pregnancy_id}`);
      return res.json({ code: 0, data: { has_pregnancy: false }, message: 'success' });
    }
    var gestationalAge = pregnancy.last_period_date
      ? gestationalCalculator.calculateGestationalAge(pregnancy.last_period_date)
      : { weeks: 0, days: 0, totalDays: 0 };
    var trimester = gestationalCalculator.getTrimester(gestationalAge.weeks);
    var stageKey = gestationalAge.weeks < 13 ? 'early' : gestationalAge.weeks < 28 ? 'mid' : 'late';
    logger.info('dashboard', `GET /dashboard - gestational_age=${gestationalAge.weeks}w${gestationalAge.days}d, trimester=${trimester}`);
    var daysUntilDue = pregnancy.due_date
      ? gestationalCalculator.daysUntilDue(pregnancy.due_date)
      : null;
    var todayRecord = await db.queryOne(
      'SELECT * FROM daily_record WHERE pregnancy_id = ? AND record_date = ?',
      [pregnancy_id, todayStr]
    ) || {};
    var hasTodayRecord = !!(todayRecord && todayRecord.id);
    var fmResult = await db.queryOne(
      'SELECT COALESCE(SUM(total_count), 0) as count FROM fetal_movement_session WHERE pregnancy_id = ? AND session_date = ?',
      [pregnancy_id, todayStr]
    );
    var fetalMovementCount = fmResult ? fmResult.count : 0;
    // 今天记了「几次会话」——首页卡片要写清 «N 次会话 · 共 M 次»：
    // 统计曲线一天只取次数最高的那一次，若首页只写一个数字，用户会拿它去跟曲线比、
    // 以为哪边算错了。会话条数（次数）与明细行数一并给出，口径一目了然。
    // ⚠️ 必须加 total_count > 0：进一次计数器/计时器页面就建会话，一条没记就退出会留下
    //    count=0 的空壳会话。「空会话不代表这一天」是 daily-rollup 的统一口径
    //    （写回、统计代表值、记录页「有没有会话」判据都已排除它）——
    //    这里若把空壳也计入，用户点开计时器没记就退出，首页会凭空多出「1 次会话」。
    var fmSessionRow = await db.queryOne(
      'SELECT COUNT(*) as n FROM fetal_movement_session WHERE pregnancy_id = ? AND session_date = ? AND total_count > 0',
      [pregnancy_id, todayStr]
    );
    var fetalMovementSessions = fmSessionRow ? fmSessionRow.n : 0;
    var ctSessionRow = await db.queryOne(
      'SELECT COUNT(*) as n FROM contraction_session WHERE pregnancy_id = ? AND session_date = ? AND total_count > 0',
      [pregnancy_id, todayStr]
    );
    var contractionSessions = ctSessionRow ? ctSessionRow.n : 0;
    // 🔴 第 182 轮：同一天的次数有两个出处，首页卡片必须自己说清是哪一个。
    //    会话合计 = Σ 会话 `total_count`（明细弹窗、统计代表值读这一侧）；
    //    `daily_record` 汇总列 = 首页卡片 / 记录页行 / CSV 读那一侧。
    //    用户在记录页「记一笔 · 追加」补的几次**只进汇总列**（没有会话行、没有计时），
    //    于是卡片写「今日 1 次会话 · 共 4 次」、点进明细只有 1 条 —— 看起来像丢了 3 次。
    //    差值统一由 `daily-rollup.manualDiff()` 算（明细弹窗也用同一函数），
    //    前端只负责把「含手填 N 次」这几个字拼上去，不各算一遍。
    var ctTotalRow = await db.queryOne(
      'SELECT COALESCE(SUM(total_count), 0) AS t FROM contraction_session WHERE pregnancy_id = ? AND session_date = ?',
      [pregnancy_id, todayStr]
    );
    var contractionSessionTotal = ctTotalRow ? Number(ctTotalRow.t) || 0 : 0;
    var fetalManualCount = rollup.manualDiff(todayRecord.fetal_movement_count, fetalMovementCount);
    var contractionManualCount = rollup.manualDiff(todayRecord.contraction_count, contractionSessionTotal);
    // ⚠️ 必须按「今天」过滤：进一次计时器页面（`onMounted` 立刻建会话）而没点「结束计时」，
    //    这条会话的 end_time 就永远是 NULL。此前这里只按 pregnancy_id 找未结束会话，
    //    于是**任何一天**遗留的空壳会话都会让首页宫缩卡永久显示「计时中…」——
    //    而 `contractionStatText` 在该分支直接 return，把「今日 N 次 · 持续 X 秒」整个盖掉，
    //    用户再也看不到当天真实数据。
    //    ⚠️ 「没有恢复入口」这一点已在 2026-10-01 修掉（计时器/计数器进页面会接回**今天**
    //       未结束的那条会话，见 `probe_session_resume`）—— 但**按天过滤仍然必须**：
    //       没人会让一次宫缩计时跨夜挂着，隔天的会话不可能还在计时，
    //       不按天过滤就会让昨天的残留把今天的卡片永久标成「计时中」。
    var csResult = await db.queryOne(
      'SELECT id, session_date, start_time, created_at FROM contraction_session WHERE pregnancy_id = ? AND session_date = ? AND end_time IS NULL LIMIT 1',
      [pregnancy_id, todayStr]
    );
    // ⚠️ 第 179 轮：「计时中」不能只看「有未结束的会话」。空转超过 2 小时的那条
    //    （今天 16:30 记了最后一次、20:00 还挂着）进页面会被 `session-carry` 判成过期、
    //    照「最后一次记录的时刻」收尾 —— 首页却一直写「计时中…」，等于替一个早已停下的
    //    计时器宣称它还在走。这里用**同一个出处**（`services/session-carry.js`）判：
    //    `resumable` 才是计时中；过期则回 `contraction_stale`，两端首页如实写「上次计时停在 HH:MM」。
    var contractionActive = false;
    var contractionStale = null;
    if (csResult) {
      var lastCt = await db.queryOne(
        'SELECT MAX(created_at) AS t FROM contraction WHERE session_id = ?',
        [csResult.id]
      );
      var ctMeta = carry.carryMeta(
        csResult.session_date, todayStr, (lastCt && lastCt.t) || csResult.created_at, Date.now()
      );
      if (!ctMeta || ctMeta.resumable) {
        contractionActive = true;
      } else {
        contractionStale = {
          close_at_hms: ctMeta.close_at_hms,
          idle_minutes: ctMeta.idle_minutes,
          session_start_time: csResult.start_time || null
        };
      }
    }
    // 🔴 第 181 轮：胎动卡此前只有「今日 N 次」，没有「还在数 / 已停下」这层状态 ——
    //    宫缩卡 179 轮已经改用 `carryMeta` 判 `contraction_active` / `contraction_stale`，
    //    胎动卡却仍是一个纯数字：用户 08:00 开了一次计数、之后再没进过页面，
    //    首页显示「今日 4 次」像是已经记完了，而这条会话其实还挂着（end_time 为空），
    //    进计数器页才会被按「最后一次胎动的时刻」收尾。两卡同源、同一份判据：
    //    `resumable === true` 才是「计数中」；过期回 `fetal_stale`，两端首页如实写「上次计数停在 HH:MM」。
    //    ⚠️ 与宫缩一样按「今天」过滤：昨天的残留交给 `session-sweep`（第 180 轮），
    //       不按天过滤会让它把今天的卡片永久标成「计数中」。
    var fetalActive = false;
    var fetalStale = null;
    var fsResult = await db.queryOne(
      'SELECT id, session_date, start_time, created_at FROM fetal_movement_session WHERE pregnancy_id = ? AND session_date = ? AND end_time IS NULL ORDER BY start_time DESC LIMIT 1',
      [pregnancy_id, todayStr]
    );
    if (fsResult) {
      var lastFm = await db.queryOne(
        'SELECT MAX(timestamp) AS t FROM fetal_movement WHERE session_id = ?',
        [fsResult.id]
      );
      var fmMeta = carry.carryMeta(
        fsResult.session_date, todayStr, (lastFm && lastFm.t) || fsResult.created_at, Date.now()
      );
      if (!fmMeta || fmMeta.resumable) {
        fetalActive = true;
      } else {
        fetalStale = {
          close_at_hms: fmMeta.close_at_hms,
          idle_minutes: fmMeta.idle_minutes,
          session_start_time: fsResult.start_time || null
        };
      }
    }
    var upcomingReminders = await db.queryAll(
      'SELECT * FROM reminder WHERE pregnancy_id = ? AND is_enabled = 1 AND trigger_date BETWEEN ? AND ? AND (is_completed IS NULL OR is_completed = 0) ORDER BY trigger_date ASC LIMIT 5',
      [pregnancy_id, todayStr, weekLaterStr]
    );
    var checkupSchedule = loadJsonFile('checkup_schedule.json');
    var scheduleItems = Array.isArray(checkupSchedule) ? checkupSchedule : [];
    var upcomingCheckups = [];
    if (scheduleItems.length > 0) {
      upcomingCheckups = scheduleItems.filter(function(item) {
        return (item.week_start || 0) > gestationalAge.weeks;
      }).slice(0, 5).map(function(item) {
        var ws = item.week_start || 0;
        var estDate = pregnancy.last_period_date
          ? new Date(new Date(pregnancy.last_period_date).getTime() + ws * 7 * 24 * 60 * 60 * 1000)
          : null;
        return {
          id: item.id,
          name: item.name,
          week_start: ws,
          week_end: item.week_end || ws,
          items: item.items || [],
          estimated_date: estDate ? formatDate(estDate) : null,
          days_until: estDate ? Math.ceil((estDate - new Date(todayStr)) / (24 * 60 * 60 * 1000)) : null
        };
      });
      upcomingCheckups.sort(function(a, b) { return (a.days_until || 999) - (b.days_until || 999); });
    }
    var development = null;
    if (gestationalAge.weeks > 0) {
      var fetalDev = loadJsonFile('fetal_development.json');
      var devItems = Array.isArray(fetalDev) ? fetalDev : [];
      var devRaw = devItems.find(function(w) { return w.week === gestationalAge.weeks; }) ||
        devItems.find(function(w) { return w.week === Math.min(gestationalAge.weeks, 40); }) || null;
      if (devRaw) {
        development = {
          size: devRaw.size_metaphor || '',
          // 早期胚胎体重确实不到 1 克，显示「0g」会被当成 Bug（2026-12-09 用户点名）：
          // 0 一律说「不足1g」，不谎报也不清零。
          weight: (devRaw.weight_g || 0) >= 1000
            ? (devRaw.weight_g / 1000).toFixed(1) + 'kg'
            : ((devRaw.weight_g || 0) > 0 ? devRaw.weight_g + 'g' : '不足1g'),
          description: devRaw.development || '',
          tips: devRaw.tips || '',
          week: devRaw.week,
          length_cm: devRaw.length_cm,
          // 头臀长/身长必须跟着周数标出来：首页 8.7cm（CRL）与本周页「头脚长」曾
          // 被当成算错的两个数（2026-12-09 用户点名）。
          length_label: (devRaw.week || 0) >= 22 ? '身长' : '头臀长'
        };
      }
    }
    var fetalDevAll = loadJsonFile('fetal_development.json');
    var fetalDevelopmentCurve = (Array.isArray(fetalDevAll) ? fetalDevAll : []).map(function(item) {
      return { week: item.week, weight_g: item.weight_g || 0, length_cm: item.length_cm || 0, size: item.size_metaphor || '' };
    });
    var weightHistoryRows = await db.queryAll(
      'SELECT record_date, weight FROM daily_record WHERE pregnancy_id = ? AND weight IS NOT NULL ORDER BY record_date ASC LIMIT 50',
      [pregnancy_id]
    );
    var weightHistory = weightHistoryRows.filter(function(r) { return r.weight != null; }).map(function(r) { return { date: r.record_date, weight: r.weight }; });
    var lastCheckup = await db.queryOne(
      'SELECT * FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1 ORDER BY checkup_date DESC, created_at DESC LIMIT 1',
      [pregnancy_id]
    );
    // ⚠️ 读数时归一（老数据救援，2026-09-26 用户反馈「首页最近产检内容不对」）：
    //    ① 原查询没有 is_completed 过滤 ⇒「取消完成」过的记录照样被当成最近产检显示，
    //       还会挡住真正更早的有效记录；
    //    ② v0.0.28 及更早，后端「标记完成」用的是另一份 16 条排期（cs_00N 与界面的 15 条
    //       整体错位一项）⇒ 历史记录里存的是**邻居项目的名字与周数**：用户勾的是「大排畸」，
    //       存进去的却是「中期唐筛/无创DNA · 15 周」。这里按 notes 里的 [cs_xxx] 标记回
    //       当前排期表重解析名字与建议周数；解析不到的（用户自填记录等）保持原样。
    if (lastCheckup) {
      var lcMark = /\[(cs_[A-Za-z0-9_-]+)\]/.exec(String(lastCheckup.notes || ''));
      if (lcMark) {
        var lcItem = null;
        for (var ls = 0; ls < scheduleItems.length; ls++) {
          if (scheduleItems[ls].id === lcMark[1]) { lcItem = scheduleItems[ls]; break; }
        }
        // ⚠️ 只有「记录自述与条目对得上」才允许回填名字/周数（F4，2026-12-10）：
        //    [cs_00X] 是序号不是身份，排期从 16 条改 15 条后序号前移，
        //    一条真实的「8 周 B超检查胎心胎芽」会被重贴成「NT检查 · 11 周」。
        //    对不上就保留记录自己的 checkup_type / gestational_week —— 宁可显示旧名字，
        //    也不能把检查说成另一项。
        if (lcItem && checkupIdentity.tagIsFresh(lastCheckup, lcItem)) {
          lastCheckup.checkup_type = lcItem.name || lcItem.title || lastCheckup.checkup_type;
          if (lcItem.week_start != null) lastCheckup.gestational_week = lcItem.week_start;
        }
      }
    }
    var checklists = await db.queryAll(
      `SELECT c.type,
              COUNT(ci.id) as total,
              SUM(CASE WHEN ci.is_checked = 1 THEN 1 ELSE 0 END) as checked,
              SUM(CASE WHEN ci.is_mandatory = 1 THEN 1 ELSE 0 END) as mandatory_total,
              SUM(CASE WHEN ci.is_mandatory = 1 AND ci.is_checked = 1 THEN 1 ELSE 0 END) as mandatory_checked
       FROM checklist c
       LEFT JOIN checklist_item ci ON ci.checklist_id = c.id
       WHERE c.pregnancy_id = ?
       GROUP BY c.type`,
      [pregnancy_id]
    );
    var totalItems = 0, checkedItems = 0, mandatoryTotal = 0, mandatoryChecked = 0;
    for (var ci = 0; ci < checklists.length; ci++) {
      totalItems += checklists[ci].total || 0;
      checkedItems += (checklists[ci].checked || 0);
      mandatoryTotal += checklists[ci].mandatory_total || 0;
      mandatoryChecked += checklists[ci].mandatory_checked || 0;
    }
    var todayTodos = await db.queryAll(
      'SELECT * FROM reminder WHERE pregnancy_id = ? AND trigger_date BETWEEN ? AND ? AND is_enabled = 1 AND (is_completed IS NULL OR is_completed = 0) ORDER BY trigger_date ASC LIMIT 20',
      [pregnancy_id, todayStr, monthLaterStr]
    );
    // 🔴 给 reminder 行补上统一字段（name / type / days_until），必须做，两个原因：
    // ① 下面的去重按 `name + type` 算 key —— 以前直接 SELECT *，行里没有这两个字段，
    //    多条 reminder 的 key 全是 "| " ⇒ **被当成重复只留第一条**（存量 bug：用户建多条
    //    手动待办也会被吞，2026-09-30 计划改造的端到端探针抓到）。
    // ② type 用 'reminder'：完成时前端走 reminderApi.complete；「这是计划」的身份
    //    靠 reminder_type='plan' 标识，前端靠它显示「计划」标签并分组今日/孕期。
    todayTodos = todayTodos.map(function(r) {
      return {
        id: r.id,
        name: r.title,
        title: r.title,
        type: 'reminder',
        reminder_type: r.reminder_type,
        trigger_date: r.trigger_date,
        trigger_time: r.trigger_time,
        priority: r.priority,
        notes: r.notes,
        is_enabled: r.is_enabled,
        is_completed: r.is_completed || 0,
        days_until: r.trigger_date
          ? Math.ceil((new Date(r.trigger_date) - new Date(todayStr)) / (24 * 60 * 60 * 1000))
          : null
      };
    });

    // 完成口径（与产检页「周区间命中 ∪ [cs_xxx] 标记命中」一致），供下方「产检提醒」与
    // 「产检建议」共用 —— 两个列表都不能把已完成的项目再当成待办/建议列出来。
    // （旧实现只有「周数精确相等」一条路：历史错位记录（周数被写成了邻居项目的）匹配不上，
    //   已做过的项目会一直赖在首页建议里。）
    var completedRowsAll = await db.queryAll(
      'SELECT gestational_week, notes, checkup_date, checkup_type FROM prenatal_checkup WHERE pregnancy_id = ? AND is_completed = 1',
      [pregnancy_id]
    );
    // 与产检页同一把尺子（checkupIdentity）：陈旧 [cs_00X] 标记不认，交给周区间命中兜底
    var identity = checkupIdentity.summarizeCompleted(completedRowsAll, scheduleItems);
    var completedWeeksSet = {};
    identity.weeks.forEach(function (w) { completedWeeksSet[w] = true; });
    var completedItemIdSet = {};
    identity.ids.forEach(function (id) { completedItemIdSet[id] = true; });
    var isScheduleItemDone = function (sitem) {
      var ws = sitem.week_start || 0;
      var we = sitem.week_end || ws;
      for (var w = ws; w <= we; w++) { if (completedWeeksSet[w]) return true; }
      return !!completedItemIdSet[sitem.id];
    };

    // 合并产检提醒：未来一个月内应该做的产检
    var checkupReminders = [];
    if (scheduleItems.length > 0 && gestationalAge.weeks > 0) {
      var lmpForCheckup = pregnancy.last_period_date ? new Date(pregnancy.last_period_date) : null;
      for (var ci = 0; ci < scheduleItems.length; ci++) {
        var citem = scheduleItems[ci];
        var cws = citem.week_start || 0;
        // 跳过已完成的
        if (isScheduleItemDone(citem)) continue;
        // 显示当前孕周前后4周内（覆盖约一个月）
        if (cws < gestationalAge.weeks - 2 || cws > gestationalAge.weeks + 6) continue;
        var cEstDate = lmpForCheckup ? new Date(lmpForCheckup.getTime() + cws * 7 * 24 * 60 * 60 * 1000) : null;
        var cDaysUntil = cEstDate ? Math.ceil((cEstDate - new Date(todayStr)) / (24 * 60 * 60 * 1000)) : null;
        checkupReminders.push({
          id: 'cu_' + citem.id,
          name: (citem.name || citem.title || '产检') + (cDaysUntil !== null && cDaysUntil >= 0 ? ' (还有' + cDaysUntil + '天)' : ''),
          type: 'checkup_reminder',
          trigger_date: cEstDate ? formatDate(cEstDate) : todayStr,
          is_enabled: 1,
          is_completed: 0,
          days_until: cDaysUntil,
          week_start: cws
        });
      }
      checkupReminders.sort(function(a, b) { return (a.days_until || 999) - (b.days_until || 999) });
    }

    // 自定义产检：未来一个月内未完成的自定义产检
    var customCheckups = await db.queryAll(
      "SELECT * FROM custom_checkup WHERE pregnancy_id = ? AND is_completed = 0 AND checkup_date BETWEEN ? AND ? ORDER BY checkup_date ASC LIMIT 10",
      [pregnancy_id, todayStr, monthLaterStr]
    );
    var customCheckupReminders = [];
    for (var cc = 0; cc < customCheckups.length; cc++) {
      var citem = customCheckups[cc];
      var cDaysUntil = citem.checkup_date ? Math.ceil((new Date(citem.checkup_date) - new Date(todayStr)) / (24 * 60 * 60 * 1000)) : null;
      customCheckupReminders.push({
        id: 'custom_' + citem.id,
        name: citem.name + (cDaysUntil !== null && cDaysUntil >= 0 ? ' (还有' + cDaysUntil + '天)' : ''),
        type: 'custom_checkup',
        trigger_date: citem.checkup_date,
        is_enabled: 1,
        is_completed: 0,
        days_until: cDaysUntil
      });
    }

    // 合并计划记录：未来一个月内有计划的记录
    var planRecords = await db.queryAll(
      "SELECT id, record_date, plan_text FROM daily_record WHERE pregnancy_id = ? AND plan_text IS NOT NULL AND plan_text != '' AND record_date BETWEEN ? AND ? ORDER BY record_date ASC LIMIT 10",
      [pregnancy_id, todayStr, monthLaterStr]
    );
    var planReminders = [];
    for (var pr = 0; pr < planRecords.length; pr++) {
      var prec = planRecords[pr];
      var isToday = prec.record_date === todayStr;
      planReminders.push({
        id: 'plan_' + prec.id,
        name: prec.plan_text,
        type: 'plan',
        trigger_date: prec.record_date,
        is_enabled: 1,
        is_completed: isToday && todayRecord && todayRecord.is_plan_done ? 1 : 0,
        days_until: isToday ? 0 : Math.ceil((new Date(prec.record_date) - new Date(todayStr)) / (24 * 60 * 60 * 1000))
      });
    }

    // 今日计划（单独处理，优先显示）
    var planReminder = null;
    if (todayRecord && todayRecord.plan_text) {
      planReminder = {
        id: 'plan_today',
        name: todayRecord.plan_text,
        type: 'plan',
        trigger_date: todayStr,
        is_enabled: 1,
        is_completed: todayRecord.is_plan_done ? 1 : 0,
        days_until: 0
      };
    }

    // 合并所有提醒（未来一个月）
    var allTodos = [].concat(todayTodos || []);
    if (planReminder) allTodos.push(planReminder);
    // 添加其他日期的计划（排除已添加的今日计划）
    for (var pri = 0; pri < planReminders.length; pri++) {
      if (planReminders[pri].id !== 'plan_today') allTodos.push(planReminders[pri]);
    }
    allTodos = allTodos.concat(checkupReminders.slice(0, 8)); // 最多8条产检提醒
    allTodos = allTodos.concat(customCheckupReminders); // 自定义产检

    // 去重：按 name + type 组合去重，保留第一条（reminder 表优先）
    var seenKeys = {};
    var uniqueTodos = [];
    for (var di = 0; di < allTodos.length; di++) {
      var item = allTodos[di];
      var dedupeKey = (item.name || '') + '|' + (item.type || '');
      if (!seenKeys[dedupeKey]) {
        seenKeys[dedupeKey] = true;
        uniqueTodos.push(item);
      }
    }
    allTodos = uniqueTodos;

    logger.info('dashboard', `GET /dashboard - today_todos merged: ${allTodos.length} total (${todayTodos.length} reminders + ${planReminders.length} plans + ${checkupReminders.length} checkups + ${customCheckupReminders.length} custom)`);

    var recommendedTodos = [];
    if (gestationalAge.weeks > 0 && scheduleItems.length > 0) {
      var minWeek = Math.max(0, gestationalAge.weeks - 2);
      var maxWeek = gestationalAge.weeks + 4;
      var lmpDate = pregnancy.last_period_date ? new Date(pregnancy.last_period_date) : null;
      var todayDate = new Date(todayStr);
      recommendedTodos = scheduleItems.filter(function(item) {
        var ws = item.week_start || 0;
        if (isScheduleItemDone(item)) return false; // 已完成的（含历史标记）不再建议去做
        return ws >= minWeek && ws <= maxWeek;
      }).slice(0, 5).map(function(item) {
        var ws = item.week_start || 0;
        var estD = lmpDate ? new Date(lmpDate.getTime() + ws * 7 * 24 * 60 * 60 * 1000) : null;
        var daysUntil = estD ? Math.ceil((estD - todayDate) / (24 * 60 * 60 * 1000)) : null;
        return {
          id: 'rec_checkup_' + item.id,
          name: item.name || item.title,
          type: 'checkup',
          is_mandatory: item.is_mandatory !== false,
          week_range: String(ws),
          due_hint: ws ? '约孕' + ws + '周' : '',
          estimated_date: estD ? formatDate(estD) : null,
          days_until: daysUntil,
          schedule_items: item.items || []
        };
      });
      recommendedTodos.sort(function(a, b) { return (a.days_until || 999) - (b.days_until || 999); });
    }
    res.json({
      code: 0,
      data: {
        has_pregnancy: true,
        has_today_record: hasTodayRecord,
        fetal_movement_count: fetalMovementCount,
        fetal_movement_sessions: fetalMovementSessions,
        // 第 182 轮：当天汇总列里「不在会话明细里」的次数（手填/改过），首页卡片据此写「含手填 N 次」
        fetal_movement_session_total: fetalMovementCount,
        fetal_manual_count: fetalManualCount,
        // 第 181 轮：与宫缩卡同一份判据（`session-carry`），让首页胎动卡也能说「计数中 / 上次计数停在 HH:MM」
        fetal_active: fetalActive,
        fetal_stale: fetalStale,
        contraction_sessions: contractionSessions,
        contraction_session_total: contractionSessionTotal,
        contraction_manual_count: contractionManualCount,
        contraction_active: contractionActive,
        contraction_stale: contractionStale,
        pregnancy: {
          id: pregnancy.id,
          due_date: pregnancy.due_date,
          baby_name: pregnancy.baby_name,
          last_period_date: pregnancy.last_period_date
        },
        gestational_age: {
          weeks: gestationalAge.weeks,
          days: gestationalAge.days,
          total_days: gestationalAge.totalDays,
          days_until_due: daysUntilDue,
          trimester: trimester,
          stage_key: stageKey
        },
        today_record: todayRecord,
        upcoming_reminders: upcomingReminders,
        upcoming_checkups: upcomingCheckups,
        development: development,
        fetal_development_curve: fetalDevelopmentCurve,
        weight_history: weightHistory,
        last_checkup: lastCheckup,
        checklist_progress: {
          total: totalItems,
          checked: checkedItems,
          percentage: totalItems > 0 ? Math.round((checkedItems / totalItems) * 100) : 0,
          mandatory_total: mandatoryTotal,
          mandatory_checked: mandatoryChecked,
          mandatory_percentage: mandatoryTotal > 0 ? Math.round((mandatoryChecked / mandatoryTotal) * 100) : 0,
          checklists: checklists.map(function(c) {
            var ct = c.total || 0;
            var cc = c.checked || 0;
            var mt = c.mandatory_total || 0;
            var mc = c.mandatory_checked || 0;
            return {
              id: c.type, name: c.type, type: c.type,
              total: ct, checked: cc,
              percentage: ct > 0 ? Math.round((cc / ct) * 100) : 0,
              mandatory_total: mt, mandatory_checked: mc,
              mandatory_percentage: mt > 0 ? Math.round((mc / mt) * 100) : 0
            };
          })
        },
        today_todos: allTodos,
        recommended_todos: recommendedTodos
      },
      message: 'success'
    });
  } catch (error) {
    logger.error('dashboard', 'GET /dashboard error', error);
    res.json({ code: 1001, data: null, message: error.message });
  }
});

module.exports = router;
