/**
 * 给「需要在 index.html 里注入探针再渲染」的验证套件用：把 app/ui **只读**地镜像到临时目录，
 * 静态服务指向镜像，变体页写进镜像。
 *
 * 🔴 为什么必须这样（2026-12-08 真机巡检）：原来这些套件直接往 `app/ui/` 写
 *    `_tmp_*.html`，两个后果都真实发生过：
 *      1. 进程被看门狗/外壳强杀时来不及 unlink ⇒ 残留文件被 `build.ps1` 打进包，
 *         用户的安装目录里多出一个调试页；
 *      2. 与「UI产物孤儿」套件并发跑时被判红（它看到的是一次瞬时污染，不是产物问题）。
 *    镜像目录挂在各套件自己的临时目录下，天然随进程清理，不再碰产物目录。
 */
const fs = require('fs');
const path = require('path');

function makeUiServe(tmpDir, uiDir) {
  const dest = path.join(tmpDir, 'ui-serve');
  fs.rmSync(dest, { recursive: true, force: true });
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(uiDir, dest, { recursive: true });
  return dest;
}

module.exports = { makeUiServe };
