package com.xiaoke799.pregnancyjournal.net

import android.util.Log
import com.xiaoke799.pregnancyjournal.data.Prefs
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import javax.net.ssl.HostnameVerifier
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * NAS 端 HTTPS：自签证书的「首次信任 + 指纹钉住」（TOFU, trust on first use）。
 *
 * 背景：NAS 端的 HTTPS 用的是自己签的证书（家宽 / 组网 IP 上没有可信 CA 能签），
 * 系统的默认校验一定会把它判成「不受信任」。常见的两种糊法都不该用：
 *   · 直接 `checkServerTrusted` 空实现（等于关掉证书校验，谁都能中间人）；
 *   · 让用户去系统设置里「安装证书」—— NAS 换证书还得再装一次，且装了就成了整机信任。
 *
 * 这里走第三条：**第一次连上时把证书公钥指纹记到本机 prefs，之后只认这一枚**。
 *   · 系统 CA 能验过的（用户真给了正规证书）→ 直接放行，不钉；
 *   · 证书链只有一张自签证书（`chain.size == 1` 且自签签名自洽）→ 首次记住指纹，之后比对；
 *   · 指纹对不上 / 证书过期 / 链不合法 → 抛 [PinChangedException]，界面提示「证书变了」，
 *     由用户到设置页「清除证书信任」后重新配对（不清就连接不上，这正是要的效果）。
 *
 * 为什么不用 `android:networkSecurityConfig` 的 `<certificates>`：那张表只能按域名写死，
 * NAS 的地址是 IP（192.168.x / 100.x），且会随 DHCP 变；钉在代码 + prefs 里才跟得上。
 */
object NasTls {

    private const val TAG = "PjTls"

    /**
     * 证书变了 / 过期：连接必须失败，且不能落成普通的「连不上」。
     *
     * 为什么是 `CertificateException` 而不是 IOException：JSSE 只把 TrustManager 抛出的
     * `CertificateException` 当成「证书不可信」处理，并包成 `SSLHandshakeException`（cause 指回来）；
     * 抛 IOException 属于实现契约之外的用法，外层拿到的是一句没有信息的通用握手失败。
     */
    class PinChangedException(message: String) : java.security.cert.CertificateException(message)

    /**
     * 从异常链里找出「证书问题」那一条（JSSE 会把 TrustManager 的异常包进 SSLHandshakeException）。
     * 找到就说明这次失败是证书导致的，界面该提示清信任/查证书，而不是「没网」。
     */
    fun tlsCause(e: Throwable?): PinChangedException? {
        var cur = e
        var guard = 0
        while (cur != null && guard++ < 8) {
            if (cur is PinChangedException) return cur
            cur = cur.cause
        }
        return null
    }

    /** https://host:port（端口缺省补 443），用小写做 pin 的键 */
    fun originOf(url: URL): String {
        val port = if (url.port > 0) url.port else if (url.protocol == "https") 443 else 80
        return "${url.protocol.lowercase()}://${url.host.lowercase()}:$port"
    }

    /** 主机的可读名（设置页显示用，不带协议） */
    fun hostLabel(base: String): String = base.substringAfter("://").trimEnd('/')

    /** 证书公钥指纹：SHA-256(SPKI)，冒号分隔大写十六进制，和浏览器里看到的一样 */
    fun fingerprint(cert: X509Certificate): String {
        val md = MessageDigest.getInstance("SHA-256")
        val digest = md.digest(cert.publicKey.encoded)
        return digest.joinToString(":") { String.format("%02X", it) }
    }

    /** 界面上只显示前 8 段，够人核对，又不至于挤满一行 */
    fun shortFingerprint(pin: String?): String {
        if (pin.isNullOrBlank()) return "—"
        val parts = pin.split(':')
        return if (parts.size <= 8) pin else parts.take(8).joinToString(":") + " …"
    }

    fun pin(prefs: Prefs, origin: String): String? = prefs.tlsPin(origin)

    fun forget(prefs: Prefs, origin: String) {
        prefs.clearTlsPin(origin)
        Log.i(TAG, "已清除证书信任 $origin")
    }

    /**
     * 「这次请求允许重钉一次」——只给配对那一步用。
     *
     * 为什么需要：用户在 NAS 上换了新证书（重装、续期），旧指纹还钉在本机，
     * 于是连配对都过不去；而这时候设置页的「清除证书信任」还没进去（没配对就没有设置页）。
     * 配对的凭据是 6 位配对码（在 NAS 网页端拿的，等于一次带外确认），
     * 用它作「我知道这台机器换了证书」的证明，比让用户卡死合理。
     * 只对**紧接着的那一次握手**生效，用完即清（`AtomicBoolean`）。
     */
    private val retrustOnce = java.util.concurrent.atomic.AtomicBoolean(false)

    fun allowRetrustOnce() {
        retrustOnce.set(true)
    }

    fun consumeRetrust(): Boolean = retrustOnce.getAndSet(false)

    private val contexts = ConcurrentHashMap<String, SSLContext>()

    /**
     * 为某个 origin 准备 SSLSocketFactory。
     * TrustManager 每次握手都现读 prefs 里的指纹 —— 所以「清除信任」不用重建 context 就生效。
     */
    fun socketFactory(prefs: Prefs, origin: String): javax.net.ssl.SSLSocketFactory {
        val ctx = contexts.getOrPut(origin) {
            val tm = NasTrustManager(prefs, origin)
            SSLContext.getInstance("TLS").apply { init(null, arrayOf<X509TrustManager>(tm), null) }
        }
        return ctx.socketFactory
    }

    /**
     * 主机名校验：CA 证书按系统默认规则验（域名/IP 必须对得上）；
     * 自签证书走指纹比对 —— 用户就是拿 `https://192.168.1.190:7801` 连的，
     * 证书里不可能写这个 IP，硬验主机名只会把正常连接拒掉。指纹比主机名更严。
     */
    fun hostnameVerifier(prefs: Prefs, origin: String): HostnameVerifier = HostnameVerifier { host, session ->
        val defaultOk = runCatching {
            HttpsURLConnection.getDefaultHostnameVerifier().verify(host, session)
        }.getOrDefault(false)
        if (defaultOk) return@HostnameVerifier true
        val pinned = prefs.tlsPin(origin) ?: return@HostnameVerifier false
        val leaf = runCatching {
            (session.peerCertificates.firstOrNull() as? X509Certificate)
        }.getOrNull() ?: return@HostnameVerifier false
        val current = runCatching { fingerprint(leaf) }.getOrNull() ?: return@HostnameVerifier false
        current.equals(pinned, ignoreCase = true)
    }

    private class NasTrustManager(private val prefs: Prefs, private val origin: String) : X509TrustManager {

        private val system: X509TrustManager? = runCatching {
            TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm()).apply {
                init(null as KeyStore?)
            }.trustManagers.filterIsInstance<X509TrustManager>().firstOrNull()
        }.getOrNull()

        override fun checkClientTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            throw CertificateException("这台设备只做客户端，不接受服务端证书校验")
        }

        override fun checkServerTrusted(chain: Array<out X509Certificate>?, authType: String?) {
            val list = chain?.toList().orEmpty()
            val leaf = list.firstOrNull() ?: throw CertificateException("NAS 没有给证书")

            // ① 系统 CA 能验过的，按正规路径走（不钉，换证书由 CA 负责）
            val sysOk = system?.let { runCatching { it.checkServerTrusted(chain, authType) }.isSuccess } == true
            if (sysOk) return

            // ② 只对「单张自签证书」开 TOFU。多张却验不过 = 真证书配错了（缺中间证书/过期），
            //    这种不该被我们悄悄放行。
            if (list.size != 1) {
                throw CertificateException("NAS 的 HTTPS 证书链不完整（${list.size} 张），请检查证书与中间证书")
            }
            runCatching { leaf.verify(leaf.publicKey) }.onFailure {
                throw CertificateException("NAS 的 HTTPS 证书不是自签证书，也不被系统信任：${it.message}")
            }
            val now = System.currentTimeMillis()
            if (leaf.notAfter.time < now) {
                throw PinChangedException(
                    "NAS 的 HTTPS 证书已过期（${dateText(leaf.notAfter.time)}）—— 请在 NAS 上续期或换新证书"
                )
            }
            if (leaf.notBefore.time > now + 60_000) {
                throw PinChangedException(
                    "NAS 的 HTTPS 证书还没生效（${dateText(leaf.notBefore.time)} 起）—— 看下 NAS 的系统时间"
                )
            }

            val current = fingerprint(leaf)
            val pinned = prefs.tlsPin(origin)
            if (pinned.isNullOrBlank()) {
                // ③ 首次信任：记下来并放行。只在这一步写 prefs，之后一律比对。
                prefs.setTlsPin(origin, current)
                Log.i(TAG, "首次信任 NAS 证书 $origin 指纹 ${shortFingerprint(current)}")
                return
            }
            if (!current.equals(pinned, ignoreCase = true)) {
                if (consumeRetrust()) {
                    // 配对那一步：用户手里有 6 位配对码，等于确认「这台机器就是我要连的」
                    prefs.setTlsPin(origin, current)
                    Log.w(TAG, "配对时重新信任 NAS 证书 $origin 指纹 ${shortFingerprint(current)}（旧 ${shortFingerprint(pinned)}）")
                    return
                }
                Log.w(TAG, "证书指纹不一致 $origin 上次=${shortFingerprint(pinned)} 现在=${shortFingerprint(current)}")
                throw PinChangedException(
                    "NAS 的 HTTPS 证书和上次连的不一样（上次 ${shortFingerprint(pinned)}，现在 ${shortFingerprint(current)}）。" +
                        "如果这是你在 NAS 上换的新证书，到设置页「连接」卡里点「清除证书信任」再重新配对；" +
                        "如果不是你换的，先别继续 —— 这台机器可能被中间人接管了"
                )
            }
        }

        override fun getAcceptedIssuers(): Array<X509Certificate> = system?.acceptedIssuers ?: emptyArray()

        private fun dateText(ms: Long): String =
            SimpleDateFormat("yyyy-MM-dd", Locale.US).format(java.util.Date(ms))
    }
}
