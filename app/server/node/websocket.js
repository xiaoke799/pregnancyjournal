/**
 * 孕程记 - WebSocket 服务
 *
 * 根据飞牛官方 FnOS 网关文档 (references/gateway.md)：
 *   WebSocket 复用同一个网关前缀和 Socket，
 *   前端连接 wss://<host>/app/pregnancyjournal/ws，
 *   后端在主 HTTP Server 上监听 upgrade 事件处理。
 *
 * 本模块导出 attachWebSocketServer(server, path)，
 * 把 WebSocket 处理挂载到已有的 Express HTTP Server 上。
 *
 * 支持的 type 参数（通过 query string）：
 *   - main：主桌面通信通道（桌面关闭通知等）
 *   - timer：计时器通道（后台定时事件）
 */
const WebSocket = require('ws');
const log = require('./logger');
const config = require('./config');
const { randomUUID } = require('crypto');

/** 文档声明的两种通道；其它值归一到 main，避免 Map 里长出无限个 key。 */
const ALLOWED_TYPES = new Set(['main', 'timer']);
// P3-127：单进程最大同时连接数。桌面端 + 计时器正常远低于该值，防止异常客户端把 fd/内存打满。
const MAX_CLIENTS = 200;

/**
 * 明确回一句 HTTP 再关掉 upgrade socket。
 * 🔴 不能直接 `socket.write(...); socket.destroy()` —— destroy 会丢掉还没 flush 的响应；
 *    也不能只 `return`：本进程没有第二个 upgrade 监听者，不关就是永久挂住一个 fd。
 */
function rejectUpgrade(socket, status) {
  try {
    socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    const t = setTimeout(() => { try { socket.destroy(); } catch (_) { /* ignore */ } }, 300);
    if (t.unref) t.unref();
  } catch (_) {
    try { socket.destroy(); } catch (_) { /* ignore */ }
  }
}

function attachWebSocketServer(server, wsPath) {
  // noServer 模式：我们自己处理 upgrade
  const wss = new WebSocket.Server({
    noServer: true,
    maxPayload: 1 * 1024 * 1024,  // 1MB
  });
  // Server 级 error 必须有监听，否则 emitter 的 'error' 会变成未捕获异常
  wss.on('error', (err) => {
    try { log.warn('WebSocket', `服务错误: ${err && err.message ? err.message : err}`); } catch (_) { /* ignore */ }
  });

  // 连接管理
  const clients = new Map(); // type -> Set<ws>

  // 安全发送辅助
  function safeSend(ws, data) {
    if (ws.readyState === WebSocket.OPEN) {
      try { ws.send(data); }
      catch (e) { log.warn('WebSocket', `发送失败 [${ws._wsId}] ${e.message}`); }
    }
  }

  function onUpgrade(request, socket, head) {
    // 🔴 upgrade 不经过 Express 中间件，这里的同步抛错发生在 EventEmitter 回调里：
    //    server.js 的 uncaughtException 处理器会「补落盘后 process.exit(1)」——
    //    一个畸形请求就能让整台 NAS 上的应用退出。整个处理器必须自包含、且每条
    //    return 路径都关掉 socket（2026-12-06 实测三种打法，见 probe_websocket_hardening.js）。
    try {
      let url;
      try { url = new URL(request.url, 'http://localhost'); }
      catch (e) {
        log.warn('WebSocket', `拒绝畸形 upgrade 目标：${String(request.url).slice(0, 80)}`);
        return rejectUpgrade(socket, '400 Bad Request');
      }

      // 只处理匹配的 WebSocket 路径
      // upgrade 请求不经过 Express 中间件，需同时兼容两种形态：
      // 网关转发带前缀 /app/pregnancyjournal/ws，本地直连为 /ws
      if (url.pathname !== '/ws' && url.pathname !== '/app/pregnancyjournal/ws') {
        return rejectUpgrade(socket, '404 Not Found');
      }

      // --- 认证：upgrade 事件绕过 Express authMiddleware，需在此处校验 ---
      if (config.APP_MODE === 'fnos') {
        const headerUid = request.headers ? request.headers['x-trim-userid'] : '';
        // 重复自定义头会被 Node 合并成 "a, b" 字符串；含控制字符/逗号/超长一律视为无身份
        const uid = typeof headerUid === 'string' ? headerUid.trim() : '';
        if (!uid || uid.length > 128 || /[\u0000-\u001f\u007f,]/.test(uid)) {
          log.warn('WebSocket', '拒绝无认证连接（缺少 X-Trim-Userid）');
          return rejectUpgrade(socket, '401 Unauthorized');
        }
      }

      const rawType = String(url.searchParams.get('type') || 'main').trim().toLowerCase();
      const type = ALLOWED_TYPES.has(rawType) ? rawType : 'main';

      if (wss.clients.size >= MAX_CLIENTS) {
        log.warn('WebSocket', `连接数达到上限 ${MAX_CLIENTS}，拒绝新连接`);
        return rejectUpgrade(socket, '503 Service Unavailable');
      }

      wss.handleUpgrade(request, socket, head, (ws) => {
        const id = randomUUID().slice(0, 8);
        ws._wsId = id;
        ws._wsType = type;
        ws._connectedAt = Date.now();
        ws.isAlive = true;

        if (!clients.has(type)) clients.set(type, new Set());
        clients.get(type).add(ws);

        log.info('WebSocket', `连接建立 [${id}] type=${type}`);

        // 握手响应
        safeSend(ws, JSON.stringify({
          type: 'hello',
          connectionId: id,
          timestamp: Date.now(),
          app: 'pregnancyjournal',
        }));

        ws.on('message', (data) => {
          // 客户端消息同样是 EventEmitter 回调里的用户输入：整段自保，别让一条报文打死进程。
          try {
            let payload;
            try {
              payload = JSON.parse(data.toString());
            } catch {
              payload = { raw: data.toString().slice(0, 100) };
            }
            // 🔴 JSON.parse('null') 是**合法 JSON** ⇒ payload === null，直接读 .type
            //    会抛 TypeError 并触发全局 uncaughtException → process.exit(1)。
            //    数字 / 字符串 / 布尔同理，一律降成 raw 文本再记日志。
          if (!payload || typeof payload !== 'object') {
            payload = { raw: data.toString().slice(0, 100) };
          }
            log.debug('WebSocket', `消息 [${id}] ${JSON.stringify(payload).slice(0, 120)}`);

            if (payload.type === 'ping' || payload.action === 'ping') {
              safeSend(ws, JSON.stringify({ type: 'pong', timestamp: Date.now() }));
            }
          } catch (e) {
            log.warn('WebSocket', `消息处理异常 [${id}] ${e.message}`);
          }
        });

        ws.on('close', (code, reason) => {
          const set = clients.get(type);
          set?.delete(ws);
          if (set && set.size === 0) clients.delete(type);  // 清理空 Set
          log.info('WebSocket', `连接关闭 [${id}] code=${code}`, {
            duration: Date.now() - ws._connectedAt,
          });
        });

        ws.on('error', (err) => {
          log.warn('WebSocket', `错误 [${id}] ${err.message}`);
          const set = clients.get(type);
          set?.delete(ws);
          if (set && set.size === 0) clients.delete(type);
        });

        ws.on('pong', () => { ws.isAlive = true; });
      });
    } catch (e) {
      log.warn('WebSocket', `upgrade 处理异常：${e.message}`);
      rejectUpgrade(socket, '400 Bad Request');
    }
  }
  server.on('upgrade', onUpgrade);

  // 定期心跳（25 秒，远低于 nginx 默认 60s timeout）
  const HEARTBEAT_INTERVAL = 25000;
  const heartbeat = setInterval(() => {
    // 定时器回调必须自保：抛出即 uncaughtException → process.exit(1)
    try {
      wss.clients.forEach((ws) => {
        if (ws.isAlive === false) {
          log.info('WebSocket', `心跳超时，终止 [${ws._wsId}]`);
          try { return ws.terminate(); } catch (_) { /* 已关闭 */ }
        }
        ws.isAlive = false;
        try { ws.ping(); } catch (_) { /* ignore */ }
      });
    } catch (e) {
      try { log.warn('WebSocket', `心跳异常: ${e.message}`); } catch (_) { /* ignore */ }
    }
  }, HEARTBEAT_INTERVAL);

  server.on('close', () => {
    clearInterval(heartbeat);
    try { server.removeListener('upgrade', onUpgrade); } catch (_) { /* ignore */ }
    try { wss.close(); } catch (_) { /* ignore */ }
  });

  log.startup(`WebSocket 服务附加成功，路径: ${wsPath || '/ws'}`);

  return { wss, clients };
}

module.exports = { attachWebSocketServer };
