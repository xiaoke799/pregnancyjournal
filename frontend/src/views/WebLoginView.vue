<template>
  <div class="web-login-page" data-testid="web-login-page">
    <div class="web-login-card" role="main" aria-label="孕程记家庭访问登录">
      <div class="web-login-brand">
        <div class="web-login-logo" aria-hidden="true">🌷</div>
        <h1 class="web-login-title">孕程记</h1>
        <p class="web-login-subtitle">家庭访问 · 输入访问密码后继续</p>
      </div>

      <div v-if="webAuthState.statusError" class="web-login-alert" role="alert" data-testid="web-login-status-error">
        <span>{{ webAuthState.statusError }}</span>
        <button type="button" class="web-login-link" data-testid="web-login-retry" @click="retryStatus">重试</button>
      </div>

      <div v-if="webAuthState.notice" class="web-login-notice" role="status" data-testid="web-login-notice">
        {{ webAuthState.notice }}
      </div>

      <div v-if="webAuthState.runnable === false" class="web-login-notice" role="status" data-testid="web-login-not-ready">
        Web 访问尚未就绪或已暂停，请联系管理员在飞牛桌面「设置 → 组网与 Web 访问」检查开关、访问密码与免责声明。
      </div>

      <form class="web-login-form" @submit.prevent="submit" novalidate>
        <label class="web-login-label" for="pj-web-password">访问密码</label>
        <div class="web-login-input-wrap">
          <input
            id="pj-web-password"
            ref="inputRef"
            v-model="password"
            :type="showPassword ? 'text' : 'password'"
            class="web-login-input"
            :class="{ 'is-error': !!error }"
            placeholder="请输入家庭访问密码"
            autocomplete="current-password"
            autocapitalize="off"
            spellcheck="false"
            @keydown="onPwKey"
            @keyup="onPwKey"
            :disabled="submitting"
            data-testid="web-login-password"
            aria-describedby="pj-web-login-error"
          />
          <button
            type="button"
            class="web-login-eye"
            :aria-label="showPassword ? '隐藏密码' : '显示密码'"
            :disabled="submitting"
            @click="showPassword = !showPassword"
          >{{ showPassword ? '隐藏' : '显示' }}</button>
        </div>

        <p v-if="capsLockOn" class="web-login-caps" data-testid="web-login-caps" role="status">⇪ 大写锁定已开启</p>

        <p v-if="error" id="pj-web-login-error" class="web-login-error" role="alert" aria-live="assertive" data-testid="web-login-error">
          {{ error }}
        </p>
        <p v-if="retrySeconds > 0" class="web-login-retry" role="status" data-testid="web-login-retry-countdown">
          {{ retryText }}后可再次尝试
        </p>

        <button type="submit" class="web-login-submit" :disabled="submitting || !password || retrySeconds > 0" data-testid="web-login-submit">
          {{ submitting ? '登录中…' : (retrySeconds > 0 ? '请稍候再试' : '登录') }}
        </button>
      </form>

      <div class="web-login-disclaimer">
        <p class="web-login-disclaimer-text" data-testid="web-login-disclaimer-short">{{ shortText }}</p>
        <button type="button" class="web-login-link" data-testid="web-login-disclaimer-open" @click="openDisclaimer">
          查看完整免责声明与隐私说明
        </button>
      </div>
    </div>

    <div
      v-if="showDisclaimer"
      class="web-login-modal-mask"
      role="presentation"
      @click.self="showDisclaimer = false"
    >
      <div class="web-login-modal" role="dialog" aria-modal="true" aria-label="免责声明与隐私说明" data-testid="web-login-disclaimer-modal">
        <div class="web-login-modal-head">
          <h2>{{ disclaimerDoc?.title || '免责声明与隐私说明' }}</h2>
          <button type="button" class="web-login-modal-close" aria-label="关闭" data-testid="web-login-disclaimer-close-x" @click="showDisclaimer = false">✕</button>
        </div>
        <div class="web-login-modal-body">
          <p v-if="disclaimerLoading" class="web-login-modal-loading">正在加载免责声明…</p>
          <p v-else-if="disclaimerError" class="web-login-error" role="alert">
            <span>{{ disclaimerError }}</span>
            <button type="button" class="web-login-link" data-testid="web-login-disclaimer-retry" @click="loadDisclaimer">重新加载</button>
          </p>
          <DisclaimerContent v-else-if="disclaimerDoc" :doc="disclaimerDoc" />
        </div>
        <div class="web-login-modal-foot">
          <button type="button" class="web-login-submit web-login-modal-btn" data-testid="web-login-disclaimer-close" @click="showDisclaimer = false">我已阅读并关闭</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { getApiBase } from '@/utils/api-base'
import {
  webAuthState,
  applyLoginSuccess,
  refreshWebAuthStatus,
} from '@/utils/web-auth'
import { fetchDisclaimerDoc, type DisclaimerDoc } from '@/utils/web-disclaimer'
import DisclaimerContent from '@/components/web/DisclaimerContent.vue'

const password = ref('')
const showPassword = ref(false)
const submitting = ref(false)
const error = ref('')
const inputRef = ref<HTMLInputElement | null>(null)
const capsLockOn = ref(false)
const retryUntil = ref(0)
const nowTs = ref(Date.now())
let retryTimer: ReturnType<typeof setInterval> | null = null

const retrySeconds = computed(() => Math.max(0, Math.ceil((retryUntil.value - nowTs.value) / 1000)))
const retryText = computed(() => {
  const s = retrySeconds.value
  if (s >= 60) return `${Math.floor(s / 60)} 分 ${s % 60} 秒`
  return `${s} 秒`
})

const showDisclaimer = ref(false)
const disclaimerDoc = ref<DisclaimerDoc | null>(null)
const disclaimerLoading = ref(false)
const disclaimerError = ref('')
let disclaimerSeq = 0

const shortText = computed(() => webAuthState.disclaimerShort || '仅用于家庭孕期记录与参考，不构成医疗建议；公网访问请自行配置 HTTPS 反代并注意账号安全。')

async function retryStatus(): Promise<void> {
  error.value = ''
  await refreshWebAuthStatus()
  if (!webAuthState.statusError) nextTick(() => inputRef.value?.focus())
}

function onPwKey(e: KeyboardEvent): void {
  try { capsLockOn.value = !!(e.getModifierState && e.getModifierState('CapsLock')) } catch { /* ignore */ }
}

function clearRetryTimer(): void {
  if (retryTimer) { clearInterval(retryTimer); retryTimer = null }
}

function startRetryCountdown(seconds: number): void {
  const sec = Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds), 24 * 3600) : 60
  retryUntil.value = Date.now() + sec * 1000
  nowTs.value = Date.now()
  clearRetryTimer()
  retryTimer = setInterval(() => {
    nowTs.value = Date.now()
    if (retrySeconds.value <= 0) {
      clearRetryTimer()
      retryUntil.value = 0
      error.value = ''
    }
  }, 1000)
}

async function submit(): Promise<void> {
  if (submitting.value) return
  if (retrySeconds.value > 0) {
    error.value = `尝试过于频繁，请 ${retryText.value}后再试`
    return
  }
  error.value = ''
  if (!password.value) {
    error.value = '请输入访问密码'
    inputRef.value?.focus()
    return
  }
  submitting.value = true
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  // 网络抖动/反代挂住时不能让登录按钮永久转圈：20 秒无响应即中止并允许重试
  const timer = controller ? setTimeout(() => controller.abort(), 20000) : null
  try {
    const base = getApiBase()
    const res = await fetch(`${base}/web-auth/login`, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ password: password.value }),
      signal: controller?.signal,
    })
    let body: any = null
    const ct = (res.headers.get('content-type') || '').toLowerCase()
    if (ct.includes('application/json')) {
      try { body = await res.json() } catch { body = null }
    }
    if (res.ok && body && body.code === 0 && body.data) {
      password.value = ''
      applyLoginSuccess(body.data)
      return
    }
    if (res.status === 429) {
      const ra = Number(res.headers.get('retry-after'))
      const bodySec = body && Number(body.retry_after_s)
      startRetryCountdown(Number.isFinite(ra) && ra > 0 ? ra : (Number.isFinite(bodySec) && bodySec > 0 ? bodySec : 60))
      error.value = (body && typeof body.message === 'string' && body.message)
        || '尝试过于频繁，请稍后再试'
    } else if (res.status === 503) {
      error.value = (body && typeof body.message === 'string' && body.message)
        || 'Web 访问尚未就绪，请联系管理员检查配置'
    } else if (res.status === 401) {
      error.value = '访问密码不正确，请重新输入'
    } else {
      error.value = (body && typeof body.message === 'string' && body.message)
        || `登录失败（HTTP ${res.status}），请稍后重试`
    }
    nextTick(() => inputRef.value?.focus())
  } catch (e) {
    error.value = e instanceof DOMException && e.name === 'AbortError'
      ? '登录请求超时，请检查网络后重试'
      : '网络连接失败，请检查网络后重试'
  } finally {
    if (timer) clearTimeout(timer)
    submitting.value = false
  }
}

async function loadDisclaimer(): Promise<void> {
  const seq = ++disclaimerSeq
  disclaimerLoading.value = true
  disclaimerError.value = ''
  try {
    const doc = await fetchDisclaimerDoc()
    if (seq !== disclaimerSeq) return
    disclaimerDoc.value = doc
  } catch (e) {
    if (seq !== disclaimerSeq) return
    disclaimerError.value = e instanceof Error ? e.message : '读取免责声明失败，请稍后重试'
  } finally {
    if (seq === disclaimerSeq) disclaimerLoading.value = false
  }
}

async function openDisclaimer(): Promise<void> {
  showDisclaimer.value = true
  if (disclaimerDoc.value) return
  await loadDisclaimer()
}

function onModalKeydown(e: KeyboardEvent): void {
  if (e.key === 'Escape' && showDisclaimer.value) {
    e.preventDefault()
    showDisclaimer.value = false
  }
}

onMounted(() => {
  document.addEventListener('keydown', onModalKeydown)
  nextTick(() => {
    try { inputRef.value?.focus() } catch { /* ignore */ }
  })
})

onBeforeUnmount(() => {
  clearRetryTimer()
  document.removeEventListener('keydown', onModalKeydown)
})
</script>

<style scoped>
.web-login-page {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
  box-sizing: border-box;
  background:
    radial-gradient(1100px 520px at 15% -10%, var(--bg-tint-pink) 0%, transparent 62%),
    radial-gradient(900px 480px at 110% 110%, var(--bg-tint-cream) 0%, transparent 60%),
    var(--bg-color);
  color: var(--text-color);
}
.web-login-card {
  width: 100%;
  max-width: 400px;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-xl);
  box-shadow: 0 18px 48px rgba(134, 41, 82, 0.12);
  padding: 28px 24px 22px;
}
.web-login-brand { text-align: center; margin-bottom: 20px; }
.web-login-logo {
  width: 56px; height: 56px; margin: 0 auto 10px;
  display: flex; align-items: center; justify-content: center;
  font-size: 28px; border-radius: 18px;
  background: var(--bg-tint-pink);
  border: 1px solid var(--primary-100);
}
.web-login-title { margin: 0; font-size: 24px; font-weight: 700; letter-spacing: 1px; color: var(--text-color); }
.web-login-subtitle { margin: 6px 0 0; font-size: 13px; color: var(--text-secondary); }
.web-login-alert, .web-login-notice {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 12px; border-radius: var(--radius-md);
  font-size: 13px; line-height: 1.55; margin-bottom: 14px;
  background: var(--bg-tint-cream); color: var(--text-secondary); border: 1px solid var(--border-color);
}
.web-login-alert { background: var(--bg-tint-danger); color: var(--error-ink); border-color: var(--border-color); }
.web-login-form { display: flex; flex-direction: column; }
.web-login-label { font-size: 13px; font-weight: 600; margin-bottom: 6px; color: var(--text-secondary); }
.web-login-input-wrap { position: relative; display: flex; align-items: center; }
.web-login-input {
  width: 100%; height: 44px; padding: 0 64px 0 14px; box-sizing: border-box;
  font-size: 16px; color: var(--text-color); background: var(--bg-elev);
  border: 1px solid var(--border-color-strong); border-radius: var(--radius-md); outline: none;
  transition: border-color 0.15s, box-shadow 0.15s;
}
.web-login-input:focus { border-color: var(--primary-color); box-shadow: 0 0 0 3px rgba(196, 70, 128, 0.14); }
.web-login-input.is-error { border-color: var(--error-color); }
.web-login-input:disabled { opacity: 0.65; }
.web-login-eye {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  height: 32px; padding: 0 10px; border: none; border-radius: var(--radius-sm);
  background: transparent; color: var(--text-secondary); font-size: 13px; cursor: pointer;
}
.web-login-eye:hover { background: var(--bg-hover); }
.web-login-error { margin: 8px 0 0; font-size: 13px; line-height: 1.5; color: var(--error-ink); }
.web-login-caps { margin: 8px 0 0; font-size: 12px; line-height: 1.5; color: var(--warning-ink); background: var(--bg-tint-cream); border-radius: var(--radius-sm); padding: 4px 8px; display: inline-block; }
.web-login-retry { margin: 4px 0 0; font-size: 12px; line-height: 1.5; color: var(--text-secondary); }
.web-login-submit {
  margin-top: 16px; height: 44px; width: 100%; border: none; border-radius: var(--radius-md);
  background: var(--primary-color); color: var(--text-inverse); font-size: 15px; font-weight: 700;
  cursor: pointer; transition: background 0.15s, opacity 0.15s;
}
.web-login-submit:hover:not(:disabled) { background: var(--primary-color-hover); }
.web-login-submit:active:not(:disabled) { background: var(--primary-color-pressed); }
.web-login-submit:disabled { opacity: 0.55; cursor: not-allowed; }
.web-login-link {
  border: none; background: transparent; padding: 0; color: var(--primary-color);
  font-size: 13px; cursor: pointer; text-decoration: underline; text-underline-offset: 2px;
  white-space: nowrap;
}
.web-login-disclaimer { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--border-color-soft); }
.web-login-disclaimer-text { margin: 0 0 8px; font-size: 12px; line-height: 1.65; color: var(--text-hint); }
.web-login-modal-mask {
  position: fixed; inset: 0; z-index: 3000; display: flex; align-items: center; justify-content: center;
  padding: 18px; box-sizing: border-box; background: rgba(15, 13, 26, 0.52);
}
.web-login-modal {
  width: 100%; max-width: 560px; max-height: 86vh; display: flex; flex-direction: column;
  background: var(--bg-card); border: 1px solid var(--border-color); border-radius: var(--radius-xl);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.28); overflow: hidden;
}
.web-login-modal-head {
  display: flex; align-items: center; justify-content: space-between; gap: 12px;
  padding: 16px 18px; border-bottom: 1px solid var(--border-color-soft);
}
.web-login-modal-head h2 { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-color); }
.web-login-modal-close {
  width: 32px; height: 32px; border: none; border-radius: 50%; background: transparent;
  color: var(--text-secondary); font-size: 16px; cursor: pointer;
}
.web-login-modal-close:hover { background: var(--bg-hover); }
.web-login-modal-body { padding: 16px 18px; overflow-y: auto; -webkit-overflow-scrolling: touch; }
.web-login-modal-loading { margin: 12px 0; font-size: 13px; color: var(--text-hint); text-align: center; }
.web-login-modal-foot { padding: 12px 18px 16px; border-top: 1px solid var(--border-color-soft); }
.web-login-modal-btn { margin-top: 0; }
@media (max-width: 360px) { .web-login-card { padding: 22px 16px 18px; } }
</style>