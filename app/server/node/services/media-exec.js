/**
 * 媒体解码的**进程边界**——把「一次解码要 200MB 临时内存」的活挪出主进程。
 *
 * 【要解决的问题（实测，2026-12-11）】
 *   起服务 63.9MB → 上传一张 4032×3024 的 JPEG → **RSS 435MB**，收尾 GC 后仍有 **299MB**；
 *   单独量「只解码一次」也是 106MB → 326MB，`external`/`arrayBuffers` 停在 100MB 级不释放。
 *   原因是 jpeg-js 把 12MP 解成 48MB RGBA，再加解码中间缓冲；这些内存在主进程里
 *   既不回收也不归还系统（V8 的水位只涨不落）。HEIC（libheif WASM）同理且更重。
 *   ⊙ 用户视角就是「用着用着内存 300M+」。
 *
 * 【做法】每次解码起一个**一次性子进程**（process.execPath + media-worker-child.js），
 *   任务走 stdin，结果走 stdout 的标记行。子进程退出时，那 200MB 整块还给操作系统，
 *   主进程水位不变（实测回到 ~65MB 起服务的水平）。
 *
 * 【取舍（必须写清楚，别以后被当成 bug）】
 *   · 走子进程后，**瞬时总占用**并没有变小（主进程 + 一个子进程峰值仍约 350MB），
 *     变的是「闲下来会不会降」：子进程退出后总占用回到基线。用户反馈的是「运行久了 300M+」，
 *     所以这里优化的是**稳态水位**，不是峰值。
 *   · 代价：每次解码多 ~80ms 进程启动（12MP 解码本来就是 1.5s 量级，占比很小），
 *     以及一次模块加载。相比「主进程长期多占 200MB」划算。
 *   · 并发：子进程**串行**排队。连传 5 张时不会同时冒出 5 个 200MB 子进程
 *     （NAS 上那才是真能把机器打死的形态）。
 *   · fail-open 到「没有缩略图」：子进程起不来 / 超时 / 解码失败时返回 null / ok:false，
 *     调用方保持旧行为（thumbnail_path 指回原文件、HEIC 原样入库），**绝不阻断上传**。
 *     这条与 image-thumb / heic 原来的约定一致。
 *
 * 【退役条件】fnOS 运行时换成带 native 图像库（sharp 之类，不能随包发布的那类）之后，
 *   解码本身不再吃 200MB，这层进程边界就可以删掉。
 */
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const logger = require('../logger');

const CHILD = path.join(__dirname, 'media-worker-child.js');
const MARK = '__PJ_MEDIA_RESULT__';
const THUMB_TIMEOUT_MS = Number(process.env.PJ_MEDIA_THUMB_TIMEOUT_MS || 90000);
const HEIC_TIMEOUT_MS = Number(process.env.PJ_MEDIA_HEIC_TIMEOUT_MS || 120000);
// OCR（2026-12-23）：2 核 NAS 上 12MP 图实测 >10s；给足 180s，超时杀进程按失败返回（不阻断上传）
const OCR_TIMEOUT_MS = Number(process.env.PJ_MEDIA_OCR_TIMEOUT_MS || 180000);

// 串行队列：同一时刻最多一个解码子进程（见文件头「并发」）
let _chain = Promise.resolve();
let _queueDepth = 0;

const _stats = {
  runs: 0,          // 成功跑完的任务数（含解码失败，只要子进程正常退出）
  failures: 0,      // 起不来 / 超时 / 结果解析不出来
  timeouts: 0,
  last_ms: 0,
  peak_child_mb: 0, // 观测到的子进程 RSS 峰值（仅 Linux 可采）
  in_process: 0,    // 降级成主进程内执行的次数（正常应恒为 0）
};

/** 子进程 RSS 采样：Linux 读 /proc，其它平台跳过（只影响观测，不影响功能） */
function _sampleChildRss(pid) {
  if (process.platform !== 'linux' || !pid) return;
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(fs.readFileSync(`/proc/${pid}/status`, 'utf8'));
    if (!m) return;
    const mb = Math.round(Number(m[1]) / 1024);
    if (mb > _stats.peak_child_mb) _stats.peak_child_mb = mb;
  } catch (e) { /* 进程已退出 */ }
}

/**
 * 跑一个任务。**永不 reject**：失败一律折成 {ok:false, reason}。
 * @returns {Promise<object>}
 */
function _spawnJob(job, timeoutMs) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [CHILD], {
        cwd: __dirname,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, PJ_MEDIA_WORKER: '1' },
      });
    } catch (e) {
      _stats.failures += 1;
      return resolve({ ok: false, reason: `子进程启动失败: ${e.message}` });
    }

    const t0 = Date.now();
    let out = '';
    let err = '';
    let settled = false;
    let timedOut = false;

    const rssTimer = setInterval(() => _sampleChildRss(child.pid), 150);
    rssTimer.unref?.();

    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGKILL'); } catch (e) { /* 已经退了 */ }
    }, timeoutMs);
    timer.unref?.();

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearInterval(rssTimer);
      clearTimeout(timer);
      _stats.last_ms = Date.now() - t0;
      // 子进程自报峰值优先（2026-12-12：短任务解不满 150ms 采样点，/proc 那一路会读成 0MB）
      if (result && Number.isFinite(result.peak_mb) && result.peak_mb > _stats.peak_child_mb) {
        _stats.peak_child_mb = result.peak_mb;
      }
      if (timedOut) { _stats.timeouts += 1; _stats.failures += 1; }
      else if (!result.ok && result.reason) _stats.failures += 1;
      else _stats.runs += 1;
      resolve(result);
    };

    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (c) => { err += c; });

    child.on('error', (e) => finish({ ok: false, reason: `子进程异常: ${e.message}` }));
    child.on('close', (code, signal) => {
      if (timedOut) return finish({ ok: false, reason: `超时 ${timeoutMs}ms 已终止`, timeout: true });
      // 从后往前找结果行：解码库可能往 stdout 打了别的字
      const lines = out.split('\n').filter(Boolean).reverse();
      for (const line of lines) {
        const at = line.indexOf(MARK);
        if (at < 0) continue;
        try {
          return finish(JSON.parse(line.slice(at + MARK.length)));
        } catch (e) { /* 继续找上一行 */ }
      }
      finish({
        ok: false,
        reason: `子进程没有返回结果（code=${code} signal=${signal}）`,
        stderr: String(err).trim().slice(-300),
      });
    });

    // 任务从 stdin 进去：路径可能含中文/空格，走 argv 容易被引号和长度坑到
    try {
      child.stdin.on('error', () => { /* 子进程提前退出时 EPIPE，忽略 */ });
      child.stdin.end(JSON.stringify(job));
    } catch (e) {
      try { child.kill('SIGKILL'); } catch (_) { /* ignore */ }
      finish({ ok: false, reason: `任务写入失败: ${e.message}` });
    }
  });
}

/** 串行执行（队列里排队，不并发起子进程）。超时预算从**进队**算起，排队等太久直接按超时返回，不再起子进程 */
function _enqueue(job, timeoutMs) {
  _queueDepth += 1;
  const t0 = Date.now();
  const run = _chain.then(() => {
    // 排队等待也要计入超时：记录单 OCR 在 2 核 NAS 上可能跑几十秒，紧跟在后面的缩略图请求
    // 不能「排 60s 队再跑满 90s」—— 那样上传接口会被拖到 150s 才返回（用户以为卡死/超时）。
    const left = timeoutMs - (Date.now() - t0);
    if (left <= 0) {
      _stats.timeouts += 1;
      _stats.failures += 1;
      _stats.last_ms = Date.now() - t0;
      return { ok: false, reason: `排队超时 ${timeoutMs}ms（前面任务未结束）`, timeout: true };
    }
    return _spawnJob(job, left);
  }).finally(() => { _queueDepth -= 1; });
  _chain = run.then(() => {}, () => {});
  return run;
}

/**
 * 生成缩略图（子进程）。
 * @returns {Promise<string|null>} 与 image-thumb.makeThumbnail 同契约：失败返回 null
 */
async function makeThumbnail(srcPath, opts = {}) {
  if (process.env.PJ_MEDIA_IN_PROCESS === '1') {
    _stats.in_process += 1;
    try {
      return require('./image-thumb').makeThumbnail(srcPath, opts);
    } catch (e) {
      return null;
    }
  }
  const r = await _enqueue({ op: 'thumb', src: srcPath, opts }, THUMB_TIMEOUT_MS);
  if (!r.ok) {
    // 只有**进程层面**失败才在这里记一条；解码失败（不支持/坏文件）是安静返回 null，
    // 那是既有语义，调用方按「无缩略图」处理，不该在日志里变成告警噪音。
    if (r.reason) {
      logger.warn('缩略图', `子进程生成失败（本张按"无缩略图"处理）: ${path.basename(String(srcPath))} —— ${r.reason}`);
    }
    return null;
  }
  return r.path || null;
}

/**
 * HEIC → JPEG（子进程）。
 * @returns {Promise<{ok:boolean, jpegPath?:string, cached?:boolean, error?:string}>}
 */
async function convertHeic(srcPath, opts = {}) {
  if (process.env.PJ_MEDIA_IN_PROCESS === '1') {
    _stats.in_process += 1;
    try {
      return await require('./heic').convertToJpeg(srcPath, opts);
    } catch (e) {
      return { ok: false, error: e.message };
    }
  }
  const r = await _enqueue({ op: 'heic', src: srcPath, opts }, HEIC_TIMEOUT_MS);
  if (r && r.reason) {
    // 进程层面失败（起不来 / 超时 / 结果丢了）：这里记一条，回给调用方一个 ok:false。
    logger.warn('HEIC', `转码子进程失败（保留原图）: ${path.basename(String(srcPath))} —— ${r.reason}`);
    return { ok: false, error: r.reason };
  }
  // 走到这里是**子进程正常退出**：r 可能是 {ok:true, jpegPath}，
  // 也可能是 {ok:false, error:'HEIC 解码失败'}（内容问题）。
  // 后者由 photo.js / checkup.js 按「转码失败」记日志 —— 在这里再记一条，
  // 日志里就会出现两条互相矛盾的"失败"，排查时会以为是两个不同的毛病。
  return r;
}

/**
 * 记录单 OCR（子进程，op:'ocr'）—— PP-OCRv4 mobile + onnxruntime-web WASM，纯本地。
 * 与缩略图/HEIC 共用同一条串行队列（同一时刻只允许一个重内存子进程）。
 * 永不 reject：失败一律折成 {ok:false, reason}，由路由决定怎么告诉用户。
 * @returns {Promise<{ok:boolean, text?:string, lines?:Array, width?:number, height?:number, ms?:number, timings?:object, reason?:string, error?:string}>}
 */
async function runOcr(srcPath, opts = {}) {
  if (process.env.PJ_MEDIA_IN_PROCESS === '1') {
    _stats.in_process += 1;
    try {
      const r = await require('./ocr-engine').recognize(srcPath, opts);
      return { ok: true, text: r.text, lines: r.lines, width: r.width, height: r.height, ms: r.ms, timings: r.timings };
    } catch (e) {
      return { ok: false, reason: e.message };
    }
  }
  const r = await _enqueue({ op: 'ocr', src: srcPath, opts }, OCR_TIMEOUT_MS);
  if (r && r.reason) {
    // 进程层面失败（起不来 / 超时 / 结果丢了）记一条；内容级失败（格式不支持等）由路由原样返回
    logger.warn('OCR', `识别子进程失败: ${path.basename(String(srcPath))} —— ${r.reason}`);
  }
  // 子进程里 engine.recognize 抛的错会走 media-worker-child 的 {ok:false, error}
  if (r && r.ok === false && r.error && !r.reason) {
    return { ok: false, reason: r.error };
  }
  return r;
}

/** 运行期观测值（供 /api/health 与水位探针读取） */
function stats() {
  return {
    runs: _stats.runs,
    failures: _stats.failures,
    timeouts: _stats.timeouts,
    last_ms: _stats.last_ms,
    peak_child_mb: _stats.peak_child_mb,
    queue: _queueDepth,
    in_process: _stats.in_process,
  };
}

/** 仅供测试：等队列排空（避免用例收尾时还在跑子进程） */
async function _drain() {
  await _chain;
}

/**
 * 仅供测试：清零观测值。
 * 为什么需要：`peak_child_mb` 是**累积最大值**，进程跑久了它一定非零 ——
 * 于是「短任务读成 0MB」这个缺陷在长跑进程里永远测不出来（被更早的大任务盖住了）。
 * 探针必须先清零，再跑一张小图，才能复现并守住这条。
 */
function _resetStats() {
  _stats.runs = 0; _stats.failures = 0; _stats.timeouts = 0;
  _stats.last_ms = 0; _stats.peak_child_mb = 0; _stats.in_process = 0;
}

module.exports = { makeThumbnail, convertHeic, runOcr, stats, _drain, _resetStats };