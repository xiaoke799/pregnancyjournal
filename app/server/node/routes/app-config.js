const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const gestationalCalc = require('../services/gestational-calculator');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js / CS-26
const { serialize } = require('../services/write-queue');
const logger = require('../logger');

// P3-127：通用配置读写 / 设置向导 / 目录探测的入参边界。
//   · key 只收干净字符串（≤128 码点、无控制/零宽字符），并隐藏原型链危险键与 __hidden_keys；
//   · value 只能是字符串 / 有限数字 / 布尔，统一按 TEXT 落库；对象、数组、undefined、NaN/Infinity 拒绝；
//   · GET /app-config 用普通对象汇总时逐键判 hidden，不再让 DB 里的 __proto__/__hidden_keys 撞栏；
//   · setup 的 storage_dir / stage / baby_name 逐字段严校验，不再把对象/超长/控制字符交给 sql.js；
//   · check-path 限制 path 长度/控制字符，预先识破「存在但为普通文件」，探针文件随机命名并保证清理。
const BAD_CHAR_TEST_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/;
const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype', '__hidden_keys']);
// 保留键：restore_code_* / secret_* / web_access_* 统一前缀判定（check 静态契约要求声明出现在引用前）
// web_access_*（0.0.41）：Web 访问配置与密码哈希，只能经 routes/web-access.js（仅网关管理员）读写；
// 通用 /app-config 读写必须永远看不到、也写不进（CS-28）。
const RESERVED_KEY_PREFIXES = ['restore_code', 'secret', 'web_access'];
const MAX_CONFIG_KEY_LEN = 128;
const MAX_CONFIG_VALUE_LEN = 100000;
const MAX_CHECK_PATH_LEN = 4096;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** 配置 key 归一：严格字符串、去首尾空白、限长、拒绝控制/零宽字符与危险 key；非法返回 null。 */
function normalizeConfigKey(raw) {
  if (typeof raw !== 'string') return null;
  const key = raw.trim();
  if (!key) return null;
  if (Array.from(key).length > MAX_CONFIG_KEY_LEN) return null;
  if (BAD_CHAR_TEST_RE.test(key)) return null;
  if (DANGEROUS_KEYS.has(key)) return null;
  return key;
}

/** 配置 value 归一：只收字符串 / 有限 number / boolean，统一转 TEXT；其余返回错误。 */
function normalizeConfigValue(raw) {
  if (typeof raw === 'string') {
    if (raw.includes('\u0000')) return { ok: false, error: 'value 不能包含空字符' };
    if (Array.from(raw).length > MAX_CONFIG_VALUE_LEN) return { ok: false, error: 'value 过长' };
    return { ok: true, value: raw };
  }
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) return { ok: false, error: 'value 需为有限数字' };
    const value = String(raw);
    if (value.length > MAX_CONFIG_VALUE_LEN) return { ok: false, error: 'value 过长' };
    return { ok: true, value };
  }
  if (typeof raw === 'boolean') return { ok: true, value: String(raw) };
  return { ok: false, error: 'value 格式不正确（仅支持字符串、数字或布尔值）' };
}

function isReservedKey(key) {
  if (typeof key !== 'string') return false;
  const k = key.trim().toLowerCase();
  return RESERVED_KEY_PREFIXES.some(p => k === p || k.startsWith(p + '_'));
}

/** 整表读取与单键读取统一隐藏：保留键 + 原型链危险键 + 保留内部统计键。 */
function isHiddenKey(key) {
  if (typeof key !== 'string') return true;
  if (!key.trim()) return true;
  const k = key.trim();
  return isReservedKey(k) || DANGEROUS_KEYS.has(k);
}

/** setup 的文本字段校验：允许缺省/空；非空必须是字符串、无控制字符、去空白后不超码点上限。 */
function validateSetupField(raw, label, maxLen) {
  if (raw === undefined || raw === null || raw === '') return { ok: true, empty: true, value: '' };
  if (typeof raw !== 'string') return { ok: false, error: `${label}格式不正确` };
  if (BAD_CHAR_TEST_RE.test(raw)) return { ok: false, error: `${label}不能包含控制字符` };
  const value = raw.trim();
  if (!value) return { ok: true, empty: true, value: '' };
  if (Array.from(value).length > maxLen) return { ok: false, error: `${label}最多 ${maxLen} 个字` };
  return { ok: true, empty: false, value };
}

router.get('/app-config/setup_status', async (req, res) => {
  try {
    const setupConfig = await db.queryOne(
      "SELECT * FROM app_config WHERE key = 'setup_completed'"
    );
    const storageDirConfig = await db.queryOne(
      "SELECT * FROM app_config WHERE key = 'storage_dir'"
    );
    const stageConfig = await db.queryOne(
      "SELECT * FROM app_config WHERE key = 'stage'"
    );

    const isSetupComplete = setupConfig && setupConfig.value === 'true';

    res.json({
      code: 0,
      data: {
        is_setup_complete: isSetupComplete,
        stage: stageConfig ? stageConfig.value : null,
        storage_dir: storageDirConfig ? storageDirConfig.value : null
      },
      message: 'success'
    });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// TRIM_DATA_SHARE_PATHS 的两种形态解析（JSON 数组 / path.delimiter 分隔清单）统一在 config.js 的
// sharePathEntries（单一真源）：/app-config/paths、/app-config/check-path 与 config.SHARE_DIR 共用。
const _sharePathEntries = config.sharePathEntries;

// is_writable 的判据是「存在 + 是目录 + 有写权限」。原来这里直接写 fs.existsSync：
// 指向普通文件（或只读目录）的条目也报 is_writable: true，名不副实。
function _dirWritable(p) {
  try {
    if (!fs.statSync(p).isDirectory()) return false;
    fs.accessSync(p, fs.constants.W_OK);
    return true;
  } catch (e) {
    return false;
  }
}

router.get('/app-config/paths', (req, res) => {
  try {
    const raw = process.env.TRIM_DATA_SHARE_PATHS || config.TRIM_DATA_SHARE_PATHS || '';
    const availablePaths = _sharePathEntries(raw).map((e) => ({
      path: e.path,
      label: e.label,
      is_writable: _dirWritable(e.path)
    }));

    res.json({ code: 0, data: { paths: availablePaths }, message: 'success' });
  } catch (error) {
    // 原始异常可能带服务端绝对路径：只进日志，不回前端
    logger.warn('配置', `/app-config/paths 读取失败: ${error.message}`);
    res.json({ code: 1001, data: null, message: '读取共享目录清单失败' });
  }
});

router.get('/app-config/storage_dir', async (req, res) => {
  try {
    const row = await db.queryOne(
      "SELECT * FROM app_config WHERE key = 'storage_dir'"
    );
    res.json({
      code: 0,
      data: { storage_dir: row ? row.value : config.STORAGE_DIR },
      message: 'success'
    });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

// 🔴 保留键：通用配置接口一律不许读、不许写。
//    `restore_code_hash` 是恢复闸门的唯一凭据，它的出入口只有两条，都在 export.js：
//      · POST /restore-code        —— 设置/修改，已有码时必须带 old_code
//      · POST /restore-code/reset  —— 忘记码的清空出口，挂管理员
//    此前这里「整表 SELECT *」+「任意 key 都能 UPDATE」：
//      ① GET /app-config 把哈希原样吐出去 —— 盐是源码里的公开常量，等于把码放到可爆破的位置；
//      ② POST /app-config 能直接改哈希 —— 完全绕过「改码必须带旧码」，闸门白送（源码注释里
//         那句「否则等于把闸门白送掉」指的正是这种形态，只是当时没堵住第二条路）。
//    新增带 secret 语义的配置项时，键名以 `restore_code`/`secret` 开头即自动被挡（见 isReservedKey）。
router.get('/app-config', async (req, res) => {
  try {
    const configs = await db.queryAll('SELECT * FROM app_config ORDER BY key ASC');
    const configObj = {};
    let hidden = 0;
    (Array.isArray(configs) ? configs : []).forEach(c => {
      if (!c || typeof c !== 'object') return;
      if (isReservedKey(c.key)) { hidden += 1; return; }
      const key = c.key;
      if (isHiddenKey(key)) { hidden += 1; return; }
      configObj[key] = c.value;
    });
    if (hidden > 0) {
      // 只报「有几个没给你」，不给名字也不给值：调用方能判断「有东西被挡」，但拿不到是什么
      configObj.__hidden_keys = hidden;
    }
    res.json({ code: 0, data: configObj, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.get('/app-config/:key', async (req, res) => {
  try {
    const rawKey = req.params && req.params.key;
    if (rawKey === undefined || rawKey === null || rawKey === '') {
      return res.json({ code: 1001, data: null, message: '缺少key参数' });
    }
    const key = normalizeConfigKey(rawKey);
    if (!key) {
      return res.json({ code: 1001, data: null, message: '配置项名称无效' });
    }
    // 与整表查询同一口径：保留键既不出现在列表里，也不许单独点读（否则列表挡了也白挡）
    if (isReservedKey(key)) {
      return res.json({ code: 1001, data: null, message: '该配置项不通过通用配置接口提供' });
    }
    const row = await db.queryOne(
      'SELECT * FROM app_config WHERE key = ?', [key]
    );
    if (!row) {
      return res.json({ code: 1001, data: null, message: `配置项${key}不存在` });
    }
    res.json({ code: 0, data: { key: row.key, value: row.value }, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

router.post('/app-config', (req, res) => serialize(async () => {
  try {
    if (!isPlainObject(req.body)) {
      return res.json({ code: 1001, data: null, message: '请求内容格式不正确' });
    }
    const { key: rawKey, value: rawValue } = req.body;
    if (rawKey === undefined || rawKey === null || rawKey === '') {
      return res.json({ code: 1001, data: null, message: '缺少key参数' });
    }
    const key = normalizeConfigKey(rawKey);
    if (!key) {
      return res.json({ code: 1001, data: null, message: 'key 参数无效' });
    }
    // 🔴 写侧比读侧更要紧：能改哈希 = 能绕过「改码要旧码」，闸门就只剩一层 UI 装饰
    if (isReservedKey(key)) {
      return res.json({ code: 1001, data: null, message: '该配置项不接受通用配置接口写入，请用专用接口' });
    }
    const normalized = normalizeConfigValue(rawValue);
    if (!normalized.ok) {
      return res.json({ code: 1001, data: null, message: normalized.error });
    }
    const value = normalized.value;

    const existing = await db.queryOne(
      'SELECT id FROM app_config WHERE key = ?', [key]
    );

    if (existing) {
      await db.run(
        'UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [value, existing.id]
      );
    } else {
      const id = db.generateId();
      await db.run(
        'INSERT INTO app_config (id, key, value, created_at, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
        [id, key, value]
      );
    }

    res.json({ code: 0, data: { key, value }, message: '保存成功' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
}));

router.post('/app-config/setup', (req, res) => serialize(async () => {
  try {
    if (!isPlainObject(req.body)) {
      return res.json({ code: 1001, data: null, message: '请求内容格式不正确' });
    }
    const { storage_dir, stage, baby_name, last_period_date, due_date } = req.body;

    const storageCheck = validateSetupField(storage_dir, '存储目录', 1024);
    if (!storageCheck.ok) return res.json({ code: 1001, data: null, message: storageCheck.error });
    const stageCheck = validateSetupField(stage, '阶段', 32);
    if (!stageCheck.ok) return res.json({ code: 1001, data: null, message: stageCheck.error });
    const babyCheck = validateSetupField(baby_name, '宝宝小名', 40);
    if (!babyCheck.ok) return res.json({ code: 1001, data: null, message: babyCheck.error });

    // 🔴 先校验/派生再写任何东西：这条路由同样是「建档」入口，
    //    与 POST /pregnancies 必须同一口径。此前它只存用户填的那一个字段 ——
    //    向导里只填预产期 ⇒ last_period_date 为 NULL ⇒ 首页孕周恒 0 周、产检时间轴全空，
    //    且没有报错。现在两处共用 gestational-calculator.derivePregnancyDates()。
    const hasDateInput = [last_period_date, due_date]
      .some(v => v !== undefined && v !== null && v !== '');
    let derived = null;
    if (hasDateInput) {
      derived = gestationalCalc.derivePregnancyDates({ last_period_date, due_date });
      if (derived.error) {
        return res.json({ code: 1001, data: null, message: derived.error });
      }
    }

    if (!storageCheck.empty) {
      const cleanStorageDir = storageCheck.value;
      const existingDir = await db.queryOne(
        "SELECT id FROM app_config WHERE key = 'storage_dir'"
      );
      if (existingDir) {
        await db.run("UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [cleanStorageDir, existingDir.id]);
      } else {
        const id = db.generateId();
        await db.run(
          "INSERT INTO app_config (id, key, value, created_at) VALUES (?, 'storage_dir', ?, CURRENT_TIMESTAMP)",
          [id, cleanStorageDir]
        );
      }
    }

    if (!stageCheck.empty) {
      const cleanStage = stageCheck.value;
      const existingStage = await db.queryOne(
        "SELECT id FROM app_config WHERE key = 'stage'"
      );
      if (existingStage) {
        await db.run("UPDATE app_config SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?", [cleanStage, existingStage.id]);
      } else {
        const id = db.generateId();
        await db.run(
          "INSERT INTO app_config (id, key, value, created_at) VALUES (?, 'stage', ?, CURRENT_TIMESTAMP)",
          [id, cleanStage]
        );
      }
    }

    if (derived || !babyCheck.empty) {
      const cleanBabyName = babyCheck.empty ? null : babyCheck.value;
      const pregnancyId = db.generateId();
      const existingPregnancy = await db.queryOne(
        'SELECT id FROM pregnancy LIMIT 1'
      );

      if (existingPregnancy) {
        const updates = [];
        const params = [];
        if (cleanBabyName) { updates.push('baby_name = ?'); params.push(cleanBabyName); }
        // 落库一律用派生值（已校验、已互算），不再直接写用户原始输入
        if (derived) {
          updates.push('last_period_date = ?'); params.push(derived.lmp);
          updates.push('due_date = ?'); params.push(derived.due);
        }
        // 改的是可同步表（sync-tables 的 upsert 表）：必须碰 updated_at。
        // 手机端按 updated_at >= since 增量拉取 —— 不碰的话向导里改的预产期/小名永远拉不到；
        // 且手机之后拿旧 base_updated_at 推回旧值，会被服务端当成「这一版没改过」直接覆盖。
        updates.push("updated_at = datetime('now')");
        params.push(existingPregnancy.id);
        await db.run(`UPDATE pregnancy SET ${updates.join(', ')} WHERE id = ?`, params);
      } else {
        await db.run(
          'INSERT INTO pregnancy (id, baby_name, last_period_date, due_date, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)',
          [pregnancyId, cleanBabyName, derived ? derived.lmp : null, derived ? derived.due : null]
        );
      }
    }

    const existingSetup = await db.queryOne(
      "SELECT id FROM app_config WHERE key = 'setup_completed'"
    );
    if (existingSetup) {
      await db.run("UPDATE app_config SET value = 'true' WHERE id = ?", [existingSetup.id]);
    } else {
      const id = db.generateId();
      await db.run(
        "INSERT INTO app_config (id, key, value, created_at) VALUES (?, 'setup_completed', 'true', CURRENT_TIMESTAMP)",
        [id]
      );
    }

    res.json({ code: 0, data: { is_setup_complete: true }, message: '设置完成' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
}));

// /app-config/check-path 的允许根目录（设置向导「测试目录是否可写」用）。
// 清单解析与 /app-config/paths 共用 _sharePathEntries（JSON 数组 / path.delimiter 分隔清单两种形态），
// 两个接口不再各写一份迟早走偏。
function _checkPathRoots() {
  const raw = process.env.TRIM_DATA_SHARE_PATHS || config.TRIM_DATA_SHARE_PATHS || '';
  const roots = _sharePathEntries(raw).map((e) => e.path);
  roots.push(path.join(process.cwd(), 'data'));
  return roots.filter(Boolean).map((p) => path.resolve(p));
}

// 候选路径的真实形态：存在就 realpath；不存在就沿父目录找到最近一个存在的祖先取 realpath，
// 再把剩下的段拼回去。只对整条路径做 realpath 不够——「软链/还不存在的子目录」会抛 ENOENT，
// 退回字面路径判断等于放行（见下面路由的注释）。
function _realWithAncestor(p) {
  let cur = path.resolve(p);
  const tail = [];
  for (;;) {
    try {
      const real = fs.realpathSync(cur);
      return tail.length ? path.join(real, ...tail.reverse()) : real;
    } catch (e) {
      const parent = path.dirname(cur);
      if (parent === cur) return path.resolve(p);
      tail.push(path.basename(cur));
      cur = parent;
    }
  }
}

// 包含判断：相等也算在内；Windows 折大小写（与 checkup 的 _inRoots/_isNasPathSafe 同口径）
function _isUnderOrEqual(child, root) {
  const fold = process.platform === 'win32' ? (s) => s.toLowerCase() : (s) => s;
  const c = fold(String(child || ''));
  const r = fold(String(root || ''));
  if (!r) return false;
  if (c === r) return true;
  const base = r.endsWith(path.sep) ? r : r + path.sep;
  return c.startsWith(base);
}

function _writeErrText(e) {
  const code = String((e && e.code) || '');
  if (code === 'ENOSPC' || code === 'EDQUOT') return '磁盘空间不足，无法写入';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return '没有写入权限（目录只读或无权限）';
  if (code === 'ENOTDIR' || code === 'EEXIST') return '路径不是目录';
  if (code === 'ENOENT') return '目录不存在或父目录不可用';
  if (code === 'ENAMETOOLONG') return '路径过长';
  if (code === 'ELOOP') return '路径包含循环软链接';
  return '目录不可写';
}

// 设置向导：测试一个目录是否存在、是否可写（会落一个 .write_test_* 探针文件后立即删除）。
// 🔴 路径闸门必须解析软链（2026-12-22 P3-60）：原来只做 path.resolve 的字符串前缀判断，
//    授权目录里放一条指向目录外的软链（NAS 上很常见：相册/共享目录挂到别的盘），
//    `check-path <授权目录>/link-out` 字面合法 ⇒ 实际往目录外写探针文件并回「可写」；
//    `check-path <授权目录>/link-out/新目录` 更会在目录外 mkdir 建出真实目录。
//    现在两侧（根目录 + 候选路径）都取真实路径复判，探针只落在授权范围内。
router.post('/app-config/check-path', (req, res) => {
  try {
    const body = isPlainObject(req.body) ? req.body : {};
    const rawPath = body.path;
    if (rawPath === undefined || rawPath === null || rawPath === '') {
      return res.json({ code: 1001, data: null, message: '缺少path参数' });
    }
    // 非字符串（数组/数字/对象）：path.resolve 会抛 Node 内部 TypeError（带 paths[0] 原文），直接回中文拒绝
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      return res.json({ code: 1001, data: null, message: 'path 参数必须是非空字符串' });
    }
    const checkPath = rawPath.trim();
    if (Array.from(checkPath).length > MAX_CHECK_PATH_LEN) {
      return res.json({ code: 1001, data: null, message: 'path 参数过长' });
    }
    if (BAD_CHAR_TEST_RE.test(checkPath)) {
      return res.json({ code: 1001, data: null, message: 'path 参数不能包含控制字符' });
    }

    const resolvedPath = path.resolve(checkPath);
    const roots = _checkPathRoots();
    // ① 字面判断：明显越界的不必付 realpath 的代价
    if (!roots.some((root) => _isUnderOrEqual(resolvedPath, root))) {
      return res.json({ code: 1001, data: null, message: '不允许访问该路径，超出授权范围' });
    }
    // ② 软链复判：真实路径必须仍落在某个根的真实路径内（根自身可能是软链，两侧都解析）
    const realPath = _realWithAncestor(resolvedPath);
    if (!roots.some((root) => _isUnderOrEqual(realPath, _realWithAncestor(root)))) {
      return res.json({ code: 1001, data: null, message: '不允许访问该路径，超出授权范围' });
    }

    const exists = fs.existsSync(resolvedPath);
    let isWritable = false;
    let errorMsg = null;
    let skipWrite = false;

    // 存在但不是目录：探针写入必然失败，直接给出准确口径（旧版落到 EEXIST 后只报「目录不可写」）
    if (exists) {
      try {
        const st = fs.statSync(resolvedPath);
        if (!st.isDirectory()) {
          skipWrite = true;
          errorMsg = '路径不是目录';
        }
      } catch (e) {
        skipWrite = true;
        errorMsg = _writeErrText(e);
        logger.warn('配置', `check-path 目标不可访问: ${e.message}`);
      }
    }

    if (!skipWrite) {
      try {
        if (!exists) fs.mkdirSync(resolvedPath, { recursive: true });
        const testFile = path.join(
          resolvedPath,
          `.write_test_${process.pid}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
        );
        let wrote = false;
        try {
          fs.writeFileSync(testFile, 'test');
          wrote = true;
          isWritable = true;
        } finally {
          // 写成功必须清掉探针；清理失败只记日志，不反悔「目录可写」的结论，也不留下 .write_test_* 垃圾
          if (wrote) {
            try { fs.unlinkSync(testFile); }
            catch (e) { logger.warn('配置', `check-path 清理探针失败: ${e.message}`); }
          }
        }
      } catch (e) {
        // 原始 errno 文案带服务端绝对路径，只进日志，不回给前端
        isWritable = false;
        errorMsg = _writeErrText(e);
        logger.warn('配置', `check-path 写入测试失败: ${e.message}`);
      }
    }

    res.json({
      code: 0,
      data: {
        path: checkPath,
        exists,
        is_writable: isWritable,
        error: errorMsg
      },
      message: 'success'
    });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
  }
});

module.exports = router;
module.exports._normalizeConfigKey = normalizeConfigKey;
module.exports._normalizeConfigValue = normalizeConfigValue;
module.exports._isReservedKey = isReservedKey;
module.exports._isHiddenKey = isHiddenKey;
module.exports._validateSetupField = validateSetupField;
module.exports._isUnderOrEqual = _isUnderOrEqual;
module.exports._realWithAncestor = _realWithAncestor;
module.exports._dirWritable = _dirWritable;
