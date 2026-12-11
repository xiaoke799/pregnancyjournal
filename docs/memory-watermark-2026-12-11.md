# 内存水位 300MB+ 的根因与验证（2026-12-11）

用户反馈：应用运行久了内存到 300M 以上。

结论：**不是长跑泄漏，是一张 12MP 手机原图在主进程里解码，把 RSS 顶到 300~435MB 之后再也降不下来。**
修法是把解码关进一次性子进程；本文件记录证据、判据、真机长跑方式和尚未验证的部分。

---

## 一、现象与实测（修复前）

在本机（Windows + Node 22）用**真实上传接口**复现，`POST /api/v1/photos` 传 4032×3024 JPEG：

| 时点 | RSS | 备注 |
|---|---|---|
| 起服务 | 63.9 MB | |
| 传第 1 张 12MP | **435 MB** | 耗时 1603ms（主线程被解码挡住） |
| 传第 2、3 张（同内容，去重命中） | 313 / 317 MB | 100 / 142ms，没再解码 |
| 收尾（GC 后） | **299 MB** | 就是用户看到的那个数 |

只量「解码一次、别的都不做」也一样：106 MB → 326.8 MB，强制 GC 后仍是 326.8 MB，
`external` 135 MB、`arrayBuffers` 98.8 MB 不清零。

**为什么降不下来**：jpeg-js 把 12MP 解成 48MB RGBA，加上解码中间缓冲，单次临时内存约 200MB；
这些内存在 Node 里既不整块回收、也不归还系统（allocator 水位只涨不落）。属于**水位**，不是**漏**：
连续传 10 张后停在 385~413MB 不再无限涨，但也不会回到基线。

### 排除掉的嫌疑（同批实测，都正常）

- **请求路径**：4000 次接口压测，预热 98MB → 稳定 121~123MB，`heapUsed` 22~25MB 不涨。
- **sql.js 整库导出落盘**：跑 960 次（≈13 小时的 30 秒周期），RSS 54~61MB 平稳。
- **gzip 静态缓存**：上限 200 条，有界。

## 二、修法：把解码关进一次性子进程

新增 `services/media-exec.js`（父侧）+ `services/media-worker-child.js`（子侧）：

- 每次解码起一个 `process.execPath` 子进程，任务走 stdin、结果走 stdout 的标记行；
- **串行排队**：同一时刻最多一个解码子进程（连传 5 张不会同时冒出 5 个 200MB 进程）；
- 超时（缩略图 90s / HEIC 120s）就 SIGKILL，结果折成失败；
- 失败一律 **fail-open 到「没有缩略图」**（`thumbnail_path` 指回原文件、HEIC 原样入库），
  **绝不阻断上传** —— 与 `image-thumb` / `heic` 原有契约一致；
- `PJ_MEDIA_IN_PROCESS=1` 可强制退回进程内执行（排障用，正常路径不允许）。

调用点：`routes/photo.js`（缩略图 + HEIC）、`routes/checkup.js`（3 处 HEIC）、
`routes/daily-record.js`（日记插图 HEIC）、`services/media-backfill.js`（启动回填，最集中撞内存的一处）。

**取舍**：瞬时总占用没变小（主进程 + 一个子进程峰值仍约 350MB），变的是**闲下来能降回去**。
用户反馈的是「运行久了」，所以优化口径是稳态水位，不是峰值。

### HEIC：转码 + 缩略图合成一个子进程（2026-12-11 同日优化）

原来 HEIC 上传要起**两个**子进程：先转码写出 `.jpg`，再起第二个去解这个 `.jpg` 做缩略图。
现在父进程带 `withThumb` 下发，子进程转完顺手把缩略图做掉：少一次 spawn、一次模块加载（约 100ms），
`media_worker.runs` 从每张 +2 变成 +1。解码峰值不变（两次解码本来就是顺序的），
所以这条优化的是**等待时间**，不是内存。

另：探针的工作目录改成带时间戳的独立目录。原来固定同名目录，上一轮残留的 `pj.db` / 去重索引
会让这一轮出现「第 2 张没有缩略图」的假红（DB 里四条记录明明都在）—— 验证脚本自己的脏数据
不能算产品缺陷。

另：`/api/health` 增加 `memory_detail`（rss / heapUsed / heapTotal / external / arrayBuffers /
`peak_rss_mb` + `peak_at` + `media_worker` 统计），`memory` 旧字段保持原样，巡检脚本不受影响。

## 三、修复后（同一套探针）

| 指标 | 修复前 | 修复后 |
|---|---|---|
| 起服务基线 | 63.9 MB | 95~96 MB |
| 传 3 张不同内容的 12MP 后 | 435 MB（第 1 张） | 101~122 MB，静置 101 MB |
| 静置相对基线涨幅 | +235 MB | +6 MB |
| 2 分钟长跑（6 次采样） | — | 80~86 MB，后段均值 − 前段均值 **+3 MB** |
| 单张上传耗时 | 1603ms | 1104~1257ms（量级不变） |

## 四、判据（`tools/verify/probe_media_watermark.js`）

真起 `server.js`（经 `tcp_shim` 转 TCP）+ 真 HTTP + 真 12MP 原图，四段：

- **A 稳态**：静置后主进程 RSS ≤ 220MB（`--limit` 可调）
- **B 回落**：相对基线涨幅 ≤ 60MB（`--growth`）
- **C0 隔离**：`media_worker.runs ≥ 上传张数` 且 `in_process = 0` —— 平台无关的硬判据
- **C1 HEIC 单进程**：传一张 HEIC 后 `runs` 只 +1（优化前是 +2），且缩略图仍在
- **C 子进程峰值**：≥ 80MB（仅 Linux 可采；Windows 记 SKIP，不假绿）
- **D 请求不爬升**：400 次接口后涨幅 ≤ 40MB
- **E 长跑**：`--minutes` 模式下后 1/3 均值 − 前 1/3 均值 ≤ 30MB

🔴 两条踩过的坑，别再踩：

1. **用同一张图反复传测不出问题**：内容去重会命中第 2 张起不再解码，看起来「只有第一张涨」。
   探针每张都换内容。
2. **只看接口 200 / 缩略图生成成功，判不出回退**：解码退回主进程时功能全对、只有内存涨。
   所以判据必须双轨：`media_worker.runs` + 主进程 RSS。

## 五、真机长跑（这才是「长期验证」的形态）

1. SSH 到 NAS，进应用目录（node 用应用自带的那个），先跑快速版确认当天这版是绿的：

   ```
   node tools/verify/probe_media_watermark.js --photos=3
   ```

2. 挂一夜（每 5 分钟采一次，每 15 分钟补一张 12MP 原图，模拟真实使用）：

   ```
   node tools/verify/probe_media_watermark.js --minutes=1440 --interval=300 --upload-every=3 --csv=/tmp/pj-mem.csv
   ```

3. 第二天看 CSV 的 `rss_mb` 列，通过标准是三条同时成立：
   **基线不抬**（开头几行与结尾几行的量级一致）、**峰值只在单点**（每个 upload 行后立刻回落）、
   **结尾不高于开头**。探针自己也会给 E 段的趋势判定。

探针起的是**隔离实例**（临时 `STORAGE_DIR` + 自己的端口），不碰正在跑的那个应用。
万一端口被残留实例占着，会直接报出来让你换 `PJ_TCP_PORT`。

## 六、已验证 / 未验证

已跑（本机 Windows + Node 22，全绿）：

| 套件 | 结果 |
|---|---|
| `probe_media_watermark`（快速版） | 7 通过 / 0 失败 / 1 跳过（子进程峰值，Windows 采不到） |
| `probe_media_watermark --minutes=2`（长跑模式） | 6 通过 / 0 失败 / 1 跳过 |
| `test_image_thumb` | 12 通过 |
| `e2e_heic` | 35 通过 |
| `e2e_media_backfill` | 20 通过 |
| `e2e_media_dedup` | 26 通过 |
| `probe_route_load_fail` | 10 通过 |
| `verify_rule_coverage` | 6 通过（新文件已挂到 `server-lib-media`） |
| `verify_harness_discipline` | 61 通过 |

**Not run（不许当成已通过）**：

- 真机（fnOS / Node 24）未跑 —— 上面全部是本机数据；
- 打包成 fpk 后 `process.execPath` 在应用沙箱里的可用性未验证（`video-poster` 用 spawn 调 ffmpeg 已有先例，
  但这条路径没在真机跑过）；
- 子进程峰值 RSS 未在 Linux 上读到（本机无 `/proc`），只有 `runs` 这条平台无关判据；
- 72 小时 / 7 天的长期数据未采（长跑模式只跑了 2 分钟验证判定逻辑）。

## 七、退役条件

换成随包能发的 native 图像库（解码不再吃 200MB）之后，这层进程边界就可以删掉；
在那之前，**任何把解码挪回主进程的改动都必须被 `probe_media_watermark` 打红**。