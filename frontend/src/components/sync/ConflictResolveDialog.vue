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
    :mask-closable="true"
  >
    <div v-if="loading" class="sc-loading">正在读取…</div>

    <!--
      取数失败必须是独立的一态：不能落到下面的「没有待处理的冲突」。
      以前 catch 里只弹一个 toast，toast 消失后弹窗照常显示「没有待处理的冲突」，
      用户会以为手机和 NAS 已经一致、把冲突关掉不管（P2-12 同类：失败伪装成空数据）。
    -->
    <div v-else-if="loadError" class="sc-error">
      <div class="sc-error-title">读取冲突列表失败</div>
      <div class="sc-error-msg">{{ loadError }}</div>
      <n-button size="small" @click="load">重试</n-button>
    </div>

    <div v-else-if="!items.length" class="sc-empty">
      没有待处理的冲突
      <span class="sc-empty-hint">手机端和 NAS 的数据是一致的</span>
    </div>

    <div v-else class="sc-list">
      <div class="sc-summary">
        共 {{ items.length }} 条待决定。每条只会影响它自己那一行，处理完即可关闭。
      </div>

      <div v-for="c in items" :key="c.id" class="sc-item">
        <div class="sc-head">
          <span class="sc-table">{{ c.table_label }}</span>
          <span class="sc-meta">{{ (c.created_at || '').replace('T', ' ').slice(0, 16) }}<template v-if="c.device_id"> · 来自 {{ deviceName(c.device_id) }}</template></span>
        </div>

        <div v-if="c.client_is_delete" class="sc-delete-hint">
          手机端<b>删除了</b>这条记录，但服务器上它已经被改过 —— 所以先停下等你决定。
        </div>

        <div v-else-if="!c.server_exists" class="sc-delete-hint">
          手机端修改了这条记录，但服务器上<b>已经没有它了</b>（可能被家人删掉）。
        </div>

        <table v-else class="sc-diff">
          <thead>
            <tr><th>项目</th><th>服务器</th><th>手机</th></tr>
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

        <div class="sc-actions">
          <n-button size="small" :loading="busy === c.id + ':client'" @click="resolve(c, 'client')">
            {{ c.client_is_delete ? '按手机删掉' : '用手机那份' }}
          </n-button>
          <n-button size="small" type="primary" :loading="busy === c.id + ':server'" @click="resolve(c, 'server')">
            保留服务器的
          </n-button>
        </div>
      </div>
    </div>
  </n-modal>
</template>

<script setup lang="ts">
import { ref, computed, watch } from 'vue'
import { NModal, NButton, useMessage } from 'naive-ui'
import { syncApi } from '@/api/sync'
import type { SyncConflict } from '@/api/sync'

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

/** 设备名只显示后 6 位：完整 id 是内部标识，界面没必要摊开 */
function deviceName(id: string) {
  return id ? `设备 ${String(id).slice(-6)}` : '未知设备'
}

async function load() {
  loading.value = true
  loadError.value = ''
  try {
    const res = await syncApi.listConflicts()
    items.value = (res.data || []) as SyncConflict[]
  } catch (e: any) {
    // 失败就让弹窗停在错误态 + 重试：不保留上一次的旧列表（会变成过期数据），
    // 也不显示空态（会把「没拉到」说成「没有冲突、两边一致」）。
    items.value = []
    loadError.value = e?.message || '读取冲突列表失败'
  } finally {
    loading.value = false
  }
}

async function resolve(c: SyncConflict, resolution: 'client' | 'server') {
  busy.value = `${c.id}:${resolution}`
  try {
    const res = await syncApi.resolveConflict(c.id, resolution)
    if (res.code !== 0) throw new Error(res.message || '处理失败')
    items.value = items.value.filter((x) => x.id !== c.id)
    message.success(resolution === 'client' ? '已按手机那份处理' : '已保留服务器那份')
    emit('resolved')
  } catch (e: any) {
    message.error(e?.message || '处理失败，请重试')
  } finally {
    busy.value = ''
  }
}

watch(() => props.show, (v) => { if (v) load() })
</script>

<style scoped>
.sc-loading, .sc-empty { padding: 24px 0; text-align: center; color: var(--text-hint); }
.sc-error { display: flex; flex-direction: column; align-items: center; gap: 6px; padding: 18px 12px; border-radius: 10px; color: var(--error-ink); background: var(--bg-tint-danger); }
.sc-error-title { font-size: 14px; font-weight: 600; }
.sc-error-msg { font-size: 12px; text-align: center; word-break: break-all; }
.sc-empty-hint { display: block; margin-top: 6px; font-size: 12px; color: var(--text-hint); }
.sc-summary { font-size: 12px; color: var(--text-hint); margin-bottom: 10px; }
.sc-item { border: 1px solid rgba(0, 0, 0, .08); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
.sc-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 8px; }
.sc-table { font-weight: 600; }
.sc-meta { font-size: 12px; color: var(--text-hint); }
.sc-delete-hint { font-size: 13px; color: var(--error-ink); background: var(--bg-tint-danger); border-radius: 8px; padding: 8px 10px; margin-bottom: 8px; }
.sc-diff { width: 100%; border-collapse: collapse; font-size: 12px; }
.sc-diff th { text-align: left; font-weight: 500; color: var(--text-hint); padding: 4px 6px; border-bottom: 1px solid rgba(0, 0, 0, .06); }
.sc-diff td { padding: 4px 6px; vertical-align: top; border-bottom: 1px solid rgba(0, 0, 0, .04); }
.sc-field { width: 28%; color: var(--text-secondary); }
.sc-val { width: 36%; word-break: break-all; }
.sc-val-client { color: var(--info-ink); }
.sc-same { text-align: center; color: var(--text-hint); }
.sc-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 10px; }
</style>