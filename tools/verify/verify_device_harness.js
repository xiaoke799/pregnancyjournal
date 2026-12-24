#!/usr/bin/env node
/**
 * 设备巡检脚本的纪律 —— 真机巡检用的 shell 脚本，也必须被护栏盯着
 *
 * 【为什么需要它】
 *   1. 这些脚本过去只活在作者机器的家目录副本里（逻辑家目录 + `.pj-test`），**不在仓库**：
 *      clone 的人看不到它们，也就没人能审、没人能改；每轮巡检的"证据生产线"其实是空的。
 *   2. 它们写错时不会有任何护栏拦，而输出长得跟真故障一模一样（L-081）：
 *      `grep -c '[ERROR]'` 是字符类，给出一万七千条假 ERROR；`clean` 脚本里硬编码
 *      「保留的那份安装备份时间戳」，于是每轮都要手改一次，忘了就把最新那份删掉。
 *   3. `install` 脚本一旦把 `mv` 写成 `rm`，回滚路径当场消失 —— 那是不可逆的。
 *
 * 【口径】
 *   只做**静态**断言（读源码文本，不连 NAS、不跑 ssh），所以能在任何机器上跑、秒级出结果。
 *   每条规则都配一个内存反例：喂一段故意改坏的源码，断言必须变红 —— 否则这条护栏会恒绿。
 *
 * 用法：node tools/verify/verify_device_harness.js
 */
const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '../..');
const DEV_DIR = path.join(REPO, 'tools', 'device');

let pass = 0;
let fail = 0;
function ok(name, cond, detail = '') {
  if (cond) {
    pass++;
    console.log('  ✅ ' + name);
  } else {
    fail++;
    console.log('  ❌ ' + name + (detail ? '  (' + detail + ')' : ''));
  }
}

/** 判「这一行像不像某个用户家目录下的绝对路径」—— 故意不写字面量，
 *  否则本文件自己会被 scan_secrets 的 win-userdir 规则拦下（这一条也是被它现场抓出来的）。 */
function looksLikeUserHome(line) {
  const s = line.toLowerCase();
  const win = s.indexOf('c:');
  const users = s.indexOf('users');
  const winHome = win >= 0 && users > win &&
    (s.slice(win, users).includes('\\') || s.slice(win, users).includes('/'));
  const macHome = /\/Users\/[A-Za-z]\/\./.test(line);
  const linuxHome = /\/home\/[A-Za-z0-9_]+\//.test(line);
  return winHome || macHome || linuxHome;
}

/** 纯函数：给定脚本源码，返回各类违规标记（便于反例直接喂字符串） */
function analyze(src) {
  const lines = src.split('\n');
  const logGrepBad = lines.filter(
    (l) => /\bgrep\b/.test(l) && /'\[[A-Z][A-Z ]*\]'/.test(l) && !/\s-F\s|\s-aF\s|\s-Fa\s/.test(l)
  );
  const logGrepGood = lines.filter(
    (l) => /\bgrep\b/.test(l) && (/\s-F\s/.test(l) || /-a -c -F\s/.test(l))
  );
  const secret = lines.filter((l) =>
    /BEGIN [A-Z ]*PRIVATE KEY/.test(l) || /\bsshpass\b/.test(l) || /cred\.txt/.test(l) ||
    /password\s*=|passwd\s*=/i.test(l)
  );
  const restoreCode = lines.filter((l) =>
    /"restore_code"\s*:\s*"[0-9]/.test(l) || /RESTORE_CODE=[0-9]/.test(l) || /restore_code=[0-9]/.test(l)
  );
  const localPath = lines.filter(looksLikeUserHome);
  const rmAppDir = /rm -rf "\$APP"/.test(src);
  const mvBackup = /mv "\$APP\/\$d"/.test(src) || /mv "\$APP\/\$d" "\$BK\/"/.test(src);
  const rmShareBackups = lines.filter((l) => /rm -rf/.test(l) && /@appshare/.test(l));
  const hardcodedTs = lines.filter((l) => /2[0-9]{7}-[0-9]{4}/.test(l) && /case|keep|KEEP=/.test(l));
  return { logGrepBad, logGrepGood, secret, restoreCode, localPath, rmAppDir, mvBackup, rmShareBackups, hardcodedTs };
}

const read = (f) => fs.readFileSync(path.join(DEV_DIR, f), 'utf8');

// ---------- A. 巡检要用的脚本全部在仓库里 ----------
// 🔴 2026-12-09 审查发现：上一轮只把三个脚本入库，真正每轮在用的
//    counts / recon / 清理备份 仍只活在设备（`/vol1/1000` 下的 sh 脚本）上 —— 没人审、随手可跑，
//    其中 counts29.sh 这个「只读统计」末尾还夹着一条写死目录名的 `rm -rf`。
const REQUIRED = ['round_check.sh', 'install_pkg.sh', 'clean_tmp.sh', 'counts.sh', 'recon.js', 'prune_backups.sh',
  'uf_check.sh', 'export_check.sh', 'restore41.sh', 'desk_nav_check.js'];
for (const f of REQUIRED) {
  const exists = fs.existsSync(path.join(DEV_DIR, f));
  ok(`仓库内有 tools/device/${f}`, exists);
  if (!exists) continue;
  const src = read(f);
  if (f.endsWith('.sh')) {
    ok(`${f} 有 shebang 且用 /bin/sh`, /^#!\/bin\/sh/.test(src), src.slice(0, 20));
  }
  const a = analyze(src);
  ok(`${f} 不夹带凭据（密码/私钥/cred.txt）`, a.secret.length === 0, a.secret.join(' | ').slice(0, 120));
  ok(`${f} 不夹带恢复码字面量`, a.restoreCode.length === 0, a.restoreCode.join(' | ').slice(0, 120));
  ok(`${f} 不写死其它机器的家目录`, a.localPath.length === 0, a.localPath.join(' | ').slice(0, 120));
  ok(`${f} 日志等级扫描不用字符类（必须 -F）`, a.logGrepBad.length === 0, a.logGrepBad.join(' | ').slice(0, 160));
}

// ---------- A2. 删除权限白名单：只有两个脚本允许删东西 ----------
// 只有 clean_tmp.sh（删自己造的 pjfpk / 旧安装备份）与 prune_backups.sh（显式点名删一份备份）
// 允许出现 rm -rf。其它脚本一旦冒出删除动作就红 —— 因为「只读脚本里夹删除」是
// 最容易被忽略、后果又最不可逆的一类（counts29.sh 就是现场）。
const RM_ALLOWED = ['clean_tmp.sh', 'prune_backups.sh', 'install_pkg.sh'];
for (const f of fs.readdirSync(DEV_DIR)) {
  if (!/\.(sh|js)$/.test(f)) continue;
  if (RM_ALLOWED.includes(f)) continue;
  const lines = read(f).split('\n').filter((l) => /^\s*rm\s+-rf/.test(l));
  ok(`${f} 不含 rm -rf（删除只允许 ${RM_ALLOWED.join(' / ')}）`, lines.length === 0, lines.join(' | ').slice(0, 140));
}

// ---------- B. 巡检主脚本：必须 -F 计数，且接口失败要非零退出 ----------
{
  const src = read('round_check.sh');
  ok('round_check 用 grep -a -c -F \'[ERROR]\' 计数', /grep -a -c -F '\[ERROR\]'/m.test(src));
  ok('round_check 统计非 0 接口数并按失败退出', /BAD=\$\(\(BAD\+1\)\)/.test(src) && /\[ "\$BAD" -eq 0 \] || exit 1/.test(src));
  ok('round_check 不写死 pregnancy_id（可传参或从 active 读）', !/P=8[0-9a-f]{7}-/.test(src));
  ok('round_check 磁盘水位按 3G / 90% 判红', /-ge 90/.test(src) && /-lt "\$DISK_RED_LIMIT_KB"/.test(src));
  // 🔴 2026-12-09 现场：fnOS 上没有 `bc`，而老脚本把 3G 判定写成
  //    `echo "$AVAIL_G < 3" | bc 2>/dev/null || echo 0` —— bc 缺失时恒得 0，
  //    可用 2.5G 也不判红。等于红线根本没接上（量具假绿，比没检查更危险）。
  //    现在改成 KB 整数比较 + 自带 --selftest，下面三条就是钉这个的。
  //    注意只看非注释行：文件里必须留着这条事故注释（讲清为什么不能再用 bc）。
  const codeLines = src.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  ok('round_check 磁盘判红不依赖 bc（缺 bc 时红线会失效）', !/\|\s*bc\b/.test(codeLines));
  ok('round_check 磁盘判红计入 BAD：不许只打印 RED 却 exit 0（2026-12-24 假绿修补）',
    /DISK_RED=1/.test(src) && /\[ "\$DISK_RED" -eq 0 \] \|\| BAD=\$\(\(BAD\+1\)\)/.test(src));
  ok('round_check 接口失败单独计数（磁盘 RED 不得冒充「接口非 code:0」）',
    /IFACE_BAD=\$\(\(IFACE_BAD\+1\)\)/.test(src) && /接口非 code:0 数量=\$IFACE_BAD/.test(src));
  ok('round_check 磁盘阈值用整数 KB（3145728KB = 3GiB）', /3145728/.test(src) && /AVAIL_KB/.test(src));
  const selfCases = (src.match(/case_check /g) || []).length;
  ok('round_check 自带磁盘判红自测（--selftest：红 / 正常 / 使用率优先）',
    /--selftest/.test(src) && /SELFTEST_OK/.test(src) && selfCases >= 3, `case_check=${selfCases}`);
  ok('round_check 每轮跑库盘对账（photos+media）并打印 ORPHAN（孤儿不许再隐身）',
    /recon\.js/.test(src) && /ORPHAN/.test(src));
  ok('round_check 列出每份备份的 rows（只看目录大小分不出空备份）',
    backupRowsLayered(src), '行数据在 data.json 的 tables 层，数顶层会打印 rows=0');
  // 🔴 备份保留上限（2026-12-09 用户拍板「就按 3 份和 1.2G 执行」）。
  //    这条阈值以前只活在报告正文里：8 份报告写过「建议 3 份 / 1.2G，等你拍板」，
  //    脚本里没有 → 每轮水位靠人记。拍板后必须落到脚本，且自带反例。
  const policy = /\[ "\$\{NB:-0\}" -gt (\d+) \][\s\S]{0,40}?\[ "\$\{NBYTES:-0\}" -gt (\d+) \]/.exec(src);
  ok('round_check 备份上限 = 3 份 / 1288490188 B（1.2GiB），超限 BAD+1 判红',
    !!policy && policy[1] === '3' && policy[2] === '1288490188' && /BACKUP_POLICY=RED[\s\S]{0,60}?BAD=\$\(\(BAD\+1\)\)/.test(src),
    policy ? policy.slice(1).join(' / ') : '未匹配到阈值比较');
  ok('反例：把上限改成 8 份，判据必须变红',
    (/\[ "\$\{NB:-0\}" -gt (\d+) \]/.exec(src.replace('-gt 3', '-gt 8')) || [])[1] === '8');
  ok('prune_backups.sh 拒删用户原始备份（backup_2026-09-*）且只删点名的那一份',
    /backup_2026-09/.test(read('prune_backups.sh')) && /refus|拒绝/.test(read('prune_backups.sh')));
}

// ---------- C. 重装脚本：mv 备份、md5 不齐就不打 OK ----------
{
  const src = read('install_pkg.sh');
  const a = analyze(src);
  ok('install_pkg 备份旧安装用 mv（不是 rm）', a.mvBackup && !a.rmAppDir);
  ok('install_pkg md5 三对照不齐时退出非零（不打 INSTALL_OK）', /INSTALL_MISMATCH/.test(src) && /exit 1/.test(src));
  ok('install_pkg 未把版本号写进脚本名/路径（包路径可覆盖）', /PJ_PKG:-/.test(src));
  // 它允许 rm，但只许删自己解包用的临时目录（$WORK），不许碰安装目录/备份
  const rmLines = linesWithRm(src);
  ok('install_pkg 的 rm 只针对自己的解包临时目录',
    rmLines.every((l) => /\$WORK|\$PAY|\$TMP/.test(l)), rmLines.join(' | ').slice(0, 140));
}

// ---------- D. 清理脚本：只碰自己的临时物，且保留份自动取最新 ----------
{
  const src = read('clean_tmp.sh');
  const a = analyze(src);
  ok('clean_tmp 不删 @appshare 下的用户备份', a.rmShareBackups.length === 0, a.rmShareBackups.join(' | ').slice(0, 120));
  ok('clean_tmp 不硬编码「保留哪一份」的时间戳', a.hardcodedTs.length === 0, a.hardcodedTs.join(' | ').slice(0, 120));
  ok('clean_tmp 缺省时自动取排序最后一份安装备份', /sort \| tail -1/.test(src));
  ok('clean_tmp 有明确的 keep 分支（不会把最新那份也删掉）', /keep \$d/.test(src));
  ok('clean_tmp 清理前后都打印占用（可核对是否真释放）', /=== 清理前 ===/.test(src) && /=== 清理后 ===/.test(src));
}

/** 对账是否把 media 目录纳入（旧口径只扫 photos，导致 390MB 孤儿看不见） */
function reconScansMedia(src) {
  return /media:\s*path\.join\(DATA, 'media'\)/.test(src) && /walk\(d, disk\)|Object\.values\(DIRS\)/.test(src);
}
/** 清理路径是否「现找」：必须用 find "$DATA" -type f -name 定位文件，
 *  且真正删除的是 find 结果（`for p in $hit; do rm -f "$p"`），
 *  而不是 `rm -f "$DATA/<写死的目录>/..."`。P2-22 就是写死目录删了个空壳。 */
function ufLocatesByFind(src) {
  const finds = /hit=\$\(find "\$DATA" -type f -name "\$fn"/.test(src);
  const deletesFound = /for p in \$hit; do rm -f "\$p"/.test(src);
  const hardcodedDelete = /rm -f "\$DATA\/[A-Za-z_\/]*"\$fn/.test(src);
  return finds && deletesFound && !hardcodedDelete;
}
/** 收尾零残留断言：photos/ 全量清单（路径+大小）开跑前后各存一份并 diff。 */
function ufSnapDiffs(src) {
  return /find "\$DATA\/photos" -type f -printf '%P %s\\n'/.test(src) &&
    /snap_before\.txt/.test(src) && /snap_after\.txt/.test(src) &&
    /diff -q .*snap_before/.test(src) && /RESIDUE=0/.test(src);
}
/** 删备份脚本是否保护用户 2026-09 原始备份（必须带 backup_ 前缀的通配：
 *  2026-09-23 真机事故就是这里少了前缀，保护分支被跳过、当场删掉用户备份） */
function pruneProtectsUserBackups(src) {
  return /backup_2026-09-\*\)/.test(src) && /exit 3/.test(src);
}
function linesWithRm(src) {
  return src.split('\n').filter((l) => /^\s*rm\s+-rf/.test(l));
}
/** 备份行数必须从 data.json 的 `tables` 层数：
 *  2026-12-09 现场第一版在顶层 `sum(len(v) for v in d.values())`，160 行的备份打印 rows=0 ——
 *  又一列「看起来像证据、其实数错了」的数字。 */
function backupRowsLayered(src) {
  return /d\.get\("tables"\)/.test(src) && /rows=/.test(src) && /data\.json/.test(src);
}

// ---------- E. 统计脚本只读、对账脚本必须把 media 也数进去 ----------
{
  const src = read('counts.sh');
  ok('counts 是只读的（不含 rm）', linesWithRm(src).length === 0);
  ok('counts 的 push_log 按 created_at 排（UUID 主键没有时间意义）', /ORDER BY created_at DESC/.test(src));
  // 列名跟库对齐（不是猜的 kind/title）：猜错会直接 SQL 报错，脚本当场跑不起来
  ok('counts 的 push_log 列名与库一致（push_type / status / created_at / channel）',
    /push_type/.test(src) && /created_at/.test(src) && /channel/.test(src));

  const recon = read('recon.js');
  ok('recon 扫 photos 与 media 两个目录', reconScansMedia(recon), 'media 没进清单 = 孤儿看不见');
  ok('recon 输出 ORPHAN_BYTES（不能只报个数，要能看出占多少盘）', /ORPHAN_BYTES/.test(recon));
}

// ---------- F. 删备份脚本：必须点名、必须拒绝用户原始备份 ----------
{
  const src = read('prune_backups.sh');
  const a = analyze(src);
  ok('prune_backups 必须要求显式传目录名（没传就退 2）', /\$1/.test(src) && /exit 2/.test(src));
  ok('prune_backups 一次只删一个名字（脚本里没有批量循环）', !/\bfor\s+\w+\s+in\b/.test(src));
  ok('prune_backups 对 2026-09 用户原始备份硬拒绝（带 backup_ 前缀的通配）', pruneProtectsUserBackups(src));
  ok('prune_backups 打印删前/删后（能核对到底删了什么）', /=== 删前 ===/.test(src) && /=== 删后 ===/.test(src));
  ok('prune_backups 不含写死的保留时间戳 case 分支', a.hardcodedTs.length === 0, a.hardcodedTs.join(' | ').slice(0, 120));
}

// ---------- F2. 用户反馈实测脚本：清理路径必须现找、收尾必须证明零残留 ----------
// 🔴 P2-22 现场：uf_check.sh v1 把日记插图的落点写死成 data/diary_images/（真实落点是
//    data/photos/diary/），删了个空目录就打印「干净」—— 6 个孤儿静默留在盘上，连续 3 轮
//    巡检没发现。脚本还只活在 NAS 上（仓库没有），等于既没人审、clone 的人也拿不到。
//    这里钉四条：① 入库且标明仓库是真源；② 清理路径用 find 现找，不许写死单一目录；
//    ③ 收尾拿 photos/ 全量清单与开跑前逐字节比对；④ 有残留/失败必须非零退出。
{
  const src = read('uf_check.sh');
  const a = analyze(src);
  ok('uf_check 标明仓库是真源（设备上的副本由它上传，不在设备上私改）',
    /真源在仓库/.test(src) && /tools\/device\/uf_check\.sh/.test(src));
  ok('uf_check 清理路径用 find 现找（不写死单一落点目录）', ufLocatesByFind(src));
  ok('uf_check 收尾拿 photos/ 全量清单与开跑前逐字节比对', ufSnapDiffs(src));
  ok('uf_check 有失败/残留即非零退出（不许静默打 ALL PASS）',
    /\[ "\$FAIL" -ne 0 \]/.test(src) && /== FAILED ==/.test(src) && /exit 1/.test(src));
  ok('uf_check 不写死 pregnancy_id（可由 PJ_PID 覆盖）', /PID=\$\{PJ_PID:-/.test(src));
  ok('uf_check 不删 @appshare 下的用户备份', a.rmShareBackups.length === 0, a.rmShareBackups.join(' | ').slice(0, 120));
}

// ---------- F3. 两个「只读验收」脚本各写一份备份：不许，且恢复脚本必须默认复用 ----------
// 🔴 L-113 现场（2026-12-12 17:20 轮）：export_check.sh 第 4 节 POST /backup 造 1 份，
//    restore41.sh 第 1 步「新建备份」再造 1 份 —— 备份从 2 份顶到 4 份 / 256,243,480 B，
//    round_check 当场 BACKUP_POLICY=RED，df 从 76% 掉到 79%。两个脚本都只活在 NAS 上，
//    仓库里没有，所以这条规则当时无处可挂。现在钉四件事：
//    ① 两个脚本都入库且标明仓库是真源；② 恢复脚本默认复用 30 分钟内最新备份（不再无条件新建）；
//    ③ export_check 的 POST /backup 可关（PJ_BACKUP=0），且关掉时要明说「未新建」；
//    ④ 回收备份只归 prune_backups.sh，这两个脚本不许自己删。
const bkReuseDefault = (src) =>
  /PJ_REUSE_BACKUP:-1/.test(src) && /PJ_BK_MAX_AGE:-0/.test(src) &&
  /\[ "\$MAX_AGE" = "0" \]/.test(src) && /NEWBK=\$LATEST/.test(src);
const bkOptionalExport = (src) =>
  /PJ_BACKUP:-1/.test(src) && /\[ "\$\{PJ_BACKUP:-1\}" = "1" \]/.test(src) && /SKIP/.test(src);
{
  const r = read('restore41.sh');
  const e = read('export_check.sh');
  ok('restore41 标明仓库是真源（设备上的副本由它上传）',
    /真源在仓库/.test(r) && /tools\/device\/restore41\.sh/.test(r));
  ok('export_check 标明仓库是真源（设备上的副本由它上传）',
    /真源在仓库/.test(e) && /tools\/device\/export_check\.sh/.test(e));
  ok('restore41 恢复码只从环境或 600 权限的 .pjsecret 读，缺失即非零退出（fail-closed）',
    /\. \/vol1\/1000\/\.pjsecret/.test(r) && /ABORT: RESTORE_CODE/.test(r) && /exit 2/.test(r));
  ok('restore41 默认复用最新一份备份（不再无条件 POST /backup，否则每轮 +1 份吃满上限）', bkReuseDefault(r));
  ok('restore41 一旦真的新建备份，必须把路径打出来供调用方按策略回收', /echo "NEWBK=/.test(r));
  ok('restore41 自己不删备份（回收只归 prune_backups.sh）', !/rm\s+-rf/.test(r) && !/rm\s+-[a-z]*\s*"\$BKDIR/.test(r));
  ok('restore41 收尾打印备份份数/总量（超限当场可见，不必等 round_check）',
    /备份份数=\$NB/.test(r) && /1288490188/.test(r));
  ok('export_check 的 POST /backup 可关（PJ_BACKUP=0），避免与恢复脚本同轮双写', bkOptionalExport(e));
  ok('export_check 关掉备份时必须明说「未新建」，不许静默跳过', /未新建备份/.test(e));
  // 🔴 2026-12-24 多角度真机测试：CSV 期望字节写死 1145，真机 5 条记录导出 1748B 被判 FAIL（假红）。
  ok('export_check 的 CSV 校验不写死字节数（BOM + 表头结构校验），数据增长不算失败',
    !/probe csv[^\n]*\s1145\s*$/m.test(e) && /csv 结构校验/.test(e) && /xef\\xbb\\xbf/.test(e));
  ok('两个脚本都不写死 pregnancy_id（可由 PJ_PID 覆盖）',
    /PID=\$\{PJ_PID:-/.test(r) && /PID=\$\{PJ_PID:-/.test(e));
}

// ---------- F4. 宽屏目验脚本：期望项必须 9 项不含月子，且探针返回值必须按字符串解析 ----------
// 🔴 2026-12-12 踩坑：`_edge_dom.js` 的 probe() 返回的是页面里 JSON.stringify 出来的字符串本体，
//    上一版按 `p.text` 取值 → 永远 undefined → 一律 DESK_FAIL。这条若不钉，宽屏目验等于恒红或恒绿。
function parseExpect(src) {
  const seg = /const EXPECT = \[([^\]]*)\]/.exec(src);
  if (!seg) return null;
  return seg[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean);
}
{
  const d = read('desk_nav_check.js');
  const expect = parseExpect(d);
  ok('desk_nav_check 期望侧边栏 = 9 项且不含「月子」',
    !!expect && expect.length === 9 && !expect.includes('月子'),
    expect ? `${expect.length} 项: ${expect.join('/')}` : '未解析到 EXPECT');
  ok('desk_nav_check 首页月子入口卡片仍要验（撤导航不许把入口一起撤）',
    /pp-entry-card/.test(d) && /postpartum/.test(d));
  ok('desk_nav_check 月子页要求侧边栏 active=0（月子不是导航项）', /nav-item\.active/.test(d) && /pp\.active === 0/.test(d));
  ok('desk_nav_check 按字符串解析探针回包（probe 返回的是 JSON 字符串，不是 {text}）',
    /typeof raw === 'string'/.test(d));
  ok('desk_nav_check 有红即非零退出，不许恒打印 DESK_PASS',
    /DESK_FAIL/.test(d) && /process\.exit\(fail \? 1 : 0\)/.test(d));
}

// ---------- G. 反例：把规则改坏，检测必须变红 ----------
{
  const base = read('round_check.sh');
  const badGrep = base.replace(/grep -a -c -F '\[ERROR\]'/g, "grep -a -c '[ERROR]'");
  ok('[反例] 去掉 -F 后判红', analyze(badGrep).logGrepBad.length > 0);

  const badSecret = base + "\nSSH_PASSWORD=hunter2\n";
  ok('[反例] 夹带密码后判红', analyze(badSecret).secret.length > 0);

  const badCode = base + '\ncurl -d \'{"restore_code":"1234"}\'\n';
  ok('[反例] 夹带恢复码后判红', analyze(badCode).restoreCode.length > 0);

  const clean = read('clean_tmp.sh');
  const badClean = clean.replace(/\*"\$KEEP"\) echo "keep \$d" ;;/,
    '*20261209-1035) echo "keep $d" ;;');
  ok('[反例] 清理脚本写死保留时间戳后判红', analyze(badClean).hardcodedTs.length > 0);

  const badRm = read('install_pkg.sh').replace(/mv "\$APP\/\$d" "\$BK\/"/, 'rm -rf "$APP/$d"');
  ok('[反例] 备份改成 rm 后判红', analyze(badRm).mvBackup === false);

  // 家目录路径的检测也要有反例，否则这条规则可能恒绿（拼字符串，避免本文件自己带字面量）
  const badHome = base + '\ncp x ' + ['C:', 'Users', 'bob', '.ssh'].join('\\') + '\n';
  ok('[反例] 写死某人家的家目录后判红', analyze(badHome).localPath.length > 0);

  // 只读统计脚本里夹删除（counts29.sh 的现场）
  const badCounts = read('counts.sh') + '\nrm -rf /vol1/@appshare/pregnancyjournal/backups/backup_2026-12-09T07-00-44\n';
  ok('[反例] 只读统计脚本夹 rm -rf 后判红', linesWithRm(badCounts).length > 0);

  // 对账脚本退回「只扫 photos」的旧口径
  const badRecon = read('recon.js').replace(/media:\s*path\.join\(DATA, 'media'\)/, "media: path.join(DATA, 'photos')");
  ok('[反例] 对账脚本不扫 media 后判红', !reconScansMedia(badRecon));

  // 删备份脚本去掉「拒绝用户原始备份」—— 反例直接用**事故现场**那种写法：
  // 保护分支里少了 `backup_` 前缀，真实传参是带前缀的名字，于是永远不匹配
  const badPrune = read('prune_backups.sh').replace(/backup_2026-09-\*\)/, '2026-09-23T04-18-40|2026-09-23T05-47-38)');
  ok('[反例] 删备份保护丢掉 backup_ 前缀（2026-09-23 事故写法）后判红', !pruneProtectsUserBackups(badPrune));

  // 磁盘红线退回「靠 bc」的旧写法（NAS 上没有 bc ⇒ 恒不判红）
  const badDisk = base.replace(/AVAIL_KB=\$\(df -P \/vol1 \| awk 'NR==2\{print \$4\}'\)/,
    'AVAIL_G=$(df -P /vol1 | awk \'NR==2{printf "%.1f", $4/1048576}\')\nAVAIL_KB=$(echo "$AVAIL_G < 3" | bc 2>/dev/null || echo 0)');
  ok('[反例] 磁盘判红依赖 bc 后判红', /\|\s*bc\b/.test(badDisk));

  // 对账从每轮巡检里消失（390MB 孤儿会重新隐身）
  const badLoop = base.replace(/recon\.js/g, 'recon_off.sh');
  ok('[反例] 巡检不再跑 recon 后判红', !/recon\.js/.test(badLoop));

  // 备份行数退回「数顶层」的写法（160 行会打印 rows=0）
  const badRows = base.replace(/d\.get\("tables"\)/g, 'd');
  ok('[反例] 备份行数不从 tables 层数后判红', !backupRowsLayered(badRows));

  // 反馈实测脚本退回 P2-22 写法：删写死目录（真落点没删），还照样报干净
  const uf = read('uf_check.sh');
  const badUfFind = uf.replace(
    /hit=\$\(find "\$DATA" -type f -name "\$fn" 2>\/dev\/null\)/,
    'hit="$DATA/diary_images/$fn"');
  ok('[反例] 清理路径写死 data/diary_images/（P2-22 事故写法）后判红', !ufLocatesByFind(badUfFind));

  const badUfResidue = uf.replace(/if diff -q /, 'if true ');
  ok('[反例] 收尾不比清单、无条件报 RESIDUE=0 后判红', !ufSnapDiffs(badUfResidue));

  // 恢复脚本退回「无条件新建备份」（L-113 事故写法）
  const badReuse = read('restore41.sh').replace(/PJ_REUSE_BACKUP:-1/, 'PJ_REUSE_BACKUP:-0');
  ok('[反例] restore41 关掉默认复用（退回每轮新建备份）后判红', !bkReuseDefault(badReuse));

  // 导出脚本退回「每次都 POST /backup」
  const badExport = read('export_check.sh').replace(/\[ "\$\{PJ_BACKUP:-1\}" = "1" \]/, 'true');
  ok('[反例] export_check 去掉 PJ_BACKUP 开关后判红', !bkOptionalExport(badExport));

  // 宽屏目验把「月子」塞回侧边栏期望
  const badDesk = read('desk_nav_check.js').replace(/const EXPECT = \[/, "const EXPECT = ['月子', ");
  ok('[反例] desk_nav_check 期望里加回月子后判红',
    (parseExpect(badDesk) || []).length !== 9 || (parseExpect(badDesk) || []).includes('月子'));
  const badDeskParse = read('desk_nav_check.js').replace(/typeof raw === 'string'/, 'false');
  ok('[反例] desk_nav_check 不按字符串解析回包（p.text 恒 undefined）后判红',
    !/typeof raw === 'string'/.test(badDeskParse));
}

// =====================================================================
// E 段：宽度扫描脚本的页面清单必须与前端路由表一致（否则「14 页全绿」是假的）
//   2026-12-09 22:40 现场：width_scan.js 里 8 条 hash 是 #/records、#/statistics、
//   #/diaries、#/checklists、#/exercise、#/weekly、#/medication、#/contractions、
//   #/fetal-movements —— 前端兜底路由 `/:pathMatch(.*)*` 把它们全部 redirect 回首页，
//   于是每次都在量「同一张首页」，还打印 14 行 ✅。覆盖度虚高，结论不可信。
//   两条防线：① 静态：清单里的 hash 必须能在 router/index.ts 找到；② 运行时：
//   width_scan.js 自己必须在量之前证明「真的落地了」（hash 未变 + 该页根类名存在）。
// =====================================================================
{
  const scan = fs.readFileSync(path.join(DEV_DIR, 'width_scan.js'), 'utf8');
  const routerSrc = fs.readFileSync(
    path.join(REPO, 'frontend', 'src', 'router', 'index.ts'), 'utf8'
  );
  const norm = (p) => p.replace(/^#/, '').replace(/^\//, '').replace(/\/$/, '');
  const normRouterPath = (p) => p.replace(/^\//, '').replace(/\/$/, '');

  const ROUTES = new Set();
  for (const m of routerSrc.matchAll(/path:\s*'([^']+)'/g)) ROUTES.add(normRouterPath(m[1]));

  function parsePages(src) {
    const seg = /const PAGES = \[([\s\S]*?)\n\];/.exec(src);
    if (!seg) return [];
    return [...seg[1].matchAll(/\[\s*'([^']*)'\s*,\s*'([^']*)'\s*(?:,\s*'([^']*)'\s*)?\]/g)]
      .map((m) => ({ name: m[1], hash: m[2], root: m[3] || '' }));
  }

  const pages = parsePages(scan);
  ok('width_scan 页面清单可解析（≥10 页）', pages.length >= 10, `解析到 ${pages.length} 条`);
  const badHash = pages.filter((p) => !ROUTES.has(norm(p.hash)));
  ok('width_scan 每个页面的 hash 都是 router/index.ts 里的真路由',
    badHash.length === 0, badHash.map((p) => p.name + '=' + p.hash).join(' | ').slice(0, 160));
  const noRoot = pages.filter((p) => !p.root);
  ok('width_scan 每条都声明了该页唯一根类名（用来证明真的落地）',
    noRoot.length === 0, noRoot.map((p) => p.name).join(' | '));
  const dupHash = pages.filter((p, i) => pages.findIndex((q) => q.hash === p.hash) !== i);
  ok('width_scan 页面 hash 不重复（重复 = 同一页量多次）',
    dupHash.length === 0, dupHash.map((p) => p.name + '=' + p.hash).join(' | '));

  // 根类名必须真的存在于某个视图文件里，否则「落地校验」会永远失败/或形同虚设
  const viewsSrc = fs.readdirSync(path.join(REPO, 'frontend', 'src', 'views'))
    .filter((f) => f.endsWith('.vue'))
    .map((f) => fs.readFileSync(path.join(REPO, 'frontend', 'src', 'views', f), 'utf8'))
    .join('\n');
  const ghostRoot = pages.filter((p) => p.root && !viewsSrc.includes(`class="${p.root}"`));
  ok('width_scan 声明的根类名都能在视图源码里找到',
    ghostRoot.length === 0, ghostRoot.map((p) => p.name + '=' + p.root).join(' | '));

  const hasLandingGuard = (src) => /location\.hash/.test(src) &&
    /landed\.hash !== hash/.test(src) && /!landed\.root/.test(src);
  ok('width_scan 量之前先校验「真的落地了」（hash 未变 + 根类名在）', hasLandingGuard(scan));

  // —— 反例 ——
  const withBadHash = scan.replace("['记录', '#/record', 'record-view']", "['记录', '#/records', 'record-view']");
  ok('[反例] 把记录页 hash 写回 #/records（兜底回首页）后判红',
    withBadHash !== scan && parsePages(withBadHash).some((p) => !ROUTES.has(norm(p.hash))));
  const withNoRoot = scan.replace("['记录', '#/record', 'record-view']", "['记录', '#/record']");
  ok('[反例] 去掉根类名后判红', withNoRoot !== scan && parsePages(withNoRoot).some((p) => !p.root));
  const noGuard = scan.replace('if (!landed.root || landed.hash !== hash) {', 'if (false) {');
  ok('[反例] 把落错页校验关掉后判红', noGuard !== scan && !hasLandingGuard(noGuard));
}

// =====================================================================
// F 段：第二份逐页脚本（text_clip_scan）也栽在假 hash 上 —— 清单 + 落地 + 裁切判据
//   2026-12-10 00:40 现场（F1/F2）：14 条清单里 9 条是 #/records、#/statistics…
//   兜底路由把它们全送回首页，56 组合里 40 条「CLIP」都是首页同一个 div.countdown-card。
//   而那条 CLIP 本身也是假的：三个 .orb 圆点 position:absolute 把 scrollWidth 撑到 526 vs 484。
//   所以这里同时守三件事：① 清单必须对上真实路由（并带根类名）；② 量之前必须证明落地；
//   ③ 判据必须排除绝对定位装饰子节点探出的宽度，且只认「自己装文字」的容器。
// =====================================================================
{
  const clipSrc = fs.readFileSync(path.join(DEV_DIR, 'text_clip_scan.js'), 'utf8');
  const routerSrc = fs.readFileSync(
    path.join(REPO, 'frontend', 'src', 'router', 'index.ts'), 'utf8'
  );
  const norm = (p) => p.replace(/^#/, '').replace(/^\//, '').replace(/\/$/, '');
  const normRouterPath = (p) => p.replace(/^\//, '').replace(/\/$/, '');
  const ROUTES = new Set();
  for (const m of routerSrc.matchAll(/path:\s*'([^']+)'/g)) ROUTES.add(normRouterPath(m[1]));

  const parsePages = (src) => {
    const seg = /const PAGES = \[([\s\S]*?)\n\];/.exec(src);
    if (!seg) return [];
    return [...seg[1].matchAll(/\[\s*'([^']*)'\s*,\s*'([^']*)'\s*(?:,\s*'([^']*)'\s*)?\]/g)]
      .map((m) => ({ name: m[1], hash: m[2], root: m[3] || '' }));
  };

  const pages = parsePages(clipSrc);
  ok('text_clip_scan 页面清单可解析（≥10 页）', pages.length >= 10, `解析到 ${pages.length} 条`);
  const badHash = pages.filter((p) => !ROUTES.has(norm(p.hash)));
  ok('text_clip_scan 每个 hash 都是 router/index.ts 里的真路由',
    badHash.length === 0, badHash.map((p) => p.name + '=' + p.hash).join(' | ').slice(0, 160));
  const noRoot = pages.filter((p) => !p.root);
  ok('text_clip_scan 每条都声明了该页唯一根类名', noRoot.length === 0, noRoot.map((p) => p.name).join(' | '));
  const dupHash = pages.filter((p, i) => pages.findIndex((q) => q.hash === p.hash) !== i);
  ok('text_clip_scan 页面 hash 不重复', dupHash.length === 0, dupHash.map((p) => p.name).join(' | '));
  const viewsSrc = fs.readdirSync(path.join(REPO, 'frontend', 'src', 'views'))
    .filter((f) => f.endsWith('.vue'))
    .map((f) => fs.readFileSync(path.join(REPO, 'frontend', 'src', 'views', f), 'utf8'))
    .join('\n');
  const ghostRoot = pages.filter((p) => p.root && !viewsSrc.includes(`class="${p.root}"`));
  ok('text_clip_scan 声明的根类名都能在视图源码里找到',
    ghostRoot.length === 0, ghostRoot.map((p) => p.name + '=' + p.root).join(' | '));

  const hasLandingGuard = (src) => /location\.hash/.test(src) &&
    /landed\.hash !== hash/.test(src) && /!landed\.root/.test(src);
  ok('text_clip_scan 量之前先校验「真的落地了」', hasLandingGuard(clipSrc));

  const excludesDecor = (src) => /if \(absOver > 2 && over <= absOver \+ 4\) continue;/.test(src) &&
    /dp !== 'absolute'/.test(src);
  ok('text_clip_scan 裁切判据排除 absolute/fixed 装饰子节点探出的宽度', excludesDecor(clipSrc));
  const ownTextOnly = (src) => /hasOwnText/.test(src);
  ok('text_clip_scan 只认「自己直接装文字」的容器（不靠父容器重复报）', ownTextOnly(clipSrc));

  // —— 反例 ——
  const withBadHash = clipSrc.replace("['记录', '#/record', 'record-view']", "['记录', '#/records', 'record-view']");
  ok('[反例] text_clip_scan 把记录页写回 #/records 后判红',
    withBadHash !== clipSrc && parsePages(withBadHash).some((p) => !ROUTES.has(norm(p.hash))));
  const noDecorSkip = clipSrc.replace("if (absOver > 2 && over <= absOver + 4) continue;", '');
  ok('[反例] 去掉装饰子节点排除后判红', noDecorSkip !== clipSrc && !excludesDecor(noDecorSkip));
  const noGuard = clipSrc.replace('if (!landed.root || landed.hash !== hash) {', 'if (false) {');
  ok('[反例] 关掉落错页校验后判红', noGuard !== clipSrc && !hasLandingGuard(noGuard));
}

// =====================================================================
// G 段：recon 必须数「检查单 ↔ 产检」外键（F5，2026-12-10）
//   真机上 checkup_report.checkup_id 指向排期条目 id（/checkups/cs_001/reports 实测如此）。
//   排期删条目 / 改 id 之后检查单会静默失联：文件还在、库行还在，只是永远点不开 ——
//   而只按文件引用做的对账仍然报 ORPHAN_FILES=0。所以必须单独一行数悬空外键。
// =====================================================================
{
  const reconSrc = fs.readFileSync(path.join(DEV_DIR, 'recon.js'), 'utf8');
  const hasReportsRecon = (src) =>
    /DANGLING_REPORTS=\$\{danglingReports\.length\}/.test(src) &&
    /checkup_schedule\.json/.test(src) &&
    /SELECT id FROM custom_checkup/.test(src) &&
    /SELECT id FROM prenatal_checkup/.test(src) &&
    /checkup_id/.test(src);
  ok('recon 输出了 DANGLING_REPORTS 这一行', /DANGLING_REPORTS=\$\{danglingReports\.length\}/.test(reconSrc));
  ok('recon 把排期条目 id 也算作合法归属（真机上报告挂在 cs_00X 上）',
    /checkup_schedule\.json/.test(reconSrc));
  ok('recon 同时认 prenatal_checkup / custom_checkup 的 id',
    /SELECT id FROM custom_checkup/.test(reconSrc) && /SELECT id FROM prenatal_checkup/.test(reconSrc));
  ok('recon 逐条打印悬空的检查单（不是只给一个总数）', /danglingReports\.forEach/.test(reconSrc));
  ok('recon 检查单外键对账口径完整（本段判据自检）', hasReportsRecon(reconSrc));

  // —— 反例 ——
  const noLine = reconSrc.replace('console.log(`DANGLING_REPORTS=${danglingReports.length}`);', '');
  ok('[反例] 删掉 DANGLING_REPORTS 输出行后判红',
    noLine !== reconSrc && !hasReportsRecon(noLine));
  const onlyPrenatal = reconSrc.replace("  for (const r of q('SELECT id FROM custom_checkup')) knownCheckupIds.add(r.id);", '');
  ok('[反例] 不认 custom_checkup id 后判红',
    onlyPrenatal !== reconSrc && !hasReportsRecon(onlyPrenatal));
  const noSchedule = reconSrc.replace(/checkup_schedule\.json/g, 'schedule.json');
  ok('[反例] 不读排期表（只认库内 id）后判红',
    noSchedule !== reconSrc && !hasReportsRecon(noSchedule));
}

// =====================================================================
// H 段：存量归并脚本的两条硬纪律（2026-12-10，媒体去重上线当天）
//   ① 备份名必须用**服务器本地时间**：`toISOString()` 是 UTC，真机上跑出的是比本地
//      早 8 小时的名字（现场：本地 14:38 归并，文件名写成 063839），事后对不上时间线，
//      也容易和别的 bak 撞名分不清先后。
//   ② 应用在跑就必须拒绝执行：服务端是 sql.js 内存库 + 定时落盘，改完的 .db 会被
//      下一次落盘整份覆盖 —— 归并看起来"成功"，重启后副本又回来了。
// =====================================================================
{
  const mergeSrc = fs.readFileSync(path.join(DEV_DIR, 'merge_dup_media.js'), 'utf8');

  const bakLocalTime = (src) => /const ts = `\$\{d\.getFullYear\(\)\}/.test(src) &&
    /\.bak-\$\{ts\}/.test(src) && !/toISOString\(\)/.test(src);
  ok('归并脚本的 db.bak 名用本地时间（不用 toISOString 的 UTC）', bakLocalTime(mergeSrc));

  const refuseWhileRunning = (src) => /app\.pid/.test(src) && /\/proc\//.test(src) && /process\.exit\(2\)/.test(src);
  ok('归并脚本在应用运行时拒绝执行（读 app.pid + /proc 判活后 exit 2）', refuseWhileRunning(mergeSrc));

  const dryRunDefault = (src) => /--apply/.test(src) && /DRY_RUN|dry-run|dryRun/i.test(src);
  ok('归并脚本默认 dry-run，必须显式 --apply 才动数据', dryRunDefault(mergeSrc));

  // 🔴 只按「不同路径」去重 + 不许删到基准文件自己（去重上线后多条记录共享一份文件是正常形态）
  const pathScopedDedup = (src) => /if \(d\.path === canonical\.path\) continue;/.test(src) &&
    /p\.dupPath === p\.canonical\.path/.test(src) &&
    /fs\.unlinkSync\(p\.dupPath\)/.test(src) &&
    /rowsToUpdate \+= p\.ids\.length/.test(src);
  ok('归并只按不同路径算重复（同路径共享的记录跳过）', pathScopedDedup(mergeSrc));

  // —— 反例 ——
  const utcBak = mergeSrc.replace(/const ts = `[^\n]*`;/,
    'const ts = new Date().toISOString().replace(/[-:T]/g, \'\').slice(0, 14);');
  ok('[反例] 备份名退回 UTC 后判红', utcBak !== mergeSrc && !bakLocalTime(utcBak));

  const noRunGuard = mergeSrc.replace(/app\.pid/g, 'app.pid.bak').replace(/\/proc\//g, '/procfs/');
  ok('[反例] 去掉「运行中拒绝执行」后判红', noRunGuard !== mergeSrc && !refuseWhileRunning(noRunGuard));

  const byRecordAgain = mergeSrc.replace(/        if \(d\.path === canonical\.path\) continue;[^\n]*\n/, '')
    .replace(/p\.dupPath === p\.canonical\.path/g, 'p.dupPath === p.dupPath');
  ok('[反例] 退回「按记录数算重复」后判红（会删掉唯一那份文件）',
    !pathScopedDedup(byRecordAgain));
}

console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
if (fail) console.log('🔴 设备巡检脚本有硬错误（见上）。');
else console.log('✅ 设备巡检脚本纪律：全绿');
process.exitCode = fail ? 1 : 0;
