package com.xiaoke799.pregnancyjournal.data

import org.json.JSONArray
import org.json.JSONObject

/** org.json 的空值处理太啰嗦，统一收在这里：取不到 / 是 null 都给 null，不要 "null" 字符串 */
fun JSONObject.str(key: String): String? {
    if (!has(key) || isNull(key)) return null
    val v = optString(key)
    return v.ifBlank { null }
}

fun JSONObject.num(key: String): Double? {
    if (!has(key) || isNull(key)) return null
    val d = optDouble(key, Double.NaN)
    return if (d.isNaN()) null else d
}

fun JSONObject.intOrNull(key: String): Int? = num(key)?.toInt()

fun JSONObject.flag(key: String): Boolean = num(key)?.toInt() == 1

fun JSONObject.putNullable(key: String, value: Any?) {
    put(key, value ?: JSONObject.NULL)
}

/** 取数组里的对象，跳过坏数据而不是整段崩掉 */
fun JSONArray.objects(): List<JSONObject> {
    val out = ArrayList<JSONObject>(length())
    for (i in 0 until length()) {
        optJSONObject(i)?.let { out += it }
    }
    return out
}

fun JSONArray.strings(): List<String> {
    val out = ArrayList<String>(length())
    for (i in 0 until length()) {
        optString(i)?.takeIf { it.isNotBlank() }?.let { out += it }
    }
    return out
}