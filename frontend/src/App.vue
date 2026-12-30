<template>
  <n-config-provider
    :theme="appStore.effectiveDark ? darkTheme : lightTheme"
    :theme-overrides="appStore.effectiveDark ? darkThemeOverrides : lightThemeOverrides"
    :locale="zhCN"
    :date-locale="dateZhCN"
  >
    <n-message-provider>
      <div v-if="!webAuthState.loaded" class="web-auth-boot" role="status" data-testid="web-auth-checking">
        <div class="web-auth-boot-card">正在检查访问状态…</div>
      </div>
      <WebLoginView v-else-if="webAuthState.channel === 'web' && !webAuthState.authenticated" />
      <div v-else-if="webAuthState.channel === 'unknown'" class="web-auth-boot" role="alert" data-testid="web-auth-unavailable">
        <div class="web-auth-boot-card">
          <div class="web-auth-boot-emoji" aria-hidden="true">📡</div>
          <div class="web-auth-boot-title">暂时无法连接服务</div>
          <div class="web-auth-boot-desc">{{ webAuthState.statusError || '请检查网络或稍后重试' }}</div>
          <button type="button" class="web-auth-boot-btn" data-testid="web-auth-retry" @click="retryWebAuth">重试</button>
        </div>
      </div>
      <n-dialog-provider v-else>
        <n-notification-provider>
          <!-- 数据安全横幅：落盘失败 / 数据库未就绪时，用户必须知道——
               否则界面照常显示「保存成功」，而数据其实没进磁盘。 -->
          <div v-if="dbWarning" class="db-warning" role="alert">
            <span class="db-warning-icon">⚠️</span>
            <span class="db-warning-text">{{ dbWarning }}</span>
            <button class="db-warning-close" @click="dbWarning = ''">知道了</button>
          </div>
          <!-- 错误边界：某个视图渲染崩溃时不再整页空白，而是给出可操作的出口 -->
          <div v-if="hasError" class="app-error-boundary">
            <div class="app-error-card">
              <div class="app-error-emoji">😵‍💫</div>
              <div class="app-error-title">这个页面出错了</div>
              <div class="app-error-desc">{{ errorMessage || '页面渲染时发生异常，已阻止整页空白。' }}</div>
              <div class="app-error-actions">
                <n-button type="primary" @click="goHome">返回首页</n-button>
                <n-button @click="reloadPage">刷新页面</n-button>
              </div>
            </div>
          </div>
          <router-view v-else v-slot="{ Component, route }">
            <component :is="Component" :key="route.path" />
          </router-view>
        </n-notification-provider>
      </n-dialog-provider>
    </n-message-provider>
  </n-config-provider>
</template>

<script setup lang="ts">
import { ref, watch, onErrorCaptured, onMounted, onBeforeUnmount } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getApiBase } from '@/utils/api-base'
import { usePregnancyStore } from '@/stores/pregnancy'
import { useAppStore } from '@/stores/app'
import WebLoginView from '@/views/WebLoginView.vue'
import { webAuthState, refreshWebAuthStatus } from '@/utils/web-auth'
import {
  NConfigProvider,
  NMessageProvider,
  NDialogProvider,
  NNotificationProvider,
  NButton,
  zhCN,
  dateZhCN,
  type GlobalThemeOverrides,
} from 'naive-ui'
// ⚠️ 这里**不能**再从 'naive-ui' 引入 darkTheme / lightTheme：
//    官方主题是一个含**全部 89 个组件**的单一对象，tree-shaking 拆不开，
//    于是 Calendar / Carousel / Tree / Mention / Upload …… 这些本项目一个都没用的
//    组件主题也全被下载（实测入口 chunk 里 naive-ui 主题占 239 KB 源码）。
//    改成按需组装：清单由 `tools/build/gen_naive_theme.js` 从「项目真实用到的组件
//    + peers 闭包」推导，漏一个组件会让它在深色模式下**静默回退成亮色**
//    （naive-ui 找不到 theme 就用组件自带默认主题，不报错、控制台无提示）。
import { lightTheme } from '@/styles/naive-theme-light'
import { darkTheme } from '@/styles/naive-theme-dark'

// ============ 数据安全横幅 ============
// 为什么必须有：后端在落盘失败时仍会回「保存成功」（数据在内存里、接口没失败），
// 唯一能说明真相的就是 /api/health 的 db.ok / db.last_save_error。
// 不轮询这一下，磁盘满、目录权限丢失这类问题用户永远发现不了。
const dbWarning = ref('')
let healthTimer: number | undefined
let healthCheckInFlight = false

async function checkDbHealth() {
  // 独立 Web 通道未登录（登录页）时不做业务健康检查；登录后再开始轮询
  if (webAuthState.channel === 'web' && !webAuthState.authenticated) return
  if (healthCheckInFlight) return
  healthCheckInFlight = true
  try {
    // health 挂在 /api/health（不是 /api/v1），从 api base 里去掉版本段
    const base = getApiBase().replace(/\/api\/v1$/, '')
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), 10000) : null
    let res: Response
    try {
      res = await fetch(`${base}/api/health`, { cache: 'no-store', credentials: 'same-origin', signal: controller?.signal })
    } finally {
      if (timer) clearTimeout(timer)
    }
    if (!res.ok) return
    const data = await res.json()
    // 路由整块没挂上（某个后端模块加载失败）时，功能是「静默消失」：
    // 进程活着、health 还 200，只有点到那一块才报「接口不存在」。先于 db 判定，
    // 因为匿名响应里没有 db 详情，这条不依赖它。
    const routesFailed = Number(data && data.routes_failed) || 0
    if (routesFailed > 0) {
      dbWarning.value = `有 ${routesFailed} 个功能模块未能加载（备份、导出等功能可能不可用）。请重启应用；若仍出现，请查看应用日志。`
      return
    }
    const db = data && data.db
    if (!db) { dbWarning.value = ''; return }
    if (db.ok === false) {
      dbWarning.value = `数据库未就绪：${db.reason || '原因未知'}。请先不要继续录入，并尽快从备份恢复。`
    } else if (db.last_save_error) {
      dbWarning.value = `数据未能写入磁盘（${db.last_save_error.at || '刚刚'}）：可能是 NAS 磁盘空间不足或目录权限异常。请立即检查存储，并先不要继续录入。`
    } else if (db.disk_low) {
      // 还没失败，但空间已经不够下一次落盘 —— 提前让用户去清，别等丢了记录才知道
      dbWarning.value = `NAS 存储空间不足（剩余 ${db.disk_free_mb ?? '未知'} MB），数据可能无法保存。请先清理磁盘空间。`
    } else {
      dbWarning.value = ''
    }
  } catch (e) {
    /* 网络抖动不提示：误报比不报更伤信任 */
  } finally {
    healthCheckInFlight = false
  }
}

// 独立 Web 会话登录页/未就绪页不挂数据库轮询；只有进入主界面后才开始
const pregnancyStore = usePregnancyStore()
const appServicesStarted = ref(false)
function startAppServices(): void {
  if (webAuthState.channel === 'unknown') return
  if (webAuthState.channel === 'web' && !webAuthState.authenticated) return
  if (!healthTimer) {
    checkDbHealth()
    healthTimer = window.setInterval(checkDbHealth, 30000)
  }
  if (!appServicesStarted.value) {
    appServicesStarted.value = true
    // 孕期档案预取：**故意不 await**，与首页组件下载并行；store 内部有并发去重
    pregnancyStore.fetchActivePregnancy().catch(() => {
      // 没有档案 / 网络异常都不影响渲染，各视图自己有兜底，这里静默即可
    })
  }
}
function stopAppServices(): void {
  if (healthTimer) { window.clearInterval(healthTimer); healthTimer = undefined }
  dbWarning.value = ''
  hasError.value = false
  appServicesStarted.value = false
}
async function retryWebAuth(): Promise<void> {
  await refreshWebAuthStatus()
  if (webAuthState.channel !== 'unknown') startAppServices()
}

onMounted(() => {
  window.addEventListener('pj-web-auth-expired', stopAppServices)
  refreshWebAuthStatus().finally(() => {
    if (webAuthState.channel !== 'unknown' && (webAuthState.channel !== 'web' || webAuthState.authenticated)) {
      startAppServices()
    }
  })
})
onBeforeUnmount(() => {
  window.removeEventListener('pj-web-auth-expired', stopAppServices)
  if (healthTimer) { window.clearInterval(healthTimer); healthTimer = undefined }
})
watch(() => webAuthState.authenticated, (ok) => {
  if (webAuthState.channel === 'web') {
    if (ok) startAppServices()
    else stopAppServices()
  }
})
watch(() => webAuthState.channel, (ch) => {
  if (ch === 'gateway') startAppServices()
})

// ============ 错误边界 ============
// 捕获子组件渲染异常，避免单个视图崩溃导致整个应用白板（历史上 PDF 导出触发
// 后端进程退出后，前端表现为点图标白板；这里再兜一层，让用户能自己恢复）
const hasError = ref(false)
const errorMessage = ref('')
const route = useRoute()
const router = useRouter()

onErrorCaptured((err, _instance, info) => {
  console.error('[App ErrorBoundary]', err, info)
  errorMessage.value = (err as Error)?.message || String(err)
  hasError.value = true
  return false
})

// 跳转到其他路由时自动清除错误状态
watch(() => route.fullPath, () => { hasError.value = false })

// 孕期档案预取已收进 startAppServices()：Web 未登录时不发业务请求，避免登录页
// 一出现就 401 并把空数据/错误横幅带到主界面。
function reloadPage() { window.location.reload() }
function goHome() {
  hasError.value = false
  router.push('/').catch(() => { window.location.reload() })
}

// ============ 深色模式 ============
// 把 store 里的 themeMode（浅色/深色/跟随系统）换算成「实际是否深色」，再：
//   ① 给 <html> 加/去 `dark` 类 —— 激活 variables.css 里那套 html.dark CSS 变量
//      （页面底色、卡片、文字、边框、阴影全跟着翻暗）；
//   ② 把 Naive UI 的 darkTheme + 深色 themeOverrides 传给 n-config-provider
//      （Naive 组件自身的底色/文字由它的 theme 控制，光靠 html.dark 类翻不了）。
// 之前 currentTheme 是死状态、config-provider 只传 theme-overrides 没传 theme，
// 于是「深色」永远不生效（铁律 #18 说的「深色模式未接上」）。
const appStore = useAppStore()

// 系统深色偏好的监听已经收进 store（图表要读），这里只负责把结果落到 DOM 上。
// immediate: 首屏就按存储/系统偏好定好，避免亮→暗闪一下。
watch(() => appStore.effectiveDark, (v) => {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', v)
  }
}, { immediate: true })

const lightThemeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#c44680',
    primaryColorHover: '#b13a72',
    primaryColorPressed: '#9c3164',
    primaryColorSuppl: '#d2649a',
    infoColor: '#4fb6e8',
    infoColorHover: '#3aa3d5',
    infoColorPressed: '#2c8fbb',
    successColor: '#4ea750',
    successColorHover: '#41953f',
    successColorPressed: '#338432',
    warningColor: '#f0a020',
    warningColorHover: '#e08e10',
    warningColorPressed: '#cb7c08',
    errorColor: '#e64646',
    errorColorHover: '#d23636',
    errorColorPressed: '#bd2828',
    borderRadius: '10px',
    borderRadiusSmall: '8px',
    fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",-apple-system,BlinkMacSystemFont,"Helvetica Neue","Segoe UI",sans-serif',
    fontWeightStrong: '600',
    textColorBase: '#1f1730',
    textColor1: '#1f1730',
    textColor2: '#5c5275',
    textColor3: '#847a99',
    bodyColor: 'transparent',
    cardColor: '#ffffff',
    modalColor: '#fffafd',
    popoverColor: '#fffafd',
    dividerColor: '#f1ebf2',
    borderColor: '#efe7ef',
    hoverColor: 'rgba(196, 70, 128, 0.06)',
    pressedColor: 'rgba(196, 70, 128, 0.1)',
    actionColor: '#fff5fa',
    tableHeaderColor: '#fff5fa',
    inputColor: '#fffafd',
    inputColorDisabled: '#f6f0f6',
  },
  Button: {
    borderRadiusTiny: '6px',
    borderRadiusSmall: '8px',
    borderRadiusMedium: '10px',
    borderRadiusLarge: '12px',
    fontWeight: '600',
    paddingMedium: '0 18px',
  },
  Card: {
    borderRadius: '16px',
    paddingMedium: '20px',
    paddingLarge: '24px',
    color: '#ffffff',
  },
  Modal: {
    peers: {
      Card: {
        borderRadius: '20px',
        paddingMedium: '24px',
      },
    },
  },
  Drawer: {
    borderRadius: '20px',
  },
  Dialog: {
    borderRadius: '16px',
    iconMargin: '0 12px 0 0',
  },
  Input: {
    borderRadius: '10px',
    heightMedium: '40px',
    border: '1px solid #efe7ef',
    borderHover: '1px solid #c44680',
    borderFocus: '1px solid #c44680',
    boxShadowFocus: '0 0 0 3px rgba(196, 70, 128, 0.12)',
  },
  Select: {
    peers: {
      InternalSelection: {
        borderRadius: '10px',
        heightMedium: '40px',
        border: '1px solid #efe7ef',
        borderHover: '1px solid #c44680',
        borderFocus: '1px solid #c44680',
        boxShadowFocus: '0 0 0 3px rgba(196, 70, 128, 0.12)',
      },
    },
  },
  DatePicker: {
    peers: {
      Input: {
        borderRadius: '10px',
      },
    },
  },
  Tag: {
    borderRadius: '8px',
    fontWeightStrong: '600',
  },
  Tabs: {
    tabFontWeightActive: '600',
    tabPaddingMediumLine: '10px 18px',
  },
  Message: {
    borderRadius: '12px',
    boxShadow: '0 8px 24px rgba(31, 23, 48, 0.12)',
  },
  Notification: {
    borderRadius: '14px',
  },
  Switch: {
    railColorActive: '#c44680',
  },
  Checkbox: {
    colorChecked: '#c44680',
    borderChecked: '1px solid #c44680',
    borderFocus: '1px solid #c44680',
    boxShadowFocus: '0 0 0 3px rgba(196, 70, 128, 0.18)',
  },
  Radio: {
    dotColorActive: '#c44680',
    boxShadowActive: 'inset 0 0 0 1px #c44680',
    boxShadowHover: 'inset 0 0 0 1px #c44680',
    boxShadowFocus: 'inset 0 0 0 1px #c44680, 0 0 0 3px rgba(196, 70, 128, 0.18)',
  },
  Progress: {
    railColor: '#f1ebf2',
    fillColor: '#c44680',
  },
  Slider: {
    fillColor: '#c44680',
    fillColorHover: '#b13a72',
    handleColor: '#ffffff',
  },
}

// 深色模式的 Naive UI 覆写：与 variables.css 的 html.dark 变量对齐（卡片/文字/边框翻暗，
// 品牌粉在深底上提亮为 --primary-color 的暗色值 #f0a6c8，保证对比度）。
const darkThemeOverrides: GlobalThemeOverrides = {
  common: {
    primaryColor: '#f0a6c8',
    primaryColorHover: '#f7b9d4',
    primaryColorPressed: '#d8849c',
    primaryColorSuppl: '#f0a6c8',
    infoColor: '#9ad4ef',
    infoColorHover: '#b3e0f5',
    infoColorPressed: '#7cc8e8',
    successColor: '#93d49b',
    successColorHover: '#a7ddae',
    successColorPressed: '#7cc488',
    warningColor: '#f2cd7a',
    warningColorHover: '#f5d98f',
    warningColorPressed: '#e6bf5f',
    errorColor: '#f2a0a0',
    errorColorHover: '#f5b0b0',
    errorColorPressed: '#e88a8a',
    borderRadius: '10px',
    borderRadiusSmall: '8px',
    fontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",-apple-system,BlinkMacSystemFont,"Helvetica Neue","Segoe UI",sans-serif',
    fontWeightStrong: '600',
    textColorBase: '#ece9f3',
    textColor1: '#ece9f3',
    textColor2: '#b6afc7',
    textColor3: '#8a83a0',
    bodyColor: 'transparent',
    cardColor: '#1a1730',
    modalColor: '#221d3b',
    popoverColor: '#221d3b',
    dividerColor: '#251f3a',
    borderColor: '#2c2640',
    hoverColor: 'rgba(240, 166, 200, 0.08)',
    pressedColor: 'rgba(240, 166, 200, 0.12)',
    actionColor: '#2a1e2d',
    tableHeaderColor: '#2a1e2d',
    inputColor: '#221d3b',
    inputColorDisabled: '#1c172e',
  },
  Button: {
    borderRadiusTiny: '6px',
    borderRadiusSmall: '8px',
    borderRadiusMedium: '10px',
    borderRadiusLarge: '12px',
    fontWeight: '600',
    paddingMedium: '0 18px',
  },
  Card: {
    borderRadius: '16px',
    paddingMedium: '20px',
    paddingLarge: '24px',
    color: '#1a1730',
  },
  Modal: {
    peers: {
      Card: {
        borderRadius: '20px',
        paddingMedium: '24px',
      },
    },
  },
  Drawer: {
    borderRadius: '20px',
  },
  Dialog: {
    borderRadius: '16px',
    iconMargin: '0 12px 0 0',
  },
  Input: {
    borderRadius: '10px',
    heightMedium: '40px',
    border: '1px solid #2c2640',
    borderHover: '1px solid #f0a6c8',
    borderFocus: '1px solid #f0a6c8',
    boxShadowFocus: '0 0 0 3px rgba(240, 166, 200, 0.18)',
  },
  Select: {
    peers: {
      InternalSelection: {
        borderRadius: '10px',
        heightMedium: '40px',
        border: '1px solid #2c2640',
        borderHover: '1px solid #f0a6c8',
        borderFocus: '1px solid #f0a6c8',
        boxShadowFocus: '0 0 0 3px rgba(240, 166, 200, 0.18)',
      },
    },
  },
  DatePicker: {
    peers: {
      Input: {
        borderRadius: '10px',
      },
    },
  },
  Tag: {
    borderRadius: '8px',
    fontWeightStrong: '600',
  },
  Tabs: {
    tabFontWeightActive: '600',
    tabPaddingMediumLine: '10px 18px',
  },
  Message: {
    borderRadius: '12px',
    boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
  },
  Notification: {
    borderRadius: '14px',
  },
  Switch: {
    railColorActive: '#f0a6c8',
  },
  Checkbox: {
    colorChecked: '#f0a6c8',
    borderChecked: '1px solid #f0a6c8',
    borderFocus: '1px solid #f0a6c8',
    boxShadowFocus: '0 0 0 3px rgba(240, 166, 200, 0.22)',
  },
  Radio: {
    dotColorActive: '#f0a6c8',
    boxShadowActive: 'inset 0 0 0 1px #f0a6c8',
    boxShadowHover: 'inset 0 0 0 1px #f0a6c8',
    boxShadowFocus: 'inset 0 0 0 1px #f0a6c8, 0 0 0 3px rgba(240, 166, 200, 0.22)',
  },
  Progress: {
    railColor: '#251f3a',
    fillColor: '#f0a6c8',
  },
  Slider: {
    fillColor: '#f0a6c8',
    fillColorHover: '#f7b9d4',
    handleColor: '#ffffff',
  },
}
</script>

<style>
#app {
  width: 100%;
  min-height: 100vh;
}

/* 独立 Web 通道启动检查/不可用页 */
.web-auth-boot {
  min-height: 100vh; min-height: 100dvh;
  display: flex; align-items: center; justify-content: center;
  padding: 24px 16px; box-sizing: border-box;
  background: var(--bg-color, #fdfaf7); color: var(--text-color, #1f1730);
}
.web-auth-boot-card {
  max-width: 360px; width: 100%;
  background: var(--bg-card, #ffffff);
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 20px;
  box-shadow: 0 12px 36px rgba(134, 41, 82, 0.1);
  padding: 26px 22px; text-align: center; font-size: 14px; line-height: 1.7;
  color: var(--text-secondary, #5c5275);
}
.web-auth-boot-emoji { font-size: 34px; line-height: 1; margin-bottom: 8px; }
.web-auth-boot-title { font-size: 17px; font-weight: 700; color: var(--text-color, #1f1730); margin-bottom: 6px; }
.web-auth-boot-desc { font-size: 13px; color: var(--text-secondary, #5c5275); }
.web-auth-boot-btn {
  margin-top: 16px; height: 38px; padding: 0 22px; border: none; border-radius: 10px;
  background: var(--primary-color, #c44680); color: #ffffff; font-size: 14px; font-weight: 600; cursor: pointer;
}
.web-auth-boot-btn:hover { background: var(--primary-color-hover, #b13a72); }

/* 错误边界兜底样式 */
.app-error-boundary {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 70vh;
  padding: 24px;
}
.app-error-card {
  max-width: 380px;
  width: 100%;
  background: var(--bg-card, #fff);
  border: 1px solid var(--border-color, #f1ebf2);
  border-radius: 20px;
  padding: 28px 24px;
  text-align: center;
  box-shadow: var(--shadow-lg, 0 8px 30px rgba(31, 23, 48, 0.08));
}
.app-error-emoji { font-size: 40px; line-height: 1; }
.app-error-title { font-size: 17px; font-weight: 600; color: var(--text-color, #1f1730); margin-top: 12px; }
.app-error-desc {
  font-size: 13px; color: var(--text-secondary, #5c5275); margin-top: 8px; line-height: 1.6;
  word-break: break-all; max-height: 120px; overflow: auto;
}
.app-error-actions { display: flex; gap: 10px; justify-content: center; margin-top: 20px; }

/* 数据安全横幅：深/浅色都要可读 —— 颜色走 variables.css 的 --db-warn-* 令牌
   （两套主题同值，告警不随主题变淡；也避免硬写亮色被体检拦下） */
.db-warning {
  position: sticky; top: 0; z-index: 3000;
  display: flex; align-items: center; gap: 10px;
  padding: 10px 16px;
  background: var(--db-warn-bg);
  color: var(--db-warn-fg);
  font-size: 13px; line-height: 1.5;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
}
.db-warning-icon { flex: 0 0 auto; }
.db-warning-text { flex: 1 1 auto; word-break: break-word; }
.db-warning-close {
  flex: 0 0 auto; cursor: pointer;
  background: var(--db-warn-btn-bg);
  color: var(--db-warn-fg);
  border: 1px solid var(--db-warn-border);
  border-radius: 4px;
  padding: 2px 8px; font-size: 12px;
}
.db-warning-close:hover { background: var(--db-warn-btn-bg-hover); }
</style>
