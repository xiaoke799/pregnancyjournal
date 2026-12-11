/**
 * 一次性存储迁移
 *
 * 背景：v0.0.27 及更早版本把业务数据（照片、检查报告、备份、导出）写到了
 * `process.cwd()/data`，即 **应用安装目录**（生产环境为 ${TRIM_APPDEST}/server/node/data）。
 * 该目录在应用升级时会被覆盖、且用户无法在文件管理器中看到，导致：
 *   - 备份/导出「提示成功却找不到文件」
 *   - 上传的文件随升级丢失
 *
 * 本模块把旧目录下的业务文件**复制**（不删除）到持久化数据目录 config.STORAGE_DIR，
 * 并重写数据库中指向旧路径的记录。幂等、只增不改、全程 try/catch，绝不抛异常。
 */

const fs = require('fs');
const path = require('path');
const config = require('./config');
const log = require('./logger');

const MARKER = '.storage_migrated_v1';

// 不迁移的文件：
//  · 数据库本体与日志 —— 避免覆盖正在使用的库 / 无意义搬运
//  · *.js —— 打包时混进 data 目录的开发脚本（如 build-food-safety.js），不是用户数据
//  · 内置只读知识库 —— 随包发布、由 ASSETS_DIR 读取；复制到持久目录既无用又占地（食材库 380KB+）
//    （口径与 cmd/upgrade_init、cmd/uninstall_init 的排除列表保持一致）
// ⚠️ 这几处列表必须同步（cmd/upgrade_init、cmd/uninstall_init 及它们的 app/cmd 副本）：
//    漏掉一个，升级时就会把随包发布的只读资源当成用户数据搬进持久目录。
//    checkup_subitem_aliases.json 此前就漏在这里（upgrade_init 已经排除了它）。
// 🔴 迁移标记本身更要排除：若从旧安装目录复制进 targetRoot，本模块会 early-return，
//    数据库里指向旧路径的记录就再也不会被重写 ⇒ 文件在、记录却全 404。
function _skip(name) {
  if (name === MARKER) return true;
  if (/\.(db|db-wal|db-shm|tmp|jsonl|log)$/i.test(name) || name.endsWith('.db.tmp')) return true;
  if (/\.js$/i.test(name)) return true;
  if (/^(recipes|food_safety_v3|checkup_schedule|checkup_subitem_aliases)\.json$/i.test(name)) return true;
  if (/^default_checklist_.*\.json$/i.test(name)) return true;
  return false;
}

/**
 * 递归复制旧数据目录，**失败必须计数**。
 * ⚠️ 原来单文件失败被 `catch {}` 吞掉、readdir 失败直接 `return 0`，
 * 调用方只看"复制了几个"，于是磁盘满/权限错导致一批照片没搬过去，
 * 迁移标记照样落盘 ⇒ 下次启动永远 early-return，那批文件永久丢。
 * 现在返回 {copied, failed}，有失败就不许落标记（下次重试，复制本身是幂等的）。
 */
function _copyDir(src, dest, stat) {
  const acc = stat || { copied: 0, failed: 0 };
  let entries;
  try {
    entries = fs.readdirSync(src, { withFileTypes: true });
  } catch (e) {
    acc.failed++;
    log.warn('存储迁移', `读取目录失败: ${src}（${e.message}）`);
    return acc;
  }
  for (const ent of entries) {
    if (_skip(ent.name)) continue;
    const s = path.join(src, ent.name);
    const d = path.join(dest, ent.name);
    try {
      if (ent.isDirectory()) {
        fs.mkdirSync(d, { recursive: true });
        _copyDir(s, d, acc);
      } else if (ent.isFile()) {
        if (!fs.existsSync(d)) { fs.copyFileSync(s, d); acc.copied++; }
      }
    } catch (e) {
      acc.failed++;
      log.warn('存储迁移', `复制失败: ${s} → ${d}（${e.message}）`);
    }
  }
  return acc;
}

function migrateStorage(db) {
  try {
    const legacyRoot = path.resolve(process.cwd(), 'data');
    const targetRoot = path.resolve(config.STORAGE_DIR || legacyRoot);
    if (legacyRoot === targetRoot) return;         // 开发模式：同一目录，无需迁移
    if (fs.existsSync(path.join(targetRoot, MARKER))) return; // 已迁移过
    if (!fs.existsSync(legacyRoot)) return;        // 无旧数据

    fs.mkdirSync(targetRoot, { recursive: true });
    const copied = _copyDir(legacyRoot, targetRoot);
    log.startup(`存储迁移: 复制 ${copied.copied} 个文件、失败 ${copied.failed} 个 ${legacyRoot} → ${targetRoot}`);

    // 重写数据库中所有包含旧路径前缀的字符串
    let rewritten = 0;
    let rewriteOk = true;
    const legacy = legacyRoot.replace(/\\/g, '/');
    const target = targetRoot.replace(/\\/g, '/');
    try {
      const tables = db.queryAll("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
      for (const t of tables) {
        const table = t.name;
        let cols = [];
        try { cols = db.queryAll(`PRAGMA table_info(${table})`); } catch (e) { continue; }
        for (const c of cols) {
          const col = c.name;
          try {
            const rows = db.queryAll(`SELECT COUNT(*) AS n FROM ${table} WHERE ${col} LIKE ?`, ['%' + legacy + '%']);
            const n = (rows && rows[0] && rows[0].n) || 0;
            if (n > 0) {
              db.run(`UPDATE ${table} SET ${col} = REPLACE(${col}, ?, ?) WHERE ${col} LIKE ?`, [legacy, target, '%' + legacy + '%']);
              rewritten += n;
            }
          } catch (e) { /* 该列不可比较则跳过 */ }
        }
      }
    } catch (e) {
      rewriteOk = false;
      log.warn('存储迁移', `重写数据库路径失败: ${e.message}`);
    }
    log.startup(`存储迁移: 重写 ${rewritten} 处数据库路径引用`);

    // ⚠️ 落迁移成功标记有个前提：**数据库路径改写必须成功**。
    // 原实现无论改写成功与否都写标记 ⇒ 一旦改写出错，下次启动直接 early-return，
    // 数据库里那些指向旧（安装目录）路径的记录就永远不会再被修正——
    // 表现为「备份/导出提示成功，但文件在升级后找不到了」。
    if (!rewriteOk) {
      log.warn('存储迁移', '数据库路径改写未成功，本次不落标记，下次启动会重试');
      return;
    }
    // 复制有失败同样不能落标记：标记一写，下次启动就不再尝试，
    // 那些没搬过去的照片/报告就永远停在即将被覆盖的安装目录里。
    if (copied.failed > 0) {
      log.warn('存储迁移', `有 ${copied.failed} 个文件未复制成功（可能是磁盘满/权限），本次不落标记，下次启动重试`);
      return;
    }

    try { fs.writeFileSync(path.join(targetRoot, MARKER), new Date().toISOString()); } catch (e) { /* ignore */ }
  } catch (e) {
    log.warn('存储迁移', `跳过（${e.message}）`);
  }
}

module.exports = { migrateStorage };
