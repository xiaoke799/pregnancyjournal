/**
 * 真实渲染验证（无头浏览器）
 *
 * 【为什么必须有它】
 * Vue 模板里引用不存在的变量，`vite build` 不报错、静态检查也未必抓得住 ——
 * 只有**真的把这个页面渲染一遍**才会暴露。
 * 2026-09-28 真实事故：相册页写成 `photos.length`（实际叫 allPhotos），
 * 构建、打包、解包验证全绿，用户装上才发现相册整页变成「这个页面出错了」。
 *
 * 做法：起真后端（tcp_shim 转 TCP）→ 用系统自带 Edge 无头模式逐个打开路由 →
 * 拿回渲染后的 DOM → 判断有没有被 App.vue 的错误边界接住。
 *
 * 判定依据（都来自项目自身的实现）：
 *   - 出现 `app-error-boundary` / `这个页面出错了` ⇒ 该页渲染崩溃（失败）
 *   - `#boot-splash` 还在                        ⇒ Vue 根本没挂载成功（失败）
 *   - 其余                                       ⇒ 通过
 *
 * 用法：node tools/verify/verify_render.js
 */
const { spawn } = require('child_process');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findEdge, openSession } = require('./_edge_dom');

const NODE_DIR = path.resolve(__dirname, '../../app/server/node');
const SHIM = path.resolve(__dirname, 'tcp_shim.js');
const UI = path.resolve(__dirname, '../../app/ui');
const PORT = 38521;
const PREFIX = '/app/pregnancyjournal';

const EDGE = findEdge();

// 需要逐个验证的路由（与 frontend/src/router/index.ts 保持一致）
const ROUTES = [
  ['/', '首页'],
  ['/record', '记录'],
  ['/album', '相册'],
  ['/diary', '日记'],
  ['/checkup-schedule', '产检'],
  ['/diet', '饮食'],
  ['/checklist', '清单'],
  ['/stats', '统计'],
  ['/exercise-guide', '运动指南'],
  ['/weekly-detail', '本周变化'],
  ['/dose-plan', '用药/补充'],
  ['/settings', '设置'],
  ['/contraction-timer', '宫缩计时'],
  ['/fetal-movement-counter', '胎动计数'],
  // ⚠️ /setup 已于 2026-10-15 删除（孤儿路由，功能由设置页承担），不再纳入渲染核查
];

/**
 * 往测试库里放一条孕期档案 —— **必须做，否则验证会假绿**。
 *
 * 很多页面（相册、统计、记录…）在没有档案时会直接 return，
 * 从而绕过真正要验证的渲染分支。2026-09-28 那个相册 bug 就是这么被漏掉的：
 * `loadPhotos()` 里 `if (!currentPregnancy) return` 在前，
 * 没档案时 `loading` 永远是 false，出问题的那个三元分支根本没被执行到。
 */
async function seedTestData(dbPath) {
  const initSqlJs = require(path.join(NODE_DIR, 'node_modules/sql.js'));
  const SQL = await initSqlJs();

  // ⚠️ 用**全新的空库 + 产品自己的建表语句**，而不是复制那个老的开发库。
  //    老开发库里残留着早已废弃的列（例如 contraction_session.alert_triggered，
  //    NOT NULL 且无默认值，而现在的代码根本不写它），会让「宫缩计时」在建会话时
  //    违反约束而崩 —— 那是**老库兼容性**问题，不该混进「前端渲染」的验证里，
  //    否则本脚本会背着一个永远红的项目，真正的渲染问题反而被淹没。
  const d = new SQL.Database();
  const dbSrc = fs.readFileSync(path.join(NODE_DIR, 'db.js'), 'utf8');
  const schemaBlock = (dbSrc.match(/const SCHEMA = `([\s\S]*?)`;/) || [])[1] || '';
  let created = 0;
  for (const stmt of schemaBlock.split(';').map((s) => s.trim())) {
    if (!/^CREATE TABLE/i.test(stmt)) continue;   // 跳过 PRAGMA 等
    try { d.run(stmt); created++; } catch (e) { /* 单个失败不影响其它表 */ }
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  try {
    if (created === 0) throw new Error('未能从 db.js 解析出建表语句');
    d.run(
      `INSERT OR REPLACE INTO pregnancy
       (id, last_period_date, conception_date, due_date, is_active, baby_name, created_at, updated_at)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?)`,
      ['e2e-render-0001', '2026-01-01', '2026-01-15', '2026-10-08', '渲染验证', now, now]
    );
    fs.writeFileSync(dbPath, Buffer.from(d.export()));
    return true;
  } catch (e) {
    console.log(`⚠️ 写入测试档案失败（页面可能走"无档案"分支）: ${e.message}`);
    return false;
  }
}

const tmpData = path.join(os.tmpdir(), 'pj_render_' + Date.now());
fs.mkdirSync(tmpData, { recursive: true });
const testDbPath = path.join(tmpData, 'pregnancyjournal.db');
// 刻意不复制 data/pregnancy-journal.db：那是长期使用的开发库，带着早已废弃的表结构，
// 会引入与本脚本无关的干扰（详见 seedTestData 的说明）。这里由 seedTestData 建全新库。

let child = null;

/** 起服务（⚠️ 必须在 seedTestData 之后：服务启动时就把库读进内存了） */
function startServer() {
  child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR,
    env: {
      ...process.env,
      PJ_TCP_PORT: String(PORT),
      APP_MODE: 'dev',                 // dev 模式允许 fallback 用户，避免 401 干扰判断
      STORAGE_DIR: tmpData,
      DATABASE_PATH: testDbPath,
      STATIC_DIR: UI,
      ASSETS_DIR: path.join(NODE_DIR, 'data'),
      TRIM_APPDEST: NODE_DIR,
      TRIM_PKGVAR: tmpData,
      PJ_BACKFILL_DELAY_MS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
}

function waitPort(port, timeoutMs = 60000) {
  return new Promise((resolve) => {
    const start = Date.now();
    const tick = () => {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => {
        s.destroy();
        if (Date.now() - start > timeoutMs) resolve(false);
        else setTimeout(tick, 50);
      });
    };
    tick();
  });
}

// ⚠️ 取 DOM 走 _edge_dom（CDP），不用 `--dump-dom`。
//    2026-12-08 Edge 159 更新后启动器会分离浏览器进程、不继承 stdout，
//    `--dump-dom` 从此静默返回空串（exit 0、stderr 空），本套件因此整页「拿不到 DOM」。
//    详见 tools/verify/_edge_dom.js 文件头。那条路只剩「假红」，不能再走。

(async () => {
  if (!EDGE) {
    console.log('⚠️ 找不到 Edge，跳过真实渲染验证');
    process.exit(0);
  }

  const seeded = await seedTestData(testDbPath);
  console.log(seeded ? '已放入测试孕期档案（让页面走完整的渲染分支）' : '未放入测试档案');

  startServer();
  const up = await waitPort(PORT);
  if (!up) {
    console.log('❌ 后端没起来，无法验证');
    child.kill('SIGKILL');
    process.exit(1);
  }
  let session = null;
  try {
    session = await openSession({ width: 420, height: 900, settleMs: 2500 });
  } catch (e) {
    console.log(`❌ 无头浏览器起不来（${e.message}），本轮判失败而不是判通过`);
    child.kill('SIGKILL');
    process.exit(1);
  }
  console.log(`后端就绪，浏览器 ${session.browserVersion}，开始逐个渲染 ${ROUTES.length} 个页面（每页约 3~5 秒）\n`);

  // ——— 护栏（两条，随本次修复一起加）———————————————————————
  // ① 本套件不得再用 `--dump-dom`：Edge 159 起启动器分离浏览器进程、不继承 stdout，
  //    那条路返回空串且 exit 0 —— 于是 14 个页面会齐刷刷「拿不到 DOM」，
  //    真缺陷被假红淹没。谁把它改回去，这里直接拦下。
  let guard = 0;
  const guardFail = [];
  const stripComments = (s) => s.replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const BAD_FLAG = '--dump' + '-dom';   // 拼起来写，免得这条护栏自己被自己命中
  if (stripComments(fs.readFileSync(__filename, 'utf8')).includes(BAD_FLAG)) {
    guardFail.push(`本套件又用回了 ${BAD_FLAG}（Edge 159 起拿不到 stdout）`);
  }
  guard++;

  // ② 取 DOM 通道必须等得到「延迟写入」的内容（记录页统计那种采样竞态就是栽在这）
  const markUrl = 'data:text/html,' + encodeURIComponent(
    '<!doctype html><html><body><div id="d">pending</div>' +
    '<script>setTimeout(function(){document.getElementById("d").textContent="settled";},600);</script>' +
    '</body></html>'
  );
  try {
    const html = await session.render(markUrl, { settleMs: 1200 });
    if (!/settled/.test(html)) guardFail.push('取 DOM 通道等不到延迟 600ms 写入的内容');
  } catch (e) {
    guardFail.push('取 DOM 通道异常：' + e.message);
  }
  guard++;

  // ③ 产检页操作栏：标题不许被四个按钮挤成两行（2026-12-09 真机 504px 实测踩到）
  //    换行只在 ≤480px 的媒体查询里开过，481~560 这段是裸的：标题被压到 ~50px、
  //    「产检列表」折成「产检列 / 表」。渲染能过（DOM 在、文字在），人眼一看就废。
  //    判据：基础样式允许整条换行 + 标题锁死单行；两者缺一即红。
  {
    const vue = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'CheckupScheduleView.vue'), 'utf8');
    const barNoWrap = (src) => {
      const seg = /\.action-bar\s*\{([^}]*)\}/.exec(src);
      return !!seg && /flex-wrap:\s*wrap/.test(seg[1]);
    };
    const titleNoWrap = (src) => {
      const seg = /\.action-bar-title\s*\{([^}]*)\}/.exec(src);
      return !!seg && /white-space:\s*nowrap/.test(seg[1]);
    };
    if (!barNoWrap(vue)) guardFail.push('产检页 .action-bar 基础样式没有 flex-wrap: wrap（窄屏会把标题压折）');
    if (!titleNoWrap(vue)) guardFail.push('产检页 .action-bar-title 没有 white-space: nowrap（标题会被挤成两行）');
    if (!(barNoWrap(vue.replace('flex-wrap: wrap; row-gap', 'row-gap')) === false)) {
      guardFail.push('反例失效：去掉 .action-bar 的 flex-wrap 后判据没变红');
    }
    if (!(titleNoWrap(vue.replace('white-space: nowrap; flex: 0 0 auto', 'flex: 0 0 auto')) === false)) {
      guardFail.push('反例失效：去掉 .action-bar-title 的 nowrap 后判据没变红');
    }
  }
  guard++;

  // ④ 设置页：长提示不许塞进 placeholder，窄输入框不许被挤到切字（2026-12-09 360px 实测撞到）
  //    两处都是「DOM 在、文字在、渲染不报错，但人眼看就是半个字」：
  //    ① 加签密钥的 placeholder 是整句「可留空；仅当机器人开启「签名校验」时需要填写」，
  //       Naive UI placeholder 是 nowrap，360px 下被切成「…开启「签名校验」」+ 半截引号；
  //    ② 恢复码输入框和「修改恢复码」按钮同一行，输入框 flex-shrink 到 71px，
  //       「输入恢复码」被切掉「码」。
  //    判据：placeholder 只能是短句（不含「仅当」这种条件从句，长说明另有 .secret-hint 承载）；
  //    恢复码输入框必须给 min-width（>=120px）挡住压缩。
  {
    const st = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'SettingsView.vue'), 'utf8');
    const LONG = "; 仅当机器人开启「签名校验」时需要填写";
    const longInPlaceholder = (src) => {
      const seg = /secretSet\s*\?\s*'([^']*)'\s*:\s*'([^']*)'/.exec(src);
      const raw = seg ? (seg[1] + seg[2]) : '';
      return /仅当|签名校验/.test(raw);
    };
    const hasSecretHint = (src) => /class="secret-hint"/.test(src) && /\.secret-hint\s*\{/.test(src);
    const restoreInputMinW = (src) => {
      const seg = /\.restore-code-input\s*\{([^}]*)\}/.exec(src);
      if (!seg) return false;
      const mm = /min-width:\s*(\d+)px/.exec(seg[1]);
      return !!mm && Number(mm[1]) >= 120 && /flex:\s*0\s*1\s*180px/.test(seg[1]);
    };
    if (longInPlaceholder(st)) guardFail.push('设置页把整句说明塞进了加签密钥 placeholder（360px 会切字）');
    if (!hasSecretHint(st)) guardFail.push('设置页缺 .secret-hint 承载「仅当…签名校验」这句长提示');
    if (!restoreInputMinW(st)) guardFail.push('恢复码输入框没有 min-width >=120px（窄屏会被按钮挤到切字）');
    // 反例必须真改到源码（找不到锚点就等于没验证），所以先确认锚点存在
    const A_OLD = ": '可留空'";
    if (!st.includes(A_OLD)) guardFail.push('反例锚点失效：找不到 `: \'可留空\'`，护栏④无法自证');
    else if (!longInPlaceholder(st.replace(A_OLD, A_OLD.slice(0, -1) + LONG + "'"))) {
      guardFail.push('反例失效：把长句塞回 placeholder 后判据没变红');
    }
    const B_OLD = 'min-width: 150px; ';
    if (!st.includes(B_OLD)) guardFail.push('反例锚点失效：找不到 `min-width: 150px;`，护栏④无法自证');
    else if (restoreInputMinW(st.replace(B_OLD, ''))) {
      guardFail.push('反例失效：去掉 min-width 后判据没变红');
    }
  }
  guard++;

  // ⑤ 设置页备份卡片：360px 下正文不许被「图标 + 右侧按钮」挤成一条竖缝
  //    （2026-12-09 360px 实测：正文列只剩 96px，「将恢复到 backup_2026-12-09T21-00-01」被折成一字一行）
  {
    const st = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'SettingsView.vue'), 'utf8');
    const cardWrap = (src) => {
      const seg = /\.backup-card\s*\{([^}]*)\}/.exec(src);
      return !!seg && /flex-wrap:\s*wrap/.test(seg[1]);
    };
    const bodyBasis = (src) => {
      const seg = /\.backup-card-body\s*\{([^}]*)\}/.exec(src);
      if (!seg) return false;
      const m = /flex:\s*(\d+)\s*(\d+)\s*(\d+)px/.exec(seg[1]);
      return !!m && Number(m[3]) >= 200 && Number(m[2]) === 0;   // 给下限 + 不许收缩
    };
    if (!cardWrap(st)) guardFail.push('设置页 .backup-card 基础样式没有 flex-wrap: wrap（窄屏正文会被挤成竖缝）');
    if (!bodyBasis(st)) guardFail.push('设置页 .backup-card-body 没有 240px 下限且可收缩（正文会被压到 96px）');
    const A = 'flex-wrap: wrap; row-gap: 12px;';
    if (!st.includes(A)) guardFail.push('反例锚点失效：找不到 .backup-card 的 wrap 声明，护栏⑤无法自证');
    else if (cardWrap(st.replace(A, 'row-gap: 12px;'))) guardFail.push('反例失效：去掉 .backup-card 的 wrap 后判据没变红');
    const B = 'flex: 1 0 240px;';
    if (!st.includes(B)) guardFail.push('反例锚点失效：找不到 .backup-card-body 的 flex: 1 0 240px，护栏⑤无法自证');
    else if (bodyBasis(st.replace(B, 'flex: 1 1 240px;'))) guardFail.push('反例失效：把 body 改成可收缩后判据没变红');
  }
  guard++;

  // ⑥ 首页「快捷添加提醒」：日期框与时间框不许在 flex 行里被压扁，也不许在 ≤768 挤成左边一窄条
  //    （2026-12-09 22:40 宽屏实测：≥769 时日期框被 shrink 到 75px、输入区只剩 35px，
  //      日期只显示「2026-」；≤768 时 130px 日期 + 110px 时间挤在 550px 的竖列里，右边整片空白）
  {
    const dv = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'DashboardView.vue'), 'utf8');
    // 不许再靠内联宽度（内联 width 压不住 flex shrink，也管不到窄屏）
    const inlineW = (src) => /style="width:\s*130px"/.test(src.slice(src.indexOf('quick-add-row') - 200));
    const dateFixed = (src) => {
      const seg = /\.quick-add-row\s+\.quick-date\s*\{([^}]*)\}/.exec(src);
      if (!seg) return false;
      return /flex:\s*0\s*0\s*130px/.test(seg[1]) && /width:\s*130px/.test(seg[1]);
    };
    const timeFixed = (src) => {
      const seg = /\.quick-add-row\s+\.quick-time\s*\{([^}]*)\}/.exec(src);
      return !!seg && /flex:\s*0\s*0\s*110px/.test(seg[1]);
    };
    const narrowGrid = (src) => {
      const i = src.indexOf('@media (max-width: 768px)');
      if (i < 0) return false;
      const seg = src.slice(i, i + 400);
      return /\.quick-add-row\s*\{[^}]*display:\s*grid/.test(seg) &&
        /grid-column:\s*1\s*\/\s*-1/.test(seg);
    };
    if (inlineW(dv)) guardFail.push('首页快捷提醒又用回了内联 style="width:130px"（flex 会把它压到 75px，日期显示成「2026-」）');
    if (!dateFixed(dv)) guardFail.push('首页 .quick-date 没有 flex: 0 0 130px + width: 130px（宽屏日期会被压扁）');
    if (!timeFixed(dv)) guardFail.push('首页 .quick-time 没有 flex: 0 0 110px（时间框会被压缩）');
    if (!narrowGrid(dv)) guardFail.push('首页快捷提醒在 ≤768 没有改成两列网格（窄屏会左边一窄条、右边全空）');
    const A = 'flex: 0 0 130px; width: 130px;';
    if (!dv.includes(A)) guardFail.push('反例锚点失效：找不到 .quick-date 的 flex 下限，护栏⑥无法自证');
    else if (dateFixed(dv.replace(A, 'width: 130px;'))) guardFail.push('反例失效：去掉 flex 基数后判据没变红');
    const B = 'display: grid; grid-template-columns: 1fr 1fr;';
    if (!dv.includes(B)) guardFail.push('反例锚点失效：找不到 ≤768 的 grid 声明，护栏⑥无法自证');
    else if (narrowGrid(dv.replace(B, 'display: flex; flex-direction: column;'))) {
      guardFail.push('反例失效：把 ≤768 改回竖排后判据没变红');
    }
  }
  guard++;

  // ⑦ 产检卡「状态 + 日期」口径：已完成的不许再喊逾期，日期框不许混当完成日期
  //    （2026-12-10 真机：绿底「✓ 已完成」的卡片同排写「预计 10/13 · 已过58天」；
  //      9-26 用户截图 0/15 已完成、日期框却已填 2026/09/25 —— 一个输入框同时当计划日与完成日）
  {
    const ck = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'CheckupScheduleView.vue'), 'utf8');
    const DONE_OPEN = 'v-if="item.is_completed" class="expected-date-tag is-done"';
    const EXP_ELSE = 'v-else-if="item.expected_date"';
    // 完成态分支必须排在「预计/倒计时」分支前面，且完成态里一个「已过」都不许有
    const doneFirstNoOverdue = (src) => {
      const iDone = src.indexOf(DONE_OPEN);
      const iExp = src.indexOf(EXP_ELSE);
      if (iDone < 0 || iExp < 0 || iExp < iDone) return false;
      return !/已过/.test(src.slice(iDone, iExp));
    };
    const planLabel = (src) => /class="date-label">计划</.test(src) && /\.date-field\s*\{/.test(src);
    const inputIsPlanOnly = (src) =>
      /:value="scheduleDates\[item\.id\] \|\| ''"/.test(src) &&
      !/:value="scheduleDates\[item\.id\] \|\| completionDateOf\(item\)"/.test(src);
    const noPadOnComplete = (src) => !/if \(!prevDate\) scheduleDates\.value\[item\.id\] = todayStr/.test(src);
    const actualFromRecord = (src) => {
      const seg = /\bfunction actualDateOf[\s\S]{0,320}/.exec(src);
      return !!seg && /completed_at/.test(seg[0]) && !/scheduleDates/.test(seg[0]);
    };
    if (!doneFirstNoOverdue(ck)) guardFail.push('产检卡完成态没有拦住倒计时（已完成仍显示「已过 N 天」）');
    if (!planLabel(ck)) guardFail.push('产检卡日期框没有「计划」小标（用户会把计划日当成完成日期）');
    if (!inputIsPlanOnly(ck)) guardFail.push('产检卡日期框还在拿 completionDateOf 兜底（计划日与完成日期混用一个框）');
    if (!noPadOnComplete(ck)) guardFail.push('「标记完成」又把今天垫进 scheduleDates（计划栏会凭空多一个今天）');
    if (!actualFromRecord(ck)) guardFail.push('actualDateOf 不是只取完成记录（会读到计划日、编造实际完成日期）');
    // —— 反例 ——
    const A = 'v-if="item.is_completed" class="expected-date-tag is-done"';
    if (!ck.includes(A)) guardFail.push('反例锚点失效：找不到完成态分支，护栏⑦无法自证');
    else if (doneFirstNoOverdue(ck.replace(A, 'v-if="item.expected_date" class="expected-date-tag is-done"'))) {
      guardFail.push('反例失效：把完成态分支退回只看 expected_date 后判据没变红');
    }
    const B = ":value=\"scheduleDates[item.id] || ''\"";
    if (!ck.includes(B)) guardFail.push('反例锚点失效：找不到计划日输入框，护栏⑦无法自证');
    else if (inputIsPlanOnly(ck.replace(B, ':value="scheduleDates[item.id] || completionDateOf(item)"'))) {
      guardFail.push('反例失效：把 completionDateOf 兜底塞回输入框后判据没变红');
    }
  }
  guard++;

  // ⑧ 周区间不许被二次拼「周」（2026-12-10 真机 F7）
  //    week_range 本身写成「15-20周(孕4-5月)」，模板再包一层「孕{{ week_range }}周」
  //    就会渲染成「（孕15-20周(孕4-5月)周）」—— 一串周，读起来像坏了。
  {
    const ck = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'CheckupScheduleView.vue'), 'utf8');
    const dv = fs.readFileSync(path.join(__dirname, '..', '..', 'frontend', 'src', 'views', 'DashboardView.vue'), 'utf8');
    // week_range 插值之后 40 字内又出现「}}周」= 二次拼接
    const DOUBLE_WEEK = /week_range[^}]{0,40}\}\}\s*周/;
    const RAW_NEXT = '（{{ nextCheckup.week_range || \'孕周待定\' }}）';
    const RAW_CURRENT = '（{{ currentCheckup.week_range }}）';
    if (DOUBLE_WEEK.test(ck)) guardFail.push('产检页又在 week_range 后面拼了一个「周」（会渲染成「孕15-20周(孕4-5月)周」）');
    if (!ck.includes(RAW_NEXT)) guardFail.push('产检页「下一次产检」没有直接渲染 week_range 本体');
    if (!ck.includes(RAW_CURRENT)) guardFail.push('产检页「本次推荐」没有直接渲染 week_range 本体');
    // 首页的 week_range 是裸数字（"15"），必须按内容判断后再补单位：
    //   写死 `{{ item.week_range }}周` → 排期整串会变「…周」重复；
    //   写死 `{{ item.week_range }}`   → 裸数字丢掉单位（本轮真踩过：首页显示「15」）。
    const dvUsesHelper = /\{\{\s*weekText\(item\.week_range\)\s*\}\}/.test(dv);
    const dvHasRule = /const weekText[\s\S]{0,320}/.test(dv) &&
      /\/\^\\d\+\$\/\.test\(s\)/.test(dv) && /\+\s*'周'/.test(dv);
    // 第三种形态「裸区间」（"15-20"）：只认 /^\d+$/ 会原样输出 ⇒ 又丢单位（2026-12-10 F8）
    const dvHasRange = /const weekText[\s\S]{0,320}[-~～]/.test(dv);
    if (!dvUsesHelper) guardFail.push('首页产检卡的周区间没有走 weekText（裸数字会丢「周」或整串会重复「周」）');
    if (!dvHasRule) guardFail.push('weekText 缺少「纯数字才补周」的判据（等于两种格式都没保证）');
    if (!dvHasRange) guardFail.push('weekText 缺「裸区间」分支（"15-20" 会原样输出，照样丢「周」）');
    if (/\{\{\s*item\.week_range\s*\}\}周/.test(dv)) guardFail.push('首页还在无条件拼「周」（排期整串会重复）');
    // —— 反例：把旧写法塞回去，判据必须变红 ——
    if (!ck.includes(RAW_NEXT)) guardFail.push('反例锚点失效：找不到下一次产检本体渲染，护栏⑧无法自证');
    else if (!DOUBLE_WEEK.test(ck.replace(RAW_NEXT, '（孕{{ nextCheckup.week_range || \'--\' }}周）'))) {
      guardFail.push('反例失效：把「孕…周」拼回去后判据没变红');
    }
    if (dvUsesHelper) {
      const dvBad = (src) => /\{\{\s*item\.week_range\s*\}\}周/.test(src);
      const broken = dv.replace('{{ weekText(item.week_range) }}', '{{ item.week_range }}周');
      if (!dvBad(broken)) guardFail.push('反例锚点失效：首页 weekText 调用替换不掉，护栏⑧无法自证');
      else if (!dvBad(broken)) guardFail.push('反例失效：首页写死「}}周」后判据没变红');
    }
    // —— 反例：把「裸区间」分支抽掉，dvHasRange 必须变红 ——
    if (dvHasRange) {
      const stripped = dv.split('\n').filter(l => !/[-~～]/.test(l)).join('\n');
      if (/const weekText[\s\S]{0,320}[-~～]/.test(stripped)) {
        guardFail.push('反例失效：抽掉「裸区间」分支后判据没变红');
      }
    } else {
      guardFail.push('反例锚点失效：dvHasRange 已为假，护栏⑧无法自证');
    }
  }
  guard++;


  console.log(`  护栏自检：${guard - guardFail.length}/${guard} 通过\n`);

  const failures = [];

  for (const [route, name] of ROUTES) {
    const url = `http://127.0.0.1:${PORT}${PREFIX}/#${route}`;
    let dom = '';
    try {
      dom = await session.render(url);
    } catch (e) {
      // 取不到 DOM 必须记失败：以前那种「返回空串」会让整轮验证静默失明
      failures.push({ name, route, why: `取 DOM 失败：${e.message}`, detail: '' });
      console.log(`  ❌ ${name.padEnd(6)} ${route}  ← 取 DOM 失败：${e.message}`);
      continue;
    }

    const crashed = /app-error-boundary|这个页面出错了/.test(dom);
    // ⚠️ 只认元素本身（id="boot-splash"）。文案里那个 #boot-splash 是**内联 CSS 的选择器**，
    //    拿它判断会永远命中（样式表一直在），把正常的页面误判成"未挂载"。
    const notMounted = /id="boot-splash"/.test(dom);
    const empty = !dom || dom.length < 200;

    if (crashed) {
      // 尽量把错误摘要抠出来，方便定位
      const m = dom.match(/app-error-desc[^>]*>([^<]{0,160})/);
      failures.push({ name, route, why: '渲染崩溃（被错误边界接住）', detail: m ? m[1].trim() : '' });
      console.log(`  ❌ ${name.padEnd(6)} ${route}  ← 渲染崩溃`);
    } else if (notMounted) {
      failures.push({ name, route, why: 'Vue 未挂载成功（加载骨架还在）', detail: '' });
      console.log(`  ❌ ${name.padEnd(6)} ${route}  ← 未挂载`);
    } else if (empty) {
      failures.push({ name, route, why: '拿不到 DOM', detail: '' });
      console.log(`  ❌ ${name.padEnd(6)} ${route}  ← 无输出`);
    } else {
      console.log(`  ✅ ${name.padEnd(6)} ${route}`);
    }
  }

  console.log(`\n${'='.repeat(50)}`);
  if (failures.length === 0 && guardFail.length === 0) {
    console.log(`结果：${ROUTES.length} 个页面全部渲染正常；护栏 ${guard}/${guard} 通过`);
  } else {
    console.log(`结果：${ROUTES.length - failures.length} 正常 / ${failures.length} 有问题；护栏失败 ${guardFail.length} 项\n`);
    for (const f of failures) {
      console.log(`  ${f.name} (${f.route}): ${f.why}`);
      if (f.detail) console.log(`      ${f.detail}`);
    }
  }
  console.log('='.repeat(50));

  child.kill('SIGKILL');
  try { await session.close(); } catch (e) { /* 清场失败不影响判定 */ }
  try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) {}
  process.exit(failures.length || guardFail.length ? 1 : 0);
})();
