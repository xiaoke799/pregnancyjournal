package com.xiaoke799.pregnancyjournal.data

import android.content.Context
import android.content.SharedPreferences
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject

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
     * 体重单位偏好（第 256 轮，跟上游 `utils/weight-unit.ts`）：`kg` / `jin`，默认 kg。
     *
     * 与网页端 **`localStorage` 的 `pj-weight-unit`** 同键同义（按设备存、不上云）：
     * 库里的 `weight` 永远是 kg，单位只影响录入 / 展示 / 统计。
     * 用 StateFlow 暴露是因为「改了单位，别的页面（统计、首页、列表）要立刻跟着变」——
     * 只给普通 getter 的话，设置完之后那几页要等下次重进才换。
     */
    private val _weightUnit = MutableStateFlow(readWeightUnit())

    val weightUnitFlow: StateFlow<String> = _weightUnit

    val weightUnit: String
        get() = _weightUnit.value

    fun setWeightUnit(unit: String) {
        val next = if (unit == WeightU.JIN) WeightU.JIN else WeightU.KG
        sp.edit().putString(KEY_WEIGHT_UNIT, next).apply()
        _weightUnit.value = next
    }

    private fun readWeightUnit(): String =
        if (sp.getString(KEY_WEIGHT_UNIT, WeightU.KG) == WeightU.JIN) WeightU.JIN else WeightU.KG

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

    // ---- 上传体积上限（来自 /sync/state 的 upload.*.max_mb；兜底默认与服务端默认一致）----
    // 不再在客户端写死：服务端调上限后，下一次同步收到 state 就跟着变。

    /** 相册照片 / 视频上限（MB） */
    var photoMaxMb: Int
        get() = sp.getInt(KEY_PHOTO_MB, DEFAULT_PHOTO_MB).coerceAtLeast(1)
        set(value) = sp.edit().putInt(KEY_PHOTO_MB, value.coerceAtLeast(1)).apply()

    /** 日记插图上限（MB） */
    var diaryMaxMb: Int
        get() = sp.getInt(KEY_DIARY_MB, DEFAULT_DIARY_MB).coerceAtLeast(1)
        set(value) = sp.edit().putInt(KEY_DIARY_MB, value.coerceAtLeast(1)).apply()

    /** 检查单报告上限（MB） */
    var reportMaxMb: Int
        get() = sp.getInt(KEY_REPORT_MB, DEFAULT_REPORT_MB).coerceAtLeast(1)
        set(value) = sp.edit().putInt(KEY_REPORT_MB, value.coerceAtLeast(1)).apply()

    fun photoMaxBytes(): Long = photoMaxMb * 1024L * 1024L
    fun diaryMaxBytes(): Long = diaryMaxMb * 1024L * 1024L
    fun reportMaxBytes(): Long = reportMaxMb * 1024L * 1024L

    // ---- 分块上传（`upload.chunked`，第 149 轮）----
    // 能力位由服务端 `/sync/state` 声明：`chunk_size` > 0 就说明它认 init → PUT → complete 那一套。
    // 老服务端不带这个块，读取到 0 就退回整文件 multipart —— 所以这里**不能**有兜底默认值，
    // 有默认值等于假设对面一定支持，把「老 NAS 上上传直接失败」变成必然。

    /** 分块大小（字节）；0 = 服务端没有分块上传能力 */
    var chunkSizeBytes: Int
        get() = sp.getInt(KEY_CHUNK_SIZE, 0).coerceAtLeast(0)
        private set(value) = sp.edit().putInt(KEY_CHUNK_SIZE, value.coerceAtLeast(0)).apply()

    val chunkedUploadSupported: Boolean get() = chunkSizeBytes > 0

    /**
     * 续传凭据：`sha256 → upload_id`。
     *
     * 为什么要落盘而不是放内存：这条能力唯一的收益就是「断在 80% 不用从头再来」，
     * 而真机上断的方式十有八九是系统把 App 干掉（锁屏久了、内存吃紧）。
     * 放内存等于只在「同一次进程里重试」时有用，最需要它的场景恰好失效。
     */
    fun uploadResumeId(sha256: String): String? =
        sp.getString(KEY_UP_RESUME + sha256, null)?.takeIf { it.isNotBlank() }

    fun setUploadResumeId(sha256: String, uploadId: String?) {
        val e = sp.edit()
        if (uploadId.isNullOrBlank()) e.remove(KEY_UP_RESUME + sha256) else e.putString(KEY_UP_RESUME + sha256, uploadId)
        e.apply()
    }

    /** 配对变了就清掉续传凭据：那些 upload_id 属于旧 NAS，换台机器只会 404 */
    fun clearUploadResume() {
        val e = sp.edit()
        for (k in sp.all.keys) if (k.startsWith(KEY_UP_RESUME)) e.remove(k)
        e.apply()
    }

    // ---- 删除同步能力（`supports_delete`，第 151 轮）----
    // 服务端在 `/sync/state` 里声明它认不认 `op: 'delete'`。老服务端没有这个字段，
    // 收到 delete 会当成 upsert —— 手机上刚删掉的行会被"顶"回来，用户看到的是
    // 「删了又自己长回来」。所以只要服务端**没有明确说支持**，就把 delete op 拦在本机。

    /** 至少成功取过一次 `/sync/state`。false 表示「还没问过」，不能当成不支持 */
    var capsKnown: Boolean
        get() = sp.getBoolean(KEY_CAPS_KNOWN, false)
        private set(value) = sp.edit().putBoolean(KEY_CAPS_KNOWN, value).apply()

    /**
     * 服务端是否支持 `op: 'delete'`。
     *
     * 默认 **false**（fail-closed）：没声明就是没有。反过来默认 true 的话，一台老 NAS
     * 每次删除都会静静地被顶回来，而且没有任何一处会报错 —— 那种"数据看起来对、其实不对"
     * 的错最难查。这里宁可拦下来让人看到。
     */
    var supportsDelete: Boolean
        get() = sp.getBoolean(KEY_SUPPORTS_DELETE, false)
        private set(value) = sp.edit().putBoolean(KEY_SUPPORTS_DELETE, value).apply()

    /**
     * 从 `/sync/state` 响应收服务端能力：上传上限 + 分块 + 删除同步。
     *
     * 上传上限字段缺失 / 非法时保留现有（兜底）值，不把上限覆盖成 0；
     * 各口子的口径以服务端 `upload.{photos,diary_image,checkup_report}.max_mb` 为准。
     */
    fun applyServerCaps(state: JSONObject) {
        capsKnown = true
        // 没有这个键（老服务端）按不支持处理；有键但值不是 true 也按不支持
        supportsDelete = state.optBoolean("supports_delete", false)
        val up = state.optJSONObject("upload") ?: return
        up.optJSONObject("photos")?.optInt("max_mb", 0)?.let { if (it >= 1) photoMaxMb = it }
        up.optJSONObject("diary_image")?.optInt("max_mb", 0)?.let { if (it >= 1) diaryMaxMb = it }
        up.optJSONObject("checkup_report")?.optInt("max_mb", 0)?.let { if (it >= 1) reportMaxMb = it }
        // 分块能力：没有 `chunked` 块就写 0（明确「不支持」），不要沿用上一次的旧值 ——
        // 用户可能从新 NAS 换回老 NAS，旧值会让客户端一直往一个不存在的路由上撞。
        val chunked = up.optJSONObject("chunked")
        chunkSizeBytes = chunked?.optInt("chunk_size", 0)?.coerceIn(0, 32 * 1024 * 1024) ?: 0
    }

    /** 配对变了就清掉能力位（删除闸门 / 分块能力）：新 NAS 的版本不一定和旧的一样，重新问一次 */
    fun clearServerCaps() {
        sp.edit()
            .remove(KEY_CAPS_KNOWN)
            .remove(KEY_SUPPORTS_DELETE)
            .remove(KEY_CHUNK_SIZE)
            .apply()
    }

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

    /**
     * 记录项显示偏好：被隐藏的记录类型（逗号分隔）。
     *
     * 与网页端 `localStorage` 的 **`pj-hidden-record-types`** 同键、同语义（按设备存，零后端改动）：
     * 每个人在自己手机上关掉自己不关心的记录项，隐藏只影响显示，数据一条不删。
     * 只存 type 字符串；合法性归一由 `ui.RecordVisibility` 负责（未登记的 type 一律按显示处理）。
     */
    var hiddenRecordTypes: String
        get() = sp.getString(KEY_HIDDEN_TYPES, "") ?: ""
        set(value) = sp.edit().putString(KEY_HIDDEN_TYPES, value).apply()

    /**
     * 自定义记录条目定义的**本机最后一次成功读到的快照**（服务端 `GET /custom-record-types`
     * 的 `items` 数组原文）。
     *
     * 为什么落本机：定义是纯内存镜像（`ui.CustomRecords.types`），冷启动 / 离线时是空的 ——
     * 第 348 轮实测「离线冷启 → 记录页 `显示 43 / 43`，NAS 上那 3 个自定义项（喝水打卡 /
     * 胎教故事 / 宫颈粘液）一个都不显示」，回网后页面不重进也不会自己回来（`r348-o-listpos.png`）。
     * 只缓存**显示所需的最小字段**（id / name / kind / unit / options / icon / color），
     * 不含任何业务取值；服务端仍是唯一真源，读到新列表就整份覆盖（删掉的项不会复活）。
     */
    var customRecordTypesCache: String
        get() = sp.getString("custom_record_types_cache", "") ?: ""
        set(value) = sp.edit().putString("custom_record_types_cache", value).apply()

    /**
     * 自定义症状定义的**本机快照**（`GET /custom-symptoms` 回 `items` 数组原文，只有名称字符串）。
     *
     * 为什么落本机（第 350 轮）：症状弹窗原来每次打开才现拉一次、纯内存，离线冷启时
     * `ui.MetricEdit` 的 `customSymptoms` 是空的 —— 用户自己建过的症状（如 `r347xs`）连选都选不到，
     * 只能看到「现在只能用内置清单」的提示（`r348-d-symptom-dialog.png` / `r348-j-offline-dialog.png`）。
     * 与 L-616（自定义记录项定义只活在内存）同型，用同一条护栏收口。
     * 服务端仍是唯一真源：拉到新列表就整份覆盖，删掉的定义不会在本机复活。
     */
    var customSymptomsCache: String
        get() = sp.getString("custom_symptoms_cache", "") ?: ""
        set(value) = sp.edit().putString("custom_symptoms_cache", value).apply()

    /**
     * 「一次性提示已看过」标记，对应网页端 `localStorage` 的 `pj.*HintSeen`。
     *
     * 网页端清缓存会重弹一次，这里等价于「清应用数据」。只用于「这句提示只在第一次进来时弹」
     * 这种场景（宫缩页的「点开始后才会计入记录」），不要拿它存任何业务状态。
     */
    fun hintSeen(key: String): Boolean = sp.getBoolean(key, false)

    fun markHintSeen(key: String) = sp.edit().putBoolean(key, true).apply()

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
        // 旧 NAS 的续传凭据在新 NAS 上必然 404，留着只会白试一轮；能力位同理，重新问一次
        clearUploadResume()
        clearServerCaps()
        _paired.value = true
    }

    // ---------------- NAS HTTPS 自签证书的指纹（TOFU） ----------------
    // NAS 端 HTTPS 用的是自签证书，系统 CA 验不过；首次连上时把证书公钥指纹钉在这里，
    // 之后只认这一枚（细节见 net/NasTls.kt）。键按 origin（`https://host:port`）分开存：
    // 同一台 NAS 的局域网地址和组网地址证书通常一样，但地址会变，按 origin 存才好逐条重置。

    fun tlsPin(origin: String): String? =
        sp.getString("tls_pin:" + origin.lowercase(), null)?.takeIf { it.isNotBlank() }

    fun setTlsPin(origin: String, pin: String) {
        sp.edit().putString("tls_pin:" + origin.lowercase(), pin).apply()
    }

    fun clearTlsPin(origin: String) {
        sp.edit().remove("tls_pin:" + origin.lowercase()).apply()
    }

    /** 设置页要列出「钉过哪些地址」，省得用户不知道该清哪一条 */
    fun tlsPins(): List<Pair<String, String>> =
        sp.all.entries
            .filter { it.key.startsWith("tls_pin:") && it.value is String }
            .map { it.key.removePrefix("tls_pin:") to (it.value as String) }
            .sortedBy { it.first }

    /** 只清令牌，保留地址与设备名，重新配对时少输一次 */
    fun clearPairing() {
        sp.edit().remove(KEY_TOKEN).remove(KEY_DEVICE_ID).remove(KEY_SIGN).apply()
        clearUploadResume()
        clearServerCaps()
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
        // 与网页端 localStorage 同名同义（`pj-hidden-record-types`），便于两端对账时一眼认出来
        const val KEY_HIDDEN_TYPES = "pj-hidden-record-types"
        /** 体重单位偏好（第 256 轮）：与网页端 `localStorage` 的 `pj-weight-unit` 同键 */
        const val KEY_WEIGHT_UNIT = "pj-weight-unit"
        const val KEY_PHOTO_MB = "upload_photo_max_mb"
        const val KEY_DIARY_MB = "upload_diary_max_mb"
        const val KEY_REPORT_MB = "upload_report_max_mb"
        const val KEY_CHUNK_SIZE = "upload_chunk_size"
        const val KEY_UP_RESUME = "upload_resume_"
        const val KEY_CAPS_KNOWN = "caps_known"
        const val KEY_SUPPORTS_DELETE = "supports_delete"
        // 第 257 轮（跟上游 e6c675b）：相册照片/视频上限提到 500MB（服务端 chunked-upload.MAX_BYTES 同步 500）。
    // 这里只是「还没拿到 /sync/state 时的兜底」，真值仍以服务端 upload.photos.max_mb 为准。
    const val DEFAULT_PHOTO_MB = 500
        const val DEFAULT_DIARY_MB = 5
        const val DEFAULT_REPORT_MB = 50
    }
}