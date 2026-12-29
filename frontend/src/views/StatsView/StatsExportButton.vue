<template>
  <!-- panel：统计页顶部的说明条 + 按钮；inline：设置页「数据导出」区只出一颗按钮 -->
  <div v-if="variant === 'panel'" class="stats-export">
    <div class="stats-export-info">
      <div class="stats-export-title">导出统计与每日清单</div>
      <div class="stats-export-desc">
        一份 CSV（孕期全部记录）：前半是统计汇总，后半按日期列出当天记录了哪些项{{ hiddenHint }}
      </div>
    </div>
    <n-button
      class="stats-export-btn"
      size="small"
      type="primary"
      secondary
      :loading="exporting"
      :disabled="exporting"
      @click="handleExport"
    >
      <AppIcon name="clipboard" :size="15" /> 导出 CSV
    </n-button>
  </div>
  <n-button
    v-else
    type="info"
    :loading="exporting"
    :disabled="exporting"
    @click="handleExport"
  >
    <AppIcon name="clipboard" :size="15" /> 导出统计与每日清单
  </n-button>
</template>

<script setup lang="ts">
/**
 * 「统计与每日清单」导出按钮（2026-12-29 用户需求）。
 *
 * 与「健康记录 CSV」的原始宽表互补：这里导出一份人能直接读的 CSV ——
 *   ① 统计汇总：数值项最新/平均/范围（体重含首次与变化），选项/多选项记录天数 + 频次；
 *   ② 每日记录清单：每天一行，写清孕周、记录项数和当天记录了哪些（含自定义条目、产检、日记）。
 *
 * 复用在两处：统计页顶部（variant="panel"，带说明）与设置页「数据导出」区（variant="inline"，只出按钮）。
 * 隐藏的记录项通过 hidden_types 传给后端，保证导出内容与当前设备统计页看到的范围一致。
 * 下载走隐藏 <a> 直链（与 SettingsView.exportViaDownload 同一套手机 WebView 友好做法），不用 blob。
 */
import { ref, computed } from 'vue'
import { useMessage } from 'naive-ui'
import client from '@/api/client'
import { getApiBase } from '@/utils/api-base'
import { usePregnancyStore } from '@/stores/pregnancy'
import { hiddenRecordTypes, hiddenRecordTypeCount } from '@/utils/record-visibility'
import AppIcon from '@/components/common/AppIcon.vue'

withDefaults(defineProps<{ variant?: 'panel' | 'inline' }>(), { variant: 'panel' })

const message = useMessage()
const pregnancyStore = usePregnancyStore()
const exporting = ref(false)

const hiddenHint = computed(() => {
  const n = hiddenRecordTypeCount.value
  return n > 0 ? `（已按当前设置隐藏 ${n} 项，不导出）` : ''
})

async function handleExport(): Promise<void> {
  const pregnancyId = pregnancyStore.currentPregnancy?.id
  if (!pregnancyId) {
    message.warning('请先创建孕期档案')
    return
  }
  const params: Record<string, string> = {
    pregnancy_id: pregnancyId,
    hidden_types: hiddenRecordTypes.value.join(','),
  }
  exporting.value = true
  try {
    const check: any = await client.get('/export/stats-csv', { params: { ...params, check: 1 } })
    if (!check || check.code !== 0) {
      message.warning(check?.message || '暂时无法导出，请稍后再试')
      return
    }
    if (!Number(check.data?.count)) {
      message.warning(
        hiddenRecordTypeCount.value > 0
          ? '当前没有可导出的记录（已隐藏的记录项不会导出，可在记录页重新显示）'
          : '还没有可导出的记录，先在记录页记几笔再试'
      )
      return
    }
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
    ).toString()
    const url = `${getApiBase()}/export/stats-csv${qs ? '?' + qs : ''}`
    const a = document.createElement('a')
    a.href = url
    a.rel = 'noopener'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    message.success('已开始下载统计与每日清单 CSV，可在下载列表里查看')
  } catch (e: any) {
    message.error('导出失败: ' + (e?.message || '请重试'))
  } finally {
    exporting.value = false
  }
}
</script>

<style scoped>
.stats-export {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
  padding: 12px 14px;
  border: 1px solid var(--border-color, #f0e4ec);
  border-radius: 14px;
  background: var(--bg-card, #fff);
}

.stats-export-info {
  min-width: 0;
}

.stats-export-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary, #333);
  line-height: 1.4;
}

.stats-export-desc {
  margin-top: 2px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--text-hint, #999);
}

.stats-export-btn {
  flex-shrink: 0;
}

@media (max-width: 420px) {
  .stats-export {
    flex-direction: column;
    align-items: stretch;
    gap: 8px;
  }

  .stats-export-btn {
    width: 100%;
  }
}
</style>