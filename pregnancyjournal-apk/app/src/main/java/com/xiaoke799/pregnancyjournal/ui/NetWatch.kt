package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue

/**
 * 「网络恢复过一次」的计数器 —— 全 App 一份（第 162 轮提出，163 轮修口径，164 轮收成全局）。
 *
 * 为什么需要它：App 是「离线照样能用」的定位 —— 断网进页面时各页都会退到本地缓存并标一句「离线」，
 * 图片则直接裂成占位。但退下去之后没有回来的路：唯一的复活信号是「同步成功」，而同步只在
 * App 起动 / 设置页手点 / 容器节拍时才跑，页面停在那儿就永远没人跑它（第 161 轮在产检页踩到）。
 * 所以在页面级挂一个信号，网络一恢复就让页面自己重开一轮、让裂开的图自己重拉。
 *
 * 三条口径：
 *   · 只当**次数**用，不当**状态**用 —— 每次真正的 `onAvailable` 加 1，哪怕此时其实还是连不上 NAS
 *     （局域网不通 ≠ 没有默认网络），重试失败也只是再退回去；
 *   · **注册那一刻已经连着网** ⇒ 框架紧接着回报的那次 `onAvailable` 是「现状」不是「恢复」，吞掉一次。
 *     不吞的代价是实测出来的（第 163 轮）：每个页面进一次就白跑一轮 —— 产检页多一条 `/dates`，
 *     清单页多一次 `POST /checklists/ensure-defaults`，App 起动还多一轮同步（08:14:49 那条 pull）。
 *   · 注册那一刻**本来是断的** ⇒ 那次 `onAvailable` 就是真的恢复，必须算 ——
 *     「飞行模式冷启动进页面、再关飞行模式」这条现场全靠它，不能一律吞第一次。
 *
 * 第 164 轮为什么从「每页各注册一个回调」收成全局一份：日记正文一屏可能十几张插图、
 * 相册一屏几十个瓦片，每张图都要一个「网络恢复了再试一次」的 key。原来那种写法要每张图
 * 各注册一个 `ConnectivityManager` 回调（几十个回调互相重复），现在回调只剩
 * `AppContainer.watchNetwork` 里那一个（它本来就有），这里只留一个可被 Compose 观察的计数。
 * 吞首次的口径一并搬过去了 —— 那个回调在 App 起动时注册，正是「注册那一刻」的判定点。
 *
 * 用法：`val epoch = rememberNetworkRestart()` → 进 `LaunchedEffect` 的 key；
 * 只读它做 key，不要拿它判断「在线/离线」。
 */
object NetEpoch {
    var epoch by mutableStateOf(0)
        private set

    /** 只该由 `AppContainer.watchNetwork` 的网络回调调（那边已 post 到主线程） */
    fun bump() {
        epoch += 1
    }
}

/** 读当前计数（组合内调用才会随网络恢复重组）。 */
@Composable
fun rememberNetworkRestart(): Int = NetEpoch.epoch
