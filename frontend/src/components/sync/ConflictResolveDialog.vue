<template>
  <!--
    手机端同步冲突处理弹窗。

    为什么必须有这个界面：后端判出冲突时**故意不覆盖任何一方**（手机那份留着、
    服务器那份原样不动），只把两边摆进 sync_conflict。没有界面的话，冲突只会越攒越多，
    而 App 那边一直以为"我的修改没生效"。
    这里做的事就一件：把两边摊开给人看，由人点「用手机那份」或「保留服务器的」。
  -->
  <n-modal
    v-model:show="showModel"
    preset="card"
    title="待处理的同步冲突"
    style="max-width: 560px; width: 94vw;"
    :mask-closable="!busy"
  >
    <div v-if="loading" class="sc-loading" role="status" aria-live="polite">正在读取…</div>

    <!--
      取数失败必须是独立的一态：不能落到下面的「没有待处理的冲突」。
      以前 catch 里只弹一个 toast，toast 消失后弹窗照常显示「没有待处理的冲突」，
      用户会以为手机和 NAS 已经一致、把冲突关掉不管（P2-12 同类：失败伪装成空数据）。
    -->
    <div v-else-if="loadError" class="sc-error" role="alert">
      <div class="sc-error-title">读取冲突列表失败</div>
      <div class="sc-error-msg">{{ loadError }}</div>
      <button type="button" class="sc-btn" :disabled="loading" @click="load">重试</button>
    </div>

    <div v-else-if="!items.length" class="sc-empty" role="status">
      没有待处理的冲突
      <span class="sc-empty-hint">手机端和 NAS 的数据是一致的</span>
    </div>

    <div v-else class="sc-list" :aria-busy="!!busy">
      <div class="sc-summary" aria-live="polite">
        共 {{ items.length }} 条待决定。每条只会影响它自己那一行，处理完即可关闭。
      </div>

      <div v-for="c in items" :key="c.id" class="sc-item">
        <div class="sc-head">
          <span class="sc-table">{{ tableLabelOf(c) }}</span>
          <span class="sc-meta">{{ formatConflictTime(c.created_at) }}<template v-if="c.device_id"> · 来自 {{ deviceName(c.device_id) }}</template></span>
        </div>

        <div v-if="c.client_is_delete && c.server_exists" class="sc-delete-hint">
          手机端<b>删除了</b>这条记录，但服务器上它已经被改过 —— 所以先停下等你决定。
        </div>

        <div v-else-if="c.client_is_delete && !c.server_exists" class="sc-delete-hint">
          手机端删除了这条记录，服务器上也没有它了。两边都已删除，选择任一项确认处理即可。
        </div>

        <div v-else-if="!c.server_exists" class="sc-delete-hint">
          手机端修改了这条记录，但服务器上<b>已经没有它了</b>（可能被家人删掉）。
        </div>

        <div v-else class="sc-diff-wrap">
          <table class="sc-diff" :aria-label="`${tableLabelOf(c)}：服务器与手机字段对比`">
            <thead>
              <tr><th scope="col">项目</th><th scope="col">服务器</th><th scope="col">手机</th></tr>
            </thead>
            <tbody>
              <tr v-for="f in diffRows(c)" :key="f.key">
                <td class="sc-field">{{ f.label }}</td>
                <td class="sc-val">{{ f.server }}</td>
                <td class="sc-val sc-val-client">{{ f.client }}</td>
              </tr>
              <tr v-if="!diffRows(c).length">
                <td colspan="3" class="sc-same">两边内容相同，只是提交时带的版本号不一致</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="sc-actions">
          <button
            type="button"
            class="sc-btn"
            :disabled="!!busy"
            :aria-busy="busy === c.id + ':client'"
            :aria-label="`${clientActionLabel(c)}：${tableLabelOf(c)}，${formatConflictTime(c.created_at)}`"
            @click="resolve(c, 'client')"
          >{{ busy === c.id + ':client' ? '处理中…' : clientActionLabel(c) }}</button>
          <button
            type="button"
            class="sc-btn primary"
            :disabled="!!busy"
            :aria-busy="busy === c.id + ':server'"
            :aria-label="`${serverActionLabel(c)}：${tableLabelOf(c)}，${formatConflictTime(c.created_at)}`"
            @click="resolve(c, 'server')"
          >{{ busy === c.id + ':server' ? '处理中…' : serverActionLabel(c) }}</button>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { NModal, useMessage } from 'naive-ui'
import { syncApi } from '@/api/sync'
import type { SyncConflict } from '@/api/sync'
import { parseServerTime } from '@/utils/format'

const props = defineProps<{ show: boolean }>()
const emit = defineEmits<{
  'update:show': [value: boolean]
  /** 处理掉一条后通知外层刷新「待处理」数量 */
  resolved: []
}>()

const message = useMessage()
const showModel = computed({
  get: () => props.show,
  set: (v: boolean) => emit('update:show', v),
})

const items = ref<SyncConflict[]>([])
const loading = ref(false)
/** 取数失败的原因；非空时模板显示错误态 + 重试，绝不显示「没有冲突」的空态 */
const loadError = ref('')
const busy = ref('')
let loadSeq = 0

/** 字段中文名：只覆盖常见列，认不出来的直接显示列名（总比空着好，排查时也知道是哪一列） */
const FIELD_LABELS: Record<string, string> = {
  weight: '体重',
  systolic: '收缩压',
  diastolic: '舒张压',
  heart_rate: '心率',
  blood_sugar: '血糖',
  mood: '心情',
  note: '备注',
  content: '内容',
  title: '标题',
  record_date: '日期',
  entry_date: '日期',
  checkup_date: '日期',
  trigger_date: '提醒日期',
  name: '名称',
  amount: '数量',
  dose: '剂量',
  time: '时间',
  duration: '时长',
  baby_name: '宝宝小名',
  due_date: '预产期',
  last_period_date: '末次月经',
}

function labelOf(k: string) {
  return FIELD_LABELS[k] || k
}

function fmt(v: any) {
  if (v === null || v === undefined || v === '') return '—'
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v)
  return s.length > 40 ? s.slice(0, 40) + '…' : s
}

function diffRows(c: SyncConflict) {
  const client = c.client_payload || {}
  const server = c.server_payload || {}
  const changed = Array.isArray(c.changed_fields) ? c.changed_fields : []
  const keys = changed.length
    ? changed
    : Object.keys(client).filter((k) => k !== 'id' && String(client[k] ?? '') !== String(server[k] ?? ''))
  return keys.map((k) => ({ key: k, label: labelOf(k), server: fmt(server[k]), client: fmt(client[k]) }))
}

/** created_at 是 SQLite 的无时区 UTC 时间，必须走 parseServerTime 再按本地时区显示（CS-15）。 */
function formatConflictTime(t: string | null | undefined): string {
  if (!t) return '时间未知'
  const d = parseServerTime(t)
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : '时间未知'
}

function tableLabelOf(c: SyncConflict): string {
  return String(c.table_label || c.table || '未知记录').trim() || '未知记录'
}

function clientActionLabel(c: SyncConflict): string {
  return c.client_is_delete ? '按手机删掉' : '用手机那份'
}

function serverActionLabel(c: SyncConflict): string {
  if (c.client_is_delete && !c.server_exists) return '确认已删除'
  return '保留服务器的'
}

/** 设备名只显示后 6 位：完整 id 是内部标识，界面没必要摊开 */
function deviceName(id: string) {
  return id ? `设备 ${String(id).slice(-6)}` : '未知设备'
}

async function load() {
  const seq = ++loadSeq
  loading.value = true
  loadError.value = ''
  try {
    const res = await syncApi.listConflicts()
    if (seq !== loadSeq) return
    items.value = (res.data || []) as SyncConflict[]
  } catch (e: any) {
    if (seq !== loadSeq) return
    // 失败就让弹窗停在错误态 + 重试：不保留上一次的旧列表（会变成过期数据），
    // 也不显示空态（会把「没拉到」说成「没有冲突、两边一致」）。
    items.value = []
    loadError.value = e?.message || '读取冲突列表失败'
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

async function resolve(c: SyncConflict, resolution: 'client' | 'server') {
  // 一次只处理一条：两个按钮同时点会并发 POST 同一冲突，且 busy 字符串被覆盖后
  // 先返回的请求会提前清空 loading 状态，让用户以为都完成了。
  if (busy.value) return
  busy.value = `${c.id}:${resolution}`
  try {
    const res = await syncApi.resolveConflict(c.id, resolution)
    if (!res || res.code !== 0) throw new Error((res && res.message) || '处理失败')
    items.value = items.value.filter((x) => x.id !== c.id)
    message.success(resolution === 'client' ? '已按手机那份处理' : '已保留服务器那份')
    emit('resolved')
  } catch (e: any) {
    // 不把 JS 内部错误原文（Cannot read…）当业务提示；服务端返回的中文原因照常展示
    const raw = String(e?.message || '').trim()
    const technical = /^(Cannot read|Cannot set|Failed to fetch|Network Error|timeout|Request failed)/i.test(raw)
    message.error((!technical && raw) || '处理失败，请重试')
  } finally {
    busy.value = ''
  }
}

watch(() => props.show, (v) => {
  if (v) {
    load()
  } else {
    // 关闭后让在途响应作废，避免下次打开前被旧请求覆盖
    loadSeq++
    loading.value = false
  }
})
</script>

<style scoped>
.sc-loading, .sc-empty { padding: 24px 0; text-align: center; color: var(--text-secondary); }
.sc-error { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 18px 12px; border-radius: 10px; color: var(--error-ink); background: var(--bg-tint-danger); }
.sc-error-title { font-size: 14px; font-weight: 600; }
.sc-error-msg { font-size: 12px; text-align: center; word-break: break-word; }
.sc-empty-hint { display: block; margin-top: 6px; font-size: 12px; color: var(--text-secondary); }
.sc-summary { font-size: 12px; color: var(--text-secondary); margin-bottom: 10px; }
.sc-item { border: 1px solid var(--border-color); border-radius: 10px; padding: 12px; margin-bottom: 12px; min-width: 0; }
.sc-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 4px 8px; margin-bottom: 8px; }
.sc-table { font-weight: 600; color: var(--text-color); }
.sc-meta { font-size: 12px; color: var(--text-secondary); }
.sc-delete-hint { font-size: 13px; line-height: 1.6; color: var(--error-ink); background: var(--bg-tint-danger); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
.sc-diff-wrap { overflow-x: auto; }
.sc-diff { width: 100%; border-collapse: collapse; font-size: 12px; }
.sc-diff th { text-align: left; font-weight: 600; color: var(--text-secondary); padding: 6px 6px; border-bottom: 1px solid var(--border-color); }
.sc-diff td { padding: 6px 6px; vertical-align: top; border-bottom: 1px solid var(--divider-color); color: var(--text-color); }
.sc-field { width: 28%; color: var(--text-secondary); }
.sc-val { width: 36%; word-break: break-word; }
.sc-val-client { color: var(--info-ink); }
.sc-same { text-align: center; color: var(--text-secondary); }
.sc-actions { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 10px; }
.sc-btn {
  min-height: 44px;
  padding: 0 14px;
  border: 1px solid var(--border-color-strong);
  border-radius: 8px;
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.sc-btn:hover:not(:disabled) { border-color: var(--primary-color); background: var(--bg-hover); }
.sc-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.sc-btn.primary { border-color: var(--primary-color); background: var(--primary-color); color: var(--text-inverse); }
.sc-btn.primary:hover:not(:disabled) { background: var(--primary-color-hover); }
.sc-btn:disabled { opacity: 0.6; cursor: default; }
</style>