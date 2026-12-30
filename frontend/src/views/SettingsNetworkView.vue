<template>
  <div class="network-settings-view" data-testid="settings-network-page">
    <div class="network-page-head">
      <button type="button" class="network-back-btn" @click="goBack" data-testid="settings-network-back">
        <span aria-hidden="true">‹</span> 设置
      </button>
      <h2>组网与 Web 访问</h2>
      <button
        v-if="!isWebSession"
        type="button"
        class="network-refresh-btn"
        :disabled="refreshing"
        @click="refreshAll"
        data-testid="settings-network-refresh"
      >
        {{ refreshing ? '刷新中…' : '刷新状态' }}
      </button>
    </div>

    <p class="network-page-desc">
      手机 App 配对、同步冲突、数据对账与 Web 访问（局域网 / 公网反代）集中在这里管理。
    </p>

    <!-- 家庭 Web 会话仅开放日常模块；即使直接输入地址也不展示组网配置、也不发起管理员请求 -->
    <div v-if="isWebSession" class="network-session-limited" data-testid="settings-network-web-limited">
      当前为家庭 Web 访问：手机配对、同步冲突、数据对账与 Web 访问配置仅在飞牛桌面提供，请到飞牛桌面操作。
    </div>

    <div v-else class="network-sections">
      <!-- 顶部状态总览：一眼看到 Web / 手机客户端 / 同步冲突，点一下滚到对应区块 -->
      <div class="overview-grid" data-testid="settings-network-overview" aria-label="连接状态总览">
        <button
          v-if="canManageWeb"
          type="button"
          class="overview-item"
          @click="scrollToSection('web')"
          data-testid="overview-web"
        >
          <span class="overview-label">Web 访问</span>
          <span class="overview-value" :class="webSummaryClass" data-testid="overview-web-value">{{ webSummaryText }}</span>
        </button>
        <button
          type="button"
          class="overview-item"
          @click="scrollToSection('mobile')"
          data-testid="overview-mobile"
        >
          <span class="overview-label">手机客户端</span>
          <span class="overview-value" :class="mobileStatusClass" data-testid="overview-mobile-value">{{ mobileStatusText }}</span>
        </button>
        <button
          type="button"
          class="overview-item"
          @click="scrollToSection('audit')"
          data-testid="overview-conflicts"
        >
          <span class="overview-label">同步冲突</span>
          <span class="overview-value" :class="conflictSummaryClass" data-testid="overview-conflicts-value">{{ conflictSummaryText }}</span>
        </button>
      </div>

      <!-- Web 访问：仅飞牛网关管理员可见；普通成员看不到 -->
      <div v-if="canManageWeb" class="section" data-testid="settings-web-access-section">
        <WebAccessCard ref="webCardRef" :show-refresh="false" @status-change="onWebStatusChange" @status-error="onWebStatusError" />
      </div>

      <!-- 手机客户端：通道开关和同意仍在 pair.html 上（要勾同意才会开端口），这里展示实时状态与设备管理 -->
      <div class="section mobile-section" data-testid="settings-mobile-client-section">
        <div class="mobile-head">
          <div class="mobile-title-row">
            <h3>手机客户端</h3>
            <span class="status-pill" :class="mobileStatusClass" role="status" aria-live="polite" data-testid="mobile-status-badge">{{ mobileStatusText }}</span>
          </div>
          <button
            type="button"
            class="text-action"
            :disabled="mobileLoading"
            @click="refreshMobile(false)"
            data-testid="mobile-refresh"
          >
            {{ mobileLoading ? '刷新中…' : '刷新' }}
          </button>
        </div>
        <p class="mobile-desc">
          给安卓 / iOS App 用的直连通道，<b>默认关闭</b>；开启前需在配对页阅读说明并勾选同意。只用电脑浏览器访问 Web 版时，不需要开启它。
        </p>

        <div v-if="mobileError" class="alert alert-error" role="alert" data-testid="mobile-status-error">
          <span>{{ mobileError }}</span>
          <button type="button" class="text-action alert-action" :disabled="mobileLoading" @click="refreshMobile(false)">{{ mobileLoading ? '重试中…' : '重试' }}</button>
        </div>
        <div v-else-if="!channel" class="channel-loading" data-testid="mobile-status-loading">正在读取手机客户端状态…</div>

        <template v-else>
          <div v-if="channel.enabled && !channel.listening" class="alert alert-error" role="alert" data-testid="mobile-listen-error">
            <span>通道已开启但端口未监听：{{ channel.last_error || '启动失败，请到配对页查看原因或重新开关一次' }}。</span>
          </div>
          <div v-if="channel.allow_public" class="alert alert-warn" data-testid="mobile-public-warning">
            <span>来源策略包含公网：已放行来自公网反代的连接。请确保配对码保密，只通过 HTTPS 反向代理转发，<b>不要把 {{ channel.port }} 端口直接映射到公网</b>；不需要时到配对页关闭「允许公网」。</span>
          </div>
          <div v-if="channel.blocked_count > 0" class="mobile-blocked" data-testid="mobile-blocked-info">
            已拦截 {{ channel.blocked_count }} 次非允许来源的访问
            <template v-if="channel.last_blocked_ip">
              （最近：{{ channel.last_blocked_ip }}<template v-if="channel.last_blocked_at"> · {{ fmtTime(channel.last_blocked_at) }}</template>）
            </template>。
          </div>

          <div v-if="channel.enabled && channel.listening" class="channel-detail" data-testid="mobile-channel-detail">
            <div class="channel-meta">
              监听端口 <b>{{ channel.port }}</b> · {{ channel.secure ? 'HTTPS' : 'HTTP' }} · 来源策略：{{ channel.allow_public ? '允许公网' : '仅内网与组网' }}
            </div>
            <div v-if="allAddresses.length" class="addr-group" data-testid="mobile-addresses">
              <div class="addr-group-title">手机 App 填写的服务器地址</div>
              <div v-for="a in lanAddresses" :key="a" class="addr-row" data-testid="mobile-lan-url">
                <span class="addr-tag">局域网</span>
                <code class="addr-value">{{ a }}</code>
                <button type="button" class="text-action" :aria-label="`复制局域网地址 ${a}`" @click="copyAddress(a)" data-testid="mobile-copy-address">复制</button>
              </div>
              <div v-for="a in tailnetAddresses" :key="a" class="addr-row" data-testid="mobile-tailnet-url">
                <span class="addr-tag addr-tag-tailnet">组网</span>
                <code class="addr-value">{{ a }}</code>
                <button type="button" class="text-action" :aria-label="`复制组网地址 ${a}`" @click="copyAddress(a)" data-testid="mobile-copy-address">复制</button>
              </div>
            </div>
            <div v-else class="channel-hint" data-testid="mobile-no-address">
              暂时没有检测到可用的局域网或组网地址；请确认 NAS 网络已连接后点「刷新」。
            </div>
            <div v-if="!tailnetAddresses.length" class="channel-hint" data-testid="mobile-tailnet-hint">
              未检测到组网地址（100.64.x.x）：出门想用手机 App 连 NAS，需自行配置 Tailscale 等组网；在家用同一 Wi-Fi 走局域网地址即可。
            </div>
            <div v-if="!lanAddresses.length && tailnetAddresses.length" class="channel-hint">
              当前只检测到组网地址，手机也需要加入同一组网。
            </div>
            <div class="channel-hint" data-testid="mobile-app-vs-web-hint">
              浏览器请用上方「Web 访问」入口；这里的地址与配对码只用于手机 App 配对和同步。
            </div>
          </div>
          <div v-else-if="!channel.enabled" class="setting-hint" data-testid="mobile-disabled-hint">
            通道当前已关闭，手机 App 无法连接。需要时点下方「配对 / 管理手机 App」，在配对页勾选同意后开启；用毕可随时关闭。
          </div>
        </template>

        <!-- 通道可用时可在页面内直接生成一次性配对码；否则引导到配对页开启 -->
        <div v-if="canGenerateCode" class="pair-code-panel">
          <div class="mobile-actions">
            <n-button type="primary" :loading="pairCodeLoading" @click="generatePairCode" data-testid="mobile-generate-code">
              {{ pairCode ? '重新生成配对码' : '生成配对码' }}
            </n-button>
            <n-badge :value="conflictCount" :max="99" :show="conflictCount > 0 && !conflictError">
              <n-button @click="openConflictDialog" data-testid="settings-conflict-open">同步冲突</n-button>
            </n-badge>
            <n-button secondary type="primary" @click="openPairPage" data-testid="settings-mobile-pair-open">配对 / 管理手机 App</n-button>
          </div>
          <div v-if="pairCode" class="pair-code-box" role="group" aria-label="一次性配对码" data-testid="mobile-pair-code-box">
            <div class="pair-code-label">一次性配对码</div>
            <div class="pair-code-value" data-testid="mobile-pair-code">{{ pairCode.code }}</div>
            <div class="pair-code-timer" :class="{ expired: pairCodeLeft <= 0 }" data-testid="mobile-pair-code-timer">
              {{ pairCodeLeftText }}
            </div>
            <div class="pair-code-tip">在手机 App 填上面的服务器地址与配对码完成配对；配对码只能用一次，过期请重新生成。</div>
          </div>
        </div>
        <div v-else class="mobile-actions">
          <n-button type="primary" @click="openPairPage" data-testid="settings-mobile-pair-open">配对 / 管理手机 App</n-button>
          <n-badge :value="conflictCount" :max="99" :show="conflictCount > 0 && !conflictError">
            <n-button @click="openConflictDialog" data-testid="settings-conflict-open">同步冲突</n-button>
          </n-badge>
        </div>

        <!-- 已配对设备：生效中的直接列出，撤销后就无法再访问数据 -->
        <div class="devices-block" data-testid="mobile-devices">
          <div class="devices-head">
            <span class="devices-title">已配对设备</span>
            <span class="devices-count" data-testid="mobile-device-count">{{ deviceCountText }}</span>
          </div>
          <div v-if="devicesError" class="alert alert-error" role="alert" data-testid="mobile-devices-error">
            <span>{{ devicesError }}</span>
            <button type="button" class="text-action alert-action" :disabled="mobileLoading" @click="refreshMobile(false)">{{ mobileLoading ? '重试中…' : '重试' }}</button>
          </div>
          <div v-else-if="!devicesLoaded" class="devices-empty" data-testid="mobile-devices-loading">正在读取设备列表…</div>
          <template v-else>
            <div v-if="!activeDevices.length" class="devices-empty" data-testid="mobile-devices-empty">还没有生效中的配对设备。</div>
            <div v-for="d in activeDevices" :key="d.id" class="device-row" data-testid="mobile-device-row">
              <div class="device-info">
                <div class="device-name">{{ deviceLabel(d) }}</div>
                <div class="device-meta">
                  最近活跃：{{ d.last_seen_at ? fmtTime(d.last_seen_at) : '从未' }}<template v-if="d.last_ip"> · {{ d.last_ip }}</template>
                </div>
              </div>
              <n-popconfirm positive-text="撤销" negative-text="取消" @positive-click="revokeDevice(d)">
                <template #trigger>
                  <n-button
                    size="tiny"
                    type="error"
                    secondary
                    :loading="revokingId === d.id"
                    :disabled="revokingId !== '' || revokingAll"
                    :aria-label="`撤销设备 ${deviceLabel(d)}`"
                    data-testid="mobile-revoke-device"
                  >
                    撤销
                  </n-button>
                </template>
                撤销「{{ deviceLabel(d) }}」？这台设备之后将无法访问数据，需要重新配对。
              </n-popconfirm>
            </div>
            <div v-if="revokedDeviceCount > 0" class="devices-revoked-hint" data-testid="mobile-revoked-count">
              另有 {{ revokedDeviceCount }} 台已撤销设备（历史记录可在配对页查看）。
            </div>
            <div v-if="activeDevices.length > 1" class="devices-revoke-all">
              <n-popconfirm positive-text="全部撤销" negative-text="取消" @positive-click="revokeAllDevices">
                <template #trigger>
                  <n-button
                    size="tiny"
                    type="error"
                    tertiary
                    :loading="revokingAll"
                    :disabled="revokingId !== ''"
                    data-testid="mobile-revoke-all"
                  >
                    撤销全部设备
                  </n-button>
                </template>
                撤销全部 {{ activeDevices.length }} 台设备？所有手机 App 都需要重新配对。
              </n-popconfirm>
            </div>
          </template>
        </div>
      </div>

      <!-- 数据对账：NAS 自身干不干净 —— 孤儿行 / 没版本号 / 同日重复 / 过期留痕 / 缺文件 -->
      <div class="section" data-testid="settings-audit-section">
        <h3>数据对账 · NAS 侧</h3>
        <div class="network-section-hint">
          这里查的是 <b>NAS 自己那份数据</b>（孤儿行 / 没有版本号 / 同一天多行 / 过期留痕 / 缺文件的索引）。
          手机本地「改了还没传上来」那部分只有手机看得到，请到 App 的「设置 → 数据对账」里查。
        </div>
        <AuditCard @open-conflicts="openConflictDialog" />
      </div>

      <ConflictResolveDialog v-model:show="showConflicts" @resolved="refreshConflictCount" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NBadge, NPopconfirm, useMessage } from 'naive-ui'
import ConflictResolveDialog from '@/components/sync/ConflictResolveDialog.vue'
import AuditCard from '@/components/settings/AuditCard.vue'
import WebAccessCard from '@/components/web/WebAccessCard.vue'
import { webAuthState } from '@/utils/web-auth'
import { syncApi } from '@/api/sync'
import { devicesApi, type DeviceChannelStatus, type DeviceInfo } from '@/api/devices'
import { parseServerTime } from '@/utils/format'
import { copyTextToClipboard } from '@/utils/clipboard'

const router = useRouter()
const message = useMessage()

const isWebSession = computed(() => webAuthState.channel === 'web')
const canManageWeb = computed(() => webAuthState.canManageWeb)

function goBack(): void {
  const state = window.history.state as { back?: string | null } | null
  if (state && state.back) router.back()
  else router.push('/settings')
}

// 配对页是随包的独立静态页（app/ui/pair.html），不经过 SPA 路由；
// 用相对路径，网关前缀 /app/pregnancyjournal 会自动带上。
function openPairPage(): void {
  window.open('pair.html', '_blank', 'noopener')
}

// ---- 顶部状态总览 & 锚点滚动 ----
type SectionKey = 'web' | 'mobile' | 'audit'
const SECTION_TESTIDS: Record<SectionKey, string> = {
  web: 'settings-web-access-section',
  mobile: 'settings-mobile-client-section',
  audit: 'settings-audit-section',
}

function scrollToSection(key: SectionKey): void {
  const target = document.querySelector(`[data-testid="${SECTION_TESTIDS[key]}"]`)
  if (target && typeof (target as HTMLElement).scrollIntoView === 'function') {
    ;(target as HTMLElement).scrollIntoView({ behavior: 'smooth', block: 'start' })
  }
}

// ---- Web 访问状态（由 WebAccessCard 同步只读快照） ----
interface WebStatusSnapshot {
  enabled: boolean
  listening: boolean
  public_mode: boolean
  has_password: boolean
  sessions_count: number
  port: number
  last_error: string | null
  disclaimerPaused: boolean
}

const webCardRef = ref<{ refresh?: () => Promise<void> } | null>(null)
const webStatus = ref<WebStatusSnapshot | null>(null)
const webStatusError = ref(false)

function onWebStatusChange(snapshot: WebStatusSnapshot): void {
  webStatus.value = snapshot
  webStatusError.value = false
}

function onWebStatusError(): void {
  webStatusError.value = true
}

const webSummaryText = computed(() => {
  // 读取失败优先：已有旧快照时也不能继续展示过期状态
  if (webStatusError.value) return '读取失败'
  if (!webStatus.value) return '读取中…'
  const s = webStatus.value
  if (s.listening) return s.public_mode ? '公网反代已开启' : '局域网已开启'
  if (s.disclaimerPaused) return '已暂停（待确认）'
  if (s.enabled) return '已开启但未监听'
  return '未开启'
})

const webSummaryClass = computed(() => {
  if (webStatusError.value) return 'danger'
  if (!webStatus.value) return 'off'
  if (webStatus.value.listening) return 'ok'
  if (webStatus.value.enabled) return 'warn'
  return 'off'
})

// ---- 手机客户端通道实时状态 ----
const channel = ref<DeviceChannelStatus | null>(null)
const mobileLoading = ref(false)
const mobileError = ref('')

const lanAddresses = computed(() => channel.value?.addresses?.lan || [])
const tailnetAddresses = computed(() => channel.value?.addresses?.tailnet || [])
const allAddresses = computed(() => [...lanAddresses.value, ...tailnetAddresses.value])
const canGenerateCode = computed(() => !mobileError.value && !!(channel.value?.enabled && channel.value?.listening))

const mobileStatusText = computed(() => {
  if (mobileError.value) return '读取失败'
  if (!channel.value) return '读取中…'
  const c = channel.value
  if (c.enabled && c.listening) return `已开启 · ${c.device_count} 台`
  if (c.enabled) return '已开启但未监听'
  return '未开启'
})

const mobileStatusClass = computed(() => {
  if (mobileError.value) return 'danger'
  if (!channel.value) return 'off'
  const c = channel.value
  if (c.enabled && c.listening) return c.allow_public ? 'warn' : 'ok'
  if (c.enabled) return 'danger'
  return 'off'
})

// ---- 已配对设备 ----
const devices = ref<DeviceInfo[]>([])
const devicesLoaded = ref(false)
const devicesError = ref('')
const revokingId = ref('')
const revokingAll = ref(false)

const activeDevices = computed(() => devices.value.filter((d) => !d.revoked_at))
const revokedDeviceCount = computed(() => devices.value.filter((d) => !!d.revoked_at).length)
const deviceCountText = computed(() => {
  if (devicesError.value) return '读取失败'
  if (!devicesLoaded.value) return '读取中…'
  return `${activeDevices.value.length} 台生效中`
})

/** 设备名兜底 + 同名设备补尾号，避免列表里两行同名时不知道撤销哪一台 */
function rawDeviceName(d: DeviceInfo): string {
  return typeof d.name === 'string' && d.name.trim() ? d.name.trim() : '未命名设备'
}
function deviceLabel(d: DeviceInfo): string {
  const base = rawDeviceName(d)
  const sameName = devices.value.filter((x) => !x.revoked_at && rawDeviceName(x) === base)
  if (sameName.length < 2) return base
  const tail = String(d.id || '').replace(/-/g, '').slice(-4) || '????'
  return `${base} · 尾号 ${tail}`
}

function syncChannelDeviceCount(): void {
  if (!channel.value) return
  // 撤销后本地先对账生效设备数，避免随后静默刷新失败时概览/徽标仍显示旧设备数
  channel.value = { ...channel.value, device_count: devices.value.filter((d) => !d.revoked_at).length }
}

function errorText(reason: unknown, fallback: string): string {
  if (reason instanceof Error && reason.message) return reason.message
  if (reason && typeof reason === 'object' && typeof (reason as { message?: unknown }).message === 'string') {
    return (reason as { message: string }).message
  }
  return fallback
}

function fmtTime(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '—'
  // 设备时间由 SQLite datetime('now') 写入（无时区 UTC），统一走 parseServerTime 转本地时区（CS-15）
  const d = parseServerTime(value)
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : '—'
}

// mobileEpoch：撤销设备时递增，让撤销前发出的在途读取结果失效；
// mobileReqSeq：每次新发起的读取递增，区分新旧请求，避免旧请求收尾时误清新的加载态。
// 两者分开后，撤销后发起的静默刷新不会复用已被作废的旧 Promise，也不必等旧响应返回。
let mobileEpoch = 0
let mobileReqSeq = 0
let mobileInFlight: { epoch: number; seq: number; promise: Promise<void> } | null = null

function refreshMobile(silent = false): Promise<void> {
  if (mobileInFlight && mobileInFlight.epoch === mobileEpoch) return mobileInFlight.promise
  mobileLoading.value = true
  const epoch = mobileEpoch
  const seq = ++mobileReqSeq
  const run = (async () => {
    // 非静默重试期间保留错误态（按钮显示「重试中…」），直到对应请求成功才撤掉错误提示；
    // 否则一清空 mobileError 就会在请求返回前重新露出旧通道详情和生成配对码入口。
    try {
      const [chRes, devRes] = await Promise.allSettled([devicesApi.channelStatus(), devicesApi.list()])
      if (epoch !== mobileEpoch || seq !== mobileReqSeq) return
      if (chRes.status === 'fulfilled') {
        const data = chRes.value.data
        if (data && typeof data === 'object') {
          const addresses = data.addresses && typeof data.addresses === 'object' ? data.addresses : { lan: [], tailnet: [] }
          channel.value = {
            ...data,
            addresses: {
              lan: Array.isArray(addresses.lan) ? addresses.lan : [],
              tailnet: Array.isArray(addresses.tailnet) ? addresses.tailnet : [],
            },
          }
          mobileError.value = ''
          if (!data.enabled || !data.listening) clearPairCode()
        } else if (!silent) {
          mobileError.value = '手机客户端状态返回异常，请稍后重试'
        }
      } else if (!silent || !channel.value) {
        mobileError.value = errorText(chRes.reason, '读取手机客户端状态失败，请稍后重试')
      }
      if (devRes.status === 'fulfilled') {
        devices.value = Array.isArray(devRes.value.data) ? devRes.value.data : []
        devicesLoaded.value = true
        devicesError.value = ''
      } else if (!silent || !devicesLoaded.value) {
        devicesError.value = errorText(devRes.reason, '读取已配对设备失败，请稍后重试')
      }
    } finally {
      // 只有当前最新一次读取才有资格收尾；已被作废的旧请求即使更晚返回，也不能清掉新请求的加载态
      if (seq === mobileReqSeq) {
        mobileLoading.value = false
        if (mobileInFlight && mobileInFlight.seq === seq) mobileInFlight = null
      }
    }
  })()
  mobileInFlight = { epoch, seq, promise: run }
  return run
}

// ---- 一次性配对码（仅在通道已开启并监听时可用） ----
const pairCode = ref<{ code: string; expiresAt: number } | null>(null)
const pairCodeLoading = ref(false)
const pairCodeNow = ref(Date.now())
let pairCodeTimer: ReturnType<typeof setInterval> | null = null

const pairCodeLeft = computed(() => {
  if (!pairCode.value) return 0
  return Math.max(0, Math.ceil((pairCode.value.expiresAt - pairCodeNow.value) / 1000))
})
const pairCodeLeftText = computed(() => {
  const sec = pairCodeLeft.value
  if (sec <= 0) return '已过期，请重新生成'
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return `还剩 ${m}:${s < 10 ? '0' : ''}${s} 有效`
})

function stopPairCodeTimer(): void {
  if (pairCodeTimer !== null) {
    clearInterval(pairCodeTimer)
    pairCodeTimer = null
  }
}

function clearPairCode(): void {
  stopPairCodeTimer()
  pairCode.value = null
}

function startPairCodeTimer(): void {
  stopPairCodeTimer()
  pairCodeNow.value = Date.now()
  pairCodeTimer = setInterval(() => {
    pairCodeNow.value = Date.now()
    if (pairCode.value && pairCodeNow.value >= pairCode.value.expiresAt) stopPairCodeTimer()
  }, 1000)
}

async function generatePairCode(): Promise<void> {
  if (!canGenerateCode.value) {
    message.warning('请先在配对页开启手机客户端通道')
    return
  }
  if (pairCodeLoading.value) return
  pairCodeLoading.value = true
  try {
    const res = await devicesApi.createPairCode()
    const code = res.data?.code
    if (!code) {
      message.error('生成配对码失败：服务端没有返回配对码')
      return
    }
    const ttl = Number(res.data?.expires_in) > 0 ? Number(res.data?.expires_in) : 300
    pairCode.value = { code, expiresAt: Date.now() + ttl * 1000 }
    startPairCodeTimer()
    message.success('配对码已生成，请尽快在手机 App 使用')
  } catch (e) {
    message.error(errorText(e, '生成配对码失败，请稍后重试'))
  } finally {
    pairCodeLoading.value = false
  }
}

// NAS 常见访问方式是局域网 http://（非安全上下文），复制统一走 utils/clipboard：
// 安全上下文用 Clipboard API + 超时，失败或无 API 时回退隐藏 textarea + execCommand('copy')。
async function copyAddress(url: string): Promise<void> {
  const ok = await copyTextToClipboard(url)
  if (ok) message.success('服务器地址已复制')
  else message.warning('复制失败，请手动选择地址复制')
}

async function revokeDevice(device: DeviceInfo): Promise<void> {
  if (revokingId.value || revokingAll.value) return
  revokingId.value = device.id
  mobileEpoch++ // 使撤销前发出的旧设备列表/通道读取失效（不影响撤销后新发起的刷新）
  try {
    const label = deviceLabel(device)
    const res = await devicesApi.revoke(device.id)
    if (res.data && res.data.revoked === false) throw new Error('设备不存在或已撤销')
    // 撤销确认期间也可能有新的读取发出（当时读到的是撤销前状态）：成功后再次整体作废，
    // 保证随后静默刷新一定会拿到撤销后的新结果，而不是复用确认期间的在途请求。
    mobileEpoch++
    // 成功后先在本地标记，避免随后静默刷新偶发失败时旧设备行还挂在列表里让人误以为没撤掉
    const revokedAt = new Date().toISOString()
    devices.value = devices.value.map((d) => (d.id === device.id && !d.revoked_at ? { ...d, revoked_at: revokedAt } : d))
    syncChannelDeviceCount()
    message.success(`已撤销「${label}」`)
    await refreshMobile(true)
  } catch (e) {
    message.error(errorText(e, '撤销设备失败，请稍后重试'))
    void refreshMobile(true) // 失败时也重建一次读取，避免失效旧请求后列表停在中间态
  } finally {
    revokingId.value = ''
  }
}

async function revokeAllDevices(): Promise<void> {
  if (revokingAll.value || revokingId.value) return
  revokingAll.value = true
  mobileEpoch++ // 使撤销前发出的旧设备列表/通道读取失效（不影响撤销后新发起的刷新）
  try {
    const activeCount = activeDevices.value.length
    const res = await devicesApi.revokeAll()
    // 同单台撤销：确认期间发出的读取可能仍是撤销前快照，成功后再次作废
    mobileEpoch++
    const rawRevoked = Number(res.data?.revoked)
    const revoked = Number.isFinite(rawRevoked) && rawRevoked >= 0 ? rawRevoked : activeCount
    const revokedAt = new Date().toISOString()
    devices.value = devices.value.map((d) => (d.revoked_at ? d : { ...d, revoked_at: revokedAt }))
    syncChannelDeviceCount()
    message.success(`已撤销 ${revoked} 台设备`)
    await refreshMobile(true)
  } catch (e) {
    message.error(errorText(e, '撤销设备失败，请稍后重试'))
    void refreshMobile(true) // 同上：失败后重建读取，确保界面与后端状态一致
  } finally {
    revokingAll.value = false
  }
}

// ---- 手机端同步冲突 ----
// 冲突是「手机和 NAS 各改了一遍同一条记录」的产物，后端不会替用户选，
// 只能在这里由人决定。数量挂在按钮徽标上，不处理就会一直攒着。
const showConflicts = ref(false)
const conflictCount = ref(0)
const conflictLoaded = ref(false)
const conflictError = ref(false)

const conflictSummaryText = computed(() => {
  if (conflictError.value) return '读取失败'
  if (!conflictLoaded.value) return '读取中…'
  return conflictCount.value > 0 ? `${conflictCount.value} 条待处理` : '无待处理'
})
const conflictSummaryClass = computed(() => {
  if (conflictError.value) return 'danger'
  if (!conflictLoaded.value) return 'off'
  return conflictCount.value > 0 ? 'warn' : 'ok'
})

let conflictReqSeq = 0
async function refreshConflictCount(): Promise<void> {
  const seq = ++conflictReqSeq
  try {
    const res = await syncApi.listConflicts()
    if (seq !== conflictReqSeq) return
    conflictCount.value = (res.data || []).length
    // 只在成功时清除错误态：重试期间保持「读取失败」并隐藏旧徽标，避免短暂露出过期数量
    conflictError.value = false
  } catch {
    if (seq !== conflictReqSeq) return
    // 读取失败必须如实展示为「读取失败」，不能显示成「无待处理」让人以为冲突已清零；
    // 首次读取失败按 0 存底，已有数字保留但界面不再展示旧徽标。
    conflictError.value = true
    if (!conflictLoaded.value) conflictCount.value = 0
  } finally {
    if (seq === conflictReqSeq) conflictLoaded.value = true
  }
}

function openConflictDialog(): void {
  showConflicts.value = true
}

// ---- 整体刷新 & 回到页面时自动刷新 ----
const refreshing = ref(false)

async function refreshAll(): Promise<void> {
  if (refreshing.value) return
  refreshing.value = true
  try {
    const tasks: Promise<unknown>[] = [refreshMobile(false), refreshConflictCount()]
    if (canManageWeb.value && webCardRef.value?.refresh) tasks.push(webCardRef.value.refresh())
    await Promise.all(tasks)
  } finally {
    refreshing.value = false
  }
}

// 从配对页新标签页切回来时，自动刷新通道状态与设备列表（不自动刷新 Web 卡，避免冲掉正在编辑的表单）
function onVisibilityChange(): void {
  if (document.visibilityState !== 'visible' || isWebSession.value) return
  refreshMobile(true)
  refreshConflictCount()
}

onMounted(() => {
  // Web 会话不请求管理员接口（否则会被 403）；主页面也已隐藏入口
  if (isWebSession.value) return
  refreshMobile(false)
  refreshConflictCount()
  document.addEventListener('visibilitychange', onVisibilityChange)
})

onBeforeUnmount(() => {
  document.removeEventListener('visibilitychange', onVisibilityChange)
  stopPairCodeTimer()
})
</script>

<style scoped>
.network-settings-view {
  max-width: 600px;
  margin: 0 auto;
  padding: 16px;
  overflow-x: hidden;
}

.network-page-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-bottom: 8px;
}

.network-back-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 36px;
  padding: 4px 8px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--primary-color);
  font: inherit;
  font-size: 14px;
  cursor: pointer;
}

.network-back-btn:hover {
  background: var(--tint-hover);
  color: var(--primary-color-hover);
}

.network-back-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.network-page-head h2 {
  margin: 0;
  font-size: 20px;
  color: var(--text-color);
}

.network-refresh-btn {
  margin-left: auto;
  min-height: 32px;
  padding: 4px 10px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-secondary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.network-refresh-btn:hover:not(:disabled) {
  background: var(--tint-hover);
  color: var(--text-color);
}

.network-refresh-btn:disabled {
  opacity: 0.6;
  cursor: default;
}

.network-refresh-btn:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.network-page-desc {
  margin: 0 0 14px;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-hint);
}

.overview-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(100px, 1fr));
  gap: 8px;
  margin-bottom: 16px;
}

.overview-item {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-width: 0;
  padding: 12px 14px;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-card);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.overview-item:hover {
  background: var(--bg-tint-pink);
  border-color: var(--primary-soft);
}

.overview-item:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

.overview-label {
  font-size: 12px;
  color: var(--text-hint);
}

.overview-value {
  font-size: 14px;
  font-weight: 700;
  line-height: 1.35;
  word-break: break-word;
}

.overview-value.ok { color: var(--success-ink); }
.overview-value.warn { color: var(--warning-ink); }
.overview-value.danger { color: var(--error-ink); }
.overview-value.off { color: var(--text-secondary); }

.section {
  background: var(--bg-card);
  border-radius: 12px;
  padding: 20px;
  margin-bottom: 16px;
  box-shadow: 0 1px 3px var(--tint-hover);
}

.section h3 {
  margin: 0 0 16px;
  font-size: 16px;
  color: var(--text-color);
}

.mobile-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.mobile-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.mobile-title-row h3 {
  margin: 0;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.status-pill.off { background: var(--bg-color-2); color: var(--text-secondary); }
.status-pill.ok { background: var(--bg-tint-mint); color: var(--success-ink); }
.status-pill.warn { background: var(--bg-tint-cream); color: var(--warning-ink); }
.status-pill.danger { background: var(--bg-tint-danger); color: var(--error-ink); }

.text-action {
  flex-shrink: 0;
  min-height: 28px;
  padding: 4px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--primary-color);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.text-action:hover:not(:disabled) {
  background: var(--tint-hover);
  color: var(--primary-color-hover);
}

.text-action:disabled {
  opacity: 0.55;
  cursor: default;
}

.text-action:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 1px;
}

.alert-action {
  margin: -4px -4px -4px 0;
}

.mobile-desc {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-hint);
}

.channel-loading {
  padding: 12px;
  margin-top: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-color-2);
  font-size: 12px;
  color: var(--text-hint);
}

.alert {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 8px;
  margin: 8px 0;
  padding: 9px 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  font-size: 13px;
  line-height: 1.6;
}

.alert-error {
  background: var(--bg-tint-danger);
  color: var(--error-ink);
}

.alert-warn {
  background: var(--bg-tint-cream);
  color: var(--warning-ink);
}

.mobile-blocked {
  margin: 8px 0;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--bg-tint-cream);
  color: var(--warning-ink);
  font-size: 12px;
  line-height: 1.6;
  word-break: break-word;
}

.channel-detail {
  margin: 10px 0 4px;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-color-2);
}

.channel-meta {
  margin-bottom: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
  word-break: break-word;
}

.channel-meta b {
  color: var(--text-color);
}

.addr-group-title {
  margin-bottom: 4px;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
}

.addr-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 4px 0;
}

.addr-tag {
  flex-shrink: 0;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--bg-tint-blue);
  color: var(--info-ink);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}

.addr-tag-tailnet {
  background: var(--bg-tint-pink);
  color: var(--primary-color);
}

.addr-value {
  flex: 1 1 auto;
  min-width: 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-color);
  word-break: break-all;
  user-select: all;
}

.channel-hint {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-hint);
}

.mobile-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  margin-top: 10px;
  padding: 12px 0 2px;
  border-top: 1px solid var(--border-color);
}

.pair-code-box {
  margin: 10px 0 2px;
  padding: 12px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  background: var(--bg-tint-pink);
  text-align: center;
}

.pair-code-label {
  font-size: 12px;
  color: var(--text-secondary);
}

.pair-code-value {
  margin: 4px 0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 28px;
  font-weight: 700;
  letter-spacing: 6px;
  line-height: 1.25;
  color: var(--primary-color);
  user-select: all;
}

.pair-code-timer {
  font-size: 12px;
  font-weight: 600;
  color: var(--success-ink);
}

.pair-code-timer.expired {
  color: var(--error-ink);
}

.pair-code-tip {
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint);
  text-align: left;
}

.devices-block {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px solid var(--border-color);
}

.devices-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.devices-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-color);
}

.devices-count {
  font-size: 12px;
  color: var(--text-hint);
}

.devices-empty {
  padding: 6px 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint);
}

.device-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 8px 0;
}

.device-row + .device-row {
  border-top: 1px solid var(--border-color);
}

.device-info {
  flex: 1 1 auto;
  min-width: 0;
}

.device-name {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text-color);
  overflow-wrap: anywhere;
}

.device-meta {
  margin-top: 2px;
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-hint);
  word-break: break-all;
}

.devices-revoked-hint {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-hint);
}

.devices-revoke-all {
  display: flex;
  justify-content: flex-end;
  margin-top: 8px;
}

.setting-item {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  padding: 10px 0;
  border-bottom: 1px solid var(--border-color);
}

.setting-hint {
  padding-top: 4px;
  margin-top: 4px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-hint);
}

.network-section-hint {
  margin: -8px 0 12px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-hint);
}

.network-session-limited {
  margin: 12px 0;
  padding: 14px 16px;
  border: 1px solid var(--border-color);
  border-radius: 12px;
  background: var(--bg-tint-cream);
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.7;
}

@media (max-width: 480px) {
  .network-settings-view {
    padding: 12px;
  }

  .section {
    padding: 16px;
  }

  .overview-grid {
    gap: 8px;
  }

  .overview-item {
    padding: 10px 12px;
  }

  /* 窄屏下操作按钮纵向铺满，避免长按钮名与徽标挤压换行错位 */
  .mobile-actions {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .mobile-actions :deep(.n-button) {
    width: 100%;
  }
}
</style>