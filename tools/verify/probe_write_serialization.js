/**
 * 并发写串行化护栏（2026-12-06）
 *
 * 【守什么】sql.js 全进程共用**一个**连接，SQLite 事务是连接级的。
 * `db.beginTransaction()` 在 `_txDepth > 0` 时直接抛「已有未结束的事务」，
 * 而 `rollbackTransaction()` 无条件 `_txDepth = 0` 并 ROLLBACK —— 第二个请求的
 * catch 会把**第一个请求还没提交的写入一起回滚**。
 *
 * 触发条件比想象中容易：`db.run()` 是同步的，但路由里写的是 `await db.run(...)`，
 * await 一个非 Promise 值仍会让出 microtask。快速连点「记录胎动」时：
 *   请求 A: begin → await 让出
 *   请求 B: begin → 抛错 → catch rollback → A 的写入没了
 *   请求 A: commit 报 "no transaction is active" 或写入早已被回滚
 * 界面表现就是「点了 3 次只记了 2 次」，且库里到底几条全看时序（高 flaky）。
 *
 * 【怎么守】
 *   1) 静态：所有「begin/commit 之间有 await」的路由必须整段包进 serialize()；
 *      export.js 的 4 处事务是**纯同步块**（无 await），天然原子，显式豁免。
 *   2) 运行时真实并发：起本地 HTTP 服务，Promise.all 并发打点，验条数/计数/响应码。
 *   3) 负向对照：直接复现「两个事务交错」，证明这个坑真实存在、护栏不是摆设。
 *
 * 用法：node tools/verify/probe_write_serialization.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'app/server/node');

// ⚠️ 必须在 require 任何业务模块之前设好 env（config.js 在 require 时读环境变量）
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-writeser-'));
process.env.APP_MODE = 'dev';
process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');
process.env.BACKUPS_DIR = path.join(TMP, 'backups');

const NM = path.join(SERVER_DIR, 'node_modules');
const express = require(path.join(NM, 'express'));

let pass = 0;
let fail = 0;
const ok = (n, e) => { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); };
const ng = (n, e) => { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); };
const assert = (c, n, e) => { c ? ok(n, e) : ng(n, e); };

(async () => {
  const db = require(path.join(SERVER_DIR, 'db.js'));
  await db.initDb();

  console.log('A. 静态：所有「含 await 的显式事务写路由」都走 serialize');
  {
    const queue = fs.readFileSync(path.join(SERVER_DIR, 'services/write-queue.js'), 'utf8');
    assert(/function serialize\(/.test(queue) && /_chain\.then\(fn, fn\)/.test(queue),
      '串行队列存在，且前一个失败不会卡死后续任务');

    // export.js 的 4 处事务：begin/commit 之间是纯同步循环（writeTable / db.run 都没 await），
    // 事件循环不让出 ⇒ 不可能与别的请求交错。除此之外一律要求 serialize。
    const EXEMPT = new Set(['export.js']);
    const routeDir = path.join(SERVER_DIR, 'routes');
    const txFiles = fs.readdirSync(routeDir).filter((f) =>
      f.endsWith('.js') && /db\.beginTransaction\(\)/.test(fs.readFileSync(path.join(routeDir, f), 'utf8'))
    );
    let allGuarded = true;
    for (const f of txFiles) {
      const src = fs.readFileSync(path.join(routeDir, f), 'utf8');
      const guarded = EXEMPT.has(f) || (
        /require\('\.\.\/services\/write-queue'\)/.test(src) &&
        /serialize\(async \(\) => \{/.test(src)
      );
      if (!guarded) allGuarded = false;
      assert(guarded, `${f} 的事务写路由已串行化${EXEMPT.has(f) ? '（纯同步事务块，显式豁免）' : ''}`);
    }
    assert(txFiles.length >= 3, '至少检查到 3 个含显式事务的路由文件', `实际 ${txFiles.length}`);
    assert(allGuarded, '不存在「begin 之后有 await 却没进队列」的路由');

    // 队列粒度：begin/commit/rollback 必须在**同一个**任务里
    for (const f of ['fetal_movement.js', 'dose-plan.js']) {
      const src = fs.readFileSync(path.join(routeDir, f), 'utf8');
      const opens = (src.match(/\(req, res\) => serialize\(async \(\) => \{/g) || []).length;
      const closes = (src.match(/^\}\)\);$/gm) || []).length;
      assert(opens >= 1 && opens === closes, `${f}：serialize 任务首尾配对`, `开 ${opens} / 闭 ${closes}`);
    }

    // 多语句读-改-写（无显式事务，但同样会被 await 交错）也要进队列
    const contraction = fs.readFileSync(path.join(routeDir, 'contraction.js'), 'utf8');
    assert(/router\.post\('\/contractions\/sessions\/:id\/contractions', \(req, res\) => serialize/.test(contraction),
      '宫缩 start/end/manual 读-改-写链路已串行化');
    assert(/router\.put\('\/contractions\/sessions\/:id', \(req, res\) => serialize/.test(contraction),
      '宫缩「结束计时」与明细写入共用队列');
    const fm = fs.readFileSync(path.join(routeDir, 'fetal_movement.js'), 'utf8');
    assert(/router\.post\('\/fetal-movements\/sessions\/:id\/kicks', \(req, res\) => serialize/.test(fm),
      '胎动打点已串行化');
    assert(/router\.put\('\/fetal-movements\/sessions\/:id', \(req, res\) => serialize/.test(fm),
      '胎动「结束计数」与打点共用队列');

    // 动态扫「多语句 + await」的写路由：新增路由时不能悄悄绕过队列。
    // 豁免只给两类：纯同步事务块（不可能交错）与两条都幂等的 DDL+upsert。
    //
    // 🔴 判定精度（2026-12-07 修）：只数「**第一条写之后**还有没有 await」。
    //    原来是一刀切「块里出现 await 就算候选」，于是「先 await 读一次配置/校验口令，
    //    再走同步写」的路由会被误判 —— 但那段 await 在任何写动作之前，之后是同步写序列，
    //    根本不让出事件循环，不可能与别的请求交错。恢复码校验（5 条恢复路由）正是这个形状。
    //    真正要挡的是「写一半 → await → 再写」，所以锚点取第一条 db.run/begin/lock。
    const EXEMPT_ROUTES = {
      'export.js|/restore-latest':
        '全量恢复：DB 事务块纯同步原子；之后的文件复制很长，进队列会阻塞所有写',
      'export.js|/restore':
        '整库恢复：事务在文件复制之前就已 commitTransaction（DB 段仍纯同步、无 await），'
        + 'await 全落在事务之后的文件复制段（2026-12-11 P1-1 加的 tick 让出）；'
        + '进队列会把几分钟的文件复制锁进串行写队列，反而阻塞所有写',
      'checkup-schedule.js|/checkup-schedule/schedule-date':
        'CREATE TABLE IF NOT EXISTS + ON CONFLICT upsert，两条都幂等，无读-改-写',
      'checkup.js|/checkups/reports/:id/ocr':
        '记录单 OCR（2026-12-23）：两条 UPDATE 分属互斥分支（失败只记 failed / 成功才写文本），'
        + '都是单语句、无显式事务、无读-改-写（不依赖「先读再写」的中间态）；耗时的 OCR 子进程'
        + '已用 _ocrInflight 按报告 id 合并（同一份报告并发只跑一次），不进写队列是为了不把'
        + '秒级识别锁进串行写队列、堵住其它写（与 export.js /restore 同理）',
    };
    const candidates = [];
    for (const f of fs.readdirSync(routeDir).filter((x) => x.endsWith('.js'))) {
      const src = fs.readFileSync(path.join(routeDir, f), 'utf8');
      const marks = [...src.matchAll(/router\.(?:get|post|put|delete)\(/g)].map((m) => m.index);
      marks.forEach((start, k) => {
        const block = src.slice(start, k + 1 < marks.length ? marks[k + 1] : src.length);
        const route = /router\.\w+\(\s*['"]([^'"]+)/.exec(block);
        if (!route) return;
        const runs = (block.match(/\bdb\.run\(/g) || []).length;
        if (runs < 2) return;
        const firstWrite = block.search(/db\.(?:run|beginTransaction|lockDb)\(/);
        const tail = firstWrite >= 0 ? block.slice(firstWrite) : '';
        if (!/\bawait\s/.test(tail)) return;   // 写前 await 不构成交错（见上方说明）
        candidates.push({ key: f + '|' + route[1], guarded: block.slice(0, 220).includes('serialize(') });
      });
    }
    const missed = candidates.filter((c) => !c.guarded && !EXEMPT_ROUTES[c.key]);
    assert(missed.length === 0, '所有「多语句 + await」写路由都在队列里或有书面豁免',
      `候选 ${candidates.length} 个；漏 ${missed.map((m) => m.key).join(', ')}`);
    for (const key of Object.keys(EXEMPT_ROUTES)) {
      const c = candidates.find((x) => x.key === key);
      assert(!!c, `豁免项仍与真实路由对得上：${key}`, c ? '' : '路由已改名/删除，豁免清单该清理了');
      assert(!!c && !c.guarded, `豁免项没被偷偷塞进队列后又留着豁免：${key}`);
    }
    assert(candidates.length >= 10, '确实扫到了多语句写路由（不是空输入假绿）', `实际 ${candidates.length}`);
  }

  console.log('B. 负向对照：不串行化时，并发事务确实会互相回滚');
  {
    // 直接复现旧行为的机制（不伪造产品代码）：第一个事务开着时第二个 begin 必抛，
    // 且 catch 里的 rollback 会把第一个事务一并清掉。
    db.beginTransaction();
    db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)',
      ['neg-a', '2026-01-01', '2026-10-08']);
    let threw = '';
    try { db.beginTransaction(); } catch (e) { threw = e.message; }
    assert(/已有未结束的事务/.test(threw), '并发 beginTransaction 直接抛错', threw);
    db.rollbackTransaction();
    const after = db.queryOne('SELECT id FROM pregnancy WHERE id = ?', ['neg-a']);
    assert(!after, '后一个请求的 rollback 把前一个事务的写入也回滚了（这就是丢数机制）');
  }

  console.log('B2. 负向对照：按真实 handler 的 await 时序还原「连点丢数」');
  {
    // 与旧版 /kicks 完全同构：begin → await db.run（让出 microtask）→ commit，
    // catch 里 rollback。用 Promise.all 起两个「请求」即可确定性交错：
    //   A begin → await 让出；B begin 抛 → catch rollback（把 A 的事务也清掉）；
    //   A 续体 commit 抛 "no transaction is active" → catch rollback。
    // ⚠️ 这段是**负向对照**，必须断言它确实丢数；若哪天变成 2 条，说明对照失效（假绿）。
    async function oldStyleWrite(tag) {
      try {
        db.beginTransaction();
        await db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)',
          [tag, '2026-01-01', '2026-10-08']);
        db.commitTransaction();
      } catch (e) {
        db.rollbackTransaction();
      }
    }
    await Promise.all([oldStyleWrite('neg-b1'), oldStyleWrite('neg-b2')]);
    const n = db.queryOne("SELECT COUNT(*) AS n FROM pregnancy WHERE id LIKE 'neg-b%'").n;
    assert(n < 2, '不串行化时两次点击果然丢了写入（对照有效）', `落库 ${n} / 2 条`);
    assert(db.inTransaction() === false, '对照结束后没有悬挂事务（否则后续所有落盘都会被跳过）');
  }

  // ---- 真实 HTTP 服务：动态端口，避免与本机其它进程撞端口 ----
  const app = express();
  app.use(express.json());
  app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/fetal_movement.js')));
  app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/contraction.js')));
  app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/dose-plan.js')));
  app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/app-config.js')));
  const server = await new Promise((r) => {
    const s = app.listen(0, '127.0.0.1', () => r(s));
  });
  const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;

  function call(method, url, body) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = http.request(BASE + url, {
        method,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      }, (res) => {
        let b = '';
        res.setEncoding('utf8');
        res.on('data', (c) => { b += c; });
        res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({ raw: b }); } });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)',
    ['p-conc-1', '2026-01-01', '2026-10-08']);
  const P = 'p-conc-1';

  console.log('C. 真实并发：12 次「记录胎动」= 12 条明细 + total_count 12');
  {
    const s = db.queryOne('SELECT id FROM fetal_movement_session LIMIT 1');
    assert(!s, '前置：会话表为空');
    const created = await call('POST', '/fetal-movements/sessions', { pregnancy_id: P, session_date: '2026-06-01' });
    const sid = created.data && created.data.id;
    assert(!!sid, '会话创建成功', JSON.stringify(created));

    const N = 12;
    const rs = await Promise.all(Array.from({ length: N }, () => call('POST', `/fetal-movements/sessions/${sid}/kicks`)));
    const good = rs.filter((r) => r && r.code === 0).length;
    assert(good === N, `${N} 个并发请求全部返回 code 0`, `实际 ${good}；错误=${JSON.stringify(rs.filter(r => r.code !== 0).slice(0, 2))}`);
    const cnt = db.queryOne('SELECT COUNT(*) AS n FROM fetal_movement WHERE session_id = ?', [sid]).n;
    assert(cnt === N, `明细恰好 ${N} 条（不丢不多）`, `实际 ${cnt}`);
    const tc = db.queryOne('SELECT total_count FROM fetal_movement_session WHERE id = ?', [sid]).total_count;
    assert(tc === N, '会话 total_count 与明细一致', `total_count=${tc}`);
    const roll = db.queryOne("SELECT fetal_movement_count FROM daily_record WHERE pregnancy_id = ? AND record_date = ?", [P, '2026-06-01']);
    assert(roll && roll.fetal_movement_count === N, '当天汇总已写回 daily_record', JSON.stringify(roll));
  }

  console.log('D. 真实并发：8 次宫缩 start 不产生重复 / 不丢条');
  {
    const created = await call('POST', '/contractions/sessions', { pregnancy_id: P, session_date: '2026-06-02' });
    const sid = created.data && created.data.id;
    assert(!!sid, '宫缩会话创建成功');
    const N = 8;
    const rs = await Promise.all(Array.from({ length: N }, (_, i) =>
      call('POST', `/contractions/sessions/${sid}/contractions`, { action: 'start', start_time: `10:00:${String(i).padStart(2, '0')}` })
    ));
    const good = rs.filter((r) => r && r.code === 0).length;
    assert(good === N, `${N} 个并发 start 全部成功`, `实际 ${good}`);
    const cnt = db.queryOne('SELECT COUNT(*) AS n FROM contraction WHERE session_id = ?', [sid]).n;
    assert(cnt === N, `宫缩明细恰好 ${N} 条`, `实际 ${cnt}`);
    const tc = db.queryOne('SELECT total_count FROM contraction_session WHERE id = ?', [sid]).total_count;
    assert(tc === N, '会话汇总条数与明细一致', `total_count=${tc}`);
    const active = db.queryOne('SELECT COUNT(*) AS n FROM contraction WHERE session_id = ? AND end_time IS NULL', [sid]).n;
    assert(active === 1, '最多只有一条「进行中」的宫缩（自动结束上一条）', `实际 ${active}`);
  }

  console.log('E. 真实并发：同一天同方案打卡 6 次只产生 1 条记录');
  {
    const plan = await call('POST', '/dose-plans', { pregnancy_id: P, kind: 'medication', name: '叶酸', frequency: 'daily' });
    const pid = plan.data && plan.data.id;
    assert(!!pid, '方案创建成功', JSON.stringify(plan));
    const body = { pregnancy_id: P, plan_id: pid, date: '2026-06-03' };
    const rs = await Promise.all(Array.from({ length: 6 }, () => call('POST', '/dose-checkins', body)));
    const good = rs.filter((r) => r && r.code === 0).length;
    assert(good === 6, '6 个并发打卡请求都返回 code 0（重复打卡走 duplicated 语义）', `实际 ${good}`);
    const cnt = db.queryOne('SELECT COUNT(*) AS n FROM dose_checkin WHERE plan_id = ? AND date = ?', [pid, '2026-06-03']).n;
    assert(cnt === 1, '打卡记录恰好 1 条（队列让「查重 → 插入」成为原子）', `实际 ${cnt}`);
    const dup = rs.filter((r) => r.data && r.data.duplicated).length;
    assert(dup === 5, '其余 5 次明确回报 duplicated', `实际 ${dup}`);
  }

  console.log('F. 真实并发：5 次「完成设置」不产生重复配置 / 重复孕期档案');
  {
    const rs = await Promise.all(Array.from({ length: 5 }, () =>
      call('POST', '/app-config/setup', {
        stage: 'pregnancy', baby_name: '并发宝宝',
        last_period_date: '2026-01-01', due_date: '2026-10-08',
      })
    ));
    const good = rs.filter((r) => r && r.code === 0).length;
    assert(good === 5, '5 个并发 setup 都返回 code 0', `实际 ${good}；错误=${JSON.stringify(rs.filter(r => r.code !== 0).slice(0, 2))}`);
    const setupRows = db.queryOne("SELECT COUNT(*) AS n FROM app_config WHERE key = 'setup_completed'").n;
    assert(setupRows === 1, 'setup_completed 恰好 1 条（查存在→插入 成为原子）', `实际 ${setupRows}`);
    const pregRows = db.queryOne('SELECT COUNT(*) AS n FROM pregnancy').n;
    assert(pregRows === 1, '没有插出第二个孕期档案', `实际 ${pregRows}`);
    const stage = db.queryOne("SELECT value FROM app_config WHERE key = 'stage'");
    assert(stage && stage.value === 'pregnancy', 'stage 配置已写入', JSON.stringify(stage));
  }

  console.log('G. 建档写入的日期口径（非法拒绝 / 只填一半自动补全）');
  {
    // 上面 F 已经建过一份档案（LMP 2026-01-01）。这里验两件事：
    //   ① 非法日期不能被写进库（否则 NaN 一路污染孕周/预产期/提醒）
    //   ② 只给预产期时必须能回推出 LMP —— 否则首页孕周恒为 0 周（静默少一半数据）
    const before = db.queryOne('SELECT last_period_date, due_date FROM pregnancy LIMIT 1');
    const bad = await call('POST', '/app-config/setup', { stage: 'pregnancy', last_period_date: 'abc' });
    assert(bad && bad.code !== 0, 'POST /app-config/setup 非法日期被拒', JSON.stringify(bad && bad.message));
    const afterBad = db.queryOne('SELECT last_period_date, due_date FROM pregnancy LIMIT 1');
    assert(afterBad.last_period_date === before.last_period_date && afterBad.due_date === before.due_date,
      '被拒的请求没有改动库里的日期', `${before.last_period_date}/${before.due_date} → ${afterBad.last_period_date}/${afterBad.due_date}`);

    const onlyDue = await call('POST', '/app-config/setup', { stage: 'pregnancy', due_date: '2026-10-08' });
    assert(onlyDue && onlyDue.code === 0, '只填预产期的请求成功', JSON.stringify(onlyDue && onlyDue.message));
    const afterDue = db.queryOne('SELECT last_period_date, due_date FROM pregnancy LIMIT 1');
    assert(afterDue.last_period_date === '2026-01-01' && afterDue.due_date === '2026-10-08',
      '只填预产期 → LMP 自动回推为 2026-01-01（不是留空）', JSON.stringify(afterDue));
  }

  await new Promise((r) => server.close(r));
  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
