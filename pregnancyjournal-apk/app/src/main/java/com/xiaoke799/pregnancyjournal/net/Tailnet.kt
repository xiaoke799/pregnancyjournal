package com.xiaoke799.pregnancyjournal.net

import android.content.Context
import android.net.ConnectivityManager
import android.util.Log
import com.xiaoke799.pregnancyjournal.data.Prefs
import org.json.JSONArray
import org.json.JSONObject
import java.net.InetSocketAddress
import java.net.Proxy

/**
 * 内置 Tailscale（tsnet，userspace）薄封装。
 *
 * 为什么用 tsnet 而不是 VpnService：tsnet 只在本进程里起一个本地 SOCKS5，
 * 我们把 NAS 请求指过去就行 —— 不需要 VPN 授权弹窗，也不会接管手机上别的 App 的流量。
 *
 * 代价值得说清楚：Go 侧编出来的 `libgojni.so` 单个 ABI 约 44MB（arm64），
 * 所以内置库覆盖四个 ABI（arm64-v8a / armeabi-v7a / x86 / x86_64，Android 8.0+ 全机型），
 * 打包按 ABI 拆分（见 app/build.gradle.kts 的 splits），每个 APK 只带一份。
 */
object Tailnet {

    private const val TAG = "Tailnet"

    /** ABI 里没有对应 .so 时，这里会变成 false，界面上如实提示 */
    @Volatile
    var available: Boolean = true
        private set

    @Volatile
    private var node: Any? = null

    @Volatile
    private var lastStartError: String? = null

    /** 轮询线程还该不该继续（stop 时置 false，下次 start 重新拉起） */
    @Volatile
    private var watching: Boolean = false

    /**
     * 组网连上后回调一次（每次「从别的状态变成 connected」都会回调，包括断网恢复）。
     *
     * 为什么需要它：冷启动那一刻 tsnet 还在握手（要 10–30 秒），第一批请求会全部撞在
     * 「局域网和组网都没连上」上，同步卡先亮一张「同步失败」的红字；等组网好了没人再触发，
     * 用户只能手动点「立即同步」。断网再恢复同理，这里连上就补一次同步，红字自己会消。
     */
    @Volatile
    var onConnected: (() -> Unit)? = null

    private var watcher: Thread? = null

    /**
     * @param probe 自检目标。由调用方给（配对页地址栏里刚填的 100.x）时优先用它 ——
     *   未配对时 prefs 里还没有任何地址，只靠 probeAddrOf 会拿到 null、退回 Go 侧写死的默认地址。
     */
    fun start(ctx: Context, hostname: String, authKey: String?, probe: Pair<String, Int>? = null) {
        if (!available) return
        if (node != null) return
        try {
            val dir = ctx.filesDir.resolve("tailnet").apply { mkdirs() }
            // Android 11+ 不允许普通应用走 netlink，Go 那边 net.Interfaces() 必失败；
            // 用 ConnectivityManager 把网卡与地址交给 tsnet，否则它会认为机器没网（NetworkUp(false)）。
            val ifaces = collectInterfaces(ctx)
            pjts.Pjts.setInterfaces(ifaces)
            Log.i(TAG, "tailnet ifaces: " + ifaces)
            val n = pjts.Pjts.new_(dir.absolutePath, hostname.ifBlank { "pregnancy-journal" })
            if (!authKey.isNullOrBlank()) n.setAuthKey(authKey)
            // 自检打的就是 NAS 的组网地址：连上之后 Go 侧每 30 秒探一次，
            // 探不通会自己降级，通了再触发一次补同步。
            (probe ?: probeAddrOf(Prefs(ctx)))?.let { (host, port) ->
                // gomobile 把 Go 的 int 映射成 Java 的 long，这里必须显式 toLong()
                n.setProbeAddr(host, port.toLong())
                Log.i(TAG, "probe addr $host:$port")
            }
            runCatching { defaultIfaceName(ctx)?.let { pjts.Pjts.setDefaultRoute(it) } }
                .onFailure { Log.w(TAG, "setDefaultRoute 失败：${it.javaClass.simpleName}") }
            n.start()
            node = n
            lastStartError = null
            Log.i(TAG, "tsnet starting, socks=" + n.socksAddr())
            watchUp()
        } catch (e: UnsatisfiedLinkError) {
            available = false
            lastStartError = "这个 CPU 架构（" + abiHint() + "）没有内置组网库（已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64）"
            Log.w(TAG, "native lib missing", e)
        } catch (e: ExceptionInInitializerError) {
            // 静态初始化里加载 .so 失败，同样属于"这个 ABI 没库"
            available = false
            lastStartError = "这个 CPU 架构（" + abiHint() + "）没有内置组网库（已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64）"
            Log.w(TAG, "static init failed", e)
        } catch (e: NoClassDefFoundError) {
            available = false
            lastStartError = "这个 CPU 架构（" + abiHint() + "）没有内置组网库（已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64）"
            Log.w(TAG, "class init failed", e)
        } catch (e: Throwable) {
            lastStartError = e.message ?: e.javaClass.simpleName
            Log.w(TAG, "start failed", e)
        }
    }

    /**
     * 网络变了（Wi-Fi ↔ 蜂窝、换路由器、DHCP 换地址）就重推一份网卡清单。
     *
     * 以前只在 start 时推一次，出门/回家后 tsnet 还在用开机那一刻的地址，
     * 表现为「组网显示已连接，但数据同步不上，重启 App 才好」。
     * Android 侧 netmon 是 10 秒轮询（没有 netlink 可订阅），所以重推后最多 10 秒生效。
     */
    fun refreshInterfaces(ctx: Context) {
        if (node == null || !available) return
        try {
            pjts.Pjts.setInterfaces(collectInterfaces(ctx))
            defaultIfaceName(ctx)?.let { name ->
                runCatching { pjts.Pjts.setDefaultRoute(name) }
                    .onFailure { Log.w(TAG, "setDefaultRoute 失败：${it.javaClass.simpleName}") }
            }
            Log.i(TAG, "ifaces refreshed (count=" + pjts.Pjts.interfaceCount() + ")")
        } catch (e: Throwable) {
            Log.w(TAG, "refreshInterfaces failed", e)
        }
    }

    /** 轮询 status：每次「变成 connected」都补一次同步（含断网恢复、tsnet 自愈重建） */
    private fun watchUp() {
        if (watcher?.isAlive == true) return
        watching = true
        val t = Thread {
            var prev = ""
            while (watching) {
                val s = status()
                if (s == "connected" && prev != "connected") {
                    Log.i(TAG, "tsnet connected (was '$prev'), 补一次同步")
                    runCatching { onConnected?.invoke() }
                        .onFailure { Log.w(TAG, "onConnected 回调失败：${it.javaClass.simpleName}") }
                }
                prev = s
                try {
                    Thread.sleep(2000L)
                } catch (e: InterruptedException) {
                    return@Thread
                }
            }
        }
        t.isDaemon = true
        watcher = t
        t.start()
    }

    fun stop() {
        watching = false
        try {
            (node as? pjts.Node)?.stop()
        } catch (e: Throwable) {
            Log.w(TAG, "stop failed", e)
        }
        node = null
        watcher = null
    }

    fun status(): String {
        val n = node as? pjts.Node ?: return "idle"
        return try {
            n.status()
        } catch (e: Throwable) {
            "error"
        }
    }

    /** 真的从本地 SOCKS5 打到 NAS 一次（设置页「测试组网」用） */
    fun probeNow(): Boolean {
        val n = node as? pjts.Node ?: return false
        return try {
            n.probeNow()
        } catch (e: Throwable) {
            false
        }
    }

    fun authUrl(): String {
        val n = node as? pjts.Node ?: return ""
        return try {
            n.authURL()
        } catch (e: Throwable) {
            ""
        }
    }

    fun socksAddr(): String {
        val n = node as? pjts.Node ?: return ""
        return try {
            n.socksAddr()
        } catch (e: Throwable) {
            ""
        }
    }

    fun errorText(): String {
        val e = lastStartError
        if (!e.isNullOrBlank()) return e
        val n = node as? pjts.Node ?: return ""
        return try {
            n.lastError()
        } catch (t: Throwable) {
            ""
        }
    }

    /**
     * 机型排查用：这台设备的 ABI 顺序（第一个就是系统优先加载的那条）。
     * 32 位系统上 arm64 机型也会报 `armeabi-v7a`，所以不能只看 CPU 型号。
     */
    private fun abiHint(): String {
        val abis = android.os.Build.SUPPORTED_ABIS
        return if (abis.isNullOrEmpty()) "未知" else abis.joinToString("/")
    }

    /**
     * 只有目标确实是 tailnet 地址时才走代理：
     * `100.64.0.0/10`（Tailscale 给设备分的就是这段）或 `*.ts.net`。
     * 走内网 IP 时仍然直连，避免"开了组网反而变慢"。
     */
    fun proxyFor(host: String, allTraffic: Boolean): Proxy? {
        if (node == null) return null
        val socks = socksAddr()
        if (socks.isBlank()) return null
        if (!allTraffic && !isTailnetHost(host)) return null
        return try {
            val i = socks.lastIndexOf(':')
            Proxy(Proxy.Type.SOCKS, InetSocketAddress(socks.substring(0, i), socks.substring(i + 1).toInt()))
        } catch (e: Throwable) {
            null
        }
    }

    /**
     * 把当前网卡与 IP 交给 Go 侧（因为 tsnet 在 Android 上没法自己读 netlink）。
     * 只取有地址的非 tailscale 网卡；失败时返回空清单，Go 侧会退回"没有网卡"的老行为。
     */
    @Suppress("DEPRECATION") // allNetworks 在高版本被标记弃用；minSdk 26 没有低版本兼容的等价枚举 API，旧方法运行时仍可用
    private fun collectInterfaces(ctx: Context): String {
        val ifs = JSONArray()
        try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            val seen = HashSet<String>()
            cm?.allNetworks?.forEach net@{ net ->
                val lp = runCatching { cm.getLinkProperties(net) }.getOrNull() ?: return@net
                val name = lp.interfaceName ?: return@net
                if (!seen.add(name)) return@net
                val addrs = JSONArray()
                lp.linkAddresses.forEach addr@{ la ->
                    val host = la.address.hostAddress ?: return@addr
                    if (host.startsWith("100.") || host.startsWith("fe80") || host == "::1") return@addr
                    addrs.put(host + "/" + la.prefixLength)
                }
                if (addrs.length() == 0) return@net
                ifs.put(
                    JSONObject()
                        .put("name", name)
                        .put("index", 0)
                        .put("mtu", 1500)
                        .put("up", true)
                        .put("addrs", addrs),
                )
            }
        } catch (e: Throwable) {
            Log.w(TAG, "collectInterfaces failed", e)
        }
        return JSONObject().put("ifs", ifs).toString()
    }

    /** 当前默认网络走的是哪张网卡（wlan0 / rmnet_data1 …），给 netmon 的默认路由用 */
    private fun defaultIfaceName(ctx: Context): String? {
        return try {
            val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return null
            val active = cm.activeNetwork ?: return null
            cm.getLinkProperties(active)?.interfaceName
        } catch (e: Throwable) {
            null
        }
    }

    /**
     * 自检目标：只认组网地址（100.64/10 或 *.ts.net），顺序 tailnetBase → baseUrl → lanBase。
     * 局域网地址不经 tsnet SOCKS 去探 —— 那条路根本不通，只会每 30 秒判一次「探不通」把状态
     * 打成 degraded 并触发无效重建（P3-108）。一个组网地址都没有时返回 null。
     * 解析成 host + port 交给 Go 侧。
     */
    private fun probeAddrOf(prefs: Prefs): Pair<String, Int>? {
        val bases = listOf(prefs.tailnetBase, prefs.baseUrl, prefs.lanBase)
        for (raw in bases) {
            val base = raw.trim().trimEnd('/')
            if (base.isBlank()) continue
            val hostPort = base.removePrefix("http://").removePrefix("https://")
            if (!hostPort.contains(':')) continue
            val host = hostPort.substringBefore(':')
            val port = hostPort.substringAfter(':').toIntOrNull() ?: continue
            if (host.isBlank() || !isTailnetHost(host)) continue
            return host to port
        }
        return null
    }

    /**
     * 用 prefs 里最新的地址刷新自检目标（配对成功、`/sync/state` 学到新的 tailnetBase 时调用）。
     * 节点没起（没开内置组网）时什么都不做；Go 侧 healthLoop 每轮重读 probeTarget，不用重启节点。
     */
    fun refreshProbe(prefs: Prefs) {
        if (node == null) return
        val target = probeAddrOf(prefs) ?: return
        setProbe(target.first, target.second)
    }

    fun isTailnetHost(host: String): Boolean {
        if (host.endsWith(".ts.net")) return true
        val parts = host.split('.')
        if (parts.size != 4) return false
        val a = parts[0].toIntOrNull() ?: return false
        val b = parts[1].toIntOrNull() ?: return false
        return a == 100 && b in 64..127
    }

    /**
     * 从用户填的 NAS 地址里取「内置组网自检目标」：只有 100.64/10 或 *.ts.net 才算。
     * 局域网地址（192.168.x.x 等）返回 null —— 组网自检不该去打一条本来就能直连的地址。
     * 端口没写时按设备端口 7801（与 ApiClient.normalizeBase 同口径）；中文标点先折半角。
     */
    fun parseTailnetBase(input: String): Pair<String, Int>? {
        var s = ApiClient.halfWidth(input).trim()
        if (s.isEmpty()) return null
        s = s.substringAfter("://", s).trimEnd('/')
        s = s.substringBefore('/')
        if (s.isEmpty()) return null
        val host = s.substringBefore(':')
        val port = s.substringAfter(':', "").toIntOrNull() ?: 7801
        if (host.isBlank() || port !in 1..65535) return null
        if (!isTailnetHost(host)) return null
        return host to port
    }

    /**
     * 改自检目标（配对页在地址栏里换了 100.x 地址，但组网早就起着 —— 不用重启节点）。
     * Go 侧 healthLoop 每轮都会重新读 probeTarget，所以直接写就行。
     */
    fun setProbe(host: String, port: Int) {
        val n = node as? pjts.Node ?: return
        runCatching { n.setProbeAddr(host, port.toLong()) }
            .onSuccess { Log.i(TAG, "probe addr $host:$port (updated)") }
            .onFailure { Log.w(TAG, "setProbe 失败：${it.javaClass.simpleName}") }
    }

    /** 用户没填设备名时，组网里显示的默认名字（设置页与配对页同一个口径） */
    fun defaultHostname(deviceName: String): String =
        "孕程记-" + deviceName.ifBlank { "手机" }

    /** 按保存的设置决定要不要开机自启 */
    fun syncWithPrefs(ctx: Context, prefs: Prefs) {
        if (!prefs.tailnetEnabled) {
            stop()
            return
        }
        val hostname = prefs.tailnetHostname.ifBlank { defaultHostname(prefs.deviceName) }
        start(ctx, hostname, prefs.tailnetAuthKey)
    }
}
