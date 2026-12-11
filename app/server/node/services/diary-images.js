/**
 * 日记插图的「正文 / image_urls → 磁盘文件名」解析 —— 写侧清理与导出侧嵌入共用一份口径。
 *
 * 为什么收成一个服务：同一件事（从 `<img src>` 里认出一张日记图）在三个地方需要 ——
 * 删除日记时清盘、编辑删图时清盘、导出 PDF 时嵌入。各写一份的结果是
 * 「导出能认、删除不认」，于是删掉的日记照片永远躺在盘上，而且读接口还能打开
 * （`GET /daily-records/diary/:filename` 只按文件名取，不查日记还在不在）。
 *
 * 🔴 只认 **diary 目录下的纯文件名**：正文 content 来自用户输入，也可能来自导入/恢复的备份，
 *    `<img src="../../etc/passwd">` 必须在这里就被削成「不认识」，而不是靠后面每一步都记得拦。
 */
const path = require('path');
const fs = require('fs');
const config = require('../config');

// 日记上传入口放行的格式（见 daily-record.js 的 fileFilter）：JPEG/PNG/WebP/HEIC
const IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif)$/i;

/** 从正文 HTML 里按出现顺序取 <img src>（TipTap 输出双引号，导入的备份可能是单引号） */
function srcsFromContent(content) {
  const out = [];
  const re = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
  let m;
  while ((m = re.exec(String(content || ''))) !== null) {
    const src = m[1] || m[2] || '';
    if (src) out.push(src);
  }
  return out;
}

/** src → 纯文件名（非法返回 null）。带 %xx 的一律不认：正常文件名是 id + 扩展名 */
function fileNameOf(src) {
  try {
    const clean = String(src || '').split('?')[0].split('#')[0];
    const base = path.basename(clean);
    if (!base || base === '.' || base === '..') return null;
    if (base !== decodeURIComponent(base)) return null;
    if (!IMAGE_EXT_RE.test(base)) return null;
    return base;
  } catch (e) {
    return null;
  }
}

/** 日记插图目录（绝对路径） */
function dirOf() {
  return path.resolve(path.join(config.PHOTOS_DIR, 'diary'));
}

/** 文件名 → diary 目录下的绝对路径（父目录必须正好是 diary 目录） */
function filePathOf(name) {
  const dir = dirOf();
  const full = path.resolve(path.join(dir, String(name || '')));
  if (path.dirname(full) !== dir) return null;
  return full;
}

/** 一条日记里出现的所有插图文件名（正文 + image_urls，去重） */
function namesOfRow(row) {
  const out = new Set();
  for (const src of srcsFromContent(row && row.content)) {
    const n = fileNameOf(src);
    if (n) out.add(n);
  }
  try {
    const arr = JSON.parse((row && row.image_urls) || '[]');
    if (Array.isArray(arr)) {
      for (const u of arr) {
        const n = fileNameOf(u);
        if (n) out.add(n);
      }
    }
  } catch (e) {
    // image_urls 不是合法 JSON：当作没有（正文里的图仍然能认出来）
  }
  return [...out];
}

/**
 * 清理「没有任何日记引用」的日记插图（启动时跑一次）。
 *
 * 来源只有一种：图传上去了、正文没保存（用户写了半篇又关掉，或上传完直接放弃）。
 * 这类图在库里没有任何引用，永远不会被任何删除动作带走，只能靠扫盘收。
 * ⚠️ 只动 mtime 超过 maxAgeMs 的**图片文件**：正在编辑的草稿图（刚传几分钟）不能被扫走。
 */
function pruneOrphans(db, { maxAgeMs = 24 * 60 * 60 * 1000, now = Date.now() } = {}) {
  const dir = dirOf();
  if (!fs.existsSync(dir)) return { scanned: 0, removed: 0 };
  const rows = db.queryAll('SELECT content, image_urls FROM diary_entry');
  const used = new Set();
  for (const r of rows) for (const n of namesOfRow(r)) used.add(n);

  let scanned = 0;
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    scanned += 1;
    if (used.has(name) || !fileNameOf(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (!st.isFile() || now - st.mtimeMs < maxAgeMs) continue;
      fs.unlinkSync(full);
      removed += 1;
    } catch (e) {
      // 单个文件失败不影响其余清理，也不该影响启动
    }
  }
  return { scanned, removed };
}

module.exports = { srcsFromContent, fileNameOf, filePathOf, dirOf, namesOfRow, pruneOrphans };