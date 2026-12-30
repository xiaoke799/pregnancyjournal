<template>
  <div class="pp-view">
    <!-- 没有孕期档案：区分「真没档案」与「档案没拉到（网络/服务异常）」，别把加载失败说成没建档 -->
    <StateBlock
      v-if="!pid && !loading && !pregnancyStore.loadError"
      state="empty"
      icon="baby"
      text="还没有孕期档案"
      hint="建一份孕期档案后，月子记录才有地方放"
    >
      <template #action>
        <router-link class="pp-empty-link" to="/settings">去设置里建一份档案 ›</router-link>
      </template>
    </StateBlock>
    <StateBlock
      v-else-if="!pid && !loading && pregnancyStore.loadError"
      state="error"
      icon="inbox"
      text="孕期档案没能加载出来"
      hint="网络或服务暂时不可用，请检查后重试"
    >
      <template #action>
        <button class="pp-link" type="button" @click="retryLoad">重新加载</button>
      </template>
    </StateBlock>
    <StateBlock v-else-if="loading && !summary" state="loading" text="正在读取月子数据…" />
    <StateBlock
      v-else-if="pageError && !summary"
      state="error"
      icon="inbox"
      text="月子数据没能加载出来"
      :hint="pageError"
    >
      <template #action>
        <button class="pp-link" type="button" @click="retryLoad">重新加载</button>
      </template>
    </StateBlock>

    <template v-else>
      <!-- 刷新失败但还留着上次的数据：顶部提示 + 重试，不把整页打成错误态 -->
      <div v-if="pageError" class="pp-page-error" role="alert">
        <span>{{ pageError }}</span>
        <button class="pp-link" type="button" @click="retryLoad">重试</button>
      </div>
      <!-- ================= 倒计时 ================= -->
      <section v-if="summary && summary.delivery_date" class="pp-hero">
        <div class="pp-hero-top">
          <div class="pp-day">
            产后第 <b>{{ summary.day_index }}</b> 天
          </div>
          <div v-if="summary.phase === 'confinement' && (summary.days_left ?? 0) > 0" class="pp-left">
            还有 {{ summary.days_left }} 天出月子
          </div>
          <div v-else-if="summary.phase === 'confinement'" class="pp-left is-done">今天满 42 天</div>
          <div v-else-if="summary.phase === 'before'" class="pp-left">还没到分娩日</div>
          <div v-else class="pp-left is-done">已满 42 天</div>
        </div>

        <div
          class="pp-bar"
          role="progressbar"
          :aria-valuenow="summary.progress_percent"
          aria-valuemin="0"
          aria-valuemax="100"
          aria-label="月子进度"
        >
          <div class="pp-bar-fill" :style="{ width: summary.progress_percent + '%' }"></div>
        </div>
        <div class="pp-bar-meta">
          <span>{{ summary.progress_percent }}%</span>
          <span>{{ summary.total_days }} 天</span>
        </div>

        <div class="pp-hero-foot">
          <span>{{ summary.delivery_date }} · {{ summary.delivery_type || '分娩' }}</span>
          <button
            class="pp-link"
            type="button"
            :aria-expanded="showProfileEdit"
            aria-controls="pp-profile-form"
            @click="toggleProfileEdit"
          >
            {{ showProfileEdit ? '收起' : '修改' }}
          </button>
        </div>
      </section>

      <!-- ================= 分娩信息（首次填写 / 修改） ================= -->
      <section
        v-if="showProfileEdit || (summary && !summary.delivery_date)"
        id="pp-profile-form"
        class="pp-card pp-setup"
      >
        <h3 class="pp-card-title">{{ summary && summary.delivery_date ? '修改分娩信息' : '先记下宝宝哪天出生' }}</h3>
        <p class="pp-card-sub">月子从分娩当天算第 1 天，满 42 天出月子。日期只影响倒计时，随时可改。</p>
        <div class="pp-field">
          <label class="pp-label" for="pp-delivery-date">分娩日期</label>
          <input
            id="pp-delivery-date"
            v-model="profileForm.delivery_date"
            class="pp-input"
            type="date"
            :max="summary?.today || today"
          />
        </div>
        <div class="pp-field">
          <span class="pp-label">分娩方式</span>
          <div class="pp-seg" role="group" aria-label="分娩方式">
            <button
              v-for="t in DELIVERY_TYPES"
              :key="t"
              type="button"
              class="pp-seg-btn"
              :class="{ active: profileForm.delivery_type === t }"
              :aria-pressed="profileForm.delivery_type === t"
              @click="profileForm.delivery_type = profileForm.delivery_type === t ? '' : t"
            >{{ t }}</button>
          </div>
        </div>
        <p v-if="profileError" class="pp-error" role="alert">{{ profileError }}</p>
        <button class="pp-primary-btn" type="button" :disabled="savingProfile" @click="saveProfile">
          {{ savingProfile ? '保存中…' : '保存' }}
        </button>
      </section>

      <!-- ================= 今日恢复记录 ================= -->
      <section v-if="summary && summary.delivery_date" class="pp-card" :aria-busy="recordLoading">
        <div class="pp-card-head">
          <h3 class="pp-card-title">{{ isToday ? '今天的恢复' : '补记 / 修改' }}</h3>
          <div class="pp-date-wrap">
            <input
              v-model="selectedDate"
              class="pp-date-input"
              type="date"
              :min="summary.delivery_date || undefined"
              :max="summary.today"
              aria-label="选择要记录的日期"
            />
            <button v-if="!isToday" class="pp-link" type="button" @click="selectedDate = summary.today">回到今天</button>
          </div>
        </div>

        <div v-if="weekTip" class="pp-week-tip">
          <strong>{{ weekTip.title }}</strong>
          <span>{{ weekTip.text }}</span>
        </div>

        <div v-if="recordLoading" class="pp-loading" role="status">读取中…</div>

        <fieldset class="pp-form-fields" :disabled="recordLoading || saving || deleting">
        <div class="pp-field">
          <span class="pp-label">恶露量</span>
          <div class="pp-seg" role="group" aria-label="恶露量">
            <button
              v-for="v in LOCHIA_AMOUNTS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.lochia_amount === v }"
              :aria-pressed="form.lochia_amount === v"
              @click="form.lochia_amount = form.lochia_amount === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-field">
          <span class="pp-label">恶露颜色</span>
          <div class="pp-seg pp-seg-wrap" role="group" aria-label="恶露颜色">
            <button
              v-for="v in LOCHIA_COLORS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.lochia_color === v }"
              :aria-pressed="form.lochia_color === v"
              @click="form.lochia_color = form.lochia_color === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-field">
          <div class="pp-label">
            <span>伤口疼痛</span>
            <span class="pp-value">{{ painTouched ? form.wound_pain + ' / 10' : '未记录' }}</span>
          </div>
          <label class="pp-pain-toggle">
            <input type="checkbox" :checked="painTouched" @change="onPainToggle" />
            <span>记录今天的疼痛评分（0 不痛 · 10 很痛）</span>
          </label>
          <template v-if="painTouched">
            <input
              id="pp-pain"
              v-model.number="form.wound_pain"
              class="pp-range"
              type="range"
              min="0"
              max="10"
              step="1"
              aria-label="伤口疼痛评分"
              :aria-valuetext="form.wound_pain + ' 分（0 不痛，10 很痛）'"
            />
            <div class="pp-range-marks"><span>不痛</span><span>很痛</span></div>
          </template>
        </div>

        <div class="pp-field">
          <span class="pp-label">乳房情况</span>
          <div class="pp-seg pp-seg-wrap" role="group" aria-label="乳房情况">
            <button
              v-for="v in BREAST_CONDITIONS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.breast_condition === v }"
              :aria-pressed="form.breast_condition === v"
              @click="form.breast_condition = form.breast_condition === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-grid">
          <div class="pp-field">
            <label class="pp-label" for="pp-temp">体温（{{ tempUnitLabel }}）</label>
            <input v-if="unitPrefs.temp === 'c'" id="pp-temp" v-model="tempDisplay" class="pp-input" type="number" inputmode="decimal" min="30" max="45" step="0.1" placeholder="36.5" />
            <input v-else id="pp-temp" v-model="tempDisplay" class="pp-input" type="number" inputmode="decimal" :min="tempMin" :max="tempMax" :step="0.1" :placeholder="tempPlaceholder" />
          </div>
          <div class="pp-field">
            <label class="pp-label" for="pp-weight">体重（{{ weightUnitLabel }}）</label>
            <input v-if="unitPrefs.weight === 'kg'" id="pp-weight" v-model="weightDisplayVal" class="pp-input" type="number" inputmode="decimal" min="20" max="300" step="0.1" placeholder="如 60.5" />
            <input v-else id="pp-weight" v-model="weightDisplayVal" class="pp-input" type="number" inputmode="decimal" :min="weightMin" :max="weightMax" :step="weightStep" :placeholder="weightPlaceholder" />
          </div>
          <div class="pp-field">
            <label class="pp-label" for="pp-sleep">睡眠（小时）</label>
            <input id="pp-sleep" v-model="form.sleep_hours" class="pp-input" type="number" inputmode="decimal" min="0" max="24" step="0.5" placeholder="如 7" />
          </div>
        </div>

        <div class="pp-field">
          <div class="pp-label">
            <span>心情</span>
            <span class="pp-value">{{ selectedMoodLabel || '未选' }}</span>
          </div>
          <div class="pp-moods" role="group" aria-label="今天的心情">
            <button
              v-for="m in MOOD_OPTIONS"
              :key="m.value"
              type="button"
              class="pp-mood-btn"
              :class="{ active: form.mood === m.value }"
              :title="m.label"
              :aria-label="m.label"
              :aria-pressed="form.mood === m.value"
              @click="form.mood = form.mood === m.value ? 0 : m.value"
            >{{ m.emoji }}</button>
          </div>
        </div>

        <div class="pp-field">
          <label class="pp-label" for="pp-note">
            <span>备注</span>
            <span class="pp-value">{{ form.note.length }}/500</span>
          </label>
          <textarea
            id="pp-note"
            v-model="form.note"
            class="pp-textarea"
            rows="3"
            maxlength="500"
            placeholder="今天身体感觉、喂奶情况、需要家人帮忙的事…"
          ></textarea>
        </div>
        </fieldset>

        <p v-if="formError" class="pp-error" role="alert">{{ formError }}</p>
        <div class="pp-save-row">
          <button
            v-if="currentRecord"
            class="pp-delete-btn"
            type="button"
            :disabled="saving || deleting || recordLoading"
            @click="removeCurrent"
          >{{ deleting ? '删除中…' : (confirmingDelete ? '再点一次确认删除' : '删除这天的记录') }}</button>
          <span class="pp-saved" v-if="savedTip" role="status">{{ savedTip }}</span>
          <button class="pp-primary-btn" type="button" :disabled="saving || deleting || recordLoading" @click="saveToday">
            {{ saving ? '保存中…' : (currentRecord ? (isToday ? '更新今天的记录' : '保存这天的记录') : (isToday ? '保存今天的记录' : '补记这天的记录')) }}
          </button>
        </div>
      </section>

      <!-- ================= 最近记录 ================= -->
      <section v-if="summary && summary.recent.length" class="pp-card">
        <h3 class="pp-card-title">最近 7 条 · 点一条可补改</h3>
        <ul class="pp-list">
          <li
            v-for="r in recentRows"
            :key="r.id"
            class="pp-row"
            :class="{ 'is-active': r.record_date === selectedDate }"
            role="button"
            tabindex="0"
            :aria-current="r.record_date === selectedDate ? 'date' : undefined"
            :aria-label="'查看 ' + r.record_date + ' 第 ' + r.dayIndex + ' 天的记录'"
            @click="selectedDate = r.record_date"
            @keydown.enter.prevent="selectedDate = r.record_date"
            @keydown.space.prevent="selectedDate = r.record_date"
          >
            <div class="pp-row-head">
              <span class="pp-row-date">{{ r.record_date }}</span>
              <span class="pp-row-day">第 {{ r.dayIndex }} 天</span>
            </div>
            <div class="pp-chips">
              <span v-for="(c, i) in r.chips" :key="i" class="pp-chip">{{ c }}</span>
              <span v-if="!r.chips.length" class="pp-chip is-empty">只写了备注</span>
            </div>
            <div v-if="r.note" class="pp-row-note">{{ r.note }}</div>
          </li>
        </ul>
      </section>
      <section v-else-if="summary && summary.delivery_date" class="pp-card">
        <h3 class="pp-card-title">最近记录</h3>
        <p class="pp-empty-hint">还没有月子记录，记下第一条后会出现在这里。</p>
      </section>

      <!-- ================= 提示 ================= -->
      <section class="pp-tips">
        <h4>月子里要留意的信号</h4>
        <ul>
          <li>产后 42 天左右做复查，妈妈和宝宝都要去；出院后 1 周内社区医生通常会上门做产后访视。</li>
          <li>恶露 1 小时湿透一片产褥垫、有大血块或有臭味，或体温 ≥ 38℃，别等，及时就医。</li>
          <li>一侧小腿或大腿肿胀、疼痛、发红发热，或突发胸痛、胸闷、呼吸困难，请立即去急诊，别揉按腿 —— 可能是产后血栓。</li>
          <li>情绪持续低落超过两周、对什么都提不起兴趣，或出现伤害自己的念头，请告诉家人并尽快就医 —— 这不是矫情。</li>
        </ul>
        <router-link class="pp-tips-link" to="/checklist">月子清单还没备齐？去看看 ›</router-link>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import dayjs from 'dayjs'
import { useMessage } from 'naive-ui'
import { postpartumApi, type PostpartumRecord, type PostpartumSummary } from '@/api/postpartum'
import { usePregnancyStore } from '@/stores/pregnancy'
import { MOOD_OPTIONS, getMoodEmoji, getMoodLabel } from '@/utils/format'
import { postpartumDayIndex } from '@/utils/postpartum'
import {
  loadUnitPrefs, toDisplayTemp, fromDisplayTemp, toInputTemp, toDisplayWeight, fromDisplayWeight, toInputWeight,
  formatTempDisplay, formatWeightDisplay, unitLabel as unitLabelOf,
} from '@/utils/units'
import { formatRecordNumber, recordPrecision } from '@/utils/record-precision'
import { postpartumWeekTip } from '@/data/postpartum-tips'
import StateBlock from '@/components/common/StateBlock.vue'

const pregnancyStore = usePregnancyStore()
const message = useMessage()

const pid = computed(() => pregnancyStore.currentPregnancy?.id || '')
const loading = ref(true)
const summary = ref<PostpartumSummary | null>(null)
/** 页面级错误（概览拉取失败）；与分娩信息 / 当日记录的表单错误分开，避免互相顶掉 */
const pageError = ref('')
const profileError = ref('')
const formError = ref('')
const savedTip = ref('')
const saving = ref(false)
const deleting = ref(false)
const savingProfile = ref(false)
const showProfileEdit = ref(false)

/** 正在编辑哪一天：默认今天，可以往前补记（分娩前/未来由后端再拦一道） */
const selectedDate = ref('')
/** 选中日期已有的记录（null = 这天还没记） */
const currentRecord = ref<PostpartumRecord | null>(null)
const recordLoading = ref(false)
const confirmingDelete = ref(false)
/** 疼痛滑块默认 0 分：没勾「记录疼痛」时不写入 0，避免每条记录都凭空多出「疼痛 0/10」 */
const painTouched = ref(false)

/** 初始挂载完成前不让档案 watch 抢跑（否则首次拉档案会触发两次 load） */
let ready = false
/** 读单日记录的请求序号：切换日期/档案时旧回包不许回填到新日期 */
let recordSeq = 0

const isToday = computed(() => !!summary.value && selectedDate.value === summary.value.today)

const LOCHIA_AMOUNTS = ['少', '中', '多']
const LOCHIA_COLORS = ['鲜红', '暗红', '褐色', '淡黄', '白色']
const BREAST_CONDITIONS = ['正常', '胀痛', '皲裂', '红肿']
const DELIVERY_TYPES = ['顺产', '剖宫产', '其他']

const today = dayjs().format('YYYY-MM-DD')

const profileForm = reactive({
  delivery_date: '',
  delivery_type: '',
})

/** 表单里的数字先用字符串接：原生 number 输入框清空时给的是 ''，
 *  直接绑 number|null 会在清空瞬间变成类型不符的值（CS-08 同类坑）。 */
const form = reactive({
  lochia_amount: '',
  lochia_color: '',
  wound_pain: 0,
  breast_condition: '',
  body_temperature: '',
  weight: '',
  sleep_hours: '',
  mood: 0,
  note: '',
})

const selectedMoodLabel = computed(() => getMoodLabel(form.mood))

// P3-74：产后 42 天的体温 / 体重同样按本机单位偏好展示与录入，库内仍存规范 ℃ / kg
const unitPrefs = loadUnitPrefs()
const tempUnitLabel = computed(() => unitLabelOf('temp', unitPrefs))
const weightUnitLabel = computed(() => unitLabelOf('weight', unitPrefs))
const tempDisplay = computed<string>({
  get: () => {
    const n = numOrNull(form.body_temperature)
    // 编辑回显保留原值精度（只换算单位），不按展示小数位偏好取舍
    const v = toInputTemp(n, unitPrefs.temp)
    return v == null ? '' : String(v)
  },
  set: (s: string) => {
    const n = numOrNull(s)
    const c = fromDisplayTemp(n, unitPrefs.temp)
    form.body_temperature = c == null ? '' : String(c)
  },
})
const weightDisplayVal = computed<string>({
  get: () => {
    const n = numOrNull(form.weight)
    const v = toInputWeight(n, unitPrefs.weight)
    return v == null ? '' : String(v)
  },
  set: (s: string) => {
    const n = numOrNull(s)
    const kg = fromDisplayWeight(n, unitPrefs.weight)
    form.weight = kg == null ? '' : String(kg)
  },
})
const tempMin = computed(() => toDisplayTemp(30, unitPrefs.temp) ?? 30)
const tempMax = computed(() => toDisplayTemp(45, unitPrefs.temp) ?? 45)
const tempPlaceholder = computed(() => String(toDisplayTemp(36.5, unitPrefs.temp) ?? 36.5))
const weightMin = computed(() => toDisplayWeight(20, unitPrefs.weight) ?? 20)
const weightMax = computed(() => toDisplayWeight(300, unitPrefs.weight) ?? 300)
const weightStep = computed(() => (unitPrefs.weight === 'jin' ? 0.2 : 0.1))
const weightPlaceholder = computed(() => `如 ${toDisplayWeight(60.5, unitPrefs.weight) ?? 60.5}`)

/** 按选中日期的产后天数给出分周提示；文案在 data/postpartum-tips.ts（首页共用）。
 *  第三个参数传后端 today：日期缺失/清空时也不拿浏览器日期去猜。 */
const weekTip = computed(() => {
  const idx = postpartumDayIndex(summary.value?.delivery_date, selectedDate.value, summary.value?.today)
  return postpartumWeekTip(idx)
})

const recentRows = computed(() =>
  (summary.value?.recent || []).map((r) => ({
    ...r,
    dayIndex: dayIndexOf(r.record_date),
    chips: chipsOf(r),
  })),
)

function isValidRecordDate(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false
  if (summary.value?.today && d > summary.value.today) return false
  if (summary.value?.delivery_date && d < summary.value.delivery_date) return false
  return true
}

function numOrNull(s: string): number | null {
  const t = String(s).trim()
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

function str(v: string): string | null {
  const t = String(v || '').trim()
  return t ? t : null
}

/** 与后端 routes/postpartum.js 的 checkField 同口径的前置校验：明显越界不发请求，省得等一次失败往返 */
function validateRecordInput(): string {
  const t = String(form.body_temperature).trim()
  if (t !== '') {
    const n = Number(t)
    if (!Number.isFinite(n) || n < 30 || n > 45) return '体温应在 30–45 ℃ 之间'
  }
  const w = String(form.weight).trim()
  if (w !== '') {
    const n = Number(w)
    if (!Number.isFinite(n) || n < 20 || n > 300) return '体重应在 20–300 kg 之间'
  }
  const s = String(form.sleep_hours).trim()
  if (s !== '') {
    const n = Number(s)
    if (!Number.isFinite(n) || n < 0 || n > 24) return '睡眠时长应在 0–24 小时之间'
  }
  if (painTouched.value) {
    const p = Number(form.wound_pain)
    if (!Number.isInteger(p) || p < 0 || p > 10) return '伤口疼痛应为 0–10 的整数'
  }
  if (form.note.trim().length > 500) return '备注最多 500 字'
  return ''
}

function applyRecord(r: PostpartumRecord | null | undefined) {
  form.lochia_amount = r?.lochia_amount || ''
  form.lochia_color = r?.lochia_color || ''
  form.wound_pain = r?.wound_pain ?? 0
  form.breast_condition = r?.breast_condition || ''
  form.body_temperature = r?.body_temperature === null || r?.body_temperature === undefined ? '' : String(r.body_temperature)
  form.weight = r?.weight === null || r?.weight === undefined ? '' : String(r.weight)
  form.sleep_hours = r?.sleep_hours === null || r?.sleep_hours === undefined ? '' : String(r.sleep_hours)
  form.mood = r?.mood ?? 0
  form.note = r?.note || ''
  painTouched.value = r?.wound_pain !== null && r?.wound_pain !== undefined
}

function onPainToggle(e: Event) {
  painTouched.value = !!(e.target as HTMLInputElement).checked
}

/** 切档案/重试/清态：概览、选中日期、表单、各类提示一起清，别把上一份档案的月子数据留在页面上 */
function resetPageState() {
  summary.value = null
  pageError.value = ''
  profileError.value = ''
  formError.value = ''
  savedTip.value = ''
  showProfileEdit.value = false
  confirmingDelete.value = false
  recordLoading.value = false
  currentRecord.value = null
  selectedDate.value = ''
  recordSeq++
  applyRecord(null)
}

/** opts.skipRecord：调用方已知日期已切走、由 selectedDate 的 watch 负责读单日，避免重复请求 */
async function load(opts?: { skipRecord?: boolean }) {
  const id = pid.value
  if (!id) {
    loading.value = false
    return
  }
  loading.value = true
  pageError.value = ''
  try {
    const res = await postpartumApi.summary(id)
    if (pid.value !== id) return
    if (res.code === 0 && res.data) {
      summary.value = res.data
      profileForm.delivery_date = res.data.delivery_date || ''
      profileForm.delivery_type = res.data.delivery_type || ''
      // 选中日期缺失/越界（早于分娩、晚于今天）时回到今天，避免表单指向一个写不进去的日子。
      // 日期真的变了就交给 watch 去读那天的记录 —— 这里再读一次会白发一个重复请求。
      const prev = selectedDate.value
      const d = selectedDate.value
      if (!d || d > res.data.today || (res.data.delivery_date && d < res.data.delivery_date)) {
        selectedDate.value = res.data.today
      }
      if (!opts?.skipRecord && selectedDate.value === prev) await loadRecord(selectedDate.value)
    } else {
      summary.value = null
      pageError.value = res.message || '月子数据加载失败'
    }
  } catch (e: any) {
    if (pid.value !== id) return
    summary.value = null
    pageError.value = e?.message || '月子数据加载失败'
  } finally {
    if (pid.value === id) loading.value = false
  }
}

/** 读某一天的记录并回填表单；没记过就清空表单（补记入口）。带请求序号，旧回包不覆盖新日期。 */
async function loadRecord(date: string) {
  const id = pid.value
  if (!id || !date) return
  const seq = ++recordSeq
  recordLoading.value = true
  formError.value = ''
  try {
    const res = await postpartumApi.getRecord(date, id)
    if (seq !== recordSeq || pid.value !== id) return
    if (res.code === 0) {
      currentRecord.value = res.data || null
      applyRecord(res.data)
    } else {
      formError.value = res.message || '读取记录失败'
    }
  } catch (e: any) {
    if (seq !== recordSeq || pid.value !== id) return
    formError.value = e?.message || '读取记录失败'
  } finally {
    if (seq === recordSeq) recordLoading.value = false
  }
}

/** 切换日期：清掉上一天的提示、删除确认与旧表单，再读回那天的数据；清空/越界日期打回今天 */
watch(selectedDate, async (raw) => {
  savedTip.value = ''
  confirmingDelete.value = false
  formError.value = ''
  if (!summary.value || !summary.value.delivery_date) return
  const d = String(raw || '')
  if (!isValidRecordDate(d)) {
    message.warning('记录日期需要在分娩日到今天之间')
    const fallback = summary.value.today || ''
    if (fallback && d !== fallback) selectedDate.value = fallback
    return
  }
  // 旧日期的记录与表单先清掉：避免「新日期还没读完就点了删除/保存」把上一天的数据写进新日期
  currentRecord.value = null
  applyRecord(null)
  await loadRecord(d)
})

function toggleProfileEdit() {
  showProfileEdit.value = !showProfileEdit.value
  profileError.value = ''
  if (showProfileEdit.value && summary.value) {
    profileForm.delivery_date = summary.value.delivery_date || ''
    profileForm.delivery_type = summary.value.delivery_type || ''
  }
}

async function saveProfile() {
  if (!pid.value || savingProfile.value) return
  profileError.value = ''
  if (!profileForm.delivery_date) {
    profileError.value = '请选择分娩日期'
    return
  }
  if (profileForm.delivery_date > (summary.value?.today || today)) {
    profileError.value = '分娩日期不能晚于今天'
    return
  }
  savingProfile.value = true
  try {
    const res = await postpartumApi.saveProfile({
      pregnancy_id: pid.value,
      delivery_date: profileForm.delivery_date,
      delivery_type: profileForm.delivery_type || null,
    })
    if (res.code === 0) {
      showProfileEdit.value = false
      // 同步 store 里的分娩字段：不再为刷新档案多打一次网络请求（那一步失败会把 currentPregnancy 清空，
      // 页面会从「保存成功」直接翻成「还没有孕期档案」）。倒计时/今日记录仍由 load() 重新拉后端算。
      if (pregnancyStore.currentPregnancy && res.data) {
        pregnancyStore.currentPregnancy.delivery_date = res.data.delivery_date || null
        pregnancyStore.currentPregnancy.delivery_type = res.data.delivery_type || null
      }
      await load()
    } else {
      profileError.value = res.message || '保存失败'
    }
  } catch (e: any) {
    profileError.value = e?.message || '保存失败'
  } finally {
    savingProfile.value = false
  }
}

async function saveToday() {
  if (!pid.value || !summary.value || !summary.value.delivery_date) return
  if (saving.value || deleting.value || recordLoading.value) return
  const date = selectedDate.value
  if (!isValidRecordDate(date)) {
    formError.value = '记录日期需要在分娩日到今天之间'
    return
  }
  const invalid = validateRecordInput()
  if (invalid) {
    formError.value = invalid
    return
  }
  const id = pid.value
  saving.value = true
  formError.value = ''
  savedTip.value = ''
  confirmingDelete.value = false
  try {
    const res = await postpartumApi.saveRecord(date, {
      pregnancy_id: id,
      lochia_amount: str(form.lochia_amount),
      lochia_color: str(form.lochia_color),
      wound_pain: painTouched.value ? form.wound_pain : null,
      breast_condition: str(form.breast_condition),
      body_temperature: numOrNull(form.body_temperature),
      weight: numOrNull(form.weight),
      sleep_hours: numOrNull(form.sleep_hours),
      mood: form.mood || null,
      note: str(form.note),
    })
    if (res.code === 0) {
      savedTip.value = `已保存 ${date} · ${dayjs().format('HH:mm')}`
      // load() 会重新拉 summary（最近 7 条/今日记录）并在日期未变时回读当前选中日，不再额外 loadRecord 一次
      await load()
    } else {
      formError.value = res.message || '保存失败'
    }
  } catch (e: any) {
    formError.value = e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 删除选中日期的记录：点第一次只变成「确认删除」，第二次才真删（防手滑）。 */
async function removeCurrent() {
  if (!pid.value || !selectedDate.value || !currentRecord.value) return
  if (recordLoading.value || saving.value || deleting.value) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  const date = selectedDate.value
  const id = pid.value
  deleting.value = true
  formError.value = ''
  try {
    const res = await postpartumApi.removeRecord(date, id)
    if (res.code === 0) {
      confirmingDelete.value = false
      message.success(`已删除 ${date} 的记录`)
      // 删完停在一个空白的历史日期上会让人以为「没删掉」；回到今天更有交付感
      const todayStr = summary.value?.today || ''
      if (todayStr && selectedDate.value !== todayStr) {
        selectedDate.value = todayStr
        await load({ skipRecord: true })
      } else {
        applyRecord(null)
        currentRecord.value = null
        await load()
      }
    } else {
      formError.value = res.message || '删除失败'
    }
  } catch (e: any) {
    formError.value = e?.message || '删除失败'
  } finally {
    deleting.value = false
  }
}

/** 某条记录是产后第几天（分娩当天 = 1）。口径见 utils/postpartum.ts。 */
function dayIndexOf(dateStr: string): number | string {
  return postpartumDayIndex(summary.value?.delivery_date, dateStr, summary.value?.today) ?? '—'
}

function chipsOf(r: PostpartumRecord): string[] {
  const arr: string[] = []
  if (r.lochia_amount) arr.push(`恶露 ${r.lochia_amount}`)
  if (r.lochia_color) arr.push(r.lochia_color)
  if (r.breast_condition) arr.push(`乳房 ${r.breast_condition}`)
  if (r.wound_pain !== null && r.wound_pain !== undefined) arr.push(`疼痛 ${r.wound_pain}/10`)
  if (r.body_temperature !== null && r.body_temperature !== undefined) arr.push(formatTempDisplay(r.body_temperature, unitPrefs.temp, recordPrecision.value))
  if (r.weight !== null && r.weight !== undefined) arr.push(formatWeightDisplay(r.weight, unitPrefs.weight, recordPrecision.value))
  if (r.sleep_hours !== null && r.sleep_hours !== undefined) arr.push(`睡 ${formatRecordNumber(r.sleep_hours) || r.sleep_hours}h`)
  if (r.mood) arr.push(getMoodEmoji(r.mood))
  return arr
}

/** 档案没拉到 / 概览拉取失败时的重试入口：先补拉档案再拉概览 */
async function retryLoad() {
  pageError.value = ''
  loading.value = true
  const had = !!pregnancyStore.currentPregnancy
  if (!had) await pregnancyStore.fetchActivePregnancy()
  if (!pregnancyStore.currentPregnancy) {
    loading.value = false
    return
  }
  // 初始挂载之后，空 → 有档案的变化由下面的 watch 负责 reset + load，这里不重复打请求
  if (!had && ready) return
  await load()
}

/** 切换当前孕期档案：先清旧档案的月子数据再重载，别把 A 的倒计时/记录挂到 B 上 */
watch(
  () => pregnancyStore.currentPregnancy?.id,
  async (n, o) => {
    if (!ready || n === o) return
    resetPageState()
    if (n) await load()
    else loading.value = false
  },
)

onMounted(async () => {
  if (!pregnancyStore.currentPregnancy) {
    await pregnancyStore.fetchActivePregnancy()
  }
  await load()
  ready = true
})
</script>

<style scoped>
.pp-view {
  max-width: 720px;
  margin: 0 auto;
  padding: 16px 16px 96px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* ===== 空态 / 页面级错误 ===== */
.pp-empty-link { color: var(--primary-color); text-decoration: none; font-weight: 600; padding: 4px 8px; border-radius: 8px; }
.pp-page-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--error-color);
  border-radius: 12px;
  background: var(--bg-card);
  color: var(--error-color);
  font-size: 13px;
}

/* ===== 倒计时 ===== */
.pp-hero {
  background: var(--gradient-soft);
  border: 1px solid var(--primary-100);
  border-radius: var(--radius-lg, 18px);
  padding: 18px 18px 14px;
}
.pp-hero-top {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.pp-day { font-size: 15px; color: var(--text-secondary); }
.pp-day b { font-size: 30px; color: var(--primary-color); line-height: 1; }
.pp-left { font-size: 13px; color: var(--text-hint); }
.pp-left.is-done { color: var(--accent-mint); font-weight: 600; }

.pp-bar {
  height: 8px;
  border-radius: 999px;
  background: var(--primary-100);
  margin-top: 14px;
  overflow: hidden;
}
.pp-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--gradient-primary);
  transition: width 0.4s var(--ease-out-quart, ease);
}
.pp-bar-meta {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-hint);
  margin-top: 6px;
}
.pp-hero-foot {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-top: 10px;
  font-size: 12px;
  color: var(--text-secondary);
}

/* ===== 卡片 ===== */
.pp-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color-soft);
  border-radius: var(--radius-lg, 18px);
  padding: 16px;
}
.pp-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 8px;
}
.pp-card-title { margin: 0; font-size: 15px; color: var(--text-color); }
.pp-card-sub { margin: 6px 0 12px; font-size: 12px; line-height: 1.6; color: var(--text-secondary); }

/* 日期切换（补记）：原生 date 输入，避免 naive-ui 的 formatted-value 空值坑 */
.pp-date-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.pp-date-input {
  border: 1px solid var(--border-color-strong);
  border-radius: 8px;
  background: var(--bg-color);
  color: var(--text-color);
  font-size: 12px;
  padding: 5px 8px;
  font-family: inherit;
  /* 原生 date 输入自带约 20 字符的固有宽度，不压 min-width 会在 420px 屏把整页撑横 */
  min-width: 0;
  max-width: 150px;
}
.pp-date-input:focus { outline: 2px solid var(--focus-ring-color); border-color: var(--primary-color); }

.pp-week-tip {
  display: flex;
  flex-direction: column;
  gap: 3px;
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--bg-tint-blue);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary);
}
.pp-week-tip strong { color: var(--text-color); font-size: 12px; }

.pp-loading { margin-top: 10px; font-size: 12px; color: var(--text-hint); }

/* 表单字段组：只用来在「读旧记录 / 保存 / 删除」途中整组禁用，去掉 fieldset 默认边框与内边距 */
.pp-form-fields { border: 0; margin: 0; padding: 0; min-width: 0; }
.pp-pain-toggle {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  cursor: pointer;
}
.pp-pain-toggle input { accent-color: var(--primary-color); width: 16px; height: 16px; }
.pp-seg-btn:disabled,
.pp-mood-btn:disabled,
.pp-input:disabled,
.pp-textarea:disabled,
.pp-range:disabled,
.pp-pain-toggle input:disabled { opacity: 0.6; cursor: not-allowed; }

/* ===== 表单 ===== */
.pp-field { margin-top: 14px; }
.pp-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  color: var(--text-secondary);
  margin-bottom: 8px;
}
.pp-value { color: var(--primary-color); font-weight: 600; }

.pp-seg { display: flex; gap: 8px; }
.pp-seg-wrap { flex-wrap: wrap; }
.pp-seg-btn {
  flex: 1;
  min-width: 56px;
  padding: 8px 10px;
  border-radius: 10px;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-color);
  color: var(--text-secondary);
  font-size: 13px;
  cursor: pointer;
  transition: all var(--transition-fast, 0.15s);
}
.pp-seg-btn.active {
  background: var(--primary-50);
  border-color: var(--primary-color);
  color: var(--primary-color);
  font-weight: 600;
}

.pp-input,
.pp-textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid var(--border-color-strong);
  border-radius: 10px;
  background: var(--bg-color);
  color: var(--text-color);
  padding: 9px 11px;
  font-size: 14px;
  font-family: inherit;
}
.pp-input:focus,
.pp-textarea:focus {
  outline: 2px solid var(--focus-ring-color);
  border-color: var(--primary-color);
}
.pp-textarea { resize: vertical; }

.pp-grid {
  display: grid;
  /* minmax(0,1fr)：input 的固有宽度（约 20 字符）会把 1fr 撑到装不下，420px 屏整页横滚 */
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.pp-grid > * { min-width: 0; }

.pp-range { width: 100%; accent-color: var(--primary-color); }
.pp-range-marks {
  display: flex;
  justify-content: space-between;
  font-size: 11px;
  color: var(--text-hint);
  margin-top: 2px;
}

.pp-moods { display: flex; gap: 8px; }
.pp-mood-btn {
  flex: 1;
  font-size: 22px;
  line-height: 1;
  padding: 8px 0;
  border-radius: 10px;
  border: 1px solid var(--border-color-strong);
  background: var(--bg-color);
  cursor: pointer;
}
.pp-mood-btn.active {
  border-color: var(--primary-color);
  background: var(--primary-50);
}

.pp-error { color: var(--error-color); font-size: 13px; margin: 10px 0 0; }

.pp-save-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 16px;
}
.pp-saved { font-size: 12px; color: var(--accent-mint); }

.pp-primary-btn {
  border: none;
  border-radius: 12px;
  padding: 11px 18px;
  background: var(--gradient-primary);
  color: var(--text-inverse, #fff);
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.pp-primary-btn:disabled { opacity: 0.6; cursor: default; }
.pp-setup .pp-primary-btn { width: 100%; margin-top: 16px; }

/* 删除：两段式确认，不用浏览器 confirm（应用内交互一致） */
.pp-delete-btn {
  margin-right: auto;
  border: none;
  background: none;
  color: var(--text-hint);
  font-size: 12px;
  cursor: pointer;
  padding: 4px 0;
}
.pp-delete-btn:hover { color: var(--error-color); }
.pp-delete-btn:disabled { opacity: 0.5; cursor: default; color: var(--text-hint); }

.pp-link {
  border: none;
  background: none;
  color: var(--primary-color);
  font-size: 12px;
  cursor: pointer;
  padding: 4px;
}

/* ===== 历史 ===== */
.pp-list { list-style: none; margin: 10px 0 0; padding: 0; }
.pp-row {
  padding: 10px 0;
  border-top: 1px dashed var(--divider-color);
  cursor: pointer;
}
.pp-row:first-child { border-top: none; }
.pp-row.is-active {
  margin: 0 -10px;
  padding-left: 10px;
  padding-right: 10px;
  border-radius: 10px;
  background: var(--bg-tint-pink);
}
.pp-row-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
}
.pp-row-date { font-size: 13px; font-weight: 600; color: var(--text-color); }
.pp-row-day { font-size: 11px; color: var(--text-hint); }
.pp-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.pp-chip {
  font-size: 11px;
  padding: 3px 8px;
  border-radius: 999px;
  background: var(--bg-tint-pink);
  color: var(--primary-color);
}
.pp-chip.is-empty { background: var(--bg-color-2); color: var(--text-hint); }
.pp-row-note {
  margin-top: 6px;
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  white-space: pre-wrap;
}
.pp-empty-hint { margin: 8px 0 0; font-size: 12px; color: var(--text-hint); }

/* 键盘焦点环：原生按钮/日期/历史行都要看得见焦点 */
.pp-link:focus-visible,
.pp-empty-link:focus-visible,
.pp-primary-btn:focus-visible,
.pp-delete-btn:focus-visible,
.pp-seg-btn:focus-visible,
.pp-mood-btn:focus-visible,
.pp-row:focus-visible {
  outline: 2px solid var(--focus-ring-color);
  outline-offset: 2px;
}

/* ===== 提示 ===== */
.pp-tips {
  background: var(--bg-tint-cream);
  border-radius: var(--radius-lg, 18px);
  padding: 14px 16px;
  font-size: 12px;
  color: var(--text-secondary);
}
.pp-tips h4 { margin: 0 0 8px; font-size: 13px; color: var(--text-color); }
.pp-tips ul { margin: 0; padding-left: 18px; }
.pp-tips li { margin: 5px 0; line-height: 1.6; }
.pp-tips-link {
  display: inline-block;
  margin-top: 10px;
  color: var(--primary-color);
  text-decoration: none;
  font-weight: 600;
}

@media (max-width: 359px) {
  /* 只在很窄的机器上退到两列：390/420 上三列仍放得下 36.7 这种 4 字符数字 */
  .pp-grid { grid-template-columns: repeat(2, 1fr); }
  .pp-day b { font-size: 26px; }
}
</style>