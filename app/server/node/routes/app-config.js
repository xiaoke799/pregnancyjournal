const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const gestationalCalc = require('../services/gestational-calculator');
const fs = require('fs');
const path = require('path');
// 🔴 多语句「读-改-写」共用进程内写队列，见 services/write-queue.js / CS-26
const { serialize } = require('../services/write-queue');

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

router.get('/app-config/paths', (req, res) => {
  try {
    const pathsStr = config.TRIM_DATA_SHARE_PATHS || '[]';
    let paths = [];
    try {
      paths = JSON.parse(pathsStr);
    } catch (e) {
      paths = [];
    }

    const availablePaths = paths.map(p => ({
      path: p.path || p,
      label: p.label || path.basename(p.path || p),
      is_writable: fs.existsSync(p.path || p)
    }));

    res.json({ code: 0, data: { paths: availablePaths }, message: 'success' });
  } catch (error) {
    res.json({ code: 1001, data: null, message: error.message });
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

router.post('/app-config/check-path', (req, res) => {
  try {
    const { path: checkPath } = req.body;
    if (!checkPath) {
      return res.json({ code: 1001, data: null, message: '缺少path参数' });
    }

    const resolvedPath = path.resolve(checkPath);
    // 兼容两种 TRIM_DATA_SHARE_PATHS 格式：冒号分隔字符串（fnOS标准）和 JSON 数组
    const allowedRoots = [];
    const rawPaths = process.env.TRIM_DATA_SHARE_PATHS || '';
    if (rawPaths) {
      // 尝试 JSON 解析（app-config/paths 接口使用此格式）
      try {
        const parsed = JSON.parse(rawPaths);
        if (Array.isArray(parsed)) {
          for (const p of parsed) {
            allowedRoots.push(typeof p === 'string' ? p : (p.path || ''));
          }
        }
      } catch {
        // JSON 解析失败，按冒号分隔处理（export.js 使用此格式）
        for (const p of rawPaths.split(':')) {
          if (p.trim()) allowedRoots.push(p.trim());
        }
      }
    }
    // 也允许应用数据目录
    allowedRoots.push(path.join(process.cwd(), 'data'));
    const isAllowed = allowedRoots.some(root => {
      if (!root) return false;
      const resolvedRoot = path.resolve(root);
      return resolvedPath === resolvedRoot || resolvedPath.startsWith(resolvedRoot + path.sep);
    });
    if (!isAllowed) {
      return res.json({ code: 1001, data: null, message: '不允许访问该路径，超出授权范围' });
    }

    const exists = fs.existsSync(checkPath);
    let isWritable = false;
    let errorMsg = null;

    if (exists) {
      try {
        const testFile = path.join(checkPath, '.write_test_' + Date.now());
        fs.writeFileSync(testFile, 'test');
        fs.unlinkSync(testFile);
        isWritable = true;
      } catch (e) {
        isWritable = false;
        errorMsg = e.message;
      }
    } else {
      try {
        fs.mkdirSync(checkPath, { recursive: true });
        const testFile = path.join(checkPath, '.write_test_' + Date.now());
        fs.writeFileSync(testFile, 'test');
        fs.unlinkSync(testFile);
        isWritable = true;
      } catch (e) {
        isWritable = false;
        errorMsg = e.message;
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
