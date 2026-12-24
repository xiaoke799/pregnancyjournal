'use strict';
/**
 * 备份「文件写入器」：把一份备份里要复制的文件**唯一化**地落进 `files/<bucket>/`。
 *
 * 【为什么单独抽出来（2026-12-17 第 87 轮）】
 * 原来备份路由里是一个 `copyToBackup()` 内联函数，每次调用就 `count++`。于是：
 *   ① **同一个源文件被多条记录引用时被数了多次**：库里有两行 pregnancy_photo 指向同一张
 *      `123719fb-….png`（历史重复插入），一个视频被两行引用且两行都带同一个封面。清单
 *      报「26 个文件」，`files/` 下只有 23 个 —— 用户看到的是「备份说有 26 个，我数出来 23 个」。
 *   ② **同名不同源会静默互相覆盖**：dest 只用 basename，两个不同目录下同名的文件
 *      （用户手动改过名字的报告/照片很容易撞）后写的把先写的盖掉，`_file_map` 里两条
 *      记录都指向同一个文件名 ⇒ **恢复后两条记录显示同一张图**，且没有任何报错。
 *      这是备份链路里唯一会「悄悄把数据换成别的」的地方。
 *
 * 现在的口径：
 *   - 计数 = **真实落盘的文件数**（不是复制调用次数）；
 *   - 同一源文件（忽略大小写）重复引用只复制一次、只计一次，映射复用同一个文件名；
 *   - 同名不同源 → 依次变成 `名字_2.ext`、`名字_3.ext`，保证一个 bucket 内
 *     basename 唯一 —— 恢复端 `restoreBucketFiles()` 正是按 basename 反查原路径的；
 *   - 源文件不存在 / 不是文件 / 复制失败分别记账（`missing()` / `failed()`），
 *     由路由写进响应，不再「悄悄少几份」。
 *
 * 不负责：权限（调用方决定 0600）、目录权限、data.json。
 */

const fs = require('fs');
const path = require('path');

/** 把 `a.tar.gz` 拆成 `a.tar` + `.gz`；`noext` → `noext` + ''。前导点的隐藏文件不当作扩展名。 */
function splitExt(fileName) {
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return { stem: fileName, ext: '' };
  return { stem: fileName.slice(0, dot), ext: fileName.slice(dot) };
}

/**
 * @param {object} opts
 * @param {string} opts.dir        备份根目录（文件落到 `dir/files/<bucket>/`）
 * @param {object} [opts.log]      logger（warn 用）
 * @param {Function} [opts.tick]   每 20 个文件让出一次事件循环（默认立即 resolve）
 */
function createBackupFileWriter({ dir, log, tick } = {}) {
  if (!dir) throw new Error('createBackupFileWriter 需要 dir');
  const yieldTick = typeof tick === 'function' ? tick : () => Promise.resolve();

  /** key = `${bucket}\0${srcPath.toLowerCase()}` → { bucket, name }（同一源文件只复制一次） */
  const bySource = new Map();
  /** bucket → Map(lowerCaseName → srcPath)，用来判重名 */
  const namesInUse = new Map();
  const byType = Object.create(null);
  const missingByType = Object.create(null);
  const failedByType = Object.create(null);
  let total = 0;
  let copies = 0;

  const bump = (bag, bucket) => { bag[bucket] = (bag[bucket] || 0) + 1; };

  function allocateName(bucket, fileName, srcPath) {
    let used = namesInUse.get(bucket);
    if (!used) { used = new Map(); namesInUse.set(bucket, used); }
    const { stem, ext } = splitExt(fileName);
    let candidate = fileName;
    let n = 1;
    while (used.has(candidate.toLowerCase())) {
      n += 1;
      candidate = `${stem}_${n}${ext}`;
    }
    used.set(candidate.toLowerCase(), srcPath);
    return candidate;
  }

  /**
   * 把一个源文件放进 `files/<bucket>/`。
   * @returns {Promise<string|null>} 落进备份里的文件名（basename）；源缺失/复制失败 → null
   */
  async function add(srcPath, bucket) {
    if (!srcPath) return null;
    const src = String(srcPath);
    const key = `${bucket}\u0000${src.toLowerCase()}`;
    const hit = bySource.get(key);
    if (hit) return hit.name; // 同一源文件的第二次引用：不再复制、不再计数

    let st = null;
    try { st = fs.statSync(src); } catch (e) { st = null; }
    if (!st || !st.isFile()) { bump(missingByType, bucket); return null; }

    const name = allocateName(bucket, path.basename(src), src);
    const dest = path.join(dir, 'files', bucket, name);
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      if (path.resolve(src) !== path.resolve(dest)) fs.copyFileSync(src, dest);
      // 🔴 copyFileSync 会沿用源文件 mode（libuv 行为）：备份含健康数据与推送密钥，
      //    权限只能由我们定，不能跟着源文件漂。
      try { fs.chmodSync(dest, 0o600); } catch (e) { /* Windows 上静默 */ }
    } catch (e) {
      if (log && typeof log.warn === 'function') {
        log.warn('文件', `复制文件失败 ${src} → ${dest}`, { error: e.message });
      }
      bump(failedByType, bucket);
      return null;
    }

    bySource.set(key, { bucket, name });
    bump(byType, bucket);
    total += 1;
    if (++copies % 20 === 0) await yieldTick();
    return name;
  }

  return {
    add,
    /** 与落盘文件数严格一致 */
    stats() {
      return { total, by_type: { ...byType } };
    },
    /** 记录里引用了、但文件已经不在磁盘上的条数 */
    missing() {
      return { total: sum(missingByType), by_type: { ...missingByType } };
    },
    /** 读到了、但复制失败的条数（权限 / 磁盘满 / 文件被占用） */
    failed() {
      return { total: sum(failedByType), by_type: { ...failedByType } };
    },
  };
}

function sum(obj) {
  return Object.values(obj).reduce((a, b) => a + b, 0);
}

module.exports = { createBackupFileWriter, splitExt };
