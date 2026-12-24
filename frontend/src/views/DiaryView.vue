<template>
  <div class="diary-view">
    <div class="diary-header">
      <div class="diary-header-left">
        <h2>孕期日记</h2>
        <span v-if="pregnancyStore.currentPregnancy" class="diary-pregnancy-info">
          孕{{ gestationalWeeks }}周+{{ gestationalDays }}天 | {{ dueText }}
        </span>
      </div>
      <n-button type="primary" round @click="openNewDiary">
        <template #icon><AppIcon name="edit" :size="16" /></template>
        写日记
      </n-button>
    </div>

    <!-- 搜索 / 心情筛选（2026-12-11）：日记是"翻旧账"型内容，20 篇以后没有入口就只能一直往下滚 -->
    <div class="diary-toolbar">
      <n-input
        v-model:value="keyword"
        size="small"
        clearable
        placeholder="搜索标题或正文"
        @input="onKeywordInput"
        @clear="loadDiaries"
      >
        <template #prefix><span class="toolbar-search-icon">🔍</span></template>
      </n-input>
      <div class="mood-filter">
        <button type="button" class="mood-chip" :class="{ active: !moodFilter }" @click="setMoodFilter(null)">全部</button>
        <button
          v-for="m in moodOptions"
          :key="m.value"
          type="button"
          class="mood-chip"
          :class="{ active: moodFilter === String(m.value) }"
          :title="m.label"
          @click="setMoodFilter(String(m.value))"
        >{{ m.emoji }}</button>
      </div>
    </div>

    <div v-if="loading" class="diary-loading">
      <n-spin size="large" />
      <p>加载日记中...</p>
    </div>

    <div v-else-if="diaries.length === 0" class="diary-empty">
      <span class="empty-icon">{{ hasActiveFilter ? '🔍' : '📖' }}</span>
      <h3>{{ hasActiveFilter ? '没有找到匹配的日记' : '还没有日记' }}</h3>
      <p>{{ hasActiveFilter ? '换个关键词、或点「全部」看看所有日记' : '记录孕期的每一天，留住珍贵的回忆' }}</p>
      <n-button v-if="hasActiveFilter" @click="clearFilters">清除筛选</n-button>
      <n-button v-else type="primary" @click="openNewDiary">写第一篇日记</n-button>
    </div>

    <div v-else class="diary-list" :class="{ 'is-refreshing': refreshing }">
      <div
        v-for="diary in diaries"
        :key="diary.id"
        class="diary-card"
        :class="{ 'is-focus': focusId === diary.id }"
        :data-id="diary.id"
        @click="viewDiary(diary)"
      >
        <!-- 2026-12-11：日期行只放「日期 + 心情 + 孕周」，标题单独一行。
             原来四块挤在一行 space-between 里，标题被推到最右、手机上直接切成「4热t」。 -->
        <div class="diary-date-header">
          <div class="diary-date-row">
            <span class="date-text">{{ formatFullDate(diary.entry_date || diary.record_date) }}</span>
            <span class="diary-badges">
              <span v-if="diary.mood" class="diary-mood-emoji" :title="getMoodLabel(diary.mood)">{{ getMoodEmoji(diary.mood) }}</span>
              <!-- 孕周按「这篇日记写的日期」算，不是按今天：见 getWeekInfo -->
              <span class="week-text" :title="getWeekTooltip(diary.entry_date || diary.record_date)">{{ getWeekInfo(diary.entry_date || diary.record_date) }}</span>
            </span>
          </div>
          <h3 v-if="diary.title" class="diary-title">{{ diary.title }}</h3>
        </div>
        <!-- @click.stop：点图只看大图，不要顺手把「编辑日记」弹出来（卡片整体也是可点的） -->
        <div
          class="diary-content-preview"
          :class="{ collapsed: !expandedDiaries[diary.id] }"
          @click.stop="onContentImageClick"
          v-html="renderDiaryContent(diary.content || diary.note)"
        ></div>
        <!-- 列表只回前 20000 字预览：必须告诉用户「下面还有」，否则会以为日记就这么多 -->
        <div v-if="diary.content_truncated" class="diary-truncated-tip">
          内容较长，这里只显示前面一部分；点「编辑」会加载全文。
        </div>
        <button
          v-if="plainTextLength(diary) > 200"
          class="diary-expand-btn"
          @click.stop="toggleExpand(diary.id)"
        >{{ expandedDiaries[diary.id] ? '收起 ↑' : '展开全文 ↓' }}</button>
        <div class="diary-footer">
          <span class="diary-time">{{ formatTime(diary.created_at) }}</span>
          <div class="diary-actions">
            <n-button size="tiny" quaternary @click.stop="editDiary(diary)">编辑</n-button>
            <n-button size="tiny" quaternary type="error" @click.stop="deleteDiary(diary)">删除</n-button>
          </div>
        </div>
      </div>

      <!-- 分页（2026-12-11）：此前固定拉 page_size=100，第 101 篇起被静默藏掉。
           现在每页 20 条、显式给「加载更多」，并在按钮上写清已显示多少 / 共多少。 -->
      <div v-if="hasMore" class="diary-load-more">
        <n-button :loading="loadingMore" @click.stop="loadMore">
          加载更多（已显示 {{ diaries.length }} / {{ total }} 篇）
        </n-button>
      </div>
    </div>

    <!-- 只看不写（2026-12-11）：点卡片进预览，想改再点「编辑」。
         原来点卡片直接进编辑器，手机上用手滑列表很容易误触、把正文写成半截。 -->
    <n-modal v-model:show="showPreview" preset="card" style="max-width: 640px; width: 95vw;" :bordered="false">
      <template #header>
        <div class="preview-title-row">
          <span class="date-text">{{ formatFullDate(previewDiary?.entry_date || previewDiary?.record_date) }}</span>
          <span class="week-text">{{ getWeekInfo(previewDiary?.entry_date || previewDiary?.record_date || '') }}</span>
        </div>
      </template>
      <div v-if="previewLoading" class="preview-loading">
        <n-spin size="small" />
        <span>加载全文...</span>
      </div>
      <template v-else-if="previewDiary">
        <h3 v-if="previewDiary.title" class="preview-diary-title">{{ previewDiary.title }}</h3>
        <div class="preview-diary-meta">
          <span v-if="previewDiary.mood">{{ getMoodEmoji(previewDiary.mood) }} {{ getMoodLabel(previewDiary.mood) }}</span>
          <span>{{ formatTime(previewDiary.created_at) }}</span>
        </div>
        <!-- 复用 .diary-content-preview 的图片/宫格样式；点图仍可看大图 -->
        <div
          class="diary-content-preview preview-diary-content"
          @click="onContentImageClick"
          v-html="renderDiaryContent(previewDiary.content || previewDiary.note)"
        ></div>
      </template>
      <template #footer>
        <div class="preview-footer">
          <n-button quaternary type="error" @click="deleteDiary(previewDiary)">删除</n-button>
          <span class="preview-footer-spacer"></span>
          <n-button @click="showPreview = false">关闭</n-button>
          <n-button type="primary" @click="editFromPreview">编辑</n-button>
        </div>
      </template>
    </n-modal>

    <!-- 图片放大预览：宫格缩略按 cover 裁边，必须能点开看整张 -->
    <n-modal
      v-model:show="showImagePreview"
      preset="card"
      style="max-width: 96vw; width: auto;"
      :bordered="false"
      :closable="true"
    >
      <img v-if="previewImageSrc" :src="previewImageSrc" class="diary-image-full" />
    </n-modal>

    <!-- 写日记弹窗 -->
    <n-modal
      :show="showDiaryModal"
      preset="card"
      :title="editingDiary ? '编辑日记' : '写日记'"
      style="max-width: 600px; width: 95vw;"
      :mask-closable="false"
      @update:show="onDiaryModalShow"
      @after-leave="resetDiaryForm"
    >
      <div class="diary-form">
        <div class="form-group">
          <label>日期</label>
          <input
            type="date"
            class="diary-date-input"
            :value="diaryForm.record_date"
            @input="(e: Event) => diaryForm.record_date = (e.target as HTMLInputElement).value"
          />
        </div>
        <div class="form-group">
          <label>标题（可选）</label>
          <n-input
            v-model:value="diaryForm.title"
            placeholder="给今天起个标题..."
            :maxlength="MAX_TITLE_LEN"
            show-count
          />
        </div>
        <div class="form-group">
          <label>日记内容</label>
          <div v-if="editor" class="diary-toolbar">
            <n-button-group size="tiny">
              <n-button :type="editor.isActive('bold') ? 'primary' : 'default'" @click="editor.chain().focus().toggleBold().run()" title="加粗"><strong>B</strong></n-button>
              <n-button :type="editor.isActive('italic') ? 'primary' : 'default'" @click="editor.chain().focus().toggleItalic().run()" title="斜体"><em>I</em></n-button>
              <n-button :type="editor.isActive('heading', { level: 2 }) ? 'primary' : 'default'" @click="editor.chain().focus().toggleHeading({ level: 2 }).run()" title="标题2">H2</n-button>
              <n-button :type="editor.isActive('heading', { level: 3 }) ? 'primary' : 'default'" @click="editor.chain().focus().toggleHeading({ level: 3 }).run()" title="标题3">H3</n-button>
              <n-button :type="editor.isActive('bulletList') ? 'primary' : 'default'" @click="editor.chain().focus().toggleBulletList().run()" title="无序列表">• 列表</n-button>
              <n-button :type="editor.isActive('orderedList') ? 'primary' : 'default'" @click="editor.chain().focus().toggleOrderedList().run()" title="有序列表">1. 列表</n-button>
              <n-button :disabled="imageUploading" @click="handleInsertImage" title="插入图片">图片</n-button>
            </n-button-group>
          </div>
          <div class="diary-editor-wrapper">
            <EditorContent :editor="editor" class="diary-editor" />
          </div>
          <input ref="imageInputRef" type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" style="display:none" @change="onImageSelected" />
        </div>
        <div class="form-group">
          <label>心情</label>
          <div class="mood-selector">
            <button
              v-for="m in moodOptions"
              :key="m.value"
              class="mood-btn"
              :class="{ active: diaryForm.mood === m.value }"
              @click="diaryForm.mood = m.value"
            >
              {{ m.emoji }} {{ m.label }}
            </button>
          </div>
        </div>
      </div>
      <template #action>
        <n-button @click="closeDiaryModal()">取消</n-button>
        <n-button type="primary" :loading="saving" :disabled="imageUploading" @click="saveDiary">
          {{ imageUploading ? '图片上传中…' : (editingDiary ? '保存修改' : '保存日记') }}
        </n-button>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { NButton, NModal, NButtonGroup, NInput, NSpin, useMessage, useDialog } from 'naive-ui'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import AppIcon from '@/components/common/AppIcon.vue'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import { useRoute, useRouter } from 'vue-router'
import { usePregnancyStore } from '@/stores/pregnancy'
import { diaryApi } from '@/api/diary'
import client from '@/api/client'
import { getApiBase } from '@/utils/api-base'
import dayjs from 'dayjs'
import { calculateGestationalAge, gestationalAgeOn } from '@/utils/gestational'
import { getMoodEmoji as moodEmojiOf, getMoodLabel as moodLabelOf, MOOD_OPTIONS as moodOptions, parseServerTime } from '@/utils/format'
import { sanitizeDiaryHtml, isDiaryHtmlContent } from '@/utils/diary-html'
import { prepareDiaryImage } from '@/utils/image-compress'

const pregnancyStore = usePregnancyStore()
const message = useMessage()
const route = useRoute()
const router = useRouter()
// 删除确认走应用内对话框：手机 WebView 里原生 confirm 有时直接被吞掉 ⇒ 点了删除没反应也没提示
const dialog = useDialog()

const diaries = ref<any[]>([])
const loading = ref(false)
// 搜索/筛选触发的刷新：列表原地变淡，不整页换成「加载日记中…」（输入时每 300ms 闪一次很晃眼）
const refreshing = ref(false)
const showDiaryModal = ref(false)
const editingDiary = ref<any>(null)
const saving = ref(false)
const expandedDiaries = ref<Record<string, boolean>>({})
// 请求序号：搜索防抖/心情筛选/加载更多会并发，NAS 上的 sql.js 又是慢查询 ——
// 先发的请求可能后回来，把新结果覆盖成旧结果（列表看起来"筛选没生效"）
let listSeq = 0
let previewSeq = 0

// ====== 列表分页（2026-12-11）======
// 原先固定 page_size=100 且只请求第 1 页：第 101 篇起在界面上完全不存在，
// 也没有任何「还有更多」的提示 —— 用户会以为日记丢了。现在每页 20 条 + 显式加载更多。
const PAGE_SIZE = 20
const page = ref(1)
const total = ref(0)
const loadingMore = ref(false)
const hasMore = computed(() => diaries.value.length < total.value)
const deleting = ref(false)

// ====== 预览（点卡片只看不写，2026-12-11）======
const showPreview = ref(false)
const previewDiary = ref<any>(null)
const previewLoading = ref(false)
// 从对账卡跳过来时高亮的那一篇（`#/diary?focus=<id>`，第 175 轮）
const focusId = ref('')

// ====== 搜索 / 心情筛选（2026-12-11）======
// 日记是「翻旧账」型内容：20 篇以后没有搜索，找「那次说胎动」只能一直往下滚。
// 过滤放在服务端（列表本身就是分页的，只筛已加载的 20 条会漏）。
const keyword = ref('')
const moodFilter = ref<string | null>(null)
const hasActiveFilter = computed(() => !!keyword.value.trim() || !!moodFilter.value)
let keywordTimer: ReturnType<typeof setTimeout> | null = null

function toggleExpand(id: string) {
  expandedDiaries.value[id] = !expandedDiaries.value[id]
}

/** 从富文本HTML中提取纯文本（去除标签） */
function stripHtml(html: string): string {
  if (!html) return ''
  return html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim()
}

// 心情选项统一取自 utils/format 的共享常量

const gestationalAge = computed(() => {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  if (!lmp) return { weeks: 0, days: 0 }
  return calculateGestationalAge(lmp)
})
const gestationalWeeks = computed(() => gestationalAge.value.weeks)
const gestationalDays = computed(() => gestationalAge.value.days)
const daysUntilDue = computed(() => {
  if (!pregnancyStore.currentPregnancy?.due_date) return null
  // 原来是 Math.max(0, …)：过了预产期以后永远显示「0天后预产期」，
  // 宝妈 40 周+3 看到这句话会以为算错了。负数保留，交给 dueText 说人话。
  return dayjs(pregnancyStore.currentPregnancy.due_date).startOf('day').diff(dayjs().startOf('day'), 'day')
})
const dueText = computed(() => {
  if (daysUntilDue.value === null) return '预产期未设置'
  if (daysUntilDue.value >= 0) return `${daysUntilDue.value}天后预产期`
  return `已过预产期${-daysUntilDue.value}天`
})

const diaryForm = ref({
  record_date: dayjs().format('YYYY-MM-DD'),
  title: '',
  note: '',
  mood: 3,
})

// ====== 富文本编辑器（TipTap）：排版 + 图文混排 ======
const uploadedImages = ref<string[]>([])
const imageInputRef = ref<HTMLInputElement | null>(null)
// 图片上传中：此时保存会把「还没插进正文的那张图」永久丢掉（图在盘上、正文里没有 URL）
const imageUploading = ref(false)
// 与服务端 MAX_DIARY_TITLE 对齐：标题在卡片/PDF 里都是单行，放宽只会撑坏布局
const MAX_TITLE_LEN = 80
// 打开编辑器时的初始快照：用来判断「有没有没保存的东西」，误触关闭时先问一句
const initialHtml = ref('')
const initialTitle = ref('')

const editor = useEditor({
  content: '',
  extensions: [
    StarterKit,
    Image.configure({ HTMLAttributes: { class: 'diary-image' } }),
    Placeholder.configure({ placeholder: '记录今天的感受、宝宝的胎动、身体的变化...' }),
  ],
  onUpdate: ({ editor: e }) => {
    diaryForm.value.note = e.getHTML()
    syncImageUrls()
  },
})

function syncImageUrls() {
  const html = editor.value?.getHTML() || ''
  uploadedImages.value = [...html.matchAll(/<img[^>]+src=["']([^"']+)["']/gi)].map((m) => m[1])
}

/** 转义 HTML 特殊字符 */
function escapeHtml(s: string): string {
  return (s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * 净化 HTML —— 实现在 `utils/diary-html.ts`（DOMPurify 白名单，全前端唯一真源）。
 *
 * 🔴 原来是黑名单正则（删 script/style、删带引号的 on* 属性、替换带引号的
 * javascript:）—— 这类写法必然被绕过，实测即可击穿：
 *   · `<img src=x onerror=alert(1)>`     无引号 → `\son\w+\s*=\s*("[^"]*"|'[^']*')` 不匹配，原样保留
 *   · `<a href=javascript:alert(1)>`      无引号 → 只匹配带引号的，照样保留
 *   · `<svg onload=alert(1)>`、`<iframe srcdoc=…>`、实体编码的 `&#106;avascript:` …
 * 日记内容**可以来自导入的备份 JSON** ⇒ 别人给一份备份，用户打开日记页就执行脚本
 * （存储型 XSS）。2026-12-11 P3-4 把这段挪进 utils 后，「添加记录」弹窗也用同一份。
 */
const sanitizeHtml = sanitizeDiaryHtml

/** 判断内容是否为富文本 HTML（旧日记为纯文本） */
const isHtmlContent = isDiaryHtmlContent

// ====== 日记图片放大预览（2026-12-11）======
// 列表里的图是「有图」的存在感尺寸，细节必须能点开看 —— 尤其是宫格缩略会裁边，
// 不给全图入口等于让用户以为照片被裁没了。
const showImagePreview = ref(false)
const previewImageSrc = ref('')

function onContentImageClick(ev: MouseEvent) {
  const el = ev.target as HTMLElement | null
  if (!el || el.tagName !== 'IMG') return
  const src = el.getAttribute('src') || ''
  if (!src) return
  previewImageSrc.value = src
  showImagePreview.value = true
}

// ====== 相邻图片成组（2026-12-11：「日记插图占屏太大」的第二版） ======
// 用户拍板：连续插进来的多张图改成宫格缩略。做法是**渲染时成组**，不动库里的内容：
// 日记正文是 TipTap 内联节点（<img> 夹在 <p>/<br> 之间），只能在这里把
// 「连续 2 张以上、中间只有空白/空段落」的图收进一个 .diary-gallery 容器。
// 判据（护栏 verify_user_feedback_038 D2 段）：
//   · 2 张以上成组；中间隔了文字的**不许**成组（那是刻意分段说明，合并就读不懂了）；
//   · 单张图**不许**成组（单图要 retain 原尺寸，缩成小方块会像图坏了）；
//   · 组内每张保留原 src，另加 loading="lazy"；class 统一 diary-gallery-item。
const GALLERY_MIN_IMAGES = 2

function groupConsecutiveImages(html: string): string {
  if (!html || html.indexOf('<img') < 0) return html
  // 分隔符只认空白、空段落标签、换行标签；出现任何文字就断开这一组
  const SEP = '(?:\\s|(?:<p\\b[^>]*>|</p>|<br\\s*/?>))+'
  const runRe = new RegExp('<img\\b[^>]*>(?:' + SEP + '<img\\b[^>]*>)+', 'gi')
  const grouped = html.replace(runRe, (run: string) => {
    const imgs = run.match(/<img\b[^>]*>/gi) || []
    if (imgs.length < GALLERY_MIN_IMAGES) return run
    const inner = imgs
      .map((tag: string) => {
        let t = tag.replace(/\sclass="[^"]*"/i, '')
        t = t.replace(/^<img\b/i, '<img class="diary-gallery-item"')
        // 自闭合 <img ... /> 与普通 <img ...> 都要落到同一个收尾
        if (/\/>$/.test(t)) return t.replace(/\/>$/, ' loading="lazy">')
        return t.replace(/>$/, ' loading="lazy">')
      })
      .join('')
    return '<div class="diary-gallery">' + inner + '</div>'
  })
  // 组是块级容器，不能留在 <p> 里（<div> 落在 <p> 内会被浏览器拆成两个空段落，
  // 列表上会莫名多一行空白）。被掏空的图段落整段换成网格容器本身。
  return grouped.replace(/<p\b[^>]*>\s*(<div class="diary-gallery">[\s\S]*?<\/div>)\s*<\/p>/gi, '$1')
}

/** 列表/预览渲染：HTML 直接净化输出，纯文本则保留换行 */
function renderDiaryContent(raw: string): string {
  if (!raw) return ''
  if (isHtmlContent(raw)) return groupConsecutiveImages(sanitizeHtml(raw))
  return escapeHtml(raw).replace(/\n/g, '<br>')
}

/** 编辑时回填编辑器：HTML 净化，纯文本包裹为段落并保留换行 */
function toEditorContent(raw: string): string {
  if (!raw) return ''
  if (isHtmlContent(raw)) return sanitizeHtml(raw)
  return '<p>' + escapeHtml(raw).replace(/\n/g, '<br>') + '</p>'
}

/** 取纯文本长度，用于"展开全文"判断 */
function plainTextLength(diary: any): number {
  const raw = diary.content || diary.note || ''
  if (!raw) return 0
  return raw.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim().length
}

/** 点击插入图片按钮 */
function handleInsertImage() {
  imageInputRef.value?.click()
}

/** 图片上传并插入编辑器 */
async function onImageSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (imageUploading.value) {
    input.value = ''
    return
  }
  imageUploading.value = true
  // 用 loading 句柄关掉自己：destroyAll 会把刚弹的「图片已插入」一起灭掉（只闪一帧）
  const loadingMsg = message.loading('正在上传图片...', { duration: 0 })
  try {
    // 大于 5MB 的手机实拍原图先在本地自动压缩再传；<= 5MB 原样上传，不重编码不损画质
    const prepared = await prepareDiaryImage(file)
    const formPayload = new FormData()
    formPayload.append('file', prepared.file, prepared.file.name)
    const res: any = await client.post('/daily-records/diary-image', formPayload, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    })
    if (res.code === 0 && res.data?.url) {
      // 上传期间用户确认放弃了草稿：编辑器已关，别再往看不见的编辑器里插图
      if (!showDiaryModal.value) {
        message.warning('编辑器已关闭，这张图没有插入')
        return
      }
      // 用网关前缀拼完整地址（开发/生产环境都能加载）
      const fullUrl = getApiBase() + res.data.url.replace(/^\/api\/v1/, '')
      editor.value?.chain().focus().setImage({ src: fullUrl }).run()
      message.success(prepared.compressed ? '图片已自动压缩并插入' : '图片已插入')
    } else {
      message.error(res.message || '图片上传失败')
    }
  } catch (err: any) {
    message.error(err?.message || '图片上传失败')
  } finally {
    loadingMsg.destroy()
    imageUploading.value = false
    input.value = ''
  }
}

/** 列表排序：日期倒序；同一天按创建时间倒序（只按 entry_date 排，同一天两篇先后不确定） */
function compareDiary(a: any, b: any) {
  const da = a.entry_date || a.record_date || ''
  const db_ = b.entry_date || b.record_date || ''
  // 有日期的排前面，空日期排最后
  if (!da && !db_) return 0
  if (!da) return 1
  if (!db_) return -1
  if (da !== db_) return da < db_ ? 1 : -1
  return String(b.created_at || '').localeCompare(String(a.created_at || ''))
}

async function fetchDiaryPage(p: number) {
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid) throw new Error('请先创建孕期档案')
  const params: any = { page: p, page_size: PAGE_SIZE }
  const kw = keyword.value.trim()
  if (kw) params.keyword = kw
  if (moodFilter.value) params.mood = moodFilter.value
  const res: any = await diaryApi.list(pid, params)
  if (res.code !== 0) throw new Error(res.message || '加载日记失败')
  const data = res.data || {}
  const raw = data.items || data.list || (Array.isArray(data) ? data : [])
  return { items: Array.isArray(raw) ? raw : [], total: Number(data.total) || 0 }
}

async function loadDiaries() {
  if (!pregnancyStore.currentPregnancy?.id) return
  const seq = ++listSeq
  // 已有内容时只做"变淡刷新"，不把列表换成整页 spinner
  if (diaries.value.length) refreshing.value = true
  else loading.value = true
  try {
    // 使用独立的日记 API（diary_entry 表），不是 daily-record
    const { items, total: t } = await fetchDiaryPage(1)
    // 期间又发起了新的筛选请求：这次结果已经过时，丢弃（否则旧结果盖掉新结果）
    if (seq !== listSeq) return
    page.value = 1
    total.value = t || items.length
    diaries.value = items.slice().sort(compareDiary)
  } catch (e: any) {
    console.error('[Diary] load error:', e)
    if (seq === listSeq) message.error(e?.message || '加载日记失败')
  } finally {
    if (seq === listSeq) {
      loading.value = false
      refreshing.value = false
    }
  }
}

/** 加载下一页并追加（失败不改变已显示的内容，只提示重试） */
async function loadMore() {
  if (loadingMore.value || !hasMore.value) return
  const seq = ++listSeq
  loadingMore.value = true
  try {
    const next = page.value + 1
    const { items, total: t } = await fetchDiaryPage(next)
    // 翻页途中换了筛选条件/刷新了列表：这一页属于旧条件，追加进去会混进不相干的日记
    if (seq !== listSeq) return
    page.value = next
    if (t) total.value = t
    const seen = new Set(diaries.value.map((d: any) => d.id))
    const fresh = items.filter((d: any) => !seen.has(d.id))
    diaries.value = diaries.value.concat(fresh).sort(compareDiary)
    // 服务端说还有、但这一页空了：以实际条数为准，别让按钮永远点得下去
    if (!items.length) total.value = diaries.value.length
  } catch (e) {
    if (seq === listSeq) message.error('加载更多失败，请重试')
  } finally {
    loadingMore.value = false
  }
}

function openNewDiary() {
  editingDiary.value = null
  diaryForm.value = {
    record_date: dayjs().format('YYYY-MM-DD'),
    title: '',
    note: '',
    mood: 3,
  }
  uploadedImages.value = []
  initialTitle.value = ''
  nextTick(() => {
    editor.value?.commands.setContent('')
    initialHtml.value = editor.value?.getHTML() || ''
  })
  showDiaryModal.value = true
}

async function editDiary(diary: any) {
  // 🔴 列表接口为了不让超长正文拖垮渲染，返回的是 20000 字**截断预览**
  //    （带 content_truncated=true）。拿它填编辑器再保存，会把后半篇永久写没。
  //    截断时按 id 取全文；取不到就别进编辑，宁可少一个入口也不能覆盖用户数据。
  let content = diary.content || diary.note || ''
  if (diary.content_truncated) {
    try {
      const res: any = await diaryApi.get(diary.id)
      if (res?.code !== 0 || typeof res.data?.content !== 'string') {
        message.error('日记全文加载失败，为避免覆盖原文，暂不进入编辑')
        return
      }
      content = res.data.content
    } catch (e: any) {
      message.error('日记全文加载失败，为避免覆盖原文，暂不进入编辑')
      return
    }
  }
  editingDiary.value = diary
  diaryForm.value = {
    record_date: diary.entry_date || diary.record_date || dayjs().format('YYYY-MM-DD'),
    title: diary.title || '',
    note: content,
    mood: diary.mood || 3,
  }
  uploadedImages.value = []
  initialTitle.value = diaryForm.value.title
  nextTick(() => {
    editor.value?.commands.setContent(toEditorContent(content))
    syncImageUrls()
    // 快照要取「净化 + 回填之后」的 HTML：否则一打开就被判成有未保存改动
    initialHtml.value = editor.value?.getHTML() || ''
  })
  showDiaryModal.value = true
}

/**
 * 日记是否算「有内容」：有文字，或者有图片，都行。
 * 只插一张 B超图不写字是很常见的用法，旧逻辑「getText() 为空就拦」会把这类日记挡在门外。
 */
function diaryHasBody(html: string, text: string): boolean {
  return !!String(text || '').trim() || /<img\b/i.test(String(html || ''))
}

async function saveDiary() {
  // 上传中的图还没进正文：这时保存，图留在盘上但日记里没有它 —— 用户会以为图丢了
  if (imageUploading.value) {
    message.warning('图片还在上传，等插入完成再保存')
    return
  }
  const html = editor.value?.getHTML() || ''
  const textContent = editor.value?.getText()?.trim() || ''
  if (!diaryHasBody(html, textContent)) {
    message.warning('写点内容，或者插入一张图片')
    return
  }
  if (!pregnancyStore.currentPregnancy?.id) {
    message.warning('请先创建孕期档案')
    return
  }

  saving.value = true
  try {
    // 日记使用 diary_entry 表，字段名：entry_date / content（不是 record_date / note）
    const data = {
      pregnancy_id: pregnancyStore.currentPregnancy.id,
      entry_date: diaryForm.value.record_date,
      title: diaryForm.value.title || '',
      // 直接取编辑器当前 HTML：别依赖 diaryForm.note 是否被 onUpdate 同步过（setContent 默认不触发）
      content: html,
      mood: String(diaryForm.value.mood),
      image_urls: uploadedImages.value,
    }

    if (editingDiary.value) {
      await diaryApi.update(editingDiary.value.id, data)
      message.success('日记已更新')
    } else {
      await diaryApi.create(data)
      message.success('日记已保存')
    }

    closeDiaryModal(true)
    // 保存后清掉筛选：否则新写的日记/刚改的日记可能被当前关键词挡在结果外，
    // 用户会以为「没保存上」（存储上确实是好的，只是被筛掉了）。
    keyword.value = ''
    moodFilter.value = null
    await loadDiaries()
  } catch (e: any) {
    console.error('[Diary] save error:', e?.message || e)
    message.error(e?.message || '保存失败，请重试')
  } finally {
    saving.value = false
  }
}

/**
 * 这篇日记正文里带几张「已经在 NAS 上」的插图（第 173 轮）。
 *
 * 删除日记时服务端会把这些文件一起从 NAS 上删掉（`services/diary-images.js` 的
 * `cleanupUnused`），但确认框原先只说「无法恢复」，用户不会想到相册里那几张也一起没了。
 * 这里按「正文 <img src> + image_urls」两处一起认，取文件名去重（同一张图两处存的名字相同）。
 */
function diaryImageCount(diary: any): number {
  const names = new Set<string>()
  const addFrom = (src: any) => {
    const s = String(src || '').split('?')[0].split('#')[0]
    if (!s || s.startsWith('pj-pending://')) return
    const base = s.split('/').pop() || ''
    if (base) names.add(base)
  }
  let urls: any = diary?.image_urls
  if (typeof urls === 'string') {
    try { urls = JSON.parse(urls) } catch { urls = [] }
  }
  if (Array.isArray(urls)) urls.forEach(addFrom)
  const re = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi
  const html = String(diary?.content || '')
  let m: RegExpExecArray | null
  while ((m = re.exec(html)) !== null) addFrom(m[1] || m[2] || '')
  return names.size
}

/** 点「删除」只负责弹确认框；真正发 DELETE 的只有 doDeleteDiary（没有旁路） */
function deleteDiary(diary: any) {
  if (!diary || deleting.value) return
  const when = formatFullDate(diary.entry_date || diary.record_date)
  const imgs = diaryImageCount(diary)
  const base = `${when}${diary.title ? `《${diary.title}》` : ''}的日记删除后无法恢复。`
  try {
    dialog.warning({
      title: '删除这篇日记？',
      content: base + (imgs ? `正文里的 ${imgs} 张插图也会一起从 NAS 删除。` : ''),
      positiveText: '删除',
      negativeText: '取消',
      // 破坏性操作给红色主按钮，避免顺手点成默认高亮的那个
      positiveButtonProps: { type: 'error' },
      onPositiveClick: () => { void doDeleteDiary(diary) },
    })
  } catch (e) {
    // 弹框本身抛错（provider 缺失等）时也要说人话；绝不能在 catch 里直接删
    message.error('确认框没能打开，请刷新页面后重试')
    console.error('[Diary] 打开删除确认框失败', e)
  }
}

async function doDeleteDiary(diary: any) {
  if (deleting.value) return
  deleting.value = true
  try {
    await diaryApi.delete(diary.id)
    message.success('日记已删除')
    // 从预览里删的：预览必须关掉，否则屏幕上还挂着一篇已经不存在的日记
    previewSeq++ // 作废还在路上的全文请求（否则它回来后会把已删的日记塞回预览）
    showPreview.value = false
    previewDiary.value = null
    await loadDiaries()
  } catch (e) {
    message.error('删除失败，请重试')
  } finally {
    deleting.value = false
  }
}

function viewDiary(diary: any) {
  previewDiary.value = diary
  showPreview.value = true
  // 列表只带 20000 字预览：预览页要给人看"整篇"，截断时必须按 id 取全文，
  // 否则用户点开看到的和列表一样是半篇（还会以为日记被截了）。
  if (!diary.content_truncated) return
  const seq = ++previewSeq
  previewLoading.value = true
  void (async () => {
    try {
      const res: any = await diaryApi.get(diary.id)
      // 期间又点开了另一篇 / 预览已关：别把上一篇的全文盖到当前预览上
      if (seq !== previewSeq || !showPreview.value) return
      if (res.code === 0 && res.data) {
        previewDiary.value = { ...diary, ...res.data }
      } else {
        message.error(res.message || '日记内容加载失败')
      }
    } catch (e) {
      if (seq === previewSeq) message.error('日记内容加载失败，请重试')
    } finally {
      if (seq === previewSeq) previewLoading.value = false
    }
  })()
}

/**
 * 对账卡「去那篇日记」跳过来（`#/diary?focus=<id>`，第 175 轮）。
 *
 * 背景：NAS 上少一张日记插图时，对账卡只报不修（自动删正文会连用户的字一起丢），
 * 所以卡片必须能把人送到那一篇，否则「2026-12-13 r15 para」这种明细等于让人自己翻。
 */
async function openFocusFromQuery() {
  const raw = route.query.focus
  const id = String(Array.isArray(raw) ? raw[0] : raw || '').trim()
  if (!id) return
  focusId.value = id
  // 清掉 query：之后刷新 / 从别的 tab 回来不该再弹一次
  void router.replace({ path: '/diary' })

  const hit = diaries.value.find((d) => d.id === id)
  if (hit) {
    scrollToFocus()
    viewDiary(hit)
    return
  }
  // 不在第一页（老日记）时按 id 单取；取不到就说清是「删了」还是「网不通」
  try {
    const res: any = await diaryApi.get(id)
    if (res.code === 0 && res.data) {
      viewDiary({ ...res.data })
    } else {
      message.warning('那篇日记在 NAS 上已经不在了（可能已经被删掉）')
    }
  } catch (e: any) {
    const notFound = /40(3|4)|不存在|未找到/i.test(String(e?.message || ''))
    message.warning(notFound ? '那篇日记在 NAS 上已经不在了（可能已经被删掉）' : '那篇日记没能打开：网络不通，回头再试一次')
  }
}

/** 把高亮那篇滚到视野中间（预览弹窗关掉后一眼能看到是哪一篇） */
function scrollToFocus() {
  void nextTick(() => {
    const el = document.querySelector('.diary-card.is-focus') as HTMLElement | null
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
}

/** 预览 → 编辑：先关预览再进编辑器，避免两个弹窗叠在一起 */
function editFromPreview() {  const d = previewDiary.value
  previewSeq++ // 让还在路上的全文请求作废
  showPreview.value = false
  if (d) void editDiary(d)
}

/** 搜索输入防抖：每敲一个字都请求一次会把 NAS 上的 sql.js 打满 */
function onKeywordInput() {
  if (keywordTimer) clearTimeout(keywordTimer)
  keywordTimer = setTimeout(() => { void loadDiaries() }, 300)
}

/** 点已选中的心情再点一次 = 取消该筛选（手机上少一个「全部」来回点） */
function setMoodFilter(v: string | null) {
  moodFilter.value = v !== null && moodFilter.value === v ? null : v
  void loadDiaries()
}

function clearFilters() {
  keyword.value = ''
  moodFilter.value = null
  void loadDiaries()
}

function resetDiaryForm() {
  editingDiary.value = null
  diaryForm.value = {
    record_date: dayjs().format('YYYY-MM-DD'),
    title: '',
    note: '',
    mood: 3,
  }
  uploadedImages.value = []
  imageUploading.value = false
  initialHtml.value = ''
  initialTitle.value = ''
  editor.value?.commands.setContent('')
}

/**
 * 这次编辑有没有「没落盘的东西」。
 * 判据只认真正会被丢掉的部分：正文（文字或图片）、标题。日期/心情随正文一起丢弃，
 * 单独改个日期就弹确认只会让人烦。
 */
function hasUnsavedDraft(): boolean {
  if (imageUploading.value) return true
  if ((diaryForm.value.title || '') !== initialTitle.value) return true
  const html = editor.value?.getHTML() || ''
  if (html === initialHtml.value) return false
  // TipTap 清空后给的是 <p></p>，不能当成"写了东西"
  return diaryHasBody(html, stripHtml(html))
}

/**
 * 关编辑器（取消按钮 / 右上角 X / 点遮罩都走这里）。
 * 手机上一滑就可能点到遮罩，写了半小时的日记不该这么没。
 */
function closeDiaryModal(force = false) {
  if (!force && hasUnsavedDraft()) {
    dialog.warning({
      title: '放弃这篇日记？',
      content: '现在关掉的话，这次写的内容不会保存。',
      positiveText: '放弃',
      negativeText: '继续写',
      positiveButtonProps: { type: 'error' },
      onPositiveClick: () => { showDiaryModal.value = false },
    })
    return
  }
  showDiaryModal.value = false
}

/** n-modal 主动要关（X / Esc / 遮罩）时先过一道确认 */
function onDiaryModalShow(v: boolean) {
  if (v) showDiaryModal.value = true
  else closeDiaryModal()
}

function formatFullDate(dateStr: string): string {
  // 历史/导入数据里 entry_date 可能是空串，dayjs('') 会格式化出「Invalid Date」
  const d = dayjs(dateStr)
  return d.isValid() ? d.format('YYYY年M月D日') : '日期未填'
}

function formatTime(dateStr: string): string {
  if (!dateStr) return ''
  // created_at 是后端 SQLite datetime('now') 存的 UTC 串，无时区标记，必须按 UTC 解析
  return parseServerTime(dateStr).format('HH:mm')
}

/**
 * 这篇日记写在孕几周 —— 参照系是**日记的日期**，不是今天。
 *
 * 🔴 旧实现把「日记日期」当成末次月经传给 calculateGestationalAge：
 *   每条日记都显示「孕0周」，越老的日记周数越大（2026-12-11 真机截图：
 *   9 月 26 日的日记显示「孕10周」，按 LMP 9/1 实际是孕3周）。
 */
function getWeekInfo(dateStr: string): string {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  if (!lmp) return '--'
  const age = gestationalAgeOn(lmp, dateStr || dayjs().format('YYYY-MM-DD'))
  if (!age.valid) return '--'
  if (age.beforePregnancy) return '孕前'
  return `孕${age.weeks}周`
}

/** 悬浮提示里给到「周+天」，卡片上只留周数（手机上不占位） */
function getWeekTooltip(dateStr: string): string {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  if (!lmp) return ''
  const age = gestationalAgeOn(lmp, dateStr || dayjs().format('YYYY-MM-DD'))
  if (!age.valid) return ''
  if (age.beforePregnancy) return '这天早于末次月经'
  return `孕${age.weeks}周+${age.days}天`
}

// 心情 emoji 与文案都不在本页另抄映射（此前 6 个文件各抄一份，字符已出现漂移），
// 统一取自 utils/format 的唯一真源；兜底沿用本页原有的 '😐'
function getMoodEmoji(mood: string | number): string {
  return moodEmojiOf(mood, '😐')
}

function getMoodLabel(mood: string | number): string {
  return moodLabelOf(mood)
}

onMounted(async () => {
  if (!pregnancyStore.currentPregnancy) {
    await pregnancyStore.fetchActivePregnancy()
  }
  // 等列表落地再按 focus 定位，否则 diaries 还是空的（会把第一页命中的那篇误判成「不在列表里」）
  await loadDiaries()
  void openFocusFromQuery()
})

onBeforeUnmount(() => {
  editor.value?.destroy()
})
</script>

<style scoped>
.diary-view {
  max-width: 800px;
  margin: 0 auto;
  padding: 16px;
}

.diary-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
}

.diary-header-left {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.diary-pregnancy-info {
  font-size: 13px;
  color: var(--primary-color, #c44680);
  font-weight: 500;
}

.diary-header h2 {
  font-size: 22px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
  margin: 0;
}

.diary-loading {
  text-align: center;
  padding: 60px 20px;
}

.diary-loading p {
  margin-top: 16px;
  color: var(--text-hint, #94a3b8);
}

.diary-empty {
  text-align: center;
  padding: 80px 20px;
  background: var(--bg-card, #ffffff);
  border-radius: 16px;
  box-shadow: 0 1px 4px rgba(0,0,0,.06);
}

.empty-icon {
  font-size: 64px;
  display: block;
  margin-bottom: 16px;
}

.diary-empty h3 {
  font-size: 20px;
  color: var(--text-color, #1e293b);
  margin: 0 0 8px;
}

.diary-empty p {
  color: var(--text-hint, #94a3b8);
  margin: 0 0 24px;
}

.diary-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

/* 搜索/筛选的"原地刷新"：变淡 + 禁点，避免旧结果被误点开 */
.diary-list.is-refreshing {
  opacity: 0.55;
  pointer-events: none;
  transition: opacity 0.15s ease;
}

.diary-load-more {
  display: flex;
  justify-content: center;
  padding: 8px 0 4px;
}

/* 搜索 / 心情筛选（2026-12-11） */
.diary-toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
}

.toolbar-search-icon {
  font-size: 13px;
  opacity: 0.6;
}

.mood-filter {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.mood-filter::-webkit-scrollbar { display: none; }

.mood-chip {
  flex: none;
  height: 28px;
  padding: 0 10px;
  border-radius: 14px;
  border: 1px solid var(--border-color, #e2e8f0);
  background: var(--bg-card);
  font-size: 13px;
  line-height: 26px;
  color: var(--text-secondary, #64748b);
  cursor: pointer;
}
.mood-chip.active {
  border-color: var(--primary-color, #c44680);
  background: var(--bg-tint-pink, #fdf4ff);
  color: var(--primary-color, #c44680);
  font-weight: 600;
}

/* 只读预览 */
.preview-title-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.preview-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 24px 0;
  font-size: 13px;
  color: var(--text-secondary, #64748b);
}

.preview-diary-title {
  font-size: 17px;
  font-weight: 700;
  line-height: 1.5;
  margin: 0 0 6px;
  color: var(--text-color, #1e293b);
  overflow-wrap: anywhere;
}

.preview-diary-meta {
  display: flex;
  gap: 12px;
  margin-bottom: 10px;
  font-size: 12px;
  color: var(--text-secondary, #64748b);
}

.preview-diary-content {
  max-height: 62vh;
  overflow-y: auto;
  margin-bottom: 0;
}

.preview-footer {
  display: flex;
  align-items: center;
  gap: 8px;
}

.preview-footer-spacer {
  flex: 1;
}

.diary-card {
  background: var(--bg-card, #ffffff);
  border-radius: 14px;
  padding: 20px;
  box-shadow: 0 1px 4px rgba(0,0,0,.06);
  cursor: pointer;
  transition: transform 0.2s, box-shadow 0.2s;
}

.diary-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0,0,0,.1);
}

/* 从对账卡「去那篇日记」跳过来的那一篇（第 175 轮）：关掉预览弹窗后要一眼认出是哪篇 */
.diary-card.is-focus {
  box-shadow: 0 0 0 2px var(--primary-color), 0 4px 12px rgba(0,0,0,.1);
}

.diary-date-header {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-bottom: 12px;
  padding-bottom: 8px;
  border-bottom: 1px dashed var(--border-color, #e2e8f0);
}

/* 日期行：左日期、右「心情 + 孕周」；标题另起一行，不再被挤到边缘裁掉 */
.diary-date-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.diary-badges {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}

.date-text {
  font-size: 15px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}

.week-text {
  font-size: 12px;
  color: var(--primary-color, #c44680);
  font-weight: 600;
  background: var(--bg-tint-pink, #fdf4ff);
  padding: 2px 8px;
  border-radius: 8px;
  white-space: nowrap;
}

.diary-title {
  font-size: 15px;
  font-weight: 600;
  line-height: 1.5;
  color: var(--text-color, #1e293b);
  margin: 0;
  overflow-wrap: anywhere;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.diary-mood-emoji {
  font-size: 20px;
  filter: drop-shadow(0 1px 2px rgba(0,0,0,0.1));
}

.diary-content-preview {
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-secondary, #64748b);
  margin-bottom: 12px;
}
.diary-content-preview.collapsed {
  display: -webkit-box;
  -webkit-line-clamp: 10;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.diary-expand-btn {
  font-size: 12px; color: var(--primary-color, #c44680); cursor: pointer;
  background: none; border: none; padding: 0; margin-top: 4px;
}
.diary-expand-btn:hover { text-decoration: underline; }

.diary-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.diary-time {
  font-size: 12px;
  color: var(--text-hint, #94a3b8);
}

.diary-actions {
  display: flex;
  gap: 4px;
}

.diary-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.diary-date-input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 8px;
  font-size: 14px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.2s;
}
.diary-date-input:focus {
  border-color: var(--primary-color, #c44680);
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.form-group label {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary, #64748b);
}

.mood-selector {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.mood-btn {
  padding: 6px 12px;
  border: 1.5px solid var(--border-color, #e2e8f0);
  border-radius: 20px;
  background: transparent;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s ease;
  color: var(--text-color, #1e293b);
}

.mood-btn:hover {
  border-color: var(--primary-color, #c44680);
}

.mood-btn.active {
  background: var(--primary-color, #c44680);
  color: #fff;
  border-color: var(--primary-color, #c44680);
}

/* ====== 富文本编辑器 ====== */
.diary-toolbar {
  margin-bottom: 8px;
}
.diary-toolbar :deep(.n-button-group) {
  flex-wrap: wrap;
  gap: 2px;
}
.diary-toolbar :deep(.n-button) {
  font-size: 12px;
  padding: 0 8px;
  min-width: 32px;
}
.diary-editor-wrapper {
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 8px;
  overflow: hidden;
}
.diary-editor {
  min-height: 220px;
  max-height: 420px;
  overflow-y: auto;
  padding: 12px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-color, #1e293b);
  outline: none;
}
.diary-editor :deep(.tiptap p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  color: var(--text-hint, #94a3b8);
  pointer-events: none;
  height: 0;
}
.diary-editor :deep(.tiptap) { outline: none; }
.diary-editor :deep(.tiptap h2) { font-size: 18px; font-weight: 600; margin: 16px 0 8px; }
.diary-editor :deep(.tiptap h3) { font-size: 16px; font-weight: 600; margin: 12px 0 6px; }
.diary-editor :deep(.tiptap p) { margin: 4px 0; }
.diary-editor :deep(.tiptap ul) { list-style: disc; padding-left: 20px; margin: 4px 0; }
.diary-editor :deep(.tiptap ol) { list-style: decimal; padding-left: 20px; margin: 4px 0; }
.diary-editor :deep(.tiptap li) { margin: 2px 0; }
.diary-editor :deep(.tiptap img.diary-image),
.diary-editor :deep(.tiptap img) {
  /* 2026-12-11 用户反馈：「日记里插图后占屏太大」。
     编辑区再收一档到 200px 高：写日记时光标不能被两张竖图顶出屏幕。 */
  max-width: min(100%, 300px);
  max-height: 200px;
  object-fit: contain;
  height: auto;
  border-radius: 6px;
  margin: 8px 0;
}
.diary-editor :deep(.tiptap strong) { font-weight: 600; }
.diary-editor :deep(.tiptap em) { font-style: italic; }

/* ====== 列表渲染（图文混排内容） ====== */
.diary-truncated-tip {
  font-size: 12px;
  color: var(--text-secondary, #64748b);
  margin: 6px 0;
}
.diary-content-preview :deep(h2) { font-size: 17px; font-weight: 600; margin: 12px 0 6px; }
.diary-content-preview :deep(h3) { font-size: 15px; font-weight: 600; margin: 10px 0 4px; }
.diary-content-preview :deep(p) { margin: 4px 0; }
.diary-content-preview :deep(ul) { list-style: disc; padding-left: 20px; margin: 4px 0; }
.diary-content-preview :deep(ol) { list-style: decimal; padding-left: 20px; margin: 4px 0; }
.diary-content-preview :deep(li) { margin: 2px 0; }
.diary-content-preview :deep(.diary-image),
.diary-content-preview :deep(img) {
  /* 列表里单张图再收一档：日记卡片只做「有图」的存在感，细节留给点开看大图 */
  max-width: min(100%, 420px);
  max-height: 240px;
  object-fit: contain;
  height: auto;
  border-radius: 6px;
  margin: 8px 0;
  cursor: zoom-in;
}
/* 宫格缩略（2026-12-11）：连续 2 张以上合成网格，等比小方块 + cover 裁边。
   注意必须排在单图规则之后并加 .diary-gallery 前缀，否则 max-width/max-height 会盖回来。 */
.diary-content-preview :deep(.diary-gallery) {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(96px, 1fr));
  gap: 6px;
  margin: 8px 0;
  max-width: min(100%, 420px);
}
.diary-content-preview :deep(.diary-gallery img) {
  width: 100%;
  height: auto;
  aspect-ratio: 1 / 1;
  max-width: none;
  max-height: none;
  object-fit: cover;
  border-radius: 10px;
  margin: 0;
  cursor: zoom-in;
}
.diary-image-full {
  display: block;
  max-width: 92vw;
  max-height: 80vh;
  object-fit: contain;
  margin: 0 auto;
}
.diary-content-preview :deep(strong) { font-weight: 600; }
.diary-content-preview :deep(em) { font-style: italic; }

@media (max-width: 768px) {
  .diary-view {
    padding: 12px;
  }
  
  .diary-header h2 {
    font-size: 18px;
  }
  
  .diary-card {
    padding: 16px;
  }
  
  .date-text {
    font-size: 14px;
  }
}
</style>
