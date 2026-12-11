/**
 * 「取 onMounted 回调块」的唯一实现（两个套件共用，避免各写一份再各错一份）
 *
 * 为什么不用正则 `/\n\}\)/` 找块尾：嵌套回调的收尾也是行首 `})`，会把块截短（假阴性）；
 * onMounted 不在文件末尾时又永远不匹配，会一路取到文件结尾（假阳性）。
 * ⇒ 从第一个 `{` 起做大括号配对；配对失败返回 broken，由调用方判红。
 *
 * 返回 { at, block, broken? }：at < 0 表示文件里没有 onMounted。
 */
function onMountedBlock(src) {
  const at = src.indexOf('onMounted(');
  if (at < 0) return { at: -1, block: '' };
  const open = src.indexOf('{', at);
  if (open < 0) return { at, block: '', broken: '找不到回调体 {' };
  let depth = 0;
  let i = open;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) return { at, block: src.slice(at), broken: '大括号不配对' };
  return { at, block: src.slice(at, i + 1) };
}

module.exports = { onMountedBlock };
