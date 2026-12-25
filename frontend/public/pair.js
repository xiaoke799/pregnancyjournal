(function () {
  // 页面地址形如 /app/pregnancyjournal/pair.html，相对路径会自动带上网关前缀
  var API = 'api/v1/devices';
  var timer = null;
  var channelOn = false;

  function $(id) { return document.getElementById(id); }

  // 带超时的 fetch：在飞牛 App 远程 WebView 里偶发请求挂住不回（NAS 应用日志里看不到请求），
  // 页面就会永远停在「检查中… / 正在读取状态…」。10 秒拿不到响应主动 abort，给出错误和「重新读取」按钮。
  var FETCH_TIMEOUT_MS = 10000;
  function fetchWithTimeout(url, opts, ms) {
    var ctl = typeof AbortController === 'function' ? new AbortController() : null;
    var t = null;
    var o = opts || {};
    if (ctl) {
      t = setTimeout(function () { ctl.abort(); }, ms || FETCH_TIMEOUT_MS);
      o.signal = ctl.signal;
    }
    return fetch(url, o).then(function (r) {
      if (t) clearTimeout(t);
      return r;
    }, function (err) {
      if (t) clearTimeout(t);
      if (err && err.name === 'AbortError') throw new Error('读取超时（10 秒无响应），请检查网络后点下方「重新读取」');
      throw err;
    });
  }
  function showChannelRetry(on) {
    var box = $('chRetryBox');
    if (box) box.style.display = on ? '' : 'none';
  }

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function msg(id, text, kind) {
    var m = $(id);
    m.textContent = text || '';
    m.className = 'msg' + (kind ? ' ' + kind : '');
  }

  function fmt(ts) {
    if (!ts) return '';
    // SQLite datetime('now')/ISO 都按 UTC 存；补 Z 再按本地时间显示
    var s = String(ts).replace(' ', 'T');
    if (!/[Zz]|[+\-]\d\d:?\d\d$/.test(s)) s += 'Z';
    var d = new Date(s);
    if (isNaN(d.getTime())) return String(ts);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  // ---------- 通道开关 ----------
  function loadChannel() {
    return fetchWithTimeout(API + '/channel', { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.code !== 0) {
          $('chPill').className = 'pill err';
          $('chPill').textContent = '读取失败';
          $('chDesc').textContent = j.message || '';
          showChannelRetry(true);
          return;
        }
        showChannelRetry(false);
        renderChannel(j.data);
      })
      .catch(function (e) {
        $('chPill').className = 'pill err';
        $('chPill').textContent = '读取失败';
        $('chDesc').textContent = e.message;
        showChannelRetry(true);
      });
  }

  $('chRetry').onclick = function () {
    showChannelRetry(false);
    $('chPill').className = 'pill';
    $('chPill').textContent = '检查中…';
    $('chDesc').textContent = '正在读取状态…';
    loadChannel();
    loadDevices();
  };

  function renderChannel(st) {
    channelOn = !!st.enabled;
    $('portText').textContent = st.port || '7801';

    var pill = $('chPill');
    if (st.enabled && st.listening) {
      pill.className = 'pill on'; pill.textContent = '已开启';
    } else if (st.enabled && !st.listening) {
      pill.className = 'pill err'; pill.textContent = '已开启但未监听';
    } else {
      pill.className = 'pill'; pill.textContent = '已关闭';
    }

    var lines = [];
    if (st.enabled && st.listening) {
      lines.push('端口 ' + st.port + ' 正在监听，已配对 ' + st.device_count + ' 台设备。');
      lines.push(st.allow_public
        ? '来源策略：允许公网访问（暴露面更大，建议尽快改回）'
        : '来源策略：仅内网与组网地址（公网来源一律拒绝）');
      if (st.enabled_at) lines.push('本次开启时间：' + fmt(st.enabled_at));
    } else if (st.enabled && !st.listening) {
      lines.push('开关是开的，但端口没有监听成功' + (st.last_error ? '：' + st.last_error : '（端口可能被占用）'));
    } else {
      lines.push('这台 NAS 上的网页版不需要它；只有装了手机 App 才需要开启。');
    }
    if (st.blocked_count > 0) {
      lines.push('已拦截 ' + st.blocked_count + ' 次非内网来源访问'
        + (st.last_blocked_ip ? '（最近：' + st.last_blocked_ip + (st.last_blocked_at ? '，' + fmt(st.last_blocked_at) : '') + '）' : ''));
    }
    $('chDesc').textContent = lines.join('　·　');
    $('chDesc').style.lineHeight = '1.8';

    $('chOff').style.display = channelOn ? 'none' : '';
    $('chOn').style.display = channelOn ? '' : 'none';
    $('allowPublic').checked = !!st.allow_public;
    $('consent').checked = false;
    $('btnOn').disabled = true;

    // 地址清单：手机端不用去路由器后台找 IP。取不到就整块不显示（不影响配对）
    var addr = st.addresses || {};
    var lanList = addr.lan || [];
    var tailList = addr.tailnet || [];
    if (st.enabled && st.listening && (lanList.length || tailList.length)) {
      $('addrBox').style.display = '';
      $('addrLan').textContent = lanList.length ? lanList[0] : '（未检测到局域网地址，可能不在 Wi-Fi 上）';
      if (tailList.length) {
        $('addrTail').style.display = '';
        $('addrTailText').textContent = tailList[0];
        $('addrNoTail').style.display = 'none';
      } else {
        // 没有 100.x 组网地址（NAS 没装 Tailscale / 没登录）：明说只能同 Wi-Fi 用，
        // 别让用户以为「开启设备通道 = 出门也能连」。
        $('addrTail').style.display = 'none';
        $('addrNoTail').style.display = '';
      }
      if (st.discover && st.discover.port) $('discText').textContent = st.discover.port;
    } else {
      $('addrBox').style.display = 'none';
    }

    // 通道关着的时候，配对区不可用（服务端也会拒绝，这里只是别让人白点）
    $('pairCard').className = 'card' + (channelOn ? '' : ' off');
    $('gen').disabled = !channelOn;
  }

  // 统一的开关接口封装：body 决定是开、是关、还是只改来源策略
  function postChannel(body, onOk, onErr) {
    fetch(API + '/channel', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .then(function (j) { onOk(j.code === 0, j); })
      .catch(onErr);
  }

  $('consent').onchange = function () {
    $('btnOn').disabled = !$('consent').checked;
  };

  $('btnOn').onclick = function () {
    if (!$('consent').checked) return;
    $('btnOn').disabled = true;
    msg('chMsg', '');
    fetch(API + '/channel', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, consent: true })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.code === 0) { msg('chMsg', '通道已开启', 'ok'); renderChannel(j.data); }
        else { msg('chMsg', j.message || '开启失败', 'err'); $('btnOn').disabled = !$('consent').checked; }
      })
      .catch(function (e) { msg('chMsg', '开启失败：' + e.message, 'err'); $('btnOn').disabled = false; });
  };

  $('allowPublic').onchange = function () {
    var on = $('allowPublic').checked;
    if (on && !confirm('允许公网来源后，任何能连到这台 NAS 公网地址的人都能看到登录框并尝试配对码。\n仅在你确实需要通过公网直连时使用。确定开启？')) {
      $('allowPublic').checked = false;
      return;
    }
    $('allowPublic').disabled = true;
    postChannel({ allow_public: on }, function (ok, j) {
      $('allowPublic').disabled = false;
      if (ok) { msg('chMsg', on ? '已允许公网来源' : '已改为仅内网/组网来源', 'ok'); renderChannel(j.data); }
      else { $('allowPublic').checked = !on; msg('chMsg', j.message || '修改失败', 'err'); }
    }, function (e) {
      $('allowPublic').disabled = false;
      $('allowPublic').checked = !on;
      msg('chMsg', '修改失败：' + e.message, 'err');
    });
  };

  $('revokeAll').onclick = function () {
    if (!confirm('撤销全部设备？所有手机都要重新配对才能继续使用。')) return;
    var btn = $('revokeAll');
    btn.disabled = true;
    fetch(API + '/revoke-all', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        btn.disabled = false;
        if (j.code === 0) {
          msg('msg', '已撤销 ' + ((j.data && j.data.revoked) || 0) + ' 台设备', 'ok');
          loadDevices(); loadChannel();
        } else { msg('msg', j.message || '撤销失败', 'err'); }
      })
      .catch(function (e) { btn.disabled = false; msg('msg', '撤销失败：' + e.message, 'err'); });
  };

  $('btnOff').onclick = function () {
    if (!confirm('关闭后手机 App 立刻连不上（已配对设备的令牌会保留，重新开启后继续有效）。确定关闭？')) return;
    $('btnOff').disabled = true;
    fetch(API + '/channel', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: false })
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        $('btnOff').disabled = false;
        if (j.code === 0) { msg('chMsg', '通道已关闭', 'ok'); renderChannel(j.data); }
        else { msg('chMsg', j.message || '关闭失败', 'err'); }
      })
      .catch(function (e) { $('btnOff').disabled = false; msg('chMsg', '关闭失败：' + e.message, 'err'); });
  };

  // ---------- 配对 ----------
  $('gen').onclick = function () {
    var btn = $('gen');
    btn.disabled = true;
    msg('msg', '');
    fetch(API + '/pair-code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        btn.disabled = false;
        if (j.code !== 0) {
          msg('msg', j.message || '生成失败：请确认已登录 NAS 账号', 'err');
          return;
        }
        $('codeBox').style.display = '';
        $('code').textContent = j.data.code;
        startCountdown(j.data.expires_in || 300);
      })
      .catch(function (e) {
        btn.disabled = false;
        msg('msg', '生成失败：' + e.message, 'err');
      });
  };

  function startCountdown(sec) {
    if (timer) clearInterval(timer);
    var left = sec;
    var tick = function () {
      var m = Math.floor(left / 60);
      var s = left % 60;
      $('countdown').textContent = '还剩 ' + m + ':' + (s < 10 ? '0' + s : s) + ' 有效';
      if (left <= 0) {
        clearInterval(timer);
        $('countdown').textContent = '已过期，请重新生成';
        $('code').textContent = '------';
        return;
      }
      left--;
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  // ---------- 设备列表 ----------
  function loadDevices() {
    fetchWithTimeout(API, { credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        var box = $('list');
        box.innerHTML = '';
        if (j.code !== 0) {
          box.appendChild(el('div', 'empty', j.message || '加载失败'));
          return;
        }
        var rows = j.data || [];
        if (!rows.length) {
          box.appendChild(el('div', 'empty', '还没有配对过设备'));
          return;
        }
        rows.forEach(function (d) {
          var row = el('div', 'dev');
          var left = el('div');
          left.appendChild(el('span', 'name', d.name));
          var active = !d.revoked_at;
          left.appendChild(el('span', 'tag' + (active ? ' on' : ''), active ? '生效中' : '已撤销'));
          left.appendChild(el('div', 'meta',
            '最近活跃：' + (d.last_seen_at ? fmt(d.last_seen_at) : '从未') +
            (d.last_ip ? ' · ' + d.last_ip : '')));
          row.appendChild(left);
          if (active) {
            var btn = el('button', 'danger', '撤销');
            btn.onclick = function () { revoke(d.id, d.name, btn); };
            row.appendChild(btn);
          }
          box.appendChild(row);
        });
      })
      .catch(function (e) {
        $('list').innerHTML = '';
        $('list').appendChild(el('div', 'empty', '加载失败：' + e.message));
      });
  }

  function revoke(id, name, btn) {
    if (!confirm('撤销「' + name + '」？这台设备之后将无法访问数据，需要重新配对。')) return;
    btn.disabled = true;
    fetch(API + '/' + encodeURIComponent(id), { method: 'DELETE', credentials: 'same-origin' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.code === 0) { msg('msg', '已撤销「' + name + '」', 'ok'); loadDevices(); loadChannel(); }
        else { btn.disabled = false; msg('msg', j.message || '撤销失败', 'err'); }
      })
      .catch(function (e) { btn.disabled = false; msg('msg', '撤销失败：' + e.message, 'err'); });
  }

  loadChannel();
  loadDevices();
})();
