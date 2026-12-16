/**
 * 同步表白名单（唯一真源，2026-12-13）
 *
 * 【为什么单独一个文件】
 * 这份清单有两处必须完全一致：
 *   ① `services/sync.js` —— 哪些表允许客户端写、按什么语义合并；
 *   ② `db.js` —— 给这些表挂 AFTER DELETE 触发器，把删除留痕（tombstone）。
 * 两边各写一份的话，漏一张表就会出现「这张表删了，手机端永远收不到」，
 * 而症状只是"手机上还显示着一条早就删掉的记录"，非常难查。
 * 所以清单放这里，两边都 require 它。
 *
 * 【语义】
 *   upsert：有 updated_at，能判「我改之前它是哪一版」，据此发现并发修改。
 *   append：只追加、不改历史（宫缩 / 胎动 / 打卡），冲突概念不存在，按 id 去重即可。
 *
 * 【为什么有表被排除】
 *   schedule_dates 是复合主键（pregnancy_id + schedule_id）、没有 id 列，
 *   与"一行一个 id"的模型不兼容；它由服务端按孕期重建，客户端不该写。
 *   device / app_config / push_log / sync_* 是凭据与内部状态，碰了就是越权。
 */
'use strict';

const TABLES = {
  pregnancy: { mode: 'upsert', label: '孕期' },
  prenatal_checkup: { mode: 'upsert', label: '产检' },
  custom_checkup: { mode: 'upsert', label: '自定义产检' },
  daily_record: { mode: 'upsert', label: '每日记录' },
  lab_result: { mode: 'upsert', label: '化验结果' },
  diary_entry: { mode: 'upsert', label: '日记' },
  reminder: { mode: 'upsert', label: '提醒' },
  habit_checkin: { mode: 'upsert', label: '习惯打卡' },
  supplement_checkin: { mode: 'upsert', label: '补充剂打卡' },
  dose_plan: { mode: 'upsert', label: '用药方案' },
  postpartum_record: { mode: 'upsert', label: '月子记录' },
  pregnancy_photo: { mode: 'upsert', label: '孕期照片' },
  // 2026-12-13 新增：待产清单的勾选状态（0.0.39 给这张表补了 updated_at，
  // 老库由 db.js 的 migrateDb 回填；没有它就只能整表覆盖，勾一个变两个）。
  checklist_item: { mode: 'upsert', label: '待产清单条目' },
  // 2026-12-16 新增：检查单报告（**元数据**，文件仍走上传接口）。手机端要能离线看到
  // 「这次产检传了几份报告、叫什么、多大」，网页端删掉一份也要能在下次拉取时消失。
  // 老库由 db.js 的 migrateDb 补 updated_at 并用 created_at 回填。
  checkup_report: { mode: 'upsert', label: '检查报告' },
  contraction: { mode: 'append', label: '宫缩记录' },
  contraction_session: { mode: 'append', label: '宫缩计时' },
  fetal_movement: { mode: 'append', label: '胎动记录' },
  fetal_movement_session: { mode: 'append', label: '胎动计时' },
  dose_checkin: { mode: 'append', label: '用药打卡' },
};

/** 表名 → 中文名（冲突界面与日志用；不认识的表名原样返回） */
function labelOf(table) {
  return (TABLES[table] && TABLES[table].label) || table;
}

/** upsert 表（会进增量拉取） */
function upsertTables() {
  return Object.keys(TABLES).filter((t) => TABLES[t].mode === 'upsert');
}

/** append 表（只追加，不进增量拉取） */
function appendTables() {
  return Object.keys(TABLES).filter((t) => TABLES[t].mode === 'append');
}

module.exports = { TABLES, labelOf, upsertTables, appendTables };