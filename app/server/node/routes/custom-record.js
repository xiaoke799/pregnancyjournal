const express = require('express');
const router = express.Router();
const db = require('../db');
const logger = require('../logger');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js
const { serialize } = require('../services/write-queue');
const {
  MAX_TYPES,
  COLORS,
  validatePayload,
  normalizeStoredTypes,
  sameName,
  generateTypeId,
  MAX_SYMPTOMS,
  validateSymptomPayload,
  normalizeStoredSymptoms,
} = require('../services/custom-record-rules');

/**
 * 自定义记录条目（2026-12-22 用户需求）
 *
 * 用户可自己定义记录项（名称 / 数值·文本·选项 / 单位 / 选项清单 / 图标），
 * 定义存 app_config（key = custom_record_types，JSON 数组），每天的取值存
 * daily_record.custom_records（TEXT，JSON 对象 { <typeId>: 数值或字符串 }）。
 *
 * 为什么定义放 app_config 而不新建表：
 *   · 定义本身就是一份小小的配置（最多 MAX_TYPES 条），不需要按孕期隔离；
 *   · app_config 已在备份导出/恢复的白名单里，不用再动 ALL_TABLES / TABLE_COLUMNS；
 *   · 每天的取值放 daily_record 的新列，跟着每日记录的导出 / 恢复 / CSV 一起走。
 *
 * ⚠️ 删除一个自定义记录项**不清理** daily_record.custom_records 里的历史取值：
 *    与「隐藏记录项」同口径 —— 只是不再显示，重新建一个同名项也不会复活旧值（id 变了）。
 *
 * P3-119（2026-12-23）：校验/归一化收进 services/custom-record-rules.js（唯一真源），
 *   路由只负责持久化与 HTTP；新建 id 改为显式查重的 cr_+12hex；错误响应统一固定中文文案，
 *   不再把 SQLite/内部异常原文回给前端。
 */

const CONFIG_KEY = 'custom_record_types';
// 自定义症状（2026-12-25 用户需求）：存 app_config 的字符串数组，随 app_config 一起进备份/恢复；
// 每天的取值仍走 daily_record.symptoms（字符串数组），删除自定义症状不清理历史记录。
const CONFIG_KEY_SYMPTOMS = 'custom_symptoms';

/** 读定义（坏数据一律归一/丢弃，不让一份脏 JSON 把接口打挂） */
function loadTypes() {
  const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [CONFIG_KEY]);
  if (!row || !row.value) return [];
  let parsed;
  try { parsed = JSON.parse(row.value); } catch (e) { return []; }
  return normalizeStoredTypes(parsed);
}

/** 写定义（调用方必须已包在 serialize 里） */
function saveTypes(list) {
  const value = JSON.stringify(list);
  const existing = db.queryOne('SELECT id FROM app_config WHERE key = ?', [CONFIG_KEY]);
  if (existing) {
    db.run('UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [value, existing.id]);
  } else {
    db.run(
      'INSERT INTO app_config (id, key, value, description, created_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [db.generateId(), CONFIG_KEY, value, '自定义记录条目定义']
    );
  }
}

/** 读自定义症状（坏数据同样归一/丢弃，不让脏 JSON 把接口打挂） */
function loadSymptoms() {
  const row = db.queryOne('SELECT value FROM app_config WHERE key = ?', [CONFIG_KEY_SYMPTOMS]);
  if (!row || !row.value) return [];
  let parsed;
  try { parsed = JSON.parse(row.value); } catch (e) { return []; }
  return normalizeStoredSymptoms(parsed);
}

/** 写自定义症状（调用方必须已包在 serialize 里） */
function saveSymptoms(list) {
  const value = JSON.stringify(list);
  const existing = db.queryOne('SELECT id FROM app_config WHERE key = ?', [CONFIG_KEY_SYMPTOMS]);
  if (existing) {
    db.run('UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [value, existing.id]);
  } else {
    db.run(
      'INSERT INTO app_config (id, key, value, description, created_at, updated_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
      [db.generateId(), CONFIG_KEY_SYMPTOMS, value, '自定义症状定义']
    );
  }
}

// 列表：返回全部自定义记录项（定义本身很小，不分页）
router.get('/custom-record-types', (req, res) => {
  try {
    const items = loadTypes();
    res.json({ code: 0, data: { items, total: items.length }, message: 'success' });
  } catch (e) {
    logger.error('custom-record', `GET /custom-record-types error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取自定义记录项失败，请稍后重试' });
  }
});

// 新建
router.post('/custom-record-types', (req, res) => serialize(async () => {
  try {
    const v = validatePayload(req.body);
    if (v.error) return res.json({ code: 1001, data: null, message: v.error });

    const list = loadTypes();
    if (list.length >= MAX_TYPES) {
      return res.json({ code: 1001, data: null, message: `自定义记录项最多 ${MAX_TYPES} 个` });
    }
    if (list.some((t) => sameName(t.name, v.value.name))) {
      return res.json({ code: 1001, data: null, message: `已经有同名的记录项「${v.value.name}」了` });
    }

    const id = generateTypeId(list);
    if (!id) return res.json({ code: 1001, data: null, message: '生成记录项编号失败，请重试' });
    const now = new Date().toISOString();
    const item = {
      id,
      ...v.value,
      color: COLORS[list.length % COLORS.length],
      createdAt: now,
      updatedAt: now,
    };
    list.push(item);
    saveTypes(list);
    logger.info('custom-record', `POST /custom-record-types 新增「${item.name}」(${item.kind}) id=${item.id}`);
    res.json({ code: 0, data: item, message: '保存成功' });
  } catch (e) {
    logger.error('custom-record', `POST /custom-record-types error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '保存失败，请稍后重试' });
  }
}));

// 修改（id 与类型固定：id 变了历史取值就对不上；类型变了旧值的形状对不上）
router.put('/custom-record-types/:id', (req, res) => serialize(async () => {
  try {
    const id = String(req.params.id || '');
    const list = loadTypes();
    const idx = list.findIndex((t) => t.id === id);
    if (idx < 0) return res.json({ code: 1001, data: null, message: '自定义记录项不存在' });

    const v = validatePayload(req.body);
    if (v.error) return res.json({ code: 1001, data: null, message: v.error });
    if (v.value.kind !== list[idx].kind) {
      return res.json({ code: 1001, data: null, message: '记录项类型创建后不能修改（可删除后重新新建）' });
    }
    if (list.some((t, i) => i !== idx && sameName(t.name, v.value.name))) {
      return res.json({ code: 1001, data: null, message: `已经有同名的记录项「${v.value.name}」了` });
    }

    const item = {
      ...list[idx],
      ...v.value,
      // 颜色沿用创建时的（改一下名字就换色会让人以为换了一项）
      color: list[idx].color,
      updatedAt: new Date().toISOString(),
    };
    list[idx] = item;
    saveTypes(list);
    logger.info('custom-record', `PUT /custom-record-types/${id} 更新「${item.name}」`);
    res.json({ code: 0, data: item, message: '保存成功' });
  } catch (e) {
    logger.error('custom-record', `PUT /custom-record-types/${req.params.id} error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '保存失败，请稍后重试' });
  }
}));

// 删除（只删定义；daily_record.custom_records 里的历史取值保留，不再展示）
router.delete('/custom-record-types/:id', (req, res) => serialize(async () => {
  try {
    const id = String(req.params.id || '');
    const list = loadTypes();
    const idx = list.findIndex((t) => t.id === id);
    if (idx < 0) return res.json({ code: 1001, data: null, message: '自定义记录项不存在' });

    const [removed] = list.splice(idx, 1);
    saveTypes(list);
    logger.info('custom-record', `DELETE /custom-record-types/${id} 删除「${removed.name}」`);
    res.json({ code: 0, data: { id, name: removed.name }, message: '已删除' });
  } catch (e) {
    logger.error('custom-record', `DELETE /custom-record-types/${req.params.id} error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '删除失败，请稍后重试' });
  }
}));

// ===== 自定义症状（2026-12-25 用户需求）=====
// 症状本身仍存 daily_record.symptoms（字符串数组），这里只存「可选标签清单」。
// 删除一个自定义症状 = 只是不再出现在可选列表里，已记录的历史症状原样保留。

// 列表
router.get('/custom-symptoms', (req, res) => {
  try {
    const items = loadSymptoms();
    res.json({ code: 0, data: { items, total: items.length }, message: 'success' });
  } catch (e) {
    logger.error('custom-record', `GET /custom-symptoms error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '获取自定义症状失败，请稍后重试' });
  }
});

// 新增（重名忽略首尾空白与英文大小写）
router.post('/custom-symptoms', (req, res) => serialize(async () => {
  try {
    const v = validateSymptomPayload(req.body);
    if (v.error) return res.json({ code: 1001, data: null, message: v.error });

    const list = loadSymptoms();
    if (list.length >= MAX_SYMPTOMS) {
      return res.json({ code: 1001, data: null, message: `自定义症状最多 ${MAX_SYMPTOMS} 个` });
    }
    if (list.some((s) => sameName(s, v.value.name))) {
      return res.json({ code: 1001, data: null, message: `已经有同名症状「${v.value.name}」了` });
    }

    list.push(v.value.name);
    saveSymptoms(list);
    logger.info('custom-record', `POST /custom-symptoms 新增「${v.value.name}」`);
    res.json({ code: 0, data: { name: v.value.name }, message: '保存成功' });
  } catch (e) {
    logger.error('custom-record', `POST /custom-symptoms error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '保存失败，请稍后重试' });
  }
}));

// 删除（按名称；只删可选清单，不动 daily_record.symptoms 里的历史值）
router.delete('/custom-symptoms/:name', (req, res) => serialize(async () => {
  try {
    const raw = req.params.name;
    const name = typeof raw === 'string' ? raw.trim() : '';
    if (!name) return res.json({ code: 1001, data: null, message: '自定义症状名称不能为空' });

    const list = loadSymptoms();
    const idx = list.findIndex((s) => sameName(s, name));
    if (idx < 0) return res.json({ code: 1001, data: null, message: '自定义症状不存在' });

    const [removed] = list.splice(idx, 1);
    saveSymptoms(list);
    logger.info('custom-record', `DELETE /custom-symptoms 删除「${removed}」`);
    res.json({ code: 0, data: { name: removed }, message: '已删除' });
  } catch (e) {
    logger.error('custom-record', `DELETE /custom-symptoms error: ${e.message}`);
    res.json({ code: 1001, data: null, message: '删除失败，请稍后重试' });
  }
}));

module.exports = router;