<template>
  <div class="dashboard-view">
    <div class="home-intro">
    <div class="countdown-card" :class="'stage-' + (isPostpartum ? 'nursing' : realtimeStageKey)">
      <HomeMoon />
      <div class="countdown-copy">
        <div class="home-dateline">
          <time :datetime="todayStr">{{ todayCaption }}</time>
          <span v-if="isPostpartum || hasStage" class="home-stage-label">{{ isPostpartum ? '产后恢复' : realtimeTrimesterText }}</span>
        </div>
        <template v-if="isPostpartum || hasStage">
          <h1 v-if="isPostpartum || realtimeAge?.isOverdue" class="countdown-row">
            {{ heroLabel }} <strong>{{ heroNumber }}</strong> 天
          </h1>
          <h1 v-else-if="realtimeAge?.isPrePregnancy" class="home-greeting">备孕期</h1>
          <h1 v-else class="countdown-row">
            孕 <strong>{{ realtimeAge?.weeks }}</strong> 周 <strong>{{ realtimeAge?.days }}</strong> 天
          </h1>
          <div v-if="isPostpartum" class="countdown-meta">
            <span>{{ ppMetaLeft }}</span><span>{{ ppMetaRight }}</span>
          </div>
          <div v-else class="countdown-meta">
            <span v-if="realtimeAge?.isPrePregnancy">{{ realtimeAgeDisplay }}</span>
            <span v-else-if="!realtimeAge?.isOverdue">{{ heroLabel }}还有 <b>{{ heroNumber }}</b> 天</span>
            <time v-if="realtimeDueDate" :datetime="realtimeDueDate">{{ realtimeDueDate }}</time>
          </div>
          <div v-if="journeyPercent !== null" class="home-progress" aria-hidden="true">
            <div :style="{ width: journeyPercent + '%' }"><AppIcon name="heart" :size="14" /></div>
          </div>
        </template>
        <h1 v-else class="home-greeting">{{ pregnancyStore.loading ? '正在读取档案…' : pregnancyStore.loadError ? '档案暂时无法加载' : '从这里开始记录' }}</h1>
        <div class="home-cta">
          <router-link v-if="pregnancyStore.currentPregnancy && (hasStage || isPostpartum)" :to="{ path: '/record', query: { date: todayStr } }" class="home-primary">
            <CreateOutline aria-hidden="true" />去记录
          </router-link>
          <button v-else-if="pregnancyStore.loadError" type="button" class="home-primary" @click="pregnancyStore.fetchActivePregnancy()">重新加载</button>
          <router-link v-else-if="!pregnancyStore.loading" to="/settings" class="home-primary">设置孕期档案</router-link>
          <router-link v-if="pregnancyStore.currentPregnancy" to="/stats" class="home-secondary"><StatsChartOutline aria-hidden="true" />看统计</router-link>
        </div>
      </div>
    </div>

    <!-- ===== 本周变化（孕期看胎宝；产后改看妈妈恢复，别把产后的人还按孕周推胎宝发育） ===== -->
    <router-link v-if="isPostpartum && ppWeekTip" to="/postpartum" class="weekly-entry">
      <div class="weekly-entry-head">
        <h3>产后恢复</h3>
        <span class="weekly-entry-week">{{ ppWeekTip.title }}</span>
      </div>
      <p class="weekly-entry-teaser"><MoonOutline class="teaser-icon" aria-hidden="true" />{{ ppWeekTip.text }}</p>
      <span class="weekly-entry-more">去月子页记录 ›</span>
    </router-link>
    <router-link v-else-if="!isPostpartum" :to="weeklyDetailTarget" class="weekly-entry">
      <div class="weekly-entry-head">
        <h3>本周变化</h3>
        <span class="weekly-entry-week" v-if="weeklyCurrentWeek">第 {{ weeklyCurrentWeek }} 周</span>
      </div>
      <template v-if="weeklyCurrentWeek">
        <p class="weekly-entry-teaser"><span class="teaser-label">宝宝</span><span>{{ weeklyBabyTeaser }}</span></p>
        <p class="weekly-entry-teaser"><span class="teaser-label">妈妈</span><span>{{ weeklyMomTeaser }}</span></p>
      </template>
      <p class="weekly-entry-teaser" v-else>设置孕周后自动定位到当前周 · 点击可浏览各周变化</p>
      <span class="weekly-entry-more">查看本周详情 ›</span>
    </router-link>
    <router-link v-else class="weekly-entry" to="/postpartum">
      <div class="weekly-entry-head"><h3>{{ ppEntryTitle }}</h3></div>
      <p class="weekly-entry-teaser">{{ ppEntrySub }}</p>
      <span class="weekly-entry-more">查看恢复记录 ›</span>
    </router-link>
    </div>

    <div v-if="dashboardError" class="home-error" role="alert">
      <span>{{ dashboardError }}</span>
      <button type="button" :disabled="loading" @click="loadDashboard">重试</button>
    </div>
    <div class="home-work">
    <div class="home-agenda">
    <!-- 今日用药 / 补充：打卡进度与提醒使用同一份计划时段 -->
    <DoseTodayCard />

    <!-- ===== 提醒看板（未来一个月） ===== -->
    <div v-if="pregnancyStore.currentPregnancy && (!dashboardError || dashboardData)" class="section reminder-board">
      <div class="section-header">
        <h3>提醒看板</h3>
        <div class="header-actions">
          <n-button v-if="todayTodos.length && webAuthState.channel !== 'web'" size="tiny" :loading="pushing" @click="pushToWecom">推送消息</n-button>
          <button type="button" class="home-toggle" :aria-expanded="reminderOpen" aria-controls="home-new-reminder" @click="reminderOpen = !reminderOpen">
            {{ reminderOpen ? '收起' : '＋ 添加提醒' }}
          </button>
        </div>
      </div>
      <div v-show="reminderOpen" id="home-new-reminder" class="quick-add-row" role="group" aria-label="添加提醒">
        <n-input v-model:value="newTodoTitle" placeholder="提醒内容" :input-props="{ 'aria-label': '提醒内容' }"
          class="quick-title" @keyup.enter="quickAddReminder" :disabled="adding" />
        <n-date-picker v-model:formatted-value="newTodoDate" type="date" value-format="yyyy-MM-dd"
          class="quick-date" :disabled="adding" />
        <n-select v-model:value="newTodoTime" :options="timeOptions" class="quick-time"
          placeholder="时间（可选）" clearable :disabled="adding" />
        <n-button type="primary" :loading="adding" @click="quickAddReminder" :disabled="!newTodoTitle.trim() || adding">添加</n-button>
      </div>
      <!-- 三态而非两态：以前只有「有数据 / 暂无提醒」两种，数据还没回来时
           会先闪一下「暂无提醒，快添加一条吧」，等接口返回才变成真实列表，
           看着像凭空冒出来。先把「正在加载」这一步单独表示出来。 -->
      <div v-if="loading && !dashboardData" class="empty-hint">正在加载…</div>
      <div v-else-if="todayTodos.length === 0" class="empty-hint">暂无提醒，快添加一条吧</div>
      <div v-else class="plan-list">
        <div class="plan-summary">
          <span>今天 {{ todayCount }} 项</span>
          <span v-if="upcomingCount">其他安排 {{ upcomingCount }} 项</span>
        </div>
        <div v-for="item in visibleTodos" :key="item.id" class="plan-item" :class="{ 'is-today': item.days_until === 0, 'is-past': (item.days_until || 0) < 0, 'is-completed': item.is_completed }">
          <span class="plan-icon">{{ todoIcon(item) }}</span>
          <div class="plan-body">
            <span class="plan-title" :class="{ 'completed-text': item.is_completed }">
              <span v-if="isPlanItem(item)" class="plan-tag">计划</span>{{ reminderTitle(item) }}
            </span>
            <span class="plan-meta" v-if="item.trigger_date || item.days_until != null">
              <template v-if="item.days_until != null">
                {{ formatDaysUntil(item.days_until) }}
              </template>
              <template v-else>{{ formatCountdown(item.trigger_date) }}</template>
              <template v-if="item.trigger_date && item.days_until !== 0"> · {{ item.trigger_date.slice(5) }}</template>
              <!-- 执行时间（几点）：计划与带时间的提醒都会显示 -->
              <template v-if="item.trigger_time"> · {{ String(item.trigger_time).slice(0, 5) }}</template>
            </span>
            <!-- 计划自己的备注（存 reminder.notes；只给计划显示，避免把产检备注等长文本带出来） -->
            <span v-if="isPlanItem(item) && item.notes" class="plan-note">{{ item.notes }}</span>
          </div>
          <!-- 完成按钮：只对"计划"和"手动提醒"显示，产检去产检页完成 -->
          <n-button v-if="!item.is_completed && canCompleteOnDashboard(item)" size="tiny" quaternary type="primary" @click="completeTodo(item)">完成</n-button>
          <span v-else-if="item.is_completed" class="completed-badge">已完成</span>
        </div>
      </div>
      <button v-if="todayTodos.length > firstTodos" type="button" class="more-todos" :aria-expanded="todosOpen" @click="todosOpen = !todosOpen">
        {{ todosOpen ? '收起安排' : `查看其余 ${todayTodos.length - firstTodos} 项` }}
      </button>
    </div>

    </div>
    <div v-if="pregnancyStore.currentPregnancy && (!dashboardError || dashboardData)" class="home-checkins">

    <!-- ===== 胎动 / 宫缩：展示今日真实数据 + 就地快捷记录 =====
         以前这里两张卡是**纯跳转**（点了直接进计数器全屏页），既看不到今天记了多少、
         也没法随手补一笔 —— 用户反馈「首页相关功能是展示和快捷记录啊」。
         现在：卡上直接显示今天的数字（读 daily_record 的汇总，计数器/计时器结束会话
         或每记一次都会写回），并提供「记一笔」就地弹出小弹窗；
         整张卡片（除「记一笔」按钮外）点任意位置都能进全屏计数器/计时器页。
         产后把这一排藏掉：已经没有胎动可数，宫缩计时器算的是产程，留着只会误导。 -->
    <div v-if="!isPostpartum" v-show="!!dashboardData" class="tool-row">
      <div class="tool-card">
        <div class="tool-card-head">
          <span class="tool-card-icon"><AppIcon name="timer" :size="18" /></span>
          <router-link to="/contraction-timer" class="tool-card-title" aria-label="进入宫缩计时器">宫缩计时器</router-link>
        </div>
        <div class="tool-card-stat" :class="{ 'is-live': contractionActive, 'is-empty': contractionStatEmpty }">
          {{ contractionStatText }}
        </div>
        <!-- 临床参考（**不是诊断**）：只给一行结论，判不出来（数据不足）就不显示，
             免得在「今天还没记」下面再挂一行灰字。展开说明放在计时器页。 -->
        <div v-if="ctJudge.level !== 'unknown'" class="tool-card-level" :style="{ color: LEVEL_TOKEN[ctJudge.level] }">
          {{ ctJudge.text }}
        </div>
        <n-button size="tiny" type="primary" secondary :disabled="loading || !!dashboardError" @click="openQuickLog('contraction')">记一笔</n-button>
      </div>

      <div class="tool-card">
        <div class="tool-card-head">
          <span class="tool-card-icon"><FootstepsOutline aria-hidden="true" /></span>
          <router-link to="/fetal-movement-counter" class="tool-card-title" aria-label="进入胎动计数器">胎动计数器</router-link>
        </div>
        <div class="tool-card-stat" :class="{ 'is-live': fetalActive, 'is-empty': fetalMovementStatEmpty }">
          {{ fetalMovementStatText }}
        </div>
        <div v-if="fmJudge.level !== 'unknown'" class="tool-card-level" :style="{ color: LEVEL_TOKEN[fmJudge.level] }">
          {{ fmJudge.text }}
        </div>
        <n-button size="tiny" type="primary" secondary :disabled="loading || !!dashboardError" @click="openQuickLog('fetal_movement')">记一笔</n-button>
      </div>
    </div>

    <!-- 胎动 / 宫缩「快捷记一笔」——与记录页共用同一份小弹窗组件 -->
    <QuickLogDialog
      v-model:show="showFmQuickLog"
      type="fetal_movement"
      :pregnancy-id="pregnancyStore.currentPregnancy?.id"
      :date="todayStr"
      :note="noteForType(todayRecord, 'fetal_movement')"
      :existing="fmExisting"
      lock-date
    />
    <QuickLogDialog
      v-model:show="showContrQuickLog"
      type="contraction"
      :pregnancy-id="pregnancyStore.currentPregnancy?.id"
      :date="todayStr"
      :note="noteForType(todayRecord, 'contraction')"
      :existing="ctExisting"
      lock-date
    />

    <!-- ===== 今日记录 ===== -->
    <div class="section record-section">
      <div class="section-header">
        <h3>今日记录</h3>
        <router-link :to="{ path: '/record', query: { date: todayStr } }" class="view-all">
          {{ dashboardData?.has_today_record ? '查看详情 →' : '去记录 →' }}
        </router-link>
      </div>
      <div v-if="loading && !dashboardData" class="empty-hint" role="status">正在读取今日记录…</div>
      <div v-else-if="healthCards.length > 0" class="record-content">
        <!-- 健康数据宫格：只显示健康指标，统一卡片样式。
             ⚠️ 由 healthCards 计算属性数据驱动。这里以前是 9 条并列的 v-if，
                而外层判据却是 `Object.keys(todayRecord).length > 1`（只看「有没有任意一列」），
                两者口径不一致 ⇒ 只记了饮水/运动/备注、或只用过一次胎动计数器
                （daily-rollup 会补建当天记录行）时，外层判据为真、宫格一张卡都没有，
                于是渲染出一块 **0px 高的空盒子**，连「今天还没有记录」的空态也被 v-else 挡掉。
                （实测见 tools/verify/probe_dashboard_record_coverage.js） -->
        <div class="health-grid">
          <div class="hg-card" v-for="c in healthCards" :key="c.key" :class="{ 'hg-wide': c.key === 'blood_glucose' }">
            <span class="hg-label"><component :is="readingIcons[c.key] || FlaskOutline" aria-hidden="true" />{{ c.label }}</span>
            <span class="hg-val">{{ c.value }}<small v-if="c.unit">{{ c.unit }}</small></span>
          </div>
        </div>
      </div>
      <!-- 有记录、但没有任何「健康指标」能上宫格（饮水/运动/便便/症状/备注…，或只用过计数器）：
           说清楚「今天已经记了什么」，而不是给一个空盒子，也不能谎称「今天还没有记录」。 -->
      <div v-else-if="hasTodayRecord" class="record-content">
        <div class="other-recorded">
          <template v-if="otherRecordedItems.length">
            <span class="or-lead">今天已记录</span>
            <span class="or-chip" v-for="t in otherRecordedItems" :key="t">{{ t }}</span>
            <span class="or-hint">{{ hiddenTodayItems > 0 ? '部分记录项已隐藏，可在记录页「＋ 添加记录项」里调整' : '健康数据（体重 / 血压 / 胎心…）还没填，点右上角去补 →' }}</span>
          </template>
          <template v-else-if="hiddenTodayItems > 0">
            <span class="or-lead">今天的记录项已隐藏</span>
            <span class="or-hint">在记录页右上角「＋ 添加记录项」里可以重新打开</span>
          </template>
          <template v-else>
            <!-- 旧记录可能只有共享备注，不把内容当作某个指标，也不在首页暴露原文。 -->
            <span class="or-chip">今天已记录</span>
            <span class="or-hint">暂无可展示的健康数值。可在记录页查看或补充今天的内容。</span>
          </template>
        </div>
      </div>
      <router-link v-else :to="{ path: '/record', query: { date: todayStr } }" class="empty-record">
        <CreateOutline class="empty-icon" aria-hidden="true" />
        <span>今天还没有记录</span>
        <span class="empty-cta">点击去记录 →</span>
      </router-link>
    </div>

    </div>
    </div>

    <nav class="home-guides" aria-label="运动和恢复">
      <router-link to="/exercise-guide" class="eg-entry-card">
        <WalkOutline class="eg-entry-icon" aria-hidden="true" />
        <div class="eg-entry-body">
          <strong>运动指南</strong>
          <span>{{ isPostpartum ? '查看产后恢复期运动建议' : '按孕周查看适合的运动' }}</span>
        </div>
        <span class="eg-entry-arrow" aria-hidden="true">›</span>
      </router-link>
      <!-- 月子不占用底栏位置，保留首页独立入口。 -->
      <router-link to="/postpartum" class="eg-entry-card pp-entry-card">
        <MoonOutline class="eg-entry-icon" aria-hidden="true" />
        <div class="eg-entry-body">
          <strong>{{ ppEntryTitle }}</strong>
          <span>{{ isPostpartum ? ppEntrySub : '填写分娩日期，开启 42 天恢复记录' }}</span>
        </div>
        <span class="eg-entry-arrow" aria-hidden="true">›</span>
      </router-link>
    </nav>

    <div class="home-insights">
    <!-- ===== 宝宝成长曲线 =====
         产后不再显示：曲线画的是胎儿身长体重，产后看「第 14 周 · 柠檬大小」只会莫名其妙。
         数据仍留在库里（孕期回顾还能用），只是首页不展示。 -->
    <div class="section" v-if="fetalCurveData.length > 0 && !isPostpartum">
      <div class="section-header">
        <h3>宝宝成长曲线</h3>
        <span class="section-hint">第 {{ gestationalAge?.weeks }} 周</span>
      </div>
      <div class="dev-brief" v-if="development">
        <span class="dev-chip">{{ development.size }}</span>
        <span class="dev-chip">{{ development.weight }}</span>
        <span class="dev-chip" v-if="development.length_cm">{{ development.length_cm }}cm（{{ development.length_label }}）</span>
      </div>
      <div class="chart-wrap">
        <!-- ⚠️ 必须走 ChartContainer，不能直接用 <v-chart>：
             ECharts + zrender 实测 505 KB raw / 170 KB gzip，是本项目最大的单个依赖。
             直接 import 会让它进**首屏静态依赖链** —— 用户打开应用得先下完 170 KB 才看到第一屏，
             而成长曲线在很多孕期阶段根本不存在（产后直接隐藏），等于白下。
             ChartContainer 用动态 import + IntersectionObserver 把它挡在首屏之外：
             图没滚到 / 数据为空 ⇒ 永远不下载、不建图。 -->
        <ChartContainer :option="growthChartOption" height="260px" :dark="appStore.effectiveDark" />
      </div>
    </div>

    <!-- ===== 产检建议 =====
         产后隐藏：这些是按孕周排的产检（唐筛/大排畸…），已经生完了还提示
         「约孕15周 · 4 天后」只会让人以为漏做。产后复查的提示在月子页。 -->
    <div class="section" v-if="recommendedTodos.length > 0 && !isPostpartum">
      <div class="section-header">
        <h3>产检建议</h3>
        <router-link to="/checkup-schedule" class="view-all">全部 →</router-link>
      </div>
      <div class="checkup-list">
        <div v-for="item in recommendedTodos" :key="item.id" class="checkup-item">
          <!-- F7（2026-12-10）：week_range 可能是裸数字（"15"）也可能是整串（"15-20周(孕4-5月)"），
               统一交给 weekText 判断 —— 只有纯数字才补「周」 -->
          <div class="ci-week">{{ weekText(item.week_range) }}</div>
          <div class="ci-body">
            <div class="ci-name">
              {{ item.name }}
              <n-tag v-if="item.is_mandatory" size="tiny" type="error" :bordered="false">必检</n-tag>
              <n-tag v-else size="tiny" type="warning" :bordered="false">选检</n-tag>
            </div>
            <div class="ci-meta">{{ item.due_hint }}</div>
          </div>
          <div class="ci-status" :class="item.days_until != null && item.days_until < 0 ? 'past' : item.days_until <= 14 ? 'soon' : ''">
            {{ formatDaysUntil(item.days_until) }}
          </div>
        </div>
      </div>
    </div>

    <!-- ===== 准备清单 ===== -->
    <div class="section" v-if="checklistProgress && checklistProgress.total > 0">
      <div class="section-header">
        <h3>准备清单</h3>
        <router-link to="/checklist" class="view-all">查看全部 →</router-link>
      </div>
      <div class="cl-bar-outer mandatory">
        <div class="cl-bar-fill" :style="{ width: (checklistProgress.mandatory_percentage || 0) + '%' }"></div>
      </div>
      <div class="cl-summary">
        必备 {{ checklistProgress.mandatory_checked || 0 }}/{{ checklistProgress.mandatory_total || 0 }}
        <strong>{{ checklistProgress.mandatory_percentage || 0 }}%</strong>
        <span class="cl-sub"> · 全部 {{ checklistProgress.checked }}/{{ checklistProgress.total }}</span>
      </div>
    </div>

    <!-- ===== 最近产检 ===== -->
    <div class="section" v-if="lastCheckup">
      <div class="section-header">
        <h3>最近产检</h3>
        <router-link to="/checkup-schedule" class="view-all">全部 →</router-link>
      </div>
      <div class="lc-row">
        <div>
          <span class="lc-type">{{ lastCheckup.checkup_type }}</span>
          <span class="lc-date">{{ formatDate(lastCheckup.checkup_date) }}</span>
        </div>
        <span class="lc-week">孕{{ lastCheckup.gestational_week }}周</span>
      </div>
    </div>

    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, type Component } from 'vue'
import {
  CreateOutline, FitnessOutline, FlaskOutline, FootstepsOutline,
  HappyOutline, HeartOutline, MoonOutline, ScaleOutline,
  StatsChartOutline, ThermometerOutline, WalkOutline, WaterOutline,
} from '@vicons/ionicons5'
import HomeMoon from '@/components/HomeMoon.vue'
import { NInput, NButton, NTag, NDatePicker, NSelect, useMessage } from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { useAppStore } from '@/stores/app'
import { chartPalette } from '@/utils/chart-theme'
import { useGestationalAge } from '@/composables/useGestationalAge'
import { weekBabyTeaser, weekMomTeaser } from '@/data/weekly-development'
import { getDashboard } from '@/api/dashboard'
import { reminderApi } from '@/api/reminder'
import { pushApi } from '@/api/push'
import { markCheckupCompleted } from '@/api/checkup-schedule'
import { checkupApi } from '@/api/checkup'
import client from '@/api/client'
import { calculateGestationalAge } from '@/utils/gestational'
import { postpartumDayIndex, postpartumDaysLeft, POSTPARTUM_TOTAL_DAYS } from '@/utils/postpartum'
import { postpartumApi } from '@/api/postpartum'
import { postpartumWeekTip } from '@/data/postpartum-tips'
import {
  getMoodEmoji as moodEmojiOf,
  getMoodLabel as moodLabelOf,
  sleepQualityLabel,
  hasFetalMovementData,
  hasContractionData,
} from '@/utils/format'
import { judgeFetalMovement, judgeContraction, LEVEL_TOKEN } from '@/utils/clinical-standards'
import dayjs from 'dayjs'
import DoseTodayCard from '@/components/dose/DoseTodayCard.vue'
import QuickLogDialog from '@/components/record/QuickLogDialog.vue'
// ⚠️ 这里**不许**再 import 'vue-echarts' / 'echarts/*'：
//    任何静态 import 都会把 ECharts + zrender（505 KB raw / 170 KB gzip）拉进
//    **首屏静态依赖链** —— 用户打开应用必须先下完这 170 KB 才看到第一屏，
//    而成长曲线在产后根本不存在（整块被 v-if 隐藏），等于每台设备白下一份。
//    图表统一走 `@/components/common/ChartContainer.vue`：动态 import + 进入视口才渲染。
import ChartContainer from '@/components/common/ChartContainer.vue'
import AppIcon from '@/components/common/AppIcon.vue'
// 自定义记录条目（用户自建，2026-12-22）：首页「今日记录」兜底里也要报出今天记过的自定义项
import { customRecordTypes, customRecordValue, loadCustomRecordTypes } from '@/utils/custom-record'
import { weightDisplay, weightUnit, weightUnitLabel } from '@/utils/weight-unit'
import { loadUnitPrefs, toDisplayTemp, unitLabel as unitLabelOf } from '@/utils/units'
import { formatRecordNumber, recordPrecision } from '@/utils/record-precision'
import { isRecordTypeVisible } from '@/utils/record-visibility'
import { noteForType } from '@/utils/record-notes'
import { webAuthState } from '@/utils/web-auth'
const unitPrefs = loadUnitPrefs()
const tempUnitLabel = unitLabelOf('temp', unitPrefs)
const tempUnitForDisplay = unitPrefs.temp

// ECharts 的 `use([...])` 注册也一并搬进了 ChartContainer ——
// 这里再调一次等于把 echarts 又静态引进来（注册语句本身就要 import echarts/core）。
const pregnancyStore = usePregnancyStore()
const appStore = useAppStore()
const message = useMessage()

// ====== 月子入口卡片文案：填了分娩日期就显示真实产后天数，否则拉人进来填 ======
// 🔴 2026-12-11 P3-7：「今天」必须用**后端那一天**。首页原来拿浏览器本地日期算，
//    而月子页用的是 /postpartum/summary 回的 `today`（服务端 config.localToday()），
//    手机与 NAS 时区不同就会一边第 12 天、一边第 13 天。这里拉一次 summary 拿 `today`，
//    拿不到（断网/老库）就退回浏览器日期 —— 但算法本身已和 backend dayDiff 完全一致。
const serverToday = ref<string | null>(null)
const todayStr = ref(dayjs().format('YYYY-MM-DD'))

watch(
  [() => pregnancyStore.currentPregnancy?.delivery_date, () => pregnancyStore.currentPregnancy?.id, todayStr],
  async ([d, pid], _, onCleanup) => {
    let stale = false
    onCleanup(() => { stale = true })
    serverToday.value = null
    if (!d || !pid) return
    try {
      const res = await postpartumApi.summary(pid)
      if (!stale) serverToday.value = res.code === 0 && res.data ? res.data.today : null
    } catch {
      if (!stale) serverToday.value = null
    }
  },
  { immediate: true },
)

/** 产后第几天；没填分娩日期或日期在未来 → null（不猜） */
const ppDayIndex = computed(() =>
  postpartumDayIndex(pregnancyStore.currentPregnancy?.delivery_date, null, serverToday.value),
)
/** 是否已进入产后阶段：首页看板与「本周变化」都要据此换口径 */
const isPostpartum = computed(() => !!ppDayIndex.value && ppDayIndex.value >= 1)
const ppWeekTip = computed(() => postpartumWeekTip(ppDayIndex.value))

const ppEntryTitle = computed(() => {
  const day = ppDayIndex.value
  return day && day > 0 ? `月子 · 产后第 ${day} 天` : '月子 · 产后恢复'
})
const ppEntrySub = computed(() => {
  const day = ppDayIndex.value
  if (!day || day < 1) return '记下分娩日期，42 天倒计时 · 每天记恶露、伤口、体温和心情'
  const left = postpartumDaysLeft(day) ?? 0
  if (left > 0) return `还有 ${left} 天出月子 · 点进来记今天的恢复情况`
  return `已满 ${POSTPARTUM_TOTAL_DAYS} 天 · 漏记的日子还能补`
})

// ====== 实时孕周数据（基于预产期自动修正） ======
const {
  age: realtimeAge,
  daysUntilDue: realtimeDaysUntilDue,
  dueDate: realtimeDueDate,
  trimesterText: realtimeTrimesterText,
  stageKey: realtimeStageKey,
} = useGestationalAge()

const hasStage = computed(() => !!pregnancyStore.currentPregnancy && !!realtimeAge.value && realtimeStageKey.value !== 'unknown')
// 看板返回按自然日计算的剩余天数；尚未加载、跨日或预产期发生变化时回退到实时值。
const remainingDays = computed(() => {
  const data = dashboardData.value
  const remaining = data?.gestational_age?.days_until_due
  const live = realtimeDaysUntilDue.value
  return typeof remaining === 'number' && data?.pregnancy?.due_date === realtimeDueDate.value
    && dayjs().format('YYYY-MM-DD') === todayStr.value ? remaining : live
})
const journeyPercent = computed(() => {
  if (isPostpartum.value) return Math.min(100, 100 * (ppDayIndex.value ?? 0) / POSTPARTUM_TOTAL_DAYS)
  const age = realtimeAge.value
  if (!hasStage.value || !age || age.isPrePregnancy) return null
  const total = age.totalDays + remainingDays.value
  return total > 0 ? Math.max(0, Math.min(100, 100 * age.totalDays / total)) : null
})

// ====== 本周变化入口卡（简洁摘要，详情页 /weekly-detail） ======
/** 当前实际孕周（钳制 4~40）；备孕期无孕周，返回 null 显示引导文案 */
const weeklyCurrentWeek = computed(() => {
  const a = realtimeAge.value
  if (!hasStage.value || !a || a.isPrePregnancy) return null
  return Math.min(Math.max(a.weeks, 4), 40)
})
const weeklyDetailTarget = computed(() =>
  weeklyCurrentWeek.value
    ? { path: '/weekly-detail', query: { week: String(weeklyCurrentWeek.value) } }
    : '/weekly-detail'
)
const weeklyBabyTeaser = computed(() =>
  weeklyCurrentWeek.value ? weekBabyTeaser(weeklyCurrentWeek.value) : ''
)
const weeklyMomTeaser = computed(() =>
  weeklyCurrentWeek.value ? weekMomTeaser(weeklyCurrentWeek.value) : ''
)

/** 倒计时标签文字（根据状态动态变化）。 */
const countdownLabel = computed(() => {
  if (!realtimeAge.value) return '距离预产期'
  if (realtimeAge.value.isPrePregnancy) return '距预产期'
  if (realtimeAge.value.isOverdue) return '已过预产期'
  return '距离预产期'
})

/** 孕周显示文字（处理负数/边界情况）。 */
const realtimeAgeDisplay = computed(() => {
  if (!realtimeAge.value) return '--周--天'
  const a = realtimeAge.value
  if (a.isPrePregnancy) {
    // 备孕期：显示距离末次月经天数
    const absDays = Math.abs(a.totalDays)
    return `备孕期 · 距末次月经约${absDays}天`
  }
  if (a.isOverdue) {
    return `已过预产期 ${Math.abs(a.daysUntilDue)} 天`
  }
  return `${a.weeks}周${a.days}天`
})

// ====== 产后口径的首页看板（填了分娩日期后不再倒计预产期） ======
const heroLabel = computed(() => (isPostpartum.value ? '产后第' : countdownLabel.value))
const heroNumber = computed(() =>
  isPostpartum.value ? String(ppDayIndex.value) : String(Math.abs(remainingDays.value))
)
/** 左侧：「还有 X 天出月子」/「已满 42 天」；右侧：分娩日期 + 方式 */
const ppMetaLeft = computed(() => {
  const left = postpartumDaysLeft(ppDayIndex.value) ?? 0
  return left > 0 ? `还有 ${left} 天出月子` : `已满 ${POSTPARTUM_TOTAL_DAYS} 天`
})
const ppMetaRight = computed(() => {
  const p = pregnancyStore.currentPregnancy
  if (!p?.delivery_date) return ''
  const md = dayjs(p.delivery_date).format('MM-DD')
  return `${md} 分娩${p.delivery_type ? ' · ' + p.delivery_type : ''}`
})

const dashboardData = ref<any>(null)
const loading = ref(true)
const dashboardError = ref('')
const reminderOpen = ref(false)
const todosOpen = ref(false)
const newTodoTitle = ref('')
const newTodoDate = ref<string>(dayjs().format('YYYY-MM-DD'))
const newTodoTime = ref<string>('')

// 时间选项（每30分钟一个）
const timeOptions = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2)
  const m = (i % 2) * 30
  const v = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
  return { value: v, label: v }
})
const adding = ref(false)
const pushing = ref(false)

function toStageKey(trimester?: string): 'early' | 'mid' | 'late' {
  if (trimester === 'early' || trimester === '孕早期') return 'early'
  if (trimester === 'mid' || trimester === '孕中期') return 'mid'
  // ⚠️ 「备孕期」（LMP 填在未来才出现）原来会掉进 fallback 变成 'late'，
  //    于是备孕用户首页展示的是孕晚期内容。取孕早期内容比孕晚期更接近事实。
  if (trimester === '备孕期') return 'early'
  return 'late'
}

function isValidAge(age: { weeks: number; days: number } | null | undefined): boolean {
  return !!age && (age.weeks > 0 || age.days > 0)
}

const gestationalAge = computed(() => {
  const storeAge = pregnancyStore.gestationalAge
  if (isValidAge(storeAge)) {
    return { weeks: storeAge!.weeks, days: storeAge!.days, trimester: storeAge!.trimester }
  }
  const ga = dashboardData.value?.gestational_age
  if (isValidAge(ga)) {
    return { weeks: ga.weeks, days: ga.days, trimester: ga.trimester }
  }
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  if (lmp) {
    const local = calculateGestationalAge(lmp)
    return { weeks: local.weeks, days: local.days, trimester: local.trimester }
  }
  return null
})

const stageKey = computed<'early' | 'mid' | 'late'>(() => {
  if (dashboardData.value?.gestational_age?.stage_key) {
    return dashboardData.value.gestational_age.stage_key
  }
  return toStageKey(gestationalAge.value?.trimester)
})

const trimesterText = computed(() => {
  const t = gestationalAge.value?.trimester
  if (t === 'early' || t === '孕早期') return '孕早期'
  if (t === 'mid' || t === '孕中期') return '孕中期'
  if (t === 'late' || t === '孕晚期') return '孕晚期'
  return '孕早期'
})

const todayRecord = computed(() => dashboardData.value?.today_record)
const development = computed(() => dashboardData.value?.development)
const lastCheckup = computed(() => dashboardData.value?.last_checkup)
const checklistProgress = computed(() => dashboardData.value?.checklist_progress)

const todayTodos = computed(() => {
  const all = dashboardData.value?.today_todos || []
  if (!isPostpartum.value) return all
  // 产后不再把孕期产检（唐筛/大排畸…）挂在看板上：这些检查已经过去了，
  // 留一个「还有 4 天」只会让人以为自己漏做了。42 天复查的提示在月子页里。
  return all.filter((t: any) => !String(t?.type || '').includes('checkup'))
})
const recommendedTodos = computed(() => dashboardData.value?.recommended_todos || [])
// 不修改后端返回的待办数组；今天的提醒不因明天或更远的安排而折叠。
const firstTodos = computed(() => Math.max(3, todayCount.value))
const visibleTodos = computed(() => {
  const today = todayTodos.value.filter((item: any) => item.days_until === 0)
  const rest = todayTodos.value.filter((item: any) => item.days_until !== 0)
  const ordered = [...today, ...rest]
  return todosOpen.value ? ordered : ordered.slice(0, firstTodos.value)
})

// F7（2026-12-10）：`recommended_todos[].week_range` 是**裸数字**（后端给 "15"），
// 而产检页排期的 week_range 是整串「15-20周(孕4-5月)」。两种格式共用同一段展示代码，
// 只能按内容判断：纯数字补一个「周」，已经是人话就原样显示 —— 不许无条件再拼「周」。
// F8（2026-12-10 续）：第三种形态「裸区间」也不能漏 —— "15-20" 只认 /^\d+$/ 会被原样输出，
// 于是又变成丢单位（「15-20」而不是「15-20周」）。判据按内容分三档，绝不看「我以为的那一种」。
const weekText = (w: unknown) => {
  const s = String(w ?? '').trim()
  if (!s) return '--'
  if (/^\d+$/.test(s)) return s + '周'
  if (/^\d+\s*[-~～]\s*\d+$/.test(s)) return s.replace(/\s+/g, '') + '周'
  return s
}

const fetalCurveData = computed(() => dashboardData.value?.fetal_development_curve || [])
const weightHistory = computed(() => dashboardData.value?.weight_history || [])

const growthChartOption = computed(() => {
  // 图表是 canvas 渲染、不吃 CSS 变量 ⇒ 轴/刻度/图例要显式按主题取色
  const p = chartPalette(appStore.effectiveDark)
  const currentWeek = gestationalAge.value?.weeks || 0
  const curve = fetalCurveData.value as any[]
  const weeks = curve.map((d: any) => d.week + '周')
  const fetalWeights = curve.map((d: any) => d.weight_g)

  const motherData: any[] = []
  const wh = weightHistory.value as any[]
  if (wh.length > 0 && lmpDate.value) {
    const lmp = dayjs(lmpDate.value)
    wh.forEach((r: any) => {
      const recDate = dayjs(r.date)
      const diffDays = recDate.diff(lmp, 'day')
      if (diffDays >= 0) {
        const w = Math.floor(diffDays / 7)
        motherData.push({ week: w, weight: weightDisplay(r.weight, weightUnit.value, recordPrecision.value) })
      }
    })
  }

  const motherWeights: (number | null)[] = weeks.map((_: string, i: number) => {
    const wk = curve[i]?.week
    const match = motherData.find((m: any) => m.week === wk)
    return match ? match.weight : null
  })

  return {
    tooltip: {
      trigger: 'axis',
      backgroundColor: p.tooltipBg,
      borderColor: p.tooltipBorder,
      textStyle: { fontSize: 12, color: p.tooltipText },
      formatter: (params: any) => {
        let tip = params[0]?.axisValue || ''
        params.forEach((p: any) => {
          if (p.value != null) {
            const unit = p.seriesName === '宝宝体重' ? 'g' : weightUnitLabel.value
            tip += `<br/>${p.marker} ${p.seriesName}：${p.value}${unit}`
          }
        })
        return tip
      },
    },
    legend: {
      bottom: 0,
      textStyle: { fontSize: 11, color: p.text },
      itemWidth: 14,
      itemHeight: 8,
    },
    grid: { left: 45, right: 45, top: 16, bottom: 36 },
    xAxis: {
      type: 'category',
      data: weeks,
      axisLabel: {
        fontSize: 10,
        color: p.textWeak,
        interval: (i: number) => i % 4 === 0 || curve[i]?.week === currentWeek,
      },
      axisTick: { show: false },
      axisLine: { lineStyle: { color: p.axisLine } },
    },
    yAxis: [
      {
        type: 'value',
        name: '宝宝(g)',
        nameTextStyle: { fontSize: 10, color: '#AB47BC' },
        axisLabel: { fontSize: 10, color: '#AB47BC' },
        splitLine: { lineStyle: { type: 'dashed', color: p.splitLine } },
      },
      {
        type: 'value',
        name: `妈妈(${weightUnitLabel.value})`,
        nameTextStyle: { fontSize: 10, color: '#E8A0BF' },
        axisLabel: { fontSize: 10, color: '#E8A0BF' },
        splitLine: { show: false },
      },
    ],
    series: [
      {
        name: '宝宝体重',
        type: 'line',
        yAxisIndex: 0,
        data: fetalWeights,
        smooth: true,
        symbol: 'none',
        lineStyle: { color: '#AB47BC', width: 2 },
        areaStyle: {
          color: {
            type: 'linear', x: 0, y: 0, x2: 0, y2: 1,
            colorStops: [
              { offset: 0, color: 'rgba(171,71,188,0.2)' },
              { offset: 1, color: 'rgba(171,71,188,0.02)' },
            ],
          },
        },
        markLine: currentWeek > 0 ? {
          silent: true,
          symbol: 'none',
          lineStyle: { color: '#E8A0BF', type: 'dashed', width: 1.5 },
          data: [{ xAxis: (currentWeek - 1) + '周' }],
          label: { show: true, formatter: '当前', fontSize: 10, color: '#E8A0BF' },
        } : undefined,
      },
      {
        name: '妈妈体重',
        type: 'line',
        yAxisIndex: 1,
        data: motherWeights,
        smooth: true,
        symbol: 'circle',
        symbolSize: 5,
        lineStyle: { color: '#E8A0BF', width: 2 },
        itemStyle: { color: '#E8A0BF' },
      },
    ],
  }
})

// 心情 emoji 统一取自 utils/format 的唯一真源。
// 以前这里自己抄了一份数组，字符与其它页面不一致（😕🙂 vs 😔😊），
// 导致同一天的心情在首页和日记页显示的脸不一样。
function moodEmoji(mood: number): string {
  return moodEmojiOf(mood, '😐')
}

// 心情文案同源：`utils/format` 的 getMoodLabel（改文案只改 MOOD_OPTIONS 一处）。
// 2026-12-11 P3-4：这里原本又抄了一份 `['', '很差', ...]`，与 MOOD_OPTIONS 同义重复 ——
// 将来只改一处就会出现「首页写不错、日记页写还行」这种同一格数据两种说法。
function moodLabel(mood: number): string {
  return moodLabelOf(mood) || '--'
}

function formatDate(d: string | undefined): string {
  if (!d) return '--'
  return dayjs(d).format('MM-DD')
}

function formatShortDate(d: string | undefined): string {
  if (!d) return ''
  return dayjs(d).format('M/D')
}

/** 倒计时格式化：还有X天 / 今天 / 已过X天 */
function formatCountdown(dateStr: string | undefined): string {
  if (!dateStr) return ''
  const d = dayjs(dateStr)
  const today = dayjs().startOf('day')
  const diff = d.diff(today, 'day')
  if (diff === 0) return '📍 今天'
  if (diff === 1) return '⏰ 明天'
  if (diff > 1 && diff <= 7) return `还有 ${diff} 天`
  if (diff > 7) return d.format('MM/DD') + ` (还有${diff}天)`
  if (diff < 0) return `已过 ${Math.abs(diff)} 天`
  return d.format('MM/DD')
}

function formatDaysUntil(days: number | null | undefined): string {
  if (days == null) return ''
  if (days < 0) return `已过${Math.abs(days)}天`
  if (days === 0) return '今天'
  if (days <= 7) return `${days}天后`
  return `${Math.ceil(days / 7)}周后`
}

function reminderTitle(item: any): string {
  const title = item.name || item.title || '提醒'
  // 排期提醒由服务端拼接倒计时；下方时间行已展示，避免同卡同时写「还有0天」和「今天」。
  if (item.type !== 'checkup_reminder' || item.days_until == null) return title
  const suffix = ` (还有${item.days_until}天)`
  return title.endsWith(suffix) ? title.slice(0, -suffix.length) : title
}

function todoIcon(item: any): string {
  const t = item.type || item.source_type || ''
  if (t === 'checkup_reminder') return '🏥'
  if (t === 'custom_checkup') return '🏥'
  if (t === 'plan' || item.id === 'plan_today') return '📋'
  const icons: Record<string, string> = { manual: '📌', medication: '💊', exercise: '🏃', custom: '📌' }
  return icons[t] || '⏰'
}

const todayCaption = computed(() => {
  const day = dayjs(todayStr.value)
  return `${day.format('M月D日')}  星期${'日一二三四五六'[day.day()]}`
})
const readingIcons: Record<string, Component> = {
  weight: ScaleOutline, mood: HappyOutline, fetal_heart_rate: HeartOutline,
  sleep: MoonOutline, blood_pressure: FitnessOutline, body_temperature: ThermometerOutline,
  blood_glucose: WaterOutline,
}

// ===== 胎动 / 宫缩卡片的「展示 + 快捷记录」=====
// 数值一律读 today_record（daily_record 的汇总列）。口径说明：
//   · 计数器/计时器：每记一次以及结束会话时，后端 daily-rollup 都会把当天所有会话汇总写回
//     ⇒ 汇总列拿到的就是「今天一共数了多少」；
//   · 只手填、没用过计数器的用户：汇总列就是他自己填的值，同样正确。
// 所以不需要在前端再调会话接口求和，少一次请求也不会两处数字打架。
const showFmQuickLog = ref(false)
const showContrQuickLog = ref(false)

function openQuickLog(type: 'fetal_movement' | 'contraction') {
  refreshDay()
  if (dashboardError.value || loading.value) {
    message.warning('请先等待今日记录加载完成，失败时请重试')
    return
  }
  if (type === 'fetal_movement') showFmQuickLog.value = true
  else showContrQuickLog.value = true
}

/**
 * 传给「记一笔」弹窗的**当天已有汇总值**。
 *
 * 🔴 不传的后果：弹窗每次打开都是空表单，用户填「5 次」就把计数器刚写回的
 *    「20 次」整个覆盖掉，而且全程没有任何提示 —— 上午那 20 次就这么没了。
 *    传下去之后弹窗会先显示「这一天已记 20 次」，再让用户选追加还是改为。
 */
const fmExisting = computed(() => {
  const r: any = todayRecord.value
  return {
    count: r?.fetal_movement_count ?? null,
    duration: r?.fetal_movement_duration ?? null,
  }
})
const ctExisting = computed(() => {
  const r: any = todayRecord.value
  return {
    count: r?.contraction_count ?? null,
    duration: r?.contraction_duration ?? null,
    interval: r?.contraction_interval ?? null,
    pain: r?.contraction_pain ?? null,
  }
})

/** 宫缩正在进行（计时器还没点结束）——后端 dashboard 已算好这个标志，此前前端 0 处引用 */
const contractionActive = computed(() => !!dashboardData.value?.contraction_active)
/**
 * 「挂着但早已停下」的计时会话（第 179 轮）：今天开过计时、最后一次宫缩距今 > 2 小时。
 * 服务端用与计时页同一个出处（`services/session-carry.js`）算出 `close_at_hms` / `idle_minutes`；
 * 进计时页会自动按那一刻收尾，所以首页不能再写「计时中…」—— 那是在替一个早已停下的计时器作证。
 */
const contractionStale = computed(() => {
  const s: any = dashboardData.value?.contraction_stale
  if (!s || s.close_at_hms == null) return null
  return { hm: String(s.close_at_hms).slice(0, 5), idle: Number(s.idle_minutes || 0) }
})
/**
 * 胎动「还在数」/「挂着但早已停下」（第 181 轮）：与宫缩卡同一份出处 `services/session-carry.js`。
 * 此前胎动卡只有「今日 N 次」—— 08:00 开过一次计数、之后再没进页面，首页看不出它还没结束，
 * 而进计数器页就会被按「最后一次胎动的时刻」收尾。两卡不该一个说状态、一个只说数字。
 */
const fetalActive = computed(() => !!dashboardData.value?.fetal_active)
const fetalStale = computed(() => {
  const s: any = dashboardData.value?.fetal_stale
  if (!s || s.close_at_hms == null) return null
  return { hm: String(s.close_at_hms).slice(0, 5), idle: Number(s.idle_minutes || 0) }
})
/** 空转多久（人话：< 60 分钟说分钟，否则说小时） */
function idleText(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 1) return '不到 1 分钟'
  if (minutes < 60) return `${Math.round(minutes)} 分钟`
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  return m ? `${h} 小时 ${m} 分` : `${h} 小时`
}

const numText = (v: any) => formatRecordNumber(v) || (v == null ? '' : String(v))

const fetalMovementStatText = computed(() => {
  const r: any = todayRecord.value
  const c = r?.fetal_movement_count
  const d = r?.fetal_movement_duration
  const live = fetalActive.value
  const stale = fetalStale.value
  // 第 181 轮：状态放最前，「今天已经记了什么」照常拼在后面（同宫缩卡的写法）
  const staleHead = stale ? `上次计数停在 ${stale.hm}（已停 ${idleText(stale.idle)}）` : ''
  // 空态判据与记录页 hasDataForType 对齐：只填了用时、没填次数的日子不是「还没记」
  // ⚠️ 别写「点右侧」：卡片的进入方式是标题链接的 ::after 铺满整卡（点卡片任意位置都能进），
  //    右侧并没有一个专门入口。写错位置等于把人指到一个不存在的按钮上。
  if ((c == null || c === '') && !d) {
    if (live) return '计数中…（点卡片继续）'
    return stale ? `${staleHead} · 点卡片收尾` : '今天还没记 · 点卡片进入计数器'
  }
  const n = Number(dashboardData.value?.fetal_movement_sessions || 0)
  // 第 182 轮：同一天的次数有两个出处 —— 会话合计（明细弹窗、统计曲线）与
  // daily_record 汇总列（本卡、记录页行、CSV）。用户在记录页「记一笔 · 追加」补的
  // 几次只进汇总列，卡片若只说「共 4 次」，点进明细只有 1 条就像丢了 3 次。
  // 差额由服务端 `daily-rollup.manualDiff()` 算好（与明细弹窗同一个函数），这里只拼字。
  const manual = Number(dashboardData.value?.fetal_manual_count || 0)
  // 会话数写出来：统计曲线一天只取次数最高的那一次，首页写清「几次会话 · 共几次」，
  // 用户拿去跟曲线比时不会以为有一边算错了
  let head: string
  if (c == null || c === '') {
    head = '今日次数未记'
  } else if (n > 1) {
    head = `今日 ${n} 次会话 · 共 ${numText(c)} 次` + (manual ? `（含手填 ${manual} 次）` : '')
  } else if (n === 1) {
    head = `今日 ${numText(c)} 次` + (manual ? `（含手填 ${manual} 次）` : '')
  } else {
    head = `今日 ${numText(c)} 次（手填，无计时明细）`
  }
  const prefix = live ? '计数中… ' : stale ? `${staleHead} · ` : ''
  return prefix + head + (d ? ` · 用时 ${numText(d)} 分钟` : '')
})
// 🔴 空态判据走 utils/format 的唯一真源（首页卡片 / 记录页条目 / 宫格三处共用）。
//    此前三处各写一份，判据一改就漏 —— 例如「只选了疼痛程度」的日子，
//    旧判据只看持续/间隔 ⇒ 库里有数据、页面却写「今天还没记」。
const fetalMovementStatEmpty = computed(() => {
  if (fetalActive.value || fetalStale.value) return false
  return !hasFetalMovementData(todayRecord.value)
})

/**
 * 临床参考判读（**不是诊断**）：拿今天的次数 / 用时按指南口径折算。
 * 只给一行短结论贴在卡片上，展开说明放在计数器页。
 */
const fmJudge = computed(() =>
  judgeFetalMovement({
    count: fmExisting.value.count,
    durationMin: fmExisting.value.duration,
    weeks: gestationalAge.value?.weeks ?? null,
  })
)
const ctJudge = computed(() =>
  judgeContraction({
    durationSec: ctExisting.value.duration,
    intervalMin: ctExisting.value.interval,
    weeks: gestationalAge.value?.weeks ?? null,
  })
)

const contractionStatText = computed(() => {
  // 🔴 「计时中」不再整块盖掉当日统计：此前该分支直接 return「计时中…」，
  //    用户今天已经记下的「N 次 · 持续 X 秒」整个看不见。计时是「正在进行」的状态，
  //    与「今天已经记了什么」并不互斥 —— 状态放最前，统计照常拼在后面。
  const r: any = todayRecord.value
  const live = contractionActive.value
  const stale = contractionStale.value
  const c = r?.contraction_count
  const d = r?.contraction_duration
  const itv = r?.contraction_interval
  // 第 179 轮：还挂着但已停下（空转 > 2 小时）—— 不写「计时中」，如实写它停在哪一刻
  const staleHead = stale ? `上次计时停在 ${stale.hm}（已停 ${idleText(stale.idle)}）` : ''
  if (live && (c == null || c === '') && !d && !itv) return '计时中…（点卡片继续）'
  if (!live && (c == null || c === '') && !d && !itv) {
    return stale ? `${staleHead} · 点卡片收尾` : '今天还没记 · 点卡片进入计时器'
  }
  const n = Number(dashboardData.value?.contraction_sessions || 0)
  // 第 182 轮：与胎动卡同一条 —— 「4 条」里有几条不在会话明细里（手填/改过），说清楚
  const manual = Number(dashboardData.value?.contraction_manual_count || 0)
  let t = live ? '计时中… ' : stale ? `${staleHead} · ` : ''
  // 只手填了持续/间隔、没记次数的日子：不写「今日 0 次」、也不谎称「还没记」
  if (c == null || c === '') {
    t += '今日次数未记'
  } else if (n > 1) {
    t += `今日 ${n} 次会话 · 共 ${numText(c)} 次` + (manual ? `（含手填 ${manual} 次）` : '')
  } else if (n === 1) {
    t += `今日 ${numText(c)} 次` + (manual ? `（含手填 ${manual} 次）` : '')
  } else {
    t += `今日 ${numText(c)} 次（手填，无计时明细）`
  }
  if (d) t += ` · 持续 ${numText(d)} 秒`
  if (itv) t += ` · 间隔 ${numText(itv)} 分`
  return t
})
// 同胎动：走唯一真源（计时中不算空态 —— 正在进行与「今天已记了什么」不互斥）
const contractionStatEmpty = computed(() =>
  contractionActive.value || contractionStale.value ? false : !hasContractionData(todayRecord.value)
)

// 快捷记一笔保存后，本页的「今日」数字要立刻跟着变
onMounted(() => window.addEventListener('record-added', loadDashboard))
onUnmounted(() => window.removeEventListener('record-added', loadDashboard))


// ⚠️ 这里曾有第三份睡眠质量映射（中文↔英文），且兜底返回 '一般' ——
//    于是「没记质量」会被显示成「一般」，而记录列表/统计面板的兜底各不相同。
//    现已收口到 utils/format 的唯一真源（铁律 #34），本页直接用共享函数。

// 分组可见性计算（仅保留健康数据相关）
const hasGlucose = computed(() => {
  const r = todayRecord.value
  return !!(r?.blood_glucose_fasting || r?.blood_glucose_1h || r?.blood_glucose_2h)
})

/** 血糖显示文本：合并多值为一行 */
const glucoseDisplayText = computed(() => {
  const r = todayRecord.value
  const parts: string[] = []
  if (r?.blood_glucose_fasting) parts.push(`空腹${numText(r.blood_glucose_fasting)}`)
  if (r?.blood_glucose_1h) parts.push(`1h${numText(r.blood_glucose_1h)}`)
  if (r?.blood_glucose_2h) parts.push(`2h${numText(r.blood_glucose_2h)}`)
  return parts.join(' / ') || '--'
})

const lmpDate = computed(() => pregnancyStore.currentPregnancy?.last_period_date)

/** 今天到底有没有记录行（后端按 `today_record.id` 判的，前端只读同一个标志，不自己再判一次）。 */
const hasTodayRecord = computed(() => !!dashboardData.value?.has_today_record)

/**
 * 首页「今日记录」宫格要显示的卡片 —— **数据驱动，唯一真源**。
 *
 * 这里以前是模板里 9 条并列的 `v-if="todayRecord.xxx != null"`，和外层判据各说各话；
 * 现在收成一份数组，卡片数量 = 数组长度，模板不再自己判断。
 * 判定条件逐条照搬原来的写法（含 `!= null` 与真值判断的区别），行为不变。
 *
 * ⚠️ 只放「健康指标」。其余类别（饮水/运动/症状/…）不上宫格，
 *    但必须在这块板块里露名字，见 otherRecordedItems —— 否则板块会变成空盒子。
 */
const healthCards = computed<Array<{ key: string; icon?: string; value: any; unit?: string; label: string }>>(() => {
  const r: any = todayRecord.value
  if (!r) return []
  const cards: Array<{ key: string; icon?: string; value: any; unit?: string; label: string }> = []
  // 隐藏的记录项连首页今日宫格也不显示（与记录页 / 统计页同一份可见性偏好）
  if (isRecordTypeVisible('weight') && r.weight != null) {
    cards.push({ key: 'weight', value: weightDisplay(r.weight, weightUnit.value, recordPrecision.value), unit: weightUnitLabel.value, label: '体重' })
  }
  if (isRecordTypeVisible('mood') && r.mood != null) {
    cards.push({ key: 'mood', icon: moodEmoji(r.mood), value: moodLabel(r.mood), label: '心情' })
  }
  if (isRecordTypeVisible('fetal_heart_rate') && r.fetal_heart_rate != null) {
    cards.push({ key: 'fetal_heart_rate', value: numText(r.fetal_heart_rate), unit: 'bpm', label: '胎心' })
  }
  if (isRecordTypeVisible('sleep') && (r.sleep_hours != null || r.sleep_quality)) {
    const q = sleepQualityLabel(r.sleep_quality)
    cards.push({ key: 'sleep', value: r.sleep_hours == null || r.sleep_hours === '' ? '--' : numText(r.sleep_hours), unit: 'h', label: q ? '睡眠 ' + q : '睡眠' })
  }
  if (isRecordTypeVisible('blood_pressure') && r.blood_pressure_systolic) {
    cards.push({ key: 'blood_pressure', value: `${numText(r.blood_pressure_systolic)}/${r.blood_pressure_diastolic ? numText(r.blood_pressure_diastolic) : '--'}`, label: '血压' })
  }
  if (isRecordTypeVisible('temperature') && r.body_temperature) {
    cards.push({ key: 'body_temperature', value: toDisplayTemp(r.body_temperature, tempUnitForDisplay, recordPrecision.value), unit: tempUnitLabel, label: '体温' })
  }
  if (isRecordTypeVisible('blood_glucose') && hasGlucose.value) {
    cards.push({ key: 'blood_glucose', value: glucoseDisplayText.value, label: '血糖' })
  }
  if (isRecordTypeVisible('uric_acid') && r.uric_acid != null) {
    cards.push({ key: 'uric_acid', value: numText(r.uric_acid), unit: 'μmol/L', label: '尿酸' })
  }
  if (isRecordTypeVisible('hcg') && r.hcg_value != null) {
    cards.push({ key: 'hcg', value: numText(r.hcg_value), label: 'HCG' })
  }
  return cards
})

function parseJsonArray(v: any): any[] {
  try {
    const a = JSON.parse(v || '[]')
    return Array.isArray(a) ? a : []
  } catch {
    return []
  }
}

/**
 * 「非健康指标」的记录类别里，今天哪些有数据 —— 给空宫格时兜底展示用。
 *
 * ⚠️ label 逐字抄自记录页 `RecordList.allCategories`（饮水/饮食备注/皮肤状况/排尿情况…），
 *    两边必须一一对应，否则首页写的名字和记录页对不上。
 *    `verify_record_entrypoints.js` 有断言盯着这件事：记录页每新增一个类别，
 *    这里不跟上就会红（防止首页悄悄漏掉一整类）。
 *
 * 不在这里列的：9 个健康指标（上面宫格）；计划（在「今日待办」板块里，且它的"完成」
 * 是待办语义，不适合当普通记录列出来）。
 *
 * 胎动 / 宫缩虽然下面各有一张工具卡，也照样列 —— 它们确实写回了当天的 daily_record
 * （见后端 services/daily-rollup.js），只说「今天已记录」却不说是哪两类，读起来是断的。
 */
const OTHER_RECORD_CATEGORIES: Array<{ label: string; type?: string; has: (r: any) => boolean }> = [
  { label: '胎动', type: 'fetal_movement', has: r => !!(r.fetal_movement_count || r.fetal_movement_duration) },
  { label: '宫缩', type: 'contraction', has: r => !!(r.contraction_duration || r.contraction_interval) },
  // 早孕激素化验（2026-12-22 新增）：记录页每新增一个类别，这里必须报到（verify_record_entrypoints 有断言）
  { label: '孕酮', type: 'progesterone', has: r => r.progesterone != null && r.progesterone !== '' },
  { label: '雌二醇', type: 'estradiol', has: r => r.estradiol != null && r.estradiol !== '' },
  { label: '促黄体生成素', type: 'lh', has: r => r.lh != null && r.lh !== '' },
  // 产检 / B超测量 + 孕期常见化验（2026-12-22 补全遗漏的记录字段）：记录页每新增一个类别，这里必须报到
  { label: '孕囊', type: 'gestational_sac', has: r => (r.gestational_sac != null && r.gestational_sac !== '') || !!r.gestational_sac_size },
  { label: '宫高', type: 'fundal_height', has: r => r.fundal_height != null && r.fundal_height !== '' },
  { label: '腹围', type: 'abdominal_girth', has: r => r.abdominal_girth != null && r.abdominal_girth !== '' },
  { label: '胎位', type: 'fetal_position', has: r => r.fetal_position != null && r.fetal_position !== '' },
  { label: '宫颈长度', type: 'cervical_length', has: r => r.cervical_length != null && r.cervical_length !== '' },
  { label: '羊水指数', type: 'amniotic_fluid_index', has: r => r.amniotic_fluid_index != null && r.amniotic_fluid_index !== '' },
  { label: '脐动脉S/D', type: 'umbilical_sd', has: r => r.umbilical_sd != null && r.umbilical_sd !== '' },
  { label: '胎儿估重', type: 'fetal_weight_est', has: r => r.fetal_weight_est != null && r.fetal_weight_est !== '' },
  { label: '血红蛋白', type: 'hemoglobin', has: r => r.hemoglobin != null && r.hemoglobin !== '' },
  { label: '促甲状腺激素', type: 'tsh', has: r => r.tsh != null && r.tsh !== '' },
  { label: '铁蛋白', type: 'ferritin', has: r => r.ferritin != null && r.ferritin !== '' },
  { label: '维生素D', type: 'vitamin_d', has: r => r.vitamin_d != null && r.vitamin_d !== '' },
  { label: '糖化血红蛋白', type: 'hba1c', has: r => r.hba1c != null && r.hba1c !== '' },
  { label: '总胆汁酸', type: 'bile_acid', has: r => r.bile_acid != null && r.bile_acid !== '' },
  { label: '三围', type: 'waist', has: r => (r.bust != null && r.bust !== '') || (r.waist != null && r.waist !== '') || (r.hip != null && r.hip !== '') },
  { label: '水肿', type: 'edema', has: r => r.edema_level != null && r.edema_level !== '' },
  { label: '症状', type: 'symptoms', has: r => parseJsonArray(r.symptoms).length > 0 },
  { label: '分泌物', type: 'discharge', has: r => r.vaginal_discharge != null && r.vaginal_discharge !== '' },
  { label: '皮肤状况', type: 'skin', has: r => r.skin_condition != null && r.skin_condition !== '' },
  { label: '排尿情况', type: 'urination', has: r => r.urination_frequency != null && r.urination_frequency !== '' },
  { label: '便便', type: 'stool', has: r => !!r.stool_record },
  { label: '饮水', type: 'water', has: r => !!r.water_intake },
  { label: '饮食备注', type: 'diet', has: r => !!r.diet_note },
  { label: '运动', type: 'exercise', has: r => !!(r.exercise_type || r.exercise_duration || r.exercise_intensity) },
  { label: '营养补充', type: 'supplement', has: r => !!r.supplement_record },
  { label: '用药', type: 'medication', has: r => parseJsonArray(r.medication).length > 0 },
  { label: '好习惯', type: 'habit', has: r => !!r.habit_text },
  { label: '爱爱', type: 'intimacy', has: r => !!(r.intimacy_record || r.intimacy_note) },
  // 备注已按记录项隔离到 record_notes[type]，各自由上面对应类目概括；不再把共享 note
  // （可能装着睡眠时段 / 日记 HTML / 旧版残留文本）单列成「备注」一项。
]

const otherRecordedItems = computed<string[]>(() => {
  const r: any = todayRecord.value
  if (!r) return []
  const items = OTHER_RECORD_CATEGORIES
    .filter(c => (!c.type || isRecordTypeVisible(c.type)) && c.has(r))
    .map(c => c.label)
  // 自定义记录条目（用户自建，2026-12-22）：今天记了哪几项就报哪几项（与记录页同读 daily_record.custom_records）
  for (const t of customRecordTypes.value) {
    if (isRecordTypeVisible(t.id) && customRecordValue(r, t.id) !== undefined) items.push(t.name)
  }
  return items
})

/** 今天实际记了、但被用户在「管理记录项」里关掉的内容条数（只用于全隐藏时给一句引导，不泄露具体值） */
const hiddenTodayItems = computed<number>(() => {
  const r: any = todayRecord.value
  if (!r) return 0
  let n = 0
  const check = (type: string, has: boolean) => { if (has && !isRecordTypeVisible(type)) n += 1 }
  check('weight', r.weight != null)
  check('mood', r.mood != null)
  check('fetal_heart_rate', r.fetal_heart_rate != null)
  check('sleep', r.sleep_hours != null || !!r.sleep_quality)
  check('blood_pressure', !!r.blood_pressure_systolic)
  check('temperature', !!r.body_temperature)
  check('blood_glucose', hasGlucose.value)
  check('uric_acid', r.uric_acid != null)
  check('hcg', r.hcg_value != null)
  for (const c of OTHER_RECORD_CATEGORIES) {
    if (c.type && c.has(r) && !isRecordTypeVisible(c.type)) n += 1
  }
  for (const t of customRecordTypes.value) {
    if (!isRecordTypeVisible(t.id) && customRecordValue(r, t.id) !== undefined) n += 1
  }
  return n
})

/**
 * 是不是「计划」条目。
 * 两种来源：① 新的计划存在待办表（reminder_type='plan'）；② 历史计划曾是当天记录的
 * plan_text，后端会以 type='plan' 的形式合并进来。两者都要认得。
 */
function isPlanItem(item: any): boolean {
  return item?.reminder_type === 'plan' || item?.type === 'plan'
}

/** 今日要做的（计划 + 提醒 + 今天的产检），供看板标题分区显示 */
const todayCount = computed(() => todayTodos.value.filter((t: any) => t.days_until === 0).length)
/** 孕期计划：今天之后的（含产检安排） */
const upcomingCount = computed(() => todayTodos.value.filter((t: any) => t.days_until !== 0).length)

/**
 * 判断该条目是否可在首页看板直接完成（计划+手动提醒可以，产检不行）。
 *
 * ⚠️ **历史计划**（存在 `daily_record.plan_text` 里的那些）只有"今天这一条"能在首页完成：
 *    它的完成态是当天记录上的一列 `is_plan_done` —— **一天一个布尔**，不是待办表里的一行。
 *    所以在未来/过去那几天的历史计划上点「完成」，实际只会把**今天**标成已完成（语义是错的）。
 *    新计划都已存进待办表（`reminder_type='plan'`）、一条一状态，不受这个限制。
 */
function canCompleteOnDashboard(item: any): boolean {
  const t = item.type || ''
  // 历史计划（plan_text）：只有今天这条能在首页完成
  if (t === 'plan') return item.trigger_date === todayStr.value || item.id === 'plan_today'
  // 待办表里的条目（新计划 reminder_type='plan' / 手动提醒）：一条一状态，随时可完成
  if (!t || t === 'manual' || t === 'reminder') return true
  // 产检相关（产检提醒 / 自定义产检）：去产检页完成
  return false
}

async function completeTodo(item: any) {
  const type = item.type || ''
  // 1) 历史计划 → 写当天记录的 is_plan_done
  if (type === 'plan') {
    const recordId = dashboardData.value?.today_record?.id
    if (!recordId) {
      // 🔴 以前这里是 `if (recordId) { … }`：不成立时**什么都不写**，却照样走到下面提示「已完成」
      //    —— 纯假成功（用户以为标上了、刷新一下又回来了）。现在直接告诉他为什么不行。
      message.error('今天还没有任何记录，暂时无法标记计划完成')
      return
    }
    try {
      await client.put(`/daily-records/${recordId}`, { is_plan_done: 1 })
    } catch (e: any) {
      message.error('操作失败: ' + (e?.message || ''))
      return
    }
  }
  // 2) 待办表条目（手动提醒 / 新计划）→ 标记这一条完成
  //    ⚠️ 只认待办表的两种；自定义产检的 id 是 `custom_xxx`，拿它去 PUT /reminders 必然失败，
  //    所以判据与 canCompleteOnDashboard 保持一致（不再用 `!type.startsWith('checkup')` 这种松条件）。
  else if (type === 'reminder' || type === 'manual' || !type) {
    if (!item.id) { message.error('这条待办缺少 id，无法完成'); return }
    try {
      await reminderApi.complete(item.id)
    } catch (e: any) {
      message.error('操作失败: ' + (e?.message || ''))
      return
    }
  }
  // 3) 产检类型 → 不在首页处理（去产检页完成）
  else { return }

  await loadDashboard()
  message.success('已完成')
}

async function quickAddReminder() {
  const title = newTodoTitle.value.trim()
  if (adding.value || !title || !pregnancyStore.currentPregnancy) return
  adding.value = true
  try {
    // 🔴 以前这里有两个 bug，都是"接口照常成功、数据却不对"：
    //   ① priority 传 'normal' —— 后端白名单只有 high/medium/low，非法值被**静默降级**
    //      成 medium。前端等于从来没真正决定过优先级。
    //   ② 把 HH:mm 拼进 trigger_date（"2026-10-15 08:00"）⇒ 日期列里存脏数据，
    //      任何按日期比较/筛选的地方都会行为怪异；后端本来就有独立的 trigger_time 列。
    // 现在按表的语义分开传。
    const pid = pregnancyStore.currentPregnancy.id
    await reminderApi.create({
      pregnancy_id: pid,
      title,
      trigger_date: newTodoDate.value || dayjs().format('YYYY-MM-DD'),
      trigger_time: newTodoTime.value || null,
      priority: 'medium',
      source_type: 'manual',
    })
    if (pid !== pregnancyStore.currentPregnancy?.id) return
    newTodoTitle.value = ''
    newTodoTime.value = ''
    newTodoDate.value = todayStr.value
    reminderOpen.value = false
    await loadDashboard()
    message.success('已添加')
  } catch { message.error('添加失败') }
  finally { adding.value = false }
}

async function pushToWecom() {
  if (!pregnancyStore.currentPregnancy) return
  pushing.value = true
  try {
    // 推到所有已启用的渠道（企业微信 / 飞书）
    const res: any = await pushApi.dailyPushAll(pregnancyStore.currentPregnancy.id)
    if (res.code === 0) {
      if (res.data && res.data.partial_failed) message.warning(res.message || '部分渠道推送失败')
      else message.success(res.message || '每日看板已推送')
    }
    else if (res.code === 1002) message.warning(res.message || '推送失败')
    else message.info(res.message || '已发送请求')
  } catch (e: any) {
    message.error(e?.message || '推送失败，请先在设置页检查推送配置')
  } finally { pushing.value = false }
}

let dashboardRequest = 0
async function loadDashboard() {
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid) return
  const seq = ++dashboardRequest
  loading.value = true
  try {
    const res: any = await getDashboard(pid)
    if (seq !== dashboardRequest) return
    if (res.code !== 0 || !res.data || (res.data.pregnancy?.id && res.data.pregnancy.id !== pid)) throw new Error('首页数据不可用')
    dashboardData.value = res.data
    dashboardError.value = ''
  } catch (e: any) {
    if (seq !== dashboardRequest) return
    dashboardError.value = dashboardData.value ? '刷新失败，当前显示的是上次加载的内容。' : '今日记录和提醒未能加载，请检查连接。'
    console.error('加载看板失败:', e?.message || e)
  } finally {
    if (seq === dashboardRequest) loading.value = false
  }
}

// 跨日后不能把昨天的计数当今天的基础值。已打开的表单保留原日期，不替用户迁移草稿。
let dayTimer: ReturnType<typeof setInterval> | undefined
function refreshDay() {
  const day = dayjs().format('YYYY-MM-DD')
  if (day === todayStr.value || showFmQuickLog.value || showContrQuickLog.value) return
  if (!reminderOpen.value && !newTodoTitle.value && newTodoDate.value === todayStr.value) newTodoDate.value = day
  todayStr.value = day
  dashboardData.value = null
  dashboardError.value = ''
  loadDashboard()
}
watch([showFmQuickLog, showContrQuickLog], refreshDay)
onMounted(() => {
  if (!pregnancyStore.currentPregnancy) pregnancyStore.fetchActivePregnancy()
  loadCustomRecordTypes()
  document.addEventListener('visibilitychange', refreshDay)
  dayTimer = setInterval(refreshDay, 60000)
})
onUnmounted(() => {
  dashboardRequest++
  document.removeEventListener('visibilitychange', refreshDay)
  clearInterval(dayTimer)
})
watch(() => pregnancyStore.currentPregnancy?.id, (pid) => {
  dashboardRequest++
  dashboardData.value = null
  dashboardError.value = ''
  reminderOpen.value = todosOpen.value = false
  showFmQuickLog.value = showContrQuickLog.value = false
  newTodoTitle.value = ''
  newTodoDate.value = todayStr.value
  newTodoTime.value = ''
  loading.value = !!pid
  if (pid) loadDashboard()
}, { immediate: true })
</script>

<style scoped>
.dashboard-view {
  --home-gap: 16px;
  max-width: 1160px;
  margin: 0 auto;
  padding: 20px 18px 36px;
  color: var(--text-color);
  container: home / inline-size;
}
.home-intro, .home-work, .home-insights, .home-guides, .home-checkins, .home-agenda {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--home-gap);
  min-width: 0;
}
.home-work, .home-guides, .home-insights:not(:empty), .home-error { margin-top: var(--home-gap); }
.home-work, .home-insights, .home-agenda, .home-checkins { align-content: start; align-items: start; }
.home-intro { gap: 0; border-radius: 23px; background: var(--bg-card); box-shadow: var(--shadow-sm); border: 1px solid var(--border-color); }
.home-agenda:empty, .home-checkins:empty, .home-insights:empty { display: none; }
.home-agenda :deep(.dose-card) { margin: 0; border: 1px solid var(--border-color); border-radius: 18px; }
.home-agenda :deep(.dose-empty) { color: var(--text-secondary); }
.dashboard-view :is(a, button):focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.home-error { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; color: var(--error-ink); background: var(--bg-tint-danger); padding: 6px 16px; border-radius: 12px; }
.home-error button, .home-toggle, .more-todos {
  background: transparent; border: none; min-height: 44px; padding: 0 6px;
  font: inherit; font-size: 13px; font-weight: 600; color: var(--rose-ink); cursor: pointer;
}
.home-error button { margin-left: auto; }
.home-error button:disabled { color: var(--text-hint); cursor: wait; }
.countdown-card {
  position: relative;
  display: flex;
  align-items: center;
  overflow: hidden;
  padding: 24px 28px;
  min-height: 210px;
  border-radius: 22px;
  background-color: var(--bg-card);
}
.countdown-card.stage-early { background: linear-gradient(120deg, var(--bg-tint-cream), var(--bg-tint-pink)); }
.countdown-card.stage-mid { background: linear-gradient(115deg, var(--bg-tint-blue), var(--bg-elev) 50%, var(--tint-active)); }
.countdown-card.stage-late { background: linear-gradient(120deg, var(--bg-tint-pink), var(--tint-active)); }
.countdown-card.stage-preparing { background: linear-gradient(120deg, var(--bg-elev), var(--bg-tint-blue)); }
.countdown-card.stage-nursing { background: linear-gradient(120deg, var(--bg-tint-mint), var(--bg-tint-cream)); }
.countdown-card.stage-unknown { background: linear-gradient(120deg, var(--bg-tint-blue), var(--bg-elev)); }
.countdown-copy { width: 61%; position: relative; font-variant-numeric: tabular-nums; }
.home-dateline, .countdown-meta, .home-cta { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
.home-dateline { color: var(--text-secondary); font-size: 13px; font-weight: 600; }
.home-stage-label { font-size: 12px; color: var(--rose-ink); background: var(--tint-active); padding: 3px 10px; border-radius: 20px; }
.countdown-row, .home-greeting { margin: 12px 0 9px; color: var(--text-color); font-size: 22px; line-height: 1.25; font-weight: 600; }
.countdown-row strong { font-size: 44px; line-height: 1.1; letter-spacing: -.03em; }
.countdown-meta { font-size: 13px; color: var(--text-secondary); }
.countdown-meta b { color: var(--rose-ink); font-size: 15px; }
.home-progress { height: 5px; margin: 16px 5px 0 0; max-width: 330px; border-radius: 8px; background: var(--border-color); }
.home-progress > div { position: relative; height: 100%; border-radius: inherit; background: linear-gradient(90deg, var(--accent-lilac), var(--accent-warm)); }
.home-progress .app-icon { position: absolute; right: -7px; top: -5px; fill: var(--primary-color); color: var(--primary-color); }
.home-cta { margin-top: 20px; gap: 8px; }
.home-primary, .home-secondary {
  display: inline-flex; gap: 6px; align-items: center; justify-content: center;
  font: inherit; font-size: 14px; font-weight: 600; text-decoration: none; cursor: pointer;
  min-height: 44px; padding: 0 18px; border-radius: 14px; border: 1px solid transparent;
}
.home-primary { color: var(--text-inverse); background: var(--primary-color); }
.home-primary:hover { background: var(--primary-color-hover); }
.home-secondary { color: var(--rose-ink); background: var(--bg-card); border-color: var(--border-color); }
.home-secondary:hover { border-color: var(--primary-color); }
.home-cta svg, .teaser-icon { width: 18px; height: 18px; flex: none; }

/* ===== 本周变化入口卡（简洁，详情在独立页） ===== */
.weekly-entry {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 8px;
  padding: 18px 22px;
  min-width: 0;
  border-radius: 22px;
  text-decoration: none;
}
.weekly-entry:hover { background: var(--tint-selected); }
.weekly-entry:hover .weekly-entry-more { text-decoration: underline; }
.weekly-entry-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 10px;
  flex-wrap: wrap;
}
.weekly-entry-head h3 {
  font-size: 16px;
  font-weight: 700;
  margin: 0;
  color: var(--text-color);
}
.weekly-entry-week {
  font-size: 13px;
  font-weight: 700;
  color: var(--primary-color);
}
.weekly-entry-teaser {
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--text-secondary);
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: 9px;
  overflow-wrap: anywhere;
}
.teaser-label { flex: none; color: var(--info-ink); background: var(--bg-tint-blue); border-radius: 7px; padding: 1px 7px; font-size: 12px; font-weight: 600; }
.weekly-entry-teaser + .weekly-entry-teaser .teaser-label { color: var(--rose-ink); background: var(--bg-tint-pink); }
.weekly-entry-more { font-size: 13px; color: var(--rose-ink); font-weight: 600; align-self: flex-end; }

.section {
  min-width: 0;
  background: var(--bg-card);
  border-radius: 18px;
  padding: 16px 18px;
  box-shadow: var(--shadow-sm);
  border: 1px solid var(--border-color);
}
.section-header { display: flex; flex-wrap: wrap; gap: 4px 10px; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.section-header h3 { font-size: 16px; font-weight: 700; margin: 0; display: inline-flex; align-items: center; gap: 8px; }
.section-header h3::before { content: ''; width: 4px; height: 15px; border-radius: 6px; background: var(--primary-color); }
.section-header .view-all { display: inline-flex; align-items: center; min-height: 44px; margin-block: -6px; color: var(--rose-ink); }
.section-hint { font-size: 12px; color: var(--text-hint, #94a3b8); }
.view-all {
  font-size: 13px;
  color: var(--primary-color, #c44680);
  text-decoration: none;
  font-weight: 600;
  transition: opacity var(--transition-fast);
}
.view-all:hover { opacity: 0.75; }
.chart-wrap { margin: 0 -4px; }

/* 首页不再放与侧边栏 / 底栏重复的常用功能入口 */
.home-toggle:hover, .more-todos:hover { background: var(--tint-hover); color: var(--rose-ink); }

.dev-brief { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.dev-chip {
  padding: 4px 10px; border-radius: 8px; background: var(--bg-tint-pink, #f3e8ff); color: var(--lilac-ink, #7c3aed);
  font-size: 12px; font-weight: 600;
}

.empty-hint { text-align: center; color: var(--text-hint, #94a3b8); font-size: 13px; padding: 16px 0; }

.checkup-list { display: flex; flex-direction: column; gap: 8px; }
.checkup-item {
  display: flex; align-items: center; gap: 12px; padding: 10px 12px;
  border-radius: 12px; background: var(--bg-tint-blue); flex-wrap: wrap;
}
.ci-week {
  font-size: 12px; font-weight: 700; color: var(--info-ink); max-width: 30%; overflow-wrap: anywhere;
  min-width: 48px; text-align: center; background: var(--bg-card); padding: 4px 6px;
  border-radius: 8px;
}
.ci-body { flex: 1 1 108px; min-width: 0; overflow-wrap: anywhere; }
.ci-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; flex-wrap: wrap; gap: 6px; }
.ci-meta { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
.ci-status { font-size: 12px; font-weight: 600; color: var(--text-secondary); white-space: nowrap; }
.ci-status.soon { color: var(--warning-ink); }
.ci-status.past { color: var(--error-ink); }

.reminder-board { container-type: inline-size; }
.reminder-board .section-header { margin-block: -6px 4px; }
.home-toggle { border-radius: 10px; }
.more-todos { display: block; width: 100%; margin-top: 6px; border-radius: 10px; }
.plan-summary { display: flex; flex-wrap: wrap; gap: 4px 14px; margin-bottom: 4px; color: var(--text-secondary); font-size: 12px; }
.plan-summary span:first-child { font-weight: 600; color: var(--rose-ink); }
.plan-list { display: flex; flex-direction: column; gap: 6px; }
.plan-item {
  display: flex; align-items: center; gap: 10px; padding: 10px 12px;
  border-radius: 10px; background: var(--bg-color-2, #f8fafc); transition: background .15s;
}
.plan-item:hover { background: var(--border-color-soft, #f1f5f9); }
.plan-item.is-today { background: var(--bg-tint-cream); border-left: 3px solid var(--warning-color); }
.plan-item.is-past .plan-meta { color: var(--error-ink); }
.plan-item.is-completed { background: var(--border-color-soft); }
.plan-item.is-completed .plan-icon { filter: grayscale(0.5); }
.plan-item .completed-text { text-decoration: line-through; color: var(--text-secondary); }
.completed-badge { font-size: 12px; color: var(--success-ink); font-weight: 500; }
.plan-icon { font-size: 18px; }
.plan-body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.plan-title { font-size: 14px; font-weight: 600; color: var(--text-color); display: block; }
.plan-meta { font-size: 12px; color: var(--text-secondary); }
.plan-note { display: block; margin-top: 2px; font-size: 11px; line-height: 1.45; color: var(--text-secondary, #64748b); white-space: pre-wrap; word-break: break-word; }
/* 「计划」小标签：与产检提醒、手动待办区分开 */
.plan-tag {
  display: inline-block; margin-right: 5px; padding: 0 5px;
  border-radius: 4px; font-size: 10px; line-height: 16px;
  background: var(--bg-tint-pink, #fdf1f5); color: var(--primary-color, #7c5cbf);
  vertical-align: 1px;
}
.header-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px; }
.quick-add-row { padding: 6px 0 14px; }
.reminder-board :deep(.n-button) { min-height: 38px; }
@container (max-width: 480px) {
  .reminder-board .quick-add-row { display: grid; grid-template-columns: minmax(132px, 1fr) minmax(90px, 1fr); }
  .reminder-board .quick-add-row :is(.quick-title, .n-button) { grid-column: 1 / -1; }
  .reminder-board .quick-add-row :is(.quick-date, .quick-time) { width: 100%; }
}

/* 快捷添加提醒：宽屏一行（标题 flex 撑开 + 日期 130 / 时间 110 固定不被压），
   ≤768 改两列网格（标题占满第一行，日期与时间各半，按钮整行），
   不再出现「550px 的列里塞 130px 日期 + 110px 时间」那种左边一窄条、右边全空的样子。
   `.quick-date/.quick-time` 必须同时给 width 与 flex 基数：只给内联 width 时，
   flex 会把它压到 75px，日期显示成「2026-」（2026-12-09 实测）。 */
.quick-add-row { display: flex; gap: 8px; margin-top: 4px; align-items: center; }
.quick-add-row .quick-title { flex: 1 1 auto; min-width: 0; }
.quick-add-row .quick-date { flex: 0 0 130px; width: 130px; }
.quick-add-row .quick-time { flex: 0 0 110px; width: 110px; }
.quick-add-row > .n-button { flex: 0 0 auto; }
@media (max-width: 768px) {
  .quick-add-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .quick-add-row .quick-title { grid-column: 1 / -1; }
  .quick-add-row .quick-date,
  .quick-add-row .quick-time { width: 100%; flex: none; }
  .quick-add-row > .n-button { grid-column: 1 / -1; width: 100%; }
}

/* 运动建议入口 */
.eg-entry-card {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 16px;
  background: var(--bg-tint-mint);
  border: 1px solid var(--border-color);
  border-radius: 16px;
  text-decoration: none;
  color: inherit;
  transition: box-shadow .15s;
}
.eg-entry-card:hover { box-shadow: var(--shadow-sm); border-color: var(--border-color-strong); }
.eg-entry-icon { width: 42px; height: 42px; padding: 9px; flex: none; border-radius: 14px; color: var(--success-ink); background: var(--bg-card); }
.eg-entry-body {
  flex: 1;
  display: flex;
  flex-direction: column;
}
.eg-entry-body strong { font-size: 15px; color: var(--text-color, #333); }
.eg-entry-body span { font-size: 12px; color: var(--text-secondary); margin-top: 2px; }
.eg-entry-arrow { font-size: 20px; color: var(--text-secondary); }
.pp-entry-card { background: var(--bg-tint-pink); }
.pp-entry-card .eg-entry-icon { color: var(--rose-ink); }

/* ===== 胎动 / 宫缩卡片：展示今日数据 + 快捷记录 =====
   ⚠️ 卡片整体可点用「拉伸链接」实现：卡片外包 router-link 会让「记一笔」变成嵌套可点区域，
      所以改为**标题链接的 ::after 铺满整卡**；「记一笔」按钮用 z-index 抬到覆盖层之上。
      （此前承担进入的「›」符号已按用户反馈移除——符号突兀，且只有点符号才能进。）
      配色沿用原卡片（浅粉→浅紫渐变）。 */
.tool-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.tool-card {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 15px;
  border-radius: 18px;
  background: linear-gradient(120deg, var(--bg-tint-pink), var(--bg-card));
  border: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm);
  min-width: 0;
  position: relative;   /* 拉伸链接的定位基准：整卡可点 */
  cursor: pointer;
}
.tool-card + .tool-card { background: linear-gradient(120deg, var(--bg-tint-blue), var(--bg-card)); }
.tool-card:hover { border-color: var(--primary-soft); }
.tool-card-head { display: flex; align-items: center; gap: 8px; min-width: 0; }
.tool-card-icon { display: grid; place-items: center; width: 34px; height: 34px; flex: none; border-radius: 11px; background: var(--tint-active); color: var(--rose-ink); }
.tool-card + .tool-card .tool-card-icon { color: var(--info-ink); background: var(--bg-hover); }
.tool-card-icon svg { width: 20px; height: 20px; }
.tool-card-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-color, #333);
  text-decoration: none;
  min-width: 0;
  overflow-wrap: anywhere;
}
.tool-card-title:hover { color: var(--primary-color, #c44680); }
/* 拉伸链接：标题链接的 ::after 铺满整卡 ⇒ 点卡片任意位置都能进全屏页；
   「记一笔」按钮用 z-index 抬到覆盖层之上（见下方 .n-button 规则），点它不会误跳转。 */
.tool-card-title::after { content: ''; position: absolute; inset: 0; }
.tool-card-stat {
  font-size: 12px;
  line-height: 1.35;
  color: var(--text-secondary, #4b5563);
  /* 留最小高度：没数据时卡片不至于比有数据时矮一截、两卡高度不一致 */
  min-height: 32px;
}
.tool-card-stat.is-empty { color: var(--text-secondary); min-height: 0; }
.tool-card-stat.is-live { color: var(--primary-color, #c44680); font-weight: 600; }
/* 临床参考判读：一行结论，颜色由 LEVEL_TOKEN 给（跟随主题，深色下自动翻转） */
.tool-card-level {
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.3;
}
.tool-card :deep(.n-button) { margin-top: auto; position: relative; z-index: 1; min-height: 40px; font-size: 13px; border-radius: 11px; }

.record-content { display: flex; flex-direction: column; gap: 10px; }
.health-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr));
  gap: 8px;
}
.hg-card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  padding: 12px;
  border-radius: 13px;
  background: var(--bg-color);
  gap: 6px;
}
.hg-label { display: flex; align-items: center; gap: 5px; font-size: 13px; color: var(--text-secondary); }
.hg-label svg { width: 17px; height: 17px; flex: none; color: var(--rose-ink); }
.hg-val { font-size: 18px; font-weight: 700; font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.hg-val small { font-size: 12px; font-weight: 500; color: var(--text-secondary); margin-left: 4px; }
.hg-wide { grid-column: 1 / -1; }
.hg-wide .hg-val { font-size: 15px; }

/* 有记录、但没填任何健康指标时的兜底：把「今天记了什么」列出来，不留空盒子 */
.other-recorded {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  padding: 12px; border-radius: 10px; background: var(--bg-tint-pink, #fdf4ff);
}
.or-lead { font-size: 12px; color: var(--text-secondary, #64748b); font-weight: 600; }
.or-chip {
  font-size: 12px; padding: 2px 9px; border-radius: 999px;
  background: var(--bg-elev, #ffffff); color: var(--primary-color, #c44680); border: 1px solid var(--border-color, #f5d0e6);
}
.or-hint { flex-basis: 100%; font-size: 11px; color: var(--text-hint, #94a3b8); margin-top: 2px; }

.empty-record {
  display: flex; flex-direction: column; align-items: center; gap: 6px;
  padding: 24px; color: var(--text-hint, #94a3b8); font-size: 13px;
  text-decoration: none; border-radius: 10px; transition: background .15s;
}
.empty-record:hover { background: var(--bg-color-2, #f8fafc); }
.empty-icon { width: 30px; height: 30px; color: var(--primary-color); }
.empty-cta { color: var(--primary-color, #c44680); font-weight: 600; font-size: 13px; }

.cl-bar-outer { height: 8px; background: var(--border-color-soft, #e2e8f0); border-radius: 4px; overflow: hidden; margin-bottom: 8px; }
.cl-bar-outer.mandatory { background: var(--border-color); }
.cl-bar-fill { height: 100%; background: linear-gradient(90deg, var(--accent-lilac), var(--accent-warm)); border-radius: 4px; transition: width .4s; }
.cl-summary { text-align: center; font-size: 13px; color: var(--text-secondary, #64748b); }
.cl-summary strong { color: var(--primary-color, #c44680); font-size: 15px; margin-left: 4px; }
.cl-sub { color: var(--text-secondary); font-size: 12px; margin-left: 4px; }

.lc-row { display: flex; flex-wrap: wrap; overflow-wrap: anywhere; justify-content: space-between; align-items: center; padding: 10px 12px; background: var(--bg-color-2); border-radius: 10px; }
.lc-type { font-size: 14px; font-weight: 600; margin-right: 8px; }
.lc-date { font-size: 12px; color: var(--text-hint); }
.lc-week { font-size: 13px; font-weight: 600; color: var(--primary-color, #c44680); }

/* 以主内容净宽切换布局，侧栏展开时无需猜测窗口大小。 */
@container home (min-width: 840px) {
  .home-intro { grid-template-columns: minmax(0, 1.28fr) minmax(0, 1fr); }
  .home-work { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-insights { grid-template-columns: repeat(auto-fit, minmax(400px, 1fr)); }
  .home-insights > .section { align-self: stretch; }
  .countdown-card { padding: 22px; }
  .home-agenda:only-child, .home-checkins:only-child { grid-column: 1 / -1; }
}
@container home (min-width: 570px) {
  .home-guides { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@container home (max-width: 839px) {
  .home-checkins { order: -1; }
  .weekly-entry { padding: 12px 16px; gap: 6px; }
  .weekly-entry-more { font-size: 12px; }
  .tool-card { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 6px; }
  .tool-card :deep(.n-button) { grid-column: 2; grid-row: 1 / 3; margin: 0; align-self: center; min-height: 44px; }
  .tool-card-stat, .tool-card-level { grid-column: 1; }
  .tool-card-level { grid-column: 1 / -1; }
}
@media (max-width: 768px) {
  .dashboard-view { --home-gap: 12px; padding: 10px 10px 20px; }
  .section { padding: 14px; border-radius: 16px; }
}
@container home (max-width: 566px) {
  .countdown-card { padding: 16px; }
  .countdown-copy { width: 65%; }
  .countdown-row, .home-greeting { font-size: 18px; margin: 8px 0; }
  .countdown-row strong { font-size: 36px; }
  .countdown-meta, .home-dateline { font-size: 12px; gap: 2px 8px; }
  .home-cta { margin-top: 16px; gap: 6px; }
  .home-primary, .home-secondary { font-size: 13px; padding: 0 10px; gap: 4px; border-radius: 12px; }
  .countdown-card .home-moon { top: -6px; width: 40%; right: -2%; }
  .home-progress { margin: 12px 7px 0; }
  .home-cta { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .home-primary, .home-secondary { justify-content: center; min-height: 44px; padding-inline: 5px; }
  .home-checkins .hg-card { min-width: 0; overflow-wrap: anywhere; }
  .tool-row { gap: 8px; }
  .tool-card { display: flex; padding: 11px; align-items: stretch; }
  .tool-card :deep(.n-button) { margin-top: auto; align-self: stretch; }
  .tool-card-icon { width: 28px; height: 28px; }
  .tool-card-head { gap: 6px; }
  .weekly-entry-teaser { font-size: 13px; }
  .health-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .hg-card:only-child { grid-column: 1 / -1; }
  .ci-week { min-width: 40px; font-size: 11px; }
  .home-agenda :deep(.dose-card) { padding: 14px; }
}
@container home (max-width: 340px) {
  .countdown-copy { width: 70%; }
  .countdown-card .home-moon { width: 35%; }
  .home-primary, .home-secondary { padding: 0 7px; }
  .tool-card { padding: 10px 8px; }
  .tool-card-title { font-size: 13px; }
}
@media (prefers-reduced-motion: reduce) {
  .dashboard-view *, .dashboard-view *::before { transition: none; }
}
</style>
