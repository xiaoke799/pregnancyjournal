package com.xiaoke799.pregnancyjournal.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.net.Tailnet
import kotlinx.coroutines.delay

/**
 * 内置组网（Tailscale）开关。
 *
 * 说明口径：内置的是 tailscale 的 userspace 实现（tsnet），只在本进程开一个 SOCKS5，
 * 只有发往 100.64/10、*.ts.net 的请求才走它 —— 不是整机 VPN。
 */
@Composable
fun TailnetCard(app: AppContainer) {
    val ctx = LocalContext.current
    var enabled by remember { mutableStateOf(app.prefs.tailnetEnabled) }
    var allTraffic by remember { mutableStateOf(app.prefs.tailnetAllTraffic) }
    var hostname by remember { mutableStateOf(app.prefs.tailnetHostname) }
    var authKey by remember { mutableStateOf(app.prefs.tailnetAuthKey) }
    var tick by remember { mutableStateOf(0) }
    var expanded by remember { mutableStateOf(false) }

    // 节点状态是 Go 侧对象，没有 Flow，只能轮询（1s 一次，界面停留时才有开销）
    LaunchedEffect(enabled, tick) {
        while (enabled) {
            delay(1000)
            tick++
        }
    }

    val status = if (enabled) Tailnet.status() else "idle"
    val authUrl = if (enabled) Tailnet.authUrl() else ""
    val socks = if (enabled) Tailnet.socksAddr() else ""
    val err = if (enabled) Tailnet.errorText() else ""

    SectionCard(
        title = "内置组网（Tailscale）",
        subtitle = "出门在外不用装 Tailscale 客户端，也能连家里 NAS",
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text("启用内置组网", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
                Text(
                    if (enabled && !Tailnet.available) "当前设备不支持" else statusText(status, socks),
                    style = MaterialTheme.typography.bodySmall,
                    color = if (status == "error") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Switch(
                checked = enabled,
                onCheckedChange = { on ->
                    enabled = on
                    app.prefs.tailnetEnabled = on
                    if (on) {
                        Tailnet.start(
                            ctx,
                            hostname.ifBlank { "孕程记-" + app.prefs.deviceName.ifBlank { "手机" } },
                            authKey,
                        )
                    } else {
                        Tailnet.stop()
                    }
                },
            )
        }

        if (!Tailnet.available) {
            Spacer(Modifier.height(8.dp))
            Text(
                "这台手机的 CPU 架构没有内置组网库（已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64，Android 8.0 及以上）。其余功能不受影响。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.error,
            )
        }

        if (enabled) {
            if (authUrl.isNotBlank()) {
                Spacer(Modifier.height(10.dp))
                Text(
                    "还没登录：点下面的按钮用浏览器登录一次，之后登录态会存在本机。",
                    style = MaterialTheme.typography.bodySmall,
                )
                Spacer(Modifier.height(8.dp))
                Button(
                    onClick = {
                        runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(authUrl))) }
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                ) { Text("打开 Tailscale 登录页面") }
            }

            if (err.isNotBlank() && status != "connected" && Tailnet.available) {
                Spacer(Modifier.height(8.dp))
                Text(err, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }

            Spacer(Modifier.height(6.dp))
            TextButton(onClick = { expanded = !expanded }) {
                Text(if (expanded) "收起设置" else "设备名 / 授权码 / 流量范围")
            }

            if (expanded) {
                Spacer(Modifier.height(4.dp))
                OutlinedTextField(
                    value = hostname,
                    onValueChange = { hostname = it; app.prefs.tailnetHostname = it },
                    label = { Text("设备名（在 tailnet 里显示的名字）") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                OutlinedTextField(
                    value = authKey,
                    onValueChange = { authKey = it; app.prefs.tailnetAuthKey = it },
                    label = { Text("Auth key（可留空，用浏览器登录）") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("所有请求都走组网", style = MaterialTheme.typography.bodyMedium)
                        Text(
                            "关闭时只有 100.x 地址和 *.ts.net 走组网，内网地址仍直连",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    Switch(
                        checked = allTraffic,
                        onCheckedChange = { allTraffic = it; app.prefs.tailnetAllTraffic = it },
                    )
                }
                Spacer(Modifier.height(8.dp))
                OutlinedButton(
                    onClick = {
                        Tailnet.stop()
                        Tailnet.start(
                            ctx,
                            hostname.ifBlank { "孕程记-" + app.prefs.deviceName.ifBlank { "手机" } },
                            authKey,
                        )
                        tick++
                    },
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(12.dp),
                ) { Text("重新启动组网") }
            }
        }

        Spacer(Modifier.height(8.dp))
        Text(
            "登录后把 NAS 地址换成 Tailscale 给的 100.x.y.z（端口还是 7801），" +
                "在外网也能直接同步。这是 App 内的 userspace 组网，不接管整机流量、不需要 VPN 授权。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

private fun statusText(status: String, socks: String): String = when (status) {
    "connected" -> "已连接" + if (socks.isNotBlank()) "（本地代理 $socks）" else ""
    // 组网自己说连着，但每 30 秒一次的自检打不通 NAS：多数是刚换网/刚掉线，Go 侧会自己重连，
    // 这里如实说明，别让人以为已经好了。
    "degraded" -> "网络抖动：探不通 NAS，正在自动重连" + if (socks.isNotBlank()) "（本地代理 $socks）" else ""
    "needs_login" -> "等待登录"
    "running" -> "启动中…"
    "starting" -> "启动中…"
    "error" -> "启动失败"
    else -> "未启用"
}