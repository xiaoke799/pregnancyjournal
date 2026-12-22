<template>
  <div class="pp-view">
    <!-- 没有孕期档案：月子页没有可依附的档案，直接指路设置页 -->
    <div v-if="!pid && !loading" class="pp-empty">
      <div class="pp-empty-icon">🌙</div>
      <p>还没有孕期档案，月子记录暂时无处可放。</p>
      <router-link class="pp-empty-link" to="/settings">去设置里建一份档案 ›</router-link>
    </div>

    <template v-else>
      <!-- ================= 倒计时 ================= -->
      <section v-if="summary && summary.delivery_date" class="pp-hero">
        <div class="pp-hero-top">
          <div class="pp-day">
            产后第 <b>{{ summary.day_index }}</b> 天
          </div>
          <div class="pp-left" v-if="summary.phase === 'confinement'">
            还有 {{ summary.days_left }} 天出月子
          </div>
          <div class="pp-left is-done" v-else>已满 42 天</div>
        </div>

        <div class="pp-bar">
          <div class="pp-bar-fill" :style="{ width: summary.progress_percent + '%' }"></div>
        </div>
        <div class="pp-bar-meta">
          <span>{{ summary.progress_percent }}%</span>
          <span>{{ summary.total_days }} 天</span>
        </div>

        <div class="pp-hero-foot">
          <span>{{ summary.delivery_date }} · {{ summary.delivery_type || '分娩' }}</span>
          <button class="pp-link" type="button" @click="toggleProfileEdit">
            {{ showProfileEdit ? '收起' : '修改' }}
          </button>
        </div>
      </section>

      <!-- ================= 分娩信息（首次填写 / 修改） ================= -->
      <section v-if="showProfileEdit || (summary && !summary.delivery_date)" class="pp-card pp-setup">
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
          <label class="pp-label">分娩方式</label>
          <div class="pp-seg">
            <button
              v-for="t in DELIVERY_TYPES"
              :key="t"
              type="button"
              class="pp-seg-btn"
              :class="{ active: profileForm.delivery_type === t }"
              @click="profileForm.delivery_type = profileForm.delivery_type === t ? '' : t"
            >{{ t }}</button>
          </div>
        </div>
        <p v-if="error" class="pp-error">{{ error }}</p>
        <button class="pp-primary-btn" type="button" :disabled="savingProfile" @click="saveProfile">
          {{ savingProfile ? '保存中…' : '保存' }}
        </button>
      </section>

      <!-- ================= 今日恢复记录 ================= -->
      <section v-if="summary && summary.delivery_date" class="pp-card">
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

        <div v-if="recordLoading" class="pp-loading">读取中…</div>

        <div class="pp-field">
          <label class="pp-label">恶露量</label>
          <div class="pp-seg">
            <button
              v-for="v in LOCHIA_AMOUNTS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.lochia_amount === v }"
              @click="form.lochia_amount = form.lochia_amount === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-field">
          <label class="pp-label">恶露颜色</label>
          <div class="pp-seg pp-seg-wrap">
            <button
              v-for="v in LOCHIA_COLORS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.lochia_color === v }"
              @click="form.lochia_color = form.lochia_color === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-field">
          <label class="pp-label" for="pp-pain">
            伤口疼痛
            <span class="pp-value">{{ form.wound_pain }} / 10</span>
          </label>
          <input
            id="pp-pain"
            v-model.number="form.wound_pain"
            class="pp-range"
            type="range"
            min="0"
            max="10"
            step="1"
          />
          <div class="pp-range-marks"><span>不痛</span><span>很痛</span></div>
        </div>

        <div class="pp-field">
          <label class="pp-label">乳房情况</label>
          <div class="pp-seg pp-seg-wrap">
            <button
              v-for="v in BREAST_CONDITIONS"
              :key="v"
              type="button"
              class="pp-seg-btn"
              :class="{ active: form.breast_condition === v }"
              @click="form.breast_condition = form.breast_condition === v ? '' : v"
            >{{ v }}</button>
          </div>
        </div>

        <div class="pp-grid">
          <div class="pp-field">
            <label class="pp-label" for="pp-temp">体温（℃）</label>
            <input id="pp-temp" v-model="form.body_temperature" class="pp-input" type="number" inputmode="decimal" step="0.1" placeholder="36.5" />
          </div>
          <div class="pp-field">
            <label class="pp-label" for="pp-weight">体重（kg）</label>
            <input id="pp-weight" v-model="form.weight" class="pp-input" type="number" inputmode="decimal" step="0.1" placeholder="—" />
          </div>
          <div class="pp-field">
            <label class="pp-label" for="pp-sleep">睡眠（小时）</label>
            <input id="pp-sleep" v-model="form.sleep_hours" class="pp-input" type="number" inputmode="decimal" step="0.5" placeholder="—" />
          </div>
        </div>

        <div class="pp-field">
          <label class="pp-label">心情</label>
          <div class="pp-moods">
            <button
              v-for="m in MOOD_OPTIONS"
              :key="m.value"
              type="button"
              class="pp-mood-btn"
              :class="{ active: form.mood === m.value }"
              :title="m.label"
              @click="form.mood = form.mood === m.value ? 0 : m.value"
            >{{ m.emoji }}</button>
          </div>
        </div>

        <div class="pp-field">
          <label class="pp-label" for="pp-note">备注</label>
          <textarea
            id="pp-note"
            v-model="form.note"
            class="pp-textarea"
            rows="3"
            maxlength="500"
            placeholder="今天身体感觉、喂奶情况、需要家人帮忙的事…"
          ></textarea>
        </div>

        <p v-if="error" class="pp-error">{{ error }}</p>
        <div class="pp-save-row">
          <button
            v-if="currentRecord"
            class="pp-delete-btn"
            type="button"
            :disabled="saving"
            @click="removeCurrent"
          >{{ confirmingDelete ? '再点一次确认删除' : '删除这天的记录' }}</button>
          <span class="pp-saved" v-if="savedTip">{{ savedTip }}</span>
          <button class="pp-primary-btn" type="button" :disabled="saving" @click="saveToday">
            {{ saving ? '保存中…' : (currentRecord ? (isToday ? '更新今天的记录' : '保存这天的记录') : (isToday ? '保存今天的记录' : '补记这天的记录')) }}
          </button>
        </div>
      </section>

      <!-- ================= 最近记录 ================= -->
      <section v-if="summary && summary.recent.length" class="pp-card">
        <h3 class="pp-card-title">最近 7 条 · 点一条可补改</h3>
        <ul class="pp-list">
          <li
            v-for="r in summary.recent"
            :key="r.id"
            class="pp-row"
            :class="{ 'is-active': r.record_date === selectedDate }"
            @click="selectedDate = r.record_date"
          >
            <div class="pp-row-head">
              <span class="pp-row-date">{{ r.record_date }}</span>
              <span class="pp-row-day">第 {{ dayIndexOf(r.record_date) }} 天</span>
            </div>
            <div class="pp-chips">
              <span v-for="(c, i) in chipsOf(r)" :key="i" class="pp-chip">{{ c }}</span>
              <span v-if="!chipsOf(r).length" class="pp-chip is-empty">只写了备注</span>
            </div>
            <div v-if="r.note" class="pp-row-note">{{ r.note }}</div>
          </li>
        </ul>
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
import { postpartumApi, type PostpartumRecord, type PostpartumSummary } from '@/api/postpartum'
import { usePregnancyStore } from '@/stores/pregnancy'
import { MOOD_OPTIONS, getMoodEmoji } from '@/utils/format'
import { postpartumDayIndex } from '@/utils/postpartum'
import { postpartumWeekTip } from '@/data/postpartum-tips'

const pregnancyStore = usePregnancyStore()

const pid = computed(() => pregnancyStore.currentPregnancy?.id || '')
const loading = ref(true)
const summary = ref<PostpartumSummary | null>(null)
const error = ref('')
const savedTip = ref('')
const saving = ref(false)
const savingProfile = ref(false)
const showProfileEdit = ref(false)

/** 正在编辑哪一天：默认今天，可以往前补记（分娩前/未来由后端再拦一道） */
const selectedDate = ref('')
/** 选中日期已有的记录（null = 这天还没记） */
const currentRecord = ref<PostpartumRecord | null>(null)
const recordLoading = ref(false)
const confirmingDelete = ref(false)

const isToday = computed(() => !!summary.value && selectedDate.value === summary.value.today)

/** 按选中日期的产后天数给出分周提示；文案在 data/postpartum-tips.ts（首页共用） */
const weekTip = computed(() => {
  const idx = postpartumDayIndex(summary.value?.delivery_date, selectedDate.value)
  return postpartumWeekTip(idx)
})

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
}

async function load() {
  if (!pid.value) {
    loading.value = false
    return
  }
  loading.value = true
  error.value = ''
  try {
    const res = await postpartumApi.summary(pid.value)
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
      if (selectedDate.value === prev) await loadRecord(selectedDate.value)
    } else {
      error.value = res.message || '月子数据加载失败'
    }
  } catch (e: any) {
    error.value = e?.message || '月子数据加载失败'
  } finally {
    loading.value = false
  }
}

/** 读某一天的记录并回填表单；没记过就清空表单（补记入口）。 */
async function loadRecord(date: string) {
  if (!pid.value || !date) return
  recordLoading.value = true
  try {
    const res = await postpartumApi.getRecord(date, pid.value)
    if (res.code === 0) {
      currentRecord.value = res.data || null
      applyRecord(res.data)
    } else {
      error.value = res.message || '读取记录失败'
    }
  } catch (e: any) {
    error.value = e?.message || '读取记录失败'
  } finally {
    recordLoading.value = false
  }
}

/** 切换日期：清掉上一天的提示与删除确认，再读回那天的数据 */
watch(selectedDate, async (d) => {
  savedTip.value = ''
  confirmingDelete.value = false
  if (d) await loadRecord(d)
})

function toggleProfileEdit() {
  showProfileEdit.value = !showProfileEdit.value
  if (showProfileEdit.value && summary.value) {
    profileForm.delivery_date = summary.value.delivery_date || ''
    profileForm.delivery_type = summary.value.delivery_type || ''
  }
}

async function saveProfile() {
  if (!pid.value) return
  error.value = ''
  if (!profileForm.delivery_date) {
    error.value = '请选择分娩日期'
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
      // 重新拉一次：倒计时/今日记录都由后端算，前端不自己算第二遍
      await pregnancyStore.fetchActivePregnancy()
      await load()
    } else {
      error.value = res.message || '保存失败'
    }
  } catch (e: any) {
    error.value = e?.message || '保存失败'
  } finally {
    savingProfile.value = false
  }
}

async function saveToday() {
  if (!pid.value || !summary.value) return
  const date = selectedDate.value || summary.value.today
  saving.value = true
  error.value = ''
  savedTip.value = ''
  try {
    const res = await postpartumApi.saveRecord(date, {
      pregnancy_id: pid.value,
      lochia_amount: str(form.lochia_amount),
      lochia_color: str(form.lochia_color),
      wound_pain: form.wound_pain,
      breast_condition: str(form.breast_condition),
      body_temperature: numOrNull(form.body_temperature),
      weight: numOrNull(form.weight),
      sleep_hours: numOrNull(form.sleep_hours),
      mood: form.mood || null,
      note: str(form.note),
    })
    if (res.code === 0) {
      savedTip.value = `已保存 ${date} · ${dayjs().format('HH:mm')}`
      // 重新拉 summary（最近 7 条/今日记录），再回读当前选中日
      await load()
      await loadRecord(date)
    } else {
      error.value = res.message || '保存失败'
    }
  } catch (e: any) {
    error.value = e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 删除选中日期的记录：点第一次只变成「确认删除」，第二次才真删（防手滑）。 */
async function removeCurrent() {
  if (!pid.value || !selectedDate.value || !currentRecord.value) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  saving.value = true
  error.value = ''
  try {
    const res = await postpartumApi.removeRecord(selectedDate.value, pid.value)
    if (res.code === 0) {
      confirmingDelete.value = false
      savedTip.value = ''
      // 删完停在一个空白的历史日期上会让人以为「没删掉」；回到今天更有交付感
      const todayStr = summary.value?.today || ''
      if (todayStr && selectedDate.value !== todayStr) {
        selectedDate.value = todayStr
      } else {
        applyRecord(null)
      }
      await load()
    } else {
      error.value = res.message || '删除失败'
    }
  } catch (e: any) {
    error.value = e?.message || '删除失败'
  } finally {
    saving.value = false
  }
}

/** 某条记录是产后第几天（分娩当天 = 1）。口径见 utils/postpartum.ts。 */
function dayIndexOf(dateStr: string): number | string {
  return postpartumDayIndex(summary.value?.delivery_date, dateStr) ?? '—'
}

function chipsOf(r: PostpartumRecord): string[] {
  const arr: string[] = []
  if (r.lochia_amount) arr.push(`恶露 ${r.lochia_amount}`)
  if (r.lochia_color) arr.push(r.lochia_color)
  if (r.wound_pain !== null && r.wound_pain !== undefined) arr.push(`疼痛 ${r.wound_pain}/10`)
  if (r.body_temperature !== null && r.body_temperature !== undefined) arr.push(`${r.body_temperature}℃`)
  if (r.weight !== null && r.weight !== undefined) arr.push(`${r.weight}kg`)
  if (r.sleep_hours !== null && r.sleep_hours !== undefined) arr.push(`睡 ${r.sleep_hours}h`)
  if (r.mood) arr.push(getMoodEmoji(r.mood))
  return arr
}

onMounted(async () => {
  if (!pregnancyStore.currentPregnancy) {
    await pregnancyStore.fetchActivePregnancy()
  }
  await load()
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

/* ===== 空态 ===== */
.pp-empty {
  text-align: center;
  padding: 64px 20px;
  color: var(--text-secondary);
}
.pp-empty-icon { font-size: 42px; margin-bottom: 12px; }
.pp-empty-link { color: var(--primary-color); text-decoration: none; font-weight: 600; }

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
  background: rgba(196, 70, 128, 0.12);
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
  color: #fff;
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