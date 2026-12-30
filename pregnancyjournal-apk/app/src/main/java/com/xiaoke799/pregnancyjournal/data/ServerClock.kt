package com.xiaoke799.pregnancyjournal.data

import org.json.JSONObject

/**
 * 把「设备墙钟」换算成「NAS 墙钟」（第 143 轮）。
 *
 * 【为什么需要】会话的 `start_time` / `end_time` 是**不带时区的墙钟字符串**（`HH:MM:SS`）：
 *   · 在线路径由服务端 `new Date().toTimeString()` 写 ⇒ NAS 本机时区；
 *   · 离线路径由客户端没网时自己写，只能拿到设备时区。
 * 设备是 GMT（模拟器默认值）、NAS 是 UTC+8 时，两者整整差 8 小时。实测（NAS 库）：
 * 同一天的胎动会话，在线建的那条 `start_time = 10:44:30`（`created_at` 02:44:30 UTC），
 * 离线补传的那条 `start_time = 01:48:55` 而明细 `timestamp = 01:48:57Z` —— 同一次计数，
 * 网页端一个显示上午一个显示凌晨。跨零点时 `session_date` 还会落到前一天。
 *
 * 【办法】从 `/sync/state` 的 `local_time`（NAS 本机墙钟）减去收到那一刻的设备墙钟，
 * 得到偏移量存进本机 meta；之后离线写时间、写日期一律「设备时刻 + 偏移」再格式化，
 * 得到的字符串就是 NAS 会认的那个墙钟。
 *
 * 【为什么不直接用 `server_time`】那是 SQLite `datetime('now')`，是 **UTC**；
 * 而 `start_time` 用的是 Node 的本地墙钟 —— 同一份响应里两个钟，差一个时区。
 * 客户端要的是后者，所以服务端专门补了 `local_time` 字段。
 *
 * 【口径边界】用设备时钟走字快慢来推进偏移：设备时间不准时，偏移只保证「收到响应那一刻
 * 两个钟对齐」，之后靠设备自己的走时。这与在线路径「以 NAS 为准」仍有微小误差，
 * 但不会出现整小时的错位（那才是真正会被用户看到的错误）。
 */
object ServerClock {

    const val META_OFFSET = "clock_offset_ms"
    /** 设备时钟与 NAS 真实时刻（UTC 纪元）的偏差，与时区无关；签名 ts 用它修正（第 245 轮） */
    const val META_SKEW = "clock_skew_ms"
    /**
     * 第 282 轮：`META_SKEW` / `META_OFFSET` 都是「上次校出来的值」，本身没有时间戳 —— 设置页只写
     * 「偏差 +0.3 秒」时，用户看不出这是刚刚校的，还是三天前离线时留下的旧值（旧值正是最该怀疑的那一种）。
     * 这里把「最后一次对上 NAS 时钟的设备时刻」记账，两条校准路径（`Date` 头 / `local_time`）都写它。
     */
    const val META_CHECK_AT = "clock_check_at_ms"

    /**
     * 签名容忍窗口（±5 分钟，服务端 `X-PJ-Ts` 的口径）。第 402 轮（孪生）：这个数原来在
     * `SyncEngine.calibrateBeforePushIfStale` 里是一个私有常量，设置页只写「偏差 −0.7 秒，
     * 上次对时 07:58」—— 用户看不出这个偏移是不是**已经过期**（离上次对时超过 5 分钟，
     * 下一趟推送就会先对时）。同一个数两处用，放到这里当唯一真源，页面与推前对时共用。
     */
    const val SIGN_WINDOW_MS = 5L * 60_000

    /**
     * 校准那一刻**设备自己的时区偏移**（`yyyy` 年这一刻的 tz offset，毫秒）。
     *
     * 【为什么还要存它（第 186 轮）】[META_OFFSET] 是「NAS 墙钟 − 设备墙钟」，它把**两件事**
     * 混在一个数里：两边时区差 + 两边钟走字差。设备不改时区时没问题；一旦用户出差 / 系统自动
     * 切了夏令时，设备墙钟整体平移 Δ，这个偏移就跟着过期，而 App 离线时**没有任何校准机会**
     * （校准要 `/sync/pull` 或 `/sync/state` 的 `local_time`）。实测：设备 GMT、偏移 +8h 校准好，
     * 关网后把时区改成 JST（+9），重开 App —— 宫缩手动补记默认填 **12:44:38**，而 NAS 才 03:44，
     * 差整整 9 小时；用户点「确定」就把这个值写进 `start_time`，同步后网页端看到上午的宫缩。
     * 存下「校准时设备时区是多少」，就能在离线时按 Δ 自行修正：NAS 墙钟不该因为手机搬了家而变。
     *
     * 口径：只记**数值**（毫秒偏移），不记 zone id —— 我们要的就是平移量，`Asia/Tokyo` 与
     * `GMT+9` 对墙钟是同一件事。±24 小时外的变化视为离谱（乱改系统时间），只记账不修正。
     */
    const val META_DEV_ZONE = "clock_dev_zone_ms"

    /** 进程内记住上次看到的设备时区，避免每次读偏移都去查一次 meta */
    @Volatile
    private var seenDevZone: Long? = null

    /**
     * 冷启动时装进来的本机库（第 187 轮）：[peek] 的慢路径（时区真的变了）要靠它才能改写偏移。
     */
    @Volatile
    private var installed: SyncStore? = null

    /** 上一次算出来的偏移（进程内缓存，[peek] 读它就不必每次查库） */
    @Volatile
    private var cachedOffsetMs: Long? = null

    /**
     * 「纯时钟偏差」的缓存：设备时间与 NAS 真实时刻（**UTC 纪元**）之差（第 245 轮）。
     *
     * 【为什么必须和 [cachedOffsetMs] 分开】两者语义不同：
     * · [META_OFFSET] 是「NAS 墙钟 − 设备纪元」，里头**混进了时区差**（手机 GMT、NAS 东八区时它约 +8 小时），
     *   用来把设备时间换算成 NAS 墙钟给界面显示；
     * · [META_SKEW] 是「服务端纪元 − 设备纪元」，与时区无关，只反映设备时钟快慢，
     *   用来修签名里的 `X-PJ-Ts`。
     * 混用一个字段的后果：手机时区与 NAS 不同时，要么签名 ts 平白多出 8 小时（全部 401），
     * 要么把显示用的墙钟偏移写成 0（界面上的日期时间全错）。本轮实测就是这样撞出来的。
     */
    private var cachedSkewMs: Long? = null

    private fun devZoneNow(): Long =
        java.util.TimeZone.getDefault().getOffset(System.currentTimeMillis()).toLong()

    /**
     * 设备时区变了就按差值挪偏移（离线也生效）。
     *
     * 偏移 = NAS 墙钟 − 设备墙钟；设备时区 +Δ ⇒ 设备墙钟 +Δ ⇒ 偏移要 −Δ 才能让 NAS 墙钟不动。
     * 没校准过（meta 里没有 [META_OFFSET]）时只记下当前时区，不动偏移 —— 那时偏移本来就是 0，
     * 没有「基准」可挪，等第一次校准再说。
     */
    private fun followDeviceZone(store: SyncStore, offset: Long): Long {
        val cur = devZoneNow()
        val seen = seenDevZone ?: store.meta(META_DEV_ZONE)?.toLongOrNull()
        if (seen == null) {
            store.setMeta(META_DEV_ZONE, cur.toString())
            seenDevZone = cur
            return offset
        }
        if (seen == cur) {
            seenDevZone = cur
            return offset
        }
        val delta = cur - seen
        val sane = delta in -86_400_000L..86_400_000L
        val calibrated = store.meta(META_OFFSET) != null
        var out = offset
        if (sane && calibrated) {
            out = offset - delta
            store.setMeta(META_OFFSET, out.toString())
        }
        store.setMeta(META_DEV_ZONE, cur.toString())
        seenDevZone = cur
        return out
    }

    /** 最近一次校准出来的偏移（NAS 墙钟 − 设备墙钟），没校准过就是 0 */
    fun offset(store: SyncStore): Long {
        var v = cachedOffsetMs ?: store.meta(META_OFFSET)?.toLongOrNull() ?: 0L
        // 第 186 轮：每次读偏移顺手核对设备时区（换时区后离线也立刻跟上）。
        // 计时页 / 胎动页进页面本来就会读一次偏移，等于「进页面即自检」。
        v = followDeviceZone(store, v)
        cachedOffsetMs = v
        // 顺手把同一份偏移交给 [Dates]：「今天是哪天」也按 NAS 的墙钟算（第 183 轮）。
        // 两处若各读各的，零点前后就会出现「孕周按设备日期、会话按 NAS 日期」的半错位。
        Dates.nasOffsetMs = v
        return v
    }

    /**
     * 装一次本机库，让 [peek] 能在「设备时区真的变了」时自己把偏移修回来（第 187 轮）。
     * 由 `AppContainer` 冷启动时调用（顺带做第一次校准值回填）。
     */
    fun install(store: SyncStore) {
        installed = store
        offset(store)
    }

    /**
     * 读「此刻的偏移」——**热路径专用**，通常不查库。
     *
     * 【为什么需要（第 187 轮）】[offset] 每次都要查 meta、必要时改写 meta；界面里
     * 「现在几点」「今天是哪天」这种一秒可能算几十次的地方不能这么干。但只用一份
     * 进程内快照又有另一个漏洞：页面进来时读一次偏移存成 state（`ContractionScreen.offsetMs`
     * / `FetalScreen.offsetMs`），之后设备时区变了（出差、系统自动切夏令时），
     * **写进 outbox 的时间走 [hms] 用了新偏移，屏幕上那几行还用旧偏移**：
     * 实测（设备 JST + 页面先开着）同一屏左边写 `13:44:25 ~ 13:44:29`、outbox 里是
     * `04:44:25`，NAS 真值也是 `04:44:25` —— 同一次宫缩在同一个屏幕上两套钟，差 9 小时。
     *
     * 这里每次只做一件极便宜的事：比一下 `TimeZone.getDefault()` 的偏移有没有变
     * （纯内存计算，不碰 SQLite）。变了才走 [offset] 的慢路径（改写 meta、刷新缓存）；
     * 没变就用缓存。于是「页面每秒读一次」既不会形成 IO，也不会停在旧值上。
     */
    fun peek(): Long {
        val st = installed
        val seen = seenDevZone
        if (st != null && seen != null && devZoneNow() != seen) return offset(st)
        return cachedOffsetMs ?: if (st != null) offset(st) else Dates.nasOffsetMs
    }

    /**
     * 用一个「NAS 本机墙钟」时间串校准偏移。
     *
     * 传进来的必须是 `yyyy-MM-dd HH:mm:ss` 的**本地墙钟**（`/sync/state` 的 `local_time`），
     * 不能是 `server_time`（那是 UTC）。识不出来就原样返回、不动已有偏移。
     */
    fun calibrate(store: SyncStore, localTime: String?): Boolean {
        val serverWall = Dates.parseServerTs(localTime) ?: return false
        val diff = serverWall - System.currentTimeMillis()
        // 超过一天说明对方给的压根不是墙钟（或设备时间离谱），宁可不校准也别把时间写歪
        if (diff > 24L * 3600 * 1000 || diff < -24L * 3600 * 1000) return false
        store.setMeta(META_OFFSET, diff.toString())
        // 第 282 轮：这条路径每次 /sync/state 都会走，所以「上次对时」在正常同步后总是新鲜的
        store.setMeta(META_CHECK_AT, System.currentTimeMillis().toString())
        // 校准值是和「此刻这个时区」绑定的，一起记下来（第 186 轮）
        val cur = devZoneNow()
        store.setMeta(META_DEV_ZONE, cur.toString())
        seenDevZone = cur
        cachedOffsetMs = diff
        Dates.nasOffsetMs = diff
        return true
    }

    /** 校准用的便捷入口：直接把 `/sync/state` 的响应丢进来 */
    fun calibrateFromState(store: SyncStore, state: JSONObject?): Boolean {
        if (state == null) return false
        val local = state.optString("local_time")
        if (local.isBlank()) return false
        return calibrate(store, local)
    }

    /**
     * 用 HTTP 响应的 `Date` 头校准**时钟偏差**（第 245 轮）。
     *
     * 【要解决的事】签名串里的 `X-PJ-Ts` 服务端只容忍 ±5 分钟，手机时间偏了（用户手动改过、
     * 很久没联网对时、模拟器从快照恢复）就一路 401；而以前 401 一律被当成「令牌失效」把人
     * 踢回配对页 —— 重新配对也修不好时间。`Date` 头在**每个**响应上都有（包括那个 401 本身），
     * 拿它校正是「自己给自己治病」：校完 ts 就新了，重试一次即通过。
     *
     * 【只写 [META_SKEW]，不碰 [META_OFFSET]】`Date` 头是 UTC 纪元，解出来只能得到
     * 「设备时钟快慢」；NAS 墙钟还含时区信息（`/sync/state` 的 `local_time` 那条路径才给得出）。
     * 写进墙钟偏移会把显示用的时区差抹掉（手机 GMT + NAS 东八区时会把 +8h 写成 0）。
     *
     * [receivedAtMs] 是收到响应那一刻的设备时刻：`Date` 只有秒精度，减法基准越靠近收到时刻越准。
     */
    fun calibrateFromEpoch(store: SyncStore, serverEpochMs: Long, receivedAtMs: Long = System.currentTimeMillis()): Boolean {
        if (serverEpochMs <= 0L) return false
        val skew = serverEpochMs - receivedAtMs
        // 超过一天说明这不是墙钟（或设备时间离谱），宁可不校准也别把时间写歪
        if (skew > 24L * 3600 * 1000 || skew < -24L * 3600 * 1000) return false
        // `Date` 头只到秒，稳定值本身有 ±1s 抖动：差 1.5 秒以内就不写库，免得每次响应都写一次 meta
        val current = cachedSkewMs ?: store.meta(META_SKEW)?.toLongOrNull()
        if (current != null && kotlin.math.abs(current - skew) < 1_500L) return false
        store.setMeta(META_SKEW, skew.toString())
        store.setMeta(META_CHECK_AT, receivedAtMs.toString())
        cachedSkewMs = skew
        android.util.Log.i("PjClock", "按响应 Date 头校准时钟偏差 ${skew}ms（签名 ts 从此按 NAS 时刻算）")
        return true
    }

    /** 签名用的「设备时刻 → NAS 时刻」修正量（第 245 轮）。没校准过就是 0。 */
    fun skewMs(store: SyncStore): Long = cachedSkewMs ?: store.meta(META_SKEW)?.toLongOrNull() ?: 0L

    /** 第 282 轮：最后一次对上 NAS 时钟的设备时刻（0 = 从没校过，此时 [skewMs] 只可能是初值 0） */
    fun checkAtMs(store: SyncStore): Long = store.meta(META_CHECK_AT)?.toLongOrNull() ?: 0L

    /**
     * 用「服务端刚给的一个 `HH:MM:SS`」校准偏移（进页面就地校准，零额外请求）。
     *
     * 建会话的响应里有 `start_time`（NAS 本机墙钟，就是刚刚那一刻），拿它和设备的墙钟
     * 相差多少即可。只差秒级、没有日期，所以按「同一天」归一（超出 ±12 小时视为跨零点）。
     * 精度差 1 秒以内，对「会话时间显示」足够；拿到 `/sync/state` 会被精确值覆盖。
     */
    fun calibrateFromHms(store: SyncStore, hms: String?) {
        if (hms.isNullOrBlank()) return
        val parts = hms.trim().split(":")
        if (parts.size < 2) return
        val sec = (parts[0].toIntOrNull() ?: return) * 3600 +
            (parts[1].toIntOrNull() ?: return) * 60 +
            (parts.getOrNull(2)?.toIntOrNull() ?: 0)
        val cal = java.util.Calendar.getInstance().apply { timeInMillis = System.currentTimeMillis() }
        val nowSec = cal.get(java.util.Calendar.HOUR_OF_DAY) * 3600 +
            cal.get(java.util.Calendar.MINUTE) * 60 + cal.get(java.util.Calendar.SECOND)
        var diff = sec - nowSec
        if (diff > 43_200) diff -= 86_400
        if (diff < -43_200) diff += 86_400
        store.setMeta(META_OFFSET, (diff * 1000L).toString())
        // 同样把「此刻设备时区」记下来（第 186 轮），否则下一次时区变化比对的是旧时区
        val cur = devZoneNow()
        store.setMeta(META_DEV_ZONE, cur.toString())
        seenDevZone = cur
        cachedOffsetMs = diff * 1000L
        Dates.nasOffsetMs = diff * 1000L
    }

    /** 此刻的 NAS 墙钟（毫秒，可直接喂给 [Dates.hms]） */
    fun nasNowMs(store: SyncStore): Long = System.currentTimeMillis() + offset(store)

    /** 设备时刻 → NAS 墙钟 `HH:MM:SS`（离线写会话 / 明细时间用这个） */
    fun hms(store: SyncStore, deviceMs: Long): String = Dates.hms(deviceMs + offset(store))

    /** 设备时刻 → NAS 墙钟的日期 `yyyy-MM-dd`（离线会话的 `session_date` 用这个） */
    fun dateStr(store: SyncStore, deviceMs: Long = System.currentTimeMillis()): String =
        Dates.dateOf(deviceMs + offset(store))
}
