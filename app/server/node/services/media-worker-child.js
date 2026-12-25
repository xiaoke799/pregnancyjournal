/**
 * 媒体解码子进程（一次性）—— 只被 services/media-exec.js 拉起，不要直接 require。
 *
 * 【为什么存在】
 * 12MP 手机原图用 jpeg-js 全尺寸解码，一次要吃 200MB 上下的临时内存；HEIC（libheif WASM）
 * 只会更多。这些内存在**主进程**里做完就还不回去（V8 / malloc 的水位只涨不落），
 * 实测：起服务 64MB → 传一张 12MP 原图 → 435MB，收尾仍停在 299MB，正好是用户反馈的「300M+」。
 * 换到一次性子进程后，这笔内存在子进程退出时**整块归还给系统**，主进程水位不动。
 *
 * 【契约】
 *   stdin  : 一行 JSON 任务 `{ op, ... }`
 *   stdout : 最后一行 JSON 结果（前面允许有解码库自己打的噪音）
 *   退出码 : 永远 0（失败也走 stdout 的 {ok:false}），父进程只看结果不看退出码
 *
 * 【纪律】
 *   · 只允许调用**进程内实现**（image-thumb.makeThumbnail / heic.convertToJpeg / ocr-engine.recognize），
 *     绝不能反过来调 media-exec —— 否则每个子进程再拉一个孙进程，层级无限。
 *   · 不 require db / config / server：子进程不该碰数据库和实例锁。
 *
 * P3-125（2026-12-23）硬化：
 *   · stdin 读取上限 1MB 字符，超限直接拒绝，防超大任务 JSON 把子进程堆打爆；
 *   · 任务必须是普通对象、op 必须是字符串、src 必须是非空无控制字符字符串、opts 非对象归一为 {}；
 *   · 未知任务错误不再把对象/String 成 `[object Object]`；错误文案统一清洗控制字符并截 500 码点；
 *   · 结果序列化失败（循环引用 / BigInt 等）有兜底结果，不会让父进程等到超时；
 *   · peak_mb 钳为非负有限整数。
 */
const path = require('path');

const MARK = '__PJ_MEDIA_RESULT__';
const MAX_STDIN_CHARS = 1024 * 1024;
const MAX_ERR_CHARS = 500;
const BAD_PATH_RE = /[\u0000-\u001f\u007f]/;

function _validPath(p) {
  return typeof p === 'string' && p.trim() !== '' && p.length <= 4096 && !BAD_PATH_RE.test(p);
}

function _plainOpts(opts) {
  return opts && typeof opts === 'object' && !Array.isArray(opts) ? opts : {};
}

function _safeErr(e) {
  let msg;
  try { msg = e && e.message !== undefined ? String(e.message) : String(e); } catch (_) { msg = '未知错误'; }
  const text = msg.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() || '未知错误';
  const chars = Array.from(text);
  return chars.length > MAX_ERR_CHARS ? chars.slice(0, MAX_ERR_CHARS).join('') : text;
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let raw = '';
    let done = false;
    const fail = (e) => { if (!done) { done = true; reject(e); } };
    const ok = (v) => { if (!done) { done = true; resolve(v); } };
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      if (done) return;
      if (raw.length + c.length > MAX_STDIN_CHARS) return fail(new Error('任务输入超过上限'));
      raw += c;
    });
    process.stdin.on('end', () => ok(raw));
    process.stdin.on('error', () => ok(raw));
  });
}

async function run(job) {
  if (!job || typeof job !== 'object' || Array.isArray(job)) {
    return { ok: false, error: '任务格式无效' };
  }
  if (typeof job.op !== 'string') return { ok: false, error: '未知任务' };
  const opts = _plainOpts(job.opts);
  switch (job.op) {
    case 'thumb': {
      if (!_validPath(job.src)) return { ok: false, error: '无效的文件路径', path: null };
      const imageThumb = require(path.join(__dirname, 'image-thumb'));
      const dest = imageThumb.makeThumbnail(job.src, opts);
      return { ok: !!dest, path: dest || null };
    }
    case 'heic': {
      if (!_validPath(job.src)) return { ok: false, error: '无效的文件路径' };
      const heic = require(path.join(__dirname, 'heic'));
      const r = await heic.convertToJpeg(job.src, opts);
      // 2026-12-11：HEIC 上传原本要起**两个**子进程（先转码、再拿转出来的 jpg 做缩略图），
      // 现在合成一个任务：转完顺手在同一个进程里把缩略图做掉。少一次 spawn + 一次模块加载，
      // 解码峰值不变（两次解码仍是顺序的），但用户少等约 100ms。
      if (r && r.ok && opts.withThumb && _validPath(r.jpegPath)) {
        const imageThumb = require(path.join(__dirname, 'image-thumb'));
        r.thumbPath = imageThumb.makeThumbnail(r.jpegPath) || null;
      }
      return r;
    }
    case 'ocr': {
      if (!_validPath(job.src)) return { ok: false, error: '无效的文件路径' };
      // 记录单 OCR（2026-12-23）：PP-OCRv4 mobile + onnxruntime-web WASM，纯本地。
      // 必须在这个一次性子进程里跑：解码 + wasm 堆峰值 200–400MB，留在主进程就还不回去
      // （与 HEIC 同一条实测依据）。只传文本和框，不回传像素。
      // 2026-12-25：改用 recognizeDocument —— 图片走原 OCR，PDF 走 ocr-pdf（文字层优先 / 扫描页渲染 OCR）。
      const engine = require(path.join(__dirname, 'ocr-engine'));
      const r = await engine.recognizeDocument(job.src, opts);
      if (!r || typeof r !== 'object') return { ok: false, error: '识别结果无效' };
      return {
        ok: true,
        text: r.text,
        lines: r.lines,
        width: r.width,
        height: r.height,
        ms: r.ms,
        timings: r.timings,
        engine: r.engine,
        pages: r.pages,
        page_count: r.page_count,
        raster_pages: r.raster_pages,
      };
    }
    default:
      return { ok: false, error: `未知任务: ${job.op.slice(0, 40)}` };
  }
}

(async () => {
  let out;
  // 自报峰值（2026-12-12）：父进程按 150ms 采样 /proc，**短任务解不满一个采样点**
  // 就退出，于是「子进程峰值」读成 0MB —— 那是个骗人的数（看起来像没吃内存）。
  // 图片越小越快：2.7KB 的 jpg 做缩略图只要 ~100ms，真机上就是这么被读成 0 的。
  // 所以子进程自己每 30ms 采一次自己的 RSS，收尾时一并回传，父进程取两路的最大值。
  let peakMb = Math.max(0, Math.round(process.memoryUsage().rss / 1048576));
  const sampler = setInterval(() => {
    const mb = Math.max(0, Math.round(process.memoryUsage().rss / 1048576));
    if (mb > peakMb) peakMb = mb;
  }, 30);
  sampler.unref?.();
  try {
    const raw = await readStdin();
    const job = JSON.parse(raw || '{}');
    out = await run(job);
  } catch (e) {
    out = { ok: false, error: _safeErr(e) };
  } finally {
    clearInterval(sampler);
    const finalMb = Math.max(0, Math.round(process.memoryUsage().rss / 1048576));
    if (finalMb > peakMb) peakMb = finalMb;
  }
  if (!out || typeof out !== 'object' || Array.isArray(out)) out = { ok: false, error: '结果格式无效' };
  out.peak_mb = Number.isFinite(peakMb) && peakMb >= 0 ? Math.round(peakMb) : 0;
  let payload;
  try {
    payload = JSON.stringify(out);
  } catch (e) {
    payload = JSON.stringify({ ok: false, error: '结果序列化失败', peak_mb: out.peak_mb });
  }
  if (typeof payload !== 'string') {
    payload = JSON.stringify({ ok: false, error: '结果序列化失败', peak_mb: out.peak_mb });
  }
  // 一定要带上标记：解码库（libheif）会往 stdout 打杂音，父进程靠标记认结果
  process.stdout.write('\n' + MARK + payload + '\n', () => process.exit(0));
})();

// 子进程是「一次性」的：任何没被捕获的异常都不该让父进程等满超时
process.on('uncaughtException', (e) => {
  try {
    process.stdout.write('\n' + MARK + JSON.stringify({ ok: false, error: 'uncaught: ' + _safeErr(e) }) + '\n');
  } catch (_) { /* ignore */ }
  process.exit(0);
});