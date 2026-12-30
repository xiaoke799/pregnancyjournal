package com.xiaoke799.pregnancyjournal.net

/**
 * 第 259 轮：把「一次失败」翻成用户能据此行动的几档。
 *
 * 为什么必须分：以前各页面只有一句「网络或服务暂时不可用」，把三件完全不同的事说成了一句——
 *   · 手机没网 / NAS 不在线：**等**，数据不会丢，连上就自动补；
 *   · NAS 那边 5xx（服务重启、磁盘忙）：**等一会儿点重试**；
 *   · 4xx（档案不存在、参数不合法、扩展名不对）：再等也不会好，得看 message 去改；
 *   · 401 签名/时钟：已经自动校准，点一次重试就行；
 *   · 401 令牌失效：只能重新配对。
 * 用户没法从同一句文案里判断该做哪件事，于是要么白等、要么白删数据。
 */
enum class FailKind {
    /** 连不上：DNS/拒绝连接/无路由/读写超时 */
    Offline,

    /** NAS 侧 5xx、429 限流、以及服务端标记 retryable 的「暂时写不进去」 */
    ServerDown,

    /** 4xx：请求本身被拒，重试无用 */
    Rejected,

    /** 401/403 且不是签名问题 —— 令牌失效，得重新配对 */
    Auth,

    /** 401 签名/时钟偏差（ApiClient 已用响应 Date 头校准过） */
    Signature,

    /**
     * NAS 端 HTTPS 的证书问题：自签证书指纹变了 / 证书过期 / 链不合法。
     * 长得像「连不上」（httpCode 恒 0），但重试与换网都不会好 —— 得去设置页清除证书信任，
     * 或者上 NAS 看证书到底换没换（中间人也会长成这样，所以文案必须提「如果不是你换的」）。
     */
    Tls,

    Unknown,
}

fun Throwable.failKind(): FailKind = when (this) {
    is java.net.UnknownHostException,
    is java.net.ConnectException,
    is java.net.NoRouteToHostException,
    is java.net.SocketTimeoutException,
    -> FailKind.Offline

    is UploadCancelledException -> FailKind.Rejected

    is ApiException -> when {
        tlsFail -> FailKind.Tls
        sigFail -> FailKind.Signature
        // httpCode == 0 = 一个响应都没拿到（两条线路都连不上）。第 259 轮真跑发现：
        // 它原来被归进 ServerDown，于是飞行模式下页面写「NAS 那边暂时不可用」——
        // 而用户该做的是打开网络，不是等 NAS 重启。isRetryableTransport() 认它「可重试」是对的，
        // 但「谁的问题」必须算网络这一侧。
        httpCode == 0 -> FailKind.Offline
        httpCode == 401 || httpCode == 403 -> FailKind.Auth
        httpCode >= 500 || httpCode == 429 || retryable -> FailKind.ServerDown
        httpCode in 400..499 -> FailKind.Rejected
        else -> FailKind.Unknown
    }

    is java.io.IOException -> FailKind.Offline
    else -> FailKind.Unknown
}

/**
 * 给页面用的那一句话。`subject` 是「读什么失败了」，拼进句子里让人知道是哪一块没读到。
 * 4xx 尽量把服务端的中文 message 带出来（服务端已固定中文文案，不用再翻一遍）。
 */
fun Throwable.failHint(subject: String = "数据"): String = when (failKind()) {
    // 第 454 轮（L-768 收口）：`message` 里只有「NAS 连上了但…」那两句（TCP 已握上手之后才失败）
    // 才配上屏；网络侧那几句（地址都不通 / 超时 / 解析失败）一律回落到下面这句分档话。
    // 以前这里恒返回下面这句，把 R387 专门拆出来的「连上了但一直没回包」也说成「手机没网」（L-684 那一类）。
    FailKind.Offline ->
        message.nasSideOfflineReason()
            ?: "连不上 NAS（手机没网，或设备不在线）—— ${subject}没丢，联网后会自动补上"

    FailKind.ServerDown ->
        "NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试"

    FailKind.Rejected -> {
        // 第 411 轮（L-709）：这里原来把服务端 message **原样**透出、没有长度上限，
        // 一句 150 字的原因能把首页看板撑成三行；统一到 `usableAsServerReason`。
        message.usableAsServerReason()
            ?: "${subject}被服务端拒绝了 —— ${reasonMissingText()}"
    }

    FailKind.Auth -> "这台设备的配对已失效，请到设置页重新配对"

    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，点重试再来一次"

    // 证书问题＝带 TLS 的那条 message 本身已经写清「上次/现在指纹 + 怎么办」，原样透出更好用
    FailKind.Tls -> message?.takeIf { it.isNotBlank() }
        ?: "NAS 的 HTTPS 证书校验没通过 —— 到设置页「连接」卡清除证书信任后重新配对"

    FailKind.Unknown -> message?.takeIf { it.isNotBlank() } ?: "${subject}读取失败，请重试"
}

/**
 * 页面只拿得到档位（`SyncStatus.failKind`）、拿不到原始异常时用这一条。
 * `detail` 是服务端给的那句 message（4xx 才有意义）。
 */
fun failHintOf(kind: FailKind?, subject: String = "数据", detail: String? = null): String = when (kind) {
    // 第 451 轮之前的老账：这里给 detail 开了「原样上屏」的口子，本意是 R306 那次
    // 「页面想补一句这份数字是从哪儿来的」；但 httpCode==0 时 detail **只可能是客户端自造**，
    // 于是 R452 飞行档实测被 `mapIoError` 的「确认端口（7801）和网页端手机客户端通道」
    // 顶掉了分档句（L-768）。第 454 轮收口：只有 NAS 侧那两句（`nasSideOfflineReason`）能上屏，
    // 其余一律回落到分档句 —— detail 的「能不能上屏」仍然只过 `usableAsServerReason()` 这一道闸（L-709）。
    FailKind.Offline ->
        detail.nasSideOfflineReason()
            ?: "连不上 NAS（手机没网，或设备不在线）—— ${subject}没丢，联网后会自动补上"

    FailKind.ServerDown ->
        "NAS 那边暂时不可用（服务重启或磁盘忙）—— 稍等一下再点重试"

    FailKind.Rejected ->
        detail.usableAsServerReason() ?: "${subject}被服务端拒绝了，再重试也不会变，请到网页端看一眼"

    FailKind.Auth -> "这台设备的配对已失效，请到设置页重新配对"

    FailKind.Signature -> "手机时间与 NAS 偏差太大，已自动校准，点重试再来一次"

    FailKind.Tls ->
        detail.usableAsServerReason()
            ?: "NAS 的 HTTPS 证书校验没通过 —— 到设置页「连接」卡清除证书信任后重新配对"

    // 没档位（老状态 / 还没失败过）：保留中性说法，但主语要能换 —— 第 280 轮相册页用同一行模板，
    // 写死「这不代表你没建档」会让人以为孕期档案丢了（那里失败的其实是照片列表）。
    else -> detail.usableAsServerReason() ?: "网络或服务暂时不可用 —— ${subject}没丢，检查网络后重试"
}

/**
 * 第 396 轮（CS-44 规则 2 的收尾）：**原句与指引并用时的去重规则**。
 *
 * 页首/页内失败条要「异常原句 + 一句该怎么做」。但两类情况下指引是多余或自相矛盾的：
 *   · `Offline`：`mapIoError` 已经按「没握上手 / 握上手没回包 / 中途断了」分了三句，
 *     再补一句「连不上 NAS（手机没网）」就会把「连上了没回包」说回成「没网」——正是 L-684 踩过的坑；
 *   · 指引与 message 完全一样（Rejected 档 `failHint` 直接返回服务端 message）。
 * 这两种都返回 null，调用方就只显示原句，不再叠第二行。
 */
fun Throwable.failHintOrNull(subject: String = "数据"): String? {
    if (failKind() == FailKind.Offline) return null
    val hint = failHint(subject)
    return hint.takeIf { it.trim() != message?.trim() }
}

/**
 * 第 411 轮（L-709 收口）：**「服务端那句话能不能上屏」只有这一份判据**。
 *
 * 以前 `data/DoseToday.kt::usableReason`、`ui/MeScreen.kt::usableErrMessage`、
 * `ui/CustomRecords.kt` 的 delete 分支内联过滤各自写一份，规则还不一致 ——
 * CustomRecords 那份没有长度与换行上限、也不滤 `kotlin.`，同一次失败在不同页面上
 * 说法可能不同（L-709）。
 *
 * 规则（与网页端 `usableErr` 同口径）：
 *   · 空 / 超过 80 字 / 含换行 → null（长了会把卡片撑乱，宁可给一句兜底）；
 *   · 含 `Exception`、以 `java.` / `kotlin.` 开头 → null（实现细节不上屏）；
 *   · **不按语言过滤**：`stub 400`、`HTTP 400` 这种英文/数字也是服务端真说的（L-708）。
 */
fun String?.usableAsServerReason(): String? {
    val raw = this?.trim().orEmpty()
    if (raw.isEmpty() || raw.length > 80 || raw.contains('\n')) return null
    if (raw.contains("Exception") || raw.startsWith("java.") || raw.startsWith("kotlin.")) return null
    return raw
}

/** 取异常里的那句服务端原因；拿不到（或被上面规则挡掉）就返回 null，由调用方给兜底句 */
fun Throwable.serverReasonOrNull(): String? = message.usableAsServerReason()

/**
 * 第 454 轮（L-768 收口）：`Offline` 这一档**只有「NAS 侧」那句才配上屏**。
 *
 * 这一档的 detail 全来自 `ApiClient.mapIoError`（`httpCode == 0`，一个响应都没拿到，所以不可能是服务端说的），
 * 分两族：
 *   · **网络侧**（TCP 没握上手）：`连接超时：…` / `连不上服务器：…` / `找不到服务器：…`。
 *     这些句子对用户不可执行（「确认端口（7801）」「组网已连上」是开发视角），
 *     而第 259 轮定的口径是「谁的问题必须算网络这一侧」—— 页面该说的是「手机没网 / NAS 不在线 + 数据没丢」。
 *     以前它们能原样上屏，于是 R452 飞行档清单页显示的是端口提示、而不是分档句（L-768）。
 *   · **NAS 侧**（TCP 已握上手之后才失败）：`mapIoError(connected = true)` 那两句
 *     「NAS 连上了但一直没回包」「NAS 连上了但连接中途断了」。它们比通用句更精确
 *     （要用户「等一会儿、别去改网络设置」），必须原样保留，否则又变成 L-684 那种
 *     「连上了没回包」被讲回成「没网」。
 *
 * 判据只认开头 `NAS 连上了但`：`failHintOf` 手上只有字符串、拿不到异常，
 * 与其再传一位 `connected` 参数，不如把这句**已知措辞**当成两处之间的契约（改 `mapIoError` 时要同步）。
 */
fun String?.nasSideOfflineReason(): String? =
    usableAsServerReason()?.takeIf { it.startsWith("NAS 连上了但") }

/**
 * 第 411 轮（L-708 判据推广）：服务端**确实给了原因、但这句没法直接上屏**时的兜底。
 * 不能说「服务端没有返回原因」——那是结论性措辞，而事实是"给了、太长/太技术化"。
 */
fun Throwable.reasonMissingText(): String =
    "这次没带上原因（HTTP ${(this as? ApiException)?.httpCode ?: 0}）"

/** 同一档位的「要不要给重试按钮」：Auth 要给的是「去设置页」，Tls 要给的是「清证书信任」 */
fun FailKind.worthRetry(): Boolean = this != FailKind.Auth && this != FailKind.Tls

/** 诊断用短标（写进日志与设置页，别把整句塞进 logcat） */
fun FailKind.tag(): String = when (this) {
    FailKind.Offline -> "offline"
    FailKind.ServerDown -> "server-down"
    FailKind.Rejected -> "rejected"
    FailKind.Auth -> "auth"
    FailKind.Signature -> "signature"
    FailKind.Tls -> "tls"
    FailKind.Unknown -> "unknown"
}

