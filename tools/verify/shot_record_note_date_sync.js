/**
 * 记录项备注「弹窗内改日期」跨日期不串台 真浏览器端到端核验
 *
 * 覆盖：
 *   ① 分泌物小弹窗改到昨天：备注换成昨天分泌物自己的备注；改回今天：换回今天备注；
 *   ② 改到昨天保存：只改昨天分泌物备注，今天的分泌物备注保持不变（不串日期）；
 *   ③ 用户手动改过备注后再改日期：不覆盖用户输入；
 *   ④ 睡眠小弹窗改日期：备注、入睡/起床时段、睡眠质量都跟随目标日期（未手动改动时）；
 *   ⑤ 爱爱旧列 intimacy_note：改到旧数据日期能带出旧备注，清空保存后新列/旧列一起清掉；
 *   ⑥ 自定义记录项弹窗改日期：取值、备注、「清除本项」按钮状态都跟随目标日期；手动改过值不覆盖。
 *
 * 用法：node shot_record_note_date_sync.js [标签]
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const env = require('./_env');
const LABEL = process.argv[2] || 'note-date-sync';
const ROOT = env.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const T0 = path.join(os.tmpdir(), 'pj-note-date-sync');
const OUT = path.join(env.TMP, 'note-date-sync');
const PORT = Number(process.env.PJ_TCP_PORT || 38527);
const GW = '/app/pregnancyjournal';
const UI_DIR = process.env.PJ_UI_DIR || path.join(ROOT, 'app/ui');
const WIN_W = Number(process.env.PJ_SHOT_W || 1280);
const WIN_H = Number(process.env.PJ_SHOT_H || 1000);

function prepareTmpDir() {
  try { fs.rmSync(T0, { recursive: true, force: true }); return T0; } catch (e) {
    return `${T0}-${process.pid}-${Date.now()}`;
  }
}
const T = prepareTmpDir();
const UI_SERVE = require('./_ui_mirror').makeUiServe(T, UI_DIR);
fs.mkdirSync(T, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const serverEnv = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: UI_SERVE,
};

function req(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf-8');
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {};
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(d); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw: d });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const spawned = new Set();
function killTree(pid) {
  if (!pid) return;
  try { require('child_process').execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* ignore */ }
}
const dstr = (off) => {
  const d = new Date(); d.setDate(d.getDate() + off);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

function findBrowser() {
  const shell = path.join(os.homedir(), 'AppData/Local/ms-playwright/chromium_headless_shell-1193/chrome-win/headless_shell.exe');
  if (process.env.PJ_BROWSER && fs.existsSync(process.env.PJ_BROWSER)) return { path: process.env.PJ_BROWSER, shell: /headless_shell/i.test(process.env.PJ_BROWSER) };
  if (fs.existsSync(shell)) return { path: shell, shell: true };
  const cands = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ];
  for (const c of cands) if (fs.existsSync(c)) return { path: c, shell: false };
  return null;
}

const PROBE = `
<script>
(function () {
  var out = { checks: [], steps: [], errors: [], notes: {}, today: ${JSON.stringify(dstr(0))}, yesterday: ${JSON.stringify(dstr(-1))}, customId: '' };
  function clean(s) { return String(s == null ? '' : s).replace(/\\s+/g, ' ').trim(); }
  function check(name, ok, detail) { out.checks.push({ name: name, ok: !!ok, detail: detail || '' }); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function visibleModals() {
    var ms = document.querySelectorAll('.n-modal'), r = [];
    for (var k = 0; k < ms.length; k++) if (ms[k].offsetWidth > 4 && ms[k].offsetHeight > 4) r.push(ms[k]);
    return r;
  }
  function modalWithTitle(part) {
    var ms = visibleModals();
    for (var k = ms.length - 1; k >= 0; k--) {
      var h = ms[k].querySelector('.n-card-header__main') || ms[k].querySelector('.n-card-header');
      if (h && clean(h.textContent).indexOf(part) >= 0) return ms[k];
    }
    return null;
  }
  function waitFor(fn, tries, step) {
    tries = tries || 80; step = step || 120;
    return new Promise(function (resolve) {
      (function tick() {
        var v = null;
        try { v = fn(); } catch (e) { /* ignore */ }
        if (v) return resolve(v);
        if (--tries <= 0) return resolve(null);
        setTimeout(tick, step);
      })();
    });
  }
  function clickButton(root, text) {
    var bs = root.querySelectorAll('button');
    for (var k = 0; k < bs.length; k++) {
      if (clean(bs[k].textContent) === text) { bs[k].click(); return true; }
    }
    for (var j = 0; j < bs.length; j++) {
      if (clean(bs[j].textContent).indexOf(text) >= 0) { bs[j].click(); return true; }
    }
    return false;
  }
  function clickType(label) {
    var items = document.querySelectorAll('.type-menu .type-menu-item');
    for (var k = 0; k < items.length; k++) {
      var l = items[k].querySelector('.type-menu-label');
      if (l && clean(l.textContent) === label) { items[k].click(); return true; }
    }
    return false;
  }
  async function openQuick(label, titlePart) {
    var trigger = document.querySelector('.action-bar button.n-button');
    if (!trigger) return null;
    trigger.click();
    await sleep(450);
    if (!clickType(label)) {
      trigger.click();
      await sleep(450);
      clickType(label);
    }
    var m = await waitFor(function () { return modalWithTitle(titlePart || label); }, 60, 120);
    await sleep(450);
    return m;
  }
  function noteInput(root) {
    var labels = root.querySelectorAll('label');
    for (var k = 0; k < labels.length; k++) {
      if (clean(labels[k].textContent).indexOf('备注') >= 0) {
        var p = labels[k].parentElement;
        var inp = p ? p.querySelector('input:not([type=radio]):not([type=checkbox]), textarea') : null;
        if (inp) return inp;
      }
    }
    return root.querySelector('input[placeholder*="只记在这一项里"]');
  }
  function dateInput(root) {
    var labels = root.querySelectorAll('label');
    for (var k = 0; k < labels.length; k++) {
      if (clean(labels[k].textContent) === '日期') {
        var p = labels[k].parentElement;
        var inp = p ? p.querySelector('.n-date-picker input') : null;
        if (inp) return inp;
      }
    }
    return root.querySelector('.n-date-picker input');
  }
  function setInput(inp, val) {
    if (!inp) return false;
    var proto = inp.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(inp, val);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  async function changeDate(root, val) {
    var inp = dateInput(root);
    if (!inp) { out.steps.push('缺日期输入框'); return false; }
    inp.focus();
    setInput(inp, val);
    inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
    inp.blur();
    await sleep(1700);
    return true;
  }
  async function closeQuick(m) {
    if (m) clickButton(m, '取消');
    await waitFor(function () { return !visibleModals().length; }, 40, 100);
    await sleep(350);
  }
  async function saveModal(m) {
    clickButton(m, '保存');
    await waitFor(function () { return !m || m.offsetWidth <= 4; }, 60, 120);
    await sleep(900);
  }
  function sleepFields(root) {
    var sels = root.querySelectorAll('.qf-row .n-base-selection');
    var checked = root.querySelector('.n-radio-button--checked');
    var texts = [];
    for (var k = 0; k < sels.length; k++) texts.push(clean(sels[k].textContent));
    return { start: texts[0] || '', end: texts[1] || '', quality: clean(checked ? checked.textContent : '') };
  }
  function customValueInput(root) {
    var groups = root.querySelectorAll('.qf-group');
    for (var k = 0; k < groups.length; k++) {
      var lab = groups[k].querySelector('label');
      if (lab && clean(lab.textContent) !== '日期' && clean(lab.textContent).indexOf('备注') < 0) {
        var inp = groups[k].querySelector('textarea, input');
        if (inp) return inp;
      }
    }
    return null;
  }

  async function main() {
    try {
      await waitFor(function () { return document.querySelector('.action-bar button.n-button') && document.querySelector('.category-item'); }, 120, 150);
      await sleep(800);
      out.customId = (window.__PJ_CUSTOM_ID__ || '');
      try {
        var cfgRes = await fetch('/app/pregnancyjournal/api/v1/custom-record-types');
        var cfg = await cfgRes.json();
        var arr = (cfg && cfg.data) || [];
        for (var ci = 0; ci < arr.length; ci++) if (arr[ci].name === '胎教故事') out.customId = arr[ci].id;
      } catch (e) { out.steps.push('读自定义项失败: ' + e); }
      document.title = 'customId=' + out.customId;

      // ① 分泌物：初始预填今天备注 → 改昨天 → 改回今天
      var m = await openQuick('分泌物', '记录分泌物');
      check('打开分泌物小弹窗', !!m, m ? '' : '未弹出');
      if (m) {
        out.notes.dischargeTodayInitial = noteInput(m) ? noteInput(m).value : '(无)';
        check('分泌物打开时预填今天自己的备注', out.notes.dischargeTodayInitial === '今天分泌物备注', out.notes.dischargeTodayInitial);
        await changeDate(m, out.yesterday);
        out.notes.dischargeAfterToY = noteInput(m) ? noteInput(m).value : '(无)';
        out.notes.dateInpAfterToY = dateInput(m) ? dateInput(m).value : '(无)';
        check('分泌物改到昨天：日期框=昨天', out.notes.dateInpAfterToY === out.yesterday, out.notes.dateInpAfterToY);
        check('分泌物改到昨天：备注换成昨天分泌物自己的备注', out.notes.dischargeAfterToY === '昨天分泌物备注', out.notes.dischargeAfterToY);
        await changeDate(m, out.today);
        out.notes.dischargeBackToday = noteInput(m) ? noteInput(m).value : '(无)';
        check('分泌物改回今天：备注换回今天的备注', out.notes.dischargeBackToday === '今天分泌物备注', out.notes.dischargeBackToday);

        // ② 改到昨天保存：只写昨天，不覆盖今天
        await changeDate(m, out.yesterday);
        setInput(noteInput(m), '昨天分泌物备注改');
        await sleep(200);
        await saveModal(m);
      }
      await sleep(700);

      // ③ 手动改过备注后再改日期：不被目标日期备注覆盖
      var m2 = await openQuick('分泌物', '记录分泌物');
      check('再次打开分泌物小弹窗', !!m2, m2 ? '' : '未弹出');
      if (m2) {
        setInput(noteInput(m2), '手动输入');
        await sleep(200);
        await changeDate(m2, out.yesterday);
        out.notes.manualKept = noteInput(m2) ? noteInput(m2).value : '(无)';
        check('手动改过备注后再改日期：不覆盖用户输入', out.notes.manualKept === '手动输入', out.notes.manualKept);
        await closeQuick(m2);
      }
      await sleep(400);

      // ④ 睡眠：改日期连带时段/质量/备注一起换
      var ms = await openQuick('睡眠', '记录睡眠');
      check('打开睡眠小弹窗', !!ms, ms ? '' : '未弹出');
      if (ms) {
        out.notes.sleepInitial = { note: noteInput(ms) ? noteInput(ms).value : '', fields: sleepFields(ms) };
        check('睡眠打开时预填今天的备注/时段/质量',
          out.notes.sleepInitial.note === '今天睡眠备注'
            && out.notes.sleepInitial.fields.start.indexOf('23:00') >= 0
            && out.notes.sleepInitial.fields.end.indexOf('07:00') >= 0
            && out.notes.sleepInitial.fields.quality === '一般',
          JSON.stringify(out.notes.sleepInitial));
        await changeDate(ms, out.yesterday);
        out.notes.sleepToY = { note: noteInput(ms) ? noteInput(ms).value : '', fields: sleepFields(ms) };
        check('睡眠改到昨天：备注/入睡/起床/质量全部换成昨天已记的',
          out.notes.sleepToY.note === '昨天睡眠备注'
            && out.notes.sleepToY.fields.start.indexOf('22:30') >= 0
            && out.notes.sleepToY.fields.end.indexOf('06:30') >= 0
            && out.notes.sleepToY.fields.quality === '好',
          JSON.stringify(out.notes.sleepToY));
        await changeDate(ms, out.today);
        out.notes.sleepBackToday = { note: noteInput(ms) ? noteInput(ms).value : '', fields: sleepFields(ms) };
        check('睡眠改回今天：备注/时段/质量换回今天',
          out.notes.sleepBackToday.note === '今天睡眠备注'
            && out.notes.sleepBackToday.fields.start.indexOf('23:00') >= 0
            && out.notes.sleepBackToday.fields.end.indexOf('07:00') >= 0
            && out.notes.sleepBackToday.fields.quality === '一般',
          JSON.stringify(out.notes.sleepBackToday));
        await closeQuick(ms);
      }
      await sleep(400);

      // ⑤ 爱爱旧列 intimacy_note：改到旧数据日期能带出，清空保存后一起清掉
      var mi = await openQuick('爱爱', '记录爱爱');
      check('打开爱爱小弹窗', !!mi, mi ? '' : '未弹出');
      if (mi) {
        out.notes.intimacyTodayInitial = noteInput(mi) ? noteInput(mi).value : '(无)';
        check('爱爱今天没有备注（旧列在昨天，不串到今天）', out.notes.intimacyTodayInitial === '', out.notes.intimacyTodayInitial);
        await changeDate(mi, out.yesterday);
        out.notes.intimacyLegacyOnY = noteInput(mi) ? noteInput(mi).value : '(无)';
        check('爱爱改到昨天：带出旧列 intimacy_note 的备注', out.notes.intimacyLegacyOnY === '旧爱爱备注', out.notes.intimacyLegacyOnY);
        setInput(noteInput(mi), '');
        await sleep(200);
        await saveModal(mi);
      }
      await sleep(700);

      // ⑥ 自定义记录项：改日期同步取值/备注/清除按钮；手动改值后不覆盖
      var mc = await openQuick('胎教故事', '记录胎教故事');
      check('打开自定义项小弹窗', !!mc, mc ? '' : '未弹出');
      if (mc) {
        var valInp = customValueInput(mc);
        out.notes.customInitial = { value: valInp ? valInp.value : '(无)', note: noteInput(mc) ? noteInput(mc).value : '(无)', hasClear: !!clickButton && !!Array.prototype.some.call(mc.querySelectorAll('button'), function (b) { return clean(b.textContent) === '清除本项'; }) };
        check('自定义项打开时预填今天取值/备注，且今天已记有「清除本项」',
          out.notes.customInitial.value === '今天故事内容'
            && out.notes.customInitial.note === '今天自定义备注'
            && out.notes.customInitial.hasClear,
          JSON.stringify(out.notes.customInitial));
        await changeDate(mc, out.yesterday);
        valInp = customValueInput(mc);
        out.notes.customToY = { value: valInp ? valInp.value : '(无)', note: noteInput(mc) ? noteInput(mc).value : '(无)', hasClear: Array.prototype.some.call(mc.querySelectorAll('button'), function (b) { return clean(b.textContent) === '清除本项'; }) };
        check('自定义项改到昨天：取值/备注/清除按钮都换成昨天',
          out.notes.customToY.value === '昨天故事内容'
            && out.notes.customToY.note === '昨天自定义备注'
            && out.notes.customToY.hasClear,
          JSON.stringify(out.notes.customToY));
        await changeDate(mc, out.today);
        valInp = customValueInput(mc);
        out.notes.customBackToday = { value: valInp ? valInp.value : '(无)', note: noteInput(mc) ? noteInput(mc).value : '(无)' };
        check('自定义项改回今天：取值/备注换回今天',
          out.notes.customBackToday.value === '今天故事内容'
            && out.notes.customBackToday.note === '今天自定义备注',
          JSON.stringify(out.notes.customBackToday));
        setInput(customValueInput(mc), '手改故事');
        await sleep(200);
        await changeDate(mc, out.yesterday);
        valInp = customValueInput(mc);
        out.notes.customManual = { value: valInp ? valInp.value : '(无)', note: noteInput(mc) ? noteInput(mc).value : '(无)' };
        check('自定义项手动改过取值后再改日期：不覆盖用户输入',
          out.notes.customManual.value === '手改故事' && out.notes.customManual.note === '今天自定义备注',
          JSON.stringify(out.notes.customManual));
        await closeQuick(mc);
      }
    } catch (e) {
      out.errors.push(String(e && e.stack || e));
    }
    var host = document.getElementById('DIAG') || document.createElement('div');
    host.id = 'DIAG';
    host.textContent = JSON.stringify(out);
    host.style.display = 'none';
    document.body.appendChild(host);
  }
  setTimeout(main, 1800);
})();
</script>
`;

(async () => {
  const SHIM = path.join(env.VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => {
    for (const bp of spawned) killTree(bp.pid);
    spawned.clear();
    killTree(child.pid);
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); }); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
  process.on('SIGTERM', () => { cleanup(); process.exit(143); }); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try {
      const r = await req('GET', GW + '/api/v1/pregnancies/active');
      if (r.status === 200) { ready = true; break; }
    } catch (e) { /* not up */ }
  }
  if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1500)); cleanup(); process.exit(2); } // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程

  const p1 = await req('POST', GW + '/api/v1/pregnancies', { last_period_date: dstr(-162), due_date: dstr(118) });
  let pid = p1.json && p1.json.data && p1.json.data.id;
  if (!pid) {
    const pa = await req('GET', GW + '/api/v1/pregnancies/active');
    pid = pa.json && pa.json.data && pa.json.data.id;
  }
  if (!pid) { console.log('建孕期失败:', JSON.stringify(p1.json)); cleanup(); process.exit(2); } // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程

  // 自定义记录项「胎教故事」
  const crRes = await req('POST', GW + '/api/v1/custom-record-types', { name: '胎教故事', kind: 'text', icon: '📝' });
  const crId = crRes.json && crRes.json.data && crRes.json.data.id;
  if (!crId) { console.log('建自定义项失败:', JSON.stringify(crRes.json)); cleanup(); process.exit(2); } // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程

  const today = dstr(0), yDate = dstr(-1);
  // 今天
  let r = await req('POST', GW + '/api/v1/daily-records', {
    pregnancy_id: pid, record_date: today,
    vaginal_discharge: 'more',
    sleep_start: '23:00', sleep_end: '07:00', sleep_quality: 'fair',
    custom_records: JSON.stringify({ [crId]: '今天故事内容' }),
    record_notes: { discharge: '今天分泌物备注', sleep: '今天睡眠备注', [crId]: '今天自定义备注' },
  });
  if (!r.json || r.json.code !== 0) console.log('种子(今天)失败:', JSON.stringify(r.json));
  // 昨天：含爱爱旧列 intimacy_note
  r = await req('POST', GW + '/api/v1/daily-records', {
    pregnancy_id: pid, record_date: yDate,
    vaginal_discharge: 'normal',
    sleep_start: '22:30', sleep_end: '06:30', sleep_quality: 'good',
    intimacy_record: JSON.stringify({ count: 1, has_protection: 'no', protection_type: '' }),
    intimacy_note: '旧爱爱备注',
    custom_records: JSON.stringify({ [crId]: '昨天故事内容' }),
    record_notes: { discharge: '昨天分泌物备注', sleep: '昨天睡眠备注', [crId]: '昨天自定义备注' },
  });
  if (!r.json || r.json.code !== 0) console.log('种子(昨天)失败:', JSON.stringify(r.json));

  const variant = path.join(UI_SERVE, '_tmp_record_note_date_sync.html');
  const html = fs.readFileSync(path.join(UI_SERVE, 'index.html'), 'utf-8');
  require('./_ui_mirror').writeProbeVariant(UI_SERVE, variant, html, PROBE, GW);

  const browserInfo = findBrowser();
  if (!browserInfo) { console.log('找不到浏览器'); fs.unlinkSync(variant); cleanup(); process.exit(2); } // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
  const browser = browserInfo.path;
  const profile = path.join(T, 'edge-profile');
  const url = `http://127.0.0.1:${PORT}${GW}/_tmp_record_note_date_sync.html#/record`;
  const args = [
    ...(browserInfo.shell ? [] : ['--headless=new']),
    '--no-sandbox', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--mute-audio', '--disable-extensions',
    `--user-data-dir=${profile}`, `--window-size=${WIN_W},${WIN_H}`,
    '--virtual-time-budget=600000', '--dump-dom', url,
  ];
  const WATCH_MS = Number(process.env.PJ_SHOT_WATCH_MS || 180000);
  const { out: dom, timedOut } = await new Promise((resolve) => {
    const p = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    spawned.add(p);
    let o = '', done = false;
    const finish = (to) => {
      if (done) return;
      done = true; clearTimeout(wd); spawned.delete(p);
      resolve({ out: o, timedOut: to });
    };
    const wd = setTimeout(() => { o += '\n[看门狗] 浏览器超时'; killTree(p.pid); finish(true); }, WATCH_MS);
    p.stdout.on('data', (d) => (o += d));
    p.stderr.on('data', (d) => (o += d));
    p.on('close', () => finish(false));
    p.on('error', () => finish(true));
  });
  try { fs.unlinkSync(variant); } catch (e) { /* ignore */ }

  let diag = null;
  const m = dom.match(/<div id="DIAG"[^>]*>(.*?)<\/div>/s);
  if (m) {
    try { diag = JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')); } catch (e) { /* ignore */ }
  }
  let failed = 0;
  const report = { timedOut, diag, checks: [] };
  const check = (name, ok, detail) => {
    report.checks.push({ name, ok: !!ok, detail: detail || '' });
    if (ok) console.log(`  ✔ ${name}`);
    else { failed++; console.log(`  ✘ ${name}${detail ? ' — ' + detail : ''}`); }
  };
  if (timedOut) { failed++; console.log('  ✘ 浏览器超时'); }
  if (!diag) {
    failed++;
    console.log('  ✘ 未拿到探针结果（' + (dom ? dom.slice(-1200) : '空 DOM') + '）');
  } else {
    console.log('\n【真浏览器探针结果】');
    (diag.checks || []).forEach((c) => check(c.name, c.ok, c.detail));
    if (diag.errors && diag.errors.length) {
      failed++; console.log('  ✘ 探针脚本异常: ' + diag.errors.join(' | '));
    }
    const todayRec = await req('GET', `${GW}/api/v1/daily-records/by-date/${today}?pregnancy_id=${encodeURIComponent(pid)}`);
    const yRec = await req('GET', `${GW}/api/v1/daily-records/by-date/${yDate}?pregnancy_id=${encodeURIComponent(pid)}`);
    const td = todayRec.json && todayRec.json.data;
    const yd = yRec.json && yRec.json.data;
    check('接口核对：今天的分泌物/睡眠备注未被昨天保存覆盖',
      !!(td && td.record_notes && td.record_notes.discharge === '今天分泌物备注'
        && td.record_notes.sleep === '今天睡眠备注'
        && String(td.sleep_start).slice(0, 5) === '23:00' && String(td.sleep_end).slice(0, 5) === '07:00'),
      JSON.stringify(td && { notes: td.record_notes, s: td.sleep_start, e: td.sleep_end }));
    check('接口核对：昨天分泌物备注已改成「昨天分泌物备注改」，睡眠备注/时段保持昨天自己的',
      !!(yd && yd.record_notes && yd.record_notes.discharge === '昨天分泌物备注改'
        && yd.record_notes.sleep === '昨天睡眠备注'
        && String(yd.sleep_start).slice(0, 5) === '22:30' && String(yd.sleep_end).slice(0, 5) === '06:30'),
      JSON.stringify(yd && { notes: yd.record_notes, s: yd.sleep_start, e: yd.sleep_end }));
    check('接口核对：昨天爱爱清空备注后旧列 intimacy_note 也被清掉，新列不残留',
      !!(yd && !String(yd.intimacy_note || '').trim()
        && !(yd.record_notes && String(yd.record_notes.intimacy || '').trim())),
      JSON.stringify(yd && { i: yd.intimacy_note, n: yd.record_notes }));
    const cr = crId;
    let tCustom = {}, yCustom = {};
    try { tCustom = JSON.parse((td && td.custom_records) || '{}'); } catch (e) {}
    try { yCustom = JSON.parse((yd && yd.custom_records) || '{}'); } catch (e) {}
    check('接口核对：自定义项今天的值/备注未被改日期操作误写',
      !!(tCustom[cr] === '今天故事内容' && td.record_notes[cr] === '今天自定义备注'),
      JSON.stringify({ v: tCustom[cr], n: td && td.record_notes && td.record_notes[cr] }));
    check('接口核对：自定义项昨天的值/备注未被取消的弹窗误写',
      !!(yCustom[cr] === '昨天故事内容' && yd.record_notes[cr] === '昨天自定义备注'),
      JSON.stringify({ v: yCustom[cr], n: yd && yd.record_notes && yd.record_notes[cr] }));
  }
  report.failed = failed;
  fs.writeFileSync(path.join(OUT, LABEL + '.json'), JSON.stringify(report, null, 2), 'utf-8');
  console.log(`\n合计: ${report.checks.filter((c) => c.ok).length} 通过 / ${report.checks.filter((c) => !c.ok).length} 失败`);
  console.log('明细: ' + path.join(OUT, LABEL + '.json'));
  cleanup();
  process.exit(failed ? 1 : 0); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
})().catch((e) => { console.error('脚本异常:', e); process.exit(3); }); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
