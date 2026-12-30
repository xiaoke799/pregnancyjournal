/**
 * 记录项备注隔离 + 单项删除 真浏览器端到端核验（2026-12-29 用户反馈）
 *
 * 覆盖：
 *   ① 分泌物 / 皮肤状况 / 孕囊 小弹窗的「备注（可选）」互不串台；
 *   ② 列表里备注只挂在自己记录项下面；
 *   ③ 编辑已有记录（分泌物）弹窗的单选按钮横向排布、不竖排错位；
 *   ④ 大弹窗编辑皮肤状况只改皮肤自己的备注，分泌物不受影响；
 *   ⑤ 列表垃圾桶单项删除只删目标项；编辑弹窗「删除此项」同样只删目标项；
 *   ⑥ 删光当天最后一项后，空行被清理（接口读回无记录）；
 *   ⑦ 统计页数据表备注只取对应指标自己的 record_notes，不展示旧共享 note；
 *   ⑧ 症状 / 营养补充 / 好习惯 / 饮食 均有独立备注输入，小弹窗、大弹窗编辑和列表展示互不串台。
 *
 * 用法：node shot_record_notes_delete.js [标签]
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const env = require('./_env');
const LABEL = process.argv[2] || 'notes-delete';
const ROOT = env.REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const T0 = path.join(os.tmpdir(), 'pj-record-notes-delete');
const OUT = path.join(env.TMP, 'record-notes-delete');
const PORT = Number(process.env.PJ_TCP_PORT || 38523);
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
  // 2026-12-29：本机 Edge 160 无头模式启动即静默退出（0 输出），优先用 Playwright 的 headless_shell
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
  var out = { checks: [], steps: [], errors: [], cards: [], list: {}, layout: {}, notes: {} };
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
    await sleep(350);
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
  function setInput(inp, val) {
    if (!inp) return false;
    var proto = inp.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(inp, val);
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  async function closeQuick(m) {
    if (m) clickButton(m, '取消');
    await waitFor(function () { return !modalWithTitle('记录') && !modalWithTitle('孕囊'); }, 30, 100);
    await sleep(250);
  }
  async function saveModal(m) {
    clickButton(m, '保存');
    await waitFor(function () { return !m || m.offsetWidth <= 4; }, 60, 120);
    await sleep(700);
  }
  function listSnapshot() {
    var items = document.querySelectorAll('.category-list .category-item'), res = {};
    for (var k = 0; k < items.length; k++) {
      var it = items[k];
      var lab = clean((it.querySelector('.row-label') || {}).textContent);
      if (!lab) continue;
      var noteEl = it.querySelector('.row-note-text');
      res[lab] = {
        hasData: it.classList.contains('has-data'),
        preview: clean((it.querySelector('.row-preview') || {}).textContent),
        note: noteEl ? clean(noteEl.textContent) : '',
        hasDelete: !!it.querySelector('.row-delete-btn'),
      };
    }
    return res;
  }
  function rowEl(label) {
    var items = document.querySelectorAll('.category-list .category-item');
    for (var k = 0; k < items.length; k++) {
      var lab = clean((items[k].querySelector('.row-label') || {}).textContent);
      if (lab === label) return items[k];
    }
    return null;
  }
  async function openEdit(label) {
    var item = rowEl(label);
    if (!item) return null;
    item.querySelector('.category-row').click();
    var m = await waitFor(function () { return modalWithTitle('编辑记录'); }, 60, 120);
    await sleep(350);
    return m;
  }
  function visibleDialogs() {
    var ds = document.querySelectorAll('.n-dialog'), r = [];
    for (var k = 0; k < ds.length; k++) if (ds[k].offsetWidth > 4) r.push(ds[k]);
    return r;
  }
  async function confirmDelete(beforeNodes) {
    var baseline = beforeNodes || [];
    var dlg = await waitFor(function () {
      var ds = visibleDialogs();
      for (var k = ds.length - 1; k >= 0; k--) {
        if (baseline.indexOf(ds[k]) >= 0) continue;
        if (clean(ds[k].textContent).indexOf('删除这项记录') >= 0) return ds[k];
      }
      return null;
    }, 40, 100);
    if (!dlg) { out.steps.push('未找到新的删除确认弹窗'); return false; }
    await sleep(200);
    var clicked = clickButton(dlg, '删除');
    if (!clicked) { out.steps.push('确认弹窗里没点到删除按钮: ' + clean(dlg.textContent)); return false; }
    // 等这个确认弹窗自己关闭（只盯本次节点，避免旧弹窗残留导致误判/误点）
    await waitFor(function () { return !dlg.isConnected || dlg.offsetWidth <= 4; }, 50, 100);
    return true;
  }
  async function clickRadio(m, text) {
    var rs = m.querySelectorAll('.n-radio-button');
    for (var k = 0; k < rs.length; k++) if (clean(rs[k].textContent) === text) { rs[k].click(); return true; }
    return false;
  }
  async function deleteListItem(label) {
    var item = rowEl(label);
    if (!item) return false;
    var before = visibleDialogs().slice();
    var btn = item.querySelector('.row-delete-btn');
    if (!btn) return false;
    btn.click();
    var ok = await confirmDelete(before);
    if (!ok) return false;
    await waitFor(function () {
      var it = rowEl(label);
      return it && !it.classList.contains('has-data');
    }, 60, 150);
    await sleep(350);
    return true;
  }

  async function main() {
    try {
      // 等记录页与列表就绪
      await waitFor(function () { return document.querySelector('.action-bar button.n-button') && document.querySelector('.category-item'); }, 100, 150);
      await sleep(600);

      // ① 分泌物备注
      var mD = await openQuick('分泌物');
      check('打开分泌物小弹窗', !!mD, mD ? '' : '未弹出');
      if (mD) {
        out.notes.dischargeInitial = noteInput(mD) ? noteInput(mD).value : '(无输入框)';
        check('分泌物备注初始为空（不串旧共享残留）', out.notes.dischargeInitial === '', out.notes.dischargeInitial);
        await clickRadio(mD, '偏多');
        setInput(noteInput(mD), '淡粉色血迹');
        await sleep(200);
        await saveModal(mD);
      }
      await sleep(700);

      // ② 皮肤状况备注
      var mS = await openQuick('皮肤状况');
      check('打开皮肤状况小弹窗', !!mS, mS ? '' : '未弹出');
      if (mS) {
        out.notes.skinInitial = noteInput(mS) ? noteInput(mS).value : '(无输入框)';
        check('皮肤状况备注初始为空（没串入分泌物备注）', out.notes.skinInitial === '', out.notes.skinInitial);
        setInput(noteInput(mS), '123');
        await sleep(200);
        await saveModal(mS);
      }
      await sleep(700);

      // ③ 孕囊备注不应带出分泌物备注
      var mG = await openQuick('孕囊');
      check('打开孕囊小弹窗', !!mG, mG ? '' : '未弹出');
      if (mG) {
        out.notes.sacInitial = noteInput(mG) ? noteInput(mG).value : '(无输入框)';
        check('孕囊备注初始为空（没串入分泌物备注）', out.notes.sacInitial === '', out.notes.sacInitial);
        await closeQuick(mG);
      }

      // ④ 重新打开两个小弹窗，预填各自备注
      var mS2 = await openQuick('皮肤状况');
      if (mS2) {
        out.notes.skinReopen = noteInput(mS2) ? noteInput(mS2).value : '(无输入框)';
        check('皮肤状况重新打开预填自己的备注 123', out.notes.skinReopen === '123', out.notes.skinReopen);
        await closeQuick(mS2);
      }
      var mD2 = await openQuick('分泌物');
      if (mD2) {
        out.notes.dischargeReopen = noteInput(mD2) ? noteInput(mD2).value : '(无输入框)';
        check('分泌物重新打开预填自己的备注 淡粉色血迹', out.notes.dischargeReopen === '淡粉色血迹', out.notes.dischargeReopen);
        await closeQuick(mD2);
      }

      // ⑤ 列表备注各归各项
      await sleep(500);
      out.list.afterCreate = listSnapshot();
      check('列表：分泌物条目备注=淡粉色血迹',
        out.list.afterCreate['分泌物'] && out.list.afterCreate['分泌物'].note === '淡粉色血迹',
        JSON.stringify(out.list.afterCreate['分泌物']));
      check('列表：皮肤状况条目备注=123',
        out.list.afterCreate['皮肤状况'] && out.list.afterCreate['皮肤状况'].note === '123',
        JSON.stringify(out.list.afterCreate['皮肤状况']));
      check('列表：孕囊条目没有备注',
        out.list.afterCreate['孕囊'] && out.list.afterCreate['孕囊'].note === '',
        JSON.stringify(out.list.afterCreate['孕囊']));
      check('列表：有数据的条目带单项删除按钮',
        !!(out.list.afterCreate['分泌物'] && out.list.afterCreate['分泌物'].hasDelete
          && out.list.afterCreate['皮肤状况'] && out.list.afterCreate['皮肤状况'].hasDelete));

      // ⑥ 大弹窗编辑分泌物：单选按钮必须横向排布 + 备注预填正确
      var eD = await openEdit('分泌物');
      check('点击分泌物条目打开编辑弹窗', !!eD, eD ? '' : '未弹出');
      if (eD) {
        out.notes.editDischargeNote = noteInput(eD) ? noteInput(eD).value : '(无输入框)';
        check('编辑弹窗：分泌物备注预填=淡粉色血迹', out.notes.editDischargeNote === '淡粉色血迹', out.notes.editDischargeNote);
        var radios = eD.querySelectorAll('.form-area .n-radio-button');
        var tops = [], lefts = [], ws = [], hs = [], ots = [], ows = [], ohs = [], displays = [], texts = [];
        for (var i = 0; i < radios.length; i++) {
          var r = radios[i], rect = r.getBoundingClientRect();
          tops.push(Math.round(rect.top)); lefts.push(Math.round(rect.left));
          ws.push(Math.round(rect.width)); hs.push(Math.round(rect.height));
          ots.push(r.offsetTop); ows.push(r.offsetWidth); ohs.push(r.offsetHeight);
          displays.push(getComputedStyle(r).display); texts.push(clean(r.textContent));
        }
        var maxTop = Math.max.apply(null, tops), minTop = Math.min.apply(null, tops);
        var maxOT = Math.max.apply(null, ots), minOT = Math.min.apply(null, ots);
        out.layout = { count: radios.length, tops: tops, ots: ots, lefts: lefts, widths: ws, heights: hs, ows: ows, ohs: ohs, displays: displays, texts: texts };
        check('编辑弹窗：分泌物 3 个单选项横向同一行（不竖排）',
          radios.length === 3 && (maxTop - minTop) <= 2 && (maxOT - minOT) <= 1 && lefts[1] > lefts[0] && lefts[2] > lefts[1],
          JSON.stringify(out.layout));
        check('编辑弹窗：单选按钮显示为正常横向控件（display 不是 block，宽高正常）',
          displays.every(function (d) { return d !== 'block'; })
          && ows.every(function (w) { return w > 30 && w < 150; })
          && ohs.every(function (h) { return h > 20 && h < 60; }),
          JSON.stringify(out.layout));
        await closeQuick(eD);
      }
      await sleep(400);

      // ⑦ 大弹窗编辑皮肤备注：只影响皮肤自己
      var eS = await openEdit('皮肤状况');
      check('点击皮肤状况条目打开编辑弹窗', !!eS, eS ? '' : '未弹出');
      if (eS) {
        out.notes.editSkinNote = noteInput(eS) ? noteInput(eS).value : '(无输入框)';
        check('编辑弹窗：皮肤备注预填=123（不串分泌物）', out.notes.editSkinNote === '123', out.notes.editSkinNote);
        setInput(noteInput(eS), '456');
        await sleep(200);
        await saveModal(eS);
      }
      await sleep(800);
      var list2 = listSnapshot();
      out.list.afterEdit = list2;
      check('大弹窗保存后：皮肤备注变成 456，分泌物仍为 淡粉色血迹',
        list2['皮肤状况'] && list2['皮肤状况'].note === '456'
          && list2['分泌物'] && list2['分泌物'].note === '淡粉色血迹',
        JSON.stringify({ skin: list2['皮肤状况'], discharge: list2['分泌物'] }));

      // ⑧ 列表垃圾桶删除分泌物：只删分泌物
      var dItem = rowEl('分泌物');
      var beforeListDlg = visibleDialogs().slice();
      if (dItem && dItem.querySelector('.row-delete-btn')) dItem.querySelector('.row-delete-btn').click();
      var confirmed = await confirmDelete(beforeListDlg);
      check('列表垃圾桶弹出删除确认并确认成功', confirmed);
      await waitFor(function () {
        var it = rowEl('分泌物');
        return it && !it.classList.contains('has-data');
      }, 60, 150);
      await sleep(500);
      var list3 = listSnapshot();
      out.list.afterDeleteList = list3;
      check('列表删除分泌物后：分泌物回到可添加态，皮肤 456 仍在',
        list3['分泌物'] && !list3['分泌物'].hasData && list3['分泌物'].note === ''
          && list3['皮肤状况'] && list3['皮肤状况'].hasData && list3['皮肤状况'].note === '456',
        JSON.stringify({ discharge: list3['分泌物'], skin: list3['皮肤状况'] }));

      // ⑨ 大弹窗「删除此项」删掉皮肤（当天最后一项 → 空行应被清理）
      var eS2 = await openEdit('皮肤状况');
      check('再次打开皮肤状况编辑弹窗', !!eS2, eS2 ? '' : '未弹出');
      if (eS2) {
        var beforeEditDlg = visibleDialogs().slice();
        var hasDeleteBtn = clickButton(eS2, '删除此项');
        check('编辑弹窗有「删除此项」按钮', hasDeleteBtn);
        if (hasDeleteBtn) {
          var c2 = await confirmDelete(beforeEditDlg);
          check('编辑弹窗删除确认成功', c2);
          await waitFor(function () { return !modalWithTitle('编辑记录'); }, 60, 120);
          await waitFor(function () {
            var it = rowEl('皮肤状况');
            return it && !it.classList.contains('has-data');
          }, 60, 150);
        }
      }
      await sleep(700);
      var list4 = listSnapshot();
      out.list.afterDeleteDialog = list4;
      check('编辑弹窗删除皮肤后：皮肤回到可添加态、无残留备注',
        list4['皮肤状况'] && !list4['皮肤状况'].hasData && list4['皮肤状况'].note === '',
        JSON.stringify(list4['皮肤状况']));

      // ⑨b 症状 / 营养补充 / 好习惯 / 饮食：全部记录项都有各自独立的备注入口，互不串台
      var mSym2 = await openQuick('症状');
      check('打开症状小弹窗', !!mSym2, mSym2 ? '' : '未弹出');
      if (mSym2) {
        var symChip = mSym2.querySelector('.symptom-chip-label');
        check('症状小弹窗有独立备注输入框', !!noteInput(mSym2) && !!symChip);
        if (symChip) symChip.click();
        setInput(noteInput(mSym2), '症状备注');
        await sleep(150);
        await saveModal(mSym2);
      }
      await sleep(500);

      var mSup2 = await openQuick('补充剂', '补充');
      check('打开补充剂小弹窗', !!mSup2, mSup2 ? '' : '未弹出');
      if (mSup2) {
        var supChip = mSup2.querySelector('.supp-chip');
        check('补充剂小弹窗有独立备注输入框', !!noteInput(mSup2) && !!supChip);
        if (supChip) supChip.click();
        setInput(noteInput(mSup2), '补充备注');
        await sleep(150);
        await saveModal(mSup2);
      }
      await sleep(500);

      var mHab2 = await openQuick('好习惯');
      check('打开好习惯小弹窗', !!mHab2, mHab2 ? '' : '未弹出');
      if (mHab2) {
        var habTa = mHab2.querySelector('.quick-form textarea');
        check('好习惯小弹窗有独立备注输入框', !!noteInput(mHab2) && !!habTa);
        setInput(habTa, '散步30分钟');
        setInput(noteInput(mHab2), '习惯备注');
        await sleep(150);
        await saveModal(mHab2);
      }
      await sleep(500);

      var mDiet2 = await openQuick('饮食');
      check('打开饮食小弹窗', !!mDiet2, mDiet2 ? '' : '未弹出');
      if (mDiet2) {
        var dietTa = mDiet2.querySelector('.quick-form textarea');
        check('饮食小弹窗有独立备注输入框', !!noteInput(mDiet2) && !!dietTa);
        setInput(dietTa, '小米粥');
        setInput(noteInput(mDiet2), '饮食备注');
        await sleep(150);
        await saveModal(mDiet2);
      }
      await sleep(700);

      var list5 = listSnapshot();
      out.list.afterAllNotes = list5;
      check('列表：症状备注独立显示', !!(list5['症状'] && list5['症状'].note === '症状备注'), JSON.stringify(list5['症状']));
      check('列表：营养补充备注独立显示', !!(list5['营养补充'] && list5['营养补充'].note === '补充备注'), JSON.stringify(list5['营养补充']));
      check('列表：好习惯备注独立显示', !!(list5['好习惯'] && list5['好习惯'].note === '习惯备注'), JSON.stringify(list5['好习惯']));
      check('列表：饮食备注独立显示（不串其它三项）',
        !!(list5['饮食备注'] && list5['饮食备注'].note === '饮食备注'
          && list5['症状'] && list5['症状'].note !== '饮食备注'
          && list5['营养补充'] && list5['营养补充'].note !== '饮食备注'),
        JSON.stringify(list5['饮食备注']));

      // 大弹窗编辑症状：通用备注框应预填「症状备注」，改成「症状备注2」不影响其它三项
      var eSym = await openEdit('症状');
      if (eSym) {
        var eSymNote = noteInput(eSym) ? noteInput(eSym).value : '(无输入框)';
        check('编辑弹窗：症状通用备注预填=症状备注', eSymNote === '症状备注', eSymNote);
        setInput(noteInput(eSym), '症状备注2');
        await sleep(150);
        await saveModal(eSym);
      } else {
        check('编辑弹窗：症状通用备注预填=症状备注', false, '未打开编辑弹窗');
      }
      await sleep(600);
      var list6 = listSnapshot();
      check('大弹窗改症状备注只影响症状，补充/习惯/饮食备注不变',
        !!(list6['症状'] && list6['症状'].note === '症状备注2'
          && list6['营养补充'] && list6['营养补充'].note === '补充备注'
          && list6['好习惯'] && list6['好习惯'].note === '习惯备注'
          && list6['饮食备注'] && list6['饮食备注'].note === '饮食备注'),
        JSON.stringify({ s: list6['症状'], p: list6['营养补充'], h: list6['好习惯'], d: list6['饮食备注'] }));

      // 清掉这四项，恢复空列表（顺便验证批量清理不互相影响；最后一项删完空行由接口清理）
      var clearedSym = await deleteListItem('症状');
      var clearedSup = await deleteListItem('营养补充');
      var clearedHab = await deleteListItem('好习惯');
      var clearedDiet = await deleteListItem('饮食备注');
      check('清理新增四项：列表删除均成功并清掉各自备注',
        !!(clearedSym && clearedSup && clearedHab && clearedDiet),
        JSON.stringify({ sym: clearedSym, sup: clearedSup, hab: clearedHab, diet: clearedDiet }));
      await sleep(400);

      // ⑩ 统计页备注不串：前天/昨天种入体重+血压（含旧共享 note）
      location.hash = '#/stats';
      await waitFor(function () {
        var cards = document.querySelectorAll('.metric-card .card-title');
        for (var k = 0; k < cards.length; k++) if (clean(cards[k].textContent).indexOf('体重变化') >= 0) {
          var ts = document.querySelectorAll('.metric-card .card-title');
          for (var j = 0; j < ts.length; j++) if (clean(ts[j].textContent).indexOf('血压变化') >= 0) return true;
        }
        return false;
      }, 150, 150);
      await sleep(1000);
      var cards = document.querySelectorAll('.metric-card');
      for (var c = 0; c < cards.length; c++) {
        var title = clean((cards[c].querySelector('.card-title') || {}).textContent);
        if (title !== '体重变化' && title !== '血压变化') continue;
        var noteCells = cards[c].querySelectorAll('.col-note');
        var notes = [];
        for (var n = 0; n < noteCells.length; n++) notes.push(clean(noteCells[n].textContent));
        out.cards.push({ title: title, notes: notes, text: clean(cards[c].textContent) });
      }
      var wCard = null, bCard = null;
      for (var x = 0; x < out.cards.length; x++) {
        if (out.cards[x].title === '体重变化') wCard = out.cards[x];
        if (out.cards[x].title === '血压变化') bCard = out.cards[x];
      }
      check('统计页：体重卡备注只显示体重专属备注',
        !!(wCard && wCard.notes.indexOf('体重专属') >= 0 && wCard.notes.indexOf('旧共享残留') < 0 && wCard.text.indexOf('血压专属') < 0),
        JSON.stringify(wCard));
      check('统计页：血压卡备注只显示血压专属备注（不串体重/旧共享）',
        !!(bCard && bCard.notes.indexOf('血压专属') >= 0 && bCard.notes.indexOf('体重专属') < 0 && bCard.text.indexOf('旧共享残留') < 0),
        JSON.stringify(bCard));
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

  // 昨天：体重 + 血压，用于统计页备注隔离核对（含一条旧共享 note 残留）
  const yDate = dstr(-1);
  await req('POST', GW + '/api/v1/daily-records', {
    pregnancy_id: pid, record_date: yDate, weight: 60,
    note: '旧共享残留', record_notes: { weight: '体重专属' },
  });
  await req('POST', GW + '/api/v1/daily-records', {
    pregnancy_id: pid, record_date: yDate,
    blood_pressure_systolic: 120, blood_pressure_diastolic: 80,
    record_notes: { blood_pressure: '血压专属' },
  });

  const variant = path.join(UI_SERVE, '_tmp_record_notes_delete.html');
  const html = fs.readFileSync(path.join(UI_SERVE, 'index.html'), 'utf-8');
  require('./_ui_mirror').writeProbeVariant(UI_SERVE, variant, html, PROBE, GW);

  const browserInfo = findBrowser();
  if (!browserInfo) { console.log('找不到 Edge/Chrome'); fs.unlinkSync(variant); cleanup(); process.exit(2); } // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
  const browser = browserInfo.path;
  const profile = path.join(T, 'edge-profile');
  const url = `http://127.0.0.1:${PORT}${GW}/_tmp_record_notes_delete.html#/record`;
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
    // 删掉当天最后一项后空行应被清理：接口读回应无记录（code!==0 或 data 为空）
    const today = dstr(0);
    const after = await req('GET', `${GW}/api/v1/daily-records/by-date/${today}?pregnancy_id=${encodeURIComponent(pid)}`);
    const noRow = !after.json || after.json.code !== 0 || !after.json.data;
    check('接口核对：删光当天记录后空行已清理（读回无记录）', noRow, `status=${after.status} json=${JSON.stringify(after.json)}`);
    // 昨天统计种子数据仍完好
    const y = await req('GET', `${GW}/api/v1/daily-records/by-date/${yDate}?pregnancy_id=${encodeURIComponent(pid)}`);
    const yd = y.json && y.json.data;
    check('接口核对：昨天统计种子记录未被测试流程误删',
      !!(yd && Number(yd.weight) === 60 && Number(yd.blood_pressure_systolic) === 120
        && yd.record_notes && yd.record_notes.weight === '体重专属' && yd.record_notes.blood_pressure === '血压专属'),
      JSON.stringify(yd && { w: yd.weight, bp: yd.blood_pressure_systolic, n: yd.record_notes }));
  }
  report.failed = failed;
  fs.writeFileSync(path.join(OUT, LABEL + '.json'), JSON.stringify(report, null, 2), 'utf-8');
  console.log(`\n合计: ${report.checks.filter((c) => c.ok).length} 通过 / ${report.checks.filter((c) => !c.ok).length} 失败`);
  console.log('明细: ' + path.join(OUT, LABEL + '.json'));
  cleanup();
  process.exit(failed ? 1 : 0); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程
})().catch((e) => { console.error('脚本异常:', e); cleanupBestEffort(); process.exit(3); }); // pj-harness-ok: 真浏览器 E2E 需硬退出清理后台服务与子进程

function cleanupBestEffort() {
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync('wmic', ['process', 'where', "name='msedge.exe' and commandline like '%pj-record-notes-delete%'", 'get', 'processid'], { encoding: 'utf-8' });
    (out.match(/\d+/g) || []).forEach((pid) => { try { execFileSync('taskkill', ['/PID', pid, '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* ignore */ } });
  } catch (e) { /* ignore */ }
}
