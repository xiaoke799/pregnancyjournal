<template>
  <div class="web-access-card settings-card" data-testid="web-access-card">
    <div class="web-access-head">
      <div>
        <div class="web-access-title-row">
          <h3 class="web-access-title">Web 访问</h3>
          <span class="web-access-badge" :class="badgeClass" data-testid="web-access-status-badge">{{ badgeText }}</span>
        </div>
        <p class="web-access-desc">
          给家人浏览器提供一条独立入口：默认关闭，开启后监听 <code>{{ cfg.host }}:{{ cfg.port || cfg.configured_port }}</code>。
          公网 HTTPS 反向代理、域名与防火墙由你自行配置；应用只提供能力开关与软件内安全（访问密码、会话、限流与 CSRF 校验）。
        </p>
        <p class="web-access-note">
          Web 会话只开放日常记录、相册、产检、日记、统计与页面级导出；整库备份/恢复、NAS 目录、设备配对、推送、日志与 Web 配置仍仅在飞牛桌面操作。
        </p>
      </div>
      <button v-if="props.showRefresh" type="button" class="web-access-ghost" :disabled="loading" @click="loadConfig()" data-testid="web-access-refresh">刷新状态</button>
    </div>

    <div v-if="loading && !loaded" class="web-access-loading">正在读取 Web 访问配置…</div>
    <div
      v-else-if="!loaded"
      class="web-access-alert web-access-alert-error web-access-load-failed"
      role="alert"
      data-testid="web-access-error"
    >
      <span>{{ error || '读取 Web 访问配置失败，请稍后重试' }}</span>
      <button type="button" class="web-access-ghost" :disabled="loading" @click="loadConfig()" data-testid="web-access-retry">重试</button>
    </div>

    <template v-else>
      <div v-if="cfg.host_warning" class="web-access-alert web-access-alert-warn" role="status" data-testid="web-access-host-warning">
        ⚠️ {{ cfg.host_warning }}
      </div>
      <div v-if="cfg.enabled && cfg.public_mode && !cfg.disclaimer_ack_ok" class="web-access-alert web-access-alert-warn" role="alert" data-testid="web-access-reack-warning">
        <div>免责声明已更新（当前版本 {{ cfg.disclaimer_version }}），公网反代模式已暂停监听（fail-closed）。请重新阅读并勾选确认后再继续使用。</div>
        <button type="button" class="web-access-ghost" :disabled="saving" @click="onPrimaryAction" data-testid="web-access-reack-open">重新确认并继续</button>
      </div>
      <div v-if="cfg.last_error" class="web-access-alert web-access-alert-error" role="alert" data-testid="web-access-last-error">
        上次监听错误：{{ cfg.last_error }}
      </div>
      <div v-if="error" class="web-access-alert web-access-alert-error" role="alert" data-testid="web-access-error">
        {{ error }}
      </div>

      <div v-if="cfg.listening" class="web-access-url" data-testid="web-access-url">
        <span class="web-access-url-label">访问入口</span>
        <div class="web-access-url-list">
          <template v-if="!cfg.public_mode && cfg.lan_urls.length > 0">
            <div v-for="u in cfg.lan_urls" :key="u" class="web-access-url-row" data-testid="web-access-lan-url">
              <code class="web-access-url-value">{{ u }}</code>
              <button type="button" class="web-access-ghost" :aria-label="`复制访问入口 ${u}`" @click="copyUrl(u)" data-testid="web-access-copy-url">复制</button>
            </div>
            <span class="web-access-muted">同一 Wi-Fi / 内网的家人设备可直接打开以上地址。</span>
          </template>
          <template v-else-if="!cfg.public_mode && cfg.lan_urls.length === 0">
            <div class="web-access-url-row">
              <code class="web-access-url-value">{{ cfg.url_hint }}</code>
              <button type="button" class="web-access-ghost" aria-label="复制访问入口地址格式" @click="copyUrl()" data-testid="web-access-copy-url">复制</button>
            </div>
            <span class="web-access-muted">未识别到可用局域网 IPv4 地址；请确认 PJ_WEB_HOST 与 NAS 网卡配置。</span>
          </template>
          <template v-else>
            <div class="web-access-url-row">
              <code class="web-access-url-value">{{ cfg.public_url || cfg.url_hint }}</code>
              <button type="button" class="web-access-ghost" :aria-label="`复制公网访问入口 ${cfg.public_url || cfg.url_hint}`" @click="copyUrl(cfg.public_url || cfg.url_hint)" data-testid="web-access-copy-url">复制</button>
            </div>
          </template>
        </div>
      </div>
      <div v-else-if="cfg.enabled && !cfg.listening && !(cfg.public_mode && !cfg.disclaimer_ack_ok)" class="web-access-alert web-access-alert-error">
        Web 访问开关为开启，但端口当前未监听；请查看上面的错误并重启应用或重新保存配置。
      </div>

      <!-- 模式选择 -->
      <div class="web-access-block">
        <div class="web-access-block-title">访问方式</div>
        <div class="web-access-modes" role="radiogroup" aria-label="Web 访问方式">
          <label class="web-access-mode" :class="{ active: mode === 'lan' }">
            <input type="radio" value="lan" v-model="mode" :disabled="saving" data-testid="web-access-mode-lan" />
            <span class="web-access-mode-body">
              <strong>局域网直连（HTTP）</strong>
              <small>同一 Wi-Fi/内网通过 <code>http://NAS地址:{{ cfg.port || cfg.configured_port }}/app/pregnancyjournal/</code> 访问；不要在公网直接暴露明文端口。</small>
            </span>
          </label>
          <label class="web-access-mode" :class="{ active: mode === 'public' }">
            <input type="radio" value="public" v-model="mode" :disabled="saving" data-testid="web-access-mode-public" />
            <span class="web-access-mode-body">
              <strong>公网反代（HTTPS）</strong>
              <small>由你自己的 HTTPS 反向代理透传到本端口；强制 Secure Cookie / HTTPS / 公网 Origin 校验，需 ≥10 位强密码并勾选免责声明。</small>
            </span>
          </label>
        </div>

        <div v-if="mode === 'public'" class="web-access-field">
          <label class="web-access-label" for="web-access-origin">公网访问地址（https://）</label>
          <input
            id="web-access-origin"
            v-model.trim="originInput"
            class="web-access-input"
            type="url"
            inputmode="url"
            placeholder="https://pj.example.com/app/pregnancyjournal/"
            autocomplete="off"
            spellcheck="false"
            :disabled="saving"
            data-testid="web-access-origin-input"
          />
          <p class="web-access-hint">
            路径必须是 <code>/app/pregnancyjournal/</code>（前端构建资源固定在该前缀下）；只填域名会自动补全此前缀。
            反向代理示例：<code>location /app/pregnancyjournal/ { proxy_pass http://127.0.0.1:{{ cfg.configured_port || 7803 }}; proxy_set_header Host $host; proxy_set_header X-Forwarded-Proto https; proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for; }</code>
          </p>
        </div>
      </div>

      <!-- 访问密码 -->
      <div class="web-access-block">
        <div class="web-access-block-title">家庭访问密码</div>
        <div class="web-access-password-state" data-testid="web-access-password-state">
          <template v-if="cfg.has_password">
            <span class="web-access-pill ok">已设置</span>
            <span v-if="cfg.password_public_grade" class="web-access-pill ok">满足公网强度（≥10 位）</span>
            <span v-else class="web-access-pill warn">仅满足局域网强度（≥8 位），开启公网前需重设为 ≥10 位强密码</span>
            <span v-if="cfg.password_updated_at" class="web-access-muted">更新于 {{ fmtTime(cfg.password_updated_at) }}</span>
          </template>
          <template v-else>
            <span class="web-access-pill warn">尚未设置，开启前必须先设置访问密码</span>
          </template>
        </div>
        <div class="web-access-pw-grid">
          <div class="web-access-pw-field">
            <input
              v-model="newPassword"
              class="web-access-input"
              :type="showPassword ? 'text' : 'password'"
              :placeholder="requirePublicPassword ? '新访问密码（至少 10 位）' : '新访问密码（至少 8 位）'"
              aria-label="新访问密码"
              autocomplete="new-password"
              data-testid="web-access-password-input"
              :disabled="saving"
            />
            <button
              type="button"
              class="web-access-pw-toggle"
              :disabled="saving"
              :aria-label="showPassword ? '隐藏密码' : '显示密码'"
              @click="showPassword = !showPassword"
              data-testid="web-access-password-toggle"
            >{{ showPassword ? '隐藏' : '显示' }}</button>
          </div>
          <input
            v-model="newPassword2"
            class="web-access-input"
            :type="showPassword ? 'text' : 'password'"
            placeholder="再次输入新密码"
            aria-label="再次输入新访问密码"
            autocomplete="new-password"
            data-testid="web-access-password-confirm"
            :disabled="saving"
          />
          <button type="button" class="web-access-btn secondary" :disabled="saving || !newPassword" @click="savePassword" data-testid="web-access-password-save">
            {{ cfg.has_password ? '修改访问密码' : '设置访问密码' }}
          </button>
        </div>
        <div v-if="newPassword" class="web-access-pw-checks" data-testid="web-access-pw-checks">
          <span class="web-access-pill" :class="pwChecks.lan ? 'ok' : 'warn'">{{ pwChecks.lan ? '✓' : '·' }} 局域网 ≥8 位</span>
          <span class="web-access-pill" :class="pwChecks.public ? 'ok' : 'warn'">{{ pwChecks.public ? '✓' : '·' }} 公网 ≥10 位</span>
          <span class="web-access-pill" :class="pwChecks.variety ? 'ok' : 'warn'">{{ pwChecks.variety ? '✓' : '·' }} 含字母/数字/符号中两类（建议）</span>
          <span v-if="newPassword2" class="web-access-pill" :class="pwChecks.match ? 'ok' : 'warn'">{{ pwChecks.match ? '✓' : '·' }} 两次输入一致</span>
        </div>
        <p class="web-access-hint">
          密码使用 scrypt 加盐哈希存储，不保存明文；设置/修改后所有已登录的 Web 会话立即失效。
          公网模式拒绝常见弱口令、纯重复与连续序列。{{ requirePublicPassword ? '当前按公网强度校验，至少 10 位。' : '' }}
        </p>
      </div>

      <!-- 操作 -->
      <div class="web-access-actions">
        <button type="button" class="web-access-btn primary" :disabled="saving" @click="onPrimaryAction" data-testid="web-access-save">
          {{ cfg.enabled ? '保存并应用' : '开启 Web 访问' }}
        </button>
        <button
          v-if="cfg.enabled"
          type="button"
          class="web-access-btn danger"
          :disabled="saving"
          @click="confirmDisable = true"
          data-testid="web-access-disable"
        >关闭 Web 访问</button>
        <button type="button" class="web-access-ghost" :disabled="saving" @click="openDisclaimerView" data-testid="web-access-disclaimer-view">查看免责声明</button>
      </div>

      <div v-if="confirmDisable" class="web-access-confirm" role="alertdialog" aria-label="确认关闭 Web 访问" data-testid="web-access-disable-confirm">
        <span>关闭后 Web 端口立即停止监听，所有 Web 会话（{{ cfg.sessions_count }} 个）会失效；已有记录不受影响。</span>
        <div class="web-access-confirm-actions">
          <button type="button" class="web-access-btn danger" :disabled="saving" @click="disableWeb" data-testid="web-access-disable-confirm-yes">确认关闭</button>
          <button type="button" class="web-access-ghost" :disabled="saving" @click="confirmDisable = false">取消</button>
        </div>
      </div>

      <!-- 会话管理 -->
      <div class="web-access-block">
        <div class="web-access-sessions-head">
          <div class="web-access-block-title">活跃 Web 会话 <span class="web-access-muted">（{{ cfg.sessions_count }}，30 天闲置 / 90 天绝对过期）</span></div>
          <button
            v-if="cfg.sessions_count > 0"
            type="button"
            class="web-access-ghost danger-text"
            :disabled="saving"
            @click="confirmRevokeAll = true"
            data-testid="web-access-revoke-all"
          >全部踢出</button>
        </div>
        <div v-if="confirmRevokeAll" class="web-access-confirm" role="alertdialog" aria-label="确认踢出全部会话" data-testid="web-access-revoke-all-confirm">
          <span>确认踢出全部 Web 会话？所有已登录浏览器都需要重新输入访问密码。</span>
          <div class="web-access-confirm-actions">
            <button type="button" class="web-access-btn danger" :disabled="saving" @click="revokeAll" data-testid="web-access-revoke-all-confirm-yes">确认全部踢出</button>
            <button type="button" class="web-access-ghost" :disabled="saving" @click="confirmRevokeAll = false">取消</button>
          </div>
        </div>
        <div v-if="!cfg.sessions || cfg.sessions.length === 0" class="web-access-empty" data-testid="web-access-sessions-empty">当前没有活跃的 Web 会话</div>
        <ul v-else class="web-access-sessions" data-testid="web-access-sessions-list">
          <li v-for="s in cfg.sessions" :key="s.id" class="web-access-session" :data-session-id="s.id">
            <div class="web-access-session-main">
              <div class="web-access-session-ip">{{ s.ip || '未知来源' }}<span v-if="s.current" class="web-access-pill ok">当前</span></div>
              <div class="web-access-session-ua" :title="s.user_agent">{{ s.user_agent || '未知设备' }}</div>
              <div class="web-access-muted">上次活跃 {{ fmtTime(s.last_seen_at) }} · 登录于 {{ fmtTime(s.created_at) }} · 最晚过期 {{ fmtTime(s.expires_at) }}</div>
            </div>
            <button
              type="button"
              class="web-access-ghost danger-text"
              :disabled="saving || s.current"
              :title="s.current ? '当前会话不能在这里踢出；请在当前浏览器退出登录或修改访问密码' : `踢出会话 ${s.ip || ''}`.trim()"
              :aria-label="s.current ? '当前会话不可踢出' : `踢出会话 ${s.ip || '未知来源'}`"
              :data-testid="`web-access-session-revoke-${s.id}`"
              @click="revokeOne(s)"
            >踢出</button>
          </li>
        </ul>
      </div>

      <!-- 审计（只读，无敏感字段） -->
      <details class="web-access-audit" v-if="cfg.audit && cfg.audit.length">
        <summary>最近 Web 访问审计（{{ cfg.audit.length }} 条）</summary>
        <ul>
          <li v-for="(a, i) in cfg.audit.slice().reverse()" :key="i">
            <code>{{ a.ts }}</code> {{ a.action }}
            <span v-if="a.by"> · {{ a.by }}</span>
            <span v-if="a.ip"> · {{ a.ip }}</span>
            <span v-if="a.reason"> · {{ a.reason }}</span>
            <span v-if="a.public_url"> · {{ a.public_url }}</span>
          </li>
        </ul>
      </details>
    </template>

    <!-- 免责声明弹窗：accept 模式用于开启公网反代前强制勾选；view 模式仅查看 -->
    <div v-if="disclaimerMode" class="web-access-modal-mask" role="presentation" @click.self="closeDisclaimer">
      <div class="web-access-modal" role="dialog" aria-modal="true" aria-label="免责声明与隐私说明" data-testid="web-access-disclaimer-modal">
        <div class="web-access-modal-head">
          <h2>{{ disclaimerDoc?.title || '免责声明与隐私说明' }}</h2>
          <button type="button" class="web-access-ghost" :disabled="saving" aria-label="关闭" @click="closeDisclaimer">✕</button>
        </div>
        <div class="web-access-modal-body">
          <p v-if="disclaimerLoading" class="web-access-muted" data-testid="web-access-disclaimer-loading">正在加载免责声明…</p>
          <div v-else-if="disclaimerError" class="web-access-alert web-access-alert-error web-access-disclaimer-error" role="alert" data-testid="web-access-disclaimer-error">
            <span>{{ disclaimerError }}</span>
            <button type="button" class="web-access-ghost" @click="loadDisclaimerDoc()" data-testid="web-access-disclaimer-retry">重新加载</button>
          </div>
          <DisclaimerContent v-else-if="disclaimerDoc" :doc="disclaimerDoc" />
        </div>
        <div class="web-access-modal-foot">
          <template v-if="disclaimerMode === 'accept'">
            <label class="web-access-check">
              <input type="checkbox" v-model="disclaimerChecked" :disabled="!canAcceptDisclaimer || saving" data-testid="web-access-disclaimer-check" />
              <span>我已阅读并同意《免责声明与隐私说明》（版本 {{ disclaimerDoc?.version || cfg.disclaimer_version }}）：公网反代、HTTPS、域名与防火墙由我自行配置并承担风险</span>
            </label>
            <span v-if="!canAcceptDisclaimer" class="web-access-muted" data-testid="web-access-disclaimer-gate-hint">免责声明正文加载完成且可阅读后才能勾选同意；加载失败请点上方「重新加载」。</span>
            <div v-if="disclaimerSaveError" class="web-access-alert web-access-alert-error" role="alert" data-testid="web-access-disclaimer-save-error">{{ disclaimerSaveError }}</div>
            <div class="web-access-modal-actions">
              <button type="button" class="web-access-btn primary" :disabled="!canAcceptDisclaimer || !disclaimerChecked || saving" @click="acceptDisclaimerAndSave" data-testid="web-access-disclaimer-confirm">{{ saving ? '正在保存…' : '同意并继续' }}</button>
              <button type="button" class="web-access-ghost" :disabled="saving" @click="closeDisclaimer">取消</button>
            </div>
          </template>
          <template v-else>
            <div class="web-access-modal-actions right">
              <button type="button" class="web-access-btn secondary" :disabled="saving" @click="closeDisclaimer" data-testid="web-access-disclaimer-close">关闭</button>
            </div>
          </template>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { useMessage } from 'naive-ui'
import client from '@/api/client'
import DisclaimerContent from '@/components/web/DisclaimerContent.vue'
import { fetchDisclaimerDoc, type DisclaimerDoc } from '@/utils/web-disclaimer'
import { parseServerTime } from '@/utils/format'
import { copyTextToClipboard } from '@/utils/clipboard'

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

const props = withDefaults(defineProps<{ showRefresh?: boolean }>(), {
  showRefresh: true,
})

const emit = defineEmits<{
  (e: 'status-change', payload: WebStatusSnapshot): void
  (e: 'status-error'): void
}>()

interface WebSessionInfo {
  id: string
  created_at: string
  last_seen_at: string
  expires_at: string
  ip: string
  user_agent: string
  current: boolean
}
interface WebConfig {
  enabled: boolean
  listening: boolean
  host: string
  port: number
  configured_port: number
  public_mode: boolean
  public_origin: string
  public_url: string
  url_hint: string
  lan_urls: string[]
  disclaimer_ack: { version?: string; at?: string; by?: string; uid?: string } | null
  disclaimer_version: string
  disclaimer_ack_ok: boolean
  has_password: boolean
  password_public_grade: boolean
  password_updated_at: string | null
  enabled_at: string | null
  updated_at: string | null
  updated_by: string
  runnable: boolean
  host_warning: string | null
  trusted_proxies: string
  sessions_count: number
  sessions: WebSessionInfo[]
  last_error: string | null
  audit: Array<Record<string, any>>
  revoked_count?: number
}

function emptyConfig(): WebConfig {
  return {
    enabled: false, listening: false, host: '0.0.0.0', port: 7803, configured_port: 7803,
    public_mode: false, public_origin: '', public_url: '', url_hint: '', lan_urls: [],
    disclaimer_ack: null, disclaimer_version: '', disclaimer_ack_ok: false,
    has_password: false, password_public_grade: false, password_updated_at: null,
    enabled_at: null, updated_at: null, updated_by: '', runnable: false,
    host_warning: null, trusted_proxies: '', sessions_count: 0, sessions: [], last_error: null, audit: [],
  }
}

const message = useMessage()
const cfg = ref<WebConfig>(emptyConfig())
const loading = ref(false)
const loaded = ref(false)
const saving = ref(false)
const error = ref('')
// 读取/写入序号：变更操作会让仍在途的旧配置读取失效，避免慢响应把刚保存的新状态覆盖回去。
// loadPromiseSeq 只有与当前 readSeq 一致时才能复用，防止失效后的旧 Promise 挡住新读取。
let readSeq = 0
let loadPromise: Promise<void> | null = null
let loadPromiseSeq = -1
// 写入代次与在途计数：读取若与写入重叠，响应可能是写入前的旧快照，必须等写入结束后重读再应用。
let writeEpoch = 0
let activeWrites = 0
let writeWaiters: Array<() => void> = []
// 上次表单与已保存配置对齐时的快照：用于判断用户是否有未保存编辑，刷新时不覆盖
let baselineMode: 'lan' | 'public' = 'lan'
let baselineOrigin = ''

/** 每个写操作开始时调用：作废在途读取，并标记写入代次变化 */
function beginWrite(): void {
  activeWrites++
  writeEpoch++
  readSeq++
  loadPromise = null
  loadPromiseSeq = -1
  loading.value = false
  saving.value = true
}

/** 写操作结束时调用：代次再推进一次，唤醒等待写入结束的读取 */
function endWrite(): void {
  activeWrites = Math.max(0, activeWrites - 1)
  writeEpoch++
  saving.value = activeWrites > 0
  if (activeWrites === 0) {
    const waiters = writeWaiters
    writeWaiters = []
    for (const wake of waiters) wake()
  }
}

function waitForWrites(): Promise<void> {
  if (activeWrites === 0) return Promise.resolve()
  return new Promise((resolve) => { writeWaiters.push(resolve) })
}

function isFormDirty(): boolean {
  return mode.value !== baselineMode || originInput.value !== baselineOrigin
}

const mode = ref<'lan' | 'public'>('lan')
const originInput = ref('')
const newPassword = ref('')
const newPassword2 = ref('')
const showPassword = ref(false)
const confirmDisable = ref(false)
const confirmRevokeAll = ref(false)

const disclaimerMode = ref<'accept' | 'view' | null>(null)
const disclaimerDoc = ref<DisclaimerDoc | null>(null)
const disclaimerLoading = ref(false)
const disclaimerError = ref('')
const disclaimerChecked = ref(false)
const disclaimerSaveError = ref('')
let disclaimerSeq = 0
// 当前在途免责声明读取所对应的配置版本号，用来识别「读到一半配置版本变了」的过期响应
let disclaimerReqVer = ''

// 免责声明正文尚未加载成功（或正在重试）时禁止勾选与提交，避免没看到正文却完成「同意」
const canAcceptDisclaimer = computed(() => !!disclaimerDoc.value && !disclaimerLoading.value && !disclaimerError.value)
const disclaimerPaused = computed(() => cfg.value.enabled && cfg.value.public_mode && !cfg.value.disclaimer_ack_ok)

const badgeText = computed(() => {
  if (cfg.value.listening) return cfg.value.public_mode ? '公网反代已开启' : '局域网已开启'
  if (disclaimerPaused.value) return '已暂停（待确认）'
  if (cfg.value.enabled) return '已开启但未监听'
  return '未开启'
})
const badgeClass = computed(() => {
  if (cfg.value.listening) return cfg.value.public_mode ? 'public' : 'ok'
  if (cfg.value.enabled) return 'warn'
  return 'off'
})

// 当前已保存为公网模式，或本次界面选中公网模式时，新密码都必须达到公网强度（只升不降）。
const requirePublicPassword = computed(() => cfg.value.public_mode || mode.value === 'public')
const pwChecks = computed(() => {
  const pw = newPassword.value
  const classes = [/[A-Za-z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length
  return {
    lan: pw.length >= 8,
    public: pw.length >= 10,
    variety: classes >= 2,
    match: !!newPassword2.value && pw === newPassword2.value,
  }
})

function applyConfig(data: any, syncForm = true): void {
  if (!data || typeof data !== 'object') return
  cfg.value = { ...emptyConfig(), ...data }
  if (!Array.isArray(cfg.value.lan_urls)) cfg.value.lan_urls = []
  cfg.value.lan_urls = cfg.value.lan_urls.filter((u: unknown) => typeof u === 'string' && u.length > 0)
  if (!Array.isArray(cfg.value.sessions)) cfg.value.sessions = []
  if (!Array.isArray(cfg.value.audit)) cfg.value.audit = []
  const sessionCount = Number(cfg.value.sessions_count)
  cfg.value.sessions_count = Number.isFinite(sessionCount) && sessionCount >= 0 ? sessionCount : cfg.value.sessions.length
  // 免责声明版本变了：丢弃旧缓存并让在途的旧版本文档读取失效，避免「正文是旧版、同意却记到新版」；
  // 如果声明弹窗正开着，立即按新版本重新拉取。
  const wantVer = cfg.value.disclaimer_version || ''
  const docVer = disclaimerDoc.value?.version || ''
  const verStale = !!wantVer && (
    (!!docVer && docVer !== wantVer)
    || (disclaimerLoading.value && !!disclaimerReqVer && disclaimerReqVer !== wantVer)
  )
  if (verStale) {
    disclaimerSeq++
    disclaimerDoc.value = null
    disclaimerLoading.value = false
    disclaimerError.value = ''
    if (disclaimerMode.value) {
      // 旧版本已勾选的同意不能沿用到新版本：必须重新阅读并重新勾选
      disclaimerChecked.value = false
      disclaimerSaveError.value = ''
      loadDisclaimerDoc()
    }
  }
  // 只有初始加载/保存配置后同步表单；设置密码、踢会话后的数据刷新保留用户正在编辑的模式与地址
  if (syncForm) {
    mode.value = cfg.value.public_mode ? 'public' : 'lan'
    originInput.value = cfg.value.public_origin || ''
    baselineMode = mode.value
    baselineOrigin = originInput.value
  }
  // 把最新状态同步给外层设置二级页的概览条（只读快照，不含任何密码/会话敏感字段）
  emit('status-change', {
    enabled: cfg.value.enabled,
    listening: cfg.value.listening,
    public_mode: cfg.value.public_mode,
    has_password: cfg.value.has_password,
    sessions_count: cfg.value.sessions_count,
    port: cfg.value.port,
    last_error: cfg.value.last_error,
    disclaimerPaused: cfg.value.enabled && cfg.value.public_mode && !cfg.value.disclaimer_ack_ok,
  })
}

function loadConfig(silent = false): Promise<void> {
  // 同代次已有读取在途时复用它，保证外层「刷新状态」会等到真正返回；再次点击不会发出重复请求。
  // 已被写入作废的旧 Promise 不能再复用，否则新一次刷新会落空。
  if (loadPromise && loadPromiseSeq === readSeq) return loadPromise
  loading.value = true
  if (!silent) error.value = ''
  const seq = ++readSeq
  const run = (async () => {
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const epochAtStart = writeEpoch
        const res = await client.get('/web-access/config')
        if (seq !== readSeq) return
        if (epochAtStart !== writeEpoch) {
          // 请求期间有写入开始/结束：当前响应可能早于最新一次保存，等写入静默后重读再应用
          await waitForWrites()
          if (seq !== readSeq) return
          continue
        }
        // 用户正在编辑（改了模式/公网地址）时只刷新只读状态，不覆盖未保存的表单
        applyConfig(res.data, !loaded.value || !isFormDirty())
        loaded.value = true
        // 静默刷新（顶栏/自动刷新）成功也要清掉上一次读取失败的错误，否则旧错误会一直挂在卡片上
        error.value = ''
        return
      }
    } catch (e: any) {
      if (seq !== readSeq) return
      error.value = e?.message || '读取 Web 访问配置失败，请稍后重试'
      emit('status-error')
    } finally {
      if (seq === readSeq) {
        loading.value = false
        loadPromise = null
        loadPromiseSeq = -1
      }
    }
  })()
  loadPromise = run
  loadPromiseSeq = seq
  return run
}

function fmtTime(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) return '—'
  // 会话与配置里的时间戳可能是无时区 UTC，也可能是带 Z 的 ISO，一律走 parseServerTime（CS-15）
  const d = parseServerTime(value)
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : '—'
}

async function copyUrl(url?: string): Promise<void> {
  const fallback = cfg.value.public_mode
    ? (cfg.value.public_url || cfg.value.url_hint)
    : (cfg.value.lan_urls[0] || cfg.value.url_hint)
  const value = url || fallback
  if (!value) return
  const ok = await copyTextToClipboard(value)
  if (ok) message.success('访问入口已复制')
  else message.warning('复制失败，请手动选择地址复制')
}

const BAD_TEXT_RE = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\ufeff]/

// 与后端 normalizePublicOrigin 同口径的轻量预校验：明显不合法的地址在弹免责声明前就拦下，
// 避免用户先读完并勾选声明、提交后才被服务端告知地址格式错误。最终归一化仍由服务端完成。
function publicOriginError(raw: string): string {
  const s = raw.trim()
  if (!s) return '请填写公网访问地址（https://...）'
  if (s.length > 512 || BAD_TEXT_RE.test(s)) return '公网访问地址格式不正确'
  let u: URL
  try { u = new URL(s) } catch { return '公网访问地址不是合法的 URL' }
  if (u.protocol !== 'https:') return '公网反代模式只接受 https:// 地址（HTTP 仅用于本机/局域网直连）'
  if (u.username || u.password) return '公网访问地址不能包含账号或密码'
  if (u.search || u.hash) return '公网访问地址不能包含 ? 查询串或 # 片段'
  if (!u.hostname) return '公网访问地址缺少域名'
  let p = u.pathname || '/'
  if (p !== '/' && p !== '') {
    if (p !== '/app/pregnancyjournal' && !p.startsWith('/app/pregnancyjournal/')) {
      return '公网访问路径必须使用 /app/pregnancyjournal/ 前缀（前端静态资源固定在此路径下）'
    }
    if (!p.endsWith('/')) p += '/'
  } else {
    p = '/app/pregnancyjournal/'
  }
  if (/\/\.\.?(\/|$)|%2e/i.test(p) || /\/{2,}/.test(p)) return '公网访问地址路径不合法'
  return ''
}

async function savePassword(): Promise<void> {
  error.value = ''
  if (!newPassword.value) { error.value = '请输入新访问密码'; return }
  if (newPassword.value !== newPassword2.value) { error.value = '两次输入的访问密码不一致'; return }
  if (newPassword.value.length > 128) { error.value = '访问密码不能超过 128 位'; return }
  if (!newPassword.value.trim()) { error.value = '访问密码不能全为空白'; return }
  if (BAD_TEXT_RE.test(newPassword.value)) { error.value = '访问密码不能包含控制字符或零宽字符'; return }
  if (requirePublicPassword.value && !pwChecks.value.public) {
    error.value = '公网反代模式的访问密码至少需要 10 位，请重新输入'
    return
  }
  if (!requirePublicPassword.value && !pwChecks.value.lan) {
    error.value = '访问密码至少需要 8 位'
    return
  }
  beginWrite() // 让在途的旧配置读取失效，并标记写入代次
  try {
    const res = await client.post('/web-access/password', {
      password: newPassword.value,
      public_mode: requirePublicPassword.value,
    })
    applyConfig(res.data, false)
    newPassword.value = ''
    newPassword2.value = ''
    showPassword.value = false
    message.success(res.message || '访问密码已设置')
  } catch (e: any) {
    error.value = e?.message || '设置访问密码失败，请稍后重试'
  } finally {
    endWrite()
  }
}

function buildConfigPayload(extra: Record<string, any> = {}): Record<string, any> {
  return {
    enabled: true,
    public_mode: mode.value === 'public',
    public_origin: mode.value === 'public' ? originInput.value.trim() : '',
    ...extra,
  }
}

async function saveConfig(extra: Record<string, any> = {}): Promise<void> {
  error.value = ''
  beginWrite()
  try {
    const res = await client.post('/web-access/config', buildConfigPayload(extra))
    applyConfig(res.data)
    confirmDisable.value = false
    message.success(res.message || '已保存')
  } catch (e: any) {
    error.value = e?.message || '保存 Web 访问配置失败，请稍后重试'
  } finally {
    endWrite()
  }
}

async function onPrimaryAction(): Promise<void> {
  error.value = ''
  // 先做本地可立即判断的必填/强度校验，再决定是否弹免责声明：
  // 否则没设密码时会先让用户读完并勾选声明，提交后才被告知缺密码，像卡住了一样。
  if (!cfg.value.has_password) {
    error.value = '请先设置访问密码，再开启 Web 访问'
    return
  }
  if (mode.value === 'public') {
    if (!cfg.value.password_public_grade) {
      error.value = '公网反代模式要求访问密码至少 10 位且不是常见弱口令，请先重新设置访问密码'
      return
    }
    const originErr = publicOriginError(originInput.value)
    if (originErr) {
      error.value = originErr
      return
    }
    const needAccept = !cfg.value.public_mode || !cfg.value.enabled || !cfg.value.disclaimer_ack_ok
    if (needAccept) {
      openDisclaimer('accept')
      return
    }
  }
  await saveConfig()
}

async function disableWeb(): Promise<void> {
  error.value = ''
  beginWrite()
  try {
    const res = await client.post('/web-access/config', { enabled: false })
    applyConfig(res.data, false)
    confirmDisable.value = false
    message.success(res.message || 'Web 访问已关闭')
  } catch (e: any) {
    error.value = e?.message || '关闭 Web 访问失败，请稍后重试'
  } finally {
    endWrite()
  }
}

async function revokeOne(s: WebSessionInfo): Promise<void> {
  error.value = ''
  beginWrite()
  try {
    const res = await client.post(`/web-access/sessions/${encodeURIComponent(s.id)}/revoke`, {})
    applyConfig(res.data, false)
    message.success(res.message || '已踢出该会话')
  } catch (e: any) {
    error.value = e?.message || '踢出会话失败，请稍后重试'
  } finally {
    endWrite()
  }
}

async function revokeAll(): Promise<void> {
  error.value = ''
  beginWrite()
  try {
    const res = await client.post('/web-access/sessions/revoke-all', {})
    applyConfig(res.data, false)
    confirmRevokeAll.value = false
    message.success(res.message || '已踢出全部 Web 会话')
  } catch (e: any) {
    error.value = e?.message || '踢出全部会话失败，请稍后重试'
  } finally {
    endWrite()
  }
}

async function loadDisclaimerDoc(): Promise<void> {
  const wantVer = cfg.value.disclaimer_version || ''
  if (disclaimerDoc.value && (!wantVer || disclaimerDoc.value.version === wantVer)) {
    disclaimerError.value = ''
    return
  }
  if (disclaimerDoc.value && wantVer && disclaimerDoc.value.version !== wantVer) disclaimerDoc.value = null
  const seq = ++disclaimerSeq
  disclaimerReqVer = wantVer
  disclaimerLoading.value = true
  disclaimerError.value = ''
  try {
    const doc = await fetchDisclaimerDoc()
    if (seq !== disclaimerSeq) return
    // 配置里的声明版本在请求期间更新了：按最新版本重新拉取，旧正文不能用来配新版本的同意记录
    if (wantVer && cfg.value.disclaimer_version && cfg.value.disclaimer_version !== wantVer) {
      disclaimerChecked.value = false
      disclaimerSaveError.value = ''
      loadDisclaimerDoc()
      return
    }
    // 接口返回的正文版本与配置版本不一致时 fail-closed，绝不展示可能过期的正文让人勾选同意
    if (wantVer && doc.version && doc.version !== wantVer) {
      disclaimerChecked.value = false
      disclaimerError.value = '免责声明版本已更新，请点击「重新加载」获取最新内容'
      return
    }
    disclaimerDoc.value = doc
  } catch (e: any) {
    if (seq !== disclaimerSeq) return
    disclaimerError.value = e?.message || '读取免责声明失败，请稍后重试'
  } finally {
    if (seq === disclaimerSeq) disclaimerLoading.value = false
  }
}

function openDisclaimer(kind: 'accept' | 'view'): void {
  disclaimerMode.value = kind
  disclaimerChecked.value = false
  disclaimerError.value = ''
  disclaimerSaveError.value = ''
  loadDisclaimerDoc()
}

function openDisclaimerView(): void { openDisclaimer('view') }

function closeDisclaimer(): void {
  if (saving.value) return
  disclaimerMode.value = null
  disclaimerChecked.value = false
  disclaimerSaveError.value = ''
}

async function acceptDisclaimerAndSave(): Promise<void> {
  // 必须正文已成功加载、用户已勾选；正文加载失败或仍在加载时不可绕过
  if (!canAcceptDisclaimer.value || !disclaimerChecked.value) return
  // 保存失败时保留弹窗与已勾选状态，在弹窗内展示错误并允许直接重试
  error.value = ''
  disclaimerSaveError.value = ''
  beginWrite()
  try {
    const res = await client.post('/web-access/config', buildConfigPayload({ disclaimer_accepted: true }))
    applyConfig(res.data)
    disclaimerMode.value = null
    disclaimerChecked.value = false
    disclaimerSaveError.value = ''
    message.success(res.message || 'Web 访问已开启')
  } catch (e: any) {
    const msg = e?.message || '开启失败，请稍后重试'
    // 卡片与弹窗内都保留错误：取消弹窗后仍能看到失败原因
    error.value = msg
    disclaimerSaveError.value = msg
  } finally {
    endWrite()
  }
}

function onModalKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && disclaimerMode.value) {
    e.preventDefault()
    closeDisclaimer()
  }
}

// 给外层「刷新状态」用：静默重读，已被在途读取复用。
defineExpose({ refresh: () => loadConfig(true) })

onMounted(() => {
  loadConfig()
  document.addEventListener('keydown', onModalKeydown)
})
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onModalKeydown)
})
</script>

<style scoped>
.web-access-card { display: flex; flex-direction: column; gap: 14px; }
.web-access-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; }
.web-access-head > div { flex: 1 1 auto; min-width: 0; }
.web-access-head > .web-access-ghost { flex-shrink: 0; }
.web-access-title-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.web-access-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-color); }
.web-access-desc { margin: 6px 0 0; font-size: 13px; line-height: 1.65; color: var(--text-secondary); }
.web-access-note { margin: 6px 0 0; font-size: 12px; line-height: 1.6; color: var(--text-hint); }
.web-access-card code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: var(--bg-color-2); padding: 1px 5px; border-radius: 5px; word-break: break-all; }
.web-access-badge { display: inline-flex; align-items: center; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.web-access-badge.off { background: var(--bg-color-2); color: var(--text-secondary); }
.web-access-badge.ok { background: var(--bg-tint-mint); color: var(--success-ink); }
.web-access-badge.public { background: var(--bg-tint-blue); color: var(--info-ink); }
.web-access-badge.warn { background: var(--bg-tint-cream); color: var(--warning-ink); }
.web-access-loading, .web-access-empty { font-size: 13px; color: var(--text-hint); padding: 10px 0; }
.web-access-alert { padding: 9px 12px; border-radius: var(--radius-md); font-size: 13px; line-height: 1.6; border: 1px solid var(--border-color); }
.web-access-load-failed { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; }
.web-access-alert-error { background: var(--bg-tint-danger); color: var(--error-ink); border-color: var(--border-color); }
.web-access-alert-warn { background: var(--bg-tint-cream); color: var(--warning-ink); border-color: var(--border-color); }
.web-access-url { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 9px 12px; border-radius: var(--radius-md); background: var(--bg-color-2); border: 1px solid var(--border-color-soft); }
.web-access-url-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); }
.web-access-url-list { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.web-access-url-row { display: flex; align-items: center; gap: 6px; width: 100%; }
.web-access-url-value { flex: 1 1 auto; min-width: 0; font-size: 13px; color: var(--text-color); }
.web-access-block { display: flex; flex-direction: column; gap: 8px; }
.web-access-block-title { font-size: 14px; font-weight: 700; color: var(--text-color); }
.web-access-modes { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.web-access-mode { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--bg-elev); cursor: pointer; }
.web-access-mode.active { border-color: var(--primary-color); background: var(--bg-tint-pink); box-shadow: 0 0 0 2px rgba(196, 70, 128, 0.08); }
.web-access-mode input { margin-top: 3px; accent-color: var(--primary-color); }
.web-access-mode-body { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--text-color); }
.web-access-mode-body small { font-size: 12px; line-height: 1.55; color: var(--text-hint); font-weight: 400; }
.web-access-field { display: flex; flex-direction: column; gap: 6px; }
.web-access-label { font-size: 12px; font-weight: 600; color: var(--text-secondary); }
.web-access-input { width: 100%; height: 38px; padding: 0 12px; box-sizing: border-box; font-size: 14px; color: var(--text-color); background: var(--bg-elev); border: 1px solid var(--border-color-strong); border-radius: var(--radius-md); outline: none; }
.web-access-input:focus { border-color: var(--primary-color); box-shadow: 0 0 0 3px rgba(196, 70, 128, 0.12); }
.web-access-input:disabled { opacity: 0.65; }
.web-access-pw-field { position: relative; display: flex; align-items: center; }
.web-access-pw-field .web-access-input { padding-right: 54px; }
.web-access-pw-toggle { position: absolute; right: 4px; height: 30px; padding: 0 8px; border: none; border-radius: 8px; background: transparent; color: var(--text-secondary); font-size: 12px; cursor: pointer; }
.web-access-pw-toggle:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-color); }
.web-access-pw-toggle:disabled { opacity: 0.5; cursor: not-allowed; }
.web-access-pw-checks { display: flex; flex-wrap: wrap; gap: 6px; }
.web-access-pw-checks .web-access-pill { font-weight: 500; }
.web-access-hint { margin: 0; font-size: 12px; line-height: 1.65; color: var(--text-hint); }
.web-access-password-state { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.web-access-pill { display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
.web-access-pill.ok { background: var(--bg-tint-mint); color: var(--success-ink); }
.web-access-pill.warn { background: var(--bg-tint-cream); color: var(--warning-ink); }
.web-access-muted { font-size: 12px; color: var(--text-hint); }
.web-access-pw-grid { display: grid; grid-template-columns: 1fr 1fr auto; gap: 8px; align-items: center; }
.web-access-btn { height: 36px; padding: 0 16px; border: none; border-radius: var(--radius-md); font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
.web-access-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.web-access-btn.primary { background: var(--primary-color); color: var(--text-inverse); }
.web-access-btn.primary:hover:not(:disabled) { background: var(--primary-color-hover); }
.web-access-btn.secondary { background: var(--bg-color-2); color: var(--text-color); border: 1px solid var(--border-color-strong); }
.web-access-btn.secondary:hover:not(:disabled) { border-color: var(--primary-color); color: var(--primary-color); }
.web-access-btn.danger { background: var(--error-ink); color: var(--text-inverse); }
.web-access-btn.danger:hover:not(:disabled) { filter: brightness(0.92); }
.web-access-ghost { border: none; background: transparent; color: var(--primary-color); font-size: 13px; font-weight: 600; cursor: pointer; padding: 4px 6px; border-radius: 6px; white-space: nowrap; }
.web-access-ghost:hover:not(:disabled) { background: var(--bg-hover); }
.web-access-ghost:disabled { opacity: 0.5; cursor: not-allowed; }
.web-access-ghost.danger-text { color: var(--error-ink); }
.web-access-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.web-access-confirm { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: var(--radius-md); border: 1px solid var(--border-color); background: var(--bg-tint-danger); font-size: 13px; line-height: 1.6; color: var(--error-ink); }
.web-access-confirm-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.web-access-sessions-head { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.web-access-sessions { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.web-access-session { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--border-color-soft); border-radius: var(--radius-md); background: var(--bg-elev); }
.web-access-session-main { min-width: 0; display: flex; flex-direction: column; gap: 3px; }
.web-access-session-ip { font-size: 13px; font-weight: 600; color: var(--text-color); display: flex; align-items: center; gap: 6px; }
.web-access-session-ua { font-size: 12px; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
.web-access-audit { font-size: 12px; color: var(--text-hint); }
.web-access-audit summary { cursor: pointer; font-weight: 600; color: var(--text-secondary); }
.web-access-audit ul { list-style: none; padding: 0; margin: 8px 0 0; max-height: 200px; overflow: auto; display: flex; flex-direction: column; gap: 4px; }
.web-access-modal-mask { position: fixed; inset: 0; z-index: 3200; display: flex; align-items: center; justify-content: center; padding: 18px; box-sizing: border-box; background: rgba(15, 13, 26, 0.55); }
.web-access-modal { width: 100%; max-width: 620px; max-height: 88vh; display: flex; flex-direction: column; background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--radius-xl); box-shadow: 0 24px 64px rgba(0, 0, 0, 0.3); overflow: hidden; }
.web-access-modal-head { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 16px 18px; border-bottom: 1px solid var(--border-color-soft); }
.web-access-modal-head h2 { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-color); }
.web-access-modal-body { padding: 16px 18px; overflow-y: auto; }
.web-access-disclaimer-error { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; }
.web-access-modal-foot { padding: 12px 18px 16px; border-top: 1px solid var(--border-color-soft); display: flex; flex-direction: column; gap: 10px; }
.web-access-check { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; line-height: 1.6; color: var(--text-secondary); cursor: pointer; }
.web-access-check input { margin-top: 3px; accent-color: var(--primary-color); flex: 0 0 auto; }
.web-access-modal-actions { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.web-access-modal-actions.right { justify-content: flex-end; }
@media (max-width: 640px) {
  .web-access-modes { grid-template-columns: 1fr; }
  .web-access-pw-grid { grid-template-columns: 1fr; }
  .web-access-session { flex-direction: column; }
}
</style>