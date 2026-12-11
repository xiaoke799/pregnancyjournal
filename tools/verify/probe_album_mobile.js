/**
 * 相册页移动端体检：390px 视口下找出「撑宽页面」的元素并截图。
 *
 * 背景（用户反馈）：相册 0.0.29 新增的格式提示在手机端撑大页面、
 * 整页过大、交互吃力。本脚本不猜 —— 直接量：
 *   ① document.scrollWidth 是否超过视口（= 有横向滚动）
 *   ② 遍历全部元素，列出宽度超过视口的「元凶」（类名 + 实际宽度）
 *   ③ 分别对「空相册 / 有照片的时间线 / 上传对话框展开」三个状态各测一轮
 *
 * 用法：node probe_album_mobile.js
 * 产物：tools/verify/.tmp/checkup-shot/album_mobile_<状态>.png / .json
 */
const { spawn } = require('child_process');
const { spawnSync } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const T = path.join(os.tmpdir(), 'pj-album-mobile');
const OUT = path.join(require('./_env').TMP, 'checkup-shot');
const PORT = Number(process.env.PJ_TCP_PORT || 38499);
const GW = '/app/pregnancyjournal';
// 界面从哪来：显式给 PJ_UI_DIR 就用它；否则**现从 frontend/ 源码构建到临时目录**。
// 为什么不再默认 app/ui：那是共享产物，往往落后于源码（本次加「批量删确认框」时
// app/ui 里还是旧版）。拿旧产物验新行为，套件会一直绿得毫无意义。
const UI_DIR_ENV = process.env.PJ_UI_DIR || '';
const VW = 390; // iPhone 12/13/14 逻辑宽

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

let UI_DIR = UI_DIR_ENV;
let UI_SERVE = null;
let env = null;

/** 构建/选取界面 + 派生服务端环境（要在这里做，构建完才知道 UI_SERVE 在哪） */
function prepareUi() {
  if (!UI_DIR) {
    const vite = path.join(ROOT, 'frontend/node_modules/vite/bin/vite.js');
    UI_DIR = path.join(T, 'ui-build');
    if (!fs.existsSync(vite)) {
      console.log('⚠️ 找不到 vite，退回 app/ui（可能是旧产物）');
      UI_DIR = path.join(ROOT, 'app/ui');
    } else {
      const t0 = Date.now();
      const r = spawnSync(process.execPath, [vite, 'build', '--outDir', UI_DIR, '--emptyOutDir'], {
        cwd: path.join(ROOT, 'frontend'),
        encoding: 'utf-8',
      });
      if (r.status !== 0) {
        console.log('前端构建失败（本套件跑当前源码，不跑 app/ui 旧产物）:');
        console.log(String(r.stdout || '').slice(-600) + String(r.stderr || '').slice(-1500));
        process.exit(2); // pj-harness-ok 构建失败就没东西可测，直接收尾（此时服务还没起）
      }
      console.log(`前端构建(临时目录): ${Math.round((Date.now() - t0) / 1000)}s`);
    }
  }
  UI_SERVE = require('./_ui_mirror').makeUiServe(T, UI_DIR);
  env = {
    ...process.env,
    APP_MODE: 'dev',
    FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
    PJ_TCP_PORT: String(PORT),
    STORAGE_DIR: T, DATABASE_PATH: path.join(T, 'pj.db'),
    PHOTOS_DIR: path.join(T, 'photos'), MEDIA_DIR: path.join(T, 'media'),
    BACKUPS_DIR: path.join(T, 'backups'), DATA_DIR: T, LOG_DIR: path.join(T, 'logs'),
    STATIC_DIR: UI_SERVE,
  };
}

function req(m, p, { headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method: m, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null; try { json = JSON.parse(buf.toString('utf8')); } catch (e) {}
        resolve({ status: res.statusCode, json, buf });
      });
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  for (const c of [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ]) { if (fs.existsSync(c)) return c; }
  return null;
}

// 1x1 红色 JPEG（最小合法图）
const TINY_JPEG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbfa28a2800a28a2800a28a2803ffd9',
  'hex');

// String.raw：里面的正则（/\s+/）要原样进页面，不能被这里的转义吃掉
const PROBE = String.raw`
<script>
(function () {
  var R = [];
  // 发出去的 DELETE 全部记下来：批量删的红线是「确认之前一个请求都不许发」
  var DEL = [];
  var logged = false;
  (function hook() {
    var oOpen = XMLHttpRequest.prototype.open;
    var oSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) {
      this.__m = String(m).toUpperCase(); this.__u = String(u);
      return oOpen.apply(this, arguments);
    };
    XMLHttpRequest.prototype.send = function () {
      if (this.__m === 'DELETE') DEL.push(this.__u);
      return oSend.apply(this, arguments);
    };
    if (window.fetch) {
      var of = window.fetch;
      window.fetch = function (input, init) {
        var m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        if (m === 'DELETE') DEL.push(String((input && input.url) || input));
        return of.apply(this, arguments);
      };
    }
  })();
  function flush() {
    if (logged) return; logged = true;
    var h = document.getElementById('DIAG') || document.createElement('div');
    h.id = 'DIAG'; h.style.display = 'none';
    h.textContent = R.join(' ;; ');
    document.body.appendChild(h);
  }
  // 按文案找按钮：相册头部的按钮顺序会变（2026-12-11 就多了「选择」），
  // 按位置取第一个的老写法已经踩过一次坑
  function btn(root, txt) {
    var list = Array.prototype.slice.call((root || document).querySelectorAll('button'));
    for (var i = 0; i < list.length; i++) {
      if (String(list[i].textContent || '').trim().indexOf(txt) >= 0) return list[i];
    }
    return null;
  }
  function cards() { return document.querySelectorAll('.timeline-card').length; }
  function txt(el) { return el ? String(el.textContent || '').trim().replace(/\s+/g, ' ') : 'none'; }

  function dlgs() { return Array.prototype.slice.call(document.querySelectorAll('.n-dialog')); }
  function lastDlg() { var l = dlgs(); return l.length ? l[l.length - 1] : null; }
  // 不能写死 setTimeout(3500) 等网络：headless 的 --virtual-time-budget 会把定时器
  // 快进，而真实请求仍要花真实毫秒 —— 固定等待会「有时绿有时红」（2026-12-11 实测：
  // 同一份代码连跑两次，一次 14/0、一次 11/3）。改成轮询到条件成立为止。
  function until(cond, maxMs, ok, bad) {
    var t0 = Date.now();
    var i = 0;
    (function tick() {
      if (cond()) return ok();
      if (Date.now() - t0 > maxMs || i++ > 600) return bad && bad();
      setTimeout(tick, 60);
    })();
  }

// 批量删全流程：选择 → 全选当前 → （筛一下看提示）→ 删除（必须弹框）→ 取消 → 再删 → 确认
  function bulkFlow(next) {
    var sel = btn(document.querySelector('.album-header'), '选择');
    R.push('bulk_selectBtn=' + (sel ? 'ok' : 'missing'));
    if (!sel) return next();
    sel.click();
    until(function () { return !!document.querySelector('.bulk-bar'); }, 4000, function () {
      R.push('bulk_bar=shown');
      var all = btn(document.querySelector('.bulk-bar'), '全选当前');
      if (all) all.click();
      until(function () {
        return txt(document.querySelector('.bulk-info')).indexOf('已选 2 项') >= 0;
      }, 4000, function () {
        R.push('bulk_info=' + txt(document.querySelector('.bulk-info')));
        // 选择模式里再改筛选：选中项不能被悄悄裁掉，但必须明说「有几项不在当前筛选」
        //（不然在「全部」里选了 10 张、切到「B超」只剩 2 张，点删除会删掉 10 张）
        setKeyword('B超');
        until(function () { return cards() === 1; }, 4000, function () {
          R.push('bulk_filteredCards=' + cards());
          R.push('bulk_infoFiltered=' + txt(document.querySelector('.bulk-info')));
          R.push('bulk_hiddenHint=' + (/不在当前筛选/.test(txt(document.querySelector('.bulk-info'))) ? 'yes' : 'no'));
          setKeyword('');
          until(function () { return cards() === 2; }, 4000, function () {
            R.push('bulk_backTo2=' + cards());
            bulkConfirm();
          }, bulkConfirm);
        }, function () {
          R.push('bulk_filteredCards=' + cards());
          setKeyword('');
          bulkConfirm();
        });
      }, function () {
        R.push('bulk_info=' + txt(document.querySelector('.bulk-info')));
        next();
      });
    }, function () {
      R.push('bulk_bar=hidden');
      next();
    });

    // 公共尾巴：点「删除」→ 必须弹框 → 取消 → 再弹一次 → 确认删除
    function bulkConfirm() {
      var bar = document.querySelector('.bulk-bar');
      // 批量条是 position:fixed，撑宽了不会让 document 横向滚动 —— 得量它自己
      R.push('bulk_barOverflow=' + (bar && bar.scrollWidth > bar.clientWidth + 1 ? 'yes' : 'no'));
      scan('bulk');
      var del = document.querySelector('.bulk-btn-del');
      R.push('bulk_delBtn=' + (del ? (del.disabled ? 'disabled' : 'ok') : 'missing'));
      if (!del) return next();
      // ⚠️ 基线要取「点之前」有几个框：naive-ui 关框的离场过渡在 headless 下不推进，
      // 之前那个单张删除的旧节点会一直挂在 DOM 里；用「>= 1」会立刻命中旧节点、
      // 读到上一个框的标题（本轮实测：confirm_title 读成「删除这张照片？」）
      var beforeBulk = dlgs().length;
      del.click();
      until(function () { return dlgs().length > beforeBulk; }, 4000, function () {
        var dlg = lastDlg();
        R.push('confirm_dialog=yes');
        R.push('confirm_title=' + txt(dlg && dlg.querySelector('.n-dialog__title')));
        R.push('confirm_content=' + txt(dlg && dlg.querySelector('.n-dialog__content')));
        R.push('confirm_delBefore=' + DEL.length);
        R.push('confirm_cardsBefore=' + cards());
        var cancel = btn(dlg, '取消');
        if (cancel) cancel.click();
        // ⚠️ 不能拿「.n-dialog 节点消失」当取消生效的证据：naive-ui 关框先走
        // fade-in-scale-up-transition 的离场，headless + --virtual-time-budget 下这段
        // CSS 过渡不推进，节点会一直挂在 DOM 里（2026-12-11 实测，纯假象）。
        // 真正要证明的是「没删东西」，以及「闸门已释放、还能再弹一次」。
        // 也别在同一个 tick 里查 disabled —— Vue 的更新在微任务里，点完立刻读是旧值。
        until(function () {
          var b = document.querySelector('.bulk-btn-del');
          return !!b && !b.disabled && DEL.length === 0 && cards() === 2;
        }, 4000, function () {
          R.push('afterCancel_btn=ok');
          R.push('afterCancel_dialogNodes=' + dlgs().length);
          R.push('afterCancel_del=' + DEL.length);
          R.push('afterCancel_cards=' + cards());
          var before = dlgs().length;
          var del2 = document.querySelector('.bulk-btn-del');
          R.push('reopen_btn=' + (del2 ? (del2.disabled ? 'disabled' : 'ok') : 'missing'));
          if (del2) del2.click();
          // 再点一次必须**多出一个新框**（不是旧节点还在）：这也证明 bulkConfirming 复位了
          until(function () { return dlgs().length > before; }, 4000, function () {
            var dlg2 = lastDlg();
            R.push('reopen_dialog=yes');
            var ok = btn(dlg2, '删除');
            if (ok) ok.click();
            until(function () { return DEL.length >= 2; }, 8000, function () {
              until(function () { return cards() === 0; }, 8000, function () {
                R.push('afterConfirm_del=' + DEL.length);
                R.push('afterConfirm_cards=' + cards());
                R.push('afterConfirm_bulkBar=' + (document.querySelector('.bulk-bar') ? 'shown' : 'hidden'));
                R.push('afterConfirm_empty=' + txt(document.querySelector('.empty-state')).slice(0, 24));
                next();
              }, function () {
                R.push('afterConfirm_cards=' + cards());
                R.push('afterConfirm_del=' + DEL.length);
                R.push('afterConfirm_bulkBar=' + (document.querySelector('.bulk-bar') ? 'shown' : 'hidden'));
                next();
              });
            }, function () {
              R.push('afterConfirm_del=' + DEL.length);
              R.push('afterConfirm_cards=' + cards());
              next();
            });
          }, function () {
            R.push('reopen_dialog=no');
            R.push('afterConfirm_del=' + DEL.length);
            R.push('afterConfirm_cards=' + cards());
            next();
          });
        }, function () {
          R.push('afterCancel_btn=disabled');
          R.push('afterCancel_dialogNodes=' + dlgs().length);
          R.push('afterCancel_del=' + DEL.length);
          R.push('afterCancel_cards=' + cards());
          next();
        });
      }, function () {
        R.push('confirm_dialog=no');
        R.push('confirm_delBefore=' + DEL.length);
        R.push('confirm_cardsBefore=' + cards());
        next();
      });
    }
  }

  /** 搜索框是受控的：改 value 后要自己派发 input，Vue 才会收到 */
  function setKeyword(v) {
    var inp = document.querySelector('.album-search-input');
    if (!inp) return false;
    inp.value = v;
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  // 封面 + 「搜封面能搜到」：新增的两个搜索词（视频/封面）不是库里现成的字段，
  // 没人点一遍就没人发现它们失效
  function coverFlow(next) {
    var setBtn = btn(document.querySelector('.timeline-card'), '设为封面');
    R.push('cover_btn=' + (setBtn ? 'ok' : 'missing'));
    if (!setBtn) return next();
    setBtn.click();
    until(function () { return document.querySelectorAll('.cover-flag').length === 1; }, 8000, function () {
      R.push('cover_flags=1');
      R.push('cover_btnText=' + (btn(document.querySelector('.timeline-card'), '取消封面') ? '取消封面' : 'none'));
      R.push('search_input=' + (setKeyword('封面') ? 'ok' : 'missing'));
      until(function () { return cards() === 1; }, 4000, function () {
        R.push('search_cover_cards=' + cards());
        setKeyword('');
        until(function () { return cards() === 2; }, 4000, function () {
          R.push('search_cleared_cards=' + cards());
          // 取消封面另走一遍：只测「设上」的话，界面把 is_cover 永远写 1 也能绿，
          // 而用户会发现「取消不了」
          var off = btn(document.querySelector('.timeline-card'), '取消封面');
          R.push('cover_offBtn=' + (off ? 'ok' : 'missing'));
          if (!off) return next();
          off.click();
          until(function () { return document.querySelectorAll('.cover-flag').length === 0; }, 8000, function () {
            R.push('cover_off=yes');
            var on = btn(document.querySelector('.timeline-card'), '设为封面');
            if (!on) return next();
            on.click();
            until(function () { return document.querySelectorAll('.cover-flag').length === 1; }, 8000, function () {
              R.push('cover_back=1');
              // 单张删除封面照片：正文里要提一句，否则用户是在导出的 PDF 里才发现封面没了
              var coverCard = null;
              document.querySelectorAll('.timeline-card').forEach(function (c) {
                if (c.querySelector('.cover-flag')) coverCard = c;
              });
              var delOne = coverCard && btn(coverCard, '删除');
              R.push('singleDelBtn=' + (delOne ? 'ok' : 'missing'));
              if (!delOne) return next();
              var beforeDlg = dlgs().length;
              delOne.click();
              until(function () { return dlgs().length > beforeDlg; }, 4000, function () {
                var d1 = lastDlg();
                R.push('singleDel_title=' + txt(d1 && d1.querySelector('.n-dialog__title')));
                R.push('singleDel_coverTip=' + (/封面/.test(txt(d1 && d1.querySelector('.n-dialog__content'))) ? 'yes' : 'no'));
                var cancel1 = btn(d1, '取消');
                if (cancel1) cancel1.click();
                next();
              }, function () { R.push('singleDel_dialog=no'); next(); });
            }, next);
          }, function () {
            R.push('cover_off=' + document.querySelectorAll('.cover-flag').length);
            next();
          });
        }, next);
      }, function () {
        R.push('search_cover_cards=' + cards());
        setKeyword('');
        next();
      });
    }, function () {
      R.push('cover_flags=' + document.querySelectorAll('.cover-flag').length);
      next();
    });
  }

  function scan(tag) {
    var vw = document.documentElement.clientWidth;
    var docW = document.documentElement.scrollWidth;
    R.push(tag + '_viewport=' + vw);
    R.push(tag + '_docWidth=' + docW);
    R.push(tag + '_hScroll=' + (docW > vw + 1 ? 'YES' : 'no'));
    var seen = {}, n = 0;
    document.querySelectorAll('*').forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width > vw + 1 && n < 8) {
        var cls = String(el.className && el.className.baseVal !== undefined ? el.className.baseVal : el.className).slice(0, 60);
        var key = cls + '@' + Math.round(r.width);
        if (seen[key]) return; seen[key] = 1; n++;
        R.push(tag + '_wide[' + n + ']=' + cls + ' w=' + Math.round(r.width));
      }
    });
    if (n === 0) R.push(tag + '_wide=none');
  }
  // 等相册视图渲染
  var tries = 0;
  var t = setInterval(function () {
    var v = document.querySelector('.album-view');
    if (v) { clearInterval(t); run(); }
    else if (tries++ > 80) { clearInterval(t); R.push('no-album-view'); flush(); }
  }, 250);
  function run() {
    setTimeout(function () {
      // 有照片时的布局
      scan('list');
      coverFlow(function () {
        bulkFlow(function () {
          // 批量删完之后应该回到空态，正好量一次「真·空相册」
          scan('empty');
          // 打开上传对话框（格式提示在这里面）
          // 按文案找「上传」按钮：相册头部 2026-12-11 起多了「选择」（批量删）按钮，
          // 取 .album-header 的第一个 button 会点到「选择」上去，于是 formatHintVisible
          // 永远为 no —— 那不是回归，是探针点错了按钮。
          var up = btn(document.querySelector('.album-header'), '上传');
          if (up) {
            up.click();
            setTimeout(function () {
              var hint = document.querySelector('.format-hint');
              R.push('formatHintVisible=' + (hint ? 'yes' : 'no'));
              if (hint) {
                var r = hint.getBoundingClientRect();
                R.push('formatHintWidth=' + Math.round(r.width));
              }
              scan('dialog');
              flush();
            }, 1200);
          } else { R.push('no-upload-btn'); scan('dialog'); flush(); }
        });
      });
    }, 1500);
  }
})();
</script>
`;

(async () => {
  prepareUi();
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], { cwd: NODE_DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => { try { child.kill('SIGKILL'); } catch (e) {} };
  process.on('exit', cleanup);

  let ready = false;
  for (let i = 0; i < 60; i++) { await sleep(300); try { const r = await req('GET', GW + '/api/health'); if (r.status === 200) { ready = true; break; } } catch (e) {} }
  if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1200)); cleanup(); process.exit(2); }

  const H = { 'Content-Type': 'application/json' };
  const p1 = await req('POST', GW + '/api/v1/pregnancies', { headers: H, body: JSON.stringify({ last_period_date: '2026-05-10' }) });
  const pid = p1.json && p1.json.data && p1.json.data.id;
  console.log('pregnancy_id =', pid);

  // 传两张照片：批量删要有「多选」这件事才测得出来，一张的话全选/取消容易蒙对
  const uploads = [
    { type: 'belly', note: '孕肚照' },
    { type: 'ultrasound', note: 'B超' },
  ];
  for (const u of uploads) {
    const boundary = '----pjbnd' + Date.now() + u.type;
    const mp = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${u.type}.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      TINY_JPEG,
      Buffer.from(`\r\n--${boundary}\r\nContent-Disposition: form-data; name="pregnancy_id"\r\n\r\n${pid}`
        + `\r\n--${boundary}\r\nContent-Disposition: form-data; name="photo_type"\r\n\r\n${u.type}`
        + `\r\n--${boundary}\r\nContent-Disposition: form-data; name="note"\r\n\r\n${u.note}`
        + `\r\n--${boundary}--\r\n`),
    ]);
    const up = await req('POST', GW + '/api/v1/photos', {
      headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': mp.length },
      body: mp,
    });
    console.log(`上传测试照片(${u.type}):`, up.status, up.json && (up.json.code === 0 ? 'OK' : JSON.stringify(up.json).slice(0, 160)));
  }

  const variant = path.join(UI_SERVE, '_tmp_album_mobile.html');
  const html = fs.readFileSync(path.join(UI_SERVE, 'index.html'), 'utf-8');
  fs.writeFileSync(variant, html.replace('</body>', PROBE + '</body>'), 'utf-8');

  const browser = findBrowser();
  if (!browser) { console.log('找不到 Edge/Chrome'); fs.rmSync(variant, { force: true }); cleanup(); process.exit(2); }

  const profile = path.join(T, 'edge-profile');
  const url = `http://127.0.0.1:${PORT}${GW}/_tmp_album_mobile.html#/album`;
  const common = [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--mute-audio', '--disable-extensions',
    '--force-device-scale-factor=1',
    `--user-data-dir=${profile}`, `--window-size=${VW},844`, '--virtual-time-budget=60000',
  ];
  const run = (args) => new Promise((resolve) => {
    const p = spawn(browser, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', () => resolve(out));
  });

  try {
    const dom = await run([...common, '--dump-dom', url]);
    const m = dom.match(/<div id="DIAG"[^>]*>([\s\S]*?)<\/div>/);
    const raw = m ? m[1] : '';
    const kv = {};
    raw.split(';;').forEach((chunk) => {
      const i = chunk.indexOf('=');
      if (i <= 0) return;
      kv[chunk.slice(0, i).trim()] = chunk.slice(i + 1).trim();
    });
    fs.writeFileSync(path.join(OUT, 'album_mobile.json'), JSON.stringify(kv, null, 2), 'utf-8');
    console.log('\n===== 390px 视口体检 =====');
    console.log(JSON.stringify(kv, null, 2));

    // ---- 断言 ----
    // 分两组：① 批量删的确认闸门（本轮重点）② 原有的撑宽体检（回归）
    const checks = [
      ['点「设为封面」出现封面标', kv.cover_flags === '1'],
      ['搜「封面」只剩那 1 张', kv.search_cover_cards === '1'],
      ['清空搜索回到 2 张', kv.search_cleared_cards === '2'],
      ['点「取消封面」后封面标消失', kv.cover_off === 'yes'],
      ['再点「设为封面」又能设回来', kv.cover_back === '1'],
      ['单张删除封面那张时正文说清「这是封面」', kv.singleDel_coverTip === 'yes'],
      ['批量删除正文也提到封面', /封面/.test(kv.confirm_content || '')],
      ['点「选择」进得去选择模式', kv.bulk_bar === 'shown'],
      ['全选当前 = 2 项', kv.bulk_info === '已选 2 项'],
      // 选择模式里改筛选：选中项不能被悄悄裁掉，但界面必须明说有几项不在当前筛选里
      //（否则「全部里选 10 张、切到 B超只剩 2 张、点删除」会删掉肉眼看不见的 8 张）
      ['选择模式里改筛选，可见只剩 1 张', kv.bulk_filteredCards === '1'],
      ['改筛选后选中数没被裁（仍是 2 项）', /^已选 2 项/.test(kv.bulk_infoFiltered || '')],
      ['★ 明说「有 1 项不在当前筛选」', kv.bulk_hiddenHint === 'yes'],
      ['清空筛选可见回到 2 张', kv.bulk_backTo2 === '2'],
      ['★ 批量条自身没被内容撑宽', kv.bulk_barOverflow === 'no'],
      ['★ 批量条打开时页面也没横向滚动', kv.bulk_hScroll === 'no'],
      ['点删除弹出确认框', kv.confirm_dialog === 'yes'],
      ['确认框标题带数量', kv.confirm_title === '删除选中的 2 项？'],
      ['确认框正文说清不可恢复', /无法恢复/.test(kv.confirm_content || '')],
      ['★ 确认前一个 DELETE 都没发', kv.confirm_delBefore === '0'],
      ['取消后批量条「删除」恢复可用', kv.afterCancel_btn === 'ok'],
      ['取消后一张没删', kv.afterCancel_cards === '2'],
      ['取消后仍没发 DELETE', kv.afterCancel_del === '0'],
      ['取消后还能再弹出一个新框', kv.reopen_dialog === 'yes'],
      ['确认后才真删：正好 2 次 DELETE', kv.afterConfirm_del === '2'],
      ['确认后相册清空', kv.afterConfirm_cards === '0'],
      ['删空后批量条收起', kv.afterConfirm_bulkBar === 'hidden'],
      ['无横向滚动（列表/空态/对话框）',
        kv.list_hScroll === 'no' && kv.empty_hScroll === 'no' && kv.dialog_hScroll === 'no'],
      ['上传对话框里格式提示可见', kv.formatHintVisible === 'yes'],
    ];
    let fail = 0;
    console.log('\n===== 判定 =====');
    for (const [label, ok] of checks) {
      if (ok) console.log(`  ✔ ${label}`);
      else { fail += 1; console.log(`  ✘ ${label}  ← ${JSON.stringify(kv)}`.slice(0, 220)); }
    }
    console.log(`\n合计: ${checks.length - fail} 通过 / ${fail} 失败`);

    fs.rmSync(profile, { recursive: true, force: true });
    await run([...common, `--screenshot=${path.join(OUT, 'album_mobile.png')}`, url]);
    console.log('\n截图:', path.join(OUT, 'album_mobile.png'));
    cleanup();
    process.exit(fail ? 1 : 0); // pj-harness-ok 子进程服务已 kill，仍可能拽着句柄不放，硬退出保证套件按时收尾
  } finally {
    try { fs.rmSync(variant, { force: true }); } catch (e) {}
  }
})();
