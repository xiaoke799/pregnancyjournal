package com.xiaoke799.pregnancyjournal

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock

/**
 * 第 414 轮（孪生）：开机补推的**前台短服务**。
 *
 * 为什么要有（真跑证据）：真重启现场（`adb reboot`，API 37 模拟器）——
 *  06:39:44.736 `Start proc 3618:… for broadcast {BootSyncReceiver}`
 *  06:39:45.138 `lowmemorykiller: Kill '…pregnancyjournal' (3618), oom_score_adj 200 … min watermark is breached`
 *  06:39:45.180 `Process … (pid <pid>) has died`
 * 进程从创建到被掐只活了 **367ms**，`PjBoot` 一行没打、meta 没写、队列一条没上。
 * 这就是 L-510 那句话变成事实：开机后不打开 App，改动确实一条也上不去，而且**没有任何痕迹**。
 *
 * 为什么是 `shortService` 而不是 `dataSync`：targetSdk 35 上 Android 15 起限制
 * 「从 BOOT_COMPLETED 起 dataSync 前台服务」；`shortService` 正是为「开机这类必须立刻做完的短活」
 * 设计的类型（几分钟上限，我们这里最多 20 秒），且系统抬升它的 oom 权重，正好躲开开机那一刻的 LMK。
 * 仍然不引任何第三方调度库、不加任何依赖（WorkManager / JobManager 都不进来）。
 *
 * 三条仍旧照旧：**幂等**（只 `requestSync()`，引擎自己会排队）、**可中断**（最多 20 秒就 `stopSelf()`，
 * 没跑完的交给退避重试与下次回前台）、**不吞异常**（起服务失败、引擎抛错都落 log，并退回接收器的老路径）。
 */
class BootSyncService : Service() {

    private val handler = Handler(Looper.getMainLooper())
    private var startedAt = 0L
    /** 前台短服务是否真的起来了；API 35+ 从 BOOT_COMPLETED 起 shortService 会被系统拒绝（见 onCreate） */
    private var fgsStarted = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        // 第 418 轮（孪生）：真重启现场证伪了第 414 轮的假设「shortService 可以从 BOOT_COMPLETED 起」。
        // 实测 API 37 抛 `ForegroundServiceStartNotAllowedException: FGS type shortService not allowed to
        // start from BOOT_COMPLETED!`，异常在 onCreate 里抛出 → FATAL → 进程被带走（系统随后弹
        // 「『孕程记』屡次停止运行」），这一轮补推连一行日志都留不下。
        // 所以必须自己接住：接不住就等于每次开机都崩一次。退回普通服务仍然够用 —— BOOT_COMPLETED
        // 这条广播给进程留了 20 秒临时允许名单（options.temporaryAppAllowlistDuration=20000）。
        fgsStarted = runCatching {
            ensureChannel()
            val n = buildNotification()
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            } else {
                startForeground(NOTIF_ID, n)
            }
            true
        }.getOrElse { e ->
            android.util.Log.w(
                TAG,
                "前台短服务被拒（${e.javaClass.simpleName}: ${e.message}）—— 退回普通服务，" +
                    "靠开机广播的 20 秒临时允许名单把这一轮跑完",
            )
            false
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.getStringExtra(EXTRA_ACTION) ?: Intent.ACTION_BOOT_COMPLETED
        val app = applicationContext as? PjApp
        if (app == null) {
            android.util.Log.w(TAG, "开机补推跳过：applicationContext 不是 PjApp")
            stopSelf()
            return START_NOT_STICKY
        }
        startedAt = SystemClock.elapsedRealtime()
        android.util.Log.i(TAG, "开机补推开始 action=$action fgs=$fgsStarted")
        runCatching { app.container.sync.noteBootPushBegin(action) }
            .onFailure { android.util.Log.w(TAG, "留痕 begin 失败：${it.message}") }
        runCatching { app.container.sync.requestSync() }.onFailure {
            android.util.Log.w(TAG, "补推 kick 失败：${it.message}")
        }
        handler.postDelayed({ poll(app) }, 200L)
        return START_NOT_STICKY
    }

    private fun poll(app: PjApp) {
        val elapsed = SystemClock.elapsedRealtime() - startedAt
        val running = runCatching { app.container.sync.isRunning() }.getOrDefault(false)
        if (!running) {
            android.util.Log.i(TAG, "开机补推结束（${elapsed}ms，引擎已空闲）")
            finish(app, elapsed)
            return
        }
        if (elapsed >= MAX_MS) {
            android.util.Log.w(TAG, "开机补推到点（${elapsed}ms，引擎仍在跑）—— 交给退避重试 / 下次回前台")
            finish(app, elapsed)
            return
        }
        handler.postDelayed({ poll(app) }, 200L)
    }

    private fun finish(app: PjApp, elapsed: Long) {
        runCatching { app.container.sync.noteBootPushEnd(elapsed) }
            .onFailure { android.util.Log.w(TAG, "留痕 end 失败：${it.message}") }
        handler.removeCallbacksAndMessages(null)
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    private fun ensureChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return
        val ch = NotificationChannel(CHANNEL_ID, "开机补推", NotificationManager.IMPORTANCE_MIN)
        ch.description = "开机后把还没传的改动同步到 NAS，跑完即消失"
        ch.setShowBadge(false)
        nm.createNotificationChannel(ch)
    }

    private fun buildNotification(): Notification {
        val b = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return b.setContentTitle("孕程记正在同步")
            .setContentText("开机后把还没传的改动传上去")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val TAG = "PjBoot"
        const val EXTRA_ACTION = "pj_boot_action"
        private const val CHANNEL_ID = "pj_boot_sync"
        private const val NOTIF_ID = 414
        /** 比接收器的 8.5 秒窗口给得更宽：前台服务不受广播 10 秒限制，但也别久留 */
        private const val MAX_MS = 20_000L
    }
}
