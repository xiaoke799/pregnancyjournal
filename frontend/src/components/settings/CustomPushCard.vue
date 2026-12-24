<template>
  <!--
    设置页「自定义推送」（2026-12-22）。

    【为什么不是给四个内置渠道再加一条输入框】
    内置渠道是「已知协议的机器人」，地址一填就能发；自定义出口是「用户自己的一门 HTTP 接口」，
    字段完全不同（方法 / 请求头 / 正文模板 / 成功判据 / 内容上限），而且**可以有多条**：
    家里一条、办公室一条、自己脚本一条，各自独立开关与时间。
    所以这里是一张能增删改的卡片，每条出口在推送引擎里都是一个独立渠道 `custom:<id>`，
    与内置渠道同权（同样的调度、重试、记录、用药提醒）。

    ⚠️ 地址只回显脱敏值：保存后前端拿不到明文（也就不会被日志/截图带出去），
       要改地址就整条重填，留空表示不改。
  -->
  <div class="cp">
    <div class="cp-intro">
      最多可添加 {{ maxEndpoints }} 条。常见用法是<b>同一种通道配多条</b>：爸爸手机一个 Bark、
      妈妈手机一个 Bark；也可以推到你自己的接口（ntfy、Server 酱、Home Assistant 的 webhook、自建脚本等）。
      选好「类型」后只需填地址，点「测试发送」能收到就算通。
      <br />
      出于安全考虑，<b>默认不允许填内网地址</b>；如果目标就是你家的 NAS / Home Assistant，请打开「允许内网地址」。
    </div>

    <div v-if="loadError" class="cp-error">{{ loadError }}</div>

    <!-- 已有出口 -->
    <div v-for="ep in endpoints" :key="ep.id" class="cp-card">
      <div class="cp-card-head">
        <div class="cp-title">
          <span class="cp-name">{{ ep.name }}</span>
          <n-tag v-if="ep.preset" size="small" type="info" :bordered="false">{{ ep.preset_name }}</n-tag>
          <n-tag v-else size="small" :bordered="false">{{ ep.method }}</n-tag>
          <n-tag v-if="!ep.enabled" size="small" type="warning" :bordered="false">已关闭</n-tag>
          <n-tag v-else-if="!hasContent(ep)" size="small" type="warning" :bordered="false">内容未勾选</n-tag>
        </div>
        <div class="cp-url">{{ ep.url_masked }}<template v-if="ep.allow_private"> · 允许内网</template></div>
      </div>

      <!-- 偏好：直接生效，不用点保存 -->
      <div class="cp-prefs">
        <div class="cp-pref">
          <label>启用</label>
          <n-switch :value="ep.enabled" @update:value="(v: boolean) => patch(ep, { enabled: v })" />
        </div>
        <div class="cp-pref">
          <label>每日时间</label>
          <n-time-picker
            :formatted-value="ep.push_time"
            format="HH:mm"
            style="width: 118px"
            @update:formatted-value="(v: string | null) => patch(ep, { push_time: v || '08:00' })"
          />
        </div>
      </div>

      <div class="cp-content">
        <span class="cp-content-label">推送内容</span>
        <n-checkbox-group
          :value="contentValues(ep)"
          @update:value="(v: Array<string | number>) => patchContent(ep, v as string[])"
        >
          <n-space>
            <n-checkbox value="push_daily" label="孕期概览" />
            <n-checkbox value="push_checkup" label="产检安排" />
            <n-checkbox value="push_reminder" label="提醒事项" />
            <n-checkbox value="push_dose" label="用药补充" />
          </n-space>
        </n-checkbox-group>
      </div>

      <div class="cp-actions">
        <n-button size="small" type="primary" :loading="busy === 'test:' + ep.id" @click="sendTest(ep)">测试发送</n-button>
        <n-button size="small" @click="openEdit(ep)">编辑</n-button>
        <n-popconfirm @positive-click="remove(ep)">
          <template #trigger>
            <n-button size="small" type="error" quaternary :loading="busy === 'del:' + ep.id">删除</n-button>
          </template>
          删除后这条出口的推送就停了（历史记录保留）。确定删除「{{ ep.name }}」？
        </n-popconfirm>
      </div>

      <!-- 最近记录：只看这一条，避免用户在「全部渠道」里翻 -->
      <div v-if="logs[ep.id] && logs[ep.id].length" class="cp-logs">
        <div v-for="lg in logs[ep.id]" :key="lg.id" class="cp-log">
          <n-tag
            size="tiny"
            :bordered="false"
            :type="lg.status === 'success' ? 'success' : lg.status === 'failed' ? 'error' : 'default'"
          >
            {{ lg.status === 'success' ? '成功' : lg.status === 'failed' ? '失败' : '等待' }}
          </n-tag>
          <span class="cp-log-time">{{ (lg.pushed_at || lg.created_at || '').slice(5, 16) }}</span>
          <span class="cp-log-text">{{ lg.error_message || lg.push_content }}</span>
        </div>
      </div>
    </div>

    <n-button dashed block :disabled="endpoints.length >= maxEndpoints" @click="openCreate">
      + 添加自定义推送
    </n-button>
    <div v-if="endpoints.length >= maxEndpoints" class="cp-hint">已达上限 {{ maxEndpoints }} 条，要加新的请先删一条。</div>

    <!-- 新建 / 编辑 -->
    <n-modal v-model:show="showForm" preset="card" :title="editingId ? '编辑自定义推送' : '添加自定义推送'" style="max-width: 560px">
      <div class="cp-form">
        <div class="cp-field">
          <label>类型</label>
          <n-select v-model:value="draft.preset" :options="presetOptions" style="width: 260px" @update:value="onPresetChange" />
          <span class="cp-hint">
            选内置通道（Bark / 企业微信 / 飞书 / 钉钉）时只填地址，请求体与成功判据由程序按该通道的协议处理；
            同一种类型可以加多条（每台手机一条 Bark）。选「自定义」才需要自己写请求体模板。
          </span>
        </div>

        <div class="cp-field">
          <label>名称</label>
          <n-input v-model:value="draft.name" :placeholder="draft.preset ? '例如：爸爸的手机（Bark）' : '例如：家里的 Home Assistant'" :maxlength="40" />
        </div>

        <div class="cp-field">
          <label>接口地址</label>
          <n-input
            v-model:value="draft.url"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 4 }"
            :placeholder="editingId ? '已配置（留空则不改动）' : urlPlaceholder"
          />
          <span class="cp-hint">{{ draft.preset ? presetUrlHint : '要写完整的 http:// 或 https://。地址里不要带用户名密码，鉴权请用下面的「请求头」。' }}</span>
        </div>

        <div class="cp-field cp-inline">
          <label>允许内网地址</label>
          <n-switch v-model:value="draft.allow_private" />
          <span class="cp-hint">目标在 192.168 / 10 / 172.16-31 / 127 等内网段时必须打开；云元数据地址即使打开也不放行。</span>
        </div>

        <!-- 飞书 / 钉钉的加签密钥：预设类型才需要，且明文不回显 -->
        <div v-if="currentPreset && currentPreset.needs_secret" class="cp-field">
          <label>加签密钥（可选）</label>
          <n-input
            v-model:value="draft.secret"
            type="password"
            show-password-on="click"
            :placeholder="editingId && secretSet && !secretClear ? '已设置（留空则不改动）' : '机器人安全设置里选了「加签」才需要填'"
            @update:value="onSecretInput"
          />
          <span v-if="secretClear" class="cp-hint">保存后将<b>清除</b>已设置的密钥（机器人如果开了加签会拒收，记得同步去关）。</span>
          <span v-else class="cp-hint">没开加签就留空。留空修改其他项时不会清掉已设置的密钥。</span>
          <div v-if="editingId && secretSet && !secretClear" class="cp-ph">
            <n-button size="tiny" quaternary @click="clearSecret">清除已设置的密钥</n-button>
          </div>
        </div>

        <!-- 请求头两种模式都支持：预设协议挂在带鉴权的反向代理后面时也要用 -->
        <div class="cp-field">
          <label>请求头（可选，每行一个「名称: 值」）</label>
          <n-input
            v-model:value="draft.headersText"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 4 }"
            :placeholder="headersPlaceholder"
            @update:value="headersDirty = true"
          />
          <span class="cp-hint">Content-Type / Content-Length / Host 由程序自己决定，填了会被忽略。</span>
        </div>

        <template v-if="!draft.preset">
        <div class="cp-field">
          <label>请求方法</label>
          <n-select v-model:value="draft.method" :options="methodOptions" style="width: 180px" />
        </div>

        <div class="cp-field">
          <label>{{ draft.method === 'GET' ? '查询串模板' : '请求体模板' }}</label>
          <n-input v-model:value="draft.body_template" type="textarea" :autosize="{ minRows: 4, maxRows: 8 }" />
          <div class="cp-ph">
            <span class="cp-hint">点一下追加占位符：</span>
            <n-button v-for="p in placeholderList" :key="p.key" size="tiny" quaternary @click="insertPlaceholder(p.key)">
              {{ p.token }}
            </n-button>
          </div>
          <span class="cp-hint">
            <b>{{ tokens.text }}</b> 正文（已做 JSON 转义，放进 JSON 模板不用再加引号）、<b>{{ tokens.textRaw }}</b> 原样、
            <b>{{ tokens.textUrl }}</b> URL 编码；标题同理（<b>{{ tokens.title }}</b> 等）；<b>{{ tokens.date }}</b> 是今天日期。
          </span>
          <span class="cp-hint">
            例：飞书风格 <code>{{ exampleJson }}</code>；form 表单 <code>{{ exampleForm }}</code>。
          </span>
          <span v-if="draft.method === 'GET'" class="cp-hint">
            GET 时这里填的是<b>查询串</b>，例如 <code>{{ exampleGet }}</code>。
          </span>
        </div>

        <div class="cp-field">
          <label>成功判据</label>
          <n-radio-group v-model:value="draft.ruleType">
            <n-space>
              <n-radio value="http">HTTP 2xx 即成功</n-radio>
              <n-radio value="json">还要核对返回字段</n-radio>
            </n-space>
          </n-radio-group>
          <div v-if="draft.ruleType === 'json'" class="cp-inline">
            <n-input v-model:value="draft.rulePath" placeholder="code" style="width: 130px" />
            <span class="cp-hint">=</span>
            <n-input v-model:value="draft.ruleEquals" placeholder="0" style="width: 90px" />
            <span class="cp-hint">字段名支持 a.b 形式</span>
          </div>
          <span class="cp-hint">选「HTTP 2xx 即成功」时，返回什么内容都算成功（自建接口常回 ok 或空）。</span>
        </div>

        <div class="cp-field">
          <label>内容上限（字节）</label>
          <n-input-number v-model:value="draft.text_limit_bytes" :min="200" :max="20000" :step="500" style="width: 160px" />
          <span class="cp-hint">超出会按行截断再发，避免接口拒收整条。默认 4000。</span>
        </div>
        </template>

        <div v-else class="cp-hint">
          内容上限跟随该通道的协议：{{ (currentPreset && currentPreset.text_limit_bytes) || 4000 }} 字节（超了按行截断再发）。
        </div>

        <div class="cp-field">
          <label>每日推送时间</label>
          <n-time-picker v-model:formatted-value="draft.push_time" format="HH:mm" style="width: 130px" />
        </div>

        <div class="cp-field">
          <label>推送内容</label>
          <n-checkbox-group v-model:value="contents">
            <n-space>
              <n-checkbox value="push_daily" label="孕期概览" />
              <n-checkbox value="push_checkup" label="产检安排" />
              <n-checkbox value="push_reminder" label="提醒事项" />
              <n-checkbox value="push_dose" label="用药补充" />
            </n-space>
          </n-checkbox-group>
        </div>

        <div v-if="formError" class="cp-error">{{ formError }}</div>

        <div class="cp-actions">
          <n-button type="primary" :loading="saving" @click="save">保存</n-button>
          <n-button :disabled="saving" @click="showForm = false">取消</n-button>
        </div>
      </div>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue'
import {
  NButton, NInput, NInputNumber, NSwitch, NSelect, NTag, NModal, NTimePicker,
  NCheckbox, NCheckboxGroup, NSpace, NRadio, NRadioGroup, NPopconfirm, useMessage,
} from 'naive-ui'
import { customPushApi } from '@/api/push'
import type { CustomEndpoint, CustomEndpointInput, CustomSuccessRule, CustomPreset } from '@/api/push'

const emit = defineEmits<{ configured: [boolean]; list: [CustomEndpoint[]] }>()

const message = useMessage()

const endpoints = ref<CustomEndpoint[]>([])
const maxEndpoints = ref(20)
const placeholders = ref<Record<string, string>>({})
// 可选「类型」（Bark / 企业微信 / 飞书 / 钉钉 + 自定义）：清单与文案由后端给，
// 前端只负责渲染 —— 否则协议一改，两边说法就先不一致了。
const presets = ref<CustomPreset[]>([])
const loadError = ref('')
const logs = reactive<Record<string, Array<any>>>({})
const busy = ref('')

const showForm = ref(false)
const saving = ref(false)
const formError = ref('')
const editingId = ref('')
const headerCount = ref(0)
const headersDirty = ref(false)
/** 编辑时：这条出口是否已设置加签密钥（明文不回传，只能知道「有没有」） */
const secretSet = ref(false)
/** 用户点了「清除已设置的密钥」：保存时明确提交 secret=''（留空 ≠ 清除） */
const secretClear = ref(false)
const contents = ref<string[]>([])

/** n-select 需要 {label,value}；「自定义」放在最前面，默认就是它 */
const presetOptions = computed(() => {
  const list = presets.value.length
    ? presets.value
    : [{ key: '', name: '自定义（通用 HTTP）', needs_secret: false, url_placeholder: 'https://example.com/webhook' }]
  return list.map(p => ({ label: p.name, value: p.key }))
})

const currentPreset = computed<CustomPreset | null>(() =>
  presets.value.find(p => p.key === draft.preset) || null
)

const urlPlaceholder = computed(() => {
  if (draft.preset) return (currentPreset.value && currentPreset.value.url_placeholder) || 'https://…'
  return 'https://example.com/webhook'
})

const presetUrlHint = computed(() => {
  const p = currentPreset.value
  if (!p) return ''
  const tip = `按${p.name}的地址格式填写（含密钥的那段要完整复制）。`
  return p.key === 'bark'
    ? `${tip}每台手机在 Bark App 里各有一条地址，想推给两个人就加两条。`
    : `${tip}请求体与成功判据由程序按该通道协议处理，不用自己拼模板。`
})

// 模板里的花括号只能拼出来，不能直接写进 mustache（会跟 Vue 的插值语法打架）
const tokens = {
  text: '{' + '{text}' + '}',
  textRaw: '{' + '{text_raw}' + '}',
  textUrl: '{' + '{text_url}' + '}',
  title: '{' + '{title}' + '}',
  date: '{' + '{date}' + '}',
}
const exampleJson = '{"title":' + tokens.title + ',"text":' + tokens.text + '}'
const exampleForm = 'text=' + tokens.textRaw + '&title=' + tokens.title
const exampleGet = 'text=' + tokens.textUrl

const placeholderList = computed(() =>
  Object.keys(placeholders.value).map((key) => ({ key, token: '{' + '{' + key + '}' + '}' }))
)

const methodOptions = [
  { label: 'POST（最常见）', value: 'POST' },
  { label: 'PUT', value: 'PUT' },
  { label: 'PATCH', value: 'PATCH' },
  { label: 'GET（模板当查询串）', value: 'GET' },
]

interface Draft {
  /** 类型：'' = 自定义模板；bark / wecom / feishu / dingtalk = 复用内置协议（可多实例） */
  preset: string
  name: string
  url: string
  secret: string
  method: string
  headersText: string
  body_template: string
  text_limit_bytes: number | null
  /** 存 string 而不是联合类型：naive 的 radio 回传 string，窄类型会被 vue-tsc 判不兼容 */
  ruleType: string
  rulePath: string
  ruleEquals: string
  allow_private: boolean
  push_time: string
}

function blankDraft(): Draft {
  return {
    preset: '',
    name: '',
    url: '',
    secret: '',
    method: 'POST',
    headersText: '',
    body_template: '{"title":' + tokens.title + ',"text":' + tokens.text + '}',
    text_limit_bytes: 4000,
    ruleType: 'http',
    rulePath: 'code',
    ruleEquals: '0',
    allow_private: false,
    push_time: '08:00',
  }
}

const draft = reactive<Draft>(blankDraft())

const headersPlaceholder = computed(() => {
  if (!editingId.value) return 'Authorization: Bearer xxxxx'
  return headersDirty.value ? '' : `已配置 ${headerCount.value} 个（留空则不改动）`
})

function hasContent(ep: CustomEndpoint) {
  return ep.push_daily || ep.push_checkup || ep.push_reminder || ep.push_dose
}

function contentValues(ep: CustomEndpoint) {
  const out: string[] = []
  if (ep.push_daily) out.push('push_daily')
  if (ep.push_checkup) out.push('push_checkup')
  if (ep.push_reminder) out.push('push_reminder')
  if (ep.push_dose) out.push('push_dose')
  return out
}

async function load() {
  loadError.value = ''
  try {
    const res: any = await customPushApi.list()
    endpoints.value = res?.data?.endpoints || []
    maxEndpoints.value = res?.data?.max || 20
    emit('configured', endpoints.value.length > 0)
    emit('list', endpoints.value)
    loadLogs()
  } catch (e: any) {
    loadError.value = e?.message || '自定义推送读取失败'
  }
}

async function loadLogs() {
  for (const ep of endpoints.value) {
    try {
      const res: any = await customPushApi.logs(ep.id, 3)
      logs[ep.id] = res?.data || []
    } catch {
      logs[ep.id] = []
    }
  }
}

async function loadPlaceholders() {
  try {
    const res: any = await customPushApi.placeholders()
    placeholders.value = res?.data?.placeholders || {}
    presets.value = res?.data?.presets || []
    // 默认模板由后端给：前端写一份就迟早跟后端校验的白名单不一致
    if (!showForm.value && res?.data?.default_body_template) draft.body_template = res.data.default_body_template
  } catch {
    // 拿不到说明就退回静态文案，不影响使用（真正校验在后端）
  }
}

function openCreate() {
  editingId.value = ''
  headerCount.value = 0
  headersDirty.value = false
  secretSet.value = false
  secretClear.value = false
  Object.assign(draft, blankDraft())
  contents.value = ['push_daily', 'push_checkup', 'push_reminder']
  formError.value = ''
  showForm.value = true
}

/** 切类型：预设协议不需要模板/方法/判据，界面按预设收起来（后端也会忽略这些字段） */
function onPresetChange() {
  formError.value = ''
  if (draft.preset) draftsMethodToPost()
}

function draftsMethodToPost() {
  // 预设协议的请求方法固定 POST（Bark / 企业微信 / 飞书 / 钉钉 都是 POST JSON）
  draft.method = 'POST'
}

function openEdit(ep: CustomEndpoint) {
  editingId.value = ep.id
  headerCount.value = ep.headers_count
  headersDirty.value = false
  secretSet.value = !!ep.secret_set
  secretClear.value = false
  // 联合类型要先收窄成具体分支再用，否则 vue-tsc 报 path/equals 不存在
  const jsonRule = ep.success_rule && ep.success_rule.type === 'json' ? ep.success_rule : null
  Object.assign(draft, blankDraft(), {
    // 地址不回显明文：留空 = 不改，要改就整条重填
    url: '',
    preset: ep.preset || '',
    secret: '',
    name: ep.name,
    method: ep.method,
    headersText: '',
    body_template: ep.body_template,
    text_limit_bytes: ep.text_limit_bytes,
    ruleType: jsonRule ? 'json' : 'http',
    rulePath: jsonRule ? String(jsonRule.path || 'code') : 'code',
    ruleEquals: jsonRule ? String(jsonRule.equals ?? '0') : '0',
    allow_private: ep.allow_private,
    push_time: ep.push_time,
  })
  contents.value = contentValues(ep)
  formError.value = ''
  showForm.value = true
}

function insertPlaceholder(name: string) {
  draft.body_template = `${draft.body_template || ''}{{${name}}}`
}

/** 清除已设置的加签密钥：只是打标记，点「保存」才真正生效（取消则什么都不变） */
function clearSecret() {
  secretClear.value = true
  draft.secret = ''
  formError.value = ''
}

/** 又手动输入了新密钥 → 撤销「清除」标记，以新密钥为准 */
function onSecretInput(v: string) {
  if (v.trim()) secretClear.value = false
}

/** 「Key: Value」逐行解析；格式不对当场报错，别等保存后才发现少了个冒号 */
function parseHeaders(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const idx = line.indexOf(':')
    if (idx <= 0) throw new Error(`请求头这一行格式不对（要「名称: 值」）：${line}`)
    out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim()
  }
  return out
}

function coerceEquals(v: string): string | number | boolean {
  const t = String(v ?? '').trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (/^-?\d+$/.test(t)) return Number(t)
  return t
}

async function save() {
  formError.value = ''
  if (!draft.name.trim()) {
    formError.value = '请填写名称'
    return
  }
  if (!editingId.value && !draft.url.trim()) {
    formError.value = '请填写接口地址'
    return
  }
  if (contents.value.length === 0) {
    formError.value = '至少勾选一项推送内容，否则这条出口永远不会发东西'
    return
  }

  const rule: CustomSuccessRule = draft.ruleType === 'json'
    ? { type: 'json', path: draft.rulePath || 'code', equals: coerceEquals(draft.ruleEquals) }
    : { type: 'http' }

  const payload: CustomEndpointInput = {
    name: draft.name.trim(),
    preset: draft.preset,
    allow_private: draft.allow_private,
    push_daily: contents.value.includes('push_daily'),
    push_checkup: contents.value.includes('push_checkup'),
    push_reminder: contents.value.includes('push_reminder'),
    push_dose: contents.value.includes('push_dose'),
    push_time: draft.push_time || '08:00',
  }
  // 预设类型：模板 / 方法 / 判据 / 上限由协议决定，不提交（提交了后端也会忽略，但别让报文自相矛盾）
  if (!draft.preset) {
    payload.method = draft.method as CustomEndpoint['method']
    payload.body_template = draft.body_template
    payload.text_limit_bytes = draft.text_limit_bytes ?? 4000
    payload.success_rule = rule
  } else if (currentPreset.value && currentPreset.value.needs_secret) {
    // 留空 = 不改动已设置的密钥（明文不回显，不能靠「回显的旧值」判断）；
    // 只有明确点了「清除」才提交空串 —— 后端把 secret='' 当「清空」处理
    if (secretClear.value) payload.secret = ''
    else if (draft.secret.trim()) payload.secret = draft.secret.trim()
  }
  if (draft.url.trim()) payload.url = draft.url.trim()
  if (draft.headersText.trim()) {
    try {
      payload.headers = parseHeaders(draft.headersText)
    } catch (e: any) {
      formError.value = e?.message || '请求头格式不对'
      return
    }
  } else if (editingId.value && headersDirty.value) {
    payload.headers = {} // 用户把请求头清空了 → 明确清掉，而不是「留空不改」
  }

  saving.value = true
  try {
    const res: any = editingId.value
      ? await customPushApi.update(editingId.value, payload)
      : await customPushApi.create(payload)
    message.success(res?.message || '已保存')
    showForm.value = false
    await load()
  } catch (e: any) {
    formError.value = e?.message || '保存失败'
  } finally {
    saving.value = false
  }
}

/** 卡片上的开关/时间：只提交这几个字段，不动地址与模板 */
async function patch(ep: CustomEndpoint, body: CustomEndpointInput) {
  try {
    await customPushApi.update(ep.id, body)
    await load()
  } catch (e: any) {
    message.error(e?.message || '保存失败')
    await load() // 拿回真实状态，别让界面停在乐观值上
  }
}

async function patchContent(ep: CustomEndpoint, values: string[]) {
  await patch(ep, {
    push_daily: values.includes('push_daily'),
    push_checkup: values.includes('push_checkup'),
    push_reminder: values.includes('push_reminder'),
    push_dose: values.includes('push_dose'),
  })
}

async function sendTest(ep: CustomEndpoint) {
  busy.value = 'test:' + ep.id
  try {
    const res: any = await customPushApi.test(ep.id)
    message.success(res?.message || '测试消息已发送')
  } catch (e: any) {
    message.error(e?.message || '测试发送失败')
  } finally {
    busy.value = ''
    loadLogs()
  }
}

async function remove(ep: CustomEndpoint) {
  busy.value = 'del:' + ep.id
  try {
    const res: any = await customPushApi.remove(ep.id)
    message.success(res?.message || '已删除')
    await load()
  } catch (e: any) {
    message.error(e?.message || '删除失败')
  } finally {
    busy.value = ''
  }
}

onMounted(() => {
  load()
  loadPlaceholders()
})
</script>

<style scoped>
.cp { display: flex; flex-direction: column; gap: 12px; }
.cp-intro { font-size: 13px; line-height: 1.7; color: var(--text-secondary, #64748b); }
.cp-hint { font-size: 12px; line-height: 1.6; color: var(--text-secondary, #94a3b8); }
.cp-error { font-size: 13px; line-height: 1.6; color: var(--error-ink, #b32d2d); }

.cp-card { border: 1px solid var(--border-color, #e5e7eb); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.cp-card-head { display: flex; flex-direction: column; gap: 4px; }
.cp-title { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.cp-name { font-size: 15px; font-weight: 600; }
.cp-url { font-size: 12px; color: var(--text-secondary, #64748b); word-break: break-all; }

.cp-prefs { display: flex; gap: 16px; flex-wrap: wrap; }
.cp-pref { display: flex; align-items: center; gap: 8px; font-size: 13px; }

.cp-content { display: flex; flex-direction: column; gap: 6px; }
.cp-content-label { font-size: 13px; color: var(--text-secondary, #64748b); }

.cp-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }

.cp-logs { border-top: 1px dashed var(--border-color, #e5e7eb); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.cp-log { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--text-secondary, #64748b); }
.cp-log-time { font-variant-numeric: tabular-nums; }
.cp-log-text { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.cp-form { display: flex; flex-direction: column; gap: 12px; max-height: 68vh; overflow-y: auto; padding-right: 4px; }
.cp-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
.cp-inline { flex-direction: row; align-items: center; gap: 8px; flex-wrap: wrap; }
.cp-ph { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }

@media (max-width: 480px) {
  .cp-form { max-height: 62vh; }
  .cp-actions { gap: 6px; }
}
</style>