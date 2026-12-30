package com.xiaoke799.pregnancyjournal.data

import java.util.Locale

/**
 * 体重单位偏好（第 256 轮，跟上游 `cdce0a8` / `d368c31` 的 `utils/weight-unit.ts`）。
 *
 * 【口径，别在本文件之外各算一遍】
 *   · 数据库 `daily_record.weight` **永远存 kg**（历史数据 / 统计 / 备份 / 导出 / 纪念册全都按 kg）；
 *   · 只在「录入 / 展示 / 统计」按当前设备偏好换算：**1 kg = 2 斤**；
 *   · 偏好存本机 `SharedPreferences`，键与网页端 `localStorage` 同名（`pj-weight-unit`），
 *     按设备走、不上云、两台手机互不影响；
 *   · 展示保留 1 位小数（`60.2 kg` / `120.4 斤`），录入值换算回 kg 保留 2 位（斤→kg 可能是 0.05 的倍数）。
 *
 * 【为什么范围要按单位分开】网页端 `weightInputBounds()`：kg 30–200、斤 60–400。
 * 斤显示成 30–200 明显不对（30 斤的孕妇不存在），所以输入框上下限跟着单位走；
 * 而**保存时的最终校验**仍按 kg 20–400（`saveWeight()`），单位选错时给一句
 * 「体重数值看起来不太对，请检查单位是否选对」—— 比「需在 20–400 之间」有用。
 */
object WeightU {
    const val KG = "kg"
    const val JIN = "jin"

    /** 网页端 `weightUnitLabel`：斤 / kg */
    fun label(unit: String): String = if (isJin(unit)) "斤" else "kg"

    fun isJin(unit: String): Boolean = unit == JIN

    /** 1 kg 等于当前单位下多少（kg=1，斤=2） */
    fun factor(unit: String): Double = if (isJin(unit)) 2.0 else 1.0

    private fun round(v: Double, digits: Int): Double {
        val p = Math.pow(10.0, digits.toDouble())
        return Math.round(v * p) / p
    }

    /** kg → 当前单位的展示 / 输入值（保留 1 位小数；空值返回 null） */
    fun display(kg: Double?, unit: String): Double? {
        if (kg == null || !kg.isFinite()) return null
        return round(kg * factor(unit), 1)
    }

    /** 当前单位的输入值 → kg（保留 2 位小数；非数字返回 null） */
    fun toKg(value: Double?, unit: String): Double? {
        if (value == null || !value.isFinite()) return null
        return round(value / factor(unit), 2)
    }

    /** 展示文本：如 `60.2 kg` / `120.4 斤`；没有值返回空串（网页 `formatWeightDisplay`） */
    fun displayText(kg: Double?, unit: String): String {
        val v = display(kg, unit) ?: return ""
        return "${num(v)} ${label(unit)}"
    }

    /** 输入框合理区间（按单位），网页 `weightInputBounds()` */
    fun bounds(unit: String): Pair<Double, Double> =
        if (isJin(unit)) 60.0 to 400.0 else 30.0 to 200.0

    /** 整数就不带小数点（`125 斤` 而不是 `125.0 斤`），否则保留 1 位（与网页 `weightDisplay` 一致） */
    fun num(v: Double): String =
        if (v == Math.floor(v) && Math.abs(v) < 1e9) v.toInt().toString()
        else String.format(Locale.CHINA, "%.1f", v)

    /** 输入框初始值（从库里 kg 换成当前单位；空/坏值给空串） */
    fun inputText(kg: Double?, unit: String): String = display(kg, unit)?.let { num(it) } ?: ""
}
