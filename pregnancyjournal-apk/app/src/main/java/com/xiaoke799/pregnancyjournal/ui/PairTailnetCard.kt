package com.xiaoke799.pregnancyjournal.ui

import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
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
 * 未配对就能用的「内置组网（Tailscale）」开关（P3-118）。
 *
 * 之前这个开关只在「已配对 → 设置」里，未配对时 AppRoot 只渲染 PairScreen，
 * 设置页根本到不了 —— 人在外面（蜂窝、没有家里 Wi-Fi）第一次装 App 时
 * 只能填局域网地址，怎么都连不上。现在配对页直接能开：开 → 登录一次 →
 * NAS 地址填 NAS 的 100.x 组网地址 → 配对。
 *
 * 自检目标（tsnet 每 30 秒探一次的那条）跟着地址栏里填的 100.x 走：
 * 未配对时 prefs 里还没有 tailnetBase，不传的话 Go 侧会退回写死的默认地址，
 * 换一台 NAS / 换一个 tailnet 就探错地方（P3-108 同类）。
 */
@Composable
fun PairTailnetCard(app: AppContainer, typedBase: String) {
    val ctx = LocalContext.current
    var enabled by remember { mutableStateOf(app.prefs.tailnetEnabled) }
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

    // 地址栏里填的若是 100.x / *.ts.net，就把它当自检目标（不用重启组网）
    LaunchedEffect(enabled, typedBase) {
        if (enabled) Tailnet.parseTailnetBase(typedBase)?.let { (h, p) -> Tailnet.setProbe(h, p) }
    }

    val status = if (enabled) Tailnet.status() else "idle"
    val authUrl = if (enabled) Tailnet.authUrl() else ""
    val socks = if (enabled) Tailnet.socksAddr() else ""
    val err = if (enabled) Tailnet.errorText() else ""

    Spacer(Modifier.height(4.dp))
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("不在家？先启用内置组网", style = MaterialTheme.typography.bodyLarge, fontWeight = FontWeight.Medium)
            Text(
                if (enabled && !Tailnet.available) "当前设备不支持" else pairStatusText(status, socks),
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
                        hostname.ifBlank { Tailnet.defaultHostname(app.prefs.deviceName) },
                        authKey,
                        probe = Tailnet.parseTailnetBase(typedBase),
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
            "这台手机的 CPU 架构没有内置组网库（已覆盖 arm64-v8a / armeabi-v7a / x86 / x86_64，Android 8.0 及以上）。不在家时可连家里 Wi-Fi 再配对。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.error,
        )
    }

    if (enabled) {
        if (authUrl.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                "还没登录：点下面的按钮用浏览器登录一次 Tailscale（要和 NAS 在同一个 tailnet 账号下），之后登录态会存在本机。",
                style = MaterialTheme.typography.bodySmall,
            )
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = { runCatching { ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(authUrl))) } },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            ) { Text("打开 Tailscale 登录页面") }
        }

        if (err.isNotBlank() && status != "connected" && Tailnet.available) {
            Spacer(Modifier.height(8.dp))
            Text(err, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
        }

        if (status == "connected") {
            Spacer(Modifier.height(8.dp))
            Text(
                "组网已连上：NAS 地址填 NAS 的 100.x 组网地址（端口还是 7801，在 NAS 网页端「设置 → 手机客户端」能看到）。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        Spacer(Modifier.height(4.dp))
        TextButton(onClick = { expanded = !expanded }) {
            Text(if (expanded) "收起设置" else "设备名 / 授权码")
        }
        if (expanded) {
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
            OutlinedButton(
                onClick = {
                    Tailnet.stop()
                    Tailnet.start(
                        ctx,
                        hostname.ifBlank { Tailnet.defaultHostname(app.prefs.deviceName) },
                        authKey,
                        probe = Tailnet.parseTailnetBase(typedBase),
                    )
                    tick++
                },
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(12.dp),
            ) { Text("重新启动组网") }
        }
    }

    Spacer(Modifier.height(4.dp))
    Text(
        "内置的是 App 内的 userspace 组网（不接管整机流量、不需要 VPN 授权）：开着它，手机在蜂窝数据下也能连 NAS 的 100.x 组网地址。",
        style = MaterialTheme.typography.bodySmall,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
    )
}

private fun pairStatusText(status: String, socks: String): String = when (status) {
    "connected" -> "已连接" + if (socks.isNotBlank()) "（本地代理 $socks）" else ""
    "degraded" -> "网络抖动：探不通 NAS，正在自动重连"
    "needs_login" -> "等待登录"
    "running", "starting" -> "启动中…"
    "error" -> "启动失败"
    else -> "未启用"
}