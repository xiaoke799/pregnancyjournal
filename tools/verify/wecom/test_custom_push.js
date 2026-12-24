/**
 * 自定义推送出口（多条 API）端到端集成测试（隔离环境 + 模拟对端服务）
 *
 * 覆盖：
 *   ① 地址守卫：回环/内网默认拒绝、allow_private 显式放行、云元数据永拒
 *   ② 模板渲染：JSON 正文（首行做标题）、原样文本、GET 查询串（URL 编码）
 *   ③ 请求头透传；用户改不了 Content-Length
 *   ④ 成功判据：HTTP 2xx 即成功（对端只回 ok 也不算失败）/ JSON 字段核对（含 "0" 宽松比较）
 *   ⑤ 失败不空转：HTTP 500 只打 1 次、字段不符给出可读原因
 *   ⑥ 内容上限截断
 *   ⑦ 多出口并存、单独开关、删除；推送记录落在 custom:<id>
 *   ⑧ 配置文件坏掉时内置渠道不受影响（降级不连坐）
 *
 * 接口依据：services/push-custom.js、routes/push-custom.js、services/push-engine.js
 */
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');

const APP = require('../_env').SERVER_DIR;
const NM = path.join(APP, 'node_modules');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-custom-push-'));
const STORAGE = path.join(TMP, 'storage');
const ASSETS = path.join(TMP, 'assets');
fs.mkdirSync(STORAGE, { recursive: true });
fs.mkdirSync(ASSETS, { recursive: true });
fs.copyFileSync(path.join(APP, 'data', 'checkup_schedule.json'), path.join(ASSETS, 'checkup_schedule.json'));

process.env.STORAGE_DIR = STORAGE;
process.env.DATA_DIR = STORAGE;
process.env.ASSETS_DIR = ASSETS;
process.env.DATABASE_PATH = path.join(STORAGE, 'pregnancy-journal.db');
process.env.APP_MODE = 'dev';

const express = require(path.join(NM, 'express'));
const db = require(path.join(APP, 'db.js'));
const log = require(path.join(APP, 'logger.js'));

let pass = 0, fail = 0;
const results = [];
function check(name, cond, extra) {
  if (cond) { pass++; results.push(`  ✔ ${name}`); }
  else { fail++; results.push(`  ✘ ${name}${extra ? '  ← ' + extra : ''}`); }
}

// ---- 模拟对端接口 ----
const hits = { byPath: {}, lastRaw: '', lastBody: null, lastHeaders: null, lastMethod: '', lastUrl: '' };
const mock = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    hits.byPath[req.url] = (hits.byPath[req.url] || 0) + 1;
    hits.lastRaw = body;
    hits.lastHeaders = req.headers;
    hits.lastMethod = req.method;
    hits.lastUrl = req.url;
    try { hits.lastBody = JSON.parse(body); } catch { hits.lastBody = body; }

    const json = (obj, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.startsWith('/hook/ok')) return json({ code: 0, msg: 'sent' });
    if (req.url.startsWith('/hook/plain')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end('ok'); }
    if (req.url.startsWith('/hook/code1')) return json({ code: 1, msg: 'token invalid' });
    if (req.url.startsWith('/hook/strcode')) return json({ code: '0' });
    if (req.url.startsWith('/hook/500')) return json({ code: 0 }, 500);
    if (req.url.startsWith('/hook/redirect')) { res.writeHead(302, { Location: '/hook/ok' }); return res.end(); }
    // 预设协议（多条 Bark）用：Bark 成功 = JSON code:200；失败用 code:400 而不改 HTTP 状态
    if (req.url.startsWith('/hook/barkfail')) return json({ code: 400, message: 'bad key' });
    if (req.url.startsWith('/hook/bark2')) return json({ code: 200, message: 'success' });
    if (req.url.startsWith('/hook/bark')) return json({ code: 200, message: 'success' });
    if (req.url.startsWith('/hook/wecom')) return json({ errcode: 0, errmsg: 'ok' });
    if (req.url.startsWith('/hook/a')) return json({ code: 0 });
    if (req.url.startsWith('/hook/b')) return json({ code: 0 });
    if (req.url.startsWith('/hook/get')) return json({ code: 0 });
    res.writeHead(404); res.end('not found');
  });
});

// 🔴 动态端口：固定端口会被本机其它进程占用，套件会以 Unhandled 'error' 直接退出（长期假红）
let BASE;

function resetHits() {
  for (const k of Object.keys(hits.byPath)) delete hits.byPath[k];
  hits.lastRaw = ''; hits.lastBody = null; hits.lastHeaders = null; hits.lastMethod = ''; hits.lastUrl = '';
}

(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  BASE = `http://127.0.0.1:${mock.address().port}`;
  await db.initDb();
  log.init(path.join(STORAGE, 'logs'));

  const app = express();
  app.use(express.json());
  app.use('/api/v1', require(path.join(APP, 'routes', 'push-custom.js')));
  app.use('/api/v1', require(path.join(APP, 'routes', 'push.js')));
  const api = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const API = `http://127.0.0.1:${api.address().port}/api/v1`;

  async function call(method, url, body) {
    return new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = http.request(API + url, {
        method,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      }, (res) => {
        let b = ''; res.setEncoding('utf8');
        res.on('data', (c) => { b += c; });
        res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({ raw: b }); } });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  // ---- 造数据（每日看板要它才有内容）----
  const P1 = 'preg-custom-1';
  db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)', [P1, '2026-01-01', '2026-10-08']);
  const tomorrow = new Date(Date.now() + 86400000);
  const p2 = (n) => String(n).padStart(2, '0');
  const tomorrowStr = `${tomorrow.getFullYear()}-${p2(tomorrow.getMonth() + 1)}-${p2(tomorrow.getDate())}`;
  db.run('INSERT INTO schedule_dates (pregnancy_id, schedule_id, checkup_date) VALUES (?,?,?)', [P1, 'cs_003', tomorrowStr]);
  db.run('INSERT INTO reminder (id, pregnancy_id, title, trigger_date, is_completed) VALUES (?,?,?,?,0)',
    ['rm-c1', P1, '记得吃叶酸', tomorrowStr + ' 09:00:00']);

  const storePath = path.join(STORAGE, 'push-custom.json');
  const readStore = () => JSON.parse(fs.readFileSync(storePath, 'utf-8'));

  // ========== 1. 地址守卫（SSRF） ==========
  let r = await call('POST', '/push/custom', { name: '内网', url: BASE + '/hook/ok' });
  check('回环地址默认被拒绝（SSRF 加固）', r.code !== 0 && /内网|本机/.test(r.message), JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: '内网', url: 'http://192.168.1.50:8123/api/webhook/x' });
  check('192.168.x 默认被拒绝', r.code !== 0, JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: '内网', url: 'http://10.0.0.5/hook' });
  check('10.x 默认被拒绝', r.code !== 0, JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: '元数据', url: 'http://169.254.169.254/latest/meta-data', allow_private: true });
  check('云元数据地址即使 allow_private 也不放行', r.code !== 0 && /元数据/.test(r.message), JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: 'bad', url: 'ftp://example.com/x' });
  check('非 http(s) 协议被拒绝', r.code !== 0, JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: 'bad', url: 'https://example.com/{{nope}}' });
  check('未知占位符在保存时就报错（不静默原样发出）', r.code !== 0 && /占位符/.test(r.message), JSON.stringify(r));
  r = await call('POST', '/push/custom', { name: 'bad', url: 'https://example.com/x', body_template: 'x={{txt}}' });
  check('模板里写错占位符名被拒绝', r.code !== 0 && /占位符/.test(r.message), JSON.stringify(r));
  r = await call('POST', '/push/custom', {
    name: 'bad', url: 'https://example.com/x', headers: { 'Content-Length': '1' },
  });
  check('请求头里不许改 Content-Length（错帧）', r.code !== 0 && /Content-Length/.test(r.message), JSON.stringify(r));

  // ========== 2. 新建 + 默认 JSON 模板 ==========
  r = await call('POST', '/push/custom', {
    name: '家里接口', url: BASE + '/hook/ok', allow_private: true,
    headers: { Authorization: 'Bearer t0ken' },
  });
  check('allow_private=true 时内网地址可保存', r.code === 0, JSON.stringify(r));
  const ep1 = r.data && r.data.id;
  check('返回的渠道 key 形如 custom:cp_xxxxxxxx', /^custom:cp_[0-9a-f]{8}$/.test(r.data && r.data.channel), r.data && r.data.channel);
  check('返回地址已脱敏（不含端口明文）', r.data && !String(r.data.url_masked).includes(String(mock.address().port)), r.data && r.data.url_masked);

  resetHits();
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('手动推送成功', r.code === 0, JSON.stringify(r));
  check('默认模板发出 {title, text} JSON',
    hits.lastBody && typeof hits.lastBody.title === 'string' && typeof hits.lastBody.text === 'string',
    JSON.stringify(hits.lastBody).slice(0, 140));
  check('正文首行做标题', hits.lastBody && /产检|孕|提醒/.test(hits.lastBody.title), hits.lastBody && hits.lastBody.title);
  check('正文含产检与提醒内容', hits.lastBody && hits.lastBody.text.includes('产检') && hits.lastBody.text.includes('叶酸'));
  check('自定义请求头透传（Authorization）', hits.lastHeaders && hits.lastHeaders.authorization === 'Bearer t0ken', hits.lastHeaders && hits.lastHeaders.authorization);
  check('Content-Length 由程序计算（用户填的 1 被忽略）',
    hits.lastHeaders && Number(hits.lastHeaders['content-length']) > 10, hits.lastHeaders && hits.lastHeaders['content-length']);
  let row = db.queryOne("SELECT * FROM push_log WHERE push_type='daily' ORDER BY created_at DESC LIMIT 1");
  check('推送记录 channel = custom:<id>', row && row.channel === 'custom:' + ep1, row && row.channel);
  check('日志标记 success', row && row.status === 'success', row && row.status);

  // 记录接口按出口隔离
  r = await call('GET', '/push/custom/' + ep1 + '/logs');
  check('单出口推送记录可取', r.code === 0 && Array.isArray(r.data) && r.data.length >= 1, JSON.stringify(r).slice(0, 160));

  // ========== 3. 成功判据 ==========
  // 3.1 只看 HTTP 状态：对端回纯文本 ok 也算成功
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/plain', success_rule: { type: 'http' } });
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('对端只回 "ok" 纯文本时仍算成功（不苛求 JSON）', r.code === 0, JSON.stringify(r));

  // 3.2 JSON 字段核对
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/strcode', success_rule: { type: 'json', path: 'code', equals: 0 } });
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('字段是字符串 "0" 时按宽松比较仍算成功', r.code === 0, JSON.stringify(r));

  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/code1', success_rule: { type: 'json', path: 'code', equals: 0 } });
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('字段不符判失败并说明原因', r.code !== 0 && /code/.test(r.message), JSON.stringify(r));

  // ========== 4. 失败不空转 ==========
  // 4.1 成功判据不符 = permanent（业务错误重试也没用）
  resetHits();
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/code1', success_rule: { type: 'json', path: 'code', equals: 0 } });
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('业务字段不符判失败', r.code !== 0, JSON.stringify(r));
  check('业务字段不符只打 1 次（不空转重试）', hits.byPath['/hook/code1'] === 1, hits.byPath['/hook/code1']);

  // 4.2 HTTP 4xx = permanent（与内置渠道同一套判据）
  resetHits();
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/nope', success_rule: { type: 'http' } });
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('HTTP 404 判失败并带状态码', r.code !== 0 && /404/.test(r.message), JSON.stringify(r));
  check('HTTP 404 只打 1 次（permanent 不重试）', hits.byPath['/hook/nope'] === 1, hits.byPath['/hook/nope']);

  // ========== 5. 模板：原样文本 / GET 查询串 ==========
  await call('PUT', '/push/custom/' + ep1, {
    url: BASE + '/hook/ok', method: 'POST', success_rule: { type: 'http' },
    body_template: 'text={{text_raw}}&title={{title_raw}}',
  });
  resetHits();
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('原样占位符发 form 风格正文', r.code === 0 && typeof hits.lastBody === 'string' && /^text=[\s\S]+&title=/.test(hits.lastBody), String(hits.lastBody).slice(0, 120));
  check('form 正文里没有 JSON 引号', typeof hits.lastBody === 'string' && !hits.lastBody.includes('\\"'));

  await call('PUT', '/push/custom/' + ep1, {
    url: BASE + '/hook/get', method: 'GET', success_rule: { type: 'http' },
    body_template: 'text={{text_url}}&title={{title_url}}',
  });
  resetHits();
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('GET 方式推送成功', r.code === 0, JSON.stringify(r));
  check('GET 的模板进了查询串', hits.lastMethod === 'GET' && /^\/hook\/get\?text=/.test(hits.lastUrl), hits.lastUrl);
  check('GET 请求体为空', !hits.lastRaw, String(hits.lastRaw).slice(0, 40));
  check('GET 查询串已 URL 编码（无裸露换行）', !/[\s]/.test(hits.lastUrl), hits.lastUrl.slice(0, 120));

  // ========== 6. 内容上限截断 ==========
  await call('PUT', '/push/custom/' + ep1, {
    url: BASE + '/hook/ok', method: 'POST', success_rule: { type: 'http' },
    body_template: '{"title":{{title}},"text":{{text}}}', text_limit_bytes: 300,
  });
  resetHits();
  r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
  check('截断后仍推送成功', r.code === 0, JSON.stringify(r));
  check('截断后请求体远小于原始正文（<1200 字节）', hits.lastRaw && Buffer.byteLength(hits.lastRaw, 'utf8') < 1200, hits.lastRaw && Buffer.byteLength(hits.lastRaw, 'utf8'));

  // ========== 7. 多出口并存 + 单独开关 ==========
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/a', text_limit_bytes: 4000 });
  r = await call('POST', '/push/custom', { name: '办公室', url: BASE + '/hook/b', allow_private: true });
  const ep2 = r.data && r.data.id;
  check('可添加第二条出口', r.code === 0 && !!ep2, JSON.stringify(r));

  resetHits();
  r = await call('POST', '/push/daily-push', { pregnancy_id: P1 });
  check('一次手动推送覆盖到两条自定义出口', r.code === 0 && hits.byPath['/hook/a'] === 1 && hits.byPath['/hook/b'] === 1,
    JSON.stringify(hits.byPath));

  // 关掉第二条 → 只推第一条
  await call('PUT', '/push/custom/' + ep2, { enabled: false });
  resetHits();
  r = await call('POST', '/push/daily-push', { pregnancy_id: P1 });
  check('关闭的出口不再收到推送', r.code === 0 && hits.byPath['/hook/a'] === 1 && !hits.byPath['/hook/b'],
    JSON.stringify(hits.byPath));
  await call('PUT', '/push/custom/' + ep2, { enabled: true });

  // GET /push/channels 要能看到自定义出口
  r = await call('GET', '/push/channels');
  const chKeys = (r.data || []).map((c) => c.channel);
  check('/push/channels 里包含自定义出口', chKeys.includes('custom:' + ep1) && chKeys.includes('custom:' + ep2), JSON.stringify(chKeys));

  // ========== 8. 配置文件坏掉：不能连坐内置渠道 ==========
  const good = fs.readFileSync(storePath, 'utf-8');
  fs.writeFileSync(storePath, '{ 这不是 JSON');
  r = await call('GET', '/push/channels');
  check('配置文件损坏时 /push/channels 仍返回内置 4 个渠道', r.code === 0 && (r.data || []).length === 4, JSON.stringify(r).slice(0, 160));
  r = await call('GET', '/push/custom');
  check('配置文件损坏时自定义列表明确报错（不假装为空）', r.code !== 0, JSON.stringify(r));
  fs.writeFileSync(storePath, good);

  // ========== 9. 上限 ==========
  let created = [];
  let limitHit = null;
  for (let i = 0; i < 25; i++) {
    const rr = await call('POST', '/push/custom', { name: 'bulk' + i, url: BASE + '/hook/ok', allow_private: true });
    if (rr.code === 0) created.push(rr.data.id);
    else { limitHit = rr; break; }
  }
  check('出口数量有上限（不会无限增长拖慢心跳）', !!limitHit && /最多/.test(limitHit.message), limitHit && limitHit.message);
  check('上限为 20 条（含前面已建的 2 条）', created.length === 18, created.length);
  for (const id of created) await call('DELETE', '/push/custom/' + id);
  r = await call('GET', '/push/custom');
  check('批量删除后回到 2 条', r.code === 0 && r.data.endpoints.length === 2, JSON.stringify(r.data && r.data.endpoints.length));

  // ========== 10. 删除 ==========
  r = await call('DELETE', '/push/custom/' + ep2);
  check('删除出口成功', r.code === 0, JSON.stringify(r));
  r = await call('DELETE', '/push/custom/' + ep2);
  check('重复删除给出明确原因', r.code !== 0 && /不存在/.test(r.message), JSON.stringify(r));
  r = await call('POST', '/push/custom/' + ep2 + '/test', {});
  check('已删除的出口测试发送被拒绝', r.code !== 0, JSON.stringify(r));

  // ========== 11. 测试发送走完整链路（写记录） ==========
  await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/ok' });
  resetHits();
  r = await call('POST', '/push/custom/' + ep1 + '/test', {});
  check('测试发送成功', r.code === 0, JSON.stringify(r));
  row = db.queryOne("SELECT * FROM push_log WHERE push_type='test' ORDER BY created_at DESC LIMIT 1");
  check('测试发送也写进推送记录', row && row.channel === 'custom:' + ep1, row && row.channel);

  // ========== 12. 地址被重定向：不空转、给可操作提示 ==========
// 「检查完善」补：旧代码把 302 当普通失败 → 重试 4 次（1s+3s+8s ≈ 12 秒）打同一个会重定向的
// 地址，永不成功；文案只有「HTTP 302」，用户不知道该改什么。而且**不能自动跟随**——
// 跟过去等于绕过保存时的出站地址守卫（对端可以把请求引到内网）。
await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/redirect', success_rule: { type: 'http' } });
resetHits();
r = await call('POST', '/push/custom/' + ep1 + '/daily-push', { pregnancy_id: P1 });
check('重定向判失败，并提示改成最终地址', r.code !== 0 && /重定向/.test(r.message), JSON.stringify(r));
check('重定向只打 1 次（permanent，不空转 12 秒）', hits.byPath['/hook/redirect'] === 1, hits.byPath['/hook/redirect']);
check('不自动跟随重定向（跟过去等于绕过出站守卫）', !hits.byPath['/hook/ok'], JSON.stringify(hits.byPath));
await call('PUT', '/push/custom/' + ep1, { url: BASE + '/hook/ok' });

// ========== 13. 出站守卫的不变量：关掉「允许内网」不能把已存的内网地址留在库里 ==========
// 旧代码只校验「本次提交的字段」：地址没传就跳过判定 ⇒ 库里留下「内网地址 + 不允许内网」，
// 每分钟心跳照打内网，而设置页显示「不允许内网」—— 守卫没守住它自己声明的不变量。
r = await call('PUT', '/push/custom/' + ep1, { allow_private: false });
check('内网地址 + 关掉允许内网 被拒绝', r.code !== 0 && /内网|本机/.test(r.message), JSON.stringify(r));
r = await call('GET', '/push/custom');
const kept = ((r.data && r.data.endpoints) || []).find((e) => e.id === ep1) || {};
check('被拒绝的保存没有把已有配置改坏（allow_private 仍为 true）', kept.allow_private === true, JSON.stringify(kept.allow_private));
r = await call('PUT', '/push/custom/' + ep1, { name: '家里接口' });
check('只改名字不会被误伤（不变量只在真的冲突时拦）', r.code === 0, JSON.stringify(r));

// ========== 14. 推送记录能分清是哪条出口 ==========
// 多出口才有这个需求：以前三条出口的记录在页面上全叫「自定义推送」，失败也看不出是哪条。
r = await call('GET', '/push/logs?filter=all&limit=200');
const allLogs = (r.data || []);
const mine = allLogs.filter((l) => l.channel === 'custom:' + ep1);
check('推送记录里自定义出口带用户填的名字', mine.length > 0 && mine.every((l) => l.channel_name === '家里接口'),
  JSON.stringify((mine[0] || {}).channel_name));
const gone = allLogs.filter((l) => l.channel === 'custom:' + ep2);
check('已删除出口的历史记录显示「已删除」，而不是一串 cp_id',
  gone.length > 0 && gone.every((l) => l.channel_name === '自定义推送（已删除）'),
  JSON.stringify((gone[0] || {}).channel_name));
const builtInRows = allLogs.filter((l) => !String(l.channel || '').startsWith('custom:'));
check('内置渠道的记录也有显示名（不是空字段）', builtInRows.every((l) => !!l.channel_name),
  JSON.stringify((builtInRows[0] || {}).channel_name));
r = await call('GET', '/push/custom/' + ep1 + '/logs');
check('单出口记录接口同样带 channel_name', (r.data || []).length > 0 && r.data.every((l) => l.channel_name === '家里接口'),
  JSON.stringify((r.data || [])[0] && r.data[0].channel_name));

// ========== 15. 同一种通道要能配多条（用户原话：多个 Bark） ==========
// 内置 Bark 只有一份配置，第二台手机就无处可填；让用户拿通用模板自己拼 Bark 的
// {title, body} 又是无谓门槛 —— 协议本来就在，只是被「单实例」限制住了。
r = await call('POST', '/push/custom', {
  preset: 'bark', name: '爸爸手机', url: BASE + '/hook/bark', allow_private: true,
});
const b1 = r.data && r.data.id;
check('可以按 Bark 类型新建（只填地址，不写模板）', r.code === 0 && !!b1, JSON.stringify(r).slice(0, 200));
check('按类型建的出口带 preset 与类型名', r.data && r.data.preset === 'bark' && r.data.preset_name === 'Bark', JSON.stringify(r.data && [r.data.preset, r.data.preset_name]));
check('类型出口不使用模板（模板字段为空）', r.data && r.data.body_template === '', JSON.stringify(r.data && r.data.body_template));
check('内容上限跟随协议（Bark 3500，不接用户填的值）',
  r.data && r.data.text_limit_bytes === 3500 && r.data.method === 'POST', JSON.stringify(r.data && [r.data.text_limit_bytes, r.data.method]));

r = await call('POST', '/push/custom', {
  preset: 'bark', name: '妈妈手机', url: BASE + '/hook/bark2', allow_private: true,
});
const b2 = r.data && r.data.id;
check('可以再加一条同类型出口（第二个 Bark）', r.code === 0 && !!b2, JSON.stringify(r).slice(0, 160));

resetHits();
r = await call('POST', '/push/daily-push', { pregnancy_id: P1 });
check('一次推送两台手机的 Bark 都收到', r.code === 0 && hits.byPath['/hook/bark'] === 1 && hits.byPath['/hook/bark2'] === 1,
  JSON.stringify(hits.byPath));
check('发的是 Bark 协议体 {title, body}（不是通用模板）',
  hits.lastBody && typeof hits.lastBody.title === 'string' && typeof hits.lastBody.body === 'string' && !('text' in hits.lastBody),
  JSON.stringify(hits.lastBody).slice(0, 140));

// 判据必须是 Bark 的（code=200），不是「HTTP 2xx 即成功」—— 否则对端报错也会被当成功
resetHits();
await call('PUT', '/push/custom/' + b1, { url: BASE + '/hook/barkfail' });
r = await call('POST', '/push/custom/' + b1 + '/daily-push', { pregnancy_id: P1 });
check('Bark 返回 code=400 时判失败（用的是 Bark 自己的判据）', r.code !== 0 && /Bark/.test(r.message), JSON.stringify(r));
check('Bark 业务错误只打 1 次（permanent 不空转）', hits.byPath['/hook/barkfail'] === 1, hits.byPath['/hook/barkfail']);

// 地址形状也用内置那一份判据：Bark 地址必须有 Key 段
r = await call('POST', '/push/custom', { preset: 'bark', name: 'no-key', url: BASE + '/', allow_private: true });
check('Bark 类型缺 Key 段被拒绝（复用内置地址校验）', r.code !== 0 && /Key/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { preset: 'wecom', name: 'x', url: BASE + '/hook/wecom', allow_private: true });
check('企业微信类型要求 qyapi 地址（不对的地址直接拒）', r.code !== 0 && /企业微信/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { preset: 'nosuch', name: 'x', url: BASE + '/hook/ok', allow_private: true });
check('不认识的类型被拒绝', r.code !== 0 && /不支持/.test(r.message), JSON.stringify(r));

// 从类型切回通用模板：不能留下「preset 空了、模板还是空串」的坏状态
r = await call('PUT', '/push/custom/' + b2, { preset: '' });
check('从 Bark 类型切回自定义时模板恢复默认 JSON 模板',
  r.code === 0 && /^\{"title":/.test(String(r.data && r.data.body_template)), JSON.stringify(r.data && r.data.body_template));

// 收尾：把这两条删掉，后面的套件状态不受影响
await call('DELETE', '/push/custom/' + b1);
await call('DELETE', '/push/custom/' + b2);

// ========== 16. 写操作必须挂 requireAdmin ==========
// dev 模式下网关闸门整体放行（requireAdmin 第一行就 next），所以发请求验不出「有没有挂」。
// 这里改查路由表结构：挂了的 route.stack 至少 2 层（requireAdmin + 处理器），
// 谁把中间件删了这条立刻红 —— 不是恒真的自证。
const customRouter = require(path.join(APP, 'routes', 'push-custom.js'));
const routeLayers = (customRouter.stack || [])
  .filter((l) => l.route)
  .map((l) => ({ path: l.route.path, methods: Object.keys(l.route.methods).map((m) => m.toUpperCase()), depth: l.route.stack.length }));
const writeRoutes = [
  ['POST', '/push/custom'],
  ['PUT', '/push/custom/:id'],
  ['DELETE', '/push/custom/:id'],
];
for (const [method, p] of writeRoutes) {
  const hit = routeLayers.find((r) => r.path === p && r.methods.includes(method));
  check(`${method} ${p} 挂了 requireAdmin（中间件栈 ≥2 层）`, !!hit && hit.depth >= 2, hit ? `depth=${hit.depth}` : '路由不存在');
}

// ========== 17. 完善项：健壮性 / 脱敏 / 预设细节 ==========
// 17.1 空模板不能存：空 body 发出去对端只回 400，用户还以为是对方挂了
r = await call('PUT', '/push/custom/' + ep1, { body_template: '   ' });
check('空白请求体模板被拒绝', r.code !== 0 && /模板不能为空/.test(r.message), JSON.stringify(r));

// 17.2 名称必填 + 唯一（记录页要靠名字分清是哪条出口）
r = await call('POST', '/push/custom', { url: BASE + '/hook/ok', allow_private: true });
check('新建时名称为必填（不再静默叫「自定义推送」）', r.code !== 0 && /名称/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { name: '家里接口', url: BASE + '/hook/ok', allow_private: true });
check('重名出口被拒绝', r.code !== 0 && /叫「家里接口」/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { name: '临时出口', url: BASE + '/hook/ok', allow_private: true });
const epTmp = r.data && r.data.id;
check('换个名字就能建（重名拦截不是一刀切）', r.code === 0 && !!epTmp, JSON.stringify(r).slice(0, 160));
r = await call('PUT', '/push/custom/' + epTmp, { name: '家里接口' });
check('改名撞到已有出口同样被拒绝', r.code !== 0 && /叫「家里接口」/.test(r.message), JSON.stringify(r));

// 17.3 预设类型也能带自定义请求头（自建 Bark 挂在带鉴权的反代后面）
r = await call('POST', '/push/custom', {
  preset: 'bark', name: '带鉴权的 Bark', url: BASE + '/hook/bark', allow_private: true,
  headers: { Authorization: 'Bearer hdr-token' },
});
const bHdr = r.data && r.data.id;
check('Bark 类型可带自定义请求头（headers_count=1）', r.code === 0 && r.data.headers_count === 1, JSON.stringify(r).slice(0, 200));
resetHits();
r = await call('POST', '/push/custom/' + bHdr + '/daily-push', { pregnancy_id: P1 });
check('Bark 类型的请求真的带上了自定义请求头',
  r.code === 0 && hits.lastHeaders && hits.lastHeaders.authorization === 'Bearer hdr-token',
  JSON.stringify([r, hits.lastHeaders && hits.lastHeaders.authorization]).slice(0, 200));
await call('DELETE', '/push/custom/' + bHdr);

// 17.3b 只切类型不传地址：预设的地址形状也要拿「最终生效的地址」复检
// （否则一条地址没有 Key 段的普通出口，PUT {preset:'bark'} 就能变成「Bark + 无 Key 地址」）
r = await call('POST', '/push/custom', { name: '无路径出口', url: BASE + '/', allow_private: true });
const epNoPath = r.data && r.data.id;
check('可建一条地址没有路径段的普通出口（供下一步切类型用）', r.code === 0 && !!epNoPath, JSON.stringify(r).slice(0, 160));
r = await call('PUT', '/push/custom/' + epNoPath, { preset: 'bark' });
check('只切类型不传地址：仍按 Bark 的地址形状复检（缺 Key 被拒）', r.code !== 0 && /Key/.test(r.message), JSON.stringify(r));
await call('DELETE', '/push/custom/' + epNoPath);

// 17.4 脱敏：只留「协议 + 主机名」，路径 / 端口 / 查询串全打码
// 旧实现留「首 18 + 尾 8」：Bark 的 Key、企业微信的 key 全在路径里，尾巴等于把密钥回递给前端。
r = await call('GET', '/push/custom');
const ep1Row = ((r.data && r.data.endpoints) || []).find((e) => e.id === ep1) || {};
check('列表里的脱敏地址只留协议+主机名', ep1Row.url_masked === 'http://127.0.0.1/****', ep1Row.url_masked);
r = await call('GET', '/push/channels');
const chRow = (r.data || []).find((c) => c.channel === 'custom:' + ep1) || {};
check('/push/channels 对自定义出口同样只回「协议+主机名」', chRow.webhook_url_masked === 'http://127.0.0.1/****', chRow.webhook_url_masked);
check('脱敏地址里不含路径与端口', !String(chRow.webhook_url_masked).includes('hook') && !String(chRow.webhook_url_masked).includes(String(mock.address().port)),
  chRow.webhook_url_masked);

// 17.5 已删除出口：重试给明确文案；/logs 仍按该出口过滤（不把全渠道记录冒充成它的）
await call('PUT', '/push/custom/' + epTmp, { url: BASE + '/hook/nope', success_rule: { type: 'http' } });
await call('POST', '/push/custom/' + epTmp + '/daily-push', { pregnancy_id: P1 });
r = await call('GET', '/push/custom/' + epTmp + '/logs');
const failedTmp = (r.data || []).find((l) => l.status === 'failed');
check('临时出口留下一条失败记录（供下面删后重试用）', !!failedTmp, JSON.stringify((r.data || [])[0] || null).slice(0, 160));
await call('DELETE', '/push/custom/' + epTmp);
r = await call('POST', '/push/retry/' + (failedTmp ? failedTmp.id : 'none'));
check('重试已删除出口的记录给出可对上的文案', r.code !== 0 && /自定义推送已删除/.test(r.message), JSON.stringify(r));
r = await call('GET', '/push/custom/' + epTmp + '/logs');
check('已删除出口的 /logs 仍只返回该出口自己的记录',
  r.code === 0 && (r.data || []).length > 0 && r.data.every((l) => l.channel === 'custom:' + epTmp),
  JSON.stringify((r.data || []).map((l) => l.channel).slice(0, 5)));

// 17.6 预设失效（旧版本/手改文件里的未知 preset）: 回落为自定义 + 默认模板，不能留空模板
const storeNow = readStore();
storeNow.endpoints.push({ id: 'cp_deadbeef', preset: 'nosuch', name: '失效预设', url: 'https://example.com/hook/x', body_template: '' });
fs.writeFileSync(storePath, JSON.stringify(storeNow));
r = await call('GET', '/push/custom');
const dead = ((r.data && r.data.endpoints) || []).find((e) => e.id === 'cp_deadbeef') || {};
check('失效的 preset 回落为自定义（不报错、不消失）', r.code === 0 && dead.preset === '', JSON.stringify(dead).slice(0, 160));
check('失效 preset 的空模板兜回默认模板（不会发空 body）',
  dead.body_template === '{"title":{{title}},"text":{{text}}}', JSON.stringify(dead.body_template));
const cleanStore = readStore();
cleanStore.endpoints = cleanStore.endpoints.filter((e) => e.id !== 'cp_deadbeef');
fs.writeFileSync(storePath, JSON.stringify(cleanStore));

// 17.7 飞书加签密钥：可设、可清（secret=''）、不传则保留；明文永不回传
const fsUrl = 'https://open.feishu.cn/open-apis/bot/v2/hook/test-hook-uuid';
r = await call('POST', '/push/custom', { preset: 'feishu', name: '飞书群', url: fsUrl, secret: 's3cr3t', enabled: false });
const fsEp = r.data && r.data.id;
check('飞书类型可设置加签密钥', r.code === 0 && r.data.secret_set === true, JSON.stringify(r).slice(0, 240));
check('接口不回传密钥明文', r.data && r.data.secret === undefined && !JSON.stringify(r.data).includes('s3cr3t'), JSON.stringify(r.data).slice(0, 200));
r = await call('PUT', '/push/custom/' + fsEp, { name: '飞书群' });
check('不传 secret 时保留已设置的密钥（留空≠清除）', r.code === 0 && r.data.secret_set === true, JSON.stringify(r).slice(0, 200));
r = await call('PUT', '/push/custom/' + fsEp, { secret: '' });
check('显式传 secret="" 可清除已设置的密钥', r.code === 0 && r.data.secret_set === false, JSON.stringify(r).slice(0, 200));
r = await call('PUT', '/push/custom/' + fsEp, { secret: 'again' });
check('可重新设置密钥', r.code === 0 && r.data.secret_set === true, JSON.stringify(r).slice(0, 200));
await call('DELETE', '/push/custom/' + fsEp);

// ========== 18. 出站守卫的 IPv6 矩阵（2026-12-22 第 119 轮：真解析，不再前缀猜测）==========
// 旧实现只比字符串前缀，实测漏拦 [::ffff:127.0.0.1]（URL 归一成 [::ffff:7f00:1]）等一票内嵌 IPv4，
// 又把 fcm.googleapis.com / fd.example.com 这种 fc/fd 开头的域名误杀。这里把矩阵钉死。
const guard = require(path.join(APP, 'services', 'url-guard.js'));
const BLOCK_CASES = [
  ['::1', 'loopback'], ['::', 'loopback'], ['fc00::1', 'ipv6local'], ['fd12:3456::1', 'ipv6local'],
  ['fe80::1', 'ipv6local'], ['febf::1', 'ipv6local'], ['fe90::1', 'ipv6local'], ['fec0::1', 'ipv6local'],
  ['::ffff:7f00:1', 'loopback'], ['::ffff:127.0.0.1', 'loopback'], ['::ffff:a00:1', 'private'],
  ['::ffff:c0a8:101', 'private'], ['::ffff:a9fe:a9fe', 'metadata'], ['::ffff:169.254.169.254', 'metadata'],
  ['64:ff9b::7f00:1', 'loopback'], ['64:ff9b::a9fe:a9fe', 'metadata'], ['64:ff9b:1::1', 'ipv6local'],
  ['2002:7f00:1::', 'loopback'], ['2002:a9fe:a9fe::', 'metadata'],
  ['2001:0:4136:e378:8000:63bf:3fff:fdd2', 'ipv6local'], ['ff02::1', 'ipv6local'],
];
for (const [h, kind] of BLOCK_CASES) {
  const v = guard.classifyHost(h);
  check(`IPv6 守卫拦 ${h}（kind=${kind}）`, v.blocked === true && v.kind === kind, JSON.stringify(v));
}
const ALLOW_CASES = ['8.8.8.8', 'fcm.googleapis.com', 'fd.example.com', '2606:4700::1111', '[2606:4700::1111]', '::ffff:808:808'];
for (const h of ALLOW_CASES) {
  const v = guard.classifyHost(h);
  check(`IPv6 守卫放行 ${h}（公网/域名不误杀）`, v.blocked === false, JSON.stringify(v));
}
check('元数据的内嵌形态：allowPrivate 也不放行',
  guard.isAllowedHost('::ffff:a9fe:a9fe', { allowPrivate: true }).allowed === false);
check('allowPrivate 可放行内嵌私网（用户自家接口）',
  guard.isAllowedHost('::ffff:a00:1', { allowPrivate: true }).allowed === true
  && guard.isAllowedHost('fd00::1', { allowPrivate: true }).allowed === true);
check('非法 IPv6 字面量 fail-closed（allowPrivate 也不放）',
  guard.classifyHost(':::1').blocked === true && guard.isAllowedHost(':::1', { allowPrivate: true }).allowed === false);
check('URL 归一后的主机名同样拦住（[::ffff:127.0.0.1] → [::ffff:7f00:1]）',
  guard.classifyHost(new URL('http://[::ffff:127.0.0.1]/hook').hostname).blocked === true
  && guard.classifyHost(new URL('http://[::ffff:169.254.169.254]/latest').hostname).kind === 'metadata');

// 18.2 HTTP 层：保存就拒（和 IPv4 用同一套文案），不是只在单元层拦
r = await call('POST', '/push/custom', { name: '映射回环', url: 'http://[::ffff:127.0.0.1]/hook/ok' });
check('POST /push/custom：[::ffff:127.0.0.1] 默认被拒且文案可读',
  r.code !== 0 && /内网|本机/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { name: '链路本地', url: 'http://[febf::1]/hook/ok' });
check('POST /push/custom：[febf::1]（fe80::/10 内）被拒', r.code !== 0 && /内网|本机/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { name: '映射元数据', url: 'http://[::ffff:169.254.169.254]/latest/meta-data', allow_private: true });
check('POST /push/custom：[::ffff:169.254.169.254] 即使 allow_private 也按元数据拒',
  r.code !== 0 && /元数据/.test(r.message), JSON.stringify(r));
r = await call('POST', '/push/custom', { name: 'fc 开头域名', url: 'https://fcm.googleapis.com/fcm/send/demo' });
check('POST /push/custom：fcm.googleapis.com 这类 fc 开头域名不被误杀（可保存）',
  r.code === 0, JSON.stringify(r).slice(0, 200));
if (r.code === 0 && r.data && r.data.id) await call('DELETE', '/push/custom/' + r.data.id);

console.log(results.join('\n'));
  console.log(`\n==== 自定义推送出口：${pass} 通过 / ${fail} 失败 ====`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  // 崩了也要把已跑出的断言打出来，否则只看到 FATAL，不知道红在哪
  console.log(results.join('\n'));
  console.error('FATAL', e);
  process.exit(1);
});