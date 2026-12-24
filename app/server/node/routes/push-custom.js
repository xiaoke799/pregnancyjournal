/**
 * 自定义推送出口路由（多条用户自填 API）
 *
 * 挂载点：server.js `/push/custom`
 *   GET    /push/custom                列出所有出口（地址脱敏）
 *   GET    /push/custom/placeholders   模板可用占位符说明
 *   POST   /push/custom                新建（requireAdmin）
 *   PUT    /push/custom/:id            修改（requireAdmin；只传 enabled/push_* 就是改偏好）
 *   DELETE /push/custom/:id            删除（requireAdmin）
 *   POST   /push/custom/:id/test       发一条测试消息
 *   POST   /push/custom/:id/daily-push 手动推本出口
 *   GET    /push/custom/:id/logs       本出口的推送记录
 *
 * ⚠️ 写操作全部 requireAdmin：和内置渠道一致 —— 改的是全家共用的出口地址，
 *    能改就等于能把提醒指到任意服务器（也是 SSRF 的入口）。
 *    测试发送 / 手动推送 / 记录查询不锁：最坏是多发一条通知，不是破坏性。
 */
const express = require('express');
const engine = require('../services/push-engine');
const customPush = require('../services/push-custom');
const { requireAdmin } = require('../middleware/auth');

const router = express.Router();
// ⚠️ 路径一律写字面量：verify_api_contracts 是**静态解析** `router.x('...')` 的，
// 用常量拼接它看不见 ⇒ 前端调了、后端也有，契约套件却判红。

function fail(res, e, code = 1001) {
  return res.json({ code: e.code || code, data: null, message: e.message });
}

/** 列出所有自定义出口 */
router.get('/push/custom', (req, res) => {
  try {
    const list = customPush.listEndpoints().map(customPush.summary);
    res.json({ code: 0, data: { endpoints: list, max: customPush.MAX_ENDPOINTS }, message: 'success' });
  } catch (e) {
    fail(res, e);
  }
});

/** 模板占位符说明（设置页「插入占位符」用，避免前端各写一份文案） */
router.get('/push/custom/placeholders', (req, res) => {
  res.json({
    code: 0,
    data: {
      placeholders: customPush.PLACEHOLDERS,
      default_body_template: customPush.DEFAULT_BODY_TEMPLATE,
      max_endpoints: customPush.MAX_ENDPOINTS,
      // 可选「类型」：内置协议可以直接多实例（多个 Bark = 多台手机各一条）
      presets: customPush.presetOptions(),
    },
    message: 'success',
  });
});

/** 新建 */
router.post('/push/custom', requireAdmin, (req, res) => {
  try {
    const ep = customPush.createEndpoint(req.body || {});
    res.json({ code: 0, data: customPush.summary(ep), message: '已添加，建议先点「测试发送」确认能收到' });
  } catch (e) {
    fail(res, e);
  }
});

/** 修改（含只改开关偏好） */
router.put('/push/custom/:id', requireAdmin, (req, res) => {
  try {
    const ep = customPush.updateEndpoint(req.params.id, req.body || {});
    res.json({ code: 0, data: customPush.summary(ep), message: '已保存' });
  } catch (e) {
    fail(res, e);
  }
});

/** 删除 */
router.delete('/push/custom/:id', requireAdmin, (req, res) => {
  try {
    customPush.deleteEndpoint(req.params.id);
    res.json({ code: 0, data: null, message: '已删除这条自定义推送' });
  } catch (e) {
    fail(res, e);
  }
});

/** 测试发送（复用引擎的测试链路：写 push_log、走重试） */
router.post('/push/custom/:id/test', async (req, res) => {
  try {
    const key = customPush.keyOf(String(req.params.id).replace(customPush.KEY_PREFIX, ''));
    if (!engine.getChannel(key)) throw Object.assign(new Error('这条自定义推送不存在（可能已删除）'), { code: 1004 });
    const r = await engine.sendTestMessage(key);
    res.json({ code: 0, data: null, message: r.message });
  } catch (e) {
    fail(res, e, 1002);
  }
});

/** 手动推本出口 */
router.post('/push/custom/:id/daily-push', async (req, res) => {
  try {
    const key = customPush.keyOf(String(req.params.id).replace(customPush.KEY_PREFIX, ''));
    if (!engine.getChannel(key)) throw Object.assign(new Error('这条自定义推送不存在（可能已删除）'), { code: 1004 });
    const r = await engine.manualPushChannel(key, req.body && req.body.pregnancy_id);
    res.json({ code: 0, data: null, message: r.message });
  } catch (e) {
    fail(res, e, 1002);
  }
});

/** 本出口的推送记录 */
router.get('/push/custom/:id/logs', (req, res) => {
  try {
    const raw = Number(req.query.limit);
    const limit = Number.isFinite(raw) && raw > 0 ? Math.min(raw, 2000) : 300;
    const key = customPush.keyOf(String(req.params.id).replace(customPush.KEY_PREFIX, ''));
    const rows = engine.queryPushLogs(req.query.filter || 'all', key, limit);
    res.json({ code: 0, data: rows, message: 'success' });
  } catch (e) {
    fail(res, e);
  }
});

module.exports = router;