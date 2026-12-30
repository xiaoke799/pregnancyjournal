package com.xiaoke799.pregnancyjournal.data

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * 手机落盘的字段级加密（第 241 轮）。
 *
 * 【为什么手机要自己加密一遍】NAS 才是唯一真源，手机上的库按口径是「可重建缓存」——
 * 但它同时也是**未同步改动的唯一副本**（outbox 里那条 op 还没拿到 applied 之前，
 * 手机删了就是真的没了）。这些 payload 里装着日记正文、产检备注、体重血压血糖、用药方案、
 * 相册路径 —— 明文躺在 `/data/data/.../databases/pregnancyjournal.db` 里，任何一次
 * `adb backup`（本 App 已 `allowBackup=false`）、root、或云备份残留都能整包读走。
 * 所以：**落盘加密，出网明文**（发给 NAS 前必须解回明文，bodyDigest 与 HMAC 都按明文算），
 * 服务端与网页端看到的仍是正常字段，两端口径不变。
 *
 * 【密钥】Android Keystore 里的 AES-256，别名 [ALIAS]，**不可导出**、不进文件、不进日志。
 * 刻意不设 `setUserAuthenticationRequired`：一旦绑生物识别/锁屏，用户改锁屏方式，
 * 密钥就失效，未同步的数据当场报废 —— 这与「断网也不能丢数据」直接冲突。
 *
 * 【密文格式 v1】`enc1:` + base64(ver(1B)=1 | nonce(12B) | ct||tag)
 * 前缀是**判定依据**：见到 `enc1:` 才当密文解，见不到就当历史明文原样返回 ——
 * 所以老库里已有的明文行不需要停机重写也能继续被 push，迁移只是把它们逐步改写成密文。
 *
 * 【AAD】绑定 `表名|行 id|字段名`。密文在表间/字段间被搬运（把 A 行日记的密文塞到 B 行）
 * 时 AAD 不匹配，解密直接失败，不会把别人的内容当成自己的读出来。
 */
object LocalCrypto {

    private const val ALIAS = "pj_local_kek"

    /**
     * 第 336 轮：轮换后的新钥匙（第 2 版）。老钥匙 [ALIAS] 只在解 v1 密文时还要用，
     * **全部密文都重封成 v2 之后**才允许删（见 `SyncStore.retireKekV1IfClean`）。
     * 两个别名都在 AndroidKeyStore 里、都不可导出；删掉就再也解不开那一版密文，所以删是最后一步。
     */
    private const val ALIAS_V2 = "pj_local_kek_v2"

    private const val PREFIX = "enc1:"
    private const val NONCE_LEN = 12
    private const val TAG_BITS = 128
    private const val TRANSFORM = "AES/GCM/NoPadding"

    /**
     * 当前**写盘**用的密钥版本（与 meta 里的 `enc_kek_version` 对应）。
     *
     * 第 336 轮从 1 升到 2：`enc1:` 前缀不变（它只表示「这是本工具写的密文」），
     * 变的是里头第一个字节的版本号 —— 读的时候按这个字节挑钥匙，所以 v1 老密文在轮换期间照旧解得开。
     */
    const val KEY_VERSION = 2

    /** 密文前缀本身对外可读：`sync_row`/`outbox` 的 `key_version` 列靠它判断「这格到底有没有密文」 */
    const val MARK = PREFIX

    /** 这段字符串是不是本工具写出来的密文（而不是历史明文） */
    fun isSealed(stored: String?): Boolean = stored != null && stored.startsWith(PREFIX)

    /**
     * 第 253 轮：一行落盘 payload 实际用的是哪个密钥版本。
     *
     * `0` = 这一格里没有任何密文（不敏感表 / 历史明文，迁移还没跑到），
     * 非 0 = 密文首字节里的 ver（见 [seal]）。为什么要记在**行上**而不只记 meta：
     * 换库、轮换密钥、或哪天 Keystore 被清掉，只有「每行标了它自己那版」才能回答
     * 「这条解不开是因为版本不对，还是因为钥匙没了」—— 前者有救（拿旧钥匙重解），
     * 后者只能重拉。meta 里的全局版本只描述「现在写盘用哪版」，不能反推行级事实。
     */
    fun versionOfSealed(stored: String?): Int {
        if (!isSealed(stored)) return 0
        return runCatching {
            val buf = Base64.decode(stored!!.removePrefix(PREFIX), Base64.NO_WRAP)
            if (buf.isEmpty()) 0 else buf[0].toInt()
        }.getOrDefault(0)
    }

    /** JSON payload 里至少有一个字段是密文时，返回它用的版本；全明文返回 0 */
    fun versionOfPayload(payload: String?): Int {
        if (payload == null || !payload.contains(PREFIX)) return 0
        // 取第一个出现的密文串（同一个 payload 里的字段都是同一次写入封的，版本一致）
        val start = payload.indexOf(PREFIX)
        val end = payload.indexOf('"', start).let { if (it < 0) payload.length else it }
        val ver = versionOfSealed(payload.substring(start, end))
        return if (ver == 0) KEY_VERSION else ver
    }

    /** 明文 → `enc1:...`（版本字节 = 当前 [KEY_VERSION]，即用新钥匙封）。失败返回 null，调用方决定按明文落盘还是中止写入。 */
    fun seal(aad: String, plain: String): String? = runCatching {
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key(KEY_VERSION))
        cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        val iv = cipher.iv
        val buf = ByteArray(1 + iv.size + ct.size)
        buf[0] = KEY_VERSION.toByte()
        System.arraycopy(iv, 0, buf, 1, iv.size)
        System.arraycopy(ct, 0, buf, 1 + iv.size, ct.size)
        PREFIX + Base64.encodeToString(buf, Base64.NO_WRAP)
    }.getOrNull()

    /**
     * 落盘值 → 明文。
     *
     * · 不是 `enc1:` 开头 → 历史明文，原样返回（迁移期间照常工作）；
     * · 是密文但解不开（换机恢复、密钥被系统清掉、AAD 被搬过）→ **返回 null，绝不返回空串**：
     *   空串会被上层当成「这一行没内容」静默写回去，等于丢数据；null 让调用方标 unreadable。
     */
    fun open(aad: String, stored: String?): String? {
        if (stored == null) return null
        if (!isSealed(stored)) return stored
        return runCatching {
            val buf = Base64.decode(stored.removePrefix(PREFIX), Base64.NO_WRAP)
            require(buf.size > 1 + NONCE_LEN) { "密文长度不对" }
            // 第 336 轮：版本字节决定用哪把钥匙 —— v1 老密文仍用老别名解，v2 用新别名。
            val ver = buf[0].toInt()
            require(ver in 1..KEY_VERSION) { "未知密文版本 $ver" }
            val iv = buf.copyOfRange(1, 1 + NONCE_LEN)
            val ct = buf.copyOfRange(1 + NONCE_LEN, buf.size)
            val cipher = Cipher.getInstance(TRANSFORM)
            cipher.init(Cipher.DECRYPT_MODE, key(ver), GCMParameterSpec(TAG_BITS, iv))
            cipher.updateAAD(aad.toByteArray(Charsets.UTF_8))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        }.getOrNull()
    }

    /** outbox 里一条 op 的 payload 用的 AAD（表名 + 行 id 一起绑，跨行搬运会解不开） */
    fun outboxAad(table: String, rowId: String): String = "$table|$rowId|outbox_payload"

    /**
     * 第 370 轮：outbox 里那条 op 的**改前快照**（`outbox.base_values`）单独的 AAD。
     *
     * 为什么不能复用 [outboxAad]：base 与 payload 是同一行的两份内容（改前 / 改后），
     * 一旦两者共用一个 AAD，把 base 的密文挪到 payload 那一格还能解开 —— 冲突页就会把
     * 「改前的值」当成「我要写上去的值」显示，用户会据此选错版本。加个后缀就搬不动了。
     */
    fun outboxBaseAad(table: String, rowId: String): String = "$table|$rowId|outbox_base"

    /**
     * 第 242 轮：`sync_row` 里**单个字段**的 AAD —— 表名 | 行 id | 字段名。
     *
     * 为什么把字段名也算进去：同一行里「日记正文」的密文被搬去填「备注」、或者 A 行的正文被搬去 B 行，
     * AAD 都会对不上、解密直接失败，不会把内容搬错位置还读出来。
     */
    fun rowFieldAad(table: String, rowId: String, field: String): String = "$table|$rowId|$field"

    private fun key(ver: Int): SecretKey {
        val alias = if (ver >= 2) ALIAS_V2 else ALIAS
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(alias, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        gen.init(
            KeyGenParameterSpec.Builder(
                alias,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        )
        return gen.generateKey()
    }

    /** 旧钥匙（v1）还在不在 —— 轮换收尾时用来决定「还要不要留」 */
    fun v1KeyExists(): Boolean = runCatching {
        KeyStore.getInstance("AndroidKeyStore").apply { load(null) }.containsAlias(ALIAS)
    }.getOrDefault(false)

    /**
     * 删掉旧钥匙（v1）—— **不可逆**。只有「库里再也找不到一处 v1 密文」时才允许调，
     * 所以调用方必须先自己数一遍（`SyncStore.sealedV1Count`），这里只做删的动作。
     */
    fun retireV1Key(): Boolean = runCatching {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        if (ks.containsAlias(ALIAS)) ks.deleteEntry(ALIAS)
        true
    }.getOrDefault(false)
}
