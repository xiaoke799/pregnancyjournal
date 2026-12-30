package com.xiaoke799.pregnancyjournal.ui

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.xiaoke799.pregnancyjournal.net.FailKind
import com.xiaoke799.pregnancyjournal.net.failHintOf
import com.xiaoke799.pregnancyjournal.net.worthRetry

/**
 * 第 279 轮：错误三态模板里的「读失败」一行（收编 `docs/android-ui-spec.md` §三态模板）。
 *
 * 为什么抽出来：`net/Errors.kt` 里的 `failHintOf()` 从第 259 轮起就把失败分成了五档
 * （断网 / NAS 5xx / 4xx / 令牌失效 / 时钟偏差），但各页面自己拼那一行时口径很容易走回
 * 「网络或服务暂时不可用」—— 首页看板直到第 278 轮还是那句，用户看不出该「等」还是该「改」。
 *
 * 模板规矩（与首页提醒看板、统计页、运动指南现有的那几行一致，别再起新样式）：
 * - 文案：`failHintOf(kind, subject, detail)` 一处出，页面不再自己写句子；
 * - 字号 12sp / 行高 19.2sp，`onSurfaceVariant`（正文档，不抢卡片标题）；
 * - 需要重试时才给「重试」按钮：`FailKind.worthRetry()` 为 false 的两档（令牌失效 / 证书）
 *   给重试是骗人 —— 那两档要做的事在文案里（去设置页重新配对 / 清证书信任）；
 * - 按钮触控 ≥48dp；整行 `liveRegion=Polite`，读屏会在状态变化时播报；
 * - 自己不做间距：调用方用 `Spacer` / `padding` 摆（首页是卡内 `padding(vertical = 4.dp)`）。
 */
@Composable
fun FailLine(
    kind: FailKind?,
    subject: String,
    detail: String? = null,
    onRetry: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
) {
    val canRetry = onRetry != null && (kind ?: FailKind.Unknown).worthRetry()
    Row(
        modifier
            .fillMaxWidth()
            .semantics { liveRegion = LiveRegionMode.Polite },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            failHintOf(kind, subject, detail),
            modifier = Modifier.weight(1f).padding(end = 4.dp),
            fontSize = 12.sp,
            lineHeight = 19.2.sp,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (canRetry) {
            TextButton(
                onClick = { onRetry?.invoke() },
                modifier = Modifier.heightIn(min = 48.dp),
            ) {
                Text("重试", fontSize = 12.sp)
            }
        }
    }
}
