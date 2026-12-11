#!/usr/bin/env node
/**
 * 静默失败专项护栏（2026-12-11）
 *
 * 为什么单独成套：本仓库最贵的一类缺陷不是「报错」，而是**悄悄少做了一件事还报成功**——
 * 备份少一张表、日志永远查不到上一轮升级、语句句柄缓慢泄漏。它们都不会让接口变红，
 * 只会让人在事后排查时发现「证据链断了」。所以这四条各自配一条**反例自检**：
 * 把旧写法（就是真出过事的那个版本）当字符串喂给同一个检测函数，必须能判红。
 *
 * 覆盖：
 *   S1 cmd/main 日志轮转按「来源」换算单位（不许按数值量级猜）—— 100KB 的 info.log 曾被
 *      当成 100MB 每次启动都轮转（台账 P2-9）。
 *   S2 升级/卸载/配置钩子的日志不许写 info.log —— 钩子写在启动之前，启动时 5MB 轮转
 *      会把它顺带顶进 info.log.1，事后 grep `upgrade_init:` 0 行（2026-12-11 15:49 实测）。
 *   S3 备份读表失败必须失败（只有「表不存在」可以降级成 0 行）—— 台账 P2-1。
 *   S4 queryOne/queryAll 的 stmt.free() 必须在 finally —— 台账 P2-10。
 *
 * 全部是**读源码做静态断言**：这四条都是「少写/写错一个词就退化」的结构性约束，
 * 用 grep 级别的钉死比再起一个服务更可靠（行为侧由 e2e_restore_empty_vs_missing、
 * probe_data_safety 等套件各自守）。
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const results = [];

function check(name, pass, detail = '') {
  results.push({ name, pass: !!pass, detail });
}

function read(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return null;
  return fs.readFileSync(p, 'utf8');
}

// ================= S1 日志轮转：按来源换算，而非按量级猜 =================
// 检测器：给定一段 rotate_stdout_log 源码，判断它是否「按量级猜单位」。
function usesMagnitudeHeuristic(src) {
  // 旧写法特征：先统一取数，再用 `-gt 1000000` 之类的量级阈值反推单位。
  return /-gt\s+1000000/.test(src) || /-gt\s+1e6/i.test(src);
}
// 检测器：是否按来源分别换算（stat/wc → /1024；du → 原值）
function convertsPerSource(src) {
  const statBytes = /stat\s+-c\s+%s/i.test(src);
  const wcBytes = /wc\s+-c/i.test(src);
  const duKb = /du\s+-k/i.test(src);
  const div1024 = /bytes\s*\/\s*1024/.test(src);
  const duRaw = /du\s+-k[\s\S]{0,400}?kb="\$\{bytes\}"/.test(src);
  return statBytes && wcBytes && duKb && div1024 && duRaw;
}

const mainSrc = read('cmd/main');
const mainOut = read('app/cmd/main');
check('S1a cmd/main 在场且含 rotate_stdout_log', !!mainSrc && /rotate_stdout_log\s*\(\)/.test(mainSrc));
check('S1b 构建产物 app/cmd/main 与源同为「按来源换算」',
  !!mainOut && convertsPerSource(mainOut) && !usesMagnitudeHeuristic(mainOut));
check('S1c 源 cmd/main 不许再用「> 1000000 视为字节」的量级猜测',
  !!mainSrc && !usesMagnitudeHeuristic(mainSrc), '命中量级猜测 ⇒ 100KB 的日志会被当成 100MB 轮转');
check('S1d 源 cmd/main 三个来源各自换算（stat/wc 除 1024，du 直接用 KB）',
  !!mainSrc && convertsPerSource(mainSrc));
// 反例自检：旧写法必须被判红（否则检测器本身是恒绿的摆设）
const OLD_MAIN_ROTATE = `    local bytes=""
    bytes=$(stat -c %s "\${LOG_FILE}" 2>/dev/null)
    case "\${bytes}" in ''|*[!0-9]*) bytes=$(wc -c < "\${LOG_FILE}" 2>/dev/null) ;; esac
    case "\${bytes}" in ''|*[!0-9]*) bytes=$(du -k "\${LOG_FILE}" 2>/dev/null | awk '{print $1}') ;; esac
    local kb=-1
    case "\${bytes}" in
        ''|*[!0-9]*) kb=-1 ;;
        *)
            if [ "\${bytes}" -gt 1000000 ]; then kb=$((bytes / 1024)); else kb="\${bytes}"; fi
            ;;
    esac`;
check('S1e 反例：旧写法被判为「量级猜测」，现写法不会',
  usesMagnitudeHeuristic(OLD_MAIN_ROTATE) && !usesMagnitudeHeuristic(mainSrc || ''));

// ================= S2 钩子日志落点 =================
const HOOKS = ['upgrade_init', 'uninstall_init', 'config_callback'];
function hookLogLine(src) {
  if (!src) return '';
  const m = /^LOG_FILE=.*$/m.exec(src);
  return m ? m[0] : '';
}
function hookLogOk(src) {
  const line = hookLogLine(src);
  if (!line) return false;
  if (/info\.log/.test(line)) return false;
  if (!/logs\//.test(line)) return false;
  return /\.log"/.test(line);
}
for (const h of HOOKS) {
  const src = read(`cmd/${h}`);
  const out = read(`app/cmd/${h}`);
  check(`S2 ${h} 源日志落点 = logs/ 下的独立文件`, hookLogOk(src), src ? '' : '文件不存在');
  check(`S2 ${h} 构建产物同步（app/cmd 同口径）`, hookLogOk(out), out ? '' : '文件不存在');
}
const OLD_HOOK = 'LOG_FILE="${TRIM_PKGVAR:-/tmp}/info.log"';
check('S2 反例：旧写法（写 info.log）被判红', !hookLogOk(OLD_HOOK), '钩子写在启动前，必然被 5MB 轮转顶走');

// ================= S3 备份读表不许静默残缺 =================
function readTableOf(src) {
  if (!src) return '';
  const i = src.indexOf('function readTable(table)');
  if (i < 0) return '';
  // 取到函数结束（下一个顶层 function 或 40 行内）
  const rest = src.slice(i);
  const end = rest.indexOf('\n}\n');
  return end > 0 ? rest.slice(0, end + 3) : rest.slice(0, 1200);
}
function readTableStrict(fnSrc) {
  if (!fnSrc) return false;
  const hasThrow = /throw\s+e/.test(fnSrc);
  const distinguishesMissing = /no such table/i.test(fnSrc);
  // 反模式：catch 里直接 return []（不区分缺表）
  const silent = /catch\s*\([^)]*\)[^]*?return\s+\[\]/.test(fnSrc) && !distinguishesMissing;
  return hasThrow && distinguishesMissing && !silent;
}
const exportSrc = read('app/server/node/routes/export.js');
const readTableSrc = readTableOf(exportSrc);
check('S3a readTable 在场', !!readTableSrc);
check('S3b 读表失败会抛出，只有「表不存在」降级为 0 行', readTableStrict(readTableSrc));
const OLD_READTABLE = `function readTable(table) {
  try { return db.queryAll(\`SELECT * FROM \${table}\`); } catch (e) { log.warn('导出', \`读取表 \${table} 失败\`, { error: e.message }); return []; }
}`;
check('S3c 反例：旧写法（吞错成空数组）被判红', !readTableStrict(OLD_READTABLE));

// ================= S4 语句句柄必须 finally 释放 =================
function fnOf(src, name) {
  if (!src) return '';
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) return '';
  const rest = src.slice(i);
  const end = rest.indexOf('\n}\n');
  return end > 0 ? rest.slice(0, end + 3) : rest.slice(0, 1500);
}
function freesInFinally(fnSrc) {
  if (!fnSrc) return false;
  const finallyIdx = fnSrc.indexOf('finally');
  if (finallyIdx < 0) return false;
  const freeIdx = fnSrc.indexOf('stmt.free()', finallyIdx);
  return freeIdx > finallyIdx;
}
const dbSrc = read('app/server/node/db.js');
for (const fn of ['queryOne', 'queryAll']) {
  const f = fnOf(dbSrc, fn);
  check(`S4 ${fn} 有函数体`, !!f);
  check(`S4 ${fn} 在 finally 里 stmt.free()`, freesInFinally(f));
}
const OLD_QUERYALL = `function queryAll(sql, params = []) {
  const d = getDb();
  const stmt = d.prepare(sql);
  if (params.length) stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}`;
check('S4 反例：旧的 queryAll（free 不在 finally）被判红', !freesInFinally(OLD_QUERYALL));

// ================= 汇总 =================
console.log('\n================ 结果 ================');
let allPass = true;
for (const r of results) {
  if (!r.pass) allPass = false;
  console.log(`  ${r.pass ? '[OK]  ' : '[FAIL]'} ${r.name}  ${r.detail}`);
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n结果：${passed} 通过 / ${results.length - passed} 失败`);
process.exit(allPass ? 0 : 1);
