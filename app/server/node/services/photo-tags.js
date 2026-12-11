/**
 * 相册「自定义标签」的唯一真源（2026-12-11）。
 *
 * 用户反馈：相册想一次上传多张照片，并且能自定义标签。
 * 口径（与 code-standards 里「用户自述优先」一致）：标签是**用户自己的话**，
 * 不做同义词归并、不猜分类、不改写大小写；这里只做三件事：
 *   ① 拆分：中英文逗号 / 顿号 / 分号 / 竖线 / 换行都算分隔符；
 *   ② 清洗：去首尾空白、压连续空格、去控制字符与会破坏 HTML/CSV 的字符，单个上限 16 字；
 *   ③ 去重：大小写不敏感，保留第一次出现的写法；最多 8 个。
 *
 * 存库口径：`pregnancy_photo.tags` 是**逗号连接的文本**（如 `孕肚,B超`），空值存 NULL。
 * 为什么不用 JSON 数组：备份/恢复与 CSV 导出都是整表读写，单列文本最不容易在导入时
 * 被字符串化成 `[object Object]`（这个库里已经有过同类事故）。
 */
const MAX_TAGS = 8;
const MAX_LEN = 16;

/** 把「数组 / 逗号文本」拆成原始片段（不做清洗，便于测试逐个看）。 */
function splitTags(raw) {
  if (Array.isArray(raw)) return raw.map(x => String(x == null ? '' : x));
  const s = String(raw == null ? '' : raw);
  if (!s) return [];
  return s.split(/[,，、;；/|\n\r]+/);
}

/** 归一：清洗 + 去重 + 截断。返回字符串数组（顺序即展示顺序）。 */
function normalizeTags(raw) {
  const out = [];
  const seen = new Set();
  for (const piece of splitTags(raw)) {
    let t = String(piece || '')
      .replace(/[\u0000-\u001f\u007f"\\<>]/g, '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!t) continue;
    if (t.length > MAX_LEN) t = t.slice(0, MAX_LEN);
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

module.exports = { MAX_TAGS, MAX_LEN, splitTags, normalizeTags, serializeTags };
