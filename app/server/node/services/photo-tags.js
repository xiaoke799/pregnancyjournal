/**
 * 相册「自定义标签」的唯一真源（2026-12-11；2026-12-23 P3-121 加固边界）。
 *
 * 用户反馈：相册想一次上传多张照片，并且能自定义标签。
 * 口径（与 code-standards 里「用户自述优先」一致）：标签是**用户自己的话**，
 * 不做同义词归并、不猜分类、不改写大小写；这里只做三件事：
 *   ① 拆分：中英文逗号 / 顿号 / 分号 / 竖线 / 换行都算分隔符；
 *   ② 清洗：去首尾空白、压连续空格、去控制字符 / 零宽 / 双向符 / 会破坏 HTML/CSV 的字符；
 *      单个上限 16 个 Unicode 码点（不再按 UTF-16 截断把 emoji 劈成两半）；
 *   ③ 去重：大小写不敏感，保留第一次出现的写法；最多 8 个。
 *
 * 边界（2026-12-23）：
 *   · 数组入参只收字符串 / 数字，对象 / 数组 / 布尔不再变成 "[object Object]" 标签；
 *     数组元素里若含逗号等分隔符也一并拆开，避免入库后逗号串语义歧义；
 *   · 原始输入按码点封顶 4096，最多拆 64 段，防止超长字符串一次 split 拖住事件循环；
 *   · 零宽 / 双向控制符 / BOM / C1 控制符一并剔除（会被用来伪装标签或污染日志）。
 *
 * 存库口径：`pregnancy_photo.tags` 是**逗号连接的文本**（如 `孕肚,B超`），空值存 NULL。
 * 为什么不用 JSON 数组：备份/恢复与 CSV 导出都是整表读写，单列文本最不容易在导入时
 * 被字符串化成 `[object Object]`（这个库里已经有过同类事故）。
 */
const MAX_TAGS = 8;
const MAX_LEN = 16;
const MAX_RAW_CHARS = 4096;
const MAX_PIECES = 64;
const SPLIT_RE = /[,，、;；/|\n\r]+/;
const STRIP_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\ufeff"\\<>]/g;

/** 把「数组 / 逗号文本」拆成原始片段（不做清洗，便于测试逐个看）。 */
function splitTags(raw) {
  const pieces = [];
  const pushText = (txt) => {
    if (pieces.length >= MAX_PIECES) return;
    const s = String(txt == null ? '' : txt);
    if (!s) return;
    for (const part of s.split(SPLIT_RE)) {
      if (pieces.length >= MAX_PIECES) break;
      pieces.push(part);
    }
  };
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (pieces.length >= MAX_PIECES) break;
      if (typeof item === 'string' || typeof item === 'number') pushText(item);
    }
    return pieces;
  }
  if (typeof raw !== 'string' && typeof raw !== 'number') return [];
  const chars = Array.from(String(raw));
  pushText(chars.length > MAX_RAW_CHARS ? chars.slice(0, MAX_RAW_CHARS).join('') : chars.join(''));
  return pieces;
}

/** 归一：清洗 + 去重 + 截断。返回字符串数组（顺序即展示顺序）。 */
function normalizeTags(raw) {
  const out = [];
  const seen = new Set();
  for (const piece of splitTags(raw)) {
    let t = String(piece || '')
      .replace(STRIP_RE, '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!t) continue;
    const chars = Array.from(t);
    if (chars.length > MAX_LEN) t = chars.slice(0, MAX_LEN).join('').trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length >= MAX_TAGS) break;
  }
  return out;
}

/** 存库 / 出参统一口径：逗号连接文本；空则 null（不让空串冒充「有标签」）。 */
function serializeTags(raw) {
  const list = normalizeTags(raw);
  return list.length ? list.join(',') : null;
}

module.exports = { MAX_TAGS, MAX_LEN, MAX_RAW_CHARS, MAX_PIECES, splitTags, normalizeTags, serializeTags };