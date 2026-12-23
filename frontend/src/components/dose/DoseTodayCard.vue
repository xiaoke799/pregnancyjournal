<template>
  <!-- ===== 今日用药 / 营养补充打卡 =====
       数据来自 GET /dose-today，「今天该不该吃」完全由后端按医嘱方案算，
       前端不做第二套规则（否则会出现「页面说要吃、提醒却没推」的漂移）。 -->
  <section
    v-if="hasProfile"
    class="dose-card"
    :aria-busy="loading"
    aria-labelledby="dose-card-title"
  >
    <div class="dose-head">
      <h3 id="dose-card-title">
        <span class="dose-head-icon" aria-hidden="true">💊</span>今日用药 / 补充
      </h3>
      <div class="dose-head-right">
        <span
          v-if="loaded && !loadError && items.length"
          class="dose-count"
          aria-live="polite"
          :aria-label="`今日已完成 ${taken} / ${items.length} 项`"
        >{{ taken }}/{{ items.length }}</span>
        <router-link
          v-if="showManage"
          to="/dose-plan"
          class="dose-manage"
          aria-label="管理用药和营养补充计划"
        >管理 ›</router-link>
      </div>
    </div>

    <div
      v-if="items.length && !loadError"
      class="dose-bar"
      role="progressbar"
      aria-label="今日用药与补充完成进度"
      :aria-valuemin="0"
      :aria-valuemax="items.length"
      :aria-valuenow="taken"
    >
      <div class="dose-bar-fill" :style="{ width: percent + '%' }" aria-hidden="true"></div>
    </div>

    <div
      v-if="loading && !items.length"
      class="dose-loading"
      role="status"
      aria-live="polite"
    >正在读取今日用药…</div>

    <div v-else-if="loadError" class="dose-error" role="alert">
      <span>今日用药加载失败，请检查网络后重试</span>
      <button type="button" class="dose-retry" :disabled="loading" @click="load">重试</button>
    </div>

    <div v-else-if="!items.length" class="dose-empty">
      今天没有按医嘱要服的药品 / 补充剂
      <router-link
        to="/dose-plan"
        class="dose-empty-link"
        aria-label="按医嘱添加用药或补充计划"
      >按医嘱添加计划 ›</router-link>
    </div>

    <template v-else>
      <button
        v-for="it in items"
        :key="it.id"
        type="button"
        class="dose-item"
        :class="[it.kind, { taken: it.taken, busy: !!busy[it.id] }]"
        :disabled="!!busy[it.id]"
        :aria-busy="!!busy[it.id]"
        :aria-pressed="it.taken"
        :aria-label="doseItemAriaLabel(it)"
        @click="toggle(it)"
      >
        <span class="dose-box" aria-hidden="true"><span v-if="it.taken">✓</span></span>
        <span class="dose-main">
          <span class="dose-line">
            <span class="dose-kind" :class="it.kind">{{ it.kind_label || kindLabel(it.kind) }}</span>
            <span class="dose-name">{{ it.name }}</span>
            <span class="dose-dosage" v-if="it.dosage">{{ it.dosage }}</span>
          </span>
          <span class="dose-sub">{{ doseScheduleText(it) }}</span>
        </span>
        <span class="dose-state">{{ it.taken ? '已打卡' : '待服' }}</span>
      </button>
    </template>
  </section>
</template>

<script setup lang="ts">
/** 今日用药 / 补充打卡卡。
 *
 * 交互：点一下 = 打卡，再点一下 = 撤销（按「种类」一天一条，不是按次）。
 * 打卡后当天推送就不再提醒这一项（后端 doseReminderTick 会跳过已打卡方案）。
 */
import { ref, computed, onMounted, onBeforeUnmount, watch } from 'vue'
import { useMessage } from 'naive-ui'
import { dosePlanApi } from '@/api/dose-plan'
import { usePregnancyStore } from '@/stores/pregnancy'
import { doseItemAriaLabel, doseScheduleText, kindLabel } from '@/utils/dose'

interface DoseItem {
  id: string
  kind: string
  kind_label: string
  name: string
  dosage: string
  note: string
  reminder_times: string[]
  frequency: string
  weekdays: number[]
  taken: boolean
}

const props = withDefaults(defineProps<{ showManage?: boolean }>(), { showManage: true })

const message = useMessage()
const pregnancyStore = usePregnancyStore()

const items = ref<DoseItem[]>([])
const hasProfile = ref(false)
const loading = ref(false)
const loaded = ref(false)
const loadError = ref(false)
const busy = ref<Record<string, boolean>>({})
let loadSeq = 0

const taken = computed(() => items.value.filter((i) => i.taken).length)
const percent = computed(() =>
  items.value.length ? Math.round((taken.value / items.value.length) * 100) : 0
)

function currentPregnancyId(): string {
  const p = pregnancyStore.currentPregnancy as any
  return p && p.id ? String(p.id) : ''
}

async function load() {
  const id = currentPregnancyId()
  const seq = ++loadSeq
  if (!id) {
    hasProfile.value = false
    items.value = []
    loaded.value = false
    loading.value = false
    loadError.value = false
    busy.value = {}
    return
  }
  hasProfile.value = true
  loading.value = true
  loadError.value = false
  busy.value = {}
  try {
    const res: any = await dosePlanApi.today(id)
    if (seq !== loadSeq) return
    const raw = res?.data?.items
    if (!Array.isArray(raw) || raw.some((it: any) => !it || typeof it.id !== 'string' || !it.id)) {
      throw new Error('今日用药返回数据格式不正确')
    }
    items.value = raw.map((it: any) => ({
      id: it.id,
      kind: typeof it.kind === 'string' ? it.kind : '',
      kind_label: typeof it.kind_label === 'string' && it.kind_label
        ? it.kind_label
        : kindLabel(typeof it.kind === 'string' ? it.kind : ''),
      name: typeof it.name === 'string' ? it.name : '',
      dosage: typeof it.dosage === 'string' ? it.dosage : '',
      note: typeof it.note === 'string' ? it.note : '',
      reminder_times: Array.isArray(it.reminder_times)
        ? it.reminder_times.filter((t: any) => typeof t === 'string')
        : [],
      frequency: typeof it.frequency === 'string' && it.frequency ? it.frequency : 'daily',
      weekdays: Array.isArray(it.weekdays) ? it.weekdays : [],
      taken: !!it.taken,
    }))
    loaded.value = true
  } catch (e) {
    // ⚠️ 失败不能伪装成「今天没有要服的」：保留卡片显示加载失败，
    //    否则接口挂了和真的没有计划长得一模一样，用户无从察觉。
    if (seq !== loadSeq) return
    items.value = []
    loaded.value = true
    loadError.value = true
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/** 乐观更新：先改界面，失败再回滚（点了要有反应，不能等网络） */
async function toggle(it: DoseItem) {
  const id = currentPregnancyId()
  if (!id || busy.value[it.id]) return
  const seq = loadSeq
  busy.value[it.id] = true
  const next = !it.taken
  it.taken = next
  try {
    if (next) await dosePlanApi.checkin(id, it.id)
    else await dosePlanApi.uncheck(it.id)
  } catch (e: any) {
    it.taken = !next
    if (seq === loadSeq) {
      const reason = typeof e?.message === 'string' && e.message ? e.message : ''
      const fallback = next ? '打卡失败，请重试' : '撤销失败，请重试'
      message.error(reason ? `${next ? '打卡' : '撤销'}失败：${reason}` : fallback)
    }
  } finally {
    if (seq === loadSeq) busy.value[it.id] = false
  }
}

onMounted(load)
onBeforeUnmount(() => { loadSeq++ })
watch(() => (pregnancyStore.currentPregnancy as any)?.id, () => load())

defineExpose({ refresh: load })
</script>

<style scoped>
.dose-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color-soft);
  border-radius: var(--radius-lg, 16px);
  padding: 16px 18px;
  margin-bottom: 16px;
  box-shadow: var(--shadow-sm);
}

.dose-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2, 8px);
}
.dose-head h3 {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-color);
  display: flex;
  align-items: center;
  gap: 6px;
}
.dose-head-icon { font-size: 15px; line-height: 1; }
.dose-head-right {
  display: flex;
  align-items: center;
  gap: var(--space-3, 12px);
}
.dose-count {
  font-size: 13px;
  font-weight: 700;
  color: var(--primary-color);
  font-variant-numeric: tabular-nums;
}
.dose-manage {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 4px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--primary-color);
  text-decoration: none;
}
.dose-manage:hover { text-decoration: underline; }

.dose-bar {
  height: 6px;
  border-radius: var(--radius-full, 9999px);
  background: var(--border-color-soft);
  overflow: hidden;
  margin: 10px 0 12px;
}
.dose-bar-fill {
  height: 100%;
  border-radius: var(--radius-full, 9999px);
  background: var(--gradient-primary);
  transition: width var(--transition-base, 0.25s);
}

.dose-loading {
  font-size: 13px;
  color: var(--text-hint);
  padding: 6px 0 4px;
}
.dose-error {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 13px;
  color: var(--error-ink, var(--error-color));
  padding: 4px 0 2px;
}
.dose-retry {
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-md, 12px);
  background: var(--bg-card);
  color: var(--text-color);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.dose-retry:disabled { opacity: 0.6; cursor: wait; }

.dose-empty {
  font-size: 13px;
  color: var(--text-hint);
  padding: 4px 0 2px;
}
.dose-empty-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  margin-left: 6px;
  padding: 0 4px;
  color: var(--primary-color);
  font-weight: 600;
  text-decoration: none;
}

.dose-item {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  min-height: 44px;
  text-align: left;
  padding: 10px 12px;
  margin-bottom: 8px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md, 12px);
  background: var(--bg-card);
  cursor: pointer;
  font-family: inherit;
  transition: background var(--transition-fast, 0.15s), border-color var(--transition-fast, 0.15s);
}
.dose-item:last-child { margin-bottom: 0; }
.dose-item.medication { border-left: 3px solid var(--info-color); }
.dose-item.supplement { border-left: 3px solid var(--success-color); }
.dose-item.taken { background: var(--bg-tint-mint); }
.dose-item:disabled { cursor: wait; opacity: 0.78; }

.dose-box {
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  margin-top: 1px;
  border: 2px solid var(--border-color-strong);
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 700;
  color: var(--text-inverse);
  transition: background var(--transition-fast, 0.15s), border-color var(--transition-fast, 0.15s);
}
.dose-item.taken .dose-box {
  background: var(--success-color);
  border-color: var(--success-color);
}

.dose-main { flex: 1; min-width: 0; }
.dose-line {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px;
}
.dose-kind {
  display: inline-block;
  padding: 1px 6px;
  border-radius: var(--radius-xs, 4px);
  font-size: 12px;
  font-weight: 600;
}
/* ⚠️ 徽章文字用 ink（≥4.5:1），不用 --info-color / --success-color（那是填充色，只够 3:1） */
.dose-kind.medication { background: var(--bg-tint-blue); color: var(--info-ink); }
.dose-kind.supplement { background: var(--bg-tint-mint); color: var(--success-ink); }

.dose-name {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-color);
}
.dose-dosage {
  font-size: 13px;
  font-weight: 500;
  color: var(--text-secondary);
}
.dose-sub {
  display: block;
  margin-top: 2px;
  font-size: 12.5px;
  color: var(--text-hint);
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.dose-state {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--warning-ink);
}
.dose-item.taken .dose-state { color: var(--success-ink); }

.dose-item:focus-visible,
.dose-manage:focus-visible,
.dose-empty-link:focus-visible,
.dose-retry:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

@media (prefers-reduced-motion: reduce) {
  .dose-bar-fill,
  .dose-item,
  .dose-box {
    transition: none;
  }
}
</style>