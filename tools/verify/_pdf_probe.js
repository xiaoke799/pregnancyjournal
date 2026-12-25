/**
 * PDF 字体与文字映射探针（纯 Node，无外部依赖）。
 *
 * 2026-12-25 真机乱码事故后新增：PDF 里「中文可读、数字全方框」时，只看文件能不能打开
 * 是查不出来的 —— 必须看它到底嵌了哪个 BaseFont、ToUnicode 里有没有 ASCII 数字/字母。
 * 这里只做测试辅助，不参与业务运行时。
 */
const zlib = require('zlib');

function streamTexts(buf) {
  const out = [];
  let i = 0;
  while ((i = buf.indexOf('stream', i)) >= 0) {
    let s = i + 6;
    if (buf[s] === 13) s++;
    if (buf[s] === 10) s++;
    const e = buf.indexOf('endstream', s);
    if (e < 0) break;
    const raw = buf.subarray(s, e);
    let txt = '';
    try { txt = zlib.inflateSync(raw).toString('latin1'); } catch { txt = raw.toString('latin1'); }
    out.push(txt);
    i = e + 9;
  }
  return out;
}

function addUtf16Hex(set, hex) {
  const b = Buffer.from(hex, 'hex');
  if (!b.length || b.length % 2) return;
  let str = '';
  for (let i = 0; i < b.length; i += 2) str += String.fromCharCode((b[i] << 8) | b[i + 1]);
  for (const ch of str) set.add(ch.codePointAt(0));
}

/**
 * @param {Buffer} buf 生成的 PDF 字节
 * @returns {{ raw: string, fonts: string[], unicodes: Set<number> }}
 */
function pdfFontInfo(buf) {
  const raw = buf.toString('latin1');
  const streams = streamTexts(buf);
  const fonts = [];
  // pdf-lib 合并后的纪念册会用 Object Stream 压缩字体字典，BaseFont 不在裸字节里，
  // 需连同解压后的流一起找（ToUnicode 本身也是压缩流）。
  for (const src of [raw, ...streams]) {
    for (const m of src.matchAll(/\/BaseFont\s*\/([^\s/<>()\[\]]+)/g)) {
      if (!fonts.includes(m[1])) fonts.push(m[1]);
    }
  }
  const unicodes = new Set();
  for (const t of streams) {
    if (!t.includes('begincmap')) continue;
    for (const block of t.split('beginbfrange').slice(1)) {
      const body = block.split('endbfrange')[0];
      for (const line of body.split(/\r?\n/)) {
        const s = line.trim();
        let m = /^<[0-9a-fA-F]+>\s*<[0-9a-fA-F]+>\s*\[([^\]]*)\]$/.exec(s);
        if (m) {
          for (const h of m[1].matchAll(/<([0-9a-fA-F]+)>/g)) addUtf16Hex(unicodes, h[1]);
          continue;
        }
        m = /^<[0-9a-fA-F]+>\s*<[0-9a-fA-F]+>\s*<([0-9a-fA-F]+)>$/.exec(s);
        if (m) addUtf16Hex(unicodes, m[1]);
      }
    }
    for (const block of t.split('beginbfchar').slice(1)) {
      const body = block.split('endbfchar')[0];
      for (const m of body.matchAll(/^<[0-9a-fA-F]+>\s*<([0-9a-fA-F]+)>/gm)) addUtf16Hex(unicodes, m[1]);
    }
  }
  return { raw, fonts, unicodes };
}

module.exports = { pdfFontInfo };