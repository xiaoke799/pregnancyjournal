package com.xiaoke799.pregnancyjournal

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/**
 * 第 262 轮：**开机补推**（缺口项 —— 任务口径里「补推触发点：开机、回前台、网络由断到通、手动」
 * 之前只落了后三个；手机重启后不打开 App，outbox 里积的改动就一条也不会上去）。
 *
 * 为什么不引 WorkManager / JobScheduler：任务口径明确「不引第三方调度库、不加新依赖」，
 * 而 `BOOT_COMPLETED` 是系统本身就发的普通广播，不需要任何调度框架。
 *
 * 三条必须守住的：
 *  · **幂等**：这里只是 `sync.requestSync()`；引擎自己有一轮在跑就只「记一次补跑」，
 *    开机广播即使被系统重复投递（某些 ROM 会发 QUICKBOOT_POWERON）也只会多记一次补跑，不会两份并发；
 *  · **可中断**：接收器最多占用 8.5 秒（`goAsync()` 的 10 秒窗口内），到点就 `finish()`；
 *    没跑完的推送由引擎的退避重试 / 下次回前台接着来，绝不在这里把广播撑到 ANR；
 *  · **不吞异常**：容器初始化、`requestSync` 抛错都要落一条 log —— 静默失败会让「开机补推」
 *    变成一个永远没人知道坏没坏的黑盒。
 *
 * 为什么不用 `LOCKED_BOOT_COMPLETED`：本地库与 Keystore 主密钥都在**凭据加密存储**里，
 * 开机后到用户第一次解锁之前都读不到，那个时点去同步只会拿不到密钥。`BOOT_COMPLETED`
 * 是在解锁之后才发的，正好是可用的最早时点。
 */
class BootSyncReceiver : BroadcastReceiver() {

    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action != Intent.ACTION_BOOT_COMPLETED &&
            action != Intent.ACTION_MY_PACKAGE_REPLACED &&
            action != ACTION_QUICKBOOT
        ) {
            return
        }
        val app = context.applicationContext as? PjApp
        if (app == null) {
            android.util.Log.w(TAG, "开机补推跳过：applicationContext 不是 PjApp")
            return
        }

        // 未配对时同步没有意义（也是 SyncEngine.requestSync 的第一道闸），直接返回不占广播窗口
        val paired = runCatching { app.container.prefs.isPaired }.getOrElse {
            android.util.Log.w(TAG, "开机补推跳过：读配对状态失败 ${it.message}")
            false
        }
        if (!paired) {
            android.util.Log.i(TAG, "开机补推跳过：这台设备还没配对")
            return
        }

        android.util.Log.i(TAG, "开机补推开始 action=$action")

        // 第 414 轮（孪生）：真重启现场 —— 普通广播接收器的进程从创建到被 LMK 掐掉只活了 367ms
        // （oom_score_adj 200，开机那一刻内存最紧），一句日志都没来得及打，队列一条没上。
        // 所以先起一个前台短服务（`shortService`，系统会抬 oom 权重），跑完自己 stopSelf。
        // 系统若拒绝（部分 ROM 限制后台起前台服务），退回下面老的 goAsync 路径，不许因此彻底不推。
        val serviceStart = runCatching {
            androidx.core.content.ContextCompat.startForegroundService(
                context,
                Intent(context, BootSyncService::class.java)
                    .putExtra(BootSyncService.EXTRA_ACTION, action),
            )
        }
        if (serviceStart.isSuccess) {
            android.util.Log.i(TAG, "开机补推交给前台短服务（$action）")
            return
        }
        android.util.Log.w(TAG, "前台短服务起不来（${serviceStart.exceptionOrNull()?.message}），退回 goAsync")

        val pending = goAsync()
        val startedAt = SystemClock.elapsedRealtime()
        // 第 303 轮（孪生）：开局就留痕。后面不管是被冻结、断网、还是引擎跑到一半被系统掐掉，
        // 设置页那句「开机补推 HH:MM 没传完（剩 N 条）」都能对上这一刻。
        runCatching { app.container.sync.noteBootPushBegin(action) }
            .onFailure { android.util.Log.w(TAG, "开机补推留痕 begin 失败：${it.message}") }

        runCatching { app.container.sync.requestSync() }.onFailure {
            android.util.Log.w(TAG, "开机补推 kick 失败：${it.message}")
        }

        val main = Handler(Looper.getMainLooper())
        val maxMs = 8_500L
        fun poll() {
            val elapsed = SystemClock.elapsedRealtime() - startedAt
            val running = runCatching { app.container.sync.isRunning() }.getOrDefault(false)
            if (!running) {
                android.util.Log.i(TAG, "开机补推结束（${elapsed}ms，引擎已空闲）")
                runCatching { app.container.sync.noteBootPushEnd(elapsed) }
                runCatching { pending.finish() }
                return
            }
            if (elapsed >= maxMs) {
                android.util.Log.w(TAG, "开机补推到点（${elapsed}ms，引擎仍在跑）—— 交给退避重试 / 下次回前台")
                // 到点还没跑完同样算「没传完」：置一条欠账，下次冷启/回前台不吃静默闸门。
                runCatching { app.container.sync.noteBootPushEnd(elapsed) }
                runCatching { pending.finish() }
                return
            }
            main.postDelayed({ poll() }, 200L)
        }
        main.postDelayed({ poll() }, 200L)
    }

    private companion object {
        const val TAG = "PjBoot"
        /** 少数 ROM（部分国产系统 / 模拟器镜像）额外发的快速开机广播，语义与 BOOT_COMPLETED 相同 */
        const val ACTION_QUICKBOOT = "android.intent.action.QUICKBOOT_POWERON"
    }
}
