package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.Endpoints
import com.xiaoke799.pregnancyjournal.net.Tailnet
import com.xiaoke799.pregnancyjournal.sync.SyncEngine
import com.xiaoke799.pregnancyjournal.ui.theme.Pj
import kotlinx.coroutines.flow.MutableStateFlow

/**
 * 极简依赖容器：这个 App 没有需要注入替换的分支（也没打算上 DI 框架），
 * 手写一个就够，还能一眼看清对象被谁创建。
 */
class AppContainer(val appContext: Context) {

    val prefs = Prefs(appContext)
    private val db = AppDb(appContext)
    val store = SyncStore(db)

    init {
        // 冷启动第一件事：把上次校准出来的「NAS 墙钟偏移」喂给 [Dates]。
        // 不做这一步，首页孕周 / 记录页默认日期会用设备日期算（第 183 轮）。
        // 第 187 轮起顺手把库交给 [ServerClock]：之后界面读「现在几点」走 [ServerClock.peek]，
        // 设备时区一变就能在没有任何网络请求的情况下自己修正（页面开着时也生效）。
        ServerClock.install(store)
        // 记录项显示偏好（关掉的记录项不显示）也要在第一次组合前就恢复，
        // 否则记录页第一帧会把 29 行全画出来、下一帧再抽掉（第 229 轮）
        com.xiaoke799.pregnancyjournal.ui.RecordVisibility.install(prefs)
        // 第 349 轮：自定义记录条目的定义也要在第一次组合前回填本机快照 —— 定义只活在内存里，
        // 离线冷启时是空的（记录页「显示 43 / 43」，NAS 上的自定义项一个都不显示，第 348 轮实拍）。
        com.xiaoke799.pregnancyjournal.ui.CustomRecords.install(prefs)
    }

    // 内置组网：只有目标地址是 tailnet 段（或用户选了"全部走"）时才用本地 SOCKS5
    val api = ApiClient(prefs) { host -> Tailnet.proxyFor(host, prefs.tailnetAllTraffic) }
    val repo = Repository(store, prefs)
    val sync = SyncEngine(store, api, prefs)

    /**
     * 「先存手机、联网再传」的报告文件数量变化（0 → n 或 n → 0 时 +1）。
     * 产检页收集它来刷新「待上传 N 份」条与报告瓦片；同步引擎不直接持有 UI 状态。
     */
    val pendingReportChanges = MutableStateFlow(0)

    /** 把队列里的报告文件立刻发一遍（供产检页「立即上传」按钮用；阻塞，须在 IO 线程调）。 */
    fun flushPendingReports(): Int {
        val done = runCatching { PendingReports.flush(appContext, api) }
            .onFailure { android.util.Log.w("PjPending", "补传待传报告失败：${it.javaClass.simpleName}") }
            .getOrDefault(0)
        if (done > 0) pendingReportChanges.value += 1
        return done
    }

    /**
     * 相册这边同一套口径（第 77 轮）：断网时选的照片/视频先落在 `filesDir/pending-photos`，
     * 相册页收集这个计数来刷新「待上传 N 张」卡；变化时 +1，界面照旧重新读一遍队列。
     */
    val pendingPhotoChanges = MutableStateFlow(0)

    /** 把队列里的照片立刻发一遍（供相册页「立即上传」按钮用；阻塞，须在 IO 线程调）。 */
    fun flushPendingPhotos(): Int {
        val done = runCatching { PendingPhotos.flush(appContext, api, repo) }
            .onFailure { android.util.Log.w("PjPending", "补传待传照片失败：${it.javaClass.simpleName}") }
            .getOrDefault(0)
        if (done > 0) pendingPhotoChanges.value += 1
        return done
    }

    /**
     * 日记插图同理（第 78 轮）：断网时插图先落 `filesDir/pending-diary-images`，
     * 正文里留 `pj-pending://<id>` 占位；这里补传成功后把占位换成真地址并推一次。
     * 日记页收集这个计数来刷新「待补传插图 N 张」卡。
     */
    val pendingDiaryImageChanges = MutableStateFlow(0)

    fun flushPendingDiaryImages(): Int {
        val done = runCatching { PendingDiaryImages.flush(appContext, api, repo) }
            .onFailure { android.util.Log.w("PjPending", "补传待传日记插图失败：${it.javaClass.simpleName}") }
            .getOrDefault(0)
        if (done > 0) pendingDiaryImageChanges.value += 1
        return done
    }

    init {
        // 第 245 轮：每个响应都用 `Date` 头校准「NAS 墙钟偏移」（ServerClock.calibrateFromEpoch）。
        // 放在第二个 init 而不是第一个：`api` 是属性，按声明顺序在第一个 init 执行时还没初始化。
        api.onServerDate = { ServerClock.calibrateFromEpoch(store, it) }
        // 第 374 轮：签名 401 在 `ApiClient` 内部「校准 + 原地重试」时，`SyncEngine` 的 catch 看不到，
        // `fail:sign` 因此永远不涨（真跑注入 +1h 偏差时设置页仍显示旧的 10 次）。这里把它接上，
        // 让设置页诊断行能回答「手机时间最近飘过没有」。
        api.onSigRetry = { sync.noteSigRetry() }
        // 签名 ts 按 NAS 墙钟算（不是设备时间）：设备时间偏 10 分钟也不该 401（第 245 轮）。
        ApiClient.setTsAdjustMs { ServerClock.skewMs(store) }
        // 主题（设置页「外观」）在第一次组合之前就要定下来，否则冷启动会先亮一下再翻暗
        com.xiaoke799.pregnancyjournal.ui.theme.Pj.mode =
            com.xiaoke799.pregnancyjournal.ui.theme.PjThemeMode.from(prefs.themeMode)
        // 一次性清理：早期版本给 `dose_checkin` 排过 delete op（append 表没有 updated_at），
        // 服务端永远拒，同步卡上那条「失败 1 条」就是它 —— 打卡现在走 /dose-checkins 直连撤销，
        // 这条 op 留着只会一直失败，清掉就不再重试。
        if (store.meta("mig_drop_dose_delete_v1") == null) {
            store.dropImpossibleOps("dose_checkin", "delete")
            store.setMeta("mig_drop_dose_delete_v1", "1")
        }
        // 第 241 轮：outbox payload 落盘加密。老库里仍是明文的行在这里**原地改写**成密文
        // （不是重建库 —— 重建会丢未同步的改动）。加密本身失败的行保留明文，下次启动再试，
        // op 一条都不会消失。meta 里同时记下密钥版本，将来轮换密钥时按它判断哪些行要重加密。
        // 第 427 轮：这层封箱从「一次性」改成「每次启动兜底」。
        // 第 241 轮它是由 `enc_outbox_v1` 这枚一次性标记驱动的：标记一旦写成 `done`，
        // 之后再冒出来的明文 op 就再没人管。正常写路径（enqueue）本来当场就封，可边角一旦漏一条
        // （库从别处灌进来 / 老代码遗留 / 抢救文件回灌），明文就会一直睡在 outbox 里 ——
        // 本轮取库时就摆着这么一条：`r425-op-cache-0001`（造景注入，state=error），
        // payload 以 `{"note":"r42` 开头，标记早已 done，重启多少次都不会再封。
        // `sealLegacyOutbox()` 本身幂等（只封「不是 enc1:」的行；没明文时一次 SELECT 就返回 0），
        // 每次启动跑一遍的代价可忽略。`enc_outbox_v1` 这枚历史标记照旧写，免得老库升级时少它。
        val sealedOps = runCatching { store.sealLegacyOutbox() }.getOrDefault(-1)
        if (sealedOps > 0) {
            android.util.Log.w("PjCrypto", "启动兜底：outbox 明文 op 补封 $sealedOps 条")
        }
        if (store.meta("enc_outbox_v1") == null && sealedOps >= 0) {
            store.setMeta("enc_outbox_v1", "done")
            store.setMeta("enc_kek_version", LocalCrypto.KEY_VERSION.toString())
        }
        // 第 242 轮：`sync_row` 敏感字段（日记正文/产检备注/用药/体重血压血糖/相册路径/产后正文）
        // 也落盘加密。老库里的明文行在这里原地改写，`server_updated_at` 一格不动，
        // 所以拉取游标、push 基准、冲突判断全都不受影响；失败的行留明文、下次启动再试。
        // 第 429 轮：这层也改成「每次启动兜底」，理由与第 427 轮的 outbox 完全同族 ——
        // `enc_conflict_v1` 一旦写成 done，之后**再冒出来的明文 conflict.detail 就没有任何路径会封**
        // （造景注入 / 抢救文件回灌 / 老代码遗留 / 用户从别处拷库）。而 conflict 行装的正是冲突双方
        // 的 payload（日记正文、产检备注这类敏感字段），明文睡在表里等于加密白做。
        // `sealLegacyConflicts()` 本身幂等（只封「不是 enc1:」的行，没有明文时一次 SELECT 返回 0），
        // 每启动跑一遍的代价可忽略；历史标记照旧在第一次补写。
        val sealedCf = runCatching { store.sealLegacyConflicts() }.getOrDefault(-1)
        if (sealedCf > 0) {
            android.util.Log.w("PjCrypto", "启动兜底：conflict 明文 detail 补封 $sealedCf 条")
        }
        if (store.meta("enc_conflict_v1") == null && sealedCf >= 0) {
            store.setMeta("enc_conflict_v1", "done")
            android.util.Log.i("PjCrypto", "conflict detail 改写为密文 $sealedCf 条")
        }
        // 第 248 轮把 v1 升到 v2（月子记录的体温/体重/疼痛、每日记录的体温纳入加密），
        // 老库里这几列还是明文，所以 v2 标记不存在时要再跑一次幂等重封。
        if (store.meta("enc_row_v2") == null) {
            val sealed = runCatching { store.sealLegacyRows() }.getOrDefault(-1)
            if (sealed >= 0) {
                android.util.Log.i("PjCrypto", "sync_row 敏感字段改写为密文 $sealed 行")
            }
        }
        // 第 261 轮把覆盖范围从 v2 扩到 v3：检查报告的文件名 / 子项 / OCR 正文、化验结果的项目名与数值
        // 也纳入加密。老库里这些列还是明文，所以 v3 标记不存在时要再跑一次幂等重封
        // （同一个 sealLegacyRows：只封明文、只动敏感列、server_updated_at 不动）。
        if (store.meta("enc_row_v3") == null) {
            val sealed = runCatching { store.sealLegacyRows() }.getOrDefault(-1)
            if (sealed >= 0) {
                android.util.Log.i("PjCrypto", "sync_row 扩面后重封 $sealed 行（v3）")
            }
        }
        // 第 264 轮把覆盖范围从 v3 扩到 v4：提醒（`reminder`）的标题与备注也纳入。
        // 老库里 reminder 的 `title` / `notes` 全是明文（dump sqlite 能直接读到「明天糖耐」），
        // v4 标记不存在时再跑一遍同一个幂等重封。
        if (store.meta("enc_row_v4") == null) {
            val sealed = runCatching { store.sealLegacyRows() }.getOrDefault(-1)
            if (sealed >= 0) {
                android.util.Log.i("PjCrypto", "sync_row 扩面后重封 $sealed 行（v4 提醒）")
            }
        }
        // 第 398 轮（L-692）：v4 扩到 v5 —— 产检记录（`prenatal_checkup`）的指标
        // （weight / blood_pressure / fetal_heart_rate / fundal_height / abdominal_circumference）
        // 以前与 `daily_record` 的同名字段一半密一半明，dump sqlite 能直接读到产检体重血压。
        // v5 标记不存在时再跑一遍同一个幂等重封（只封明文、只动敏感列、server_updated_at 不动）。
        if (store.meta("enc_row_v5") == null) {
            val sealed = runCatching { store.sealLegacyRows() }.getOrDefault(-1)
            if (sealed >= 0) {
                android.util.Log.i("PjCrypto", "sync_row 扩面后重封 $sealed 行（v5 产检指标）")
            }
        }
        // 第 253 轮：给「加列之前就写好」的密文行补行级 key_version。
        // 这是**幂等回填**，不是迁移：只在 key_version=0 且 payload 里真有 enc1: 的行上补，
        // 明文行留给上面那几步重封。每次启动都跑（找不到要补的就零成本）。
        // 第 429 轮：同一族缺口 —— 行级 `key_version` 回填也改成每次启动兜底（它只碰
        // 「key_version=0 且 payload 里真有 enc1:」的行，天然幂等）。一次性标记一旦 done，
        // 之后从别处回灌进来的老格式行就永远不带版本号，轮换时会被当成明文绕过去。
        runCatching { store.backfillKeyVersion() }.onSuccess { n ->
            if (n > 0) android.util.Log.w("PjCrypto", "启动兜底：行级 key_version 回填 $n 行")
        }
        if (store.meta("enc_kv_backfill_v1") == null) {
            store.setMeta("enc_kv_backfill_v1", "done")
            store.setMeta("enc_kek_version", LocalCrypto.KEY_VERSION.toString())
        }
        // 第 336 轮：密钥轮换 1 → 2（§4「每行记录 key_version 以支持轮换」第一次真正跑起来）。
        // `enc_kek_version` 只描述「现在写盘用哪版」，所以先抬版本 —— 新写入立即用新钥；
        // 老密文由 `enc_kek_rotate_v1` 这枚一次性标记驱动重封（单事务：任一字段解不开就整笔回滚，
        // meta 不动、v1 行原样，下次启动再试）。轮换不是本地修订，`dirty` / `local_seq` 一格不动。
        if ((store.meta("enc_kek_version")?.toIntOrNull() ?: 1) < LocalCrypto.KEY_VERSION) {
            store.setMeta("enc_kek_version", LocalCrypto.KEY_VERSION.toString())
            android.util.Log.i("PjCrypto", "密钥版本抬到 ${LocalCrypto.KEY_VERSION}（新写入开始用新版）")
        }
        if (store.meta(META_KEK_ROTATE) == null) {
            val r = runCatching { store.rotateKek() }.getOrNull()
            if (r != null && r.error == null) {
                store.setMeta(META_KEK_ROTATE, "done")
                android.util.Log.i(
                    "PjCrypto",
                    "密钥轮换 1→${LocalCrypto.KEY_VERSION} 已重封 ${r.rows} 行 / outbox ${r.outbox} 条 / " +
                        "冲突 ${r.conflict} 条 / meta ${r.meta} 条；v1 残留 ${r.v1Left} 处",
                )
            } else {
                android.util.Log.w("PjCrypto", "密钥轮换中止（整笔回滚，v1 密文原样）：${r?.error ?: "异常"}")
            }
        } else if (store.meta(META_KEK_V1_RETIRE_READY) != null &&
            store.meta(META_KEK_V1_RETIRED) == null
        ) {
            // 观察窗到期（再启动一次）：重新数一遍，库里仍然一处 v1 都没有才删旧钥匙（不可逆）
            val r = runCatching { store.retireKekV1IfClean() }.getOrDefault(-2)
            if (r >= 0) {
                store.setMeta(META_KEK_V1_RETIRED, "done")
                android.util.Log.i("PjCrypto", "旧钥匙已删（v1 密文归零，retire=$r）")
            } else {
                android.util.Log.w("PjCrypto", "旧钥匙保留：还有 v1 密文或删除失败（$r）")
            }
        }
        // 第 241 轮：上一轮万一库被 SQLite 判成损坏（系统默认会**删库重建**），
        // [AppDb.onCorruption] 已经把 outbox 抢救到了 filesDir。这里把它放回队列：
        // 那些是用户还没交到 NAS 的改动，重进队列后由正常 push 补传（服务端按 op_id 幂等不会写重）。
        // 入队成功（n>0 或本来就是空的）才删文件 —— 读出来了却没写进去时，文件留着下次再试。
        runCatching {
            val f = java.io.File(appContext.filesDir, AppDb.RESCUE_FILE)
            val n = store.restoreRescuedOps(f)
            if (n > 0 || f.exists()) {
                android.util.Log.w("PjCrypto", "库损坏后救回 outbox $n 条")
                // 第 364 轮：delete() 的返回值不能丢 —— 删不掉就等于「每次启动都回灌一遍」
                if (!f.delete() && f.exists()) {
                    android.util.Log.w("PjCrypto", "抢救文件没删掉（下次启动会再入队一遍）")
                }
            }
        }.onFailure { android.util.Log.w("PjCrypto", "救回 outbox 失败（${it.javaClass.simpleName}）") }
        // 本地一写就尝试同步：弱网/离线时 requestSync 会在 push 失败后安静退出，
        // op 留在 outbox 里，下次联网再发（幂等，重发不会写重）。
        //
        // 【第 413 轮 · L-713】写完之后**先把计数刷新一遍**再踢同步。
        // `SyncStatus.pending/conflicts/failed` 原来只在「一轮同步跑起来 / 跑完 / push 回执」时刷新，
        // 而离线写入这一发 `requestSync()` 会被网络闸门直接挡回去、连 `refreshCounters()` 都不进，
        // 于是设置页顶部三格停在上一轮的 `0/0/0`，同屏下面的「缓存与重建」卡（当场查库）却写着
        // 「待同步 1 条」—— 两个数打架，用户按三格判断会以为改动已经交付（R412 现场）。
        // 三格与卡片本来就从同一份 `store.unsynced()` 取数，只是刷新时机不同；在写路径上补这一次，
        // 离线/挂起/退避期间也能立刻看见「有 N 条没交付」。
        repo.onLocalWrite = {
            runCatching { sync.refreshCounters() }
                .onFailure { android.util.Log.w("PjSync", "写入后刷新计数失败（${it.javaClass.simpleName}）") }
            sync.requestSync()
        }
        // 上次开着组网就继续拉起来（tsnet 自己会把登录态存在 filesDir/tailnet）
        // 冷启动时组网要 10–30 秒才连上，那之前同步必然失败；连上后这里补一次，
        // 免得设置页一直挂着「同步失败」等用户手点。
        Tailnet.onConnected = { sync.requestSync() }
        // 每次同步成功都算「网络确实通了」，顺手把攒着的报告文件发掉（断网时勾的文件不再丢）；
        // 相册的照片/视频同理（第 77 轮）；日记插图补传成功后还要回填正文占位（第 78 轮）
        sync.onSynced = {
            flushPendingReports()
            flushPendingPhotos()
            flushPendingDiaryImages()
        }
        Tailnet.syncWithPrefs(appContext, prefs)
        watchNetwork()
        watchLifecycle()
        startAutoSync()
    }

    /**
     * 前台/后台自动同步（第 71 轮）。
     *
     * 以前只有 AppRoot 的 `LaunchedEffect` 在跑：页面一退出组合（息屏、切到别的 App、
     * 系统回收）就断了，回来后还得等最多 3 分钟。现在把节拍搬到容器里：
     * 前台 3 分钟一次、后台 10 分钟一次，回到前台再立刻补一次。
     * 只用普通守护线程 + 幂等同步，不引入 WorkManager / 前台服务，耗电和权限都按最小来。
     */
    @Volatile
    private var foreground = false

    @Volatile
    private var lastAutoSync = 0L

    private fun watchLifecycle() {
        val application = appContext as? android.app.Application ?: return
        application.registerActivityLifecycleCallbacks(
            object : android.app.Application.ActivityLifecycleCallbacks {
                override fun onActivityStarted(activity: android.app.Activity) {
                    val wasForeground = foreground
                    foreground = true
                    if (wasForeground) return
                    // 从后台回来：网络可能早换了，立刻补一次（不用等前台 3 分钟的那个点）
                    val now = System.currentTimeMillis()
                    // 冷启动这一次「start」不是「从后台回来」——App 刚起来，起动那轮同步由
                    // `AppRoot` 的 `LaunchedEffect` 负责。这里只把节拍起点记上，不踢同步：
                    // 第 165 轮实测它会抢在起动那轮之前（进程起来 80ms）再踢一轮，
                    // 两轮被 Mutex 串起来 ⇒ 冷启动白拉一次 `/sync/pull` + 一次 `/pregnancies` + `/sync/conflicts`。
                    if (lastAutoSync == 0L) {
                        lastAutoSync = now
                        return
                    }
                    if (prefs.isPaired && now - lastAutoSync > 20_000) {
                        lastAutoSync = now
                        sync.requestSync()
                    }
                }

                override fun onActivityStopped(activity: android.app.Activity) {
                    // 多 Activity 的情形这里会误判成后台，但这个 App 只有一个 Activity，够用
                    foreground = false
                }

                override fun onActivityCreated(activity: android.app.Activity, bundle: android.os.Bundle?) {}
                override fun onActivityResumed(activity: android.app.Activity) {}
                override fun onActivityPaused(activity: android.app.Activity) {}
                override fun onActivitySaveInstanceState(activity: android.app.Activity, bundle: android.os.Bundle) {}
                override fun onActivityDestroyed(activity: android.app.Activity) {}
            },
        )
    }

    private fun startAutoSync() {
        val t = Thread {
            while (true) {
                try {
                    Thread.sleep(10_000L)
                } catch (e: InterruptedException) {
                    return@Thread
                }
                if (!prefs.isPaired) continue
                // 息屏/后台把节拍放宽到 10 分钟：手机揣兜里不该每 3 分钟醒一次。
                // 例外：还有没传上去的数据（pending > 0）时后台也按 2 分钟跑，
                // 不然出门在外记的一条要等 10 分钟才上 NAS，回来一看还是「待上传 1 条」。
                val pending = sync.status.value.pending
                val idle = when {
                    foreground -> 180_000L
                    pending > 0 -> 120_000L
                    else -> 600_000L
                }
                if (System.currentTimeMillis() - lastAutoSync >= idle) {
                    lastAutoSync = System.currentTimeMillis()
                    sync.requestSync()
                }
            }
        }
        t.isDaemon = true
        t.name = "pj-auto-sync"
        t.start()
    }

    /**
     * 网络一变就把「局域网刚才不通」的冷却清掉，并让内置组网也跟着换网卡。
     *
     * 「出门时局域网那条连不上 → 一分钟内跳过它」这条缓存不能跟着人回家：
     * 切回家里的 Wi-Fi 就是一次 default network 变化，清掉后第一条请求会立刻重新试局域网，
     * 不用等一分钟，也不用用户去点「检查连接」。
     *
     * 内置组网那侧以前只在启动时读一次网卡，换网后 tsnet 还拿旧地址去连，
     * 表现成「组网显示已连接但同步不上，重启 App 才好」。所以这里每次都把
     * ConnectivityManager 里的网卡/地址重推给 Go 侧（netmon 在 Android 是 10 秒轮询），
     * 再补一次同步 —— 组网要时间重连，延迟 8 秒再试，别立刻撞出一个假红灯。
     *
     * 第 164 轮起这里还兼任**全 App 唯一的「网络恢复」信号源**（`NetEpoch`）：以前每个
     * 用得上它的页面各注册一个回调，一屏十几张插图更是每张图一个；收成这一处后，
     * 页面重开、图片重拉都读同一个计数。
     */
    private fun watchNetwork() {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        // 注册时有没有默认网络：决定紧接着那次 onAvailable 算不算「恢复」（第 164 轮从各页搬来这里）
        val hadNetwork = runCatching { cm.activeNetwork != null }.getOrDefault(false)
        val swallowed = java.util.concurrent.atomic.AtomicBoolean(false)
        // 第 165 轮：注册回调后系统会立刻回报一次「当前这条网的能力」——那是现状，不是「网络变了」。
        // 这一下以前也会踢一次补同步，冷启动时和起动那轮（AppRoot）撞成两轮完整 push+pull，
        // 组网开着的时候还要再等 8 秒排第三轮。这里同样只认第一次，后续（换网 / 续租 / 恢复）照旧。
        val capsOnce = java.util.concurrent.atomic.AtomicBoolean(false)
        try {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    // 第 282 轮（孪生）：这一条是「后台到底有没有收到网络恢复」的唯一判据。
                    // 第 281 轮实测「关飞行模式后进程活着却没有任何 PjSync 行」，当时没有这个日志，
                    // 分不清是「回调没来」还是「来了但被闸门吃掉」—— 先让事实能说出来再改行为。
                    android.util.Log.i("PjNet", "onAvailable hadNetwork=$hadNetwork")
                    Endpoints.reset()
                    reportTransport(cm, network)
                    // 起动时「本来就有网」这一次只是现状回填：把网卡推给组网侧就够了，
                    // 既不踢补同步（起动那轮已经在跑），也不 bump NetEpoch（第 164 轮口径不变）。
                    if (hadNetwork && swallowed.compareAndSet(false, true)) {
                        pushInterfaces()
                        return
                    }
                    onNetworkChanged(cm)
                    // 「网络恢复了」这一下同时要告诉界面：各页据此重开一轮（离线横幅自己消失），
                    // 裂掉的图据此重拉一次。回调线程不是主线程，状态值只从主线程写。
                    android.os.Handler(android.os.Looper.getMainLooper())
                        .post { com.xiaoke799.pregnancyjournal.ui.NetEpoch.bump() }
                }

                override fun onLost(network: Network) {
                    android.util.Log.i("PjNet", "onLost")
                    Endpoints.reset()
                    pushInterfaces()
                }

                override fun onCapabilitiesChanged(
                    network: Network,
                    caps: android.net.NetworkCapabilities,
                ) {
                    // 只认"这条网能不能走到局域网"：Wi-Fi 和插网线（部分平板/底座）算，
                    // 蜂窝不算。VPN 不算进去 —— 内置组网是 App 内 userspace 代理，
                    // 系统 VPN（若用户自己开了 Tailscale）会叠在上面，按底层介质判断才准。
                    Endpoints.onTransport(
                        caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) ||
                            caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET),
                    )
                    // 注册后第一次回报同样是「现状」（第 165 轮）：只记介质、推网卡，不踢同步。
                    if (hadNetwork && capsOnce.compareAndSet(false, true)) {
                        pushInterfaces()
                        return
                    }
                    // 掉线再恢复时 onCapabilitiesChanged 也会来；地址换了（DHCP 续租）同样要重推
                    onNetworkChanged(cm)
                }
            })
            android.util.Log.i("PjNet", "registerDefaultNetworkCallback ok（hadNetwork=$hadNetwork paired=${prefs.isPaired}）")
        } catch (e: Exception) {
            // 拿不到网络回调不影响功能，只是回到「局域网失败后一分钟再试」
            android.util.Log.w("PjNet", "watchNetwork failed: ${e.message}")
        }
    }

    @Volatile
    private var lastIfacePush = 0L

    @Volatile
    private var lastSyncKick = 0L

    /** 网络变化后的统一动作：推网卡 + 排一次补同步（5 秒内不重复推，免得回调风暴） */
    private fun onNetworkChanged(cm: ConnectivityManager) {
        val now = System.currentTimeMillis()
        if (now - lastIfacePush > 5_000) {
            lastIfacePush = now
            pushInterfaces()
        }
        if (!prefs.isPaired) {
            android.util.Log.i("PjNet", "onNetworkChanged：未配对，不同步")
            return
        }
        // 组网还开着时先别急着同步：tsnet 要重新握手/换 DERP，8 秒后再补一次；
        // 纯局域网（没开组网）就没有这个等待，立刻补。
        val delay = if (prefs.tailnetEnabled) 8_000L else 0L
        if (now - lastSyncKick < 3_000) {
            android.util.Log.i("PjNet", "onNetworkChanged：3 秒内刚踢过，跳过（outbox 仍会被下一轮带上）")
            return
        }
        lastSyncKick = now
        android.util.Log.i("PjNet", "onNetworkChanged：${delay}ms 后补推（tailnet=${prefs.tailnetEnabled}）")
        // 第 282 轮（孪生）：网络真的换了，退避预算重开一轮（详见 SyncEngine.rearmBackoffForNetwork）
        sync.rearmBackoffForNetwork()
        if (delay > 0) {
            android.os.Handler(android.os.Looper.getMainLooper()).postDelayed({ sync.requestSync() }, delay)
        } else {
            sync.requestSync()
        }
    }

    private fun pushInterfaces() {
        runCatching { Tailnet.refreshInterfaces(appContext) }
            .onFailure { android.util.Log.w("AppContainer", "pushInterfaces failed: ${it.message}") }
    }

    private fun reportTransport(cm: ConnectivityManager, network: Network) {
        val caps = try { cm.getNetworkCapabilities(network) } catch (e: Exception) { null } ?: return
        Endpoints.onTransport(
            caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) ||
                caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET),
        )
    }
}