package com.xiaoke799.pregnancyjournal.ui

import android.graphics.Bitmap

/**
 * 「这张图在 NAS 上还在吗」的结论（第 177 轮），日记插图与相册共用一套。
 *
 * 为什么要单独有这个概念：手机侧 `cacheDir` 里的副本是**可以随时清掉的显示用副本**，
 * 只有 NAS 上那份才是数据。以前 App 只要磁盘上有副本就一次网络都不发，
 * 于是 NAS 上文件真没了，界面还一直显示得好好的 —— 用户会以为它已经安全躺在家里的 NAS 上。
 * 网页端由浏览器按 `no-cache` + ETag 自己校验（还在 304 / 没了 404 裂图），App 必须自己补这一步。
 */
enum class NasState {
    /** NAS 上那份与副本一致（或已被新内容替换，`bmp` 带新图） */
    OK,

    /** 服务端明确说 403/404/410：NAS 上这份确实没了 */
    GONE,

    /** 断网 / 5xx：这次问不到，保持现状（不能因为「问不到」就说人家删了） */
    UNKNOWN,
}

/**
 * @param bmp 服务端回了新内容（200）时带回来解码好的图，其余情况为 null（沿用已有副本）
 */
class NasVerdict(val state: NasState, val bmp: Bitmap? = null)
