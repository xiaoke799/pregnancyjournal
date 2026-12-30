package com.xiaoke799.pregnancyjournal.net

import com.xiaoke799.pregnancyjournal.data.Prefs
import java.net.URI

/**
 * 「先试局域网，不行再走组网」。
 *
 * 为什么不能只存一个地址：在家连 Wi-Fi 时走 192.168.x 又快又不依赖组网，出门才需要 100.x；
 * 只存一个的话，用户在家用组网地址配对，回家也一直绕组网（延迟高、还费流量）。
 *
 * 服务端在配对响应里给了 `server.lan` / `server.tailnet`（`services/lan-info.js`），
 * 这里只负责排序和冷却：
 *   · 局域网优先时，候选顺序是 [局域网, 组网]；
 *   · 局域网刚连不上，60 秒内直接跳过它 —— 否则在外面每条请求都要先等一次 3 秒超时；
 *   · 网络一变（切 Wi-Fi / 开数据），冷却立刻清掉，回家后第一条请求就会重新试局域网。
 *
 * 哪条算「局域网」按**它存在哪个槽位**算，而不是按 IP 段：组网也可能拿到私有网段地址
 * （比如出口做 NAT 的部署），按槽位判断才不会把两条都叫局域网。
 */
object Endpoints {

    private const val LAN_COOLDOWN_MS = 60_000L

    /** 地址清单多久去服务端刷一次（IP 会变：DHCP 续租、换路由器、出差回来） */
    private const val REFRESH_MS = 6 * 60 * 60 * 1000L

    /** 地址 → 冷却到期时间。只记"这条地址"不通，不连坐整类 */
    private val downUntil = java.util.concurrent.ConcurrentHashMap<String, Long>()

    /**
     * 现在这条网是不是"可能直连 NAS 局域网"的那种（Wi-Fi / 以太网）。
     *
     * 为什么光有 preferLan 不够：在 4G/5G 上 192.168.x 这条根本没法路由，
     * 出门后每条请求都先撞一次 3 秒超时再换组网 —— 用户能明显感到"在外面打开很慢"。
     * 蜂窝数据下直接把局域网排到最后（不是删掉：只配了局域网地址的用户不至于彻底连不上）。
     *
     * 默认 true（未知就当在家），宁可多试一次，也不要在家里莫名走组网。
     */
    @Volatile
    private var lanLikely = true

    /**
     * 同一个状态的可订阅版本：设置页要显示「现在这条网」，网络一换就得跟着变。
     * 只靠 Compose 的 recomposition 是等不到的 —— 切 Wi-Fi 不会触发任何点击。
     */
    private val _lanLikely = kotlinx.coroutines.flow.MutableStateFlow(true)
    val lanLikelyFlow: kotlinx.coroutines.flow.StateFlow<Boolean> = _lanLikely

    /** 当前是否处于"局域网优先"的链路（供界面显示一句话说明） */
    fun isLanLikely(): Boolean = lanLikely

    /** 网络切换后调用：允许下一次请求重新试局域网 */
    fun reset() {
        downUntil.clear()
    }

    /**
     * 系统告知当前的默认网络类型（`AppContainer` 的 NetworkCallback 调用）。
     *
     * 只在"切到可能有局域网的链路"时清冷却：从蜂窝回到 Wi-Fi 要立刻重试局域网，
     * 反过来（在家出门）留着冷却更好，能省掉一次注定失败的 3 秒等待。
     */
    fun onTransport(localLink: Boolean) {
        if (localLink && !lanLikely) {
            downUntil.clear()
            android.util.Log.i("PjApi", "回到 Wi-Fi/以太网，下次请求优先试局域网")
        } else if (!localLink && lanLikely) {
            android.util.Log.i("PjApi", "当前走蜂窝数据，局域网排到最后（先试组网）")
        }
        lanLikely = localLink
        _lanLikely.value = localLink
    }

    /**
     * 要不要去服务端问一次"现在能连哪些地址"。
     *
     * 两个触发条件：① 还不知道局域网地址（以前只用组网地址配对过，或装的是老版本）；
     * ② 距上次刷新超过 6 小时（家里换了 IP，不刷就一直在连旧地址）。
     */
    fun needsRefresh(prefs: Prefs): Boolean {
        if (!prefs.isPaired) return false
        if (prefs.lanBase.isBlank()) return true
        val age = System.currentTimeMillis() - prefs.endpointsAt
        return age < 0 || age > REFRESH_MS
    }

    /**
     * 把 `/sync/state` 里的 `endpoints` 收进本地。
     *
     * 「默认走局域网」真正落地的一步：服务端给的 `lan` 已按"和这次请求同网段优先"排过序
     * （`services/lan-info.js` 的 `orderForSource`），第一条就是手机此刻能连上的那条。
     * 以前只在配对响应里拿一次，于是「用组网地址配对 ⇒ 之后永远走组网」——
     * 家里 Wi-Fi 明明更快也绕一圈。
     *
     * @return 是否学到了新的局域网地址
     */
    fun absorb(prefs: Prefs, state: org.json.JSONObject): Boolean {
        val ep = state.optJSONObject("endpoints") ?: return false
        fun listOf(name: String): List<String> {
            val arr = ep.optJSONArray(name) ?: return emptyList()
            return (0 until arr.length())
                .map { arr.optString(it).trim().trimEnd('/') }
                .filter { it.isNotBlank() }
        }
        val newLan = listOf("lan").firstOrNull().orEmpty()
        val newRemote = listOf("tailnet").firstOrNull().orEmpty()

        var learned = false
        // 先把"只可能经组网到达"的地址归到组网槽位：NAS 只有组网可达时，服务端也会把 100.x
        // 报在 `lan` 里；放进局域网槽位就等于每条请求都先撞一次注定失败的超时。
        if (newRemote.isNotBlank() && newRemote != prefs.tailnetBase.trim().trimEnd('/')) {
            prefs.tailnetBase = newRemote
            // 学到新的组网地址：顺手把 tsnet 每 30 秒一次的自检目标换过去（节点没起时 no-op）。
            // 以前只在 Tailnet.start 那一刻读一次 prefs，之后学到新地址 Go 侧还探旧地址（P3-108）。
            Tailnet.refreshProbe(prefs)
        }
        if (newLan.isNotBlank() && isTailnet(newLan)) {
            if (newLan != prefs.tailnetBase.trim().trimEnd('/')) {
                prefs.tailnetBase = newLan
                Tailnet.refreshProbe(prefs)
            }
            if (prefs.lanBase.isNotBlank() && isTailnet(prefs.lanBase.trim().trimEnd('/'))) {
                prefs.lanBase = ""
                learned = true
            }
        } else if (newLan.isNotBlank() && newLan != prefs.lanBase.trim().trimEnd('/')) {
            prefs.lanBase = newLan
            learned = true
            // 新地址刚知道，别让"上次这条地址不通"的冷却把它挡在外面
            downUntil.remove(newLan)
        }
        prefs.endpointsAt = System.currentTimeMillis()
        return learned
    }

    /** 目标地址是不是组网段（100.64/10 或 *.ts.net）—— 只用来给「配对时填的地址」归类 */
    fun isTailnet(base: String): Boolean {
        val host = hostOf(base) ?: return false
        return Tailnet.isTailnetHost(host)
    }

    /**
     * 按偏好排好序的候选地址（已去重）。
     * 空列表说明还没配对 / 地址全空。
     */
    fun candidates(prefs: Prefs): List<String> {
        val lan = ArrayList<String>(2)
        val remote = ArrayList<String>(2)

        fun put(list: ArrayList<String>, raw: String) {
            val base = raw.trim().trimEnd('/')
            if (base.isBlank()) return
            if (lan.contains(base) || remote.contains(base)) return
            list += base
        }

        put(lan, prefs.lanBase)
        put(remote, prefs.tailnetBase)
        // 配对时手填的那条：已经出现在某个槽位就不重复；否则按形态归类
        val manual = prefs.baseUrl.trim().trimEnd('/')
        if (manual.isNotBlank() && !lan.contains(manual) && !remote.contains(manual)) {
            if (isTailnet(manual)) put(remote, manual) else put(lan, manual)
        }

        // preferLan 是用户的选择，lanLikely 是现在的网络能不能走到局域网。
        // 两个都成立才把局域网放前面：在蜂窝上固执地先试 192.168.x 只会白等。
        val lanFirst = prefs.preferLan && lanLikely
        val head = if (lanFirst) lan else remote
        val tail = if (lanFirst) remote else lan

        // 按"这条地址最近是不是连不上"分两组：能连的排前面，冷却中的排后面。
        // 为什么按地址而不是按"局域网"整类：一台 NAS 可能报回好几个内网地址
        // （多网卡、家里两个网段、甚至一条虚拟网卡漏进来），只有其中一条真能连。
        // 整类冷却会连同能连的那条一起被压后，于是每条请求都要先白等一次超时。
        val now = System.currentTimeMillis()
        val rawOrdered = head + tail
        // 蜂窝上（lanLikely=false）私有局域网地址根本不可达：直接不放进候选，而不是「排到最后」。
        // P3-93 真机实测（M2011K2C，Wi-Fi → 蜂窝）：候选 [组网, 局域网] ⇒ 组网因为「还有下一条」
        // 建连只等 3 秒，正好撞在 tsnet 切网重建 DERP/WireGuard 握手的窗口上必超时；接着给不可达的
        // 192.168.x 吃满 8 秒（它是最后一条）—— 整轮白等 11 秒，切网到首个成功轮次要 12–14 秒。
        // 拿掉局域网后只剩 [组网]，单候选的建连超时是 8 秒（ApiClient.callRaw 的 hasNext=false）。
        // 真机复测（2026-12-23 14:03–14:10，3 轮）切网→首个 err=null 轮次 9.31/9.62/9.65/9.38 秒，
        // 其中组网单次建连 7802–7875ms，紧贴 8 秒上限（tsnet 侧 netcheck 2.3s + DERP 重连 4.1s +
        // wg 握手 3s，见 P3-93 证据）；再往下要 ApiClient 侧给单候选组网更长的建连超时。
        // 只配了局域网、没有任何组网候选时保持原样，别把唯一候选也拿掉。
        val ordered = if (!lanLikely) {
            val withoutPrivateLan = rawOrdered.filterNot { isPrivateLanBase(it) }
            if (withoutPrivateLan.isNotEmpty()) withoutPrivateLan else rawOrdered
        } else {
            rawOrdered
        }
        val (up, down) = ordered.partition { (downUntil[it] ?: 0L) <= now }
        return up + down
    }

    /** 只在家里 Wi-Fi 上才可能到达的私有地址（RFC1918 / link-local / loopback / .local） */
    private fun isPrivateLanBase(base: String): Boolean {
        val host = hostOf(base)?.lowercase()?.trim('[', ']') ?: return false
        if (host == "localhost" || host.endsWith(".local") || host.endsWith(".lan")) return true
        if (host.contains(':')) {
            return host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")
        }
        val p = host.split('.')
        if (p.size != 4) return false
        val a = p[0].toIntOrNull() ?: return false
        val b = p[1].toIntOrNull() ?: return false
        return when (a) {
            10 -> true
            127 -> true
            169 -> b == 254
            172 -> b in 16..31
            192 -> b == 168
            else -> false
        }
    }

    /** 这条地址连不上：冷却一分钟，期间排到最后（不是永远拉黑，网络会变） */
    fun markUnreachable(base: String) {
        val b = base.trim().trimEnd('/')
        if (b.isBlank()) return
        downUntil[b] = System.currentTimeMillis() + LAN_COOLDOWN_MS
    }

    /** 当前该优先试的那条 */
    fun primary(prefs: Prefs): String =
        candidates(prefs).firstOrNull() ?: prefs.baseUrl.trimEnd('/')

    /** 这条线路通了：记下来给界面显示，并清掉它的冷却 */
    fun markSuccess(prefs: Prefs, fullUrl: String) {
        val base = fullUrl.substringBefore("/api/v1").trimEnd('/')
        if (base.isBlank()) return
        downUntil.remove(base)
        val changed = prefs.lastGoodBase != base
        prefs.lastGoodBase = base
        // 真连上的那条局域网地址，就是本地该优先用的那条。
        // 服务端报的第一条不一定通（多网卡 / 漏进来的虚拟网卡），
        // 这里把"实际通了的那条"记下来，下次不必再先白等一次超时。
        if (describe(prefs, base) == "局域网" && base != prefs.lanBase.trim().trimEnd('/')) {
            prefs.lanBase = base
            prefs.endpointsAt = System.currentTimeMillis()
        }
        if (changed) android.util.Log.i("PjApi", "线路切换 → ${describe(prefs, base)} $base")
    }

    /** 界面上的线路名：先看它在哪个槽位，再看地址形态 */
    fun describe(prefs: Prefs, base: String): String {
        val b = base.trim().trimEnd('/')
        if (b.isBlank()) return "—"
        // 地址形态优先：100.64/10 与 *.ts.net 只可能经组网到达，落在「局域网」槽位也是组网。
        // 反过来（组网槽位里是 192.168.x，出口做 NAT 的部署）仍按槽位判，不然两条会都叫局域网。
        if (isTailnet(b)) return "组网"
        if (b == prefs.tailnetBase.trim().trimEnd('/')) return "组网"
        if (b == prefs.lanBase.trim().trimEnd('/')) return "局域网"
        return "局域网"
    }

    /** 这条地址是不是"只可能经组网到达"（100.64/10 或 *.ts.net） */
    fun isRemoteAddress(base: String): Boolean = isTailnet(base)

    /**
     * 配对时判断：这条地址用明文 HTTP 直连，目标是不是"不出本机/内网/组网"的范围。
     *
     * 平台限制：Android 的 networkSecurityConfig 只能按域名精确/子域匹配，不支持 CIDR 网段，
     * 没法在 XML 层把明文限定到私网段；私网/组网的归属判定只能放在代码里。
     *
     * 口径：
     *  · 私网/回环/链路本地（RFC1918、127/8、169.254/16、fe80:/fc:/fd:、localhost/.local/.lan）→ 安全；
     *  · 组网段（100.64/10、*.ts.net）→ 安全；
     *  · 域名（非 IP 字面量）与 IPv6 字面量 → 保守放行：自用 NAS 域名 / 家宽 IPv6 归属无法在本机
     *    判定公私网，不在配对页误杀；
     *  · 公网 IPv4 字面量（既不在私网也不在组网段）→ 不安全：明文 HTTP 会把令牌/签名密钥与
     *    孕产数据在公网链路明文暴露，配对页应拦下并提示走 HTTPS。
     */
    fun isCleartextSafeTarget(base: String): Boolean {
        if (isPrivateLanBase(base)) return true
        if (isTailnet(base)) return true
        val host = hostOf(base)?.lowercase()?.trim('[', ']') ?: return true
        if (host.contains(':')) return true // IPv6：保守放行
        val parts = host.split('.')
        if (parts.size != 4) return true     // 域名：保守放行
        parts[0].toIntOrNull() ?: return true
        parts[1].toIntOrNull() ?: return true
        // 走到这里是公网 IPv4 字面量：既不在私网/回环/链路本地，也不在组网段
        return false
    }

    private fun hostOf(base: String): String? = try {
        URI(base).host?.takeIf { it.isNotBlank() }
    } catch (e: Exception) {
        null
    }
}
