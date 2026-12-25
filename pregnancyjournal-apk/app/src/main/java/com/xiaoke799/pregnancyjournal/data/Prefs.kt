package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * 连接信息（服务器地址 / 设备令牌 / 设备身份）。
 *
 * 令牌只存在本机 SharedPreferences 里，除了 Authorization 头之外不出现在任何地方：
 * 不进 URL（服务端也只认请求头）、不进日志、不进界面。
 *
 * 【凭据要加密】`device_token` / `device_sign_key` / 组网 auth key 走 [SecretStore]
 * （AndroidKeyStore，不可导出的 AES-256-GCM key）。原因见 SecretStore 文件头：
 * 拿到这两样就能完整冒充这台手机，比数据库本身更值钱。
 * 老版本留下的明文会在第一次读取时**自动迁移**成密文（见 [readSecret]）。
 */
class Prefs(context: Context) {

    private val sp: SharedPreferences =
        context.getSharedPreferences("pj_prefs", Context.MODE_PRIVATE)

    private val _paired = MutableStateFlow(token != null && baseUrl.isNotBlank())
    val paired: StateFlow<Boolean> = _paired

    /**
     * 读一个凭据：密文就解，明文（老数据）就顺手加密写回。
     *
     * 解不出来（Keystore key 失效）时返回 null 并清掉那一条 —— 让用户重新配对，
     * **不要**退化成"把密文当令牌用"或者"明文继续存"。
     */
    private fun readSecret(key: String): String? {
        val raw = sp.getString(key, null) ?: return null
        if (!SecretStore.isEncrypted(raw)) {
            // 老明文：迁移成密文。加密失败就保持原样（至少功能不坏），下次再试。
            val enc = try { SecretStore.encrypt(raw) } catch (e: Exception) { null }
            if (enc != null) sp.edit().putString(key, enc).apply()
            return raw.takeIf { it.isNotBlank() }
        }
        val plain = SecretStore.decrypt(raw)
        if (plain == null) {
            sp.edit().remove(key).apply()
            return null
        }
        return plain.takeIf { it.isNotBlank() }
    }

    private fun writeSecret(key: String, value: String) {
        val enc = try { SecretStore.encrypt(value) } catch (e: Exception) {
            // 极端情况（没有 Keystore）：宁可存明文也别让 App 完全用不了，但要留一条日志
            android.util.Log.w("PjSecret", "凭据加密不可用，退回明文存储：${e.message}")
            null
        }
        sp.edit().putString(key, enc ?: value).apply()
    }

    var baseUrl: String
        get() = sp.getString(KEY_BASE, "") ?: ""
        set(value) = sp.edit().putString(KEY_BASE, value).apply()

    var deviceName: String
        get() = sp.getString(KEY_NAME, "") ?: ""
        set(value) = sp.edit().putString(KEY_NAME, value).apply()

    val token: String?
        get() = readSecret(KEY_TOKEN)

    val deviceId: String
        get() = sp.getString(KEY_DEVICE_ID, "") ?: ""

    /**
     * 请求签名用的 sign_key（配对时下发，只存本机）。
     *
     * 设备端口是明文 HTTP，令牌只证明「你是谁」，证明不了「这条请求没被改过、不是重放的」。
     * 服务端 `services/device-sign.js` 要求每个请求再带一份 HMAC：
     * `${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}`。
     * 少了它，配对成功后**所有**同步请求都会 401（令牌被当成失效）—— 这就是之前
     * 「配对成功但零数据、随后弹回配对页」的真因。
     */
    val signKey: String?
        get() = readSecret(KEY_SIGN)

    val isPaired: Boolean
        get() = !token.isNullOrBlank() && baseUrl.isNotBlank()

    // ---- 两条线路：局域网 / 组网（Tailscale 等）----
    // 家里和外面的地址不一样，存两条才不会出现「在家也绕一圈组网」。
    // 地址清单来自配对响应里的 `server.lan` / `server.tailnet`（服务端 `services/lan-info.js`），
    // 也可能由人在设置里手改（DHCP 换租约、家里多了个网段）。

    /** NAS 的局域网基地址，例如 http://192.168.1.131:7801 */
    var lanBase: String
        get() = sp.getString(KEY_LAN, "") ?: ""
        set(value) = sp.edit().putString(KEY_LAN, value).apply()

    /** NAS 的组网基地址，例如 http://100.64.1.2:7801 */
    var tailnetBase: String
        get() = sp.getString(KEY_TS_BASE, "") ?: ""
        set(value) = sp.edit().putString(KEY_TS_BASE, value).apply()

    /** 在家优先走局域网；关掉就反过来（出国用组网更省事时才需要） */
    var preferLan: Boolean
        get() = sp.getBoolean(KEY_PREFER_LAN, true)
        set(value) = sp.edit().putBoolean(KEY_PREFER_LAN, value).apply()

    /** 最近一次真正连上的那条地址。只用于界面显示「当前线路」，不影响候选顺序 */
    var lastGoodBase: String
        get() = sp.getString(KEY_LAST_GOOD, "") ?: ""
        set(value) = sp.edit().putString(KEY_LAST_GOOD, value).apply()

    /**
     * 上次从服务端拉"可连地址清单"的时间。
     * 局域网 IP 会变（DHCP 续租、换路由器），所以过几小时要重新问一次；
     * 0 表示从来没问过 —— 老用户升级上来就是这种状态，第一次同步会补上。
     */
    var endpointsAt: Long
        get() = sp.getLong(KEY_ENDPOINTS_AT, 0L)
        set(value) = sp.edit().putLong(KEY_ENDPOINTS_AT, value).apply()

    // ---- 内置组网（Tailscale / tsnet）----

    var tailnetEnabled: Boolean
        get() = sp.getBoolean(KEY_TS_ENABLED, false)
        set(value) = sp.edit().putBoolean(KEY_TS_ENABLED, value).apply()

    var tailnetHostname: String
        get() = sp.getString(KEY_TS_HOST, "") ?: ""
        set(value) = sp.edit().putString(KEY_TS_HOST, value).apply()

    /** tailnet 的 auth key。界面上只显示掩码，不回显全文；落盘前加密 */
    var tailnetAuthKey: String
        get() = readSecret(KEY_TS_KEY) ?: ""
        set(value) {
            if (value.isBlank()) sp.edit().remove(KEY_TS_KEY).apply()
            else writeSecret(KEY_TS_KEY, value)
        }

    /** true = 所有请求都走组网；false = 只有 100.64/10 与 *.ts.net 走 */
    var tailnetAllTraffic: Boolean
        get() = sp.getBoolean(KEY_TS_ALL, false)
        set(value) = sp.edit().putBoolean(KEY_TS_ALL, value).apply()

    /**
     * 主题：`light` / `dark` / `system`，与网页端 `pj-theme-mode` 同一套键值。
     * 空串 = 还没选过，按「跟随系统」处理（与网页端默认一致）。
     */
    var themeMode: String
        get() = sp.getString(KEY_THEME, "") ?: ""
        set(value) = sp.edit().putString(KEY_THEME, value).apply()

    fun savePairing(
        baseUrl: String,
        token: String,
        deviceId: String,
        signKey: String,
        name: String,
        lanBase: String = "",
        tailnetBase: String = "",
    ) {
        sp.edit()
            .putString(KEY_BASE, baseUrl)
            .putString(KEY_DEVICE_ID, deviceId)
            .putString(KEY_NAME, name)
            .putString(KEY_LAN, lanBase)
            .putString(KEY_TS_BASE, tailnetBase)
            .putString(KEY_LAST_GOOD, "")
            .apply()
        // 令牌与签名密钥一定走加密；万一 Keystore 不可用，writeSecret 会退回明文并打日志
        writeSecret(KEY_TOKEN, token)
        writeSecret(KEY_SIGN, signKey)
        _paired.value = true
    }

    /** 只清令牌，保留地址与设备名，重新配对时少输一次 */
    fun clearPairing() {
        sp.edit().remove(KEY_TOKEN).remove(KEY_DEVICE_ID).remove(KEY_SIGN).apply()
        _paired.value = false
    }

    /** 令牌失效（服务端 401）：令牌确实没用了，但地址要留着给人重新配对 */
    fun invalidateToken() {
        sp.edit().remove(KEY_TOKEN).apply()
        _paired.value = false
    }

    private companion object {
        const val KEY_BASE = "base_url"
        const val KEY_TOKEN = "device_token"
        const val KEY_SIGN = "device_sign_key"
        const val KEY_DEVICE_ID = "device_id"
        const val KEY_NAME = "device_name"
        const val KEY_TS_ENABLED = "ts_enabled"
        const val KEY_TS_HOST = "ts_hostname"
        const val KEY_TS_KEY = "ts_authkey"
        const val KEY_TS_ALL = "ts_all_traffic"
        const val KEY_LAN = "lan_base"
        const val KEY_TS_BASE = "tailnet_base"
        const val KEY_PREFER_LAN = "prefer_lan"
        const val KEY_LAST_GOOD = "last_good_base"
        const val KEY_ENDPOINTS_AT = "endpoints_at"
        const val KEY_THEME = "theme_mode"
    }
}