package com.xiaoke799.pregnancyjournal.net

import android.util.Log
import org.json.JSONObject
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException

/**
 * 局域网 UDP 自动发现（对应服务端 `services/lan-discovery.js`，默认端口 7802）。
 *
 * 协议（见 docs/mobile-sync-protocol.md「局域网自动发现」）：
 *  · 发出一个含 `PJ` 的 UDP 数据报（如 `PJ?1`）；
 *  · 通道开启时，服务端单播回 JSON：`{app, v, lan[], tailnet[], preferred, pairing_required, ...}`；
 *  · 应答里**没有任何秘密**，它只是省掉手抄 IP；拿到地址后仍要走配对码，不当身份凭证。
 *
 * 容错口径：广播在部分手机/路由上会被丢，所以连扫若干次；扫不到就返回 null，
 * 调用方退回手填 —— 发现是「顺手好用」，不是必需品。本方法阻塞，必须在 IO 线程调。
 */
object Disco {

    private const val TAG = "PjDisco"

    /** 收到的可用地址：优先局域网，其次组网。 */
    data class Found(val lan: List<String>, val tailnet: List<String>, val preferred: String)

    /**
     * @param port 服务端发现端口（默认 7802）
     * @param repeats 发送次数（首包可能丢，靠重复兜底）
     * @param gapMs 两次发送之间的间隔
     * @param timeoutMs 每次等待应答的超时
     * @return 首个有效应答；无应答 / 解析失败返回 null
     */
    fun discover(
        port: Int = 7802,
        repeats: Int = 3,
        gapMs: Long = 250,
        timeoutMs: Int = 1500,
    ): Found? {
        var socket: DatagramSocket? = null
        return try {
            socket = DatagramSocket(0)
            socket.broadcast = true
            socket.soTimeout = timeoutMs
            val probe = "PJ?1".toByteArray(Charsets.UTF_8)
            val broadcast = InetAddress.getByName("255.255.255.255")
            var found: Found? = null
            for (i in 0 until repeats) {
                socket.send(DatagramPacket(probe, probe.size, broadcast, port))
                val buf = ByteArray(1024)
                val reply = DatagramPacket(buf, buf.size)
                try {
                    socket.receive(reply)
                    found = parse(String(reply.data, 0, reply.length, Charsets.UTF_8))
                    if (found != null) break
                } catch (_: SocketTimeoutException) {
                    // 这次没回，等下一次重发兜底
                }
                if (i < repeats - 1) Thread.sleep(gapMs)
            }
            found
        } catch (e: Exception) {
            Log.w(TAG, "局域网发现失败：${e.javaClass.simpleName}")
            null
        } finally {
            try { socket?.close() } catch (_: Exception) { /* ignore */ }
        }
    }

    private fun parse(raw: String): Found? = runCatching {
        val o = JSONObject(raw)
        if (o.optString("app") != "pregnancyjournal") return@runCatching null
        fun arr(name: String): List<String> =
            o.optJSONArray(name)?.let { a ->
                (0 until a.length()).mapNotNull { a.optString(it).takeIf { x -> x.isNotBlank() } }
            } ?: emptyList()
        Found(arr("lan"), arr("tailnet"), o.optString("preferred").ifBlank { "lan" })
    }.getOrNull()

    /**
     * 从应答里挑一个可填的基地址。
     * 服务端把「和提问者同网段」那条排在最前；`preferred == "tailnet"` 时先取组网，否则先取局域网。
     */
    fun pickBase(found: Found?): String? = when {
        found == null -> null
        found.preferred == "tailnet" -> found.tailnet.firstOrNull() ?: found.lan.firstOrNull()
        else -> found.lan.firstOrNull() ?: found.tailnet.firstOrNull()
    }
}
