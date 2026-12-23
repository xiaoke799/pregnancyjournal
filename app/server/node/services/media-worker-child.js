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
 *   · 只允许调用**进程内实现**（image-thumb.makeThumbnail / heic.convertToJpeg），
 *     绝不能反过来调 media-exec —— 否则每个子进程再拉一个孙进程，层级无限。
 *   · 不 require db / config / server：子进程不该碰数据库和实例锁。
 */
const path = require('path');

const MARK = '__PJ_MEDIA_RESULT__';

function readStdin() {
  return new Promise((resolve) => {
    let raw = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => { raw += c; });
    process.stdin.on('end', () => resolve(raw));
    process.stdin.on('error', () => resolve(raw));
  });
}

async function run(job) {
  switch (job && job.op) {
    case 'thumb': {
      const imageThumb = require(path.join(__dirname, 'image-thumb'));
      const dest = imageThumb.makeThumbnail(job.src, job.opts || {});
      return { ok: !!dest, path: dest || null };
    }
    case 'heic': {
      const heic = require(path.join(__dirname, 'heic'));
      const r = await heic.convertToJpeg(job.src, job.opts || {});
      // 2026-12-11：HEIC 上传原本要起**两个**子进程（先转码、再拿转出来的 jpg 做缩略图），
      // 现在合成一个任务：转完顺手在同一个进程里把缩略图做掉。少一次 spawn + 一次模块加载，
      // 解码峰值不变（两次解码仍是顺序的），但用户少等约 100ms。
      if (r && r.ok && job.opts && job.opts.withThumb) {
        const imageThumb = require(path.join(__dirname, 'image-thumb'));
        r.thumbPath = imageThumb.makeThumbnail(r.jpegPath) || null;
      }
      return r;
    }
    case 'ocr': {
      // 记录单 OCR（2026-12-23）：PP-OCRv4 mobile + onnxruntime-web WASM，纯本地。
      // 必须在这个一次性子进程里跑：解码 + wasm 堆峰值 200–400MB，留在主进程就还不回去
      // （与 HEIC 同一条实测依据）。只传文本和框，不回传像素。
      const engine = require(path.join(__dirname, 'ocr-engine'));
      const r = await engine.recognize(job.src, job.opts || {});
      return {
        ok: true,
        text: r.text,
        lines: r.lines,
        width: r.width,
        height: r.height,
        ms: r.ms,
        timings: r.timings,
      };
    }
    default:
      return { ok: false, error: `未知任务: ${job && job.op}` };
  }
}

(async () => {
  let out;
  // 自报峰值（2026-12-12）：父进程按 150ms 采样 /proc，**短任务解不满一个采样点**
  // 就退出，于是「子进程峰值」读成 0MB —— 那是个骗人的数（看起来像没吃内存）。
  // 图片越小越快：2.7KB 的 jpg 做缩略图只要 ~100ms，真机上就是这么被读成 0 的。
  // 所以子进程自己每 30ms 采一次自己的 RSS，收尾时一并回传，父进程取两路的最大值。
  let peakMb = Math.round(process.memoryUsage().rss / 1048576);
  const sampler = setInterval(() => {
    const mb = Math.round(process.memoryUsage().rss / 1048576);
    if (mb > peakMb) peakMb = mb;
  }, 30);
  sampler.unref?.();
  try {
    const raw = await readStdin();
    const job = JSON.parse(raw || '{}');
    out = await run(job);
  } catch (e) {
    out = { ok: false, error: (e && e.message) || String(e) };
  } finally {
    clearInterval(sampler);
    const finalMb = Math.round(process.memoryUsage().rss / 1048576);
    if (finalMb > peakMb) peakMb = finalMb;
  }
  if (out && typeof out === 'object') out.peak_mb = peakMb;
  // 一定要带上标记：解码库（libheif）会往 stdout 打杂音，父进程靠标记认结果
  process.stdout.write('\n' + MARK + JSON.stringify(out) + '\n', () => process.exit(0));
})();

// 子进程是「一次性」的：任何没被捕获的异常都不该让父进程等满超时
process.on('uncaughtException', (e) => {
  try { process.stdout.write('\n' + MARK + JSON.stringify({ ok: false, error: 'uncaught: ' + e.message }) + '\n'); } catch (_) { /* ignore */ }
  process.exit(0);
});