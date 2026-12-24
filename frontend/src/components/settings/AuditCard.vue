<template>
  <!--
    设置页「数据对账」（网页端，第 171 轮）。

    【为什么网页端这一张跟 App 那张不一样】
    App 那张比的是「手机本地库 ↔ NAS 全量快照」，网页端没有本地库，照抄只会得到一张
    永远「全部对齐」的假卡。这里比的是 NAS 自身：孤儿行（所属档案/父行已经没了）、
    没有版本号的行（增量拉取永远扫不到，手机收不到）、同一天多行、过期删除留痕
    （会让手机把自己那份删掉）、文件索引指向不存在的文件。
    「手机本地有没有没上来的」那部分只有手机看得到，卡片底部直接把这句话写清楚。
  -->
  <div class="ad">
    <div class="ad-actions">
      <n-button type="primary" :loading="loading" @click="run()">
        {{ report ? '重新巡检' : '开始巡检' }}
      </n-button>
      <n-button :disabled="!report || loading" @click="clear">清空</n-button>
      <span v-if="report" class="ad-meta">{{ report.generated_at }} 巡检 · {{ report.took_ms }} ms</span>
      <span v-else-if="error" class="ad-meta ad-error">{{ error }}</span>
    </div>

    <template v-if="report">
      <div class="ad-stats">
        <div class="ad-stat">
          <div class="ad-num">{{ report.total_rows }}</div>
          <div class="ad-label">NAS 行数</div>
        </div>
        <div class="ad-stat" :class="{ warn: report.issue_count > 0 }">
          <div class="ad-num">{{ report.issue_count }}</div>
          <div class="ad-label">待处理问题</div>
        </div>
        <div class="ad-stat" :class="{ warn: report.conflicts > 0 }">
          <div class="ad-num">{{ report.conflicts }}</div>
          <div class="ad-label">同步冲突</div>
        </div>
      </div>

      <div v-if="report.conflicts > 0" class="ad-row">
        <span class="ad-row-text">{{ report.conflicts }} 条手机与 NAS 改到了同一行，等人在「同步冲突」里选版本。</span>
        <n-button size="tiny" @click="$emit('open-conflicts')">去处理</n-button>
      </div>

      <div v-if="report.issue_count === 0" class="ad-clean">
        NAS 这边没有发现问题：没有孤儿行、没有缺版本号的行、没有同一天重复、没有过期留痕。
      </div>

      <!-- ① 孤儿行 -->
      <div v-for="g in report.issues.orphan" :key="'orphan-' + g.table" class="ad-issue">
        <div class="ad-issue-head">
          <span class="ad-issue-title">孤儿行 · {{ g.label }}</span>
          <n-tag type="error" size="small" :bordered="false">{{ g.count }} 条</n-tag>
        </div>
        <div class="ad-issue-body">
          {{ g.why }}。网页上按档案过滤后看不见它们，手机下次拉取拿到却点开是空的。
          <div class="ad-samples">{{ samples(g.rows) }}</div>
        </div>
        <n-popconfirm @positive-click="fixOrphan(g)">
          <template #trigger>
            <n-button size="small" type="error" :loading="busy === 'orphan:' + g.table">删掉这 {{ g.count }} 条孤儿行</n-button>
          </template>
          删除会写「已删除」留痕，手机下次同步也会跟着删掉这几条。确定？
        </n-popconfirm>
      </div>

      <!-- ② 没有版本号 -->
      <div v-if="report.issues.stamp.length" class="ad-issue">
        <div class="ad-issue-head">
          <span class="ad-issue-title">没有版本号的行</span>
          <n-tag type="warning" size="small" :bordered="false">{{ stampTotal }} 条</n-tag>
        </div>
        <div class="ad-issue-body">
          增量拉取按「版本号 ≥ 上次拉到的位置」取数据，这些行没有版本号 ⇒ NAS 上明明有，手机永远收不到。
          <div v-for="g in report.issues.stamp" :key="'stamp-' + g.table" class="ad-samples">
            {{ g.label }}：{{ samples(g.rows) }}
          </div>
        </div>
        <n-button size="small" type="primary" :loading="busy === 'stamp'" @click="fixStamp">
          补上这 {{ stampTotal }} 条的版本号
        </n-button>
      </div>

      <!-- ③ 同一天重复 -->
      <div v-for="g in report.issues.dup" :key="'dup-' + g.table" class="ad-issue">
        <div class="ad-issue-head">
          <span class="ad-issue-title">同一天多行 · {{ g.label }}</span>
          <n-tag type="warning" size="small" :bordered="false">多出 {{ g.count }} 条</n-tag>
        </div>
        <div class="ad-issue-body">
          {{ g.why }}。
          <div v-for="grp in g.groups" :key="grp.key" class="ad-samples">
            {{ grp.caption }}：{{ grp.ids.map((x) => x.id.slice(0, 8)).join(' / ') }}
          </div>
        </div>
        <n-popconfirm @positive-click="fixDup(g)">
          <template #trigger>
            <n-button size="small" type="warning" :loading="busy === 'dup:' + g.table">合并这 {{ g.groups.length }} 组</n-button>
          </template>
          保留最新那条，只把其它条里「保留那条空着」的字段补进去，已有值绝不被覆盖；多余的会删掉并写留痕。确定？
        </n-popconfirm>
      </div>

      <!-- ④ 过期删除留痕 -->
      <div v-if="report.issues.tombstone.length" class="ad-issue">
        <div class="ad-issue-head">
          <span class="ad-issue-title">过期删除留痕</span>
          <n-tag type="error" size="small" :bordered="false">{{ report.issues.tombstone.length }} 条</n-tag>
        </div>
        <div class="ad-issue-body">
          留痕里记着「这条删了」，可 NAS 上它其实还在 —— 手机一拉就会把自己那份删掉，两端永久不一致。
          <div class="ad-samples">{{ tombstoneText }}</div>
        </div>
        <n-popconfirm @positive-click="fixTombstone">
          <template #trigger>
            <n-button size="small" type="error" :loading="busy === 'tombstone'">清掉这 {{ report.issues.tombstone.length }} 条留痕</n-button>
          </template>
          清掉留痕等于告诉手机「这条还在」，不会删任何业务数据。确定？
        </n-popconfirm>
      </div>

      <!-- ⑤ 文件索引指向不存在的文件：主文件 / 日记插图可「从备份补回」，主文件备份里也没有才删索引；缩略图不修 -->
      <div v-for="g in fileGroups" :key="'file-' + g.table" class="ad-issue">
        <div class="ad-issue-head">
          <span class="ad-issue-title">文件索引找不到文件 · {{ g.label }}</span>
          <n-tag :type="g.main.length ? 'error' : 'warning'" size="small" :bordered="false">
            {{ fileSummary(g) }}
          </n-tag>
        </div>
        <div class="ad-issue-body">
          <template v-if="g.main.length">
            主文件已经不在 NAS 上了 —— 这些行在列表里有、点开是空图（手机端同样）。
            先试<b>从备份补回</b>（把 NAS 备份目录里的同名文件原样放回来）；备份里也没有，再考虑删索引。
            <div class="ad-samples">{{ samples(g.main) }}</div>
            <div class="ad-restore">
              <div v-for="r in restorableRows(g.main)" :key="'rs-main-' + r.id" class="ad-restore-row">
                <span class="ad-restore-name">{{ shortName(r.path) }}</span>
                <n-button size="tiny" :loading="restoring === r.path" @click="restoreFile(r)">从备份补回</n-button>
                <template v-if="cands && cands.target === r.path">
                  <span class="ad-restore-hint">备份里有 {{ cands.items.length }} 个不同版本，选一份：</span>
                  <n-button
                    v-for="c in cands.items"
                    :key="'c-main-' + r.id + c.sha"
                    size="tiny"
                    type="primary"
                    ghost
                    @click="restoreFile(r, c.sha)"
                  >{{ c.mtime }} · {{ kb(c.bytes) }}</n-button>
                </template>
              </div>
              <span v-if="g.main.length > 5" class="ad-more">另有 {{ g.main.length - 5 }} 条没列出</span>
            </div>
          </template>
          <template v-if="g.thumb.length">
            缩略图丢了、原图还能看：这一档<b>不删</b>（删掉这行等于毁掉一张明明打得开的图）。
            <div class="ad-samples">{{ samples(g.thumb) }}</div>
          </template>
          <template v-if="g.diary.length">
            日记正文里的插图在 NAS 上找不到文件 —— 那篇日记打开是一处裂图（手机端同样）。
            先试<b>从备份补回</b>：同名文件原样放回来，正文一个字都不用动。
            备份里也没有，才只能在那篇日记里重新上传（自动删掉这段正文会连用户的字一起丢）。
            <div class="ad-samples">{{ samples(g.diary) }}</div>
            <div class="ad-restore">
              <div v-for="r in restorableRows(g.diary)" :key="'rs-diary-' + r.id" class="ad-restore-row">
                <span class="ad-restore-name">{{ shortName(r.path) }}</span>
                <n-button size="tiny" :loading="restoring === r.path" @click="restoreFile(r)">从备份补回</n-button>
                <template v-if="cands && cands.target === r.path">
                  <span class="ad-restore-hint">备份里有 {{ cands.items.length }} 个不同版本，选一份：</span>
                  <n-button
                    v-for="c in cands.items"
                    :key="'c-diary-' + r.id + c.sha"
                    size="tiny"
                    type="primary"
                    ghost
                    @click="restoreFile(r, c.sha)"
                  >{{ c.mtime }} · {{ kb(c.bytes) }}</n-button>
                </template>
              </div>
              <span v-if="g.diary.length > 5" class="ad-more">另有 {{ g.diary.length - 5 }} 张没列出</span>
            </div>
            <!-- 只报不修就必须把人送到那一篇，否则明细等于让人自己翻（第 175 轮） -->
            <div class="ad-diary-links">
              <n-button
                v-for="r in g.diary.slice(0, 5)"
                :key="'diary-go-' + r.id"
                size="tiny"
                @click="goDiary(r.id)"
              >去「{{ r.caption }}」这篇日记</n-button>
            </div>
          </template>
        </div>
        <n-popconfirm v-if="g.main.length" @positive-click="fixFile(g)">
          <template #trigger>
            <n-button size="small" type="error" :loading="busy === 'file:' + g.table">删掉这 {{ g.main.length }} 条空索引</n-button>
          </template>
          只删「文件已经不在 NAS 上、备份里也没有」的那几行索引；删除会写「已删除」留痕，手机下次同步也会跟着删掉这一行。
          手机相册里的原图不受影响。先试上面的「从备份补回」，文件如果刚好又回来了，会现查现留、不删。确定？
        </n-popconfirm>
      </div>

      <div v-if="note" class="ad-note">{{ note }}</div>

      <!-- 表行数 -->
      <details class="ad-tables" :open="tablesOpen">
        <summary>各表行数（{{ report.tables.length }} 张）</summary>
        <div class="ad-table-grid">
          <div v-for="t in report.tables" :key="t.table" class="ad-table-row">
            <span class="ad-table-label">{{ t.label }}</span>
            <span class="ad-table-count">{{ t.count }}</span>
          </div>
        </div>
      </details>

      <!-- 设备 -->
      <details class="ad-tables">
        <summary>已配对设备（{{ report.devices.length }}）</summary>
        <div class="ad-device" v-for="d in report.devices" :key="d.id">
          <span>{{ d.name || '未命名设备' }}<template v-if="d.revoked"> · 已撤销</template></span>
          <span class="ad-device-meta">{{ d.last_seen_at ? '上次同步 ' + d.last_seen_at : '从没同步过' }}</span>
        </div>
      </details>
    </template>

    <div class="ad-hint">
      巡检只读：不改库、不动同步游标。这张卡只回答「NAS 那份干不干净」——
      「手机改了还没传上来」那半边只有手机自己知道，拿 App「设置 → 数据对账」那张卡对着看，两边合起来才算完整。
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted } from 'vue'
import { NButton, NTag, NPopconfirm, useMessage } from 'naive-ui'
import { auditApi } from '@/api/audit'
import type {
  AuditDupGroup,
  AuditFileRow,
  AuditGroup,
  AuditReport,
  AuditRestoreCandidate,
  AuditRestoreResult,
} from '@/api/audit'
import { useRouter } from 'vue-router'

defineEmits<{ 'open-conflicts': [] }>()

const router = useRouter()

const message = useMessage()
const report = ref<AuditReport | null>(null)
const loading = ref(false)
const busy = ref('')
const error = ref('')
const note = ref('')
const tablesOpen = ref(false)

function samples(rows: { caption: string }[]) {
  const list = rows.slice(0, 3).map((r) => r.caption)
  return list.join('、') + (rows.length > 3 ? ` 等（共 ${rows.length} 条）` : '')
}

const stampTotal = ref(0)
const tombstoneText = ref('')

/** 文件索引按表分三档：`main`（可删索引）/ `thumb`（只报不修）/ `diary`（日记正文插图，只报不修） */
const fileGroups = computed(() => {
  const map = new Map<string, { table: string; label: string; main: AuditFileRow[]; thumb: AuditFileRow[]; diary: AuditFileRow[] }>()
  for (const r of report.value?.issues.file || []) {
    let g = map.get(r.table)
    if (!g) { g = { table: r.table, label: r.label || r.table, main: [], thumb: [], diary: [] }; map.set(r.table, g) }
    if (r.missing === 'thumb') g.thumb.push(r)
    else if (r.missing === 'diary') g.diary.push(r)
    else g.main.push(r)
  }
  return [...map.values()]
})

/** 一档一条标签文案：只列真正有的那几档，别拼出「主文件缺失 0 条」 */
function fileSummary(g: { main: AuditFileRow[]; thumb: AuditFileRow[]; diary: AuditFileRow[] }) {
  const parts: string[] = []
  if (g.main.length) parts.push(`主文件缺失 ${g.main.length} 条`)
  if (g.thumb.length) parts.push(`缩略图缺失 ${g.thumb.length} 条`)
  if (g.diary.length) parts.push(`日记插图缺失 ${g.diary.length} 张`)
  return parts.join(' / ')
}

async function run(opts: { keepNote?: boolean } = {}) {
  loading.value = true
  error.value = ''
  // 修复完紧接着重算时不要把刚写的那句回执清掉（否则用户点完按钮看不到「做了什么」）
  if (!opts.keepNote) note.value = ''
  try {
    const res = await auditApi.run()
    if (res.code !== 0) throw new Error(res.message || '巡检失败')
    report.value = res.data as AuditReport
    stampTotal.value = (res.data as AuditReport).issues.stamp.reduce((a, g) => a + g.count, 0)
    tombstoneText.value = (res.data as AuditReport).issues.tombstone
      .slice(0, 4)
      .map((t) => `${t.caption}（${String(t.deleted_at || '').replace('T', ' ').slice(0, 16)}）`)
      .join('；')
  } catch (e: any) {
    error.value = e?.message || '巡检失败'
  } finally {
    loading.value = false
  }
}

function clear() {
  report.value = null
  note.value = ''
  error.value = ''
}

/** 修复后立刻重算，用户不用再点一次巡检才对得上账 */
async function afterFix(kind: string, table: string | undefined, label: string) {
  busy.value = table ? `${kind}:${table}` : kind
  try {
    const res = await auditApi.fix(kind as any, table)
    if (res.code !== 0) throw new Error(res.message || '修复失败')
    note.value = res.data?.note || '已处理'
    message.success(label + '已完成')
    await run({ keepNote: true })
  } catch (e: any) {
    note.value = ''
    message.error(e?.message || '修复失败')
  } finally {
    busy.value = ''
  }
}

const fixStamp = () => afterFix('stamp', undefined, '补版本号')
const fixTombstone = () => afterFix('tombstone', undefined, '清过期留痕')
const fixOrphan = (g: AuditGroup) => afterFix('orphan', g.table, `清理 ${g.label} 孤儿行`)
const fixDup = (g: AuditDupGroup) => afterFix('dup', g.table, `合并 ${g.label} 同日重复`)
const fixFile = (g: { table: string; label: string }) => afterFix('file', g.table, `删掉 ${g.label} 的空索引`)

/** 跳到某篇日记（DiaryView 认 `?focus=<id>`：定位 + 打开预览 + 高亮那张卡） */
function goDiary(id: string) {
  void router.push({ path: '/diary', query: { focus: id } })
}

// ------- 从备份补回（第 176 轮） -------

const restoring = ref('')
/** 备份里有多个不同版本时，把候选挂在这个缺文件下面让人选（`target` = 那一行的 `path`） */
const cands = ref<{ target: string; items: AuditRestoreCandidate[] } | null>(null)

/** 明细最多 40 行，按钮只列前 5 个：再多就不是「看一眼」而是「表单」了 */
function restorableRows(rows: AuditFileRow[]) {
  return rows.slice(0, 5)
}

/** 文件名压缩：uuid 开头的长名字只留头尾，否则一屏全是同名前半段 */
function shortName(p: string) {
  const base = String(p || '').split(/[\\/]/).pop() || ''
  return base.length <= 26 ? base : `${base.slice(0, 12)}…${base.slice(-10)}`
}

function kb(bytes: number) {
  const n = Number(bytes || 0)
  return n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`
}

/**
 * 从备份补回。不带 `sha` 时：备份里只有一种字节就直接补回；多种就先把候选列出来（不替人选）。
 */
async function restoreFile(row: AuditFileRow, sha?: string) {
  restoring.value = row.path
  try {
    const res = await auditApi.restore(row.path, sha)
    const d = res.data as AuditRestoreResult | null
    if (d?.restored) {
      cands.value = null
      note.value = `已从备份补回「${shortName(row.path)}」：${kb(d.bytes || 0)}，来源 ${d.from}` +
        (d.sameContentCopies && d.sameContentCopies > 1 ? `（备份里共 ${d.sameContentCopies} 份同字节副本）` : '') +
        '。文件时间沿用备份那份，相册 / 日记的时间线不会错位。'
      message.success('补回完成')
      await run({ keepNote: true })
      return
    }
    if (d?.ambiguous && d.candidates?.length) {
      cands.value = { target: row.path, items: d.candidates }
      message.warning(`备份里有 ${d.candidates.length} 个不同版本，选一份`)
      return
    }
    throw new Error(res.message || '补回失败')
  } catch (e: any) {
    message.error(e?.message || '补回失败')
  } finally {
    restoring.value = ''
  }
}

/**
 * 进设置页就先跑一次巡检。
 *
 * 【为什么不学 App 那张卡等用户点】App 那边一次巡检要分页拉 NAS 全量快照（几十个请求），
 * 所以必须手点；网页这边巡检就在服务端本地算（实测 47 ms、一条 GET、只读），
 * 进页面直接给出数字更符合「打开设置先看一眼」的心智，也免得用户以为这张卡是空的。
 */
onMounted(() => { run() })
</script>

<style scoped>
.ad { display: flex; flex-direction: column; gap: 12px; }
.ad-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ad-meta { font-size: 12px; color: var(--text-hint); }
.ad-error { color: var(--error-ink); }

.ad-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
.ad-stat { background: var(--bg-elev, #f8fafc); border-radius: 10px; padding: 10px 12px; }
.ad-stat.warn { background: var(--bg-tint-danger, #fef2f2); }
.ad-num { font-size: 20px; font-weight: 600; line-height: 1.2; }
.ad-stat.warn .ad-num { color: var(--error-ink, #991b1b); }
.ad-label { font-size: 12px; color: var(--text-secondary, #64748b); margin-top: 2px; }

.ad-row { display: flex; align-items: center; gap: 10px; justify-content: space-between; font-size: 13px; }
.ad-row-text { color: var(--text-secondary); }

.ad-clean { font-size: 13px; color: var(--success-ink, #166534); background: var(--bg-tint-mint, #f0fdf4); border-radius: 10px; padding: 10px 12px; }

.ad-issue { border: 1px solid rgba(0, 0, 0, .08); border-radius: 10px; padding: 12px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.ad-issue-head { display: flex; align-items: center; gap: 8px; }
.ad-issue-title { font-size: 14px; font-weight: 600; }
.ad-issue-body { font-size: 12.5px; line-height: 1.7; color: var(--text-secondary, #64748b); }
.ad-samples { margin-top: 4px; color: var(--error-ink, #991b1b); }
.ad-diary-links { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; align-items: center; }
.ad-more { color: var(--text-hint); }

/* 从备份补回（第 176 轮）：一行 = 文件名 + 动作；多版本时同一行右侧追加候选按钮 */
.ad-restore { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.ad-restore-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.ad-restore-name { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 11.5px; color: var(--text-hint); word-break: break-all; }
.ad-restore-hint { color: var(--warning-ink, #92400e); }

.ad-note { font-size: 13px; line-height: 1.7; color: var(--info-ink, #1d4ed8); }

.ad-tables { font-size: 12px; color: var(--text-secondary); }
.ad-tables summary { cursor: pointer; color: var(--text-hint); }
.ad-table-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 4px 12px; margin-top: 8px; }
.ad-table-row { display: flex; justify-content: space-between; gap: 8px; }
.ad-table-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.ad-table-count { color: var(--text-hint); }
.ad-device { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; }
.ad-device-meta { color: var(--text-hint); }

.ad-hint { font-size: 12px; line-height: 1.7; color: var(--text-hint); padding-top: 2px; border-top: 1px dashed rgba(0, 0, 0, .08); padding-top: 8px; }
</style>

<!--
  窄屏（网页是手机版，430 宽）里 Naive 的二次确认会按「最长一行文字」排宽度，实测排到 504 宽、直接撑出屏幕右边。
  它被 teleport 到 body，上面 scoped 的样式够不到，所以这里单独给一条不带 scoped 的窄规则。
-->
<style>
@media (max-width: 640px) {
  .n-popconfirm { max-width: 320px !important; }
  .n-popconfirm .n-popconfirm-body { max-width: 300px; white-space: normal; word-break: break-word; }
}
</style>
