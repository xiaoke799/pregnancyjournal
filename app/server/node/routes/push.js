/**
 * 推送通用路由（跨渠道）
 *
 * 各渠道自己的配置接口在 /wecom/* 与 /feishu/*；这里放「不区分渠道」的操作：
 *   GET  /push/channels            所有渠道的配置摘要 + 状态
 *   GET  /push/logs?filter=&channel=  推送记录（可跨渠道，也可按渠道过滤）
 *   POST /push/retry/:id           重试某条记录（渠道由记录自身决定）
 *   POST /push/test/:channel       指定渠道发测试消息
 *   POST /push/daily-push          手动推送到所有已启用渠道（首页按钮）
 *
 * P3-127：limit / filter / channel / pregnancy_id / 记录 id 统一走严格解析；
 *         非数组的 channelList / results 兜底为空数组，错误文案压成单行并限长。
 */
const express = require('express');
const router = express.Router();
const engine = require('../services/push-engine');
const {
  _parsePushLogLimit: parsePushLogLimit,
  _normalizePushFilter: normalizePushFilter,
  _cleanQueryText: cleanQueryText,
  _normalizePregnancyId: normalizePregnancyId,
  _normalizeLogId: normalizeLogId,
} = require('./push-channel-router');

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function shortError(e, fallback) {
  const msg = e && typeof e.message === 'string' ? cleanQueryText(e.message, 300) : '';
  return msg || fallback;
}

/** 所有渠道的配置与状态 */
router.get('/push/channels', (req, res) => {
  try {
    const rawList = engine.channelList();
    const list = Array.isArray(rawList) ? rawList : [];
    const data = list.map((ch) => {
      const summary = engine.channelConfigSummary(ch.key);
      const { status } = engine.channelStatus(ch.key);
      return { ...summary, status };
    });
    res.json({ code: 0, data });
  } catch (e) {
    res.json({ code: 1001, data: null, message: shortError(e, '读取推送渠道失败') });
  }
});

/** 推送记录 */
router.get('/push/logs', (req, res) => {
  try {
    const q = isPlainObject(req.query) ? req.query : {};
    const limit = parsePushLogLimit(q.limit);
    const filter = normalizePushFilter(q.filter);
    const channel = cleanQueryText(q.channel, 64);
    const rows = engine.queryPushLogs(filter, channel, limit);
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: shortError(e, '读取推送记录失败') });
  }
});

/** 重试某条推送记录 */
router.post('/push/retry/:id', async (req, res) => {
  try {
    const id = normalizeLogId(req.params && req.params.id);
    if (!id) return res.json({ code: 1001, data: null, message: '推送记录 id 无效' });
    const r = await engine.retryLog(id);
    res.json({ code: 0, data: null, message: r.message });
  } catch (e) {
    res.json({ code: e.code || 1002, data: null, message: shortError(e, '重试失败') });
  }
});

/** 指定渠道发送测试消息 */
router.post('/push/test/:channel', async (req, res) => {
  try {
    const channel = cleanQueryText(req.params && req.params.channel, 40);
    if (!channel || !/^[A-Za-z0-9_]+$/.test(channel)) {
      return res.json({ code: 1001, data: null, message: '未知推送渠道' });
    }
    const r = await engine.sendTestMessage(channel);
    res.json({ code: 0, data: null, message: r.message });
  } catch (e) {
    res.json({ code: 1002, data: null, message: shortError(e, '测试消息发送失败') });
  }
});

/** 手动推送到所有已启用渠道 */
router.post('/push/daily-push', async (req, res) => {
  try {
    const body = req.body;
    if (body !== undefined && body !== null && !isPlainObject(body)) {
      return res.json({ code: 1001, data: null, message: '请求内容格式不正确' });
    }
    const rawId = isPlainObject(body) ? body.pregnancy_id : undefined;
    if (rawId === undefined || rawId === null || rawId === '') {
      return res.json({ code: 1001, data: null, message: '缺少pregnancy_id' });
    }
    const pregnancyId = normalizePregnancyId(rawId);
    if (!pregnancyId) {
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 格式不正确' });
    }

    const rawResults = await engine.pushToAllChannels(pregnancyId, 'manual');
    const results = Array.isArray(rawResults) ? rawResults : [];
    if (results.length === 0) {
      return res.json({ code: 1002, data: { results: [] }, message: '推送渠道未返回结果' });
    }
    const safeResults = results.map((r) => {
      const item = (r && typeof r === 'object') ? r : {};
      const name = cleanQueryText(item.name, 40) || '未知渠道';
      const out = { ...item, name };
      if (typeof item.message === 'string') out.message = cleanQueryText(item.message, 300) || '发送失败';
      return out;
    });
    const failed = safeResults.filter(r => !r.success);
    const okNames = safeResults.filter(r => r.success).map(r => r.name).join('、');

    if (failed.length === 0) {
      return res.json({ code: 0, data: { results: safeResults, partial_failed: false }, message: `已推送到 ${okNames}` });
    }
    // 部分渠道失败：整体仍算成功（有渠道收到了），但把失败原因带给用户
    res.json({
      code: 0,
      data: { results: safeResults, partial_failed: true },
      message: `已推送到 ${okNames}；${failed.map(f => `${f.name}失败：${f.message || '发送失败'}`).join('；')}`,
    });
  } catch (e) {
    res.json({ code: e && e.noChannel ? 1001 : 1002, data: null, message: shortError(e, '推送失败') });
  }
});

module.exports = router;