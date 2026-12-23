// 恢复码回归：恢复/整库导入前的「二次确认」——挡误点，不挡人（2026-12-07）
//
// 为什么要这套：这五条接口能把整库覆盖掉，而用户现场的事故形态是「手滑点了恢复」，
// 不是「有人越权」。所以闸门从「身份」换成「口令」：
//   · 没设过码 ⇒ 一律拒绝（fail-closed，不能留「还没设码」这个最好误触的窗口期）
//   · 码不对   ⇒ 403，且**一行数据都不动**（校验必须在任何写库动作之前）
//   · 存的是 sha256，不是明文（app_config 会随备份一起导出，明文等于把确认变成自动通过）
//
// 断言分四层：
//   S 静态：服务实现（哈希 / 定长比较 / 格式规则）、5 条路由都先校验后动手
//   U 单元：set / verify / validate / 大小写与空格容错
//   R 运行期：真起 express，走 HTTP —— 错码 403、对码放行、改码要旧码
//   F 前端：设置页确实把输入的码发给后端（否则后端再严，UI 也永远 403）
const path = require('path');
const http = require('http');
const fs = require('fs');

const ENV = require('./_env');
const SERVER_DIR = ENV.SERVER_DIR;
const TMP = path.join(ENV.TMP, 'tmp_restore_code');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });

process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');

const express = ENV.serverRequire('express');
const config = require(path.join(SERVER_DIR, 'config.js'));
const db = require(path.join(SERVER_DIR, 'db.js'));
const exportRouter = require(path.join(SERVER_DIR, 'routes', 'export.js'));
const appConfigRouter = require(path.join(SERVER_DIR, 'routes', 'app-config.js'));
const restoreCode = require(path.join(SERVER_DIR, 'services', 'restore-code.js'));

let PASS = 0, FAIL = 0;
function ok(cond, label, extra) {
  if (cond) { PASS++; console.log('  ✅ ' + label); }
  else { FAIL++; console.log('  🔴 ' + label + (extra !== undefined ? '  → ' + JSON.stringify(extra) : '')); }
}
function stripComments(src) { return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'); }

function call(port, method, p, body) {
  return new Promise((resolve) => {
    const payload = body === undefined ? '' : JSON.stringify(body);
    const headers = { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) };
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(d); } catch (e) {} resolve({ status: res.statusCode, raw: d, json: j }); });
    });
    r.on('error', e => resolve({ status: 0, raw: 'ERR ' + e.message, json: null }));
    r.end(payload);
  });
}

(async () => {
  await db.initDb();   // 恢复码存在 app_config 里，必须先有库
  // P3-72 动态用例：先留一份「未设码」的整库备份，后面恢复到它时恢复码不得丢
  await db.saveDb();
  const preCodeDir = path.join(TMP, 'backups');
  fs.mkdirSync(preCodeDir, { recursive: true });
  const preCodeBackup = path.join(preCodeDir, 'backup_p3_72_before_code.db');
  fs.copyFileSync(config.DATABASE_PATH, preCodeBackup);

  console.log('=== S1：服务实现 —— 只存哈希、定长比较、格式规则 ===');
  const svcSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'services', 'restore-code.js'), 'utf-8'));
  ok(/createHash\('sha256'\)/.test(svcSrc), '用 sha256 落库（不存明文）');
  ok(/timingSafeEqual/.test(svcSrc), '比较走 timingSafeEqual（定长，不拿耗时当旁路）');
  ok(!/value\s*=\s*code\b/.test(svcSrc), '没有把明文码直接写进 value 的分支');
  ok(/if \(!hash\) return false;/.test(svcSrc), '🔴 没设码时 verify 直接 false（fail-closed）');
  ok(/length < 4/.test(svcSrc) && /length > 20/.test(svcSrc), '长度规则 4–20 位');
  ok(/\^\[a-z0-9\]\+\$/.test(svcSrc), '字符规则：归一化后只允许字母数字');

  console.log('=== S2：export.js —— 5 条覆盖类接口「先验码、后动手」===');
  const exSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'export.js'), 'utf-8'));
  // 恢复类 5 条不吃身份闸门；唯一保留 requireAdmin 的是「忘记码」的清空出口（它不写码、只清空）
  ok((exSrc.match(/requireAdmin/g) || []).length === 2, 'export.js 只有「具名引入 + 清空出口」两处 requireAdmin（恢复类不吃身份闸门）', (exSrc.match(/requireAdmin/g) || []).length);
  for (const [route] of [['/restore'], ['/restore-latest'], ['/export/import-json'], ['/export/import-dir'], ['/export/restore-db']]) {
    ok(!new RegExp("router\\.post\\('" + route.replace(/\//g, '\\/') + "', requireAdmin").test(exSrc), `${route} 不挂 requireAdmin（换成了恢复码）`);
  }
  ok(/router\.get\('\/restore-code\/status'/.test(exSrc), '有 GET /restore-code/status（前端据此判断设没设码）');
  ok(/router\.post\('\/restore-code'/.test(exSrc), '有 POST /restore-code（设置/修改）');
  ok(/router\.post\('\/restore-code\/reset', requireAdmin/.test(exSrc), '有 POST /restore-code/reset 且挂管理员（忘记码的唯一出路）');
  ok(/restoreCode\.clearCode\(/.test(exSrc) && !/setCode\(''\)/.test(exSrc), '重置调 clearCode（清空，不是写个空码上去）');
  // P3-72：整库文件替换（/export/restore-db）必须和 /restore、/restore-latest 一样快照并回写恢复码
  {
    const rdStart = exSrc.indexOf("'/export/restore-db'");
    const rdEnd = exSrc.indexOf("router.get('/export/backups'", rdStart);
    const rdSeg = exSrc.slice(rdStart, rdEnd > 0 ? rdEnd : undefined);
    const iSnap = rdSeg.indexOf('restoreCode.snapshotForRestore()');
    const iCopy = rdSeg.indexOf('fs.copyFileSync(resolvedBackup, dbPath)');
    const iReload = rdSeg.indexOf('await db.reloadFromFile()');
    const iReapply = rdSeg.indexOf('restoreCode.reapplyAfterRestore(codeSnap)');
    ok(iSnap > 0 && iCopy > 0 && iSnap < iCopy, '/export/restore-db 在覆盖当前库前快照恢复码', { iSnap, iCopy });
    ok(iReload > 0 && iReapply > iReload, '/export/restore-db 在 reloadFromFile 成功后回写恢复码', { iReload, iReapply });
    ok(/db\.unlockDb\(\);\s*db\.saveDb\(\);/.test(rdSeg), '/export/restore-db 回写后解锁落盘（保存恢复码）');
  }

  console.log('=== S2b：连错退避 —— 有上限、有窗口、成功后清零 ===');
  ok(/MAX_FAILS\s*=\s*5/.test(svcSrc), '连续错 5 次触发暂停');
  ok(/LOCK_MS\s*=\s*60\s*\*\s*1000/.test(svcSrc), '暂停 60 秒');
  ok(/b\.n\s*\+=\s*1/.test(svcSrc), '错码时累加计数');
  ok(/b\.until\s*=\s*Date\.now\(\)\s*\+\s*LOCK_MS/.test(svcSrc), '达到上限后设置解禁时间');
  ok(/b\.n\s*=\s*0[\s\S]{0,80}b\.until\s*=\s*0/.test(svcSrc), '对码后计数清零（手滑不该攒着）');
  ok(/const left = lockLeft\(uid\);\s*if \(left > 0\)/.test(svcSrc), '被暂停期间先于「请输入恢复码」判掉（不能靠空串试探）');

  // S3：通用配置接口不能成为恢复码的旁路（2026-12-08 补）
  //   「改码必须带旧码」这条只有在**没有第二条写路**时才成立。此前 POST /app-config 任意 key 都能写，
  //   其中就包括 restore_code_hash —— 一条 curl 就能把闸门换成自己知道的码；GET /app-config 还会
  //   整表吐出哈希（盐是公开常量）。这里从源码层钉住「保留键读不得、写不得」。
  console.log('=== S3：app-config.js —— 保留键不许读、不许写（恢复码只能走 /restore-code）===');
  const cfgSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes/app-config.js'), 'utf-8'));
  ok(/function isReservedKey\(/.test(cfgSrc), '有 isReservedKey 统一判定（不是四处各写一份字符串比较）');
  ok(/restore_code/.test(cfgSrc.match(/RESERVED_KEY_PREFIXES[^\n]*/)?.[0] || ''), '保留键前缀含 restore_code', cfgSrc.match(/RESERVED_KEY_PREFIXES[^\n]*/)?.[0]);
  ok(/if \(isReservedKey\(c\.key\)\) \{ hidden \+= 1; return; \}/.test(cfgSrc), '🔴 GET /app-config 整表查询里过滤保留键（不能 SELECT * 直接吐）');
  ok(!/configObj\[c\.key\] = c\.value;/.test(cfgSrc.replace(/if \(isReservedKey\(c\.key\)\)[^\n]*\n[^\n]*\n[^\n]*/, '')), '🔴 没有「不过滤就赋值」的残留分支');
  const iPoint = cfgSrc.indexOf("router.get('/app-config/:key'");
  const iPointEnd = cfgSrc.indexOf("router.post('/app-config'", iPoint);
  const pointSeg = cfgSrc.slice(iPoint, iPointEnd > 0 ? iPointEnd : undefined);
  ok(iPoint > 0 && /if \(isReservedKey\(key\)\)/.test(pointSeg), 'GET /app-config/:key 点读保留键 → 1001（列表挡了还得挡点读）');
  ok(pointSeg.indexOf('isReservedKey(key)') < pointSeg.indexOf('db.queryOne('), '点读拦截在查库之前', { i: pointSeg.indexOf('isReservedKey(key)'), q: pointSeg.indexOf('db.queryOne(') });
  const iPost = cfgSrc.indexOf("router.post('/app-config'");
  const iPostReserve = cfgSrc.indexOf('isReservedKey(key)', iPost);
  const iPostWrite = cfgSrc.indexOf('db.run(', iPost);
  ok(iPost > 0 && iPostReserve > iPost, 'POST /app-config 有保留键拦截', iPostReserve);
  ok(iPostReserve > 0 && iPostWrite > 0 && iPostReserve < iPostWrite, '🔴 拦截在第一次写库之前（错序等于先写后拒）', { iPostReserve, iPostWrite });

  // 位置比对：checkOrMessage 必须出现在「第一次写库 / 第一次置锁」之前
  const anchors = [
    ['/export/import-json', 'const raw = req.body'],
    ['/export/import-dir', 'log.api('],
    ['/export/restore-db', '_restoringDb = true'],
    ['/restore', 'db.lockDb()'],
    ['/restore-latest', 'db.lockDb()'],
  ];
  for (const [route, anchor] of anchors) {
    const start = exSrc.indexOf("'" + route + "'");
    const end = exSrc.indexOf('\n});', start);
    const seg = exSrc.slice(start, end > 0 ? end : undefined);
    const iCheck = seg.indexOf('restoreCode.checkOrMessage(');
    const iAnchor = seg.indexOf(anchor);
    ok(start > 0, `${route} 路由存在`, start);
    ok(iCheck > 0, `${route} 调用 checkOrMessage`, iCheck);
    ok(iCheck > 0 && iAnchor > 0 && iCheck < iAnchor, `${route} 校验在「${anchor}」之前（错码时数据一行不动）`, { iCheck, iAnchor });
  }

  console.log('=== U1：单元 —— 未设码 / 设码 / 容错 / 规则 ===');
  ok((await restoreCode.hasCode()) === false, '初始状态：没有恢复码');
  ok((await restoreCode.verify('abcd1234')) === false, '没设码时任何码都验不过');
  ok(/没有设置恢复码/.test(await restoreCode.checkOrMessage('abcd1234')), '没设码时 checkOrMessage 给出「先去设码」的提示');

  ok(restoreCode.validate('abc') === '恢复码至少 4 位', '3 位被拒');
  ok(/字母和数字/.test(restoreCode.validate('中文码测试')), '非字母数字被拒');
  ok(restoreCode.validate('a'.repeat(21)) === '恢复码最多 20 位', '21 位被拒');
  ok(restoreCode.validate('abcd1234') === null, '合法码通过校验');

  await restoreCode.setCode('abcd1234');
  ok((await restoreCode.hasCode()) === true, '设码后 hasCode 为真');
  ok((await restoreCode.verify('abcd1234')) === true, '对码通过');
  ok((await restoreCode.verify(' ABCD 1234 ')) === true, '空格 / 大小写不敏感（用户抄码容易多打空格）');
  ok((await restoreCode.verify('abcd1235')) === false, '错一位就不通过');
  ok((await restoreCode.verify('')) === false, '空串不通过');

  // 落库形态：只允许 64 位 hex，且不等于明文
  const row = await db.queryOne("SELECT value FROM app_config WHERE key = 'restore_code_hash'");
  ok(!!row && /^[0-9a-f]{64}$/.test(row.value), '库里存的是 64 位 sha256', row && row.value);
  ok(!!row && row.value !== 'abcd1234', '🔴 库里没有明文码');

  console.log('=== R1：运行期 —— 错码 403 / 对码放行（这五条都不看身份）===');
  config.APP_MODE = 'dev';   // dev 下 verifyAuth 放行，专测恢复码这一层
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/api/v1', exportRouter);
  app.use('/api/v1', appConfigRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  const port = server.address().port;

  {
    const r = await call(port, 'GET', '/api/v1/restore-code/status');
    ok(r.status === 200 && r.json && r.json.data && r.json.data.has_code === true, 'GET status → has_code=true', r.raw.slice(0, 80));
    ok(!(r.json && r.json.data && 'code' in r.json.data), 'status 不回码本身');
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-latest', {});
    ok(r.status === 403, '不带码恢复 → 403', r.status);
    ok(/恢复码/.test(String(r.json && r.json.message)), '403 文案提到恢复码（不是一句 Request failed）', r.json && r.json.message);
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-latest', { restore_code: 'wrong-pass' });
    ok(r.status === 403, '错码恢复 → 403', r.status);
    ok(/不对|取消恢复/.test(String(r.json && r.json.message)), '错码文案明确「已取消、没改数据」', r.json && r.json.message);
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-latest', { restore_code: 'abcd1234' });
    ok(r.status !== 403, '对码恢复 → 过闸门（本机没有备份，所以 handler 自己报没找到）', r.status + ' ' + String(r.raw).slice(0, 60));
  }
  for (const [p, body] of [
    ['/api/v1/restore', { dir: '/tmp/nope' }],
    ['/api/v1/export/import-dir', { dir: '/tmp/nope' }],
    ['/api/v1/export/restore-db', { backup_path: '/tmp/nope.db' }],
    ['/api/v1/export/import-json', { tables: {} }],
  ]) {
    const r = await call(port, 'POST', p, body);
    ok(r.status === 403, `不带码 ${p} → 403`, r.status);
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-code', { code: 'newpass99', old_code: 'wrong-old' });
    ok(r.status === 403, '改码带错旧码 → 403（不能绕过旧码把闸门白送）', r.status);
    ok((await restoreCode.verify('abcd1234')) === true, '改码失败后旧码仍有效');
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-code', { code: 'newpass99', old_code: 'abcd1234' });
    ok(r.status === 200 && r.json && r.json.code === 0, '改码带对旧码 → 保存成功', r.raw.slice(0, 80));
    ok((await restoreCode.verify('newpass99')) === true, '新码生效');
    ok((await restoreCode.verify('abcd1234')) === false, '旧码失效');
  }
  {
    const r = await call(port, 'POST', '/api/v1/restore-code', { code: 'x', old_code: 'newpass99' });
    ok(r.json && r.json.code === 1001, '太短的码被拒（code 1001）', r.raw.slice(0, 80));
  }
  // P3-72 动态：恢复到「未设码时期」的整库备份，本机恢复码必须仍是 newpass99（不被备份清空、不复活旧码）
  {
    const rb = await call(port, 'POST', '/api/v1/export/restore-db', { restore_code: 'newpass99', backup_path: preCodeBackup });
    ok(rb.status === 200 && rb.json && rb.json.code === 0, 'P3-72 恢复到未设码旧备份 → 成功', rb.raw.slice(0, 100));
    const st = await call(port, 'GET', '/api/v1/restore-code/status');
    ok(st.json && st.json.data && st.json.data.has_code === true, 'P3-72 恢复后 has_code 仍为 true（不被旧备份清空）', st.raw.slice(0, 80));
    ok((await restoreCode.verify('newpass99')) === true, 'P3-72 恢复后当前码 newpass99 仍有效');
    ok((await restoreCode.verify('abcd1234')) === false, 'P3-72 恢复后旧码 abcd1234 不复活');
  }

  console.log('=== R2：连错 5 次暂停 / 对码清零 / 清空出口（清空 ≠ 放行）===');
  {
    // 换个 uid 单独计数，避免和上面几条用例互相影响
    const uid = 'uid_throttle';
    let last = null;
    for (let i = 1; i <= 5; i++) {
      const r = await call(port, 'POST', '/api/v1/restore-latest', { restore_code: 'wrongpass' });
      last = r;
      if (i < 5) ok(r.status === 403 && /还可试/.test(String(r.json && r.json.message)), `第 ${i} 次错码 → 403 且提示还剩几次`, r.json && r.json.message);
    }
    ok(last.status === 403 && /连续输错 5 次/.test(String(last.json && last.json.message)), '第 5 次错码 → 提示已连续错 5 次并暂停', last.json && last.json.message);
    // 暂停期间即使输对码也不放行（否则退避等于没做）
    const during = await call(port, 'POST', '/api/v1/restore-latest', { restore_code: 'newpass99' });
    ok(during.status === 403 && /暂停/.test(String(during.json && during.json.message)), '暂停期间输对码也不放行', during.json && during.json.message);
  }
  {
    // 内部把锁解掉，验证「对码后计数清零」：否则下一轮的错误提示会从「还可试 4 次」开始
    const uid = 'uid_clear';
    await restoreCode.checkOrMessage('wrongpass', uid);
    await restoreCode.checkOrMessage('wrongpass', uid);
    ok((await restoreCode.checkOrMessage('newpass99', uid)) === null, '对码通过');
    const msg = await restoreCode.checkOrMessage('wrongpass', uid);
    ok(/还可试 4 次/.test(String(msg)), '对码后计数清零（下一次错又从「还可试 4 次」开始，不攒账）', msg);
  }
  {
    // dev 模式下 requireAdmin 放行，正好用来测「清空」这条出口本身
    const r = await call(port, 'POST', '/api/v1/restore-code/reset');
    ok(r.status === 200 && r.json && r.json.data && r.json.data.has_code === false, '清空 → 200 且 has_code=false', r.raw.slice(0, 80));
    const st = await call(port, 'GET', '/api/v1/restore-code/status');
    ok(st.json && st.json.data && st.json.data.has_code === false, 'status 随后报 has_code=false');
    const rr = await call(port, 'POST', '/api/v1/restore-latest', { restore_code: 'newpass99' });
    ok(rr.status === 403 && /还没有设置恢复码/.test(String(rr.json && rr.json.message)), '🔴 清空后带着旧码恢复 → 仍 403（出口只解死锁，不拆闸门）', rr.json && rr.json.message);
    const again = await call(port, 'POST', '/api/v1/restore-code/reset');
    ok(again.json && again.json.code === 0 && /无需重置/.test(String(again.json.message)), '再点一次清空 → 幂等（回「无需重置」）', again.json && again.json.message);
    const set = await call(port, 'POST', '/api/v1/restore-code', { code: 'again2026' });
    ok(set.json && set.json.code === 0 && (await restoreCode.verify('again2026')) === true, '清空后可以重新设码并生效');
  }
  console.log('=== R3：运行期 —— 通用配置接口读不到、也写不了恢复码（防旁路）===');
  {
    // 此刻库里的码是 again2026（上一段设的）
    const list = await call(port, 'GET', '/api/v1/app-config');
    ok(list.status === 200 && list.json && list.json.code === 0, 'GET /app-config 仍可用（没把整条接口打死）', list.raw.slice(0, 80));
    ok(!(list.json && list.json.data && 'restore_code_hash' in list.json.data), '🔴 整表查询不再吐出 restore_code_hash', list.json && Object.keys(list.json.data));
    ok(!/restore_code/i.test(list.raw), '🔴 响应体里连键名都不出现', /restore_code[^"]*/.exec(list.raw));
    ok(list.json && list.json.data && list.json.data.__hidden_keys >= 1, '只报「有 N 个被挡」，不报是什么', list.json && list.json.data && list.json.data.__hidden_keys);

    const point = await call(port, 'GET', '/api/v1/app-config/restore_code_hash');
    ok(point.json && point.json.code === 1001, '🔴 点读 /app-config/restore_code_hash → 1001', point.raw.slice(0, 80));
    ok(!/[0-9a-f]{64}/.test(point.raw), '点读响应里没有 64 位哈希', point.raw.slice(0, 80));

    const before = await db.queryOne("SELECT value FROM app_config WHERE key = 'restore_code_hash'");
    const write = await call(port, 'POST', '/api/v1/app-config', { key: 'restore_code_hash', value: '0'.repeat(64) });
    ok(write.json && write.json.code === 1001, '🔴 POST /app-config 直接改哈希 → 1001', write.raw.slice(0, 80));
    const after = await db.queryOne("SELECT value FROM app_config WHERE key = 'restore_code_hash'");
    ok(before && after && before.value === after.value, '🔴 库里哈希一个字节都没变（拦在写库之前）', { before: before && before.value.slice(0, 12), after: after && after.value.slice(0, 12) });
    ok((await restoreCode.verify('again2026')) === true, '旧码仍然有效（没有被悄悄换掉）');

    // 大小写 / 空格也不该溜过去（保留键判定要归一化）
    const upper = await call(port, 'POST', '/api/v1/app-config', { key: ' RESTORE_CODE_HASH ', value: '1'.repeat(64) });
    ok(upper.json && upper.json.code === 1001, 'key 大小写/空格绕不过保留键判定', upper.raw.slice(0, 80));

    // 正常配置项不能跟着一起被挡（否则等于把设置页拆了）
    const okWrite = await call(port, 'POST', '/api/v1/app-config', { key: 'stage', value: 'pregnancy' });
    ok(okWrite.json && okWrite.json.code === 0, '普通键 stage 仍可写', okWrite.raw.slice(0, 80));
    const okRead = await call(port, 'GET', '/api/v1/app-config/stage');
    ok(okRead.json && okRead.json.code === 0 && okRead.json.data.value === 'pregnancy', '普通键仍可点读');
  }

  server.close();

  console.log('=== P1：恢复预检（GET /restore/preview）—— 只读、覆盖前摆出对象 ===');
  {
    const exSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'export.js'), 'utf-8'));
    ok(/router\.get\('\/restore\/preview', verifyAuth/.test(exSrc), '预检接口存在且挂 verifyAuth（只读，不吃恢复码）');
    ok(!/router\.get\('\/restore\/preview'[\s\S]{0,400}?checkOrMessage/.test(exSrc),
      '预检**不**做恢复码校验（它不动数据；误加会把只读接口挡成 403）');
    ok(/router\.get\('\/restore\/preview'[\s\S]{0,900}?_isUnderAnyRoot/.test(exSrc),
      '预检仍做路径范围校验（不许拿它探测备份范围之外的目录）');
    // 与 /restore-latest 共用同一份元数据判据，不许各算一套
    ok((exSrc.match(/_backupMeta\(/g) || []).length >= 3,
      '预检与两条恢复共用 _backupMeta()（快照时间/行数/体积同一口径）',
      (exSrc.match(/_backupMeta\(/g) || []).length);
    ok(/is_old_snapshot/.test(exSrc), '预检回 is_old_snapshot（前端据此决定要不要二次确认）');
    // 旧快照警告门槛必须是同一个数：两处写死不同值 = 用户看到的警告时有时无。
    // ⚠️ 只看「旧快照警告」那一条（紧跟 `天前的旧快照` 文案）——
    //    另有 `>= 1` 是「距今 N 天」的**显示**门槛，两者语义不同，不能一起比。
    const oldWarn = [...exSrc.matchAll(/snapshotAgeDays\s*&&\s*snapshotAgeDays\s*>=\s*(\d+)\s*\?\s*`[^`]*天前的旧快照/g)]
      .map(m => Number(m[1]));
    ok(oldWarn.length >= 2 && new Set(oldWarn).size === 1,
      '旧快照警告门槛全局只有一个值（预检 / restore / restore-latest 不许各定一个）', oldWarn);
  }

  console.log('=== P2：POST /restore 成功后必须说清「恢复的是哪一份、多旧」 ===');
  {
    const exSrc = stripComments(fs.readFileSync(path.join(SERVER_DIR, 'routes', 'export.js'), 'utf-8'));
    // 定位 POST /restore 的响应体，确认它带上了快照字段（原来只有「恢复完成: N 条记录」）
    const seg = exSrc.slice(exSrc.indexOf("router.post('/restore', async"));
    const restoreSeg = seg.slice(0, seg.indexOf("router.get('/export/album-pdf'") > 0 ? seg.indexOf("router.get('/export/album-pdf'") : 12000);
    ok(/snapshot_age_days/.test(restoreSeg), 'POST /restore 响应带 snapshot_age_days');
    ok(/snapshot_at/.test(restoreSeg), 'POST /restore 响应带 snapshot_at');
    ok(/天前的旧快照/.test(restoreSeg), 'POST /restore 对旧快照给出明确警告文案');
  }

  console.log('=== F1：前端 —— 输入的码真的发给后端了 ===');
  const apiSrc = fs.readFileSync(path.join(ENV.REPO, 'frontend', 'src', 'api', 'export.ts'), 'utf-8');
  ok(/restore_code: restoreCode/.test(apiSrc), 'api/export.ts 的 restoreLatest/restore 带 restore_code', apiSrc.match(/restore_code[^\n]*/g));
  ok(/restoreCodeStatus/.test(apiSrc) && /setRestoreCode/.test(apiSrc), 'api 暴露 status / setRestoreCode');
  ok(/resetRestoreCode/.test(apiSrc), 'api 暴露 resetRestoreCode（忘记码的出口）');

  const vueSrc = fs.readFileSync(path.join(ENV.REPO, 'frontend', 'src', 'views', 'SettingsView.vue'), 'utf-8');
  ok(/restoreLatest\(code\)/.test(vueSrc), '设置页把输入的码传给 restoreLatest', /restoreLatest\([^)]*\)/.exec(vueSrc));
  ok(/loadRestoreCodeStatus\(\)/.test(vueSrc), '进页面就查一次「设没设码」');
  ok(/!restoreCodeInput/.test(vueSrc), '没输码时恢复按钮是灰的（别让人点了才吃 403）');
  ok(!/v-if=\"isAdmin\"/.test(vueSrc) && !/isAdmin\.value/.test(vueSrc), '设置页不再用管理员身份决定恢复可见性（已换成恢复码）');
  ok(/doResetRestoreCode/.test(vueSrc) && /忘记恢复码/.test(vueSrc), '设置页有「忘记恢复码」入口');
  ok(!/window\.confirm\([^)]*清空/.test(vueSrc) && /confirmingReset/.test(vueSrc), '二次确认走页面内按钮，不用 window.confirm（原生弹窗会阻塞页面，也没法自动化验）');
  ok(/showRestoreCodeEditor\.value = true/.test(vueSrc), '清空后自动摊开「设置恢复码」（否则用户会以为卡住）');

  console.log('=== D1：2026-12-09 用户拍板的两条口径（不改就会有人「顺手补上」） ===');
  {
    // 口径一：POST /restore（按目录恢复）**不给 UI 入口**。
    // 理由：家里共用一台 NAS，列表里第一份就是 /restore-latest 会选中的那份，
    // 多一个「自己挑目录」的入口，只增加「挑错一份覆盖整库」的机会，没有收益。
    // 但 API 保留（本地脚本 restore41.sh 要靠它按目录恢复）——删掉它等于自断巡检能力。
    const viewsDir = path.join(ENV.REPO, 'frontend', 'src', 'views');
    const viewFiles = fs.readdirSync(viewsDir).filter(f => f.endsWith('.vue'));
    const callsHiddenRestore = (src) => /\.restore\s*\(/.test(src) || /\.restorePreview\s*\(/.test(src);
    const offenders = viewFiles.filter(f => callsHiddenRestore(fs.readFileSync(path.join(viewsDir, f), 'utf-8')));
    ok(offenders.length === 0, '没有任何视图调用 api 的 restore(dir) / restorePreview（用户拍板：不给入口）', offenders);
    ok(!/import[^\n]*\b(allRestore|exploreBackup)\b/.test(apiSrc), 'api 不另起一个「自己挑备份」的别名绕开上面的扫描');
    ok(/restore: \(dir: string, restoreCode: string\)/.test(apiSrc), 'api 仍保留 restore(dir) 作为预留能力（本地巡检脚本要用，不是死代码）');
    // 反例：把一行调用塞进视图源码，上面的判据必须变红
    ok(callsHiddenRestore('await exportApi.restore(dir, code)') === true
      && callsHiddenRestore('await exportApi.restoreLatest(code)') === false,
      '反例：塞回 `exportApi.restore(...)` 判据变红、`restoreLatest(...)` 不误报');

    // 口径二：恢复码是**单层**闸门，不叠管理员白名单（用户拍板：不用双层）。
    // 现状本来就是单层（/restore、/restore-latest 只吃恢复码），所以这条护栏是「锁住现状」：
    // 谁再往这两条路由上挂 requireAdmin，就等于把「记得恢复码但换了账号」的人挡在门外，
    // 而这恰恰是恢复码要解决的场景（忘记/换账号时靠码自救）。
    const singleLayer = (src) => /router\.post\('\/restore',\s*[^\n]*\)/.test(src)
      && !/router\.post\('\/restore',\s*requireAdmin/.test(src)
      && !/router\.post\('\/restore-latest',\s*requireAdmin/.test(src);
    ok(singleLayer(exSrc), 'POST /restore 与 /restore-latest 只吃恢复码，不叠 requireAdmin（用户拍板：不双层）');
    // 注释在 stripComments() 之后会消失，所以这条读原始源码（理由必须留在文件头，否则下一个人当漏写补上）
    const exRaw = fs.readFileSync(path.join(SERVER_DIR, 'routes', 'export.js'), 'utf-8');
    ok(/为什么不用 requireAdmin/.test(exRaw), 'export.js 文件头写明了「为什么不叠管理员」的理由（否则下一个人会以为是漏了）');
    // 反例：给路由挂上 requireAdmin，判据必须变红
    ok(singleLayer(exSrc.replace("router.post('/restore', async", "router.post('/restore', requireAdmin, async")) === false,
      '反例：给 /restore 挂 requireAdmin 后判据确实变红');
    ok(singleLayer(exSrc.replace("router.post('/restore-latest', async", "router.post('/restore-latest', requireAdmin, async")) === false,
      '反例：给 /restore-latest 挂 requireAdmin 后判据确实变红');
  }

  console.log('');
  console.log(`==== 结果：${PASS} 通过 / ${FAIL} 失败 ====`);
  process.exit(FAIL === 0 ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
