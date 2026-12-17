package com.xiaoke799.pregnancyjournal.ui

import android.media.MediaPlayer
import android.view.SurfaceHolder
import android.view.SurfaceView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.delay
import java.io.File

/**
 * 相册里的视频播放（对齐网页端 `<video controls>` 的最小可用版）。
 *
 * 【为什么先下载再播】网页端是浏览器直接吃 `/api/v1/photos/:id/file` 的流；手机端这套接口
 * 每个请求都要 HMAC 签名，而 MediaPlayer 一次播放会发好几个带 Range 的请求，nonce 只能用一次
 * （见 `services/device-sign.js`），第二个就会 401。所以由 `ApiClient.photoDownloadTo` 先把文件
 * 落到 cacheDir，这里只播本地文件 —— 顺带离线也能回看，代价是点开要等一下。
 *
 * 【放不出来怎么办】HEVC 等编码 MediaPlayer 解不了（网页端同样会提示「当前浏览器无法播放」），
 * 这里走 `onError` 让上层改显示「去网页端看」的兜底文案，不假装成功。
 */
@Composable
fun VideoPlayer(
    file: File,
    modifier: Modifier = Modifier,
    onError: (String) -> Unit,
) {
    var player by remember(file) { mutableStateOf<MediaPlayer?>(null) }
    var prepared by remember(file) { mutableStateOf(false) }
    var playing by remember(file) { mutableStateOf(false) }
    var positionMs by remember(file) { mutableLongStateOf(0L) }
    var durationMs by remember(file) { mutableLongStateOf(0L) }
    var dragging by remember(file) { mutableStateOf(false) }
    var dragTo by remember(file) { mutableLongStateOf(0L) }
    val ctx = LocalContext.current

    DisposableEffect(file) {
        onDispose {
            runCatching { player?.release() }
            player = null
        }
    }

    // 播放状态靠轮询同步（MediaPlayer 没有「进度/状态变化」回调）。**不能只在 playing 时轮询**：
    // 刚 `start()` 那一刻 `isPlaying` 可能还是 false，若据此把 playing 置回 false，轮询就再也不跑了，
    // 界面会一直停在 00:00（本轮真机踩过）。所以只要 prepared 就持续采样，用播放器的真实状态回写。
    LaunchedEffect(player, prepared) {
        if (player == null || !prepared) return@LaunchedEffect
        while (true) {
            val p = player ?: break
            if (!dragging) positionMs = runCatching { p.currentPosition.toLong() }.getOrDefault(positionMs)
            playing = runCatching { p.isPlaying }.getOrDefault(false)
            durationMs = runCatching { p.duration.toLong() }.getOrDefault(durationMs)
            delay(400)
        }
    }

    Column(modifier) {
        Box(
            Modifier.fillMaxWidth().aspectRatio(16f / 9f)
                .clip(RoundedCornerShape(12.dp)).background(Color.Black),
            contentAlignment = Alignment.Center,
        ) {
            AndroidView(
                modifier = Modifier.fillMaxSize(),
                factory = { c ->
                    SurfaceView(c).apply {
                        holder.addCallback(object : SurfaceHolder.Callback {
                            override fun surfaceCreated(holder: SurfaceHolder) {
                                runCatching {
                                    val mp = player ?: MediaPlayer().also { player = it }
                                    mp.setDisplay(holder)
                                    mp.setDataSource(file.absolutePath)
                                    mp.setOnErrorListener { _, _, _ ->
                                        // 只说原因，外层拼成「这段视频这台手机放不出来：…」（与下载失败共用一套兜底）
                                        onError("编码不受支持或文件已损坏")
                                        true
                                    }
                                    mp.setOnCompletionListener {
                                        // 播完停在结尾那一帧（和网页端 `<video>` 一样显示 00:05 + ▶）。
                                        // ⚠️ 这里**不要** seekTo(0)：PlaybackCompleted 态里的 seek 是异步的，
                                        // 紧接着用户点「播放」再 start() 会落在过渡态里，被 runCatching 吞掉 ——
                                        // 表现就是「点播放没反应、时间一直停在 00:00」（本轮真机踩过）。
                                        // 留在 PlaybackCompleted 态时 start() 本身就会从开头重播。
                                        playing = false
                                    }
                                    mp.setOnPreparedListener { it.start(); prepared = true; playing = true }
                                    mp.prepareAsync()
                                }.onFailure { onError(it.message ?: "视频读取失败") }
                            }

                            override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) {}

                            override fun surfaceDestroyed(holder: SurfaceHolder) {
                                runCatching { player?.takeIf { it.isPlaying }?.pause() }
                            }
                        })
                    }
                },
            )
            if (!prepared) {
                Text("准备中…", color = Color.White.copy(alpha = 0.85f), style = MaterialTheme.typography.bodySmall)
            }
        }

        Spacer(Modifier.height(10.dp))
        Row(
            Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            IconButton(
                onClick = {
                    val p = player ?: return@IconButton
                    if (!prepared) return@IconButton
                    runCatching {
                        // 不用 `isPlaying` 反推：它在 start()/seekTo() 之后有延迟，按它赋值会让图标来回跳
                        if (p.isPlaying) { p.pause(); playing = false } else { p.start(); playing = true }
                    }
                },
                modifier = Modifier.size(36.dp).clip(CircleShape).background(Color.White.copy(alpha = 0.14f)),
            ) {
                Icon(
                    if (playing) Icons.Filled.Pause else Icons.Filled.PlayArrow,
                    contentDescription = if (playing) "暂停" else "播放",
                    tint = Color.White,
                )
            }
            Slider(
                value = ((if (dragging) dragTo else positionMs).coerceAtLeast(0L).toFloat()),
                onValueChange = { dragging = true; dragTo = it.toLong() },
                onValueChangeFinished = {
                    runCatching { player?.seekTo(dragTo.toInt()) }
                    positionMs = dragTo
                    dragging = false
                },
                valueRange = 0f..(durationMs.takeIf { it > 0 }?.toFloat() ?: 1f),
                colors = SliderDefaults.colors(
                    thumbColor = Color.White,
                    activeTrackColor = MaterialTheme.colorScheme.primary,
                    inactiveTrackColor = Color.White.copy(alpha = 0.25f),
                ),
                modifier = Modifier.weight(1f),
            )
            Text(
                "${clock(positionMs)} / ${clock(durationMs)}",
                color = Color.White.copy(alpha = 0.8f),
                style = MaterialTheme.typography.labelSmall,
            )
        }
    }

}

private fun clock(ms: Long): String {
    if (ms <= 0) return "00:00"
    val total = ms / 1000
    val m = total / 60
    val s = total % 60
    return "%02d:%02d".format(m, s)
}
