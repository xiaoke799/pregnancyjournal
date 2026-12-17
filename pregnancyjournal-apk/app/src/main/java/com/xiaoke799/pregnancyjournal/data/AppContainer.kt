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
        val done = runCatching { PendingReports.flush(appContext, api) }.getOrDefault(0)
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
        val done = runCatching { PendingPhotos.flush(appContext, api, repo) }.getOrDefault(0)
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
        val done = runCatching { PendingDiaryImages.flush(appContext, api, repo) }.getOrDefault(0)
        if (done > 0) pendingDiaryImageChanges.value += 1
        return done
    }

    init {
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
        // 本地一写就尝试同步：弱网/离线时 requestSync 会在 push 失败后安静退出，
        // op 留在 outbox 里，下次联网再发（幂等，重发不会写重）。
        repo.onLocalWrite = { sync.requestSync() }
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
                    // 从后台回来：网络可能早换了，立刻补一次（不用等前台 3 分钟的那个点）
                    if (!wasForeground && prefs.isPaired &&
                        System.currentTimeMillis() - lastAutoSync > 20_000
                    ) {
                        lastAutoSync = System.currentTimeMillis()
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
     */
    private fun watchNetwork() {
        val cm = appContext.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        try {
            cm.registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    Endpoints.reset()
                    reportTransport(cm, network)
                    onNetworkChanged(cm)
                }

                override fun onLost(network: Network) {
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
                    // 掉线再恢复时 onCapabilitiesChanged 也会来；地址换了（DHCP 续租）同样要重推
                    onNetworkChanged(cm)
                }
            })
        } catch (e: Exception) {
            // 拿不到网络回调不影响功能，只是回到「局域网失败后一分钟再试」
            android.util.Log.w("AppContainer", "watchNetwork failed: ${e.message}")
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
        if (!prefs.isPaired) return
        // 组网还开着时先别急着同步：tsnet 要重新握手/换 DERP，8 秒后再补一次；
        // 纯局域网（没开组网）就没有这个等待，立刻补。
        val delay = if (prefs.tailnetEnabled) 8_000L else 0L
        if (now - lastSyncKick < 3_000) return
        lastSyncKick = now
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