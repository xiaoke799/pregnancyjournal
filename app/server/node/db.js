const initSqlJs = require('sql.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const log = require('./logger');
// 同步表白名单的唯一真源：触发器按它挂，services/sync.js 也按它收数据
const { TABLES: SYNC_TABLES } = require('./services/sync-tables');

let db = null;
let SQLModule = null;   // 缓存 sql.js 构造器，供 reloadFromFile() 复用

// ============ 运行时状态 ============
let _savingDb = false;      // 同步落盘进行中（业务路径专用）
let _savingDbAsync = false; // 异步落盘进行中（仅 30 秒定时器专用）
// 成功落盘的次数。异步落盘是「先 export 快照 → 再异步写盘」，写完之前业务可能已经
// 同步落盘了更新的数据（备份/导出就是这么干的）。此时异步若照常 rename，
// 就会把旧快照盖回去 —— 刚才那次同步落盘等于白写，数据静默回退。
// 异步落盘靠这个计数器在 rename 之前发现自己已经过期，直接放弃本轮（等下一个 30 秒）。
let _writeSeq = 0;
let _dbLocked = false; // 数据库锁定标志：恢复/备份等批量操作期间阻止自动保存
// 未结束事务的计数（beginTransaction 后为 1，commit/rollback 后清 0）。
// ⚠️ 为什么需要：db.export() 内部是 close_v2 → readFile → open，**未提交的事务会被整段
// 回滚**（之后 COMMIT 报 "no transaction is active"），而接口仍会回报成功。
// 落盘必须避开事务区间，靠这个计数判断。
let _txDepth = 0;
// 脏标记 + 合并落盘（D1 修复，2026-10-15）：写操作（run）成功后登记 dirty，
// 用 setImmediate 把落盘合并到「当前这批写」结束之后立即执行 —— 业务写入不再
// 最多等 30 秒才落盘（此前硬杀进程 / OOM / 断电会丢掉那段时间的记录，
// 而接口照常报成功；routes/ 下只有 export.js 显式调过 saveDb）。
// 30 秒定时器保留为兜底：合并落盘被跳过时（事务中、恢复期、写盘进行中、
// 上一轮写盘失败），靠它重试。两道闸共用 saveDbAsync 的互斥与 _writeSeq 机制。
let _dirty = false;
let _flushScheduled = false;
// 退避重试的定时器句柄（同一时刻只允许一个，防止多处插队把退避废掉）
let _retryTimer = null;
/**
 * 业务写入计数（run 成功后 +1）。
 *
 * 🔴 为什么必须有它：`_writeSeq` 只数**落盘次数**，数不了"取完快照之后又来了一次写"。
 * saveDbAsync 的顺序是 `db.export()` 取快照 → `await writeFile` → 检查 _writeSeq → rename：
 *   若在 await 期间有新写入，那份新数据**不在快照里**，而 _writeSeq 没变（没人落盘）
 *   ⇒ 检查通过、rename 照做 ⇒ 把**旧快照**写进库文件，新写入静默丢失，
 *     并且 `.then(wrote => _dirty = false)` 还把脏标记清掉 ⇒ 连 30 秒兜底都不会再救它。
 *   这是负向对照实测出来的（宫缩「结束会话」与打卡就是这样丢的）。
 * 用写入序号就能发现这种过期：快照之后只要又多了一次写，本轮就放弃、重排再取新快照。
 */
let _writeCount = 0;
// 最近一次落盘失败。原来只 console.error —— 数据目录运行期消失后每次落盘都静默失败，
// 接口照常报成功，排查只能靠翻控制台。现在记下来并经 /api/health 暴露。
let _lastSaveError = null;
// 连续落盘失败次数 —— 用于失败退避（见 _flushOnce）。
// 磁盘满时如果每 5ms 重试一次，会不停写 error 日志，而日志就在同一块盘上：
// 越写越满、直到把进程拖死。失败必须退避，不能拿"快照过期"的节奏去重试故障。
let _saveFailStreak = 0;
// 磁盘剩余空间不足的标志（落盘前预检）。落盘失败后才告警太晚 —— 那一刻写入已经丢了，
// 只能在接口报成功之后靠 health 补救；提前示警能让用户先去清空间。
let _diskLow = false;
let _diskFreeBytes = null;
const DISK_MIN_BYTES = 10 * 1024 * 1024; // 至少 10MB 余量
// 启动自检结果：ok=false 表示库不可用（损坏且无备份可用）；recovered_from 表示已回退到备份
let _dbHealth = { ok: true, reason: null, preserved_path: null, recovered_from: null };
// 外键强制是否可用：只有当 checkup_id 那三张错误外键被修掉之后才允许打开。
// 修不掉就把外键强制关掉（退回老行为），绝不能因此让「产检报告上传」失效。
let _fkEnforceAllowed = true;

// 数据库结构版本（SQLite 原生 `PRAGMA user_version`，存在文件头、不占表）。
// 为什么需要：migrateDb 只按「列在不在」判断，回答不了「这个库是哪一代」，
// 也无法识别**降级安装**（拿新版本的库去跑更老的应用）—— 前者让迁移无法证明完整，
// 后者可能让旧代码写坏新结构。规则：**只在迁移全部成功时**才写新版本；
// 失败就保持旧值，下次启动重试（迁移本身幂等）。
const SCHEMA_VERSION = 2; // 分次用药打卡改变了唯一键，旧版本不能按整天撤销新记录

const SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA busy_timeout=5000;
PRAGMA cache_size=-64000;
PRAGMA foreign_keys=ON;

CREATE TABLE IF NOT EXISTS pregnancy (
  id TEXT PRIMARY KEY,
  last_period_date TEXT NOT NULL,
  conception_date TEXT,
  due_date TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  baby_name TEXT,
  -- 分娩信息（2026-12-11 月子模块）：分娩前两列都是 NULL。
  -- 「产后第几天」= 本地日历天差 + 1，唯一计算出处是 routes/postpartum.js 的 countdown()。
  delivery_date TEXT,
  delivery_type TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS prenatal_checkup (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  checkup_date TEXT NOT NULL,
  gestational_week INTEGER DEFAULT 0,
  gestational_day INTEGER DEFAULT 0,
  checkup_type TEXT DEFAULT '常规产检',
  weight REAL,
  blood_pressure TEXT,
  fetal_heart_rate INTEGER,
  fundal_height REAL,
  abdominal_circumference REAL,
  hospital TEXT,
  notes TEXT,
  is_completed INTEGER DEFAULT 0,
  is_recommended INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS custom_checkup (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  name TEXT NOT NULL,
  items TEXT,
  checkup_date TEXT,
  notes TEXT,
  is_completed INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

-- ⚠️ checkup_photo / checkup_report / lab_result 的 checkup_id **不是** prenatal_checkup.id：
--    · 标准产检：值是排期表（checkup_schedule.json）里的条目 id，形如 cs_001
--    · 自定义产检：值是 custom_checkup.id（UUID）
--    所以这三张表**不能**声明 FOREIGN KEY (checkup_id) REFERENCES prenatal_checkup(id)。
--    以前写错了也没暴露，是因为外键强制从来没真正生效（db.export() 把 PRAGMA 重置为 OFF）。
--    本版把外键强制修好之后，这个错误外键会让「上传产检报告」直接报
--    FOREIGN KEY constraint failed（100% 失败）——所以一并去掉了。
--    老库由 _repairCheckupIdFks() 重建这三张表（列与数据完全不变）。
CREATE TABLE IF NOT EXISTS checkup_photo (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  thumbnail_path TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS checkup_report (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  checkup_type TEXT DEFAULT 'standard',
  filename TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  mime_type TEXT,
  file_size INTEGER DEFAULT 0,
  report_category TEXT DEFAULT '其他',
  sub_item TEXT,
  -- 记录单 OCR（2026-12-23）：NAS 本地识别出的纯文本与状态。
  -- ocr_status: 'done' | 'failed' | NULL（没识别过）；ocr_text 只存成功结果（识别一次永久缓存）。
  ocr_text TEXT,
  ocr_status TEXT,
  ocr_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS lab_result (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  category TEXT NOT NULL,
  item_name TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT,
  reference_min REAL,
  reference_max REAL,
  status TEXT DEFAULT 'normal',
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS daily_record (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  record_date TEXT NOT NULL,
  weight REAL,
  fetal_heart_rate INTEGER,
  body_temperature REAL,
  bust REAL,
  waist REAL,
  hip REAL,
  -- 产检 / B 超测量（2026-12-22 补全，2026-12-23 增孕囊平均直径，2026-12-25 增孕囊大小三径）：孕囊大小/平均直径 / 宫高 / 腹围 / 胎位 / 宫颈长度 / 羊水指数 / 脐动脉S/D / 胎儿估重
  gestational_sac REAL,
  gestational_sac_size TEXT,
  fundal_height REAL,
  abdominal_girth REAL,
  fetal_position TEXT,
  cervical_length REAL,
  amniotic_fluid_index REAL,
  umbilical_sd REAL,
  fetal_weight_est REAL,
  blood_glucose_fasting REAL,
  blood_glucose_1h REAL,
  blood_glucose_2h REAL,
  mood TEXT,
  mood_note TEXT,
  stool TEXT,
  stool_record TEXT,
  note TEXT,
  -- 按记录项隔离的备注（2026-12-29，v0.0.41）：JSON 对象 { <记录类型>: 备注 }。
  -- 旧 note 列只读兼容历史数据；当前睡眠时段/日记正文/各类备注已各自拆列，不再共用 note。
  record_notes TEXT,
  -- 睡眠起止时间（2026-12-29）：从旧 note 的 "HH:mm~HH:mm" 拆出，与 record_notes.sleep 备注分开
  sleep_start TEXT,
  sleep_end TEXT,
  -- 记录页日记正文 HTML（2026-12-29）：从旧 note 拆出，避免和睡眠/备注互相覆盖
  diary_html TEXT,
  blood_pressure_systolic TEXT,
  blood_pressure_diastolic TEXT,
  sleep_hours REAL,
  sleep_quality TEXT,
  symptoms TEXT,
  exercise_type TEXT,
  exercise_duration INTEGER,
  exercise_intensity TEXT,
  diet_note TEXT,
  medication TEXT,
  edema_level TEXT,
  vaginal_discharge TEXT,
  skin_condition TEXT,
  urination_frequency TEXT,
  hcg_value REAL,
  hcg_weeks INTEGER,
  progesterone REAL,
  estradiol REAL,
  lh REAL,
  -- 孕期常见化验（2026-12-22 补全遗漏的记录字段）：血红蛋白 / 促甲状腺激素 / 铁蛋白 / 维生素D / 糖化血红蛋白 / 总胆汁酸
  hemoglobin REAL,
  tsh REAL,
  ferritin REAL,
  vitamin_d REAL,
  hba1c REAL,
  bile_acid REAL,
  uric_acid REAL,
  uric_acid_period TEXT,
  supplement_record TEXT,
  intimacy_note TEXT,
  plan_text TEXT,
  plan_date TEXT,
  is_plan_done INTEGER DEFAULT 0,
  water_intake INTEGER,
  habit_text TEXT,
  contraction_count INTEGER,
  contraction_interval INTEGER,
  contraction_duration REAL,
  contraction_pain TEXT,
  fetal_movement_count INTEGER,
  fetal_movement_duration INTEGER,
  intimacy_record TEXT,
  -- 自定义记录条目每天的取值（2026-12-22 用户需求）：JSON 对象 { <自定义记录项id>: 数值或字符串 }
  custom_records TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS contraction_session (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT,
  session_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT,
  total_count INTEGER DEFAULT 0,
  avg_duration REAL,
  avg_interval REAL,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contraction (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT,
  duration REAL,
  interval_from_prev REAL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES contraction_session(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS pregnancy_photo (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  checkup_id TEXT,
  photo_type TEXT NOT NULL,
  gestational_week INTEGER,
  gestational_day INTEGER DEFAULT 0,
  milestone_type TEXT,
  file_path TEXT NOT NULL,
  thumbnail_path TEXT,
  note TEXT,
  tags TEXT,
  media_type TEXT DEFAULT 'photo',
  is_cover INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS diary_entry (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  entry_date TEXT NOT NULL,
  gestational_week INTEGER DEFAULT 0,
  title TEXT,
  content TEXT NOT NULL,
  mood TEXT,
  image_urls TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS checklist (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  type TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS checklist_item (
  id TEXT PRIMARY KEY,
  checklist_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT DEFAULT '',
  is_checked INTEGER DEFAULT 0,
  is_custom INTEGER DEFAULT 0,
  is_mandatory INTEGER DEFAULT 0,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (checklist_id) REFERENCES checklist(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS reminder (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  title TEXT NOT NULL,
  priority TEXT DEFAULT 'medium',
  trigger_date TEXT,
  trigger_time TEXT,
  reminder_type TEXT DEFAULT 'custom',
  source_type TEXT,
  source_id TEXT,
  is_enabled INTEGER DEFAULT 1,
  is_triggered INTEGER DEFAULT 0,
  is_completed INTEGER DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS schedule_dates (
  pregnancy_id TEXT NOT NULL,
  schedule_id TEXT NOT NULL,
  checkup_date TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (pregnancy_id, schedule_id),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS fetal_movement_session (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT,
  session_date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT,
  total_count INTEGER DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fetal_movement (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (session_id) REFERENCES fetal_movement_session(id) ON DELETE CASCADE
);

-- ⚠️ habit_checkin：2026-10-15 审计确认「有表、有完整路由、前端零调用」。
--   前端「好习惯打卡」弹窗实际写 daily_record.habit_text，独立表从未被写入过。
--   路由文件（routes/habit-checkin.js）已随本次清理删除；**表定义保留** ——
--   删表要写迁移、而这张表从来没有任何数据，风险大于收益。
--   ⚠️ 注释请用 -- 行注释（且**别在注释里写英文分号**）：SCHEMA 是按分号切语句的，
--   注释里一个英文分号就能把后面的 CREATE TABLE 切碎，让它既不被计数也不执行。
CREATE TABLE IF NOT EXISTS habit_checkin (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  date TEXT NOT NULL,
  items TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

-- ⚠️ supplement_checkin：同 habit_checkin —— 前端「营养补充」弹窗写的是
--   daily_record.supplement_record，本表与其路由均未投入使用（路由已删）。
CREATE TABLE IF NOT EXISTS supplement_checkin (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  date TEXT NOT NULL,
  items TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

-- 用药 / 营养补充「方案」：用户一次配置，之后每天自动生成待办 + 到点提醒。
-- ⚠️ 为什么不能复用 reminder 表：reminder.is_completed 是**一次性**开关（勾完就永不再提醒），
--    而服药是每天重复的事 —— 用它做每日服药，勾一次后面就再也不提醒，反而更危险。
--    「今天吃没吃」必须由 dose_checkin 按日期记。
CREATE TABLE IF NOT EXISTS dose_plan (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'medication',
  name TEXT NOT NULL,
  dosage TEXT,
  reminder_times TEXT,
  checkin_mode TEXT DEFAULT 'daily',
  frequency TEXT DEFAULT 'daily',
  weekdays TEXT,
  start_date TEXT,
  end_date TEXT,
  -- 医嘱常按孕周下（"孕20周开始吃钙片""叶酸吃到孕12周"），
  -- 与 start_date/end_date 是**并列约束**（都配了就都要满足），不是二选一。
  start_week INTEGER,
  end_week INTEGER,
  note TEXT,
  is_enabled INTEGER DEFAULT 1,
  sort_order INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

-- 计划时段与打卡时间分开。旧记录没有时段，不能根据实际打卡时间猜测。
CREATE TABLE IF NOT EXISTS dose_checkin (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  plan_id TEXT NOT NULL,
  date TEXT NOT NULL,
  scheduled_time TEXT,
  name_snapshot TEXT,
  dosage_snapshot TEXT,
  taken_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS app_config (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  value TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_log (
  id TEXT PRIMARY KEY,
  push_type TEXT NOT NULL,
  push_content TEXT,
  status TEXT DEFAULT 'pending',
  error_message TEXT,
  pushed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  payload TEXT,
  channel TEXT DEFAULT 'wecom'
);

-- 月子期每日恢复记录（产后 42 天专用，2026-12-11）。
-- 与 daily_record 分表而不是加列：月子记录的生命周期、统计口径、页面都独立，
-- 混进日常记录会让「孕期体重曲线」把产后数据也画进去。
-- (pregnancy_id, record_date) 唯一 —— 同一天重复保存必须覆盖，不能长出第二条。
CREATE TABLE IF NOT EXISTS postpartum_record (
  id TEXT PRIMARY KEY,
  pregnancy_id TEXT NOT NULL,
  record_date TEXT NOT NULL,
  lochia_amount TEXT,
  lochia_color TEXT,
  wound_pain INTEGER,
  breast_condition TEXT,
  body_temperature REAL,
  weight REAL,
  sleep_hours REAL,
  mood INTEGER,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (pregnancy_id) REFERENCES pregnancy(id) ON DELETE CASCADE
);

-- 自建客户端（Android / iOS）的设备凭据（2026-12-13）。
-- 为什么单独一张表、而不是塞进 app_config：
--   · 一台设备一条记录，要能**单独撤销**（手机丢了只废那一条，不牵连其它设备）；
--   · 要能记录最后活跃时间与来源 IP，出事时知道"哪台、什么时候、从哪来"；
--   · 要能区分只读/读写，将来加"给爸妈看的只读端"不必改表。
-- 存的是 sha256(token)，与 restore-code 同一口径：库会随备份一起被导出，
-- 明文凭据不能落在库里（备份文件比数据库更容易被拷走）。
CREATE TABLE IF NOT EXISTS device (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  -- 请求签名用的共享密钥（配对时生成，只回给设备一次）。
  -- 与 token_hash 不同，这里必须是明文：校验 HMAC 需要 key 本身。
  -- 代价上限 = 「库泄露的人能伪造签名，但仍然没有令牌明文」。
  sign_key TEXT,
  scope TEXT NOT NULL DEFAULT 'write',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT,
  last_ip TEXT,
  revoked_at TEXT
);

-- ============ 增量同步（手机端数据合并，2026-12-13） ============
-- 两条原则：① 重复提交靠 op_id 幂等，不靠"客户端别重试"；
--          ② 判出冲突就落表等人决定，不静默覆盖任何一方的数据。
-- 这两个表只记"提交过什么""哪里冲突了"，不复制业务数据（冲突里只留客户端那份）。
CREATE TABLE IF NOT EXISTS sync_receipt (
  op_id TEXT PRIMARY KEY,
  device_id TEXT,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  result TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sync_conflict (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  client_payload TEXT NOT NULL,
  base_updated_at TEXT,
  server_updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT,
  resolution TEXT,
  resolved_by TEXT
);

-- ============ 删除同步（tombstone，2026-12-13） ============
-- 【为什么需要】增量拉取只会送来「改过的行」。网页上删掉一条记录后，手机端永远
-- 收不到「它已经没了」，本地继续显示；用户再一改，推上去只能变成「冲突」——
-- 而真实情况是"这条早被删了"。所以删除必须单独留痕，客户端按时间取。
-- 【谁来写】触发器（见 _ensureSyncTriggers）：只要行被删，不管删它的是网页接口、
-- 级联删除还是同步提交，都自动记一条 —— 逐个路由去补等于等着漏。
CREATE TABLE IF NOT EXISTS sync_tombstone (
  table_name TEXT NOT NULL,
  row_id TEXT NOT NULL,
  deleted_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (table_name, row_id)
);

-- 【为什么有这张表】恢复/导入备份时会「整表 DELETE 再灌数据」。那一刻的删除
-- 不是"用户删了东西"，但触发器分不清 —— 一恢复就等于给所有手机发"全删了"。
-- 于是加一个单行开关：恢复期间静音，恢复完打开。进程启动时强制归零（见
-- resetSyncMute），避免上次恢复中途崩溃留下永久静音。
CREATE TABLE IF NOT EXISTS sync_mute (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  muted INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO sync_mute (id, muted) VALUES (1, 0);

-- ============ 索引 ============
-- 此前一条索引都没有：热查询全部走全表扫描，记录攒到几百上千行后明显变慢。
-- 覆盖列表/详情/看板最常用的「按孕期 + 日期」「按父记录 id」两类过滤。
-- 注意：SQL 注释只认双短横线，写成双斜杠会让整条语句语法错误（历史踩过）。
CREATE INDEX IF NOT EXISTS idx_daily_record_preg_date ON daily_record (pregnancy_id, record_date);
CREATE INDEX IF NOT EXISTS idx_habit_checkin_preg_date ON habit_checkin (pregnancy_id, date);
CREATE INDEX IF NOT EXISTS idx_supplement_checkin_preg_date ON supplement_checkin (pregnancy_id, date);
CREATE INDEX IF NOT EXISTS idx_dose_plan_preg ON dose_plan (pregnancy_id);
CREATE INDEX IF NOT EXISTS idx_dose_checkin_preg_date ON dose_checkin (pregnancy_id, date);
-- dose_checkin 唯一索引在 migrateDb 补齐旧库的 scheduled_time 列后建立。
CREATE INDEX IF NOT EXISTS idx_checkup_preg_date ON prenatal_checkup (pregnancy_id, checkup_date);
CREATE INDEX IF NOT EXISTS idx_checkup_photo_checkup ON checkup_photo (checkup_id);
CREATE INDEX IF NOT EXISTS idx_checkup_report_checkup ON checkup_report (checkup_id);
CREATE INDEX IF NOT EXISTS idx_lab_result_checkup ON lab_result (checkup_id);
CREATE INDEX IF NOT EXISTS idx_diary_entry_preg_date ON diary_entry (pregnancy_id, entry_date);
CREATE INDEX IF NOT EXISTS idx_pregnancy_photo_preg ON pregnancy_photo (pregnancy_id);
CREATE INDEX IF NOT EXISTS idx_custom_checkup_preg ON custom_checkup (pregnancy_id);
CREATE INDEX IF NOT EXISTS idx_contraction_session ON contraction (session_id);
CREATE INDEX IF NOT EXISTS idx_fetal_movement_session ON fetal_movement (session_id);
CREATE INDEX IF NOT EXISTS idx_reminder_preg_date ON reminder (pregnancy_id, trigger_date);
CREATE INDEX IF NOT EXISTS idx_checklist_preg ON checklist (pregnancy_id);
CREATE INDEX IF NOT EXISTS idx_push_log_created ON push_log (created_at);
-- 月子记录：一天一条（upsert 依赖它兜底，避免并发双击插出两行）
CREATE UNIQUE INDEX IF NOT EXISTS idx_postpartum_record_preg_date ON postpartum_record (pregnancy_id, record_date);
-- 同步：回执按时间清理（30 天），冲突按"未解决"翻页
CREATE INDEX IF NOT EXISTS idx_sync_receipt_created ON sync_receipt (created_at);
CREATE INDEX IF NOT EXISTS idx_sync_conflict_open ON sync_conflict (resolved_at, created_at);
-- 删除留痕按时间取（pull 的 since 游标就查这一列）
CREATE INDEX IF NOT EXISTS idx_sync_tombstone_deleted ON sync_tombstone (deleted_at);
`;

function getDb() {
  if (!db) throw new Error('Database not initialized');
  return db;
}

/**
 * 从建表语句里解析某个字段声明的类型（REAL / INTEGER / TEXT …）。
 * 补列时必须沿用它在 SCHEMA 里的类型 —— 不能一律用 TEXT：
 * SQLite 是「按列亲和性」存值的，TEXT 列写入数字 92 会被存成字符串 '92'，
 * 读回来就是 "92" 而不是 92，前端数字输入框与折线图都会受影响。
 * （实测踩过：老库补出来的 bust/hip 读回来是字符串，新装库是数字。）
 */
function declaredColumnType(table, col) {
  try {
    const tableDef = SCHEMA.match(new RegExp(`CREATE TABLE IF NOT EXISTS ${table} \\(([\\s\\S]*?)\\n\\);`));
    if (!tableDef) return null;
    const m = tableDef[1].match(new RegExp(`(?:^|\\n)\\s*${col}\\s+([A-Za-z]+)`, 'i'));
    return m ? m[1].toUpperCase() : null;
  } catch {
    return null;
  }
}

/**
 * 重建 checkup_photo / checkup_report / lab_result，去掉错误的 checkup_id 外键。
 *
 * 【为什么】这三张表的 checkup_id 存的是「排期条目 id（cs_001…）」或
 * 「custom_checkup.id（UUID）」，**不是** prenatal_checkup.id。
 * 老库的建表语句里却写了 `FOREIGN KEY (checkup_id) REFERENCES prenatal_checkup(id)`。
 * 外键强制一旦生效，往这三张表写数据就会 `FOREIGN KEY constraint failed`
 * ⇒ 产检报告/照片上传 100% 失败。
 *
 * 【做法】按新定义重建表，用**显式列名**整表搬数据（列与数据一个不动），全程在一个事务里；
 * 搬完先比行数、再比**整表内容摘要**，任一不符就整体回滚。
 * 老库只做一次（新定义里没有那句外键，幂等跳过）。
 *
 * 【失败兜底】任何一步出错 ⇒ 回滚 + **保持外键强制关闭**（`_fkEnforceAllowed=false`），
 * 宁可回到「老行为」也不能让上传功能坏掉。
 */
const _CHECKUP_ID_TABLES = {
  checkup_photo: {
    cols: ['id', 'checkup_id', 'file_path', 'thumbnail_path', 'note', 'created_at'],
    ddl: `CREATE TABLE checkup_photo__rebuild (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  file_path TEXT NOT NULL,
  thumbnail_path TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
  },
  checkup_report: {
    // ⚠️ cols 只列「老库也一定有的列」：重建前要先 SELECT 这些列做摘要、搬完再比一次。
    //    DDL 里的 ocr_text/ocr_status/ocr_at 是 2026-12-23 新增的，老库没有 → 绝不能进 cols，
    //    否则 INSERT ... SELECT 会报 no such column，把整次外键修复打回退路（_fkEnforceAllowed=false）。
    //    重建后的新列留 NULL，随后 migrateDb() 里已存在就跳过。
    cols: ['id', 'checkup_id', 'checkup_type', 'filename', 'file_path', 'file_type',
      'mime_type', 'file_size', 'report_category', 'sub_item', 'created_at'],
    ddl: `CREATE TABLE checkup_report__rebuild (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  checkup_type TEXT DEFAULT 'standard',
  filename TEXT NOT NULL,
  file_path TEXT NOT NULL,
  file_type TEXT NOT NULL,
  mime_type TEXT,
  file_size INTEGER DEFAULT 0,
  report_category TEXT DEFAULT '其他',
  sub_item TEXT,
  ocr_text TEXT,
  ocr_status TEXT,
  ocr_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
  },
  lab_result: {
    cols: ['id', 'checkup_id', 'category', 'item_name', 'value', 'unit',
      'reference_min', 'reference_max', 'status', 'updated_at', 'created_at'],
    ddl: `CREATE TABLE lab_result__rebuild (
  id TEXT PRIMARY KEY,
  checkup_id TEXT NOT NULL,
  category TEXT NOT NULL,
  item_name TEXT NOT NULL,
  value REAL NOT NULL,
  unit TEXT,
  reference_min REAL,
  reference_max REAL,
  status TEXT DEFAULT 'normal',
  updated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
)`,
  },
};

function _tableRows(t) {
  try {
    const r = db.exec(`SELECT COUNT(*) FROM ${t}`);
    return (r && r[0] && r[0].values[0]) ? Number(r[0].values[0][0]) : 0;
  } catch (e) {
    return -1;
  }
}

/**
 * 整表内容摘要：按主键排序后逐行哈希，用于证明「搬完的数据和搬之前逐字一致」。
 *
 * ⚠️ 为什么光比行数不够：`INSERT INTO ... SELECT *` 是按**位置**对列的，
 * 万一历史库的列顺序和重建定义不同，数据会被静默串到别的列上，而行数**照样相等**
 * —— 行数校验完全拦不住。（已核对到最老快照，这三张表列顺序一直一致；
 * 这里再加一道内容比对，是把「静默串列」变成「直接报错回滚」。）
 * 读取失败返回 null，调用方按失败处理。
 */
function _tableDigest(t, cols) {
  try {
    const r = db.exec(`SELECT ${cols.join(', ')} FROM ${t} ORDER BY id`);
    const h = crypto.createHash('sha256');
    const rows = (r && r[0] && Array.isArray(r[0].values)) ? r[0].values : [];
    h.update(`rows=${rows.length}\n`);
    for (const row of rows) {
      // sql.js 可能给出 undefined（列缺失）；统一成 null 让两侧可比
      h.update(JSON.stringify(row.map(v => (v === undefined ? null : v))));
      h.update('\n');
    }
    return h.digest('hex');
  } catch (e) {
    return null;
  }
}

function _repairCheckupIdFks() {
  let repaired = 0;
  _fkEnforceAllowed = true; // 只有真的修失败（或回滚）时才会被置回 false
  for (const table of Object.keys(_CHECKUP_ID_TABLES)) {
    const def = _CHECKUP_ID_TABLES[table];
    const colList = def.cols.join(', ');
    let ddl = null;
    try {
      const r = db.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name='${table}'`);
      ddl = (r && r[0] && r[0].values[0]) ? String(r[0].values[0][0]) : null;
    } catch (e) { continue; }
    if (!ddl) continue;                                        // 表还不存在（全新库）→ 跳过
    if (!/REFERENCES\s+prenatal_checkup/i.test(ddl)) continue;  // 已是干净定义 → 幂等跳过

    const beforeCount = _tableRows(table);
    const beforeDigest = _tableDigest(table, def.cols);
    let prevFk = 1;
    try { prevFk = db.exec('PRAGMA foreign_keys')[0].values[0][0] ? 1 : 0; } catch (e) { /* ignore */ }

    try {
      // PRAGMA foreign_keys 在事务内是空操作，必须放在 BEGIN 之前
      db.run('PRAGMA foreign_keys = OFF');
      db.run('BEGIN');
      db.run(`DROP TABLE IF EXISTS ${table}__rebuild`);
      db.run(def.ddl);
      // ⚠️ 显式写列名，不用 `SELECT *`：`SELECT *` 靠位置对列，历史库列顺序一旦不同
      //    就会静默串列；写死列名后，列对不上会**当场报错**而不是悄悄搬错。
      db.run(`INSERT INTO ${table}__rebuild (${colList}) SELECT ${colList} FROM ${table}`);
      db.run(`DROP TABLE ${table}`);
      db.run(`ALTER TABLE ${table}__rebuild RENAME TO ${table}`);
      const afterCount = _tableRows(table);
      const afterDigest = _tableDigest(table, def.cols);
      if (beforeCount !== afterCount) {
        throw new Error(`行数不一致：迁移前 ${beforeCount} 行，迁移后 ${afterCount} 行`);
      }
      if (afterDigest === null || beforeDigest !== afterDigest) {
        throw new Error('内容摘要不一致（疑似列错位）：迁移前后数据不是逐字相同，' +
          `before=${String(beforeDigest).slice(0, 12)} after=${String(afterDigest).slice(0, 12)}`);
      }
      db.run('COMMIT');
      repaired++;
      log.migrate(`已重建 ${table}：去掉错误的 checkup_id 外键（${afterCount} 行数据逐字校验通过）`);
    } catch (e) {
      try { db.run('ROLLBACK'); } catch (e2) { /* ignore */ }
      log.error('数据库', `重建 ${table} 失败，将关闭外键强制以保证产检上传不受影响: ${e.message}`);
      _fkEnforceAllowed = false;
      try { db.run('PRAGMA foreign_keys = 0'); } catch (e2) { /* ignore */ }
      return false;
    }
    try { db.run(`PRAGMA foreign_keys = ${prevFk ? 1 : 0}`); } catch (e) { /* ignore */ }
  }
  if (repaired > 0) log.migrate(`checkup_id 外键修复完成：重建 ${repaired} 张表`);
  return true;
}

function migrateDb() {
  // 仅保留真正不在 SCHEMA 中的列（大多数列已在 CREATE TABLE 中定义）
  // 老库升级时执行 ADD COLUMN；新库因 SCHEMA 已包含则跳过
  const tableCols = {
    dose_plan: { checkin_mode: 'daily' },
    dose_checkin: { scheduled_time: null, name_snapshot: null, dosage_snapshot: null },
    // 注：原 prenatal_checkup.schedule_item_id 已移除。
    // 它不在 SCHEMA 里、全代码库零引用（既没人读也没人写），却会在老库升级时被
    // 无条件补出一个 TEXT 列 —— 纯粹的垃圾列。已建过该列的老库不受影响（内容为空、
    // 保留无害），只是不再继续给新老库添加。
    reminder: {
      priority: "medium",          // dashboard 提醒事件优先级（HIGH/MEDIUM/LOW）
    },
    pregnancy: {
      // 2026-12-11 月子模块：分娩日期 / 分娩方式。老库由这里补列，
      // 新库在 SCHEMA 里已声明（类型按声明取 TEXT，别改成一律 TEXT 之外的写法）。
      delivery_date: null,
      delivery_type: null,
    },
    daily_record: {
      waist: null,                 // 腰围记录（v0.0.28 新增）
      bust: null,                  // 胸围（v0.0.29 新增，与 waist/hip 合称三围）
      hip: null,                   // 臀围（v0.0.29 新增）
      exercise_intensity: null,    // 运动强度感受（轻松/中等/较累，v0.0.33 新增）
      progesterone: null,          // 孕酮 ng/mL（2026-12-22 新增，早孕激素化验记录项）
      estradiol: null,             // 雌二醇 pg/mL（2026-12-22 新增）
      lh: null,                    // 促黄体生成素 mIU/mL（2026-12-22 新增）
      // 产检 / B 超测量（2026-12-22 补全遗漏的记录字段；2026-12-23 增孕囊）
      gestational_sac: null,       // B超孕囊平均直径 mm（孕早期）
      gestational_sac_size: null,  // B超孕囊大小三径（如 14×13×10，单位 mm；2026-12-25 新增）
      fundal_height: null,         // 宫高 cm
      abdominal_girth: null,       // 腹围 cm
      fetal_position: null,        // 胎位（头位/臀位/横位/斜位）
      cervical_length: null,       // 宫颈长度 mm
      amniotic_fluid_index: null,  // 羊水指数 cm
      umbilical_sd: null,          // 脐动脉 S/D 比值
      fetal_weight_est: null,      // 胎儿估重 g
      // 孕期常见化验（2026-12-22 补全遗漏的记录字段）
      hemoglobin: null,            // 血红蛋白 g/L
      tsh: null,                   // 促甲状腺激素 mIU/L
      ferritin: null,              // 铁蛋白 ng/mL
      vitamin_d: null,             // 维生素D ng/mL
      hba1c: null,                 // 糖化血红蛋白 %
      bile_acid: null,             // 总胆汁酸 μmol/L
      // 自定义记录条目每天的取值（2026-12-22 用户需求）：JSON 对象，键是自定义记录项 id
      custom_records: null,
      // 按记录项隔离的备注（2026-12-29）：JSON 对象，键是记录类型，老库补列
      record_notes: null,
      // 睡眠时段 / 日记正文独立列（2026-12-29）：不再和共享 note 互相覆盖
      sleep_start: null,
      sleep_end: null,
      diary_html: null,
    },
    push_log: {
      payload: null,               // 推送正文（重试时原样重发，v0.0.28 新增）
      channel: 'wecom',            // 推送渠道 wecom/feishu（v0.0.28 新增；老记录归为企业微信）
    },
    pregnancy_photo: {
      // 相册自定义标签（2026-12-11 用户反馈后新增）：逗号连接的文本，空值 NULL。
      // 归一/拆分口径只在 services/photo-tags.js 一处，别在路由里再写一份。
      tags: null,
      // 纪念相册封面（2026-12-11 新增）：1 = 用户指定的封面照片，同一孕期最多一张。
      // 互斥由 PUT /photos/:id 保证（设 1 时先把同孕期其它记录清 0），
      // 导出 PDF 时封面页用它，没设就保持原来的纯文字封面。
      is_cover: 0,
    },
    // 手机端同步（0.0.39）：勾选状态要能判「我改之前是哪一版」。老库在这里补列，
    // 补完由下面 migrateDb 末尾的 UPDATE 用 created_at 回填。
    checklist_item: {
      updated_at: null,
    },
    // 检查报告（2026-12-16 纳入手机端同步）：老库补 updated_at，
    // 供增量拉取（updated_at >= since）与「判冲突」使用；回填走 created_at。
    // 2026-12-23 起再加三列：记录单 OCR 的纯文本 / 状态 / 时间（老库 ADD COLUMN，默认 NULL）。
    checkup_report: {
      updated_at: null,
      ocr_text: null,
      ocr_status: null,
      ocr_at: null,
    },
    // 设备端口请求签名（0.0.39）：老库补 sign_key，补出来是 NULL ⇒
    // 那台设备在中间件里会被拒（要求重新配对），不会变成"没 key 就免签"的后门。
    device: {
      sign_key: null,
    },
  };

  let migrated = 0;
  let failed = 0;
  for (const [table, cols] of Object.entries(tableCols)) {
    try {
      const existing = queryAll(`PRAGMA table_info(${table})`);
      const existingCols = new Set(existing.map(c => c.name));
      for (const [col, defaultVal] of Object.entries(cols)) {
        if (!existingCols.has(col)) {
          try {
            // 沿用 SCHEMA 里声明的类型（数值列必须是 REAL/INTEGER，不能用 TEXT —— 见函数注释）
            const colType = declaredColumnType(table, col) || 'TEXT';
            db.run(`ALTER TABLE ${table} ADD COLUMN ${col} ${colType}`);
            if (defaultVal !== null) {
              db.run(`UPDATE ${table} SET ${col} = ? WHERE ${col} IS NULL`, [defaultVal]);
            }
            migrated++;
            log.migrate(`添加列 ${col} → ${table}`);
          } catch (e) {
            // ⚠️ 失败必须计数并向上暴露：原来只打日志，随后照样写 user_version，
            // 于是「迁移没做完」被记成「已是最新结构」，下次启动不再重试。
            failed++;
            log.error(`迁移失败 ${table}.${col}: ${e.message}`);
          }
        }
      }
    } catch (e) {
      failed++;
      log.error(`迁移检查表 ${table} 失败: ${e.message}`);
    }
  }
  try {
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    db.run(`UPDATE app_config SET created_at = ? WHERE created_at IS NULL`, [now]);
    db.run(`UPDATE app_config SET updated_at = ? WHERE updated_at IS NULL`, [now]);
  } catch (e) {}
  // 先建新索引再去掉旧约束；SQLite 的多个 NULL 互不冲突，故按天的空时段统一折成空串。
  // 旧库升级、恢复旧备份以及旧设备的 INSERT 都可能留下 NULL。
  try {
    db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_dose_checkin_slot ON dose_checkin (plan_id, date, COALESCE(scheduled_time, ''))");
    db.run('DROP INDEX IF EXISTS idx_dose_checkin_plan_date');
  } catch (e) {
    failed++;
    log.error('数据库', `迁移用药打卡唯一索引失败: ${e.message}`);
  }
  // checklist_item 从 0.0.39 起参与手机端同步（勾选状态要能传回 NAS）：
  // 「判冲突」依赖 updated_at，老库补列后必须回填 —— 否则这些行 updated_at 是 NULL，
  // 增量拉取（updated_at >= since）永远挑不到，手机端第一次全量同步根本看不到待产清单。
  // 回填用 created_at（保留原始先后顺序），created_at 也空才退到当前时间。
  try {
    db.run(`UPDATE checklist_item SET updated_at = COALESCE(NULLIF(created_at, ''), datetime('now'))
            WHERE updated_at IS NULL`);
  } catch (e) {
    // 表还不存在（全新库由 SCHEMA 建）等情况：不影响启动
  }
  // 同一口径给 checkup_report 回填：不回填的话老报告 updated_at 是 NULL，
  // 增量拉取永远挑不到 —— 手机端只看得到「纳入同步之后」新传的那几份。
  try {
    db.run(`UPDATE checkup_report SET updated_at = COALESCE(NULLIF(created_at, ''), datetime('now'))
            WHERE updated_at IS NULL`);
  } catch (e) {
    // 表不存在（全新库）或迁移失败：启动不受影响
  }
  if (migrated > 0) {
    log.migrate(`完成: 共迁移 ${migrated} 个字段${failed ? `，失败 ${failed} 项` : ''}`);
  } else {
    log.db(failed ? `无需迁移，但有 ${failed} 项检查失败` : '无需迁移');
  }
  return { migrated, failed };
}

/**
 * 给同步白名单里的表挂「删除留痕」触发器（幂等）。
 *
 * 【为什么用触发器，而不是在各个 DELETE 路由里记一笔】
 * 删数据的路径不止一条：单个删除接口、批量删除、`DELETE FROM pregnancy` 的级联、
 * 同步提交里的 delete op、恢复时整表清空……要在一处不漏地覆盖，只有数据库自己知道。
 * 逐个路由补的代价是：新加一个删除接口的人不会知道还要记这一笔，而漏掉的症状
 * 是「手机上那条早删了的记录一直还在」，没有人会联想到触发器。
 *
 * 【为什么不在 SCHEMA 里写】
 * SCHEMA 是按 `;` 切分后逐条执行的（见 applySchemaAndMigrate），触发器体内的
 * `INSERT …;` 会被切成半截语句直接报错。所以触发器单独在这里逐条执行。
 *
 * 【为什么带 WHEN】
 * 恢复/导入时整表 DELETE 会灌出成千上万条"删除"，那会把手机上所有数据清空。
 * `sync_mute` 是单行开关，恢复期间置 1（见 routes/export.js 的 withSyncMute）。
 * 读不到开关（NULL）时按「静音」处理 —— 宁可不发删除，也不能发一堆假删除。
 */
function _ensureSyncTriggers() {
  let ok = 0;
  const failed = [];
  for (const table of Object.keys(SYNC_TABLES)) {
    const sql = `CREATE TRIGGER IF NOT EXISTS trg_sync_del_${table}
AFTER DELETE ON ${table}
WHEN COALESCE((SELECT muted FROM sync_mute WHERE id = 1), 0) = 0
BEGIN
  INSERT OR REPLACE INTO sync_tombstone (table_name, row_id, deleted_at)
  VALUES ('${table}', OLD.id, datetime('now'));
END`;
    try {
      db.run(sql);
      ok++;
    } catch (e) {
      failed.push({ table, error: e.message });
    }
  }
  if (failed.length) {
    // 挂不上就是「这张表的删除手机端收不到」，属于功能缺失而不是崩溃：留痕并放行，
    // 但绝不能只是静默 —— 排查时得能看到是哪张表、什么错。
    log.error('数据库', `删除留痕触发器创建失败 ${failed.length} 张表`, {
      first: failed[0].table + ': ' + failed[0].error,
    });
  } else {
    log.db(`删除留痕触发器就绪: ${ok} 张表`);
  }
  return { ok, failed };
}

/**
 * 静音/恢复删除留痕。恢复、导入这类「整表清空再灌」的操作必须在里面跑，
 * 否则一次恢复会变成给所有手机发「全删了」。
 */
function setSyncMute(muted) {
  try {
    db.run('UPDATE sync_mute SET muted = ? WHERE id = 1', [muted ? 1 : 0]);
    return true;
  } catch (e) {
    log.warn('数据库', `设置删除留痕静音失败: ${e.message}`);
    return false;
  }
}

/**
 * 启动时把静音开关强制归零。
 * 上次恢复中途崩溃（进程被杀 / 断电）会把 muted 留在 1，那之后所有删除都不会留痕，
 * 而且是**永久静默**、没有任何报错。启动时归零是唯一可靠的兜底。
 */
function resetSyncMute() {
  try {
    db.run('UPDATE sync_mute SET muted = 0');
  } catch (e) { /* 表不存在说明 schema 还没跑完，忽略 */ }
}

/** 清空删除留痕（恢复之后调用：那一刻的"删除"是恢复过程本身，不该发给手机）。 */
function clearSyncTombstones() {
  try {
    db.run('DELETE FROM sync_tombstone');
    return true;
  } catch (e) {
    log.warn('数据库', `清理删除留痕失败: ${e.message}`);
    return false;
  }
}

/**
 * 「数据代次」：每次整库恢复 +1。
 *
 * 【为什么需要】恢复是「时间倒流」—— 回滚到某个备份之后，增量游标（since）就失去意义：
 * 手机按自己的 since 去拉，永远拉不到"备份里没有、恢复前才建的那些记录已经没了"。
 * 客户端每次拉取都拿到 epoch，发现与自己保存的不一样 ⇒ 清本地缓存、从 0 全量重拉一次。
 * 这比在恢复时伪造几千条删除留痕可靠得多，也不会因为恢复中途失败而发错删除。
 */
function getSyncEpoch() {
  try {
    const row = queryOne("SELECT value FROM app_config WHERE key = 'sync_epoch'");
    const n = row ? parseInt(row.value, 10) : 0;
    return Number.isFinite(n) && n > 0 ? n : 1;
  } catch (e) {
    return 1;
  }
}

function bumpSyncEpoch() {
  try {
    const cur = getSyncEpoch();
    const next = cur + 1;
    const row = queryOne("SELECT id FROM app_config WHERE key = 'sync_epoch'");
    if (row) {
      run("UPDATE app_config SET value = ?, updated_at = datetime('now') WHERE key = 'sync_epoch'", [String(next)]);
    } else {
      run(
        "INSERT INTO app_config (id, key, value, description) VALUES (?, 'sync_epoch', ?, '数据代次：每次整库恢复 +1，手机端据此清缓存全量重拉')",
        [crypto.randomUUID(), String(next)]
      );
    }
    return next;
  } catch (e) {
    log.warn('数据库', `数据代次递增失败: ${e.message}`);
    return null;
  }
}

/** 执行建表语句 + 结构迁移。initDb 与 reloadFromFile 共用（两条语句都幂等）。 */
function applySchemaAndMigrate() {
  // 先读库 structures 版本（SQLite 原生，存在文件头，损坏库可能读不出 → 当作 0）。
  let libVersion = 0;
  try {
    const v = db.exec('PRAGMA user_version');
    libVersion = (v[0] && v[0].values[0][0]) || 0;
  } catch (e) {
    log.warn('数据库', `读取结构版本失败（按 0 处理）: ${e.message}`);
  }
  // 降级安装：库比应用新。旧代码不认识新列，继续写入可能让新数据回退，
  // 所以明确标记「未就绪」而不是装作正常；但不阻断启动 —— 用户还要进来导出/恢复。
  if (libVersion > SCHEMA_VERSION) {
    const msg = `数据库结构版本 ${libVersion} 高于当前应用支持的 ${SCHEMA_VERSION}（疑似用更老的应用打开新库）`;
    log.error('数据库', `${msg} —— 请勿继续录入，先升级到匹配的应用版本，或用升级前备份恢复`);
    _dbHealth.ok = false;
    if (!_dbHealth.reason) _dbHealth.reason = msg;
  }

  // ⚠️ 必须在「执行 SCHEMA（含 PRAGMA foreign_keys=ON）」之前做：
  //    此刻连接级外键开关还是默认的 OFF，重建表不会被任何外键约束干扰。
  //    全新库里这三张表还不存在 ⇒ 直接跳过，由下面的 SCHEMA 建成干净定义。
  _repairCheckupIdFks();

  // SCHEMA 含多条语句，逐条执行（run() 只支持单条）
  // 每条独立 try/catch，防止单条失败阻断后续表创建
  const statements = SCHEMA.split(';').map(s => s.trim()).filter(s => s.length > 0);
  let schemaOk = 0, schemaFail = 0;
  const failed = [];
  for (const stmt of statements) {
    try {
      db.run(stmt);
      schemaOk++;
    } catch (e) {
      schemaFail++;
      if (failed.length < 3) failed.push({ sql: stmt.substring(0, 60), error: e.message });
      console.error('[db] Schema 语句失败:', e.message, '| 语句:', stmt.substring(0, 80));
    }
  }
  if (schemaFail > 0) {
    // ⚠️ 这里**不能只打印**：原先 schemaFail 只 console.error，随后仍打印「数据库就绪」，
    // 于是「库文件损坏」表现为「应用正常启动、网关显示健康、但每个请求都失败」，
    // 而且 saveDb() 还会把损坏内容原样写回。现在至少要让状态可见（health + error 日志）。
    log.error('数据库', `Schema 执行完成: ${schemaOk} 成功, ${schemaFail} 失败（数据库可能已损坏）`, {
      firstError: failed[0] && failed[0].error,
      firstStmt: failed[0] && failed[0].sql,
    });
    _dbHealth.ok = false;
    if (!_dbHealth.reason) {
      _dbHealth.reason = `Schema 执行失败 ${schemaFail} 条：${(failed[0] && failed[0].error) || '未知错误'}`;
    }
  } else {
    log.db(`Schema 执行完成: ${schemaOk} 成功, 0 失败`);
  }

  // 删除留痕触发器（放 SCHEMA 之后：表得先存在）。失败不阻断启动，但会打 error。
  // 静音开关强制归零 —— 上次恢复中途崩溃不能留下永久静音。
  resetSyncMute();
  _ensureSyncTriggers();
  // SCHEMA 里那句 PRAGMA foreign_keys=ON 已经执行过；若前面重建失败，
  // 这里显式把它压回 OFF（退回老行为，保功能）。
  if (!_fkEnforceAllowed) {
    try { db.run('PRAGMA foreign_keys = 0'); log.warn('数据库', '外键强制已关闭（checkup_id 外键修复未成功）'); } catch (e) { /* ignore */ }
  }

  const mig = migrateDb();
  if (mig.failed > 0) {
    // 迁移没做完：**绝不写新版本号**。保持旧值，下次启动会重试（ADD COLUMN 幂等），
    // 否则「半迁移」会被永久记成「已是最新」，再也不会自愈。
    const msg = `结构迁移有 ${mig.failed} 项失败（已迁移 ${mig.migrated} 项）`;
    log.error('数据库', `${msg} —— 结构可能不完整，请查看 info.log 并按需用备份恢复`);
    _dbHealth.ok = false;
    if (!_dbHealth.reason) _dbHealth.reason = msg;
  } else if (libVersion < SCHEMA_VERSION) {
    try {
      db.run(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      log.migrate(`结构版本 ${libVersion} → ${SCHEMA_VERSION}`);
    } catch (e) {
      // 写版本失败不致命（迁移已成功、数据正确），但要让排查看得到
      log.error('数据库', `写入结构版本失败: ${e.message}`);
    }
  }

  // 拉取索引（第 250 轮）：必须放 migrateDb 之后 —— 老库的 checklist_item / checkup_report
  // 的 updated_at 是迁移时补出来的，先建索引会因缺列失败。
  _ensurePullIndexes();

  // daily_record 业务键唯一（第 251 轮）：必须在 _ensurePullIndexes 之后 —— 先去重再建 UNIQUE，
  // 顺序反了会在老库上直接 CREATE 失败（见函数注释）。
  _ensureDailyUnique();
}

/**
 * `daily_record (pregnancy_id, record_date)` 唯一索引（第 251 轮）。
 *
 * 【为什么现在才敢建】R247 起服务端 push 已按业务键归并（`BUSINESS_KEYS` / `_businessOwner`），
 * 客户端 pull 也是按业务键对齐；但库层一直只有普通索引（idx_daily_record_preg_date），
 * 「同一天两条」仍可由历史数据 / 并行写路径产生 —— by-date 查询只回一条，另一条就成了
 * 谁也看不见、却会一直同步/参与统计的幽灵行。
 *
 * 【为什么不能直接 CREATE UNIQUE】老库可能已有同一天两条，CREATE UNIQUE INDEX 会整体失败
 * （连索引都建不出来，缺陷继续）。所以：先按 (pregnancy_id, record_date) 分组找重，
 * 每组留 `updated_at` 最新的一条（空值排最后、同值按 id 稳定挑一条），删掉其余，
 * 再建 UNIQUE。删除走 db.run，会自动经 `trg_sync_del_daily_record` 写 `sync_tombstone`，
 * 客户端下次 pull 就能把本地那份一起收敛（不会出现「服务端删了、客户端还留着」）。
 *
 * 【幂等】已有 uq_daily_record_preg_date 就直接返回，不重复扫表、不重复删行；
 * 任何一步失败只 warn，不让启动流程停下来（下次启动会重试）。
 */
function _ensureDailyUnique() {
  const NAME = 'uq_daily_record_preg_date';
  try {
    const idx = db.exec('PRAGMA index_list(daily_record)');
    const names = (idx && idx[0] && idx[0].values) ? idx[0].values.map((r) => String(r[1])) : [];
    if (names.includes(NAME)) return; // 已经建过

    const groups = queryAll(
      'SELECT pregnancy_id, record_date, COUNT(*) AS n FROM daily_record GROUP BY pregnancy_id, record_date HAVING n > 1',
    );
    const removed = [];
    for (const g of groups) {
      const rows = queryAll(
        "SELECT id FROM daily_record WHERE pregnancy_id = ? AND record_date = ? ORDER BY COALESCE(updated_at, '') DESC, id ASC",
        [g.pregnancy_id, g.record_date],
      );
      // 第一行是留下的那份
      for (const r of rows.slice(1)) {
        run('DELETE FROM daily_record WHERE id = ?', [r.id]);
        removed.push({ id: String(r.id), pregnancy_id: String(g.pregnancy_id), record_date: String(g.record_date) });
      }
    }
    db.run(`CREATE UNIQUE INDEX IF NOT EXISTS ${NAME} ON daily_record (pregnancy_id, record_date)`);

    if (removed.length) {
      log.warn(
        '数据库',
        `daily_record 业务键去重：${groups.length} 组同一天多条，删除 ${removed.length} 行（已写 tombstone，客户端 pull 会收敛）: ` +
          removed.slice(0, 20).map((r) => `${r.record_date}/${r.id}`).join(', ') +
          (removed.length > 20 ? ` …共 ${removed.length} 行` : ''),
      );
    } else {
      log.db('daily_record 业务键唯一索引就绪（无重复行）');
    }
  } catch (e) {
    log.warn('数据库', `daily_record 唯一索引未建成（下次启动重试）: ${e.message}`);
  }
}

/**
 * 增量拉取索引（第 250 轮）：`/sync/pull` 对每张 upsert 表都是
 * `WHERE updated_at >= ? ORDER BY updated_at ASC, id ASC LIMIT ?` 翻页。
 * 这 14 张表历史上只有业务键索引，没有 `updated_at` 索引 —— 于是每页都要全表扫 + 排序。
 * 万级行时客户端看到的就是「每 2 秒才一页」，9 万行级别扩容后会更慢。
 *
 * 【为什么逐表 try/catch 而不是写进 SCHEMA】老库的 `checklist_item` / `checkup_report`
 * 是后来才补的 `updated_at`（见 migrateDb），所以必须放在 migrateDb **之后**；
 * 单表建索引失败也不能让整个启动流程停下来。
 *
 * 【业务键侧】`daily_record (pregnancy_id, record_date)` 已有普通索引（idx_daily_record_preg_date）。
 * **没有**改成 UNIQUE：历史库里可能已有同一天两条，CREATE UNIQUE 会直接失败；
 * 同一天归并仍由 R247 的业务键逻辑负责（`BUSINESS_KEYS` / `_businessOwner` + 客户端 dropDailyDuplicates）。
 */
function _ensurePullIndexes() {
  let ok = 0;
  const failed = [];
  const upserts = Object.keys(SYNC_TABLES).filter((t) => SYNC_TABLES[t].mode === 'upsert');
  for (const table of upserts) {
    try {
      const info = db.exec(`PRAGMA table_info(${table})`);
      const cols = (info && info[0] && info[0].values) ? info[0].values.map((r) => String(r[1])) : [];
      if (!cols.includes('updated_at')) continue; // append 表 / 老库缺列 → 跳过
      db.run(`CREATE INDEX IF NOT EXISTS idx_${table}_updated ON ${table} (updated_at)`);
      ok++;
    } catch (e) {
      failed.push({ table, error: e.message });
    }
  }
  if (failed.length) {
    log.warn('数据库', `拉取索引 ${failed.length} 张表未建成: ${failed.map((f) => `${f.table}(${f.error})`).join('; ')}`);
  } else {
    log.db(`拉取索引就绪: ${ok} 张 upsert 表按 updated_at`);
  }
}

/**
 * 从磁盘上的 .db 文件重新载入内存 —— 供「整库文件替换」式的恢复使用。
 *
 * ⚠️ 为什么必须有它：本模块是「内存 SQLite + 每 30 秒整库落盘」（见 saveDb / setInterval）。
 * 如果只把备份文件覆盖到 config.DATABASE_PATH 而**不重载内存**，
 * 那么下一次 saveDb()（最迟 30 秒后）就会把**恢复之前的旧数据**整库写回去，
 * 恢复被静默撤销 —— 而接口却回报「成功，重启后生效」，用户只会以为备份有问题。
 *
 * 文件不是合法 SQLite 时会抛错（调用方负责回滚）。
 */
async function reloadFromFile() {
  if (!SQLModule) SQLModule = await initSqlJs();
  const dbPath = config.DATABASE_PATH;
  if (!fs.existsSync(dbPath)) throw new Error('数据库文件不存在');

  const fileBuffer = fs.readFileSync(dbPath);
  // new Database() 会校验文件头；再补一次「能否列出表」的健全性检查
  const fresh = new SQLModule.Database(fileBuffer);
  fresh.exec('SELECT count(*) FROM sqlite_master');

  db = fresh;
  _txDepth = 0; // 连接已被整体替换，之前若有未结束的事务也不复存在，计数必须归零
  // 换库成功 ⇒ 旧的「未就绪」结论（损坏 / 0 字节 / 迁移失败）属于已经被替换掉的那份旧库，
  // 先复位成健康，再由 applySchemaAndMigrate 在**新库**上复检：新库若仍有问题会重新标红并给出新 reason。
  // 不复位的话：启动时库损坏（ok:false）→ 用户在设置页恢复备份成功，/api/health 仍永远 degraded、
  // 自动备份（runAutoBackup）也永远被跳过，直到重启进程（P3-68）。
  // preserved_path 保留，方便用户回头找那份损坏文件。
  _dbHealth = { ok: true, reason: null, preserved_path: _dbHealth.preserved_path || null, recovered_from: null };
  // 同上：迁移/建表期间锁住，别让那几十次写各自触发一次合并落盘
  lockDb();
  try {
    applySchemaAndMigrate();
  } finally {
    unlockDb();
  }
  // 换库成功 ≠ 新库可用：若恢复的是一个结构版本高于当前应用的库（降级安装后恢复新版本备份）、
  // 或新库上的 Schema / 迁移失败，applySchemaAndMigrate 已把 _dbHealth.ok 标成 false。
  // 这时必须抛错让调用方回滚（/export/restore-db 的 catch 会拷回 pre_restore 并重载）——
  // 不抛的话恢复接口会回报「恢复成功，已立即生效」，而实际内存库处于「未就绪、请勿继续录入」。
  if (!_dbHealth.ok) {
    log.error('数据库', `重新载入的数据库未就绪：${_dbHealth.reason}`);
    throw new Error(`数据库未就绪：${_dbHealth.reason}`);
  }
  log.db('已从文件重新载入数据库（内存与磁盘一致）');
  return true;
}

/**
 * 探活一个库文件：能否打开并列出表。返回 null 表示正常，否则返回失败原因。
 * ⚠️ 必须用独立的 Database 实例探测（sql.js 给每个实例分配独立的临时文件名，
 * 不会碰到正在使用的库）。也**不能只依赖构造是否抛错** ——
 * sql.js 的 new Database(buf) 不校验文件头，垃圾文件照样构造成功，要到第一次
 * 执行语句时才报 "file is not a database"。
 */
function _probeDbFile(buffer) {
  let probe = null;
  try {
    probe = new SQLModule.Database(buffer);
    // ⚠️ 只用 sqlite_master 探活**不够**：数据页损坏时它照样能列出表。
    // （实测：把第 2 页清零后 `SELECT count(*) FROM sqlite_master` 仍正常返回，
    //   要读到那张表的数据才报 "database disk image is malformed"。）
    // PRAGMA quick_check 会真正扫页，能发现页损坏与索引不一致；代价随库体积线性增长
    // （77KB 实测 8ms，家用库规模可忽略）。
    const r = probe.exec('PRAGMA quick_check');
    const vals = (r && r[0]) ? r[0].values.map(v => String(v[0])) : [];
    if (!(vals.length === 1 && vals[0] === 'ok')) {
      return '完整性检查未通过：' + (vals.slice(0, 2).join(' / ') || '(无返回)');
    }
    return null;
  } catch (e) {
    return e.message;
  } finally {
    try { if (probe) probe.close(); } catch (e) { /* 释放失败无所谓 */ }
  }
}

/**
 * 找出最近的整库备份，供启动自检兜底。
 * 认三类：用户手动备份 `backup_*`、每日自动备份 `auto-*`、升级前快照 `pre-upgrade-*`。
 * ⚠️ 只认 backup_ 时，自动备份等于白做 —— 损坏恢复会报「没有可用备份」。
 */
function _newestDbBackup() {
  const dirs = [path.join(config.DATA_DIR || '', 'backups'), config.BACKUPS_DIR];
  const found = [];
  for (const base of dirs) {
    if (!base) continue;
    let names = [];
    try { names = fs.readdirSync(base); } catch (e) { continue; }
    for (const n of names) {
      if (!/^(backup_|auto-|pre-upgrade-|pre_restore_).*\.db$/i.test(n)) continue;
      const fp = path.join(base, n);
      try {
        const st = fs.statSync(fp);
        if (st.size > 0) found.push({ path: fp, mtime: st.mtimeMs });
      } catch (e) { /* 单个文件读不到就跳过 */ }
    }
  }
  // 按时间倒序，**逐个探活**，返回第一个真正可用的。
  // 原来只取 found[0]：最新那份若恰好是复制中断的半截文件，就会直接判「没有可用备份」
  // 并以空库启动 —— 而更早那份明明还能用。
  found.sort((a, b) => b.mtime - a.mtime);
  for (const f of found) {
    try {
      const err = _probeDbFile(fs.readFileSync(f.path));
      if (!err) return f;
      log.warn('数据库', `备份不可用，继续找更早的: ${f.path}（${err}）`);
    } catch (e) {
      log.warn('数据库', `备份读取失败，跳过: ${f.path}（${e.message}）`);
    }
  }
  return null;
}

/**
 * 每日自动整库备份 —— 用户从不手动备份时的最后一道回退。
 *
 * 【为什么需要】损坏自检会回退到「最近的备份」，但本项目此前只有用户手动
 * `POST /export/backup-db` 才产生 `backup_*.db`。也就是说：**从没点过备份的用户，
 * 一旦库损坏就是空库启动**（原文件虽保全，但普通用户不会手工抢救）。
 *
 * 【口径】
 *   · 每天最多一份 `auto-YYYY-MM-DD.db`，存在即跳过（幂等）；
 *   · 先 saveDb() 保证磁盘快照是最新的，再复制；复制后再 fsync；
 *   · 只保留最近 7 份，只清自己生成的 `auto-*`，**不碰**用户手动备份；
 *   · 任何失败都只告警，绝不影响业务（备份是兜底，不是主路径）。
 */
function runAutoBackup() {
  if (!db || _dbLocked || _savingDb || _savingDbAsync || _txDepth > 0) return false;
  try {
    const dir = config.BACKUPS_DIR;
    if (!dir) return false;
    fs.mkdirSync(dir, { recursive: true });
    const d = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const dest = path.join(dir, `auto-${day}.db`);
    if (fs.existsSync(dest) && fs.statSync(dest).size > 0) return false; // 今天已备过

    saveDb(); // 同步落盘，确保复制到的是最新快照
    if (_lastSaveError) {
      log.warn('数据库', `自动备份跳过：落盘失败（${_lastSaveError.message}）`);
      return false;
    }
    fs.copyFileSync(config.DATABASE_PATH, dest);
    try { _fsyncPathSync(dest); } catch (e) { /* 快照刷盘失败不致命，下次会覆盖 */ }
    try { fs.chmodSync(dest, 0o600); } catch (e) { /* 备份同样含健康数据，权限尽力收紧 */ }
    // 复制也可能被磁盘满截断：坏快照留着会占位，还可能被启动回退选中（现在虽会跳过，但没必要留）
    const bakErr = _probeDbFile(fs.readFileSync(dest));
    if (bakErr) {
      try { fs.unlinkSync(dest); } catch (e) { /* 删不掉也比留着坏文件强 */ }
      log.error('数据库', `每日自动备份校验失败，已删除坏文件: ${bakErr}`);
      return false;
    }
    log.db(`每日自动备份完成: ${dest}`);

    // 只保留最近 7 份 auto-*（按文件名排序 = 按日期排序）
    const olds = fs.readdirSync(dir).filter((n) => /^auto-\d{4}-\d{2}-\d{2}\.db$/.test(n)).sort();
    for (const n of olds.slice(0, Math.max(0, olds.length - 7))) {
      try { fs.unlinkSync(path.join(dir, n)); } catch (_) { /* 删不掉就留着 */ }
    }
    return true;
  } catch (e) {
    log.warn('数据库', `每日自动备份失败（不影响使用）: ${e.message}`);
    return false;
  }
}

async function initDb() {
  SQLModule = await initSqlJs();
  const SQL = SQLModule;
  const dbPath = config.DATABASE_PATH;
  const dir = path.dirname(dbPath);

  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // 清理上次崩溃/断电残留的临时落盘文件：它们永远不该被读，只会占空间。
  // 只删这两个精确后缀，绝不碰库文件本身或备份。
  for (const suffix of ['.tmp', '.tmp-async']) {
    const p = dbPath + suffix;
    try {
      if (fs.existsSync(p)) { fs.unlinkSync(p); log.db(`已清理残留临时文件: ${p}`); }
    } catch (e) { log.warn('数据库', `清理残留临时文件失败: ${p}（${e.message}）`); }
  }

  // 清理上传临时目录：成功上传的文件都会被 rename 走，留在 .upload-tmp 的只可能是
  // 中断/异常残留（含隐私照片、且默认 644）。只认这个专用目录，
  // **绝不动历史 `uploads/`** —— 那里可能还有老版本的用户数据。
  try {
    const upTmp = path.join(config.DATA_DIR || '', '.upload-tmp');
    if (config.DATA_DIR && fs.existsSync(upTmp)) {
      let n = 0;
      for (const f of fs.readdirSync(upTmp)) {
        try { fs.unlinkSync(path.join(upTmp, f)); n++; } catch (e) { /* 单个删不掉就跳过 */ }
      }
      if (n > 0) log.db(`已清理上传临时文件 ${n} 个`);
    }
  } catch (e) { log.warn('数据库', `清理上传临时目录失败: ${e.message}`); }

  const dbExists = fs.existsSync(dbPath);
  log.db(`数据库${dbExists ? '已存在' : '新建'}: ${dbPath}`);

  // ---------- 启动自检：损坏 / 0 字节 ----------
  // 没有这一段时的表现（实测）：库损坏后应用**照常启动**、网关显示健康、
  // 日志照样打「数据库就绪」，但每个请求都失败；更糟的是 saveDb() 会把损坏内容
  // 原样写回，覆盖掉最后一次可能还能抢救的副本。
  let broken = null;
  let fileBuffer = null;
  let preservedPath = null;
  let recoveredFrom = null;

  if (dbExists) {
    fileBuffer = fs.readFileSync(dbPath);
    if (fileBuffer.length === 0) {
      // 0 字节 = 上次落盘中途断电/磁盘写满。绝不能当成「新装」静默继续。
      broken = '数据库文件为 0 字节（疑似上次写入中途中断）';
    } else {
      broken = _probeDbFile(fileBuffer);
    }
  }

  if (broken) {
    log.error('数据库', `启动自检未通过：${broken}`, { path: dbPath });

    // ① 保全原文件：改名留档，**绝不覆盖、绝不删除** —— 这是能否人工抢救的前提。
    //    改名失败就中止启动：宁可起不来，也不能让后面的 saveDb() 写回损坏内容。
    try {
      preservedPath = `${dbPath}.corrupt-${config.localFileTimestamp()}`;
      fs.renameSync(dbPath, preservedPath);
      log.error('数据库', `原文件已保全（未删除、未覆盖）: ${preservedPath}`);
    } catch (e) {
      log.error('数据库', `保全原文件失败: ${e.message}`);
      throw new Error(`数据库损坏且无法保全原文件（${e.message}）—— 已中止启动，以免覆盖数据`);
    }

    // ② 自动回退到最近的整库备份（备份本身也要探活，避免回退到一个同样坏的文件）
    const bak = _newestDbBackup();
    if (bak) {
      const bakBroken = _probeDbFile(fs.readFileSync(bak.path));
      if (!bakBroken) {
        fs.copyFileSync(bak.path, dbPath);
        fileBuffer = fs.readFileSync(dbPath);
        recoveredFrom = bak.path;
        log.error('数据库', `已自动回退到最近的整库备份: ${bak.path}`);
      } else {
        log.error('数据库', `最近的备份同样不可用（${bakBroken}），跳过: ${bak.path}`);
      }
    }

    if (!recoveredFrom) {
      // 没有可用备份：以空库启动（保证应用可用，用户才能进设置页恢复备份），
      // 但把状态标出来，让 /api/health 与日志都能看见，而不是装作一切正常。
      fileBuffer = null;
      log.error('数据库', '没有可用的整库备份 —— 将以【空数据库】启动。原数据文件已保全，' +
        '请勿继续录入；可在「设置 → 备份与恢复」中用更早的备份恢复。');
    }
  }

  if (fileBuffer) {
    db = new SQLModule.Database(fileBuffer);
    log.db('旧数据库加载成功');
  } else {
    db = new SQLModule.Database();
    log.db(broken ? '创建新数据库（原库损坏且无可用备份）' : '创建新数据库');
  }

  if (recoveredFrom) {
    _dbHealth = { ok: true, reason: null, preserved_path: preservedPath, recovered_from: recoveredFrom };
  } else if (broken) {
    _dbHealth = { ok: false, reason: broken, preserved_path: preservedPath, recovered_from: null };
  }

  // lock 包住：migrateDb 里有几十次写（ADD COLUMN / UPDATE / 重建表）。
  // 不锁的话这些写会各自触发一次合并落盘，把启动时间拖长一倍以上。
  // 解锁后由下面的 saveDb() 统一落一次盘。
  lockDb();
  try {
    applySchemaAndMigrate();
  } finally {
    unlockDb();
  }
  // 一次性存储迁移：把历史误写到安装目录的业务文件搬进持久化目录（幂等、非破坏）
  try { require('./storage-migrate').migrateStorage(module.exports); } catch (e) { log.warn('存储迁移', e.message); }
  // 历史媒体补齐：HEIC 转 JPEG（浏览器解不开 HEIC）+ 给老照片补缩略图（异步、幂等、失败不影响启动）
  try { require('./services/media-backfill').startMediaBackfill(module.exports); } catch (e) { log.warn('媒体补齐', e.message); }
  saveDb();
  // 每日自动备份：库不健康时**不备** —— 否则会把空库/坏库覆盖成「今天的备份」。
  if (_dbHealth.ok) runAutoBackup();
  if (_dbHealth.ok) {
    log.db('数据库就绪');
  } else {
    log.error('数据库', `数据库**未就绪**（${_dbHealth.reason}）—— 应用可启动但数据不可靠，请尽快用备份恢复`, {
      preserved: _dbHealth.preserved_path,
    });
  }

  // 定时落盘用异步版本：writeFileSync 会同步阻塞事件循环，让应用周期性顿一下
  // 兜底定时落盘：正常情况下写入已由 markDirty 的合并落盘即时写出（见 _flushOnce），
  // 这里兜住被跳过的场景（事务中、恢复期、写盘进行中、上一轮写盘失败）。
  setInterval(() => { saveDbAsync().catch((e) => console.error('[db] 定时落盘失败:', e.message)); }, 30000);
  // 跨天仍不重启也要有当天备份：每 6 小时检查一次（runAutoBackup 自己幂等）。
  setInterval(() => { if (_dbHealth.ok) runAutoBackup(); }, 6 * 60 * 60 * 1000);
}

/**
 * 重新施加「连接级」PRAGMA。
 *
 * ⚠️ 必须有它：sql.js 的 db.export() 内部实现是
 *   sqlite3_close_v2 → FS.readFile → sqlite3_open
 * ——也就是**把连接关掉重建**。而 `foreign_keys` 是**连接级**开关（不随库文件持久化），
 * 重建后自动回到默认值 OFF；SCHEMA 里那句 `PRAGMA foreign_keys=ON` 只在
 * initDb / reloadFromFile 时执行过一次。于是只要发生一次落盘导出，
 * **整个库的外键约束与 ON DELETE CASCADE 就全部失效**（实测：删 pregnancy 后
 * 子表 habit_checkin 的行仍在、孤儿记录可任意插入）。
 * 注意 initDb 自身末尾就会 saveDb() ⇒ 失效时点其实是「启动完成那一瞬」，不是「首次定时落盘」。
 */
function _reapplyConnectionPragmas() {
  try {
    db.run(_fkEnforceAllowed ? 'PRAGMA foreign_keys=ON' : 'PRAGMA foreign_keys=OFF');
  } catch (e) { /* 连接刚重建，失败不影响落盘 */ }
}

/**
 * 把文件内容真正刷到磁盘。
 * ⚠️ `fs.writeFileSync` 只把数据交给内核缓存就返回 —— 断电/内核崩溃时，
 * 「接口已报成功」的那次写入可能根本没落到盘上。用户数据大于天，库文件必须 fsync。
 * 代价是每次落盘多一次磁盘同步（NAS 上几毫秒）；当前已是「一批写合并一次落盘」，可接受。
 */
function _fsyncPathSync(p) {
  let fd;
  try {
    fd = fs.openSync(p, 'r+');
    fs.fsyncSync(fd);
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
  }
}

/** 目录项也要刷（rename 只是改了目录项，断电可能丢）。Windows 不支持对目录 fsync，忽略。 */
function _fsyncDirSync(dir) {
  let fd;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch (e) {
    /* Linux 之外的平台通常 EPERM/EISDIR：目录 fsync 不是所有平台都支持，忽略 */
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) { /* ignore */ } }
  }
}

/** 落盘前预检剩余空间：不足只**告警**，不影响本次尝试（写失败还有 _lastSaveError 兜底）。 */
function _checkDiskSpace() {
  try {
    const st = fs.statfsSync(path.dirname(config.DATABASE_PATH));
    const free = Number(st.bavail) * Number(st.bsize);
    _diskFreeBytes = free;
    let need = DISK_MIN_BYTES;
    try { need = Math.max(need, fs.statSync(config.DATABASE_PATH).size * 2 + 5 * 1024 * 1024); } catch (e) { /* 库还不存在 */ }
    const low = free < need;
    if (low && !_diskLow) {
      log.warn('数据库', `磁盘剩余空间不足（${Math.round(free / 1024 / 1024)}MB，建议至少 ${Math.round(need / 1024 / 1024)}MB）—— 落盘可能失败`);
    } else if (!low && _diskLow) {
      log.db('磁盘空间已恢复充足');
    }
    _diskLow = low;
  } catch (e) {
    // 平台不支持 statfs 时静默：预检是锦上添花，不能让它在老文件系统上反噬落盘
    _diskFreeBytes = null;
    _diskLow = false;
  }
}

function saveDb() {
  if (!db) return;
  _checkDiskSpace();
  // 恢复等批量操作期间跳过自动保存，避免写入半完成状态
  // ⚠️ 这里**只看 _savingDb（同步路径）**，绝不能把 _savingDbAsync 也算进来：
  // 异步定时器在 await 写盘期间会让出事件循环，那段窗口里业务调用 saveDb()
  // 会被静默跳过 —— 备份流程就是「先 saveDb() 再 copyFileSync 库文件」，
  // 一旦被跳过，备份拿到的是最多 30 秒前的旧库，而接口照常报「备份成功」。
  if (_savingDb || _dbLocked) return;
  // 事务期间绝不能导出：export() 会重建连接 ⇒ **未提交的事务被整段回滚**
  // （之后 COMMIT 报 "no transaction is active"），而接口仍报成功。
  if (_txDepth > 0) {
    log.warn('数据库', '落盘已跳过：当前有未提交的事务（事务期间导出会把它整段回滚）');
    return;
  }
  _savingDb = true;
  try {
    const data = db.export();
    _reapplyConnectionPragmas(); // export() 重建了连接，连接级 PRAGMA 必须重设
    const buffer = Buffer.from(data);
    const tmpPath = config.DATABASE_PATH + '.tmp';
    fs.writeFileSync(tmpPath, buffer);
    _fsyncPathSync(tmpPath);          // 内容必须先落盘，再换名（否则断电得到 0 字节新库）
    fs.renameSync(tmpPath, config.DATABASE_PATH);
    _fsyncDirSync(path.dirname(config.DATABASE_PATH)); // rename 改的是目录项，也要刷
    // 库里有孕期健康数据：只给应用运行用户读写（Linux 生效；Windows 上静默无害）。
    // 注意 chmod 必须在 rename 之后 —— rename 保留的是 tmp 的权限（默认 644）。
    try { fs.chmodSync(config.DATABASE_PATH, 0o600); } catch (e) { /* 权限收紧失败不阻断落盘 */ }
    _writeSeq += 1; // 落盘成功才计数：异步那轮靠它判断自己的快照是不是已经过期
    _lastSaveError = null;
    _saveFailStreak = 0;
  } catch (e) {
    // ⚠️ 原来只 console.error：数据目录运行期消失后，之后每次落盘都静默失败，
    // 接口照常报成功，用户以为记上了。现在写进错误日志，并经 /api/health 暴露。
    // 🔴 失败次数必须在这里也 +1：退避时长是按 `_saveFailStreak` 算的，而同步路径
    //    （备份/恢复前的 saveDb()、30 秒定时器兜底）失败时原来不计账 ⇒ 计数永远停在
    //    上一次异步失败的数值上，退避就卡在 10s 不再增长（真机实测 5→10→10→10→10）。
    _saveFailStreak += 1;
    _lastSaveError = { at: new Date().toISOString(), message: e.message };
    try { log.error('数据库', `落盘失败（数据可能丢失）: ${e.message}`, { path: config.DATABASE_PATH }); } catch (_) { /* 日志不反噬业务 */ }
    console.error('Failed to save DB:', e.message);
  } finally {
    _savingDb = false;
  }
}

/**
 * 异步落盘 —— 专供 30 秒定时保存使用。
 *
 * 【为什么另开一个函数，而不是把 saveDb 改成异步】
 * 备份 / 恢复 / 导出等流程依赖「saveDb() 返回时数据已经在盘上」这个同步语义。
 * 一旦改成异步又不 await，就会出现「接口回报成功、盘上其实还是旧数据」，
 * 恢复备份这类操作会被静默撤销。定时器这条路径没有这个要求，
 * 把它挪到异步，可以把最耗时的磁盘写入从主线程上摘掉。
 *
 * 【为什么值得改】每 30 秒一次的 writeFileSync 会**同步阻塞事件循环**：
 * 库越大、磁盘越慢，卡得越久（NAS 上可达几十到几百毫秒）。
 * 表现就是应用「时不时顿一下」，而日志里什么异常都没有。
 * db.export() 仍在主线程（wasm 内存操作，纯内存拷贝，很快），不另开线程。
 */
async function saveDbAsync() {
  if (!db) return false;
  _checkDiskSpace();
  // 三个条件都要看：批量操作期间不写、业务正在同步写时不抢、自己上一轮还没写完
  if (_savingDb || _savingDbAsync || _dbLocked) return false;
  // 事务期间同样不能导出（export() 会回滚未提交事务），见 saveDb 的说明
  if (_txDepth > 0) {
    log.warn('数据库', '定时落盘已跳过：当前有未提交的事务');
    return false;
  }
  _savingDbAsync = true;
  const seqAtSnapshot = _writeSeq; // 记下取快照时的落盘序号
  const writeAtSnapshot = _writeCount; // 记下取快照时的业务写入序号（见 _writeCount 注释）
  try {
    const data = db.export();
    _reapplyConnectionPragmas(); // export() 重建了连接，连接级 PRAGMA 必须重设
    const buffer = Buffer.from(data);
    // ⚠️ 用独立的临时文件名：与同步路径共用 .tmp 的话，两边同时写会互相踩。
    // 两份都是完整的整库快照，谁后 rename 谁生效，不会写出半个库。
    const tmpPath = config.DATABASE_PATH + '.tmp-async';
    await fs.promises.writeFile(tmpPath, buffer);
    // 异步路径同样要 fsync：writeFile 只进内核缓存，断电会丢
    const fh = await fs.promises.open(tmpPath, 'r+');
    try { await fh.sync(); } finally { await fh.close(); }
    // ⚠️ 写盘期间业务可能已经同步落盘了更新的数据（备份/导出就是「先 saveDb() 再拷库文件」）。
    // 这时候再 rename 就会把旧快照盖回去，那次同步落盘等于白写 —— 数据静默回退，
    // 而接口照样报成功。发现序号变了就放弃本轮，等下一个 30 秒再写。
    // 🔴 还要看 _writeCount：写盘期间**业务又写了一次**（没人落盘，_writeSeq 不变）时，
    //    旧判据发现不了 —— 那份新写不在快照里，却会被这次 rename 覆盖掉
    //    （负向对照实测：宫缩「结束会话」与打卡就是这样丢的）。
    if (_writeSeq !== seqAtSnapshot || _writeCount !== writeAtSnapshot) {
      try { await fs.promises.unlink(tmpPath); } catch (e) { /* 清不掉也无所谓 */ }
      return false;
    }
    await fs.promises.rename(tmpPath, config.DATABASE_PATH);
    _fsyncDirSync(path.dirname(config.DATABASE_PATH));
    try { fs.chmodSync(config.DATABASE_PATH, 0o600); } catch (e) { /* 同上 */ }
    _writeSeq += 1;
    _lastSaveError = null;
    _saveFailStreak = 0;
    return true;
  } catch (e) {
    _saveFailStreak += 1;
    _lastSaveError = { at: new Date().toISOString(), message: e.message };
    try { log.error('数据库', `定时落盘失败（数据可能丢失）: ${e.message}`, { path: config.DATABASE_PATH }); } catch (_) { /* ignore */ }
    console.error('Failed to save DB (async):', e.message);
    return false;
  } finally {
    _savingDbAsync = false;
  }
}

/**
 * 登记「有业务写入，需要落盘」（D1 修复本体）。
 *
 * 【修的是什么】写路由（daily-record / contraction / fetal_movement / dose-plan …）在
 * `commitTransaction()` 之后**没有任何落盘动作**，只靠 30 秒定时器兜底 ⇒ 硬杀进程 /
 * OOM / 断电会丢掉最多 30 秒的记录，而接口照常报"保存成功"。
 *
 * 【做法】写成功后打脏标记，用 setImmediate 把落盘**合并到当前这一批写结束之后**：
 *   一次 HTTP 请求里连写几条、甚至连续几个请求落在同一个事件循环阶段，
 *   都只会落一次盘（库约 300KB，代价可忽略），而不是每条都写一次盘。
 *
 * ⚠️ 故意不在这里同步 `saveDb()`：那会同步阻塞事件循环，把应用"卡一下"的毛病
 *   又带回来（见 saveDbAsync 的注释）。异步路径已经够快，且真正保证了
 *   "接口返回前数据已在盘上"（setImmediate 在响应写出之前就会执行）。
 */
/** 排一次合并落盘。delay<=0 走 setImmediate（同一事件循环批次内尽快），否则走退避定时器 */
function _scheduleFlush(delay) {
  if (_flushScheduled) return;
  _flushScheduled = true;
  if (!(delay > 0)) {
    setImmediate(_flushOnce);
    return;
  }
  _retryTimer = setTimeout(_flushOnce, delay);
  // 退避定时器不该拖住进程退出（退出前 flushAndExit 会自己同步落盘一次）
  if (_retryTimer && typeof _retryTimer.unref === 'function') _retryTimer.unref();
}

function markDirty() {
  // 批量操作期间（migrateDb / 备份 / 恢复）不登记 —— 那批写完会自己统一 saveDb()，
  // 否则一次老库升级会触发 N 次落盘，把启动时间拖长。
  if (_dbLocked) return;
  _dirty = true;
  // 已有排程（含正在退避的重试）就交给它，别在这里插队：
  // 磁盘满时每次业务写都插一次队，等于把退避彻底废掉，退回"每 5ms 一条 error 日志"。
  if (_flushScheduled) return;
  _scheduleFlush(0);
}

/** 合并落盘的实际执行体（由 _scheduleFlush 调度，也由 30 秒定时器间接兜底） */
function _flushOnce() {
  _flushScheduled = false;
  if (!_dirty) return;
  // 跳过的场景一律**保留 _dirty**，交给 30 秒定时器重试：
  //   · 事务中间 —— export() 会把未提交事务整段回滚，此时落盘等于写个半截状态；
  //   · 同步/异步写盘进行中 —— 抢锁只会白跑一趟；
  //   · 批量操作期间（_dbLocked）。
  // ⚠️ 绝不能在这些分支里把 _dirty 清掉：那会让这批写入重新回到"最多等 30 秒"。
  if (_txDepth > 0 || _savingDb || _savingDbAsync || _dbLocked) {
    // 🔴 实验：写盘进行中时尽快再排一次（负向对照暴露的缺陷）
    if (_savingDb || _savingDbAsync) _scheduleFlush(5);
    return;
  }
  // ⚠️ 取快照前的写入序号：saveDbAsync 内部的过期检查与 rename 之间隔着 await，
  //    那一小段窗口里业务可能又写了一次（_writeCount 变了），但 saveDbAsync 仍会
  //    返回 true（它 rename 的是「检查通过时」的旧快照）。所以这里不能只看 wrote：
  //    必须确认取快照之后没有新写入，才能清 _dirty；否则新数据会退回到最多等 30 秒。
  const writeAtStart = _writeCount;
  saveDbAsync()
    .then((wrote) => {
      if (wrote && _writeCount === writeAtStart) { _dirty = false; return; }
      if (_dirty && !_flushScheduled) {
        // 🔴 两种情况必须分开：
        //   · 只是「快照过期」（写盘期间又有人写）⇒ 立即重取，5ms 是对的；
        //   · 落盘失败（磁盘满 / 权限 / IO 错）⇒ **指数退避** 5s→10s→20s→30s。
        //   失败也按 5ms 重试的话，磁盘满时会每 5ms 写一条 error 日志 ——
        //   日志就在同一块盘上，等于自己加速把盘写满，最后整个进程卡死。
        //
        // 🔴 真机实测（ulimit -f 造 EFBIG）：退避原来在 10s 平台化，永远到不了 20/30s。
        //   根因不在这一行公式，而在 `_saveFailStreak` 只在异步路径计数、同步路径失败
        //   不计账（见 saveDb 的 catch），计数停在中途 ⇒ 公式再对也长不上去。
        //   两处都记账后，streak 1/2/3/4+ → 5s/10s/20s/30s。
        const delay = _lastSaveError
          ? Math.min(30000, 5000 * Math.pow(2, Math.min(Math.max(_saveFailStreak - 1, 0), 3)))
          : 5;
        _scheduleFlush(delay);
      }
    })
    .catch((e) => console.error('[db] 合并落盘失败:', e.message));
}

function queryOne(sql, params = []) {
  const d = getDb();
  const stmt = d.prepare(sql);
  // 🔴 2026-12-11 修（台账 P2-10）：stmt.free() 必须在 finally 里。
  //    旧实现把 free() 写在两条正常返回路径上，SQL/绑定抛错时 statement 不释放 ——
  //    sql.js 的 statement 是 WASM 堆上的对象，泄漏是缓慢涨内存，不报错、只在长期
  //    运行后才表现为「越用越慢、最后 OOM」，比崩溃更难查。
  try {
    if (params.length) stmt.bind(params);
    if (stmt.step()) return stmt.getAsObject();
    return null;
  } finally {
    try { stmt.free(); } catch (e) { /* free 失败不该覆盖真正的错误 */ }
  }
}

function queryAll(sql, params = []) {
  const d = getDb();
  const stmt = d.prepare(sql);
  const rows = [];
  try {
    if (params.length) stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    try { stmt.free(); } catch (e) { /* 同上 */ }
  }
}

function run(sql, params = []) {
  try {
    const d = getDb();
    d.run(sql, params);
    try {
      const result = d.exec("SELECT last_insert_rowid()");
      const rowid = result?.[0]?.values?.[0]?.[0];
      // 🔴 D1 修复：写成功后立刻登记落盘（合并到本批写结束之后）。
      //    放在**执行成功之后**：SQL 抛错时下面的 catch 会重新抛出，此时登记
      //    只会白白多写一次盘。事务期间登记的会被 _flushOnce 跳过，
      //    由 commitTransaction() 再触发一次（见下）。
      //    _writeCount 也要跟着 +1：它是「取完快照之后又有人写」的唯一线索
      //    （见该变量的注释 —— 少了它，落盘会把新写入覆盖掉）。
      _writeCount += 1;
      markDirty();
      return { lastInsertRowid: rowid != null ? rowid : -1 };
    } catch {
      return { lastInsertRowid: -1 };
    }
  } catch (e) {
    console.error('[db.run] SQL execution error:', e.message);
    throw e; // 重新抛出让调用方catch处理
  }
}

function generateId() {
  return require('crypto').randomUUID();
}

function lockDb() { _dbLocked = true; }
function unlockDb() { _dbLocked = false; }

// ============ 事务辅助 ============
// ⚠️ 为什么不能继续用裸 db.getDb().run('BEGIN ...')：模块自己不知道事务开着，
// 定时落盘就可能在事务中间导出，把整个事务回滚掉（而接口照常报成功）。
// 统一走这三个函数，_txDepth 才会被落盘路径看见。
function beginTransaction(mode = 'IMMEDIATE') {
  if (_txDepth > 0) throw new Error('已有未结束的事务');
  db.run(`BEGIN ${mode} TRANSACTION`);
  _txDepth = 1;
}
function commitTransaction() {
  try {
    db.run('COMMIT');
    _txDepth = 0;
    // 🔴 D1 修复：事务里的每一次 run() 都被 _flushOnce 跳过（事务中间导出会整段回滚），
    //    所以脏标记是完整的，但落盘一直没发生 —— 必须在这里补一次触发，
    //    否则「写路由 commit 后不落盘」这个老问题只修了一半。
    markDirty();
  } catch (e) {
    // COMMIT 失败时事务是否仍然打开并不确定 —— 主动再回滚一次并归零。
    // 宁可回滚掉这一次写入，也不能留下一个模块「看不见」的悬挂事务：
    // 那种事务会在下一次落盘导出时被静默回滚，且计数卡在 1 会让之后所有落盘都被跳过。
    try { db.run('ROLLBACK'); } catch (_) { /* 已经没有事务了 */ }
    _txDepth = 0;
    throw e;
  }
}
function rollbackTransaction() {
  // 失败也不能抛：调用点都在 catch 里，抛出去会遮住原始错误
  if (_txDepth > 0) {
    try { db.run('ROLLBACK'); } catch (e) { /* 事务可能已被回滚（例如中途发生过导出） */ }
  }
  _txDepth = 0;
}
function inTransaction() { return _txDepth > 0; }

/** 数据库健康摘要（供 /api/health 与排查使用） */
function getDbHealth() {
  let fk = null;
  let schemaVersion = null;
  try {
    fk = db ? (db.exec('PRAGMA foreign_keys')[0].values[0][0] ? 1 : 0) : null;
    schemaVersion = db ? ((db.exec('PRAGMA user_version')[0].values[0][0]) || 0) : null;
  } catch (e) { /* ignore */ }
  return {
    ..._dbHealth,
    schema_version: schemaVersion,
    schema_version_expected: SCHEMA_VERSION,
    foreign_keys: fk,
    last_save_error: _lastSaveError,
    // 连续落盘失败次数（0=正常）。退避时长由它决定，暴露出来便于区分
    // 「偶发一次写失败」与「磁盘一直写不进去」——真机排障时要看这个数。
    save_fail_streak: _saveFailStreak,
    // 磁盘预检结果：让前端在写入失败**之前**就能提示用户去清空间
    disk_free_mb: _diskFreeBytes === null ? null : Math.round(_diskFreeBytes / 1024 / 1024),
    disk_low: _diskLow,
  };
}

module.exports = {
  getDb, initDb, saveDb, saveDbAsync, queryOne, queryAll, run, generateId,
  lockDb, unlockDb, reloadFromFile,
  beginTransaction, commitTransaction, rollbackTransaction, inTransaction,
  // 暴露出来有两个用途：① 回归套件用来验证"标记后确实会落盘"的语义；
  // ② 将来若有路由想显式声明"这批写很重要，立刻落盘"，不必再自己拼 saveDb。
  markDirty,
  getDbHealth,
  // 自动备份：initDb 会自己调用；导出是为了护栏能单独验证「幂等 / 保留 7 份 / 不碰手动备份」。
  runAutoBackup,
  // 校验一个库文件是否完整可用（null=正常 / 字符串=失败原因）。
  // 备份、恢复、损坏自检共用同一套判据，避免三个地方各写一套「打开看看」。
  probeDbFile: _probeDbFile,
  // 结构版本：护栏用它断言「迁移后确实写进了新版本」，路由/健康检查也用它做展示。
  SCHEMA_VERSION,
  // 删除留痕的静音开关：恢复/导入整表清空期间必须置 1，否则一次恢复会变成
  // 给所有手机发「你的数据全被删了」。
  setSyncMute,
  resetSyncMute,
  clearSyncTombstones,
  getSyncEpoch,
  bumpSyncEpoch,
};
