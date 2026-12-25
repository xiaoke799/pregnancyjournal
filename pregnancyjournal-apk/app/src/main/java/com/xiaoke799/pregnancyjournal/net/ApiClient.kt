package com.xiaoke799.pregnancyjournal.net

import com.xiaoke799.pregnancyjournal.data.Prefs
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.security.MessageDigest
import java.util.UUID
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

class ApiException(message: String, val httpCode: Int = 0) : Exception(message)

/**
 * NAS 设备端口（默认 7801）上的 HTTP 客户端。
 *
 * 约定全部来自服务端 `routes/sync.js` / `routes/devices.js`：
 *   · 统一信封 {code, data, message}，code == 0 才算成功；
 *   · 令牌只走 `Authorization: Bearer pj_...`（服务端明确不接受 query 传令牌）；
 *   · 用 HttpURLConnection 而不是 OkHttp —— 依赖越少，离线打包越稳。
 */
class ApiClient(
    private val prefs: Prefs,
    /**
     * 按目标主机返回代理：内置 Tailscale 时，100.64/10 与 *.ts.net 走本地 SOCKS5，
     * 内网 IP 仍然直连。返回 null 表示这条请求直连。
     */
    private val proxyFor: ((String) -> java.net.Proxy?)? = null,
) {

    fun pair(base: String, code: String, name: String): JSONObject {
        val body = JSONObject().apply {
            put("code", code)
            put("name", name)
        }
        return call("POST", "$base/api/v1/devices/pair", body.toString(), token = null)
    }

    fun state(): JSONObject = call("GET", url("/sync/state"), null, requireToken())

    fun push(ops: JSONArray): JSONObject {
        val body = JSONObject().apply { put("ops", ops) }
        return call("POST", url("/sync/push"), body.toString(), requireToken(), readTimeoutMs = 30_000)
    }

    fun pull(since: String, limit: Int = 200): JSONObject {
        val q = URLEncoder.encode(since, "UTF-8")
        return call("GET", url("/sync/pull?since=$q&limit=$limit"), null, requireToken(), readTimeoutMs = 30_000)
    }

    fun conflicts(): JSONArray {
        val data = callRaw("GET", url("/sync/conflicts"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun resolveConflict(id: String, resolution: String): JSONObject {
        val body = JSONObject().apply { put("resolution", resolution) }
        return call("POST", url("/sync/conflicts/$id/resolve"), body.toString(), requireToken())
    }

    // ---------------- 文件上传（照片 / 日记插图 / 产检报告） ----------------
    // 服务端对 multipart 的签名规则：摘要 = `multipart:<Content-Length>:<文件 sha256>`，
    // 文件 sha256 同时放在 `X-PJ-File-Sha256` 头里，落盘后服务端会再算一遍比对。
    // 所以这里**必须**：① 手拼 multipart（HttpURLConnection 没有现成的表单）；
    // ② 用定长流式模式，保证实际发送的 Content-Length 与签名里那个数字一致；
    // ③ 一次只传一个文件（服务端明确拒绝多文件）。

    /**
     * 相册照片。服务端直接入库并返回整行，App 存下这一行即可，不用再 push。
     * `extra` 放网页端上传表单里的可选字段：photo_date / note / tags / media_type / gestational_week。
     */
    fun uploadPhoto(
        pregnancyId: String,
        photoType: String,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        extra: Map<String, String> = emptyMap(),
        /** 上传进度（0–100），网页端对话框里有百分比进度条，这里也要能报 */
        onProgress: ((Int) -> Unit)? = null,
    ): JSONObject = uploadFile(
        path = "/photos",
        fields = mapOf("pregnancy_id" to pregnancyId, "photo_type" to photoType) + extra,
        fileName = fileName,
        mime = mime,
        bytes = bytes,
        readTimeoutMs = 120_000,
        onProgress = onProgress,
    )

    /** 日记插图。返回的 `url` 要写进 diary_entry.image_urls。 */
    fun uploadDiaryImage(fileName: String, mime: String, bytes: ByteArray, pregnancyId: String): JSONObject =
        uploadFile(
            path = "/daily-records/diary-image",
            fields = mapOf("pregnancy_id" to pregnancyId),
            fileName = fileName,
            mime = mime,
            bytes = bytes,
        )

    fun uploadFile(
        path: String,
        fields: Map<String, String>,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        readTimeoutMs: Int = 60_000,
        onProgress: ((Int) -> Unit)? = null,
    ): JSONObject {
        val boundary = "----pj" + UUID.randomUUID().toString().replace("-", "")
        val out = java.io.ByteArrayOutputStream(bytes.size + 512)
        fun w(s: String) { out.write(s.toByteArray(Charsets.UTF_8)) }
        for ((k, v) in fields) {
            w("--$boundary\r\n")
            w("Content-Disposition: form-data; name=\"$k\"\r\n\r\n")
            w(v)
            w("\r\n")
        }
        w("--$boundary\r\n")
        w("Content-Disposition: form-data; name=\"file\"; filename=\"${safeFileName(fileName)}\"\r\n")
        w("Content-Type: $mime\r\n\r\n")
        out.write(bytes)
        w("\r\n--$boundary--\r\n")
        val payload = out.toByteArray()
        val fileSha = sha256Hex(bytes)
        // 进度回调：只有真正写请求体的那一刻才报，读响应阶段固定 100%
        val progressCb: ((Long, Long) -> Unit)? = onProgress?.let { cb ->
            { written, total ->
                val pct = if (total <= 0L) 100 else ((written * 100) / total).toInt().coerceIn(0, 100)
                cb(pct)
            }
        }
        val obj = callRaw(
            method = "POST",
            urlStr = url(path),
            body = null,
            token = requireToken(),
            readTimeoutMs = readTimeoutMs,
            rawBody = payload,
            contentType = "multipart/form-data; boundary=$boundary",
            fileDigest = "multipart:${payload.size}:$fileSha",
            extraHeaders = mapOf("X-PJ-File-Sha256" to fileSha),
            onWriteProgress = progressCb,
        )
        // 上传接口失败时服务端仍然回 HTTP 200 + 业务码（例如 1001 参数不全、1005 校验失败），
        // 不在这里看一眼就会把"上传失败"当成"上传成功但没返回行"——真机上就是这么被误导过一次。
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(obj.optString("message").ifBlank { "上传失败（$code）" }, code)
        }
        return obj.optJSONObject("data") ?: JSONObject()
    }

    // ---------------- 胎动计数（直连 REST，不走 sync 表） ----------------
    // 为什么不用 outbox：`fetal_movement_session` 在服务端是 append 表、不进增量拉取，
    // 而「结束计数」那一支会跑 `rollup.syncFetalMovement` 把当天汇总写回 daily_record
    // —— 首页「胎动 N 次」、记录页、统计都只读 daily_record。只推 sync 行的话这一步不会触发，
    // 表现就是「手机上数了，网页端什么都没发生」。所以这四个动作照网页端走业务接口。

    fun createFetalSession(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return call("POST", url("/fetal-movements/sessions"), body.toString(), requireToken())
    }

    fun fetalSessions(pregnancyId: String, date: String): JSONArray {
        val data = callRaw("GET", url("/fetal-movements/sessions?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun fetalKicks(sessionId: String): JSONArray {
        val data = callRaw("GET", url("/fetal-movements/sessions/$sessionId/kicks"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun recordKick(sessionId: String): JSONObject =
        call("POST", url("/fetal-movements/sessions/$sessionId/kicks"), "{}", requireToken())

    /** 结束计数：服务端只补一次 end_time（COALESCE），重复调用不会把时长拉长 */
    fun endFetalSession(sessionId: String): JSONObject =
        call("PUT", url("/fetal-movements/sessions/$sessionId"), "{}", requireToken())

    // ---------------- 宫缩（同理走业务接口，不走 outbox） -------------------
    // `contraction` / `contraction_session` 同样是 append 表，不进增量拉取；而「记一条」
    // 和「结束会话」两处都会跑 `rollup.syncContraction`，把当天次数/时长/间隔写回 daily_record。
    // 首页「宫缩 N 次」、记录页、统计都只读 daily_record —— 只推 sync 行的话那一步不会发生。

    fun createContractionSession(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return call("POST", url("/contractions/sessions"), body.toString(), requireToken())
    }

    fun contractionSessions(pregnancyId: String, date: String): JSONArray {
        val data = callRaw("GET", url("/contractions/sessions?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun contractionItems(sessionId: String): JSONArray {
        val data = callRaw("GET", url("/contractions/sessions/$sessionId/contractions"), null, requireToken())
        return data.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 记一条宫缩。
     * @param action start 开始计时 / end 结束本次 / manual 手动补记（此时必须传 startTime、endTime）
     * @param startTime / endTime 一律是**本地墙钟** `HH:mm:ss` —— 服务端这一列全库统一存这个格式，
     *   发 ISO 会被归一，但契约本身就该是墙钟时间，别让手机时区去污染它。
     */
    fun recordContraction(
        sessionId: String,
        action: String,
        startTime: String? = null,
        endTime: String? = null,
    ): JSONObject {
        val body = JSONObject().apply {
            put("action", action)
            if (action == "manual" && startTime != null && endTime != null) {
                put("start_time", startTime)
                put("end_time", endTime)
            }
        }
        return call("POST", url("/contractions/sessions/$sessionId/contractions"), body.toString(), requireToken())
    }

    /** 结束会话：服务端补 end_time（COALESCE 只写一次）并刷新当天汇总 */
    fun endContractionSession(sessionId: String): JSONObject =
        call("PUT", url("/contractions/sessions/$sessionId"), "{}", requireToken())

    /** 5-1-1 分析：`is_511_met` / `recommendation` / `window_span_minutes` */
    fun contractionAnalysis(sessionId: String): JSONObject {
        val data = callRaw("GET", url("/contractions/sessions/$sessionId/analysis"), null, requireToken())
        return data.optJSONObject("data") ?: JSONObject()
    }

    /**
     * 当天「每次会话」明细：网页端记录页的「胎动 / 宫缩明细」弹窗读的就是这一条
     * （`GET /daily-records/session-detail`），这里不再自己拼会话列表 —— 服务端的
     * 时长 / 间隔算法（`daily-rollup.getSessionDetail`）是唯一口径。
     */
    fun sessionDetail(pregnancyId: String, date: String): JSONObject =
        call("GET", url("/daily-records/session-detail?pregnancy_id=$pregnancyId&date=$date"), null, requireToken())

    // ---------------- 用药打卡（直连业务接口，与网页端 DoseTodayCard 同一口径） ----------------
    // 为什么不再走 outbox 里的 dose_checkin：
    //   · 服务端把 `dose_checkin` 归 append 表、**不进增量拉取**（`services/sync-tables.js`），
    //     手机端只看本地行 ⇒ 永远看不到家人在网页端打的卡（README「已知缺口」第 1 条）；
    //   · append 表没有 `updated_at` 列 ⇒ 手机端「撤销」排出的 delete op 会被服务端拒
    //     （`no such column: updated_at`），同步卡上长期那条「失败 1 条」就是它。
    // 改成业务接口后：打卡 `POST /dose-checkins`、撤销 `DELETE /dose-checkins`、
    // 「今天该吃什么 + 谁打了卡」读 `GET /dose-today`（服务端按医嘱方案算，前端不做第二套规则）。

    /** `GET /dose-today?pregnancy_id&date` → `{date, items[], total, taken}`；items 每项带 `taken` */
    fun doseToday(pregnancyId: String, date: String): JSONObject =
        call(
            "GET",
            url(
                "/dose-today?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8") +
                    "&date=" + URLEncoder.encode(date, "UTF-8")
            ),
            null,
            requireToken(),
        )

    /** 打卡：一天一种一条，服务端按 (plan_id, date) 去重，重复打卡回 `duplicated:true` 而不是报错 */
    fun doseCheckin(pregnancyId: String, planId: String, date: String): JSONObject {
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            put("plan_id", planId)
            put("date", date)
        }
        return call("POST", url("/dose-checkins"), body.toString(), requireToken())
    }

    /** 撤销：`DELETE /dose-checkins?plan_id=&date=`；本来就没打卡也不报错 */
    fun doseUndo(planId: String, date: String): JSONObject =
        call(
            "DELETE",
            url(
                "/dose-checkins?plan_id=" + URLEncoder.encode(planId, "UTF-8") +
                    "&date=" + URLEncoder.encode(date, "UTF-8")
            ),
            null,
            requireToken(),
        )

    /**
     * 首页看板本体（`GET /dashboard`，网页端 `DashboardView.vue` 唯一的数据源）。
     * 首页工具卡的会话条数 / 计时中、最近产检都从这里取 —— 与网页端同一个接口、同一份口径，
     * 不再自己拿 `session-detail` 去数（会话条数在服务端是 `total_count > 0` 的计数）。
     * 返回的 `data` 里含 `fetal_movement_sessions` / `contraction_sessions` /
     * `contraction_active` / `last_checkup` / `checklist_progress`。
     */
    fun dashboard(pregnancyId: String): JSONObject =
        call(
            "GET",
            url("/dashboard?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )

    /**
     * 首页提醒看板右上角「推送消息」（网页端 `DashboardView.vue` 的 `pushToWecom` →
     * `pushApi.dailyPushAll` = `POST /push/daily-push`，推到所有已启用的渠道）。
     * 返回**原始响应**（不抛 code!=0）：网页端也是按 code 分支给提示，
     * 1001/1002 都只是「没配渠道 / 部分失败」，不该当成网络错误。
     */
    fun pushDaily(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return callRaw("POST", url("/push/daily-push"), body.toString(), requireToken())
    }

    // ---------------- 产检计划（排期 / 计划日 / 标记完成） ----------------
    // 为什么这几条走业务接口、不走 outbox：
    //   · 标准排期来自服务端随包的 `checkup_schedule.json`（`GET /checkup-schedule`），手机端没有这张表；
    //   · 「计划日」存 `schedule_dates`（复合主键、无 id 列，协议明确排除在同步之外）；
    //   · 「标记完成」的显示口径是「周区间命中 ∪ notes 里的 [cs_00X] 标记」，还要回
    //     `still_completed` / `date_cleared`，只有服务端算得准（见 routes/checkup-schedule.js）。
    // 自定义产检不同：`custom_checkup` 是 upsert 同步表，App 里新增/删除走 outbox（见 Repository）。

    fun checkupSchedule(pregnancyId: String): JSONArray {
        val data = callRaw(
            "GET",
            url("/checkup-schedule?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun checkupDates(pregnancyId: String): JSONObject {
        val data = callRaw(
            "GET",
            url("/checkup-schedule/dates?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONObject("data") ?: JSONObject()
    }

    /** 计划日（哪天去）。网页端 `POST /checkup-schedule/schedule-date`，与是否完成无关。 */
    fun setCheckupDate(pregnancyId: String, scheduleId: String, date: String): JSONObject {
        val body = JSONObject().apply {
            put("pregnancy_id", pregnancyId)
            put("schedule_id", scheduleId)
            put("date", date)
        }
        return call("POST", url("/checkup-schedule/schedule-date"), body.toString(), requireToken())
    }

    /** 标记完成：服务端按 `[cs_00X]` 标记去重建「完成记录」，重复点不会写两条 */
    fun markCheckupComplete(pregnancyId: String, itemId: String): JSONObject =
        call(
            "PUT",
            url("/checkup-schedule/" + URLEncoder.encode(itemId, "UTF-8") + "/complete?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            "{}",
            requireToken(),
        )

    /** 取消完成：返回 `changed` / `still_completed` / `date_cleared`，界面按真实结果给文案 */
    fun unmarkCheckupComplete(pregnancyId: String, itemId: String): JSONObject =
        call(
            "DELETE",
            url("/checkup-schedule/" + URLEncoder.encode(itemId, "UTF-8") + "/complete?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )

    // ---------------- 相册（读图 / 改信息 / 删 / 设封面） ----------------
    // `pregnancy_photo` 虽然是 upsert 同步表，但**文件只在 NAS 上**，而同步协议 v1 不传文件流：
    //   · 上传只能走 multipart（服务端落盘、算摘要、入库，再把整行回给我们）；
    //   · 编辑 / 删除 / 设封面必须走业务接口 —— 走 outbox 的 upsert 不会动文件，
    //     设封面也绕不过服务端「同孕期只留一张」的互斥写；删行走 outbox 更会把 NAS 上的
    //     文件留成孤儿。所以这几条照网页端 `AlbumView.vue` 的调法，改完把服务端返回的行
    //     写回本地（见 Repository.applyServerPhoto）。

    fun photoList(pregnancyId: String): JSONArray {
        val data = callRaw(
            "GET",
            url("/photos?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8")),
            null,
            requireToken(),
        )
        return data.optJSONArray("data") ?: JSONArray()
    }

    fun photoUpdate(photoId: String, body: JSONObject): JSONObject =
        call("PUT", url("/photos/" + URLEncoder.encode(photoId, "UTF-8")), body.toString(), requireToken())

    fun photoDelete(photoId: String): JSONObject =
        call("DELETE", url("/photos/" + URLEncoder.encode(photoId, "UTF-8")), null, requireToken())

    /** 缩略图（相册网格用；服务端没生成缩略图时回原图，可能会大一点） */
    fun photoThumbnail(photoId: String): ByteArray =
        getBinary("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/thumbnail")

    /** 原图（点开预览用；视频返回的是视频文件本体，App 不下载它） */
    fun photoFile(photoId: String): ByteArray =
        getBinary("/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/file", readTimeoutMs = 60_000)

    /**
     * 视频下载（点开预览时用）。网页端是 `<video :src="/api/v1/photos/:id/file">` 直接流播；
     * 手机端没有浏览器，而 `MediaPlayer` 拿不到我们这套 HMAC 头 —— 就算把签名塞进
     * `setDataSource(ctx, uri, headers)`，播放器内部一次播放会发好几个带 `Range` 的请求，
     * nonce 是一次性的（`services/device-sign.js` 的 `sign_nonce` 表，10 分钟只能用一个），
     * 第二个请求就 401。所以这里先**流式**落到 `cacheDir`（不整段读进内存，视频可能上百 MB），
     * 再让 MediaPlayer 播本地文件；进度回调给界面画百分比。
     *
     * 落盘策略：先写 `.part`，下完再 rename —— 半截文件不会被下次当成缓存复用。
     *
     * @return 下载完成的本地文件
     */
    fun photoDownloadTo(
        photoId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): java.io.File = downloadPath(
        "/photos/" + URLEncoder.encode(photoId, "UTF-8") + "/file",
        dest,
        onProgress,
        "视频",
    )

    /**
     * 从 `Content-Disposition` 取中文文件名：RFC 5987 的 `filename*=UTF-8''…` 优先，
     * 老式 `filename="…"` 兜底。服务端两条都发（见 `routes/export.js`）。
     */
    private fun dispositionName(header: String?): String? {
        if (header.isNullOrBlank()) return null
        val ext = Regex("filename\\*=UTF-8''([^;]+)", RegexOption.IGNORE_CASE)
            .find(header)?.groupValues?.get(1)?.trim()
        if (!ext.isNullOrBlank()) {
            val decoded = runCatching { java.net.URLDecoder.decode(ext, "UTF-8") }.getOrNull()
            if (!decoded.isNullOrBlank()) return decoded
        }
        return Regex("filename=\"([^\"]+)\"", RegexOption.IGNORE_CASE)
            .find(header)?.groupValues?.get(1)?.takeIf { it.isNotBlank() }
    }

    /** 流式落盘 + 线路回退（photoDownloadTo / 产检报告下载 / 导出共用）。 */
    private fun downloadPath(
        path: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit,
        what: String,
        onFileName: (String) -> Unit = {},
    ): java.io.File {
        val attempts = attemptUrls(url(path), requireToken())
        var lastIo: java.io.IOException? = null
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            try {
                downloadOnce(
                    attempt, requireToken(), dest,
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                    onProgress = onProgress,
                    what = what,
                    onFileName = onFileName,
                )
                Endpoints.markSuccess(prefs, attempt)
                return dest
            } catch (e: java.io.IOException) {
                lastIo = e
                Endpoints.markUnreachable(attempt.substringBefore(apiPrefix))
            } catch (e: ApiException) {
                throw e
            }
        }
        throw mapIoError(lastIo)
    }

    private fun downloadOnce(
        urlStr: String,
        token: String,
        dest: java.io.File,
        connectTimeoutMs: Int,
        onProgress: (Long, Long) -> Unit,
        what: String = "文件",
        onFileName: (String) -> Unit = {},
    ) {
        val part = java.io.File(dest.path + ".part")
        var conn: HttpURLConnection? = null
        try {
            val target = URL(urlStr)
            val proxy = proxyFor?.invoke(target.host)
            conn = (if (proxy != null) target.openConnection(proxy) else target.openConnection())
                as HttpURLConnection
            conn.apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                // 大视频慢慢下：读超时给足，不能几分钟就断
                readTimeout = 120_000
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                val signKey = prefs.signKey
                if (!signKey.isNullOrBlank()) {
                    signRequest(this, "GET", target, sha256Hex(ByteArray(0)), signKey)
                }
            }
            val status = conn.responseCode
            if (status !in 200..299) {
                val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val msg = runCatching { JSONObject(text).optString("message") }.getOrNull()
                throw ApiException(msg?.ifBlank { null } ?: "下载${what}失败（HTTP $status）", status)
            }
            val total = conn.contentLengthLong.takeIf { it > 0 } ?: -1L
            // 导出接口的中文名只在 `Content-Disposition` 里（`filename*=UTF-8''…`），
            // 客户端自己拼会用设备日期，和 NAS 上那份差一天，所以把服务端给的名字读回来。
            dispositionName(conn.getHeaderField("Content-Disposition"))?.let { onFileName(it) }
            var read = 0L
            dest.parentFile?.mkdirs()
            part.delete()
            conn.inputStream.use { input ->
                part.outputStream().use { output ->
                    val buf = ByteArray(8 * 1024)
                    while (true) {
                        val n = input.read(buf)
                        if (n <= 0) break
                        output.write(buf, 0, n)
                        read += n
                        onProgress(read, total)
                    }
                }
            }
            if (total > 0 && read != total) throw java.io.IOException("下载不完整（$read/$total 字节）")
            part.renameTo(dest)
        } finally {
            conn?.disconnect()
        }
    }

    // ---------------- 产检报告（列表 / 上传 / 预览 / 下载 / 删） ----------------
    // 对齐 `views/CheckupScheduleView.vue` + `routes/checkup.js`：
    //   · 报告行只存在 NAS 的 `checkup_report` 表里（不在同步协议里），所以和相册一样走业务接口；
    //   · 上传是 multipart（额外 X-PJ-File-Sha256），服务端落盘后会算一遍比对；
    //   · 下载接口三种口径：不带参数（图片 inline / 其它 attachment）、`?preview=1`、`?download=1`。
    //     App 里不拼 URL —— 非一次性 nonce 签不了，统一走带签名的字节/流式读取。

    fun checkupReports(checkupId: String, checkupType: String): JSONArray {
        val data = callRaw(
            "GET",
            url(
                "/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports?checkup_type=" +
                    URLEncoder.encode(checkupType, "UTF-8")
            ),
            null,
            requireToken(),
        )
        val code = data.optInt("code", -1)
        if (code != 0) throw ApiException(data.optString("message").ifBlank { "读取报告失败（$code）" }, code)
        return data.optJSONArray("data") ?: JSONArray()
    }

    /** 上传一份检查单（图片或 PDF）。返回服务端入库后的整行。 */
    fun checkupReportUpload(
        checkupId: String,
        checkupType: String,
        category: String,
        subItem: String?,
        fileName: String,
        mime: String,
        bytes: ByteArray,
        readTimeoutMs: Int = 120_000,
    ): JSONObject {
        val fields = buildMap {
            put("checkup_type", checkupType)
            put("report_category", category)
            if (!subItem.isNullOrBlank()) put("sub_item", subItem)
        }
        return uploadFile(
            path = "/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports",
            fields = fields,
            fileName = fileName,
            mime = mime,
            bytes = bytes,
            readTimeoutMs = readTimeoutMs,
        )
    }

    /** 预览字节（`?preview=1`：PDF inline、图片照旧）。图片缩略图也用它，服务端没有单独缩略图接口。 */
    fun checkupReportBytes(reportId: String, readTimeoutMs: Int = 60_000): ByteArray =
        getBinary(
            "/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/download?preview=1",
            readTimeoutMs = readTimeoutMs,
        )

    /** 「下载原件」：`?download=1`（服务端强制 attachment + RFC 5987 文件名），流式落盘。 */
    fun checkupReportDownloadTo(
        reportId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
    ): java.io.File = downloadPath(
        "/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8") + "/download?download=1",
        dest,
        onProgress,
        "检查单",
    )

    fun checkupReportDelete(reportId: String): JSONObject =
        call("DELETE", url("/checkups/reports/" + URLEncoder.encode(reportId, "UTF-8")), null, requireToken())

    /**
     * `GET /files/browse?path=…` —— NAS 目录浏览（网页端 `checkupApi.browseNasFiles`）。
     * 返回 `data: { path, parent, entries: [{name, path, type:'dir'|'file', size, mtime}] }`。
     * 根目录是**虚拟根** `/`：给的是这台 NAS 上允许访问的几个卷 / 应用共享目录。
     */
    fun nasBrowse(path: String = "/", readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "GET",
            url("/files/browse?path=" + URLEncoder.encode(path, "UTF-8")),
            null,
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `POST /checkups/:id/reports/from-nas` —— 把 NAS 上**已有**的文件复制一份进报告库。
     * 服务端仍会做扩展名白名单（图片 / PDF）与「真 PDF」文件头校验，失败直接报错。
     */
    fun checkupReportFromNas(
        checkupId: String,
        checkupType: String,
        category: String,
        subItem: String?,
        nasPath: String,
        readTimeoutMs: Int = 60_000,
    ): JSONObject {
        val body = JSONObject().apply {
            put("nas_path", nasPath)
            put("checkup_type", checkupType)
            put("report_category", category)
            if (!subItem.isNullOrBlank()) put("sub_item", subItem)
        }
        return call(
            "POST",
            url("/checkups/" + URLEncoder.encode(checkupId, "UTF-8") + "/reports/from-nas"),
            body.toString(),
            requireToken(),
            readTimeoutMs,
        )
    }

    // ---------------- 产检导出（孕期纪念册 / 原始文件包 / 按孕周分册） ----------------
    // 对齐 `views/CheckupScheduleView.vue` 的 `exportViaCheck`：先 `?check=1` 预检，通过后才直链下载。
    // 两处必须由客户端拦：① 超限时后端回的是 `code=1001` 的 JSON（直链会把它存成几百字节的假
    // .pdf/.zip）；② 原始文件包预检的 `readable === 0`（一个原文件都读不到）后端也回 1001 JSON。
    // 设备令牌能调全部业务路由，不需要服务端改动。

    /**
     * 预检：`GET /export/[endpoint]?check=1&pregnancy_id=…`，返回 `data` 原样
     * （纪念册 `count/chapters/over_limit`、原始文件包多一个 `readable`、分册多 `total_files/weeks`）。
     */
    fun exportPrecheck(endpoint: String, pregnancyId: String): JSONObject {
        val data = callRaw(
            "GET",
            url(
                "/export/" + endpoint + "?check=1&pregnancy_id=" +
                    URLEncoder.encode(pregnancyId, "UTF-8")
            ),
            null,
            requireToken(),
            readTimeoutMs = 30_000,
        )
        val code = data.optInt("code", -1)
        if (code != 0) throw ApiException(data.optString("message").ifBlank { "预检失败（$code）" }, code)
        return data.optJSONObject("data") ?: JSONObject()
    }

    /**
     * 真下载：流式落到 [dest]（`.part` → rename，半截文件不会被当成品）。
     * [onFileName] 拿到服务端 `Content-Disposition` 里的中文名（`filename*=UTF-8''…`）——
     * 客户端自己拼会拿设备日期，和 NAS 那份差一天。
     */
    fun exportDownload(
        endpoint: String,
        pregnancyId: String,
        dest: java.io.File,
        onProgress: (Long, Long) -> Unit = { _, _ -> },
        onFileName: (String) -> Unit = {},
    ): java.io.File = downloadPath(
        "/export/" + endpoint + "?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8"),
        dest,
        onProgress,
        "导出文件",
        onFileName,
    )

    // ---------------- 设置页：数据备份（对齐 SettingsView.vue「数据备份与恢复」） ----------------
    // 这三条是**整机级**动作，不属于任何一张同步表，所以既不进 outbox、也不回写 sync_row：
    //   · `POST /backup` 会在 NAS 上新建 `backup_<时间戳>/`（data.json + 照片 + 检查报告 + 配置），
    //     不动当前库 —— 手机只是替人按下网页端那个「立即备份」；
    //   · `GET /export/backups` 与一键恢复共用同一把尺子（按 data.json 的 exported_at 倒序），
    //     所以 data[0] 就是网页端点「恢复数据」时会选中的那一份；
    //   · `GET /storage-info` 给默认落点与「备份所在盘水位」。网页端之所以把它显示出来：
    //     真机上 20G 盘被 4 份备份打到 99%、备份直接失败而界面毫无预兆（L-060）。
    // 设备令牌能调这三条（`verifyAuth` 只要求有已认证身份），不需要改服务端。

    /** `GET /storage-info` 的 data：default_backup_dir / disk{total_bytes,free_bytes,used_pct} / authorized_dirs */
    fun storageInfo(readTimeoutMs: Int = 20_000): JSONObject =
        call("GET", url("/storage-info"), null, requireToken(), readTimeoutMs)

    /** `GET /export/backups`：数组，按内容时间倒序（损坏的备份 rows/size 可能为 null） */
    fun backups(readTimeoutMs: Int = 20_000): JSONArray =
        callArray("/export/backups", requireToken(), readTimeoutMs)

    /**
     * `POST /backup`（不传 dir = 服务端按「共享目录/backups > BACKUPS_DIR > data/backups」自动挑落点，
     * 与网页端 handleBackup 完全一致）。要复制照片/报告，慢的时候几十秒，读超时给到 5 分钟。
     *
     * [dir] 非空 = 网页端「导出备份到指定位置」（`exportApi.backup(exportDir)`，SettingsView.vue 1243 行）。
     * 服务端会再做两道闸：`_isUnderAnyRoot(_exportAllowedRoots())`（不在授权范围内回 1003），
     * 以及「只靠整卷兜底进来」时的 ACL 复查（`openApi.checkUserACL`，明确不可写才拒）。
     * 这两条都是服务端决定，客户端只把服务端那句话原样显示，不自己预判。
     */
    fun createBackup(dir: String? = null, readTimeoutMs: Int = 300_000): JSONObject =
        call(
            "POST",
            url("/backup"),
            if (dir.isNullOrBlank()) "{}" else JSONObject().put("dir", dir).toString(),
            requireToken(),
            readTimeoutMs,
        )

    // ---------------- 设置页：导出备份到指定位置（对齐 SettingsView.vue 213–388 行的导出卡） ----------------
    // 这三条都只挂 `verifyAuth`（见 middleware/auth.js 185 行那档：目录浏览与信任目录「家人可用」），
    // 设备令牌可达；`/restore-code*`、`/logs*` 才挂 requireAdmin/requireBrowserUser，设备令牌必 403，不在此处。

    /**
     * `GET /browse-dir?path=…`：`{current, items[{name,path,isDir,canRW}], roots[{name,path,canRW,type,desc}], canRW}`
     *
     * `path` 传空 = 根查询，服务端只回 `roots`（授权目录 / 共享目录 / 存储卷 / 自选目录 / dev 工作目录），
     * 不列 `/` 下的系统目录；`.` 开头的隐藏目录被服务端过滤掉。
     */
    fun browseDir(path: String? = null, readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "GET",
            url("/browse-dir" + if (path.isNullOrBlank()) "" else "?path=" + URLEncoder.encode(path, "UTF-8")),
            null,
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `POST /trust-dir`：网页端「或直接填路径 → 检查并使用」（SettingsView.vue 1220 行）。
     *
     * 服务端做的是**真实写入测试**（写一个 `.pj_write_test_<ts>` 再删掉）：写得进去才记进
     * `trusted_dirs`（之后 `browse-dir` 的 roots 里也会出现「自选-…」）；不是目录 / 不存在 /
     * 无写权限分别回 1001 / 1002，文案就是给用户看的那句，客户端原样显示。
     */
    fun trustDir(dir: String, readTimeoutMs: Int = 20_000): JSONObject =
        call(
            "POST",
            url("/trust-dir"),
            JSONObject().put("dir", dir).toString(),
            requireToken(),
            readTimeoutMs,
        )

    /**
     * `GET /permission-status`：实时授权目录 + 当前账号 ACL + 语义化路径（`items[{path,name,semantic,…}]`）。
     *
     * 网页端只用它补「推荐位置」显示名与「运行时新加的授权目录」（SettingsView.vue 1138–1181 行）。
     * 开放 API 不可用（非 fnOS / socket 不通）时照样 code 0，`items` 退回启动时环境变量那批，
     * `open_api.available=false`；这里不据此判「无权限」，`user_can_write` 为 null 时不算不可写。
     */
    fun permissionStatus(force: Boolean = false, readTimeoutMs: Int = 30_000): JSONObject =
        call(
            "GET",
            url("/permission-status?refresh=" + (if (force) "1" else "0") + "&lang=zh-CN"),
            null,
            requireToken(),
            readTimeoutMs,
        )

    // ---------------- 设置页：推送渠道状态 + 推送记录（对齐 SettingsView.vue 的四段与「推送记录」）-------
    // 口径按 `routes/push.js` / `routes/push-channel-router.js` / `middleware/auth.js` 逐条核过：
    //   · GET /push/channels、GET /push/logs、POST /push/test/:channel、POST /push/retry/:id
    //     **都不挂 requireAdmin** —— 前者是只读展示，后两者是「最坏就是多发一条通知」的触发，
    //     服务端明确不锁（家里人也该能点）；
    //   · 唯一挂 requireAdmin 的是 `POST /{channel}/config`（写全家人共用的 webhook 密钥），
    //     而设备令牌的 `is_admin` 恒为 'false' ⇒ 手机上**改不了**推送配置。
    //     所以 App 这一段是「只读状态 + 测试发送 + 重试」，不画输入框、不做保存/清除；
    //   · 推送配置与推送记录都在 NAS 上，不属任何一张同步表 ⇒ 不进 outbox、不写 sync_row。

    /** `GET /push/channels`：四个渠道的摘要（脱敏 URL、开关、内容勾选、每日时间）+ 各自 status */
    fun pushChannels(readTimeoutMs: Int = 20_000): JSONArray =
        callArray("/push/channels", requireToken(), readTimeoutMs)

    /** `GET /push/logs`：filter ∈ today/week7/all；channel 传空串 = 全部渠道 */
    fun pushLogs(
        filter: String,
        channel: String = "",
        limit: Int = 300,
        readTimeoutMs: Int = 20_000,
    ): JSONArray = callArray(
        "/push/logs?filter=" + URLEncoder.encode(filter, "UTF-8") +
            "&channel=" + URLEncoder.encode(channel, "UTF-8") + "&limit=$limit",
        requireToken(),
        readTimeoutMs,
    )

    /** `POST /push/retry/:id`：原样重发那条记录（渠道与正文由服务端从记录里取）。返回服务端文案。 */
    fun retryPush(id: String, readTimeoutMs: Int = 40_000): String =
        envelopeMessage("POST", url("/push/retry/" + URLEncoder.encode(id, "UTF-8")), readTimeoutMs)

    /** `POST /push/test/:channel`：发一条测试消息。返回服务端文案（失败即抛，message 是中文原因）。 */
    fun testPush(channel: String, readTimeoutMs: Int = 40_000): String =
        envelopeMessage("POST", url("/push/test/" + URLEncoder.encode(channel, "UTF-8")), readTimeoutMs)

    /**
     * 只关心 `code` 与 `message` 的那几条 POST（重试 / 测试发送）：
     * 网页端就是 `res.code === 0 ? message.success(res.message) : message.error(res.message)`，
     * 所以这里把整句文案原样带回去，别自己拼。
     */
    private fun envelopeMessage(method: String, urlStr: String, readTimeoutMs: Int): String {
        val obj = callRaw(method, urlStr, "{}", requireToken(), readTimeoutMs)
        val code = obj.optInt("code", -1)
        val msg = obj.optString("message").ifBlank {
            if (code == 0) "成功" else "请求失败（$code）"
        }
        if (code != 0) throw ApiException(msg, code)
        return msg
    }

    // ---------------- 饮食知识库（NAS 内置只读资源，对齐 DietView.vue） --------------

    // 这三条都返回 `data: [...]`（数组而不是对象），所以不能用 call() 的 optJSONObject。
    // 设备令牌可以调全部业务路由，不需要服务端改动；签名照常走 callRaw。

    /** 全部菜谱（网页端 `getAllRecipes()` = GET /diet/recipes?all=true）。 */
    fun dietRecipes(readTimeoutMs: Int = 30_000): JSONArray =
        callArray("/diet/recipes?all=true", requireToken(), readTimeoutMs)

    /** 食材安全库全量分类（GET /diet/food-safety）。约 400KB，只在打开页面/下拉刷新时取。 */
    fun dietFoodSafety(readTimeoutMs: Int = 30_000): JSONArray =
        callArray("/diet/food-safety", requireToken(), readTimeoutMs)

    /** 按关键词搜食材（服务端会按相关度排序，别名同名优先）。 */
    fun dietSearch(keyword: String): JSONArray =
        callArray(
            "/diet/food-safety/search?keyword=" + URLEncoder.encode(keyword, "UTF-8"),
            requireToken(),
        )

    // ---------------- 清单（对齐 ChecklistView.vue / routes/checklist.js） ----------------
    // 两套语义并存，别混：
    //   · **条目**（checklist_item）在 `services/sync-tables.js` 白名单里（upsert），
    //     勾选 / 新增 / 删除一律走 outbox，离线可用 —— 网页端是 REST，协议上手机端用同步表；
    //   · **清单容器**（checklist 表：名称 / 类型 / 有没有三张默认清单）不在白名单里，
    //     它由服务端 `_ensureDefaultChecklists` 维护，所以这三条只读/初始化动作走 REST，
    //     返回的容器信息落 meta 缓存（见 ChecklistStore）。

    /** `GET /checklists?pregnancy_id=`，返回 `data: [ {id,name,type,items:[…]}, … ]` */
    fun checklists(pregnancyId: String, readTimeoutMs: Int = 20_000): JSONArray =
        callArray(
            "/checklists?pregnancy_id=" + URLEncoder.encode(pregnancyId, "UTF-8"),
            requireToken(),
            readTimeoutMs,
        )

    /** `POST /checklists/ensure-defaults`：首次打开时把三张默认清单补齐（重复调用无副作用） */
    fun ensureChecklistDefaults(pregnancyId: String): JSONObject {
        val body = JSONObject().apply { put("pregnancy_id", pregnancyId) }
        return call("POST", url("/checklists/ensure-defaults"), body.toString(), requireToken(), 20_000)
    }

    /**
     * `POST /checklists/:id/init-default`：按默认模板重建该清单的非自定义条目
     * （服务端只删 `is_custom = 0`，用户自己加的不动）。网页端「刷新默认清单」就是逐张调它。
     */
    fun initChecklistDefault(checklistId: String): JSONObject =
        call(
            "POST",
            url("/checklists/" + URLEncoder.encode(checklistId, "UTF-8") + "/init-default"),
            "{}",
            requireToken(),
            20_000,
        )

    private fun callArray(path: String, token: String?, readTimeoutMs: Int = 15_000): JSONArray {
        val obj = callRaw("GET", url(path), null, token, readTimeoutMs)
        val code = obj.optInt("code", -1)
        if (code != 0) throw ApiException(obj.optString("message").ifBlank { "请求失败（$code）" }, code)
        return obj.optJSONArray("data") ?: JSONArray()
    }

    /**
     * 日记插图。正文里存的是 `/api/v1/daily-records/diary/<file>`（也可能是网页端存下来的
     * 绝对地址，换过网络后 host 不一定还是现在这条线路），所以这里只取 `/api/v1` 之后的路径，
     * 用当前可用线路重新拼、重新签名 —— 否则「在家里存的图，出门就打不开」。
     */
    fun diaryImage(src: String, readTimeoutMs: Int = 30_000): ByteArray {
        val s = src.trim()
        val idx = s.indexOf("/api/v1")
        val path = if (idx >= 0) s.substring(idx + "/api/v1".length) else "/" + s.substringAfterLast('/')
        return getBinary(if (path.startsWith("/")) path else "/$path", readTimeoutMs = readTimeoutMs)
    }

    /**
     * 二进制 GET。签名与 JSON 接口同一套（`services/device-sign.js` 只看 method/path/body 摘要），
     * 区别只在响应体不是 JSON、不能用 `callRaw` 解析。
     */
    private fun getBinary(path: String, readTimeoutMs: Int = 20_000): ByteArray {
        val attempts = attemptUrls(url(path), requireToken())
        var lastIo: java.io.IOException? = null
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            try {
                val bytes = getBinaryOnce(
                    attempt, requireToken(), readTimeoutMs,
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                )
                Endpoints.markSuccess(prefs, attempt)
                return bytes
            } catch (e: java.io.IOException) {
                lastIo = e
                Endpoints.markUnreachable(attempt.substringBefore(apiPrefix))
            } catch (e: ApiException) {
                throw e
            } catch (e: Exception) {
                throw ApiException(e.message ?: "读取文件失败")
            }
        }
        throw mapIoError(lastIo)
    }

    private fun getBinaryOnce(
        urlStr: String,
        token: String,
        readTimeoutMs: Int,
        connectTimeoutMs: Int,
    ): ByteArray {
        var conn: HttpURLConnection? = null
        try {
            val target = URL(urlStr)
            val proxy = proxyFor?.invoke(target.host)
            conn = (if (proxy != null) target.openConnection(proxy) else target.openConnection())
                as HttpURLConnection
            conn.apply {
                requestMethod = "GET"
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "*/*")
                setRequestProperty("Accept-Encoding", "identity")
                setRequestProperty("Authorization", "Bearer $token")
                val signKey = prefs.signKey
                if (!signKey.isNullOrBlank()) {
                    signRequest(this, "GET", target, sha256Hex(ByteArray(0)), signKey)
                }
            }
            val status = conn.responseCode
            if (status !in 200..299) {
                val text = conn.errorStream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()
                val msg = runCatching { JSONObject(text).optString("message") }.getOrNull()
                throw ApiException(msg?.ifBlank { null } ?: "读取文件失败（HTTP $status）", status)
            }
            return conn.inputStream.use { it.readBytes() }
        } finally {
            conn?.disconnect()
        }
    }

    // ---------------- 线路选择（局域网优先） ----------------
    // 每条请求先按 `Endpoints` 的候选顺序试：家里先试局域网，连不上再去组网。
    // 只有「根本没连上」（IOException 一类）才换线路；已经连上 NAS、只是回了 401/403 的，
    // 换地址也没用，直接按接口错误报出去。

    private val apiPrefix = "/api/v1"

    private fun url(path: String): String = Endpoints.primary(prefs).trimEnd('/') + apiPrefix + path

    private fun requireToken(): String =
        prefs.token ?: throw ApiException("还没有配对这台设备", 401)

    /** 本次请求要依次尝试的完整 URL（配对那条没令牌、地址由调用方给，不参与切换） */
    private fun attemptUrls(urlStr: String, token: String?): List<String> {
        if (token.isNullOrBlank() || !urlStr.contains(apiPrefix)) return listOf(urlStr)
        val suffix = urlStr.substringAfter(apiPrefix)
        val basis = Endpoints.candidates(prefs)
            .map { it.trimEnd('/') + apiPrefix + suffix }
            .toMutableList()
        // 调用方给的那条一定在里面（prefs.baseUrl 已参与候选）；万一没有，也别丢
        if (basis.none { sameOrigin(it, urlStr) }) basis.add(0, urlStr)
        return basis.distinct()
    }

    private fun sameOrigin(a: String, b: String): Boolean =
        a.substringBefore(apiPrefix) == b.substringBefore(apiPrefix)

    /**
     * @return data 字段（没有 data 时给空对象）
     * @throws ApiException 网络失败 / HTTP 非 2xx / code != 0
     */
    private fun call(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int = 15_000,
    ): JSONObject {
        val obj = callRaw(method, urlStr, body, token, readTimeoutMs)
        val code = obj.optInt("code", -1)
        if (code != 0) {
            throw ApiException(obj.optString("message").ifBlank { "请求失败（$code）" }, code)
        }
        return obj.optJSONObject("data") ?: JSONObject()
    }

    private fun callRaw(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int = 15_000,
        /** 上传时直接给字节（multipart），与 body 二选一 */
        rawBody: ByteArray? = null,
        contentType: String? = null,
        /** 签名串里的摘要：上传是 `multipart:<len>:<sha>`，其它情况按请求体字节算 */
        fileDigest: String? = null,
        extraHeaders: Map<String, String> = emptyMap(),
        /** 写请求体时的进度（已写字节 / 总字节），只有大文件上传才用得上 */
        onWriteProgress: ((Long, Long) -> Unit)? = null,
    ): JSONObject {
        val attempts = attemptUrls(urlStr, token)
        var lastIo: java.io.IOException? = null
        for ((index, attempt) in attempts.withIndex()) {
            val hasNext = index < attempts.lastIndex
            try {
                val obj = callOnce(
                    method, attempt, body, token, readTimeoutMs, rawBody, contentType, fileDigest, extraHeaders,
                    // 还有备选线路时，第一条的建连只等 3 秒：在外面时局域网那条永远连不上，
                    // 用默认 8 秒会让每次同步都白等
                    connectTimeoutMs = if (hasNext) 3_000 else 8_000,
                    onWriteProgress = onWriteProgress,
                )
                Endpoints.markSuccess(prefs, attempt)
                return obj
            } catch (e: java.io.IOException) {
                lastIo = e
                val base = attempt.substringBefore(apiPrefix)
                // 只让"这一条地址"冷却：同一次同步里也许另一条局域网地址是通的
                Endpoints.markUnreachable(base)
                android.util.Log.i(
                    "PjApi",
                    "线路失败 ${Endpoints.describe(prefs, base)} $base · ${e.javaClass.simpleName}: ${e.message}" +
                        if (hasNext) "，换下一条" else "",
                )
            } catch (e: Exception) {
                // 已经连上 NAS 但读/写失败（非 IO 的那类）没什么可切换的，原样报出去
                throw ApiException(e.message ?: "网络请求失败")
            }
        }
        throw mapIoError(lastIo)
    }

    /** 单条线路的一次完整请求（不换线路、不改全局状态） */
    private fun callOnce(
        method: String,
        urlStr: String,
        body: String?,
        token: String?,
        readTimeoutMs: Int,
        rawBody: ByteArray?,
        contentType: String?,
        fileDigest: String?,
        extraHeaders: Map<String, String>,
        connectTimeoutMs: Int = 8_000,
        /** 写请求体进度（已写 / 总字节）；大文件上传时网页端有百分比进度条，这里同步报 */
        onWriteProgress: ((Long, Long) -> Unit)? = null,
    ): JSONObject {
        var conn: HttpURLConnection? = null
        val startedAt = System.currentTimeMillis()
        try {
            val target = URL(urlStr)
            val proxy = proxyFor?.invoke(target.host)
            conn = (if (proxy != null) target.openConnection(proxy) else target.openConnection())
                as HttpURLConnection
            val bodyBytes = rawBody ?: body?.toByteArray(Charsets.UTF_8)
            conn.apply {
                requestMethod = method
                connectTimeout = connectTimeoutMs
                readTimeout = readTimeoutMs
                useCaches = false
                instanceFollowRedirects = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Accept-Encoding", "identity")
                if (!token.isNullOrBlank()) {
                    setRequestProperty("Authorization", "Bearer $token")
                }
                for ((k, v) in extraHeaders) setRequestProperty(k, v)
                // 设备端口是明文 HTTP：令牌之外还要一份 HMAC 才算「这条请求真没被改过」。
                // 配对本身没有 sign_key，所以只有拿到令牌之后才签（服务端也只免这一条）。
                val signKey = prefs.signKey
                if (!token.isNullOrBlank() && !signKey.isNullOrBlank()) {
                    val digest = fileDigest ?: sha256Hex(bodyBytes ?: ByteArray(0))
                    signRequest(this, method, target, digest, signKey)
                }
                if (bodyBytes != null) {
                    doOutput = true
                    setRequestProperty("Content-Type", contentType ?: "application/json; charset=utf-8")
                    // 定长模式：签名里的 Content-Length 必须就是实际发出去的那个数，
                    // 用 chunked 会让服务端算出来的摘要对不上（表现为 401「签名不正确」）。
                    setFixedLengthStreamingMode(bodyBytes.size)
                    if (onWriteProgress == null) {
                        outputStream.use { it.write(bodyBytes) }
                    } else {
                        // 分块写 + 每块报一次进度：定长模式下 Content-Length 不变，
                        // 签名里的 `multipart:<len>:<sha>` 仍然对得上（只是多报几个数）
                        val total = bodyBytes.size.toLong()
                        outputStream.use { os ->
                            var off = 0
                            val chunk = 64 * 1024
                            while (off < bodyBytes.size) {
                                val len = minOf(chunk, bodyBytes.size - off)
                                os.write(bodyBytes, off, len)
                                os.flush()
                                off += len
                                onWriteProgress.invoke(off.toLong(), total)
                            }
                        }
                    }
                }
            }

            val status = conn.responseCode
            val stream = if (status in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }.orEmpty()

            val obj = try {
                JSONObject(text)
            } catch (e: Exception) {
                throw ApiException(
                    when {
                        status == 401 -> "设备令牌无效或已被撤销，请重新配对"
                        status == 403 -> "NAS 拒绝了这次访问（来源不在内网/组网范围内）"
                        status in 200..299 -> "服务器返回的内容不是 JSON，确认地址是否指向设备端口 7801"
                        else -> "HTTP $status"
                    },
                    status
                )
            }

            if (status !in 200..299) {
                throw ApiException(obj.optString("message").ifBlank { "HTTP $status" }, status)
            }
            if (System.currentTimeMillis() - startedAt > 1_000) {
                android.util.Log.i(
                    "PjApi",
                    "线路慢 ${Endpoints.describe(prefs, urlStr.substringBefore(apiPrefix))} " +
                        "${System.currentTimeMillis() - startedAt}ms",
                )
            }
            return obj
        } finally {
            conn?.disconnect()
        }
    }

    /**
     * 只测「这条地址现在通不通」，用于设置页的「测试线路」。
     * 成功也会返回耗时，但**不会**改动当前线路（测一下不该改变实际走向）。
     */
    fun testBase(base: String): Result<Long> = runCatching {
        val startedAt = System.currentTimeMillis()
        try {
            callOnce(
                "GET", base.trimEnd('/') + apiPrefix + "/sync/state", null, requireToken(), 5_000,
                null, null, null, emptyMap(), connectTimeoutMs = 3_000,
            )
        } catch (e: java.io.IOException) {
            // 设置页一行放不下整车文案，这里只给「为什么不通」的短标签
            throw ApiException(
                when (e) {
                    is java.net.SocketTimeoutException -> "超时"
                    is java.net.ConnectException -> "连不上"
                    is java.net.UnknownHostException -> "地址解析失败"
                    else -> "网络错误"
                }
            )
        }
        System.currentTimeMillis() - startedAt
    }

    private fun mapIoError(e: java.io.IOException?): ApiException = when (e) {
        is java.net.SocketTimeoutException ->
            ApiException("连接超时：局域网和组网都没连上，确认手机和 NAS 在同一网络或组网已连上")
        is java.net.UnknownHostException -> ApiException("找不到服务器：地址填错了？")
        is java.net.ConnectException ->
            ApiException("连不上服务器：局域网地址和组网地址都不通，确认端口（7801）和网页端手机客户端通道")
        null -> ApiException("网络请求失败")
        else -> ApiException(e.message ?: "网络请求失败")
    }

    companion object {
        /**
         * 复刻服务端 `services/device-sign.js` 的签名串：
         *   `${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}`
         * · ts     Unix 秒（服务端容差 ±300s，手机时钟不准会被拒，文案会提示对时）
         * · nonce  随机串（服务端要求 ≥16 字符，同一 nonce 10 分钟内只能用一次）
         * · path   含 `/api/v1` 前缀与查询串 —— 用 URL 自己的 path+query，别拿路径参数拼
         * · digest sha256(请求体原始字节) 的小写 hex；无请求体就是空串的 sha256
         */
        private fun signRequest(
            conn: HttpURLConnection,
            method: String,
            target: URL,
            bodyDigest: String,
            key: String,
        ) {
            val ts = (System.currentTimeMillis() / 1000).toString()
            val nonce = UUID.randomUUID().toString().replace("-", "")
            val pathWithQuery = target.path + (target.query?.let { "?$it" } ?: "")
            val canonical = "$ts\n$nonce\n${method.uppercase()}\n$pathWithQuery\n$bodyDigest"
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(key.toByteArray(Charsets.UTF_8), "HmacSHA256"))
            val sign = mac.doFinal(canonical.toByteArray(Charsets.UTF_8))
                .joinToString("") { String.format("%02x", it) }
            conn.setRequestProperty("X-PJ-Ts", ts)
            conn.setRequestProperty("X-PJ-Nonce", nonce)
            conn.setRequestProperty("X-PJ-Sign", sign)
        }

        private fun sha256Hex(bytes: ByteArray): String =
            MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { String.format("%02x", it) }

        /**
         * 文件名要进 multipart 头的 `filename="..."`：非 ASCII、引号、换行都会破坏头部语法
         * （服务端只拿它取扩展名，落盘名是它自己生成的）。所以统一压成 ASCII 安全名，
         * 扩展名保留 —— 扩展名不对，服务端会按"不支持的文件类型"拒掉。
         */
        private fun safeFileName(name: String): String {
            val clean = name.replace("\\", "/").substringAfterLast('/')
            val ext = clean.substringAfterLast('.', "").lowercase().filter { it.isLetterOrDigit() }
            val base = clean.substringBeforeLast('.', "photo")
                .map { if (it.code in 32..126 && it != '"' && it != '\\') it else '_' }
                .joinToString("")
                .ifBlank { "photo" }
            return if (ext.isBlank()) base else "$base.$ext"
        }

        /** 允许直接粘贴 `192.168.1.5:7801`、`http://…/api/v1` 等写法 */
        fun normalizeBase(input: String): String {
            // 中文输入法会把 "." 打成 "。"、把 ":" 打成 "："，全角数字也很常见。
            // 用户照着 NAS 上的地址敲，一个字打错就变成"连不上"，而界面上看起来一模一样 ——
            // 这是最没必要让人踩的坑，所以在这里统一折成半角（真机复现过：`192。168。1。9：7801`）。
            var s = halfWidth(input).trim()
            if (s.isEmpty()) return s
            // 手机键盘容易带进来的零宽字符 / 空格
            s = s.replace("\u200B", "").replace("\u00A0", "").replace(" ", "")
            if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://$s"
            s = s.trimEnd('/')
            if (s.endsWith("/api/v1")) s = s.removeSuffix("/api/v1").trimEnd('/')
            // 没写端口时补设备端口，避免落到 80 端口拿到网页界面
            val schemeEnd = s.indexOf("://") + 3
            val rest = s.substring(schemeEnd)
            if (!rest.contains(':') && !rest.contains('/')) s = "$s:7801"
            // 到这里必须是「协议 + 主机 + 端口」这一个形状。粘错了（两个地址粘在一起、
            // 少了端口、带了路径）就在这里拦下给人一句人话，别让 NumberFormatException
            // 冒到界面上 —— 真机上见过用户被 "For input string: \"7801http:\"" 挡在门外。
            val m = Regex("^(https?)://([A-Za-z0-9._-]+)(?::(\\d{1,5}))?$").find(s)
                ?: throw ApiException("NAS 地址看起来不对，只要填 `192.168.1.190:7801` 这样的一个地址")
            val port = m.groupValues[3].ifBlank { "7801" }.toIntOrNull()
            if (port == null || port !in 1..65535) {
                throw ApiException("端口不对：设备端口默认是 7801，填 `192.168.1.190:7801` 这样")
            }
            return "${m.groupValues[1]}://${m.groupValues[2]}:$port"
        }

        /**
         * 全角 → 半角。
         * 只折 ASCII 区间（U+FF01–U+FF5E）与全角空格，中文本身不动 —— 地址里也不该有中文。
         * 顺带把中文句号 `。`(U+3002) 当 "."、全角冒号已在上面的区间里。
         */
        fun halfWidth(input: String): String {
            val sb = StringBuilder(input.length)
            for (ch in input) {
                when {
                    ch == '\u3000' -> sb.append(' ')
                    ch == '\u3002' -> sb.append('.')
                    ch.code in 0xFF01..0xFF5E -> sb.append((ch.code - 0xFEE0).toChar())
                    else -> sb.append(ch)
                }
            }
            return sb.toString()
        }
    }
}
