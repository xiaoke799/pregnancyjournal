/**
 * 推送渠道路由工厂
 *
 * 企业微信与飞书的「配置/测试/状态/记录」路由结构完全一致，只是渠道不同，
 * 因此共用同一个工厂产出 /wecom/* 与 /feishu/* 两套路由。
 * 所有真正的逻辑都在 services/push-engine.js 里。
 */
const express = require('express');
const engine = require('../services/push-engine');
const { requireAdmin } = require('../middleware/auth');
const config = require('../config');

// P3-127：推送路由的入参边界。
//   · limit 只认十进制正整数（1..2000），小数 / 科学计数 / 十六进制 / 数组回默认 300；
//   · filter 只认 all/today/week7；数组、对象、控制字符归一为 all；
//   · send-checkup-reminder 的 query 字段只收单行文本并限长，数组不再被模板拼成 a,b；
//     日志标题不再出现 `产检提醒: undefined`；日期字段非法直接拒绝而不发错误提醒；
//   · 保存配置仅接受普通对象；pregnancy_id / 记录 id 严校验后才交给 push-engine。
const BAD_CHAR_TEST_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;
const BAD_CHAR_GLOBAL_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/g;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 严格解析推送日志 limit：十进制正整数、上限 2000，其余默认 300。 */
function parsePushLogLimit(raw) {
  let n = null;
  if (typeof raw === 'number') {
    n = Number.isSafeInteger(raw) ? raw : null;
  } else if (typeof raw === 'string') {
    const s = raw.trim();
    if (/^\d+$/.test(s)) {
      const v = Number(s);
      n = Number.isSafeInteger(v) ? v : Number.MAX_SAFE_INTEGER;
    }
  }
  if (n === null || n < 1) return 300;
  return Math.min(n, 2000);
}

/** 推送日志过滤口径只认 all / today / week7，其余（含数组/对象）归一为 all。 */
function normalizePushFilter(raw) {
  if (typeof raw !== 'string') return 'all';
  const s = raw.trim();
  return (s === 'today' || s === 'week7') ? s : 'all';
}

/** 单行文本清洗：去控制/零宽字符、合并空白、按码点限长；非字符串返回 ''。 */
function cleanQueryText(raw, maxLen) {
  if (typeof raw !== 'string') return '';
  let s = raw.replace(BAD_CHAR_GLOBAL_RE, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  if (chars.length > maxLen) s = chars.slice(0, maxLen).join('');
  return s;
}

/** pregnancy_id 只收非空字符串（trim、≤128 码点、无控制字符）；非法返回 null。 */
function normalizePregnancyId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || Array.from(s).length > 128 || BAD_CHAR_TEST_RE.test(s)) return null;
  return s;
}

/** 推送记录 / 路径 id 只收干净字符串（≤128 码点）；非法返回 null。 */
function normalizeLogId(raw) {
  if (typeof raw !== 'string') return null;
  const s = raw.trim();
  if (!s || Array.from(s).length > 128 || BAD_CHAR_TEST_RE.test(s)) return null;
  return s;
}

/** 产检提醒 query 归一：缺省名称回落「产检」，日期非法则给出 error。 */
function parseCheckupReminderQuery(query) {
  const q = isPlainObject(query) ? query : {};
  const name = cleanQueryText(q.checkup_name, 60) || '产检';
  const gestationalWeek = cleanQueryText(q.gestational_week, 24);
  const checkupDate = cleanQueryText(q.checkup_date, 10);
  const items = cleanQueryText(q.items, 200);
  if (checkupDate && !config.isValidDate(checkupDate)) {
    return { error: 'checkup_date 不是合法日期（应为 YYYY-MM-DD）' };
  }
  return { data: { name, gestational_week: gestationalWeek, checkup_date: checkupDate, items } };
}

function buildCheckupReminderContent(fields) {
  let content = '📋 产检提醒\n';
  content += `${fields.name}\n`;
  if (fields.gestational_week) content += `孕${fields.gestational_week}周\n`;
  if (fields.checkup_date) content += `计划日期: ${fields.checkup_date}\n`;
  if (fields.items) content += `检查项目: ${fields.items}\n`;
  return content;
}

function createChannelRouter(channelKey) {
  const router = express.Router();
  const channel = engine.getChannel(channelKey);
  if (!channel) throw new Error(`未知推送渠道: ${channelKey}`);
  const base = `/${channelKey}`;

  /** 获取配置状态 */
  router.get(`${base}/status`, async (req, res) => {
    try {
      const { status } = engine.channelStatus(channelKey);
      res.json({ code: 0, data: { configured: !!engine.readChannelConfig(channelKey).webhook_url, status } });
    } catch (e) {
      res.json({ code: 1001, data: null, message: e.message });
    }
  });

  /** 获取当前配置（URL 脱敏） */
  router.get(`${base}/config`, async (req, res) => {
    try {
      res.json({ code: 0, data: engine.channelConfigSummary(channelKey) });
    } catch (e) {
      res.json({ code: 1001, data: null, message: e.message });
    }
  });

  /**
   * 保存配置或仅更新偏好。
   *
   * 🔴 需管理员（2026-09-30 上架前加固 B2）：这里写的是**全家人共用的推送通道密钥**
   *    （webhook_url 等），改掉会影响所有人收到的提醒，也能把数据指向外部地址
   *    ⇒ 属「改推送配置」，收进整体性/破坏性操作那一档。
   * ⚠️ 只锁**写入**。GET /status、GET /config（URL 脱敏）与 send-test / daily-push /
   *    retry 都保持原样：前者是只读展示，后者是操作触发（最坏就是多发一条通知，不是破坏性），
   *    拦了反而让家人用不了设置页里的正常按钮。
   */
  router.post(`${base}/config`, requireAdmin, async (req, res) => {
    try {
      if (!isPlainObject(req.body)) {
        return res.json({ code: 1001, data: null, message: '请求内容格式不正确' });
      }
      const r = await engine.saveChannelConfig(channelKey, req.body);
      if (r.cleared) {
        return res.json({ code: 0, data: { configured: false, cleared: true }, message: r.message });
      }
      res.json({ code: 0, data: { configured: true, test_failed: !!r.test_failed }, message: r.message });
    } catch (e) {
      res.json({ code: e.code || 1001, data: null, message: e.message });
    }
  });

  /** 发送测试消息 */
  router.post(`${base}/send-test`, async (req, res) => {
    try {
      const r = await engine.sendTestMessage(channelKey);
      res.json({ code: 0, data: null, message: r.message });
    } catch (e) {
      res.json({ code: 1002, data: null, message: e.message });
    }
  });

  /** 手动推送本渠道（首页按钮走 /push/daily-push 会推到全部渠道） */
  router.post(`${base}/daily-push`, async (req, res) => {
    try {
      const body = req.body;
      if (body !== undefined && body !== null && !isPlainObject(body)) {
        return res.json({ code: 1001, data: null, message: '请求内容格式不正确' });
      }
      let pregnancyId;
      if (isPlainObject(body) && body.pregnancy_id !== undefined && body.pregnancy_id !== null && body.pregnancy_id !== '') {
        pregnancyId = normalizePregnancyId(body.pregnancy_id);
        if (!pregnancyId) {
          return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
        }
      }
      const r = await engine.manualPushChannel(channelKey, pregnancyId);
      if (r.skipped) return res.json({ code: 0, data: null, message: r.message });
      res.json({ code: 0, data: null, message: r.message });
    } catch (e) {
      res.json({ code: e.code || 1002, data: null, message: e.message });
    }
  });

  /** 本渠道的推送记录 */
  router.get(`${base}/push-logs`, async (req, res) => {
    try {
      const q = isPlainObject(req.query) ? req.query : {};
      const limit = parsePushLogLimit(q.limit);
      const filter = normalizePushFilter(q.filter);
      const rows = engine.queryPushLogs(filter, channelKey, limit);
      res.json({ code: 0, data: rows, message: 'success' });
    } catch (e) {
      res.json({ code: 1001, data: null, message: e.message });
    }
  });

  /** 重试（兼容旧路径，记录自带渠道信息） */
  router.post(`${base}/retry/:id`, async (req, res) => {
    try {
      const id = normalizeLogId(req.params && req.params.id);
      if (!id) return res.json({ code: 1001, data: null, message: '推送记录 id 无效' });
      const r = await engine.retryLog(id);
      res.json({ code: 0, data: null, message: r.message });
    } catch (e) {
      res.json({ code: e.code || 1002, data: null, message: e.message });
    }
  });

  /** 手动发送一条产检提醒（保留旧接口，目前前端未调用） */
  router.post(`${base}/send-checkup-reminder`, async (req, res) => {
    try {
      const cfg = engine.readChannelConfig(channelKey);
      if (!cfg.webhook_url) return res.json({ code: 1001, data: null, message: `请先配置${channel.name} Webhook 地址` });
      const parsed = parseCheckupReminderQuery(req.query);
      if (parsed.error) return res.json({ code: 1001, data: null, message: parsed.error });
      const fields = parsed.data;
      const content = buildCheckupReminderContent(fields);

      const logId = await engine.recordPushLog('checkup', `产检提醒: ${fields.name}`, 'pending', null, null, channelKey);
      try {
        await engine.sendChannelMessage(channelKey, cfg, content);
        await engine.finishPushLog(logId, 'success', null, content);
        res.json({ code: 0, data: null, message: '提醒已发送' });
      } catch (sendErr) {
        await engine.finishPushLog(logId, 'failed', sendErr.message, content);
        res.json({ code: 1002, data: null, message: sendErr.message });
      }
    } catch (e) {
      res.json({ code: 1002, data: null, message: e.message });
    }
  });

  return router;
}

module.exports = {
  createChannelRouter,
  _parsePushLogLimit: parsePushLogLimit,
  _normalizePushFilter: normalizePushFilter,
  _cleanQueryText: cleanQueryText,
  _normalizePregnancyId: normalizePregnancyId,
  _normalizeLogId: normalizeLogId,
  _parseCheckupReminderQuery: parseCheckupReminderQuery,
  _buildCheckupReminderContent: buildCheckupReminderContent,
};
