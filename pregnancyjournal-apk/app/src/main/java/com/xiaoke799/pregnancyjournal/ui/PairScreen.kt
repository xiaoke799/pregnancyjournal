package com.xiaoke799.pregnancyjournal.ui

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Favorite
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.material3.Icon
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.xiaoke799.pregnancyjournal.data.AppContainer
import com.xiaoke799.pregnancyjournal.data.strings
import com.xiaoke799.pregnancyjournal.net.ApiClient
import com.xiaoke799.pregnancyjournal.net.Disco
import com.xiaoke799.pregnancyjournal.net.Tailnet
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun PairScreen(app: AppContainer) {
    val status by app.sync.status.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()

    var base by remember { mutableStateOf(app.prefs.baseUrl.ifBlank { "http://192.168.1.100:7801" }) }
    var code by remember { mutableStateOf("") }
    var name by remember {
        mutableStateOf(app.prefs.deviceName.ifBlank { (Build.MODEL ?: "Android").ifBlank { "Android" } })
    }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var discovering by remember { mutableStateOf(false) }
    var discoMsg by remember { mutableStateOf<String?>(null) }

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Spacer(Modifier.height(28.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            Surface(shape = RoundedCornerShape(18.dp), color = MaterialTheme.colorScheme.primaryContainer) {
                Icon(
                    Icons.Outlined.Favorite,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary,
                    modifier = Modifier.padding(12.dp),
                )
            }
            Spacer(Modifier.width(14.dp))
            Column {
                Text("孕程记", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                Text(
                    "连接家里的 NAS",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        if (status.lastError != null && status.lastError!!.contains("令牌")) {
            Surface(
                shape = RoundedCornerShape(12.dp),
                color = MaterialTheme.colorScheme.error.copy(alpha = 0.1f),
            ) {
                Text(
                    "设备令牌已失效（可能被撤销），请重新配对。",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.error,
                    modifier = Modifier.padding(12.dp),
                )
            }
        }

        SectionCard(
            title = "配对这台手机",
            subtitle = "在 NAS 网页端「设置 → 手机客户端」开启通道并生成 6 位配对码。",
        ) {
            LabeledInput(
                "NAS 地址",
                base,
                keyboardType = KeyboardType.Uri,
                supporting = "填一个就行：在家填 192.168.x.x:7801，出门配 100.x 组网地址；配对后会自动记下另一条。NAS 开了 HTTPS 就填 https://…:7801（自签证书首次连接会自动记住指纹）",
                onValueChange = { base = it; error = null },
            )
            // 局域网 UDP 自动发现：扫到就回填地址，扫不到退回手输（发现只是省事，不是凭证）
            OutlinedButton(
                onClick = {
                    discovering = true
                    discoMsg = null
                    scope.launch {
                        val found = withContext(Dispatchers.IO) { Disco.discover() }
                        val addr = Disco.pickBase(found)
                        if (addr != null) {
                            base = ApiClient.normalizeBase(addr)
                            discoMsg = "已在局域网找到 NAS，核对后点「配对并连接」"
                        } else {
                            discoMsg = "没在局域网扫到 NAS（确认通道已开启、手机与 NAS 同一 Wi-Fi），仍可手动填写"
                        }
                        discovering = false
                    }
                },
                enabled = !busy && !discovering,
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
            ) {
                if (discovering) {
                    CircularProgressIndicator(
                        Modifier.width(20.dp).height(20.dp),
                        strokeWidth = 2.dp,
                    )
                    Spacer(Modifier.width(10.dp))
                }
                Text(if (discovering) "正在扫描局域网…" else "自动发现 NAS")
            }
            discoMsg?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            // 不在家（没有家里 Wi-Fi）也能首次配对：未配对页直接开内置组网，再填 100.x 组网地址（P3-118）
            PairTailnetCard(app, typedBase = base)
            Spacer(Modifier.height(12.dp))
            LabeledInput(
                "6 位配对码",
                code,
                keyboardType = KeyboardType.Number,
                supporting = "5 分钟内有效，用一次即作废",
                // 先折半角再挑数字：中文输入法能打出全角 `１２３４５６`，
// `Char.isDigit()` 认它是数字，原样发给服务端却匹配不上 —— 用户只会看到"配对码无效"。
                onValueChange = {
                    code = ApiClient.halfWidth(it).filter { ch -> ch in '0'..'9' }.take(6)
                    error = null
                },
            )
            Spacer(Modifier.height(12.dp))
            LabeledInput(
                "设备名称",
                name,
                keyboardType = KeyboardType.Text,
                supporting = "在 NAS 的设备列表里显示这个名字",
                onValueChange = { name = it },
            )

            error?.let {
                Spacer(Modifier.height(10.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
            }

            Spacer(Modifier.height(16.dp))
            Button(
                onClick = {
                    if (base.isBlank()) {
                        error = "先填 NAS 地址"
                        return@Button
                    }
                    if (code.length != 6) {
                        error = "配对码是 6 位数字"
                        return@Button
                    }
                    busy = true
                    error = null
                    scope.launch {
                        try {
                            val normalized = ApiClient.normalizeBase(base)
                            // 明文闸门：公网 IPv4 字面量走 http 会把令牌/签名密钥与孕产数据在公网链路
                            // 明文暴露，配对页拦下；内网/回环/组网/域名/IPv6 不在此列（保守放行）。
                            if (normalized.startsWith("http://") &&
                                !com.xiaoke799.pregnancyjournal.net.Endpoints.isCleartextSafeTarget(normalized)
                            ) {
                                error = "公网地址不能用 http 明文：令牌、签名密钥和孕产数据会在公网链路暴露，请改用 HTTPS；内网/组网地址才可用 http。"
                                return@launch
                            }
                            val data = withContext(Dispatchers.IO) {
                                // 配对这一步允许「重钉一次」证书：NAS 换了新证书时旧指纹还对在本机，
                                // 光靠设置页清不掉（没配对就没有设置页）。手里有 6 位配对码＝带外确认过。
                                com.xiaoke799.pregnancyjournal.net.NasTls.allowRetrustOnce()
                                app.api.pair(normalized, code.trim(), name.trim().ifBlank { "Android" })
                            }
                            val token = data.optString("token")
                            if (token.isBlank()) throw IllegalStateException("服务器没有返回设备令牌")
                            val signKey = data.optString("sign_key")
                            if (signKey.isBlank()) throw IllegalStateException("服务器没有返回请求签名密钥（sign_key），请升级 NAS 端到 0.0.39+")
                            // 服务端会把自己当前的可用地址一并给过来（services/lan-info.js）：
                            // 以后在家里先试局域网、出门再走组网，用户不用去路由器后台抄 IP。
                            val server = data.optJSONObject("server")
                            val lanList = server?.optJSONArray("lan")?.strings()?.firstOrNull().orEmpty()
                            val tsList = server?.optJSONArray("tailnet")?.strings()?.firstOrNull().orEmpty()
                            val pairIsTailnet = com.xiaoke799.pregnancyjournal.net.Endpoints.isTailnet(normalized)
                            app.prefs.savePairing(
                                baseUrl = normalized,
                                token = token,
                                deviceId = data.optString("device_id"),
                                signKey = signKey,
                                name = data.optString("name").ifBlank { name },
                                lanBase = lanList.ifBlank { if (!pairIsTailnet) normalized else "" },
                                tailnetBase = tsList.ifBlank { if (pairIsTailnet) normalized else "" },
                            )
                            // 配对响应里的 tailnet 地址是「权威值」：组网此刻若已起着（配对页开了开关），
                            // 把 tsnet 的 30 秒自检目标从手填地址换成它（P3-108：以前只在 start 那刻读一次）
                            Tailnet.refreshProbe(app.prefs)
                            // 换了服务器：把本地镜像（sync_row）与同步游标一起清掉（第 105 轮）。
                            // 不清的话，上一台服务器的 `since` 会继续用在新服务器上 ——
                            // 「比游标旧」的行一条都下不来，表现成换了 NAS 之后记录页 / 日记页
                            // 突然空了一大半。待上传的 outbox 不清，留给下一次 push。
                            app.sync.resetLocalMirrorForPairing()
                            // 配对成功后本屏马上会被 AppRoot 换掉，它的协程作用域随之取消，
                            // 所以首次同步交给 SyncEngine 自己的后台作用域，别在这里 await
                            app.sync.requestSync()
                        } catch (e: Exception) {
                            val raw = e.message ?: "配对失败"
                            // 第 461 轮：`SocketTimeoutException` 的 message 是英文「Read timed out」，
                            // 首启配对撞上 NAS 慢响应时，用户看到的就是这串英文 —— 既不像错误也不像提示。
                            // 这里把两类最常见的原文翻成人话，其它照原样抛（服务端 message 本来就是中文）。
                            val msg = when {
                                raw.contains("timed out", true) || raw.contains("timeout", true) || raw.contains("超时") ->
                                    "连接超时：NAS 那边还在准备通道（首次配对可能要 30～60 秒），稍等几秒再点一次「配对并连接」"
                                raw.contains("Unable to resolve host", true) ||
                                    raw.contains("Failed to connect", true) ||
                                    raw.contains("unreachable", true) ||
                                    raw.contains("ECONNREFUSED", true) ->
                                    "连不上 NAS：${ApiClient.normalizeBase(base)} 这个地址没应答，确认手机和 NAS 在同一网络（或组网已连上）"
                                else -> raw
                            }
                            // 填的是 100.x 组网地址却没开内置组网：把原因说明白，别只抛「连接超时」
                            val hint = if (!app.prefs.tailnetEnabled && Tailnet.parseTailnetBase(base) != null) {
                                "。如果是出门在外：先打开上面的「不在家？先启用内置组网」开关并登录一次"
                            } else ""
                            error = msg + hint
                        } finally {
                            busy = false
                        }
                    }
                },
                enabled = !busy,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp),
                shape = RoundedCornerShape(14.dp),
            ) {
                if (busy) {
                    CircularProgressIndicator(
                        Modifier.width(20.dp).height(20.dp),
                        color = MaterialTheme.colorScheme.onPrimary,
                        strokeWidth = 2.dp,
                    )
                } else {
                    Text("配对并连接")
                }
            }
            // 第 461 轮：配对请求在 NAS 端实测要 44 秒（首启只会更慢），以前按钮转个圈就没有下文，
            // 用户以为点空了会反复点、甚至退出 —— 这里补一句明确的等待预期，和 120 秒读超时配套。
            if (busy) {
                Spacer(Modifier.height(8.dp))
                Text(
                    "正在连 NAS，首次配对最长约 1 分钟，请别退出…",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }

        SectionCard(title = "配对前要做的三件事") {
            Step("1", "在 NAS 上打开孕程记网页端，进入「设置 → 手机客户端」。")
            Step("2", "打开通道开关（默认是关的），确认允许内网/组网来源。")
            Step("3", "点「生成配对码」，把 6 位数字填到上面。")
            Spacer(Modifier.height(6.dp))
            Text(
                "手机客户端通道默认不监听；开启后只接受内网或 Tailscale 组网来源，公网来源会被拒绝。",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }

        Text(
            "孕程记是开源项目（Apache-2.0）。本 App 只与你自己填写的 NAS 通信，没有第三方服务器，" +
                "不采集个人信息的任何字段。",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun Step(no: String, text: String) {
    Row(Modifier.padding(vertical = 4.dp)) {
        Surface(shape = RoundedCornerShape(50), color = MaterialTheme.colorScheme.primaryContainer) {
            Text(
                no,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(horizontal = 8.dp, vertical = 3.dp),
                color = MaterialTheme.colorScheme.onPrimaryContainer,
            )
        }
        Spacer(Modifier.width(10.dp))
        Text(text, style = MaterialTheme.typography.bodyMedium)
    }
}