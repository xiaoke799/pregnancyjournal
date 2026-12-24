<template>
  <div class="fetal-counter">
    <div class="counter-header">
      <button class="close-btn" @click="goBack">关闭</button>
      <h2>胎动计数</h2>
    </div>

    <div class="counter-main">
      <div class="count-display">{{ kickCount }}</div>
      <p class="count-label">胎动次数</p>

      <button class="kick-button" @click="onKick" :disabled="!isRunning">
        记录胎动
      </button>

      <div class="session-info" v-if="startTime">
        <span>开始时间：{{ startTime }}</span>
        <span v-if="isRunning"> · 已计 {{ elapsedText }}</span>
      </div>

      <!-- 跨零点接回的那次：说清它属于前一天，免得用户以为「结束」会记到今天 -->
      <div v-if="carriedFrom" class="carry-note">
        这次计数是 {{ carriedFrom }} {{ String(startTime || '').slice(0, 5) }} 开始的（跨过零点），
        结束时会记到 {{ carriedFrom }} 那天
      </div>

      <!-- 实时对照（**不是诊断**）：数到一半就能知道「折合每小时几次」，
           不用等结束再自己拿计算器算。不足 1 分钟不折算（那会得出荒谬的数字）。 -->
      <div v-if="isRunning && fmJudge.level !== 'unknown'" class="fm-live">
        <span class="fml-text" :style="{ color: LEVEL_TOKEN[fmJudge.level] }">{{ fmJudge.text }}</span>
        <span class="fml-detail">{{ fmJudge.detail }}</span>
      </div>

      <div class="fm-std">
        参考：孕 {{ FM_STANDARD.startWeek }} 周起每天早、中、晚各数 1 小时，
        正常每小时 ≥{{ FM_STANDARD.perHourNormal }} 次（12 小时累计 ≥{{ FM_STANDARD.per12hNormal }} 次）；
        明显比平时少一半以上请及时就医。
      </div>
    </div>

    <div class="counter-actions">
      <button v-if="!isRunning" class="start-btn" @click="startCounting" :disabled="starting">
        {{ starting ? '正在开始…' : '开始计数' }}
      </button>
      <button v-else class="end-btn" @click="endCounting">结束计数</button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useMessage } from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { useFetalMovementCounter } from '@/composables/useFetalMovementCounter'
import { fetalMovementApi } from '@/api/fetal-movement'
import { pickResumableSession } from '@/utils/session-resume'
import { judgeFetalMovement, FM_STANDARD, LEVEL_TOKEN } from '@/utils/clinical-standards'
import dayjs from 'dayjs'

const router = useRouter()
const pregnancyStore = usePregnancyStore()
const message = useMessage()

/**
 * 🔴 必须**解构**取用，不能写 `const counter = useFetalMovementCounter()` 再在模板里用
 *    `counter.isRunning` —— Vue 只对**顶层** ref 自动解包，嵌套在普通对象里的 ref
 *    拿到的是 Ref 对象本身，而对象永远是「真值」。
 *    结果就是：`v-if="!counter.isRunning"` 恒为假 ⇒ 永远显示「结束计数」、
 *    「开始计数」按钮根本不出现；点「结束计数」又因为 session 从未创建而静默返回，
 *    最后被 router.push 踢回首页 —— 用户看到的就是「点了没反应 / 点了就退出」。
 *    解构后每个 ref 都是顶层绑定，模板里自动解包，行为才正确。
 */
const {
  kickCount, isRunning, startTime,
  startSession, resumeSession, recordKick, endSession, reset,
} = useFetalMovementCounter()

const starting = ref(false)
/** 跨零点接回来时记下它属于哪一天（null = 今天开始的，不显示说明条） */
const carriedFrom = ref<string | null>(null)

/**
 * 「已计多久」要能走字，必须有一个每秒变化的**响应式**值参与计算
 * （与计时器页同一个坑：直接写 `Date.now()` 不是响应式依赖，computed 不会重算）。
 */
const nowTick = ref(Date.now())
let ticker: ReturnType<typeof setInterval> | null = null
function stopTicker() { if (ticker) { clearInterval(ticker); ticker = null } }
watch(isRunning, (running) => {
  if (running && !ticker) {
    ticker = setInterval(() => { nowTick.value = Date.now() }, 1000)
  } else if (!running) {
    stopTicker()
  }
}, { immediate: true })

/** 'HH:MM:SS' → 当日秒数（后端 start_time 的写法，见 daily-rollup.toSeconds） */
function hmsToSec(hms?: string | null): number | null {
  if (!hms) return null
  const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(hms).trim())
  if (!m) return null
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)
}

const elapsedSeconds = computed(() => {
  const s = hmsToSec(startTime.value)
  if (s == null || !isRunning.value) return null
  const d = new Date(nowTick.value)
  const nowSec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()
  let diff = nowSec - s
  if (diff < 0) diff += 86400 // 跨零点（数胎动常在晚间，不能漏）
  return diff
})

const elapsedText = computed(() => {
  const t = elapsedSeconds.value
  if (t == null) return ''
  const m = Math.floor(t / 60)
  const s = t % 60
  return m > 0 ? `${m} 分 ${s} 秒` : `${s} 秒`
})

/**
 * 实时折算「每小时几次」（**不是诊断**）。
 *
 * ⚠️ 不足 1 分钟一律不折算：数 3 次只过了 20 秒 ⇒ 折合 540 次/小时，
 *    这种数字除了吓人没有任何意义，所以这里传 null，让判读返回 unknown（页面上就不显示）。
 */
const fmJudge = computed(() => {
  const t = elapsedSeconds.value
  return judgeFetalMovement({
    count: kickCount.value,
    durationMin: t != null && t >= 60 ? t / 60 : null,
    weeks: pregnancyStore.gestationalAge?.weeks ?? null,
  })
})

function goBack() { router.push('/') }

/** 孕期档案由 App.vue 壳层异步预取（不 await）⇒ 刚进页面时可能还没到，这里主动等一下。 */
async function ensurePregnancy(): Promise<boolean> {
  if (pregnancyStore.currentPregnancy) return true
  await pregnancyStore.fetchActivePregnancy()
  if (pregnancyStore.currentPregnancy) return true
  message.error('还没取到孕期信息，请先在「设置」里完成初始设置')
  return false
}

async function startCounting() {
  if (starting.value) return
  if (!(await ensurePregnancy())) return
  starting.value = true
  try {
    const ok = await startSession(pregnancyStore.currentPregnancy!.id)
    // 以前这里失败是静默的：按钮纹丝不动也不报错，用户只会觉得「点了没反应」
    if (!ok) message.error('开始计数失败，请检查网络后重试')
  } finally {
    starting.value = false
  }
}

async function onKick() {
  const ok = await recordKick()
  if (!ok) message.error('记录胎动失败，请重试')
}

async function endCounting() {
  // 只在真的开过一次计数时才结束；否则点了就直接被 router.push 踢回首页，
  // 看起来就像「点了一下就自己结束了」
  if (!isRunning.value) {
    message.warning('还没开始计数')
    return
  }
  const ok = await endSession()
  if (!ok) { message.error('结束计数失败，请重试'); return }
  message.success(`已记录 ${kickCount.value} 次胎动`)
  router.push('/')
}

/**
 * 进页面时先接回**还没结束**的那次计数（中途退出留下的）。
 *
 * 🔴 修的是「数到一半退出 = 那次计数永远挂着」：本页退出时不结束服务端会话，
 *    以前再进来点「开始计数」会新建一条 ⇒ 未结束的会话越积越多，
 *    首页「今日 N 次会话」把这些空壳算进去（已按 total_count>0 过滤，但会话本身还在），
 *    原来数的那次在页面上再也接不上。
 *    多条未结束时留最晚的那条，更早的顺手收尾。
 *
 * 【跨零点（第 178 轮）】`include_open=1` 会把**昨天**还没结束的那条也带回来：
 *   · 最后一次胎动距今 ≤ 2 小时 ⇒ 接着数（页面显示「跨零点」说明）；
 *   · 更久 ⇒ 那次其实早就停了，按服务端给的 `close_at_hms`（最后一次胎动的时刻）收尾，
 *     再如实告诉用户「停在了几点」，不把挂一夜的空转算进会话时长。
 */
async function resumeTodayIfAny(pregnancyId: string): Promise<boolean> {
  try {
    // 只取「还没结束」的会话（含昨天跨零点的），参考「今天」由服务端按 NAS 本机日期算
    const res: any = await fetalMovementApi.listOpenSessions(pregnancyId)
    // ⚠️ 解构出来的名字不能叫 `carriedFrom`：它会遮蔽模板里那个同名 ref，
    //    于是 `carriedFrom.value = ...` 变成给**字符串**赋属性（严格模式直接抛 TypeError），
    //    接回照旧、说明条却永远不出现 —— 实测踩到过一次。
    const { keep, stale, expired, carriedFrom: carried } = pickResumableSession(res && res.code === 0 ? res.data : [])
    // 先给「早就停了」的跨零点会话收尾，再谈接回
    for (const s of expired) {
      try { await fetalMovementApi.endSession(s.id as string, s.close_at_hms || undefined) } catch (e) { /* 收尾失败不影响恢复 */ }
    }
    if (expired.length) {
      const first = expired[0]
      const idle = first.idle_minutes
      // 「记在前一天」只对跨零点的会话成立（第 179 轮）：当天空转 3 小时的会话
      // 收尾后仍属今天，写「前一天」会把人指到错的日报（昨天根本没有这一笔）
      const which = first.carry_over ? '记在前一天' : '记在今天'
      message.info(
        `${first.session_date} ${String(first.start_time || '').slice(0, 5)} 那次计数停了${idle ? `约 ${Math.round(idle / 60)} 小时` : ''}，` +
        `已按最后一次胎动的时刻（${String(first.close_at_hms || '').slice(0, 5)}）收尾，${which}`
      )
    }
    if (!keep) return false
    for (const s of stale) {
      try { await fetalMovementApi.endSession(s.id as string, s.close_at_hms || undefined) } catch (e) { /* 收尾失败不影响恢复 */ }
    }
    const ok = await resumeSession(keep)
    if (ok) {
      carriedFrom.value = carried
      const at = `${carried || '今天'} ${String(keep.start_time || '').slice(0, 5)}`
      message.info(`已恢复${at}开始的计数，可以接着数`)
    }
    return ok
  } catch (e) {
    return false
  }
}

onMounted(async () => {
  if (!(await ensurePregnancy())) return
  await resumeTodayIfAny(pregnancyStore.currentPregnancy!.id)
})

onUnmounted(() => { stopTicker(); reset() })
</script>

<style scoped>
.fetal-counter {
  min-height: 100vh; padding: 20px; background: var(--bg-color);
  display: flex; flex-direction: column; align-items: center;
}
.counter-header { width: 100%; display: flex; align-items: center; gap: 12px; margin-bottom: 32px; }
.close-btn { background: none; border: none; font-size: 16px; cursor: pointer; color: var(--text-secondary); }
.counter-main { text-align: center; flex: 1; }
.count-display { font-size: 96px; font-weight: 800; color: var(--primary-color); }
.count-label { font-size: 18px; color: var(--text-secondary); margin-bottom: 32px; }
.kick-button {
  width: 160px; height: 160px; border-radius: 50%; border: 4px solid var(--primary-color);
  background: var(--bg-card, white); font-size: 20px; font-weight: 600; color: var(--primary-color);
  cursor: pointer; transition: all 0.2s; box-shadow: var(--shadow-lg);
}
.kick-button:active { transform: scale(0.95); }
/* 🔴 禁用态不用 `opacity: 0.5`（2026-12-08 视觉体检发现）：
   实测「未开始计数」时整个按钮被淡化，20px 的品牌粉字压白底只剩约 2.4:1 对比度，
   截图里几乎看不清 —— 而这是用户进页面第一眼就要读的字。
   改成显式指定禁用色：边框与文字各自换成「弱化但仍可读」的颜色，
   底色略微下沉，让「现在还不能点」和「点了没反应」都一眼可辨。
   ⚠️ 别改回 opacity：它会把**文字和边框一起**淡化，而这两者承担的是不同的信息。 */
.kick-button:disabled {
  cursor: not-allowed;
  color: var(--text-hint);
  border-color: var(--border-color-strong);
  background: var(--bg-color-2);
  box-shadow: none;
}
.session-info { margin-top: 24px; color: var(--text-hint); font-size: 14px; }
/* 跨零点说明条：与页面里其它提示同宽，用琥珀边框提示「它属于前一天」 */
.carry-note {
  margin: 10px auto 0; max-width: 320px; padding: 8px 10px; border-radius: 10px;
  font-size: 12px; line-height: 1.55; color: var(--text-secondary, #64748b);
  background: var(--bg-color-2, #f8fafc); border: 1px solid var(--warning-color, #f59e0b);
}
/* 实时折算（不是诊断） */
.fm-live {
  margin: 12px auto 0; max-width: 320px; padding: 10px 12px; border-radius: 10px;
  background: var(--bg-color-2, #f8fafc); border: 1px solid var(--border-color-soft, #efe7ef);
  display: flex; flex-direction: column; gap: 4px;
}
.fml-text { font-size: 14px; font-weight: 700; }
.fml-detail { font-size: 12px; line-height: 1.5; color: var(--text-secondary, #64748b); }
.fm-std {
  margin: 10px auto 0; max-width: 320px;
  font-size: 11.5px; line-height: 1.5; color: var(--text-hint, #94a3b8);
}
.counter-actions { margin-top: 24px; display: flex; gap: 16px; }
.start-btn, .end-btn {
  padding: 12px 32px; border: none; border-radius: var(--radius-lg); cursor: pointer;
  font-size: 16px; font-weight: 600;
}
.start-btn { background: var(--primary-color); color: white; }
.end-btn { background: var(--accent-color); color: white; }
</style>
