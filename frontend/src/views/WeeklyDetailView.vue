<template>
  <div class="weekly-detail-view">
    <header class="wd-header">
      <h1 id="wd-title" class="wd-title">本周变化</h1>
      <p class="wd-subtitle">{{ statusSummary }}</p>
    </header>

    <StateBlock
      v-if="profileState === 'loading'"
      state="loading"
      text="正在读取孕期档案…"
    />

    <StateBlock
      v-else-if="profileState === 'error'"
      state="error"
      icon="inbox"
      text="孕期档案没能加载出来"
      hint="网络或服务暂时不可用 —— 这不代表你没建档，请检查后重试"
    >
      <template #action>
        <button type="button" class="wd-retry-btn" :disabled="retrying" @click="retryProfile">
          {{ retrying ? '读取中…' : '重新读取' }}
        </button>
      </template>
    </StateBlock>

    <template v-else>
      <div
        v-if="profileNotice"
        class="wd-notice"
        :class="`wd-notice--${profileNotice.kind}`"
        role="status"
      >
        <p class="wd-notice-text">{{ profileNotice.text }}</p>
        <router-link v-if="profileNotice.action === 'settings'" class="wd-inline-link" to="/settings">
          {{ profileNotice.actionLabel || '去设置孕周' }}
        </router-link>
      </div>

      <!-- ===== 周导航 ===== -->
      <nav
        class="wd-nav"
        aria-label="孕周浏览（左右方向键可切换）"
        @keydown.left.prevent="shiftWeek(-1)"
        @keydown.right.prevent="shiftWeek(1)"
      >
        <button
          type="button"
          class="wd-nav-btn"
          @click="shiftWeek(-1)"
          :disabled="displayWeek <= MIN_WEEK"
          :aria-label="prevWeekLabel"
          :title="prevWeekLabel"
          aria-controls="wd-week-panel"
          aria-keyshortcuts="ArrowLeft"
        ><span aria-hidden="true">‹</span></button>
        <div class="wd-week-label">
          <div class="wd-week-num" aria-live="polite" aria-atomic="true">
            <span>第 {{ displayWeek }} 周</span>
            <span v-if="isActualCurrentWeek" class="wd-current-tag">本周</span>
          </div>
          <button
            v-if="canReturnCurrent"
            type="button"
            class="wd-back-btn"
            @click="goCurrentWeek"
          >{{ backLabel }}</button>
        </div>
        <button
          type="button"
          class="wd-nav-btn"
          @click="shiftWeek(1)"
          :disabled="displayWeek >= MAX_WEEK"
          :aria-label="nextWeekLabel"
          :title="nextWeekLabel"
          aria-controls="wd-week-panel"
          aria-keyshortcuts="ArrowRight"
        ><span aria-hidden="true">›</span></button>
      </nav>

      <div id="wd-week-panel" class="wd-panel">
        <!-- ===== 生理数据 ===== -->
        <div class="wd-stats" role="list" aria-label="本周发育参考数据">
          <div class="wd-stat" role="listitem">
            <span class="wd-stat-value">{{ entry.size }}</span>
            <span class="wd-stat-label">大小类比（趣味参考）</span>
          </div>
          <div class="wd-stat" role="listitem">
            <span class="wd-stat-value">{{ entry.lengthText }}</span>
            <span class="wd-stat-label">{{ entry.lengthLabel }}</span>
          </div>
          <div class="wd-stat" role="listitem" v-if="entry.weightText">
            <span class="wd-stat-value">{{ entry.weightText }}</span>
            <span class="wd-stat-label">平均体重</span>
          </div>
        </div>

        <!-- ===== 宝宝变化 ===== -->
        <section class="wd-block baby" aria-labelledby="wd-baby-title">
          <div class="wd-block-title">
            <span class="wd-block-icon" aria-hidden="true">👶</span>
            <h2 id="wd-baby-title" class="wd-block-heading">宝宝变化</h2>
          </div>
          <p class="wd-text">{{ entry.baby }}</p>
          <ul class="wd-points" aria-label="宝宝本周发育要点">
            <li v-for="(p, i) in entry.babyPoints" :key="'b' + i">{{ p }}</li>
          </ul>
        </section>

        <!-- ===== 妈妈变化 ===== -->
        <section class="wd-block mom" aria-labelledby="wd-mom-title">
          <div class="wd-block-title">
            <span class="wd-block-icon" aria-hidden="true">🤰</span>
            <h2 id="wd-mom-title" class="wd-block-heading">妈妈变化</h2>
          </div>
          <p class="wd-text">{{ entry.mom }}</p>
          <ul class="wd-points" aria-label="妈妈本周变化要点">
            <li v-for="(p, i) in entry.momPoints" :key="'m' + i">{{ p }}</li>
          </ul>
        </section>

        <!-- ===== 本周小贴士 ===== -->
        <section class="wd-block tip" aria-labelledby="wd-tip-title">
          <div class="wd-block-title">
            <span class="wd-block-icon" aria-hidden="true">💡</span>
            <h2 id="wd-tip-title" class="wd-block-heading">本周小贴士</h2>
          </div>
          <p class="wd-text">{{ entry.tip }}</p>
        </section>

        <div class="wd-footnote" role="note">
          <p>身长体重为人群平均值，个体差异较大。孕 4~6 周仅标注胚泡/胚芽大小，孕 7~21 周为头臀长（坐高），孕 22 周起为头脚长（全身），与 B 超单口径一致；发育进度以产检超声评估为准。</p>
          <p>本页为科普参考，不构成诊断或治疗建议；如出现腹痛、阴道出血、胎动异常等情况，请及时就医。</p>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useGestationalAge } from '@/composables/useGestationalAge'
import { usePregnancyStore } from '@/stores/pregnancy'
import { MIN_WEEK, MAX_WEEK, getWeekEntry } from '@/data/weekly-development'
import StateBlock from '@/components/common/StateBlock.vue'

type ProfileState = 'loading' | 'error' | 'empty' | 'incomplete' | 'preparing' | 'overdue' | 'ready'
interface ProfileNotice {
  kind: 'info' | 'warn'
  text: string
  action?: 'settings'
  actionLabel?: string
}

const route = useRoute()
const router = useRouter()
const store = usePregnancyStore()
const { age } = useGestationalAge()

/** 当前档案状态：加载中 / 读取失败 / 无档案 / 档案缺孕周 / 备孕 / 已过预产期 / 有可用孕周 */
const profileState = computed<ProfileState>(() => {
  const a = age.value
  if (store.loading && !a) return 'loading'
  if (store.loadError && !a) return 'error'
  if (!store.currentPregnancy && !a) return 'empty'
  if (!a || a.stageKey === 'unknown') return 'incomplete'
  if (a.isPrePregnancy) return 'preparing'
  if (a.isOverdue) return 'overdue'
  return 'ready'
})

/** 能否定位真实孕周（备孕/无档案/孕周不明时没有「本周」可回） */
const hasKnownWeek = computed(() => profileState.value === 'ready' || profileState.value === 'overdue')

/** 当前实际孕周（钳制在 4~40）；浏览用的周数，未指定浏览周时跟随它 */
const currentRealWeek = computed(() => {
  const w = age.value?.weeks ?? MIN_WEEK
  return Math.min(Math.max(w, MIN_WEEK), MAX_WEEK)
})

/** 只接受 4~40 的纯整数 query；小数、科学计数法、数组一律忽略，避免四舍五入越界 */
function parseWeekQuery(raw: unknown): number | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!/^\d{1,2}$/.test(text)) return null
  const n = Number(text)
  return n >= MIN_WEEK && n <= MAX_WEEK ? n : null
}

const browsingWeek = ref<number | null>(parseWeekQuery(route.query.week))
const displayWeek = computed(() => browsingWeek.value ?? currentRealWeek.value)
const isCurrentWeek = computed(() => displayWeek.value === currentRealWeek.value)
const isActualCurrentWeek = computed(() =>
  profileState.value === 'ready'
  && !!age.value
  && age.value.weeks >= MIN_WEEK
  && isCurrentWeek.value
)
const canReturnCurrent = computed(() => hasKnownWeek.value && !isCurrentWeek.value)

const entry = computed(() => getWeekEntry(displayWeek.value))

const statusSummary = computed(() => {
  const a = age.value
  if (profileState.value === 'loading') return '正在读取孕期档案…'
  if (profileState.value === 'error') return '孕期档案读取失败'
  if (profileState.value === 'ready' && a) {
    const ga = `孕 ${a.weeks} 周 ${a.days} 天`
    if (a.weeks < MIN_WEEK) return `${ga} · 当前展示第 ${MIN_WEEK} 周（最早一周）科普`
    return isCurrentWeek.value ? `${ga} · 本周第 ${displayWeek.value} 周` : `${ga} · 正在浏览第 ${displayWeek.value} 周`
  }
  if (profileState.value === 'overdue' && a) {
    const d = Math.max(0, Math.abs(a.daysUntilDue))
    return isCurrentWeek.value
      ? `已过预产期 ${d} 天 · 第 ${displayWeek.value} 周科普`
      : `已过预产期 ${d} 天 · 正在浏览第 ${displayWeek.value} 周`
  }
  if (profileState.value === 'preparing') return `备孕期 · 正在浏览第 ${displayWeek.value} 周科普`
  if (profileState.value === 'incomplete') return '孕周信息不完整 · 可先浏览逐周科普'
  return '还没有孕期档案 · 可先浏览逐周科普'
})

const profileNotice = computed<ProfileNotice | null>(() => {
  const a = age.value
  if (profileState.value === 'empty') {
    return {
      kind: 'info',
      text: `还没有孕期档案，当前显示第 ${displayWeek.value} 周科普内容。`,
      action: 'settings',
      actionLabel: '去设置孕周',
    }
  }
  if (profileState.value === 'incomplete') {
    return {
      kind: 'info',
      text: `档案里还没有可用的预产期或末次月经，无法定位当前孕周；当前显示第 ${displayWeek.value} 周科普内容。`,
      action: 'settings',
      actionLabel: '去补充孕周',
    }
  }
  if (profileState.value === 'preparing' && a) {
    return {
      kind: 'info',
      text: `处于备孕期（距末次月经约 ${Math.abs(a.totalDays)} 天），当前显示第 ${displayWeek.value} 周科普内容。`,
    }
  }
  if (profileState.value === 'overdue' && a) {
    return {
      kind: 'warn',
      text: `已过预产期 ${Math.abs(a.daysUntilDue)} 天，页面最高展示到第 ${MAX_WEEK} 周，当前显示第 ${displayWeek.value} 周科普内容。超过 41 周请按产科医生安排评估，不要自行催产。`,
    }
  }
  return null
})

const prevWeekLabel = computed(() =>
  displayWeek.value > MIN_WEEK ? `上一周：第 ${displayWeek.value - 1} 周` : '已是第 4 周（最早一周），没有上一周'
)
const nextWeekLabel = computed(() =>
  displayWeek.value < MAX_WEEK ? `下一周：第 ${displayWeek.value + 1} 周` : '已是第 40 周（最后一周），没有下一周'
)
const backLabel = computed(() => {
  if (profileState.value === 'overdue') return `回到第 ${MAX_WEEK} 周`
  if (age.value && age.value.weeks < MIN_WEEK) return `回到第 ${MIN_WEEK} 周（最早一周）`
  return '回到本周'
})

// 自己写进 URL 的 week（replace 是异步的）：回来的路由更新不能覆盖用户快速连点后的选择
const ownQueryWrites = new Set<number | null>()

function syncWeekQuery(week: number | null) {
  ownQueryWrites.add(week)
  const nextQuery = { ...route.query }
  if (week === null) delete nextQuery.week
  else nextQuery.week = String(week)
  router.replace({ path: route.path, query: nextQuery }).catch(() => {
    ownQueryWrites.delete(week)
  })
}

// 路由 query 变化（浏览器前进后退 / 外部链接）时同步；只接受合法整数周
watch(
  () => route.query.week,
  (raw) => {
    const parsed = parseWeekQuery(raw)
    if (parsed === browsingWeek.value) {
      ownQueryWrites.clear()
      return
    }
    if (ownQueryWrites.has(parsed)) return
    browsingWeek.value = parsed
    ownQueryWrites.clear()
  },
  { immediate: true }
)

function shiftWeek(delta: number) {
  const next = displayWeek.value + delta
  if (next < MIN_WEEK || next > MAX_WEEK) return
  browsingWeek.value = next
  syncWeekQuery(next)
}
function goCurrentWeek() {
  browsingWeek.value = null
  syncWeekQuery(null)
}

const retrying = ref(false)
async function retryProfile() {
  if (retrying.value) return
  retrying.value = true
  try {
    await store.fetchActivePregnancy()
  } catch {
    // store 已把失败记录到 loadError；这里只需恢复按钮
  } finally {
    retrying.value = false
  }
}
</script>

<style scoped>
.weekly-detail-view {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-4) 0 var(--space-8);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ===== 页头 ===== */
.wd-header {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 0 2px;
}
.wd-title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.3;
  color: var(--text-color);
}
.wd-subtitle {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-secondary);
}

/* ===== 状态提示 ===== */
.wd-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  border-radius: var(--radius-md);
  padding: 10px 12px;
  font-size: 13px;
  line-height: 1.6;
}
.wd-notice--info {
  background: var(--bg-tint-blue);
  color: var(--text-secondary);
}
.wd-notice--warn {
  background: var(--bg-tint-cream);
  color: var(--warning-ink);
}
.wd-notice-text {
  margin: 0;
  flex: 1 1 220px;
}
.wd-inline-link {
  flex: none;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 8px;
  border-radius: var(--radius-xs);
  color: var(--info-ink);
  font-size: 13px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.wd-inline-link:hover { text-decoration-thickness: 2px; }
.wd-inline-link:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

.wd-retry-btn {
  min-height: 44px;
  padding: 0 18px;
  border: 1px solid var(--primary-color);
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--primary-color);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  transition: background var(--transition-fast);
}
.wd-retry-btn:hover:not(:disabled) { background: var(--bg-tint-pink); }
.wd-retry-btn:disabled { opacity: 0.55; cursor: default; }
.wd-retry-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

/* ===== 周导航 ===== */
.wd-nav {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  background: var(--bg-card);
  border: 1px solid var(--border-color-soft);
  border-radius: 14px;
  padding: 12px 16px;
}
.wd-week-label {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  min-width: 128px;
  text-align: center;
}
.wd-week-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px;
  font-size: 17px;
  font-weight: 800;
  color: var(--primary-color);
}
.wd-current-tag {
  padding: 2px 8px;
  border: 1px solid var(--border-color-soft);
  border-radius: var(--radius-full);
  background: var(--bg-tint-pink);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 700;
  line-height: 1.4;
}
.wd-back-btn {
  min-height: 44px;
  padding: 6px 10px;
  border: none;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--info-ink);
  font-size: 13px;
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.wd-back-btn:hover { color: var(--primary-color-hover); }
.wd-back-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.wd-nav-btn {
  flex: none;
  width: 44px;
  height: 44px;
  border-radius: var(--radius-full);
  border: 1px solid var(--border-color-soft);
  background: var(--bg-tint-pink);
  color: var(--primary-color);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform var(--transition-fast);
}
.wd-nav-btn:not(:disabled):active { transform: scale(0.92); }
.wd-nav-btn:disabled { opacity: 0.35; cursor: default; }
.wd-nav-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

.wd-panel {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ===== 生理数据 ===== */
.wd-stats {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
  gap: 10px;
}
.wd-stat {
  min-width: 0;
  background: var(--bg-card);
  border: 1px solid var(--border-color-soft);
  border-radius: 12px;
  padding: 10px 14px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.wd-stat-value {
  font-size: 15px;
  font-weight: 700;
  color: var(--primary-color);
}
.wd-stat-label {
  font-size: 12px;
  color: var(--text-hint);
}

/* ===== 内容块 ===== */
.wd-block {
  border-radius: 12px;
  padding: 14px 16px;
}
.wd-block.baby { background: var(--bg-tint-blue); border-left: 4px solid var(--info-color); }
.wd-block.mom  { background: var(--bg-tint-pink); border-left: 4px solid var(--primary-color); }
.wd-block.tip  { background: var(--bg-tint-cream); border-left: 4px solid var(--warning-color); }

.wd-block-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 8px;
}
.wd-block-heading {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--text-color);
}
.wd-block-icon { font-size: 17px; }

.wd-text {
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-color);
  margin: 0 0 8px;
}

.wd-points {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wd-points li {
  position: relative;
  padding-left: 18px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.wd-points li::before {
  content: '';
  position: absolute;
  left: 4px;
  top: 0.62em;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary-color);
}
.wd-block.baby .wd-points li::before { background: var(--info-color); }
.wd-block.tip  .wd-points li::before { background: var(--warning-color); }
.wd-block.tip .wd-text { margin-bottom: 0; }

.wd-footnote {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 0 4px;
  font-size: 12px;
  line-height: 1.65;
  color: var(--text-hint);
}
.wd-footnote p { margin: 0; }

@media (prefers-reduced-motion: reduce) {
  .wd-nav-btn { transition: none; }
  .wd-nav-btn:not(:disabled):active { transform: none; }
  .wd-retry-btn { transition: none; }
}
</style>