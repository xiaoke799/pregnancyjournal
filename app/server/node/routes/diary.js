const express = require('express');
const router = express.Router();
const fs = require('fs');
const db = require('../db');
const logger = require('../logger');
const { paging } = require('../services/paging');
const gestational = require('../services/gestational-calculator');
const pathGuard = require('../services/path-guard');
const heic = require('../services/heic');
const diaryImages = require('../services/diary-images');

// 标题上限：卡片上是单行、PDF 里是一行字，真放开写能塞进整篇正文把布局顶坏。
// 80 字对「给今天起个标题」足够（列表卡片也只显示一行，超出必然截断）。
const MAX_DIARY_TITLE = 80;

// 日记正文上限与列表预览截断。
// 正文可能来自导入的备份 JSON：单条 content 理论可到几十 MB（导入 total 上限 50MB），
// 列表接口原样返回会让前端 v-html 一次性渲染几十 MB、整页卡死。
// 1MB 正文 ≈ 50 万字，正常日记远达不到；超长只可能出现在异常/导入场景。
const MAX_DIARY_CONTENT = 1024 * 1024;
const PREVIEW_CHARS = 20000;

/**
 * 这条日记写在孕几周 —— 用「末次月经 + 日记日期」算。
 *
 * 此前 `gestational_week` 前端从不传、后端也不填，全库恒 0：日记 PDF 导出里
 * 那一栏永远是空的，将来做按周回顾也会全归到第 0 周。
 * 落库而不是每次读时算：导出/备份/统计读的是裸表，不经过这个路由。
 */
function _gestationalWeekAt(pregnancyId, entryDate) {
  try {
    const p = db.queryOne('SELECT last_period_date FROM pregnancy WHERE id = ?', [pregnancyId]);
    if (!p || !p.last_period_date) return 0;
    const age = gestational.calculateGestationalAge(p.last_period_date, entryDate);
    return age.valid ? age.weeks : 0;
  } catch (e) {
    logger.warn('diary', `计算孕周失败（按 0 处理）: ${e.message}`);
    return 0;
  }
}
/**
 * 删掉「不再被任何一篇日记引用」的插图文件。
 *
 * 🔴 为什么必须做：`GET /daily-records/diary/:filename` 只按文件名取盘上的文件，
 *    不查这篇日记还在不在。以前删日记只删 DB 行，照片和 HEIC 原图全留在盘上 ——
 *    用户以为「删了就没了」，实际上任何拿到 URL 的人（或翻备份的人）还能打开，
 *    「删除不可恢复」变成假话，NAS 磁盘也只涨不落。
 *
 * 但同一条正文可能被复制/导入到另一篇日记里（同一张图被两篇引用），
 * 所以先问一句「还有别人指着它吗」，有就只删记录不删文件（参照 photo.js 的做法）。
 */
function _cleanupDiaryImages(names, exceptId) {
  const dir = diaryImages.dirOf();
  for (const name of new Set(names || [])) {
    if (!name) continue;
    // LIKE 里 % _ 是通配符：文件名（含导入的历史名字）可能带下划线，必须转义而不是跳过，
    // 否则「名字带 _ 的图」永远清不掉（隐私文件留在盘上）。
    const esc = name.replace(/[\\%_]/g, (c) => '\\' + c);
    const stillUsed = db.queryOne(
      `SELECT COUNT(*) AS c FROM diary_entry WHERE id != ?
         AND (content LIKE ? ESCAPE '\\' OR image_urls LIKE ? ESCAPE '\\')`,
      [exceptId || '', `%${esc}%`, `%${esc}%`]
    );
    if (stillUsed && stillUsed.c > 0) continue;
    const full = diaryImages.filePathOf(name);
    if (!full || !pathGuard.isAllowedUnder(full, [dir])) continue;
    try {
      if (fs.existsSync(full)) fs.unlinkSync(full);
    } catch (e) {
      logger.warn('diary', `清理插图失败（忽略）: ${name} - ${e.message}`);
      continue;
    }
    // HEIC 上传会留下同名原图（显示用的是转出来的 .jpg），同一条日记删了就该一起走
    for (const p of heic.siblingOriginals(full)) {
      if (!pathGuard.isAllowedUnder(p, [dir])) continue;
      try { fs.unlinkSync(p); } catch (e) { /* 单个失败不影响删记录 */ }
    }
  }
}

function _truncatePreview(rows) {
  return (rows || []).map((r) => {
    if (!r || typeof r.content !== 'string' || r.content.length <= PREVIEW_CHARS) return r;
    const out = { ...r, content: r.content.slice(0, PREVIEW_CHARS), content_truncated: true };
    // ⚠️ 别名接口 /daily-records/diaries 会把 content 复制成 note 再做归一化。
    //    只截 content 的话 note 仍是全文 —— 响应体积一样是几倍，截断等于没做。
    if (typeof out.note === 'string' && out.note.length > PREVIEW_CHARS) {
      out.note = out.note.slice(0, PREVIEW_CHARS);
    }
    return out;
  });
}

function _applyDiaryFilters(where, params, q) {
  let w = where;
  // 关键词搜索：标题 + 正文。% _ \ 必须转义 —— 用户搜「100%」时不转义会把 % 当通配符，
  // 结果直接放大成「所有以 100 开头」的日记；长度截到 50 字，避免把 1MB 正文当模式串。
  const kw = typeof q.keyword === 'string' ? q.keyword.trim() : '';
  if (kw) {
    const like = `%${kw.slice(0, 50).replace(/[\\%_]/g, (m) => '\\' + m)}%`;
    w += " AND (title LIKE ? ESCAPE '\\' OR content LIKE ? ESCAPE '\\')";
    params.push(like, like);
  }
  // 心情只认 1~5；其他值当没传（否则前端传个 'all' 会静默返回 0 条）
  if (q.mood && /^[1-5]$/.test(String(q.mood))) {
    w += ' AND mood = ?';
    params.push(String(q.mood));
  }
  return w;
}

router.post('/diaries', (req, res) => {
  try {
    const { pregnancy_id, entry_date, content, title } = req.body;
    logger.info('diary', `POST /diaries - pregnancy_id=${pregnancy_id}, entry_date=${entry_date}, title=${title || '(无)'}, content_len=${content?.length || 0}`);

    if (!pregnancy_id || !entry_date || !content) {
      logger.warn('diary', `POST /diaries - missing required fields: pregnancy_id=${pregnancy_id}, entry_date=${entry_date}, content=${!!content}`);
      return res.json({ code: 1001, data: null, message: 'pregnancy_id、entry_date、content 为必填项' });
    }
    if (typeof content === 'string' && content.length > MAX_DIARY_CONTENT) {
      return res.json({ code: 1001, data: null, message: '日记正文过长（上限 1MB，约 50 万字）' });
    }
    if (typeof title === 'string' && title.length > MAX_DIARY_TITLE) {
      return res.json({ code: 1001, data: null, message: `标题过长（上限 ${MAX_DIARY_TITLE} 字）` });
    }

    const id = db.generateId();
    // 客户端可以显式给孕周（导入/外部脚本），否则按 LMP + 日记日期补上
    const givenWeek = Number(req.body.gestational_week);
    const weekNo = Number.isFinite(givenWeek) && givenWeek > 0
      ? givenWeek
      : _gestationalWeekAt(pregnancy_id, entry_date);
    db.run(
      `INSERT INTO diary_entry (id, pregnancy_id, entry_date, gestational_week, title, content, mood, image_urls)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, pregnancy_id, entry_date, weekNo, title || null, content, req.body.mood || null,
       Array.isArray(req.body.image_urls) ? JSON.stringify(req.body.image_urls) : (req.body.image_urls || null)]
    );

    const diary = db.queryOne('SELECT * FROM diary_entry WHERE id = ?', [id]);
    logger.info('diary', `POST /diaries - diary created (id=${id})`);
    res.json({ code: 0, data: diary, message: 'success' });
  } catch (e) {
    logger.error('diary', `POST /diaries error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/diaries', (req, res) => {
  try {
    const { pregnancy_id, start_date, end_date } = req.query;
    logger.info('diary', `GET /diaries - pregnancy_id=${pregnancy_id}, date_range=[${start_date||'any'}~${end_date||'any'}], page=${req.query.page ?? 1}`);

    if (!pregnancy_id) {
      logger.warn('diary', 'GET /diaries - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 为必填项' });
    }

    let where = 'WHERE pregnancy_id = ?';
    const params = [pregnancy_id];

    if (start_date) {
      where += ' AND entry_date >= ?';
      params.push(start_date);
    }
    if (end_date) {
      where += ' AND entry_date <= ?';
      params.push(end_date);
    }
    where = _applyDiaryFilters(where, params, req.query);

    const pg = paging(req.query);

    const total = db.queryOne(`SELECT COUNT(*) as count FROM diary_entry ${where}`, params);
    const diaries = db.queryAll(
      `SELECT * FROM diary_entry ${where} ORDER BY entry_date DESC, created_at DESC LIMIT ? OFFSET ?`,
      [...params, pg.limit, pg.offset]
    );

    logger.info('diary', `GET /diaries - found ${diaries.length} diaries, total=${total.count}`);
    res.json({
      code: 0,
      data: { list: _truncatePreview(diaries), total: total.count, page: pg.page, page_size: pg.pageSize },
      message: 'success'
    });
  } catch (e) {
    logger.error('diary', `GET /diaries error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

// 别名：兼容前端使用的 /daily-records/diaries 路径
router.get('/daily-records/diaries', (req, res) => {
  try {
    const { pregnancy_id, start_date, end_date } = req.query;
    logger.info('diary', `GET /daily-records/diaries - pregnancy_id=${pregnancy_id}, date_range=[${start_date||'any'}~${end_date||'any'}], page=${req.query.page ?? 1}`);
    if (!pregnancy_id) {
      logger.warn('diary', 'GET /daily-records/diaries - missing pregnancy_id');
      return res.json({ code: 1001, data: null, message: 'pregnancy_id 为必填项' });
    }
    let where = 'WHERE pregnancy_id = ?';
    const params = [pregnancy_id];
    if (start_date) { where += ' AND entry_date >= ?'; params.push(start_date); }
    if (end_date) { where += ' AND entry_date <= ?'; params.push(end_date); }
    where = _applyDiaryFilters(where, params, req.query);
    const pg = paging(req.query);
    const total = db.queryOne(`SELECT COUNT(*) as count FROM diary_entry ${where}`, params);
    const diaries = db.queryAll(
      `SELECT * FROM diary_entry ${where} ORDER BY entry_date DESC, created_at DESC LIMIT ? OFFSET ?`,
      [...params, pg.limit, pg.offset]
    );
    logger.info('diary', `GET /daily-records/diaries - found ${diaries.length} diaries, total=${total.count}, normalizing fields`);
    // 兼容前端字段名
    const normalized = diaries.map(d => ({
      ...d,
      record_date: d.entry_date,
      note: d.content,
    }));
    res.json({
      code: 0,
      data: { items: _truncatePreview(normalized), list: _truncatePreview(normalized), total: total.count, page: pg.page, page_size: pg.pageSize },
      message: 'success'
    });
  } catch (e) {
    logger.error('diary', `GET /daily-records/diaries error: ${e.message}`);
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.get('/diaries/:id', (req, res) => {
  try {
    const diary = db.queryOne('SELECT * FROM diary_entry WHERE id = ?', [req.params.id]);
    if (!diary) {
      return res.json({ code: 1001, data: null, message: '日记不存在' });
    }
    res.json({ code: 0, data: diary, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.put('/diaries/:id', (req, res) => {
  try {
    const existing = db.queryOne('SELECT * FROM diary_entry WHERE id = ?', [req.params.id]);
    if (!existing) {
      return res.json({ code: 1001, data: null, message: '日记不存在' });
    }

    // 更新时同样要拦：POST 的上限容易被绕过（直接 PUT 一条超长正文）
    if (typeof req.body.content === 'string' && req.body.content.length > MAX_DIARY_CONTENT) {
      return res.json({ code: 1001, data: null, message: '日记正文过长（上限 1MB，约 50 万字）' });
    }
    if (typeof req.body.title === 'string' && req.body.title.length > MAX_DIARY_TITLE) {
      return res.json({ code: 1001, data: null, message: `标题过长（上限 ${MAX_DIARY_TITLE} 字）` });
    }

    // 编辑前记下这篇日记用到的插图；更新后对比，被移除的那些才清盘
    const beforeImages = diaryImages.namesOfRow(existing);

    const updates = [];
    const params = [];

    const fields = ['pregnancy_id', 'entry_date', 'gestational_week', 'title', 'content', 'mood', 'image_urls'];

    for (const field of fields) {
      if (req.body[field] !== undefined) {
        updates.push(`${field} = ?`);
        params.push(field === 'image_urls' && Array.isArray(req.body[field])
          ? JSON.stringify(req.body[field]) : req.body[field]);
      }
    }

    if (updates.length === 0) {
      return res.json({ code: 1001, data: null, message: '没有需要更新的字段' });
    }

    // 改了日记日期 / 换了档案，却没显式给孕周：按新的日期重算，
    // 否则这篇日记会一直挂着「拿旧日期算出来的周数」。
    // 老数据（gestational_week 恒 0）在任意一次编辑时顺带补上 —— 只补空值，不改已有值。
    const dateOrOwnerChanged = req.body.entry_date !== undefined || req.body.pregnancy_id !== undefined;
    const weekMissing = !Number(existing.gestational_week);
    if (req.body.gestational_week === undefined && (dateOrOwnerChanged || weekMissing)) {
      const nextPid = req.body.pregnancy_id !== undefined ? req.body.pregnancy_id : existing.pregnancy_id;
      const nextDate = req.body.entry_date !== undefined ? req.body.entry_date : existing.entry_date;
      if (nextPid && nextDate) {
        updates.push('gestational_week = ?');
        params.push(_gestationalWeekAt(nextPid, nextDate));
      }
    }

    updates.push("updated_at = datetime('now')");
    params.push(req.params.id);

    db.run(`UPDATE diary_entry SET ${updates.join(', ')} WHERE id = ?`, params);

    const updated = db.queryOne('SELECT * FROM diary_entry WHERE id = ?', [req.params.id]);
    // 只清「这次编辑删掉的那几张」：before 里有、after 里没有的
    const afterImages = new Set(diaryImages.namesOfRow(updated));
    const removed = beforeImages.filter((n) => !afterImages.has(n));
    if (removed.length) _cleanupDiaryImages(removed, req.params.id);
    res.json({ code: 0, data: updated, message: 'success' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

router.delete('/diaries/:id', (req, res) => {
  try {
    const existing = db.queryOne('SELECT * FROM diary_entry WHERE id = ?', [req.params.id]);
    if (!existing) {
      return res.json({ code: 1001, data: null, message: '日记不存在' });
    }

    // 先记插图再删行：行没了就再也无从知道该清哪些文件
    const images = diaryImages.namesOfRow(existing);
    db.run('DELETE FROM diary_entry WHERE id = ?', [req.params.id]);
    _cleanupDiaryImages(images, req.params.id);
    res.json({ code: 0, data: null, message: '删除成功' });
  } catch (e) {
    res.json({ code: 1001, data: null, message: e.message });
  }
});

module.exports = router;
