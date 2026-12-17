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
 * 把「设备令牌 / 请求签名密钥 / 组网 auth key」这几种凭据加密后再落盘。
 *
 * 【为什么不能明文放 SharedPreferences】
 * 那个文件（`shared_prefs/pj_prefs.xml`）虽然在自己的私有目录里，但下面几种场景它会被整个拷走：
 *   · 用户开了「USB 调试」+ `adb backup`（Android 12 以下仍然有效）；
 *   · 部分厂商的云备份 / 换机迁移工具默认会把 `shared_prefs` 一起搬走；
 *   · root 过的机器、或者以同一 uid 跑的其他进程（模拟器上尤其常见）。
 * 令牌 + sign_key 一旦同时拿到，就能**完整冒充这台手机**同步、上传、读全部孕产数据 ——
 * 它比数据库本身更值钱：数据库被拷走只是历史，令牌被拷走是"以后所有新数据"。
 *
 * 【为什么用 AndroidKeyStore 而不是自己存一个密码】
 * Keystore 里的 AES key **不可导出**（密钥材料在 TEE/StrongBox 里），拷贝 prefs.xml 出去也解不开；
 * 备份恢复到另一台手机时 key 不复存在 ⇒ 解不出来 ⇒ 当作未配对，重新配一次。
 * 这正是我们想要的行为：凭据不该跟着备份走。
 *
 * 【格式】`k1:<base64(iv)>:<base64(ciphertext)>`，AES-256-GCM，IV 每次随机 12 字节。
 * 前缀 `k1` 是版本号：以后换算法/换 key 时，老数据还能按老版本解出来（或明确判为失效）。
 *
 * 【失败一律当作"没有凭据"】
 * 用户改了锁屏方式、系统清了 Keystore、厂商换机……解密都可能失败。
 * 这种情况下**宁可让用户重新配对**，也不要回退到"明文继续用" —— 那等于把加密做成装饰。
 */
object SecretStore {

    private const val ALIAS = "pj_secret_v1"
    private const val PROVIDER = "AndroidKeyStore"
    private const val PREFIX = "k1:"
    private const val GCM_TAG_BITS = 128
    private const val IV_BYTES = 12

    fun isEncrypted(stored: String?): Boolean = stored != null && stored.startsWith(PREFIX)

    private fun keyStore(): KeyStore {
        val ks = KeyStore.getInstance(PROVIDER)
        ks.load(null)
        return ks
    }

    /** 拿（或首次创建）那把不可导出的 AES key */
    private fun secretKey(): SecretKey {
        val ks = keyStore()
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, PROVIDER)
        gen.init(
            KeyGenParameterSpec.Builder(
                ALIAS,
                KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
            )
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                // 不要求每次解锁：同步是在后台跑的，要求生物识别会让"自动同步"直接失效。
                // 代价是"拿到已解锁手机的人"能解 —— 那是设备锁屏该管的事，不是这里的边界。
                .setUserAuthenticationRequired(false)
                .build()
        )
        return gen.generateKey()
    }

    /** @return 形如 `k1:...:...`；加密不可用（模拟器缺 Keystore 等）时抛出，由调用方决定怎么办 */
    fun encrypt(plain: String): String {
        val key = secretKey()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        return PREFIX +
            Base64.encodeToString(iv, Base64.NO_WRAP) + ":" +
            Base64.encodeToString(ct, Base64.NO_WRAP)
    }

    /**
     * @return 明文；**解不出来返回 null**（key 丢了 / 数据被改过 / 不是我们写的格式）。
     *         调用方必须把 null 当作"没有凭据"，不要回退到把密文当明文用。
     */
    fun decrypt(stored: String?): String? {
        if (stored == null || !stored.startsWith(PREFIX)) return null
        val parts = stored.substring(PREFIX.length).split(":")
        if (parts.size != 2) return null
        return try {
            val iv = Base64.decode(parts[0], Base64.NO_WRAP)
            val ct = Base64.decode(parts[1], Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(GCM_TAG_BITS, iv))
            String(cipher.doFinal(ct), Charsets.UTF_8)
        } catch (e: Exception) {
            android.util.Log.w("PjSecret", "凭据解密失败（Keystore key 可能已失效）：${e.javaClass.simpleName}")
            null
        }
    }

    /** Keystore key 万一不可用（极老设备/被系统清掉），让上层能降级成"不加密也能用"，但要显式知道 */
    fun available(): Boolean = try {
        secretKey()
        true
    } catch (e: Exception) {
        android.util.Log.w("PjSecret", "Keystore 不可用：${e.message}")
        false
    }
}