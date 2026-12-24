'use strict';
/**
 * 自定义推送渠道（多条 API 出口）
 *
 * 【为什么需要（2026-12-22）】
 * 内置四个渠道（企业微信 / 飞书 / 钉钉 / Bark）覆盖的是「大厂机器人」，
 * 但用户手里往往还有别的出口：Home Assistant 的 webhook、ntfy、Server 酱、
 * 自己写的一个 HTTP 接口……这些没法预先内置协议，只能让用户自己填。
 * 且**不止一个**：家里一条、办公室一条、自己的脚本一条，同时开。
 *
 * 【设计口径】
 *   ① 一条出口 = 一个独立渠道：channel key 为 `custom:<id>`，
 *      推送记录、开关、推送时间、失败重试全部与内置渠道同权（调度器不区分来源）；
 *   ② 配置落 `DATA_DIR/push-custom.json`，一条出口一个对象，互不影响；
 *      改坏一条不会连坐其它出口（读写都按单条做校验）；
 *   ③ 请求体用模板（`{{text}}` 等占位符）而不是固定 JSON —— 各家字段名不一样，
 *      硬编码成 `{text: ...}` 等于只支持一种服务；
 *   ④ 地址默认**拒内网/回环**（SSRF），要给自家 NAS / Home Assistant 用必须显式
 *      打开 `allow_private`；云元数据地址 169.254.169.254 无论如何都不放行。
 *
 * 【不做的事】
 *   - 不负责重试、日志、调度：那些在 push-engine.js，本模块只产出「渠道对象 + 配置」。
 *   - 不做模板引擎：只支持白名单里的几个占位符，未知占位符**保存时就报错**，
 *     不允许「以为填了变量、实际原样发出去了」这种静默失败。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('../config');
const urlGuard = require('./url-guard');

const STORE_FILE = 'push-custom.json';
const KEY_PREFIX = 'custom:';
const MAX_ENDPOINTS = 20;
const MAX_HEADERS = 10;
const MAX_BODY_TEMPLATE = 4000;
const DEFAULT_TEXT_LIMIT = 4000;
const MIN_TEXT_LIMIT = 200;
const MAX_TEXT_LIMIT = 20000;

const DEFAULT_BODY_TEMPLATE = '{"title":{{title}},"text":{{text}}}';
const METHODS = ['POST', 'PUT', 'PATCH', 'GET'];

/**
 * 「类型」（预设协议）表：由 push-engine 在加载时注入它的 CHANNELS。
 *
 * 【为什么需要】
 * 用户说的「多个自定义 API」不只是「多门自己写的接口」，更常见的是
 * **同一种通道要配多条**：爸爸手机一个 Bark、妈妈手机一个 Bark、书房一个 ntfy。
 * 内置渠道各自只有一份配置（一个 bark.json），第二个 Bark 就无处可填；
 * 让用户拿通用模板自己拼 Bark 的 `{title, body}` 又是无谓的门槛 ——
 * 协议已经内置了，只是被「单实例」限制住了。
 *
 * 所以：一条出口可以声明 `preset`（bark / wecom / feishu / dingtalk），
 * 这时请求体、成功判据、重试码、内容上限**全部复用内置通道的实现**（不复制一份），
 * 用户只需填地址（飞书/钉钉再加个密钥）。preset 为空 = 通用模板模式。
 */
let presetTable = {};

function attachPresets(channels) {
  presetTable = {};
  for (const key of ['bark', 'wecom', 'feishu', 'dingtalk']) {
    if (channels && channels[key]) presetTable[key] = channels[key];
  }
}

function presetDef(name) {
  return name && presetTable[name] ? presetTable[name] : null;
}

function presetNames() {
  return Object.keys(presetTable);
}

function normalizePreset(v) {
  const p = String(v == null ? '' : v).trim();
  if (!p) return '';
  if (!presetTable[p]) throw httpError(`不支持的推送类型：${p}`);
  return p;
}

/** 给设置页用：可选类型清单（文案跟着服务端走，前端不另写一份） */
function presetOptions() {
  const out = [{ key: '', name: '自定义（通用 HTTP）', needs_secret: false, url_placeholder: 'https://example.com/webhook' }];
  const label = { bark: 'Bark（可加多条：每台手机一条）', wecom: '企业微信', feishu: '飞书', dingtalk: '钉钉' };
  for (const key of ['bark', 'wecom', 'feishu', 'dingtalk']) {
    const d = presetTable[key];
    if (!d) continue;
    out.push({
      key,
      name: label[key] || d.name,
      needs_secret: !!d.needsSecret,
      url_placeholder: d.urlPlaceholder || '',
      text_limit_bytes: d.textLimitBytes,
    });
  }
  return out;
}

/** 允许出现在模板里的占位符（保存时逐个核对，未知的报错） */
const PLACEHOLDERS = {
  text: '正文，JSON 字符串字面量（自带引号，直接放进 JSON 模板）',
  text_raw: '正文原样（用于 form-urlencoded / 纯文本）',
  text_url: '正文 URL 编码（用于 GET 查询串）',
  title: '标题，JSON 字符串字面量（自带引号）',
  title_raw: '标题原样',
  title_url: '标题 URL 编码',
  date: '今天日期 YYYY-MM-DD',
};

/** 请求头里不许用户改的字段：长度、连接、Host 由 Node 自己定，改了就是请求走私/错帧 */
const FORBIDDEN_HEADERS = new Set(['host', 'content-length', 'connection', 'transfer-encoding', 'upgrade']);

function storePath() {
  return path.join(config.DATA_DIR, STORE_FILE);
}

function httpError(message, code = 1001) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function readStore() {
  try {
    const file = storePath();
    if (!fs.existsSync(file)) return { endpoints: [] };
    const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
    const list = raw && Array.isArray(raw.endpoints) ? raw.endpoints : [];
    return { endpoints: list.map(normalizeEndpoint).filter(Boolean) };
  } catch (e) {
    // 文件坏了不能静默当空：那会让用户在设置页看到「一条出口都没了」，
    // 下一次保存还会把整份覆盖掉（等于删光）。这里抛给上层，路由层会显示错误。
    throw httpError(`读取自定义推送配置失败：${e.message}`, 1003);
  }
}

function writeStore(store) {
  const file = storePath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  // 先写临时文件再 rename：这台 NAS 上电源/容器重启都不罕见，
  // 半截 JSON 会让上面那条「读失败」直接生效（出口全部消失）。
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf-8');
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 上静默 */ }
  fs.renameSync(tmp, file);
}

/** 补齐默认值；无法识别（id 都没有）的条目直接丢弃，不把脏数据带进调度器 */
function normalizeEndpoint(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!/^cp_[0-9a-f]{8}$/.test(id)) return null;
  const limit = Number(raw.text_limit_bytes);
  const preset = presetNames().includes(String(raw.preset || '')) ? String(raw.preset) : '';
  return {
    id,
    preset,
    name: String(raw.name || '自定义推送').slice(0, 40),
    url: String(raw.url || '').trim(),
    method: preset ? 'POST' : (METHODS.includes(String(raw.method || '').toUpperCase()) ? String(raw.method).toUpperCase() : 'POST'),
    headers: (raw.headers && typeof raw.headers === 'object' && !Array.isArray(raw.headers)) ? { ...raw.headers } : {},
    // 模板为空串要兜回默认：预设类型在文件里存的就是空模板（由协议自己出请求体）；
    // 一旦 preset 因版本回退/手改而失效，空模板会让请求体变成空串（对端只回 400）——
    // 回到默认模板至少消息照常发得出去。
    body_template: preset ? '' : (typeof raw.body_template === 'string' && raw.body_template.trim() ? raw.body_template : DEFAULT_BODY_TEMPLATE),
    secret: preset ? String(raw.secret || '') : '',
    text_limit_bytes: Number.isFinite(limit) && limit >= MIN_TEXT_LIMIT && limit <= MAX_TEXT_LIMIT ? Math.floor(limit) : DEFAULT_TEXT_LIMIT,
    success_rule: normalizeRule(raw.success_rule),
    allow_private: raw.allow_private === true,
    enabled: raw.enabled !== false,
    push_checkup: raw.push_checkup !== false,
    push_daily: raw.push_daily !== false,
    push_reminder: raw.push_reminder !== false,
    push_dose: raw.push_dose === true,   // 默认关：自定义出口不一定接收「吃药」这种高频消息
    push_time: /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(raw.push_time || '')) ? String(raw.push_time) : '08:00',
    created_at: String(raw.created_at || ''),
  };
}

function normalizeRule(rule) {
  if (rule && rule.type === 'json') {
    return {
      type: 'json',
      path: String(rule.path || 'code').slice(0, 60),
      equals: rule.equals === undefined ? 0 : rule.equals,
    };
  }
  // preset 类型的判据由内置协议自己定（Bark code=200、企业微信 errcode=0…），不在这里表达
  if (rule && rule.type === 'protocol') return { type: 'protocol' };
  return { type: 'http' };
}

// ========== 读 ==========
function listEndpoints() {
  return readStore().endpoints;
}

function getEndpoint(id) {
  const want = String(id || '').replace(KEY_PREFIX, '');
  return listEndpoints().find((e) => e.id === want) || null;
}

/**
 * 名称在出口之间唯一。
 * 多条出口本来就是「同名不同地址」的重灾区（两台手机都叫 Bark）——
 * 推送记录的筛选按钮与 channel_name 全靠这个名字区分，重名 = 又分不清了。
 */
function assertNameFree(name, exceptId) {
  const hit = listEndpoints().find((e) => e.id !== exceptId && e.name === name);
  if (hit) throw httpError(`已有一条叫「${name}」的出口，换个名字才能在推送记录里分清（例如标明是哪台手机）`);
}

// ========== 校验 ==========
/**
 * 出站地址守卫（SSRF）。**地址与 allow_private 是一对不变量**，必须拿「最终生效的这两个值」
 * 一起判，而不是只判用户这次提交的字段：
 *   ① 新建时判一次；
 *   ② 改地址时判一次；
 *   ③ **只改开关时也要判一次** —— 2026-12-22「检查完善」抓到的漏：
 *      先存 `http://192.168.1.20:8123/...`（allow_private=true），之后在编辑框里关掉
 *      「允许内网地址」并保存：URL 字段没传 ⇒ 旧代码直接跳过判定 ⇒
 *      库里留下「内网地址 + 不允许内网」的组合，每分钟心跳照打内网，
 *      而设置页显示的是「不允许内网」。守卫没能守住它自己声明的不变量，等于没守。
 */
function assertUrlAllowed(rawUrl, allowPrivate) {
  let u;
  try { u = new URL(rawUrl); } catch { throw httpError('接口地址格式不正确（要写完整的 http:// 或 https://）'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw httpError('接口地址只支持 http / https');
  if (u.username || u.password) throw httpError('接口地址里不要带用户名密码，请改用「请求头」传鉴权');
  const verdict = urlGuard.isAllowedHost(u.hostname, { allowPrivate: allowPrivate === true });
  if (!verdict.allowed) {
    const why = urlGuard.hostReason(verdict.kind);
    // 内网那一条给出可操作的出路：允许内网是显式开关，不是悄悄放宽
    const hint = verdict.kind === 'private' || verdict.kind === 'loopback' || verdict.kind === 'ipv6local'
      ? '。如果这就是你自家的服务（NAS / Home Assistant），请打开「允许内网地址」'
      : '';
    throw httpError(`接口地址${why}${hint}`);
  }
  return u;
}

/**
 * 逐字段校验并返回「可落盘」的对象（不做任何 IO）。
 * 抛出的错误都带中文原因 —— 设置页直接把 message 显示给用户。
 */
function validateInput(input, existing) {
  const src = input || {};
  const base = existing || {};
  const out = { ...base };
  // 类型：没传就沿用已存的；切类型时下面会把不该留的字段清掉（否则会带着空模板发出去）
  const preset = src.preset !== undefined ? normalizePreset(src.preset) : normalizePreset(base.preset || '');
  const def = presetDef(preset);

  if (src.name !== undefined) {
    const name = String(src.name || '').trim();
    if (!name) throw httpError('请填写这条推送的名称（会显示在设置页和推送记录里）');
    if (name.length > 40) throw httpError('名称最多 40 个字');
    out.name = name;
  } else if (!base.id) {
    out.name = '自定义推送';
  }

  if (src.url !== undefined || !base.id) {
    const url = String(src.url || '').trim();
    if (!url) throw httpError('请填写接口地址');
    // 地址里放占位符是常见的误解（以为 URL 也能模板化）：不拦的话它会真的存下来，
    // 然后在每分钟的心跳里反复请求一个打不通的地址，错误还像是「对端挂了」。
    if (/\{\{/.test(url)) throw httpError('接口地址里不能写占位符（{{...}} 只能用在请求体模板里），请填一个完整地址');
    const allowPrivate = src.allow_private !== undefined ? src.allow_private === true : base.allow_private === true;
    const u = assertUrlAllowed(url, allowPrivate);
    // 预设协议还要过它自己的地址形状校验（Bark 必须带 Key 段、企业微信必须是 qyapi 的 send?key=…）。
    // 用内置通道那一份，不在这里重写正则 —— 两处各写一份的结局一定是「一处放行、一处拦」。
    if (def && typeof def.urlError === 'function') {
      const err = def.urlError(u.toString(), { allowPrivate });
      if (err) throw httpError(err);
    }
    out.url = u.toString();
  }

  // 预设协议的请求方法由协议决定（都是 POST），不接用户填的值
  if (!def && src.method !== undefined) {
    const m = String(src.method || '').toUpperCase();
    if (!METHODS.includes(m)) throw httpError('请求方法只支持 POST / PUT / PATCH / GET');
    out.method = m;
  }

  if (src.headers !== undefined) {
    const h = src.headers || {};
    if (typeof h !== 'object' || Array.isArray(h)) throw httpError('请求头必须是「键: 值」的对象');
    const keys = Object.keys(h);
    if (keys.length > MAX_HEADERS) throw httpError(`请求头最多 ${MAX_HEADERS} 个`);
    const clean = {};
    for (const k of keys) {
      const key = String(k).trim();
      if (!key) continue;
      if (FORBIDDEN_HEADERS.has(key.toLowerCase())) throw httpError(`请求头不能自定义 ${key}（由程序自己决定）`);
      if (!/^[A-Za-z0-9-]+$/.test(key)) throw httpError(`请求头名称不合法：${key}`);
      const val = String(h[k] === undefined || h[k] === null ? '' : h[k]);
      if (/[\r\n]/.test(val)) throw httpError(`请求头 ${key} 的值里不能有换行`);
      clean[key] = val.slice(0, 500);
    }
    out.headers = clean;
  }

  if (!def && (src.body_template !== undefined || !base.id)) {
    const tpl = src.body_template === undefined ? DEFAULT_BODY_TEMPLATE : String(src.body_template);
    // 空模板不能存：发出去的请求体会是空串，对端只回 400，用户还以为是对方挂了
    if (!tpl.trim()) throw httpError('请求体模板不能为空（不知道写什么就保留默认模板）');
    if (tpl.length > MAX_BODY_TEMPLATE) throw httpError(`请求体模板最多 ${MAX_BODY_TEMPLATE} 个字符`);
    const used = [...tpl.matchAll(/\{\{\s*([A-Za-z_]+)\s*\}\}/g)].map((m) => m[1]);
    const unknown = [...new Set(used)].filter((n) => !(n in PLACEHOLDERS));
    if (unknown.length) {
      throw httpError(`模板里有不认识的占位符：${unknown.map((n) => `{{${n}}}`).join('、')}（可用：${Object.keys(PLACEHOLDERS).map((n) => `{{${n}}}`).join(' ')}）`);
    }
    out.body_template = tpl;
  }

  // 预设协议的内容上限由协议定（Bark 3.5KB、企业微信 2KB…），不接用户填的值
  if (!def && src.text_limit_bytes !== undefined) {
    const n = Number(src.text_limit_bytes);
    if (!Number.isFinite(n) || n < MIN_TEXT_LIMIT || n > MAX_TEXT_LIMIT) {
      throw httpError(`内容上限要在 ${MIN_TEXT_LIMIT}～${MAX_TEXT_LIMIT} 字节之间`);
    }
    out.text_limit_bytes = Math.floor(n);
  }

  if (!def && src.success_rule !== undefined) out.success_rule = normalizeRule(src.success_rule);

  if (src.allow_private !== undefined) out.allow_private = src.allow_private === true;

  for (const k of ['enabled', 'push_checkup', 'push_daily', 'push_reminder', 'push_dose']) {
    if (src[k] !== undefined) out[k] = src[k] !== false;
  }

  if (src.push_time !== undefined) {
    const t = String(src.push_time || '');
    if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(t)) throw httpError('推送时间格式应为 HH:mm');
    out.push_time = t;
  }

  // 类型与相关字段归位：预设协议不吃模板/方法/判据/上限，改回「自定义」时也要把默认值补回来，
  // 否则会留下「preset 已清空但模板是空串」这种状态 —— 发出去的请求体是空的，对端只回 400。
  out.preset = preset;
  if (def) {
    out.method = 'POST';
    out.body_template = '';
    out.success_rule = { type: 'protocol' };
    out.text_limit_bytes = def.textLimitBytes;
    out.secret = def.needsSecret
      ? String((src.secret !== undefined ? src.secret : base.secret) || '').trim().slice(0, 200)
      : '';
  } else if (base.preset) {
    out.method = 'POST';
    out.body_template = DEFAULT_BODY_TEMPLATE;
    out.success_rule = { type: 'http' };
    out.secret = '';
  }

  // 兜底：不管这次改的是哪几个字段，都要拿**最终生效的**地址 + allow_private 再判一次。
  // 少了这一步，「已有内网地址」时把 allow_private 关掉就能绕过守卫（见 assertUrlAllowed 注释）。
  if (out.url) {
    assertUrlAllowed(out.url, out.allow_private);
    // 预设协议的地址形状同理：只传 `{ preset: 'bark' }` 把一条已有出口改成 Bark 时，
    // 上面「传了 url 才跑 urlError」的分支不会进 —— 不在这里复检就会存下「Bark + 无 Key 地址」。
    if (def && typeof def.urlError === 'function') {
      const shapeErr = def.urlError(out.url, { allowPrivate: out.allow_private === true });
      if (shapeErr) throw httpError(shapeErr);
    }
  }

  return out;
}

// ========== 写 ==========
function createEndpoint(input) {
  const store = readStore();
  if (store.endpoints.length >= MAX_ENDPOINTS) {
    throw httpError(`最多只能添加 ${MAX_ENDPOINTS} 条自定义推送（太多会让每分钟的调度心跳变慢）`);
  }
  // 名称必填（以前不填会静默叫「自定义推送」，加第二条时就撞名了）
  if (!input || !String(input.name || '').trim()) throw httpError('请填写这条推送的名称（会显示在设置页和推送记录里）');
  // 8 位 hex 撞车概率极低，但撞了就是两条出口共用一个渠道 key、互相覆盖 —— 重摇到不重复为止
  let id = '';
  do { id = `cp_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`; }
  while (store.endpoints.some((e) => e.id === id));
  const draft = validateInput({ ...input, name: input && input.name }, { id, created_at: new Date().toISOString() });
  assertNameFree(draft.name, id);
  const ep = normalizeEndpoint({ ...draft, id, created_at: new Date().toISOString() });
  if (!ep || !ep.url) throw httpError('接口地址不能为空');
  store.endpoints.push(ep);
  writeStore(store);
  return ep;
}

function updateEndpoint(id, input) {
  const store = readStore();
  const idx = store.endpoints.findIndex((e) => e.id === String(id || '').replace(KEY_PREFIX, ''));
  if (idx < 0) throw httpError('这条自定义推送不存在（可能已删除）', 1004);
  const next = validateInput(input, store.endpoints[idx]);
  if (next.name !== store.endpoints[idx].name) assertNameFree(next.name, store.endpoints[idx].id);
  const ep = normalizeEndpoint({ ...next, id: store.endpoints[idx].id, created_at: store.endpoints[idx].created_at });
  if (!ep || !ep.url) throw httpError('接口地址不能为空');
  store.endpoints[idx] = ep;
  writeStore(store);
  return ep;
}

function deleteEndpoint(id) {
  const store = readStore();
  const want = String(id || '').replace(KEY_PREFIX, '');
  const before = store.endpoints.length;
  store.endpoints = store.endpoints.filter((e) => e.id !== want);
  if (store.endpoints.length === before) throw httpError('这条自定义推送不存在（可能已删除）', 1004);
  writeStore(store);
  return true;
}

/** 只改偏好（开关 / 内容 / 时间），不动地址与模板 —— 调度器与通用渠道路由都走这里 */
function updatePrefs(id, cfg) {
  const patch = {};
  for (const k of ['enabled', 'push_checkup', 'push_daily', 'push_reminder', 'push_dose', 'push_time']) {
    if (cfg && cfg[k] !== undefined) patch[k] = cfg[k];
  }
  return updateEndpoint(id, patch);
}

// ========== 模板渲染 ==========
/**
 * 输出**带引号**的 JSON 字符串字面量。
 *
 * 🔑 约定的关键一环（2026-12-22 自查抓到）：占位符自带引号，所以
 *   `{"title":{{title}},"text":{{text}}}` 渲染出来就是合法 JSON（`{"title":"…"}`），
 *   用户不用操心「引号加不加、里面的双引号要不要转义」。
 * 如果只做转义不带引号，默认模板会直接产出非法 JSON——请求体看着有内容，
 * 对端却解析失败，而界面只显示「接口返回 HTTP 400」，根本查不到原因。
 */
function jsonQuote(s) {
  return JSON.stringify(String(s == null ? '' : s));
}

function renderTemplate(template, vars) {
  return String(template).replace(/\{\{\s*([A-Za-z_]+)\s*\}\}/g, (whole, name) => {
    if (!(name in vars)) return whole; // 未知占位符原样保留：保存时已拦过，运行时不该出现
    return vars[name];
  });
}

/** 正文首行当标题（与 Bark 的口径一致：用户不用为「标题」再想一次） */
function splitTitle(text) {
  const src = String(text == null ? '' : text);
  const nl = src.indexOf('\n');
  const first = (nl === -1 ? src : src.slice(0, nl)).trim();
  const rest = nl === -1 ? '' : src.slice(nl + 1).trim();
  return { title: first || '孕程记', body: rest || first || ' ' };
}

function renderVars(text) {
  const { title, body } = splitTitle(text);
  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return {
    text: jsonQuote(body),
    text_raw: body,
    text_url: encodeURIComponent(body),
    title: jsonQuote(title),
    title_raw: title,
    title_url: encodeURIComponent(title),
    date: `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`,
  };
}

// ========== 渠道对象（给 push-engine 用）==========
function keyOf(id) { return KEY_PREFIX + id; }
function isCustomKey(k) { return String(k || '').startsWith(KEY_PREFIX); }
function idOfKey(k) { return String(k || '').slice(KEY_PREFIX.length); }

function readPath(obj, dotted) {
  let cur = obj;
  for (const seg of String(dotted || '').split('.')) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined;
    cur = cur[seg];
  }
  return cur;
}

/**
 * 把一条出口变成一个「渠道对象」——形状与 push-engine 里内置渠道一致，
 * 于是调度器、用药提醒、重试、日志都不用为自定义出口写第二套。
 */
function toChannel(ep) {
  const def = presetDef(ep.preset);
  if (def) {
    // 预设协议：请求体 / 成功判据 / 重试码 / 内容上限全部复用内置通道的实现。
    // 这里只做「换 key、换名字、换地址」，不复制任何协议细节 ——
    // 复制一份的下场是内置 Bark 改了（比如 Bark 服务端字段变了），多出口那条还在发老格式。
    return {
      key: keyOf(ep.id),
      endpointId: ep.id,
      name: ep.name,
      isCustom: true,
      preset: def.key,
      needsSecret: !!def.needsSecret,
      urlPlaceholder: def.urlPlaceholder,
      textLimitBytes: def.textLimitBytes,
      method: 'POST',
      bodyOptional: false,          // 预设协议必须核返回码（Bark code=200、企业微信 errcode=0…）
      buildBody: (text, cfg) => def.buildBody(text, cfg),
      ...(def.signBody ? { signBody: (text, cfg) => def.signBody(text, cfg) } : {}),
      ...(def.signUrl ? { signUrl: (url, cfg) => def.signUrl(url, cfg) } : {}),
      // 预设协议也允许自定义请求头（自建 Bark 挂在带鉴权的反向代理后面时要用）——
      // 以前这里固定返回 {}，用户填的请求头存进文件却被静默忽略，是「存了不发」的谎。
      buildHeaders: () => ({ ...(ep.headers || {}) }),
      parseResponse: (json) => def.parseResponse(json),
      retryableCodes: def.retryableCodes,
    };
  }
  const rule = ep.success_rule || { type: 'http' };
  return {
    key: keyOf(ep.id),
    endpointId: ep.id,
    name: ep.name,
    isCustom: true,
    needsSecret: false,
    urlPlaceholder: 'https://example.com/webhook',
    textLimitBytes: ep.text_limit_bytes,
    method: ep.method,
    bodyTemplate: ep.body_template,
    // 「只看 HTTP 状态」模式下不强制解析 JSON：自建接口成功时常常只回 "ok"
    bodyOptional: rule.type !== 'json',
    buildBody(text) {
      return renderTemplate(ep.body_template, renderVars(text));
    },
    /** 用户自定义的请求头（Content-Type / Content-Length 等由发送侧兜底） */
    buildHeaders() {
      return { ...(ep.headers || {}) };
    },
    parseResponse(json) {
      if (rule.type !== 'json') return { ok: true };
      const field = String(rule.path || 'code');
      const got = readPath(json, field);
      // 宽松比较：接口常见返回 `"code":"0"` / `0` / `200` 三种写法，
      // 严格 === 会让「字符串 0」永远失败，而用户看不出哪里错。
      const ok = String(got) === String(rule.equals);
      return ok ? { ok: true } : { ok: false, code: got, message: `接口返回的字段 ${field} 是 ${JSON.stringify(got)}，与期望值 ${JSON.stringify(rule.equals)} 不一致` };
    },
    retryableCodes: new Set(),
  };
}

function channelFor(key) {
  if (!isCustomKey(key)) return null;
  const ep = getEndpoint(idOfKey(key));
  return ep ? toChannel(ep) : null;
}

/** 引擎侧的配置（readChannelConfig 对自定义出口走这里） */
function configFromChannelKey(key) {
  if (!isCustomKey(key)) return null;
  const ep = getEndpoint(idOfKey(key));
  if (!ep) return null;
  return {
    webhook_url: ep.url,
    secret: ep.secret || '',
    configured: true,
    enabled: ep.enabled !== false,
    push_checkup: ep.push_checkup !== false,
    push_daily: ep.push_daily !== false,
    push_reminder: ep.push_reminder !== false,
    push_dose: ep.push_dose === true,
    push_time: ep.push_time || '08:00',
  };
}

/**
 * 地址脱敏：只保留「协议 + 主机名」，路径与查询串一律打码。
 *
 * 为什么不是「首 18 位 + 尾 8 位」：Bark 的 Key、企业微信的 key、飞书 hook 的 uuid
 * **全在路径里** —— 留尾巴等于把密钥的后半截回递给前端（进了设置页截图/日志就泄了）。
 * 协议 + 主机名足够用户认出「这是哪家的服务」，认哪条交给用户自己起的名称。
 */
function maskUrl(raw) {
  const url = String(raw || '').trim();
  if (!url) return '';
  try {
    const u = new URL(url);
    const hasPath = u.pathname && u.pathname !== '/';
    return `${u.protocol}//${u.hostname}${hasPath ? '/****' : ''}${u.search ? '?****' : ''}`;
  } catch {
    return '****';
  }
}

/** 给接口返回的摘要：地址必须脱敏（含 token 的自定义地址更敏感） */
function summary(ep) {
  const masked = maskUrl(ep.url);
  return {
    id: ep.id,
    channel: keyOf(ep.id),
    preset: ep.preset || '',
    preset_name: (presetDef(ep.preset) || {}).name || '',
    name: ep.name,
    url_masked: masked,
    method: ep.method,
    headers_count: Object.keys(ep.headers || {}).length,
    body_template: ep.body_template,
    secret_set: !!(ep.preset && (presetDef(ep.preset) || {}).needsSecret && ep.secret),
    text_limit_bytes: ep.text_limit_bytes,
    success_rule: ep.success_rule,
    allow_private: ep.allow_private === true,
    enabled: ep.enabled !== false,
    push_checkup: ep.push_checkup !== false,
    push_daily: ep.push_daily !== false,
    push_reminder: ep.push_reminder !== false,
    push_dose: ep.push_dose === true,
    push_time: ep.push_time || '08:00',
  };
}

module.exports = {
  STORE_FILE,
  KEY_PREFIX,
  MAX_ENDPOINTS,
  DEFAULT_BODY_TEMPLATE,
  PLACEHOLDERS,
  attachPresets,
  presetOptions,
  presetNames,
  presetDef,
  listEndpoints,
  getEndpoint,
  createEndpoint,
  updateEndpoint,
  deleteEndpoint,
  updatePrefs,
  validateInput,
  toChannel,
  channelFor,
  configFromChannelKey,
  keyOf,
  isCustomKey,
  idOfKey,
  summary,
  maskUrl,
  renderTemplate,
  renderVars,
  splitTitle,
  readPath,
  storePath,
};