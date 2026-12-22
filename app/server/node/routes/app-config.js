const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const gestationalCalc = require('../services/gestational-calculator');
const fs = require('fs');
const path = require('path');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js / CS-26
const { serialize } = require('../services/write-queue');
const logger = require('../logger');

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

// TRIM_DATA_SHARE_PATHS 的两种形态，/app-config/paths 与 /app-config/check-path 共用这一份解析：
//   · 分隔符清单（真机 fnOS 官方注入的是纯路径串，不是 JSON）
//   · JSON 数组：[{ path, label }] 或 ["/路径", …]（旧版 / 自测脚本注入）
// 分隔符必须用 path.delimiter：写死 ':' 会把 Windows 盘符 C:\… 从冒号处切碎（P3-60 同款）。
// 返回 [{ path, label }]；path 保留原始写法供展示，做越界判断前调用方再 path.resolve。
function _sharePathEntries(raw) {
  const s = String(raw == null ? '' : raw).trim();
  const out = [];
  const push = (p, label) => {
    if (typeof p !== 'string') return;
    const t = p.trim();
    if (!t) return;
    const lb = typeof label === 'string' ? label.trim() : '';
    out.push({ path: t, label: lb || path.basename(t) || t });
  };
  if (!s) return out;
  let parsed;
  let isJson = false;
  try { parsed = JSON.parse(s); isJson = true; } catch (e) { /* 不是 JSON：按分隔符清单解析 */ }
  if (Array.isArray(parsed)) {
    for (const p of parsed) {
      if (typeof p === 'string') push(p);
      else if (p && typeof p === 'object') push(p.path, p.label);
    }
    return out;
  }
  if (isJson) {
    // 单条 {"path":…,"label":…} 也接受；JSON 字符串/数字/null 不算清单，别按分隔符乱切
    if (parsed && typeof parsed === 'object') push(parsed.path, parsed.label);
    return out;
  }
  for (const p of s.split(path.delimiter)) push(p);
  return out;
}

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
const RESERVED_KEY_PREFIXES = ['restore_code', 'secret'];
function isReservedKey(key) {
  const k = String(key == null ? '' : key).trim().toLowerCase();
  return RESERVED_KEY_PREFIXES.some(p => k === p || k.startsWith(p + '_'));
}

router.get('/app-config', async (req, res) => {
  try {
    const configs = await db.queryAll('SELECT * FROM app_config ORDER BY key ASC');
    const configObj = {};
    let hidden = 0;
    configs.forEach(c => {
      if (isReservedKey(c.key)) { hidden += 1; return; }
      configObj[c.key] = c.value;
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
    const key = req.params.key;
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
    const { key, value } = req.body;
    if (!key) {
      return res.json({ code: 1001, data: null, message: '缺少key参数' });
    }
    // 🔴 写侧比读侧更要紧：能改哈希 = 能绕过「改码要旧码」，闸门就只剩一层 UI 装饰
    if (isReservedKey(key)) {
      return res.json({ code: 1001, data: null, message: '该配置项不接受通用配置接口写入，请用专用接口' });
    }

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
    const { storage_dir, stage, baby_name, last_period_date, due_date } = req.body;

    // 🔴 先校验/派生再写任何东西：这条路由同样是「建档」入口，
    //    与 POST /pregnancies 必须同一口径。此前它只存用户填的那一个字段 ——
    //    向导里只填预产期 ⇒ last_period_date 为 NULL ⇒ 首页孕周恒 0 周、产检时间轴全空，
    //    且没有报错。现在两处共用 gestational-calculator.derivePregnancyDates()。
    const hasDateInput = !!(last_period_date || due_date);
    let derived = null;
    if (hasDateInput) {
      derived = gestationalCalc.derivePregnancyDates({ last_period_date, due_date });
      if (derived.error) {
        return res.json({ code: 1001, data: null, message: derived.error });
      }
    }

    if (storage_dir) {
      const existingDir = await db.queryOne(
        "SELECT id FROM app_config WHERE key = 'storage_dir'"
      );
      if (existingDir) {
        await db.run("UPDATE app_config SET value = ? WHERE id = ?", [storage_dir, existingDir.id]);
      } else {
        const id = db.generateId();
        await db.run(
          "INSERT INTO app_config (id, key, value, created_at) VALUES (?, 'storage_dir', ?, CURRENT_TIMESTAMP)",
          [id, storage_dir]
        );
      }
    }

    if (stage) {
      const existingStage = await db.queryOne(
        "SELECT id FROM app_config WHERE key = 'stage'"
      );
      if (existingStage) {
        await db.run("UPDATE app_config SET value = ? WHERE id = ?", [stage, existingStage.id]);
      } else {
        const id = db.generateId();
        await db.run(
          "INSERT INTO app_config (id, key, value, created_at) VALUES (?, 'stage', ?, CURRENT_TIMESTAMP)",
          [id, stage]
        );
      }
    }

    if (derived || baby_name) {
      const pregnancyId = db.generateId();
      const existingPregnancy = await db.queryOne(
        'SELECT id FROM pregnancy LIMIT 1'
      );

      if (existingPregnancy) {
        const updates = [];
        const params = [];
        if (baby_name) { updates.push('baby_name = ?'); params.push(baby_name); }
        // 落库一律用派生值（已校验、已互算），不再直接写用户原始输入
        if (derived) {
          updates.push('last_period_date = ?'); params.push(derived.lmp);
          updates.push('due_date = ?'); params.push(derived.due);
        }
        params.push(existingPregnancy.id);
        await db.run(`UPDATE pregnancy SET ${updates.join(', ')} WHERE id = ?`, params);
      } else {
        await db.run(
          'INSERT INTO pregnancy (id, baby_name, last_period_date, due_date, created_at) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)',
          [pregnancyId, baby_name || null, derived ? derived.lmp : null, derived ? derived.due : null]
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
  if (code === 'ENOTDIR') return '路径不是目录';
  if (code === 'ENOENT') return '目录不存在或父目录不可用';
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
    const { path: checkPath } = req.body || {};
    if (checkPath === undefined || checkPath === null || checkPath === '') {
      return res.json({ code: 1001, data: null, message: '缺少path参数' });
    }
    // 非字符串（数组/数字/对象）：path.resolve 会抛 Node 内部 TypeError（带 paths[0] 原文），直接回中文拒绝
    if (typeof checkPath !== 'string' || !checkPath.trim()) {
      return res.json({ code: 1001, data: null, message: 'path 参数必须是非空字符串' });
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

    try {
      if (!exists) fs.mkdirSync(resolvedPath, { recursive: true });
      const testFile = path.join(resolvedPath, '.write_test_' + Date.now());
      fs.writeFileSync(testFile, 'test');
      fs.unlinkSync(testFile);
      isWritable = true;
    } catch (e) {
      // 原始 errno 文案带服务端绝对路径，只进日志，不回给前端
      isWritable = false;
      errorMsg = _writeErrText(e);
      logger.warn('配置', `check-path 写入测试失败: ${e.message}`);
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
