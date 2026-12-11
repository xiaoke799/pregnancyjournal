/**
 * tools/verify/_env.js —— 回归/核查脚本的**运行环境唯一出处**。
 *
 * 为什么要有这个文件：
 *   这套脚本原先散在一个本地私有工作目录里（不入库），且每个脚本顶部都硬编码了
 *   仓库根的绝对路径、node.exe 的绝对路径、某个特定 git-bash 的绝对路径 ——
 *   换机器 / 换目录 clone 下来一个都跑不起来，等于「验证能力只存在于作者本机」。
 *
 * 现在所有与本机相关的常量都从本文件取；脚本只 `require('./_env')`。
 * 需要临时覆盖时用环境变量：PJ_VERIFY_TMP / PJ_NODE / PJ_BASH / PJ_GIT。
 */
const path = require('path');
const fs = require('fs');

// ⚠️ 浏览器 spawn 兼容层（临时，有退役条件）：Edge 159 起 `--dump-dom` 拿不到 stdout，
//    这里统一把这类调用转成 CDP 取 DOM，避免 11 个已注册套件齐刷假红。
//    详见 _browser_shim.js 文件头与 LESSONS L-063；PJ_NO_BROWSER_SHIM=1 可关闭。
try { require('./_browser_shim'); } catch (e) { /* 兼容层装不上不影响其它能力 */ }

/** tools/verify 本身 */
const VERIFY_DIR = __dirname;
/** 仓库根 —— tools/verify 往上两级。不依赖 cwd，也不写死盘符。 */
const REPO = path.resolve(VERIFY_DIR, '..', '..');

/** 后端（被测对象） */
const SERVER_DIR = path.join(REPO, 'app/server/node');
const SERVER_ENTRY = path.join(SERVER_DIR, 'server.js');
const NODE_MODULES = path.join(SERVER_DIR, 'node_modules');
/** 前端构建产物（server 的 STATIC_DIR 指向它） */
const UI_DIR = path.join(REPO, 'app/ui');

/** 测试夹具（已随仓库入库，见 fixtures/README） */
const FIXTURES = path.join(VERIFY_DIR, 'fixtures');
const HEIC_DIR = path.join(FIXTURES, 'heic-test');

/** 运行期临时产物：默认落在 tools/verify/.tmp（已 gitignore，不进包） */
const TMP = process.env.PJ_VERIFY_TMP || path.join(VERIFY_DIR, '.tmp');

/** 跑子进程用的 node —— 默认用当前进程的可执行文件，**绝不硬编码本机路径** */
const NODE = process.env.PJ_NODE || process.execPath;

/** git —— 优先环境变量，其次 PATH 上的 git（交给 spawn 解析），最后常见安装位置 */
const GIT = process.env.PJ_GIT || 'git';

/** 按候选列表探测一个可用的可执行文件，找不到返回 null（调用方自行降级） */
function which(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (c === 'git' || c === 'bash') return c; // 裸命令名交给 spawn 走 PATH
      if (fs.existsSync(c)) return c;
    } catch (e) { /* ignore */ }
  }
  return null;
}

/**
 * bash —— 给「需要真跑一段 shell 片段」的套件备用。
 *
 * 目前没有套件用它：唯二的用户 t17 已随 index.cgi 下线删除（2026-12-11）。
 * 保留的理由是下面这条坑值得留着 —— 下一个要跑 shell 片段的套件会再踩一次：
 *
 * ⚠️ 必须用 `usr/bin/bash.exe`，**不要用 `bin/bash.exe`**：
 *   Git for Windows 的 `bin/bash.exe` 是个启动器，PATH 挂载与 MSYS 路径转换行为不同，
 *   会导致片段里 prepend 的假命令目录找不到 —— 表现为断言的条数莫名其妙少一半
 *   （而子进程本身能起来，所以不会报 spawn 错误，极易误判成"测试本身有问题"）。
 */
const BASH = which([
  process.env.PJ_BASH,
  'C:/Program Files/Git/usr/bin/bash.exe',
  'C:/Program Files (x86)/Git/usr/bin/bash.exe',
  '/usr/bin/bash',
  '/bin/bash',
  'bash',
]);

/**
 * 从**后端**的 node_modules 里取一个包。
 *
 * 为什么需要：后端依赖（express 等）只装在 app/server/node/node_modules 下，
 * 仓库根没有 node_modules。以前这些套件靠 `run_all_suites.js` 铺的 NODE_PATH 才能
 * `require('express')` —— 结果 `node tools/verify/verify_admin_gate.js` 单跑直接
 * 抛 `Cannot find module 'express'`，看上去像「应用崩了」，实际只是模块解析路径不对。
 * 套件必须能单独跑（否则「改这块要跑哪几套」就成了空话），所以统一走这里。
 */
function serverRequire(name) {
  return require(require.resolve(name, { paths: [SERVER_DIR] }));
}

module.exports = {
  REPO,
  VERIFY_DIR,
  SERVER_DIR,
  SERVER_ENTRY,
  NODE_MODULES,
  UI_DIR,
  FIXTURES,
  HEIC_DIR,
  TMP,
  NODE,
  GIT,
  BASH,
  which,
  serverRequire,
};
