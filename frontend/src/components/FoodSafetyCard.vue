<template>
  <div class="food-safety-card" :class="'level-' + currentSafetyLevel">
    <!-- 收起状态：紧凑展示 -->
    <div class="card-main" @click="expanded = !expanded">
      <!-- 左侧：食物名 + 当前阶段状态 -->
      <div class="card-left">
        <span class="food-name">{{ item.name }}</span>
        <span class="current-stage-badge" :class="'badge-' + currentSafetyLevel">
          {{ stageLabel(currentStage) }}: {{ safetyText(currentSafetyLevel) }}
        </span>
        <!-- 搜索命中别名时告知用户「为什么这条会出现」，同时说明它属于哪一类 -->
        <span v-if="item.category || (item.aliases && item.aliases.length)" class="food-meta">
          <template v-if="item.category">{{ item.category }}</template>
          <template v-if="item.category && item.aliases && item.aliases.length"> · </template>
          <template v-if="item.aliases && item.aliases.length">别名：{{ item.aliases.join('、') }}</template>
        </span>
      </div>

      <!-- 右侧：其他阶段快速预览 -->
      <div class="stage-mini-list">
        <span
          v-for="s in otherStages"
          :key="s.key"
          class="mini-stage"
          :class="'mini-' + getSafety(s.key)"
          :title="`${s.label}: ${safetyText(getSafety(s.key))}`"
        >
          {{ s.shortLabel }}{{ miniIcon(getSafety(s.key)) }}
        </span>
      </div>

      <span class="expand-icon">{{ expanded ? '▲' : '▼' }}</span>
    </div>

    <!-- 展开状态：详细建议 -->
    <transition name="slide">
      <div v-if="expanded" class="card-detail">
        <!-- 当前阶段大卡片 -->
        <div class="detail-current-stage" :class="'bg-' + currentSafetyLevel">
          <div class="detail-current-header">
            <span class="detail-current-icon">{{ mainIcon(currentSafetyLevel) }}</span>
            <div class="detail-current-text">
              <span class="detail-current-title">{{ stageLabel(currentStage) }}结论</span>
              <span class="detail-current-verdict">{{ safetyVerdict(currentSafetyLevel) }}</span>
            </div>
          </div>
        </div>

        <!-- 分阶段详细说明 -->
        <div class="detail-stages-grid">
          <div
            v-for="s in stageList"
            :key="s.key"
            class="detail-stage-cell"
            :class="{ 'is-current': s.key === currentStage }"
          >
            <div class="cell-header">
              <span class="cell-stage">{{ s.label }}</span>
              <span class="cell-status" :class="'status-' + getSafety(s.key)">
                {{ safetyText(getSafety(s.key)) }}
              </span>
            </div>
            <p class="cell-advice">{{ stageAdvice(s.key, getSafety(s.key)) }}</p>
          </div>
        </div>

        <!-- 备注 -->
        <div class="detail-note-section" v-if="item.note">
          <span class="note-label">备注</span>
          <p class="note-content">{{ item.note }}</p>
        </div>

        <!-- 食用建议 -->
        <div class="detail-tips" v-if="currentSafetyLevel !== 'safe'">
          <span class="tips-title">食用建议</span>
          <ul class="tips-list">
            <li v-for="(tip, i) in eatingTips(currentSafetyLevel)" :key="i">{{ tip }}</li>
          </ul>
        </div>

        <!-- 免责声明 -->
        <p class="detail-disclaimer">以上为一般饮食参考，不能替代产科医生或营养师的个体化建议；有妊娠合并症（如妊娠期糖尿病、高血压）、过敏史或正在服药时，请先咨询医生。</p>
      </div>
    </transition>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'

interface FoodSafetyItem {
  name: string
  safety_by_stage: Record<string, string>
  note: string
  image: string | null
  /** 以下两项可能没有：分类浏览时不返回，搜索结果会带上 */
  category?: string
  aliases?: string[]
}

const props = defineProps<{
  item: FoodSafetyItem
  currentStage: string
}>()

const expanded = ref(false)

/** 阶段列表（与饮食页 currentStage 的孕周切分、产科分期口径一致：
 *  孕早期 0~13+6 周、孕中期 14~27+6 周、孕晚期 28 周起（含 40 周以后）。） */
const stageList = [
  { key: 'preparing', label: '备孕期', shortLabel: '备' },
  { key: 'early', label: '孕早期(0-13+6周)', shortLabel: '早' },
  { key: 'mid', label: '孕中期(14-27+6周)', shortLabel: '中' },
  { key: 'late', label: '孕晚期(28周起)', shortLabel: '晚' },
  { key: 'nursing', label: '哺乳期', shortLabel: '哺' },
]

/** 当前阶段以外的其他阶段 */
const otherStages = computed(() => stageList.filter(s => s.key !== props.currentStage))

/** 当前安全等级 */
const currentSafetyLevel = computed(() => getSafety(props.currentStage))

/** 数据缺某个阶段时不能默认按「适量吃」放行，显式落到 unknown（待确认）。 */
function getSafety(stage: string): string {
  return props.item.safety_by_stage?.[stage] || 'unknown'
}

function stageLabel(key: string): string {
  const found = stageList.find(s => s.key === key)
  return found?.label || key
}

function safetyText(level: string): string {
  switch (level) {
    case 'safe': return '可以吃'
    case 'caution': return '适量吃'
    case 'limit': return '少吃'
    case 'avoid': return '避免'
    case 'unsafe': return '不建议'
    default: return '待确认'
  }
}

function safetyVerdict(level: string): string {
  switch (level) {
    case 'safe': return '✅ 可以吃，注意适量与卫生'
    case 'caution': return '⚠️ 可以适量吃，留意备注里的注意点'
    case 'limit': return '🔶 需要限制食用量，按备注提示控制频次与分量'
    case 'avoid': return '🚫 建议避免食用'
    case 'unsafe': return '🚫 该阶段不建议食用'
    default: return '❓ 暂无明确结论，请咨询医生'
  }
}

function miniIcon(level: string): string {
  switch (level) {
    case 'safe': return '●'
    case 'caution': return '◐'
    case 'limit': return '◑'
    case 'avoid': return '✕'
    case 'unsafe': return '✕'
    default: return '?'
  }
}

function mainIcon(level: string): string {
  switch (level) {
    case 'safe': return '✅'
    case 'caution': return '⚠️'
    case 'limit': return '🔶'
    case 'avoid': return '🚫'
    case 'unsafe': return '🚫'
    default: return '❓'
  }
}

/**
 * 按安全等级给出中性的阶段建议。
 *
 * 只说明「这个阶段能不能吃、要不要限量」；不按阶段编造功效（补叶酸 / 助发育 / 母乳质量）、
 * 自造食用频率或后果（影响分娩 / 引发宫缩）——
 * 具体到某条食材吃什么、吃多少、怎么处理，以数据里的 note（备注）为准。
 */
function stageAdvice(_stage: string, level: string): string {
  switch (level) {
    case 'safe': return '可按日常习惯适量食用，注意食材多样与卫生。'
    case 'caution': return '可以少量吃，具体注意点见下方备注。'
    case 'limit': return '需要限制食用量，具体限量与频次以备注为准。'
    case 'avoid': return '此阶段建议避免食用，具体原因见备注。'
    case 'unsafe': return '此阶段不建议食用，具体风险见备注。'
    default: return '资料未给出该阶段的明确结论，请咨询医生。'
  }
}

/** 食用建议：同样不编造限量数字，只给可执行的原则 + 引导看备注 */
function eatingTips(level: string): string[] {
  if (level === 'caution') {
    return [
      '先看备注里这条的具体提醒（限量、处理方式、哪些人少吃）',
      '每次少量，不因为「适量」就放开吃',
      '优先选新鲜、卫生的食材；备注要求熟食或焯水的，按备注处理',
      '吃完如有不适（腹痛、过敏等）停止食用，持续不适应就医',
    ]
  }
  if (level === 'limit') {
    return [
      '按备注提示控制频次与分量，别连续多日大量吃',
      '搭配其他食材轮换，不替代正餐与均衡饮食',
      '有妊娠期糖尿病、高血压等合并症时，先问过医生再吃',
    ]
  }
  if (level === 'avoid') {
    return [
      '当前阶段请避免食用',
      '可在同类中选择等级为「可以吃」的食材替代',
      '已误食不必恐慌，留意身体反应；有不适及时咨询产科医生',
    ]
  }
  if (level === 'unsafe') {
    return [
      '当前阶段请避免食用',
      '可在同类中选择等级为「可以吃」的食材替代',
      '如已误食且出现不适，请及时就医并告知医生',
    ]
  }
  if (level === 'unknown') {
    return [
      '资料未给出该阶段的明确结论',
      '请咨询产科医生或营养师后再决定是否食用',
    ]
  }
  return []
}
</script>

<style scoped>
.food-safety-card {
  background: var(--bg-card, white);
  border-radius: var(--radius-lg, 12px);
  margin-bottom: 10px;
  box-shadow: var(--shadow-sm, 0 1px 3px rgba(0, 0, 0, 0.05));
  overflow: hidden;
  border-left: 4px solid var(--border-color, #e2e8f0);
  transition: border-color .2s;
}
.food-safety-card.level-safe { border-left-color: #52C41A; }
.food-safety-card.level-caution { border-left-color: #FAAD14; }
.food-safety-card.level-unsafe { border-left-color: #FF4D4F; }
.food-safety-card.level-limit { border-left-color: #FF9800; }
.food-safety-card.level-avoid { border-left-color: #CF1322; }
.food-safety-card.level-unknown { border-left-color: #94A3B8; }

/* 主行 */
.card-main {
  display: flex; align-items: center; gap: 10px;
  padding: 12px 14px; cursor: pointer;
  transition: background .15s;
}
.card-main:hover { background: var(--bg-color-2, #f8fafc); }

.card-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; flex-wrap: wrap; }
.food-name { font-size: 15px; font-weight: 700; color: var(--text-color); }
.food-meta { font-size: 11px; color: var(--text-hint, #94a3b8); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
.current-stage-badge {
  padding: 2px 10px; border-radius: 8px; font-size: 11px; font-weight: 600;
  white-space: nowrap; flex-shrink: 0;
}
.badge-safe { background: var(--bg-tint-mint, #F6FFED); color: #52C41A; }
.badge-caution { background: var(--bg-tint-cream, #FFFBE6); color: #FAAD14; }
.badge-unsafe { background: var(--bg-tint-danger, #FFF2F0); color: #FF4D4F; }
.badge-limit { background: var(--bg-tint-cream, #FFF7E6); color: #FF9800; }
.badge-avoid { background: var(--bg-tint-danger, #FFF2F0); color: var(--error-ink, #b32d2d); }
.badge-unknown { background: var(--bg-color-2, #f8fafc); color: var(--text-secondary, #5c5275); }

/* 右侧小标签 */
.stage-mini-list { display: flex; gap: 3px; flex-wrap: wrap; justify-content: flex-end; }
.mini-stage {
  padding: 2px 5px; border-radius: 4px; font-size: 10px; font-weight: 600;
  white-space: nowrap;
}
.mini-safe { background: var(--bg-tint-mint, #F6FFED); color: #52C41A; }
.mini-caution { background: var(--bg-tint-cream, #FFFBE6); color: #D48806; }
.mini-unsafe { background: var(--bg-tint-danger, #FFF2F0); color: #FF4D4F; }
.mini-limit { background: var(--bg-tint-cream, #FFF7E6); color: #FF9800; }
.mini-avoid { background: var(--bg-tint-danger, #FFF2F0); color: var(--error-ink, #b32d2d); }
.mini-unknown { background: var(--bg-color-2, #f8fafc); color: var(--text-secondary, #5c5275); }

.expand-icon { font-size: 10px; color: #94a3b8; margin-left: 4px; flex-shrink: 0; }

/* ========== 详情展开区 ========== */
.card-detail { padding: 0 14px 14px; }

/* 当前阶段大卡片 */
.detail-current-stage {
  border-radius: 10px; padding: 16px; margin-bottom: 14px;
}
.bg-safe { background: linear-gradient(135deg, var(--bg-tint-mint, #F6FFED), var(--bg-tint-mint, #D9F7BE)); }
.bg-caution { background: linear-gradient(135deg, var(--bg-tint-cream, #FFFBE6), var(--bg-tint-cream, #FFF1B8)); }
.bg-unsafe { background: linear-gradient(135deg, var(--bg-tint-danger, #FFF2F0), #FFCCC7); }
.bg-limit { background: linear-gradient(135deg, var(--bg-tint-cream, #FFF7E6), var(--bg-tint-cream, #FFE7BA)); }
.bg-avoid { background: linear-gradient(135deg, var(--bg-tint-danger, #FFF2F0), #FFCCC7); }
.bg-unknown { background: linear-gradient(135deg, var(--bg-color-2, #f8fafc), var(--border-color, #efe7ef)); }

.detail-current-header { display: flex; align-items: center; gap: 12px; }
.detail-current-icon { font-size: 32px; flex-shrink: 0; }
.detail-current-text { display: flex; flex-direction: column; gap: 2px; }
.detail-current-title { font-size: 13px; color: var(--text-secondary, #64748b); font-weight: 500; }
.detail-current-verdict { font-size: 17px; font-weight: 800; }

/* 分阶段网格 */
.detail-stages-grid {
  display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 14px;
}
.detail-stage-cell {
  padding: 10px 12px; border-radius: 8px; background: var(--bg-color-2, #f8fafc);
  border: 1px solid transparent; transition: border-color .2s;
}
.detail-stage-cell.is-current {
  background: var(--bg-elev, #ffffff); border-color: var(--primary-color, #c44680);
  box-shadow: 0 1px 4px rgba(232,160,191,.15);
}
.cell-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
.cell-stage { font-size: 12px; font-weight: 600; color: var(--text-color, #334155); }
.cell-status {
  padding: 1px 7px; border-radius: 6px; font-size: 10px; font-weight: 700;
}
.status-safe { background: var(--bg-tint-mint, #F6FFED); color: #52C41A; }
.status-caution { background: var(--bg-tint-cream, #FFFBE6); color: #D48806; }
.status-unsafe { background: var(--bg-tint-danger, #FFF2F0); color: #FF4D4F; }
.status-limit { background: var(--bg-tint-cream, #FFF7E6); color: #FF9800; }
.status-avoid { background: var(--bg-tint-danger, #FFF2F0); color: var(--error-ink, #b32d2d); }
.status-unknown { background: var(--bg-color-2, #f8fafc); color: var(--text-secondary, #5c5275); }
.cell-advice { font-size: 11.5px; color: var(--text-secondary, #64748b); line-height: 1.6; margin: 0; }

/* 备注 */
.detail-note-section { margin-bottom: 12px; }
.note-label { font-size: 12px; font-weight: 700; color: var(--text-secondary, #475569); }
.note-content { font-size: 13px; color: var(--text-secondary, #64748b); line-height: 1.7; margin: 4px 0 0; padding: 8px 12px; background: var(--bg-color-2, #f8fafc); border-radius: 8px; }

/* 食用建议 */
.detail-tips { padding: 10px 12px; background: var(--bg-tint-blue, #EFF6FF); border-radius: 8px; border-left: 3px solid #4FC3F7; }
.tips-title { font-size: 12px; font-weight: 700; color: var(--info-ink, #0369A1); display: block; margin-bottom: 6px; }
.tips-list { margin: 0; padding-left: 18px; }
.tips-list li { font-size: 12px; color: var(--text-secondary, #475569); line-height: 1.8; }

/* 免责声明 */
.detail-disclaimer { font-size: 11px; color: var(--text-hint, #94a3b8); line-height: 1.6; margin: 10px 0 0; }

/* 动画 */
.slide-enter-active, .slide-leave-active { transition: max-height .25s ease, opacity .25s ease, margin-bottom .25s ease, padding-bottom .25s ease, padding-top .25s ease; overflow: hidden; }
.slide-enter-from, .slide-leave-to { opacity: 0; max-height: 0; padding-top: 0; padding-bottom: 0; margin-bottom: 0; }

/* 移动端适配 */
@media (max-width: 600px) {
  .card-main { padding: 10px 12px; flex-wrap: wrap; }
  .food-name { font-size: 14px; }
  .stage-mini-list { order: 3; width: 100%; margin-top: 6px; justify-content: flex-start; }
  .detail-stages-grid { grid-template-columns: 1fr; }
  .detail-current-icon { font-size: 26px; }
  .detail-current-verdict { font-size: 15px; }
  .cell-advice { font-size: 11px; }
}
@media (max-width: 400px) {
  .mini-stage { font-size: 9px; padding: 1px 4px; }
}
</style>
