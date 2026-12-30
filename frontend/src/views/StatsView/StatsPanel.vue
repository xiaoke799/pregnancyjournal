<template>
  <div ref="panelRoot" class="stats-panel" :class="{ 'stats-panel--page': size === 'page' }" role="region" :aria-labelledby="panelTitleId">
    <!-- 先看一天，再看时段；某天没填时也可以翻日、补记。 -->
    <div v-if="!loading && !loadError && !profileMissing" class="today-form-wrap">
      <TodayFormCard
        :record="formRecord" :date="formDate" :today="todayKey" :min-date="formMinDate"
        :linkable-types="linkableTypes"
        @open-day="openDay" @change-date="changeFormDate" @focus-type="focusTodayType"
      />
    </div>
    <div class="stats-header">
      <!-- 时段和导出范围相互独立，导出选项按需展开。 -->
      <div class="stats-header-top">
        <div class="stats-title-row">
          <span class="stats-title-badge" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M4 19V11" /><path d="M10 19V5" /><path d="M16 19v-8" /><path d="M22 19H2" />
            </svg>
          </span>
          <component :is="titleTag" :id="panelTitleId" class="stats-title">{{ title }}</component>
        </div>
        <!-- 记录项显示管理：隐藏的记录项在统计里也不显示（数据不删）。
             入口放在统计页，用户看到「这项统计怎么没了」时能就地找回。 -->
        <div class="stats-manage-row">
          <span v-if="hiddenRecordTypeCount > 0" class="stats-manage-hint">已隐藏 {{ hiddenRecordTypeCount }} 个记录项（统计里不显示）</span>
          <button type="button" class="stats-manage-link" @click="showVisibilityDialog = true">＋ 添加记录项</button>
          <button v-if="$slots.export" type="button" class="stats-manage-link stats-export-trigger"
            :aria-controls="`${panelTitleId}-export`" :aria-expanded="showExport" @click="showExport = !showExport">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
            </svg>导出
          </button>
        </div>
      </div>
      <div v-if="$slots.export" v-show="showExport" :id="`${panelTitleId}-export`"><slot name="export" /></div>
      <div class="period-line">
        <div class="period-tabs" role="group" aria-label="统计时段">
          <button
            v-for="p in periodOptions" :key="p.value"
            type="button" class="period-tab" :class="{ active: period === p.value }"
            :aria-pressed="period === p.value"
            @click="switchPeriod(p.value)"
          >{{ p.label }}</button>
        </div>
        <div class="period-info">{{ periodLabel }}</div>
      </div>

      <!-- 本期提醒：13 张曲线卡要滚很久才看完，"哪一项越了参考区间"必须在上方就能看到。
           只有真的越界才出现；没测过相关指标时不显示（空数据不是"正常"）。
           胶囊可点：直接滚到对应卡片并闪一下 —— 知道"血糖超阈 2 天"却还要自己找卡，等于没说。 -->
      <div v-if="alertChips.length" class="alert-row">
        <span class="alert-label">本期提醒</span>
        <button
          v-for="c in alertChips" :key="c.text" type="button"
          class="alert-chip" @click="focusMetric(c.metric)"
        >{{ c.text }}</button>
        <button type="button" class="alert-more-btn" :aria-expanded="showAlertList" aria-controls="stats-alert-list" @click="showAlertList = !showAlertList">
          {{ showAlertList ? '收起明细' : '看是哪几天' }}
        </button>
      </div>
      <div v-else-if="hasRangeData" class="alert-row">
        <span class="alert-label">本期提醒</span>
        <span class="alert-chip alert-chip--ok">已记录的{{ measuredRangeText }}均在参考区间内</span>
      </div>

      <!-- 明细：光给天数不够，孕期复诊时医生问的就是"哪一天、多少" -->
      <div v-if="showAlertList && alertRows.length" id="stats-alert-list" class="alert-list">
        <!-- 明细不是终点：看到"12-04 餐后1h 7.8 偏高"，下一步一定是回去看那天的备注/吃了什么。
             记录页已经能读 `?date=`，这一跳就是它唯一的真实消费者。 -->
        <div class="alert-tip">点某一行可跳到那天的记录</div>
        <button
          v-for="o in visibleAlertRows" :key="o.date + o.label"
          type="button" class="alert-item" :aria-label="alertRowLabel(o)" @click="openDay(o.date)"
        >
          <span class="ai-date">{{ o.date }}</span>
          <span class="ai-label">{{ o.label }}</span>
          <span class="ai-value" :class="`ai-value--${o.verdict}`">{{ o.value }} {{ o.unit }}</span>
          <span class="ai-verdict">{{ o.verdict === 'high' ? '偏高' : '偏低' }}</span>
          <span class="ai-go" aria-hidden="true">›</span>
        </button>
        <div v-if="alertRows.length > ALERT_ROW_LIMIT" class="alert-rest">
          <span v-if="!showAllAlerts">另有 {{ alertRows.length - ALERT_ROW_LIMIT }} 条未展开（按日期倒序）</span>
          <button
            type="button" class="alert-rest-toggle"
            :aria-expanded="showAllAlerts" aria-controls="stats-alert-list"
            @click="showAllAlerts = !showAllAlerts"
          >{{ showAllAlerts ? '收起明细' : `展开全部 ${alertRows.length} 条` }}</button>
        </div>
      </div>
      <!-- 口径说明收进可展开的「参考区间说明」：常驻一大段字会把头部撑乱，需要的人点开即可 -->
      <details v-if="hasRangeData" class="alert-note-box">
        <summary class="alert-note-summary">参考区间说明</summary>
        <div class="alert-note">参考区间取自妊娠期高血压、高血糖诊治指南与胎心基线；血糖按<b>日常管理目标</b>判读（不是 75g OGTT 的诊断界值）。仅作提示，不替代医生判断。</div>
      </details>
    </div>

    <!-- 加载中 -->
    <div v-if="loading && records.length === 0" class="loading-state" role="status" aria-live="polite">
      <span class="loading-spinner" aria-hidden="true"></span> 加载中...
    </div>

    <!-- 加载失败：不能说成「暂无数据」（那是让用户以为自己没记过） -->
    <div v-if="loadError" class="stats-error" role="alert">
      <span class="stats-error-text">{{ loadError }}</span>
      <button type="button" class="stats-retry-btn" :disabled="loading" @click="loadData">重试</button>
    </div>

    <!-- 空状态 -->
    <div v-if="!loading && !loadError && records.length === 0" class="empty-state">
      <span class="empty-icon" aria-hidden="true">📈</span>
      <span class="empty-text">{{ emptyText }}</span>
      <router-link v-if="profileMissing" to="/settings" class="empty-link">去设置孕周</router-link>
      <router-link v-else-if="size === 'page' && allRecords.length === 0" to="/record" class="empty-link">去记录今天</router-link>
    </div>

    <!-- 图表区域 -->
    <div v-if="!loadError && records.length > 0" class="charts-section">
      <div v-if="hasTrendCards" class="stats-section-head">
        <h3 class="stats-section-title">趋势曲线</h3>
        <span class="stats-section-sub">按指标查看所选时段的变化</span>
      </div>
      <!-- 指标分类筛选：三十张卡一路平铺太长、找不到想看的那张，先按类别收窄范围；
           计数只算当前时段真有数据的卡（没有卡的类别不出现）。 -->
      <div v-if="hasTrendCards && trendCats.length > 1" class="metric-filter" role="group" aria-label="趋势曲线分类筛选">
        <button
          v-for="c in trendCats" :key="c.key"
          type="button" class="metric-filter-chip"
          :class="{ active: activeTrendCat === c.key }"
          :aria-pressed="activeTrendCat === c.key"
          @click="activeTrendCat = c.key"
        >
          <span class="metric-filter-label">{{ c.label }}</span>
          <span class="metric-filter-count">{{ c.count }}</span>
        </button>
      </div>
      <!-- 体重（多一格「孕期增重」：从孕期第一条记录算起，与所选时段无关） -->
      <MetricCard v-show="inTrendCat('body')" data-metric="weight" v-if="hasData('weight')" title="体重变化" :unit="weightUnitLabel" color="#a78bfa"
        hint="孕期增重按孕期第一条体重记录起算，不受所选时段影响（单位可在记录页体重弹窗切换 kg / 斤）"
        :dates="chartDates" :full-dates="chartFullDates" :values="weightChartValues" :extra-stats="weightExtraStats"
        :table-data="weightTableData" />

      <!-- 血压 -->
      <MetricCard v-show="inTrendCat('body')" v-if="hasData('bp')" data-metric="bp" :class="{ 'card-flash': flashKey === 'bp' }"
        title="血压变化" unit="mmHg" color="#ef4444"
        :dates="chartDates" :full-dates="chartFullDates"
        :values="chartValues('blood_pressure_systolic')"
        :values2="chartValues('blood_pressure_diastolic')"
        :ranges="[REF_RANGES.systolic, REF_RANGES.diastolic]"
        :legend="['收缩压', '舒张压']"
        :table-data="tableData('bp', 'blood_pressure_systolic', { format: bpText,
          warn: (r: any) => judgeValue(REF_RANGES.systolic, r.blood_pressure_systolic) !== 'ok'
            || judgeValue(REF_RANGES.diastolic, r.blood_pressure_diastolic) !== 'ok' })" />

      <!-- 血糖 -->
      <MetricCard v-show="inTrendCat('sugar')" v-if="hasData('glucose')" data-metric="glucose" :class="{ 'card-flash': flashKey === 'glucose' }"
        title="血糖变化" unit="mmol/L" color="#f59e0b"
        :dates="chartDates" :full-dates="chartFullDates"
        :values="chartValues('blood_glucose_fasting')"
        :values2="chartValues('blood_glucose_1h')"
        :values3="chartValues('blood_glucose_2h')"
        :ranges="[REF_RANGES.glucoseFasting, REF_RANGES.glucose1h, REF_RANGES.glucose2h]"
        :legend="['空腹', '餐后1h', '餐后2h']"
        :table-data="tableData('glucose', 'blood_glucose_fasting', {
          cols: [
            { key: 'blood_glucose_fasting', label: '空腹' },
            { key: 'blood_glucose_1h', label: '餐后1h' },
            { key: 'blood_glucose_2h', label: '餐后2h' },
          ],
          warn: (r: any) => judgeValue(REF_RANGES.glucoseFasting, r.blood_glucose_fasting) !== 'ok'
            || judgeValue(REF_RANGES.glucose1h, r.blood_glucose_1h) !== 'ok'
            || judgeValue(REF_RANGES.glucose2h, r.blood_glucose_2h) !== 'ok',
        })" />

      <!-- HCG -->
      <MetricCard v-show="inTrendCat('sugar')" data-metric="hcg" v-if="hasData('hcg')" title="HCG变化" unit="mIU/mL" color="#ec4899"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('hcg_value')"
        :table-data="tableData('hcg', 'hcg_value', { extra: 'hcg_weeks', extraLabel: '孕周' })" />

      <!-- 早孕激素化验（2026-12-22 新增）：孕酮 / 雌二醇 / 促黄体生成素。配色取 record-types 唯一真源 -->
      <MetricCard v-show="inTrendCat('sugar')" data-metric="progesterone" v-if="hasData('progesterone')" title="孕酮变化" unit="ng/mL" :color="categoryColor('progesterone')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('progesterone')"
        :table-data="tableData('progesterone', 'progesterone')" />
      <MetricCard v-show="inTrendCat('sugar')" data-metric="estradiol" v-if="hasData('estradiol')" title="雌二醇变化" unit="pg/mL" :color="categoryColor('estradiol')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('estradiol')"
        :table-data="tableData('estradiol', 'estradiol')" />
      <MetricCard v-show="inTrendCat('sugar')" data-metric="lh" v-if="hasData('lh')" title="促黄体生成素变化" unit="mIU/mL" :color="categoryColor('lh')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('lh')"
        :table-data="tableData('lh', 'lh')" />

      <!-- 孕期常见化验（2026-12-22 补全遗漏的记录字段）：血红蛋白 / 促甲状腺激素 / 铁蛋白 / 维生素D / 糖化血红蛋白 / 总胆汁酸 -->
      <MetricCard v-show="inTrendCat('lab')" data-metric="hemoglobin" v-if="hasData('hemoglobin')" title="血红蛋白变化" unit="g/L" :color="categoryColor('hemoglobin')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('hemoglobin')"
        :table-data="tableData('hemoglobin', 'hemoglobin')" />
      <MetricCard v-show="inTrendCat('lab')" data-metric="tsh" v-if="hasData('tsh')" title="促甲状腺激素变化" unit="mIU/L" :color="categoryColor('tsh')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('tsh')"
        :table-data="tableData('tsh', 'tsh')" />
      <MetricCard v-show="inTrendCat('lab')" data-metric="ferritin" v-if="hasData('ferritin')" title="铁蛋白变化" unit="ng/mL" :color="categoryColor('ferritin')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('ferritin')"
        :table-data="tableData('ferritin', 'ferritin')" />
      <MetricCard v-show="inTrendCat('lab')" data-metric="vitamin_d" v-if="hasData('vitamin_d')" title="维生素D变化" unit="ng/mL" :color="categoryColor('vitamin_d')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('vitamin_d')"
        :table-data="tableData('vitamin_d', 'vitamin_d')" />
      <MetricCard v-show="inTrendCat('lab')" data-metric="hba1c" v-if="hasData('hba1c')" title="糖化血红蛋白变化" unit="%" :color="categoryColor('hba1c')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('hba1c')"
        :table-data="tableData('hba1c', 'hba1c')" />
      <MetricCard v-show="inTrendCat('lab')" data-metric="bile_acid" v-if="hasData('bile_acid')" title="总胆汁酸变化" unit="μmol/L" :color="categoryColor('bile_acid')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('bile_acid')"
        :table-data="tableData('bile_acid', 'bile_acid')" />

      <!-- 尿酸 -->
      <MetricCard v-show="inTrendCat('lab')" data-metric="uric_acid" v-if="hasData('uric_acid')" title="尿酸变化" unit="μmol/L" color="#06b6d4"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('uric_acid')"
        :table-data="tableData('uric_acid', 'uric_acid', { extra: 'uric_acid_period', extraLabel: '时段' })" />

      <!-- 体温：参考区间不在 stats 里给 —— 记录列表的「偏高」从 37.3 起算，
           而这里只画"发热"级别的阈值会让同一笔 37.4℃ 在两处得到两种说法。 -->
      <MetricCard v-show="inTrendCat('body')" data-metric="temp" v-if="hasData('temp')" title="体温变化" :unit="tempUnitLabel" color="#f97316"
        :dates="chartDates" :full-dates="chartFullDates" :values="tempChartValues"
        :table-data="tempTableData" />

      <!-- 三围：胸围 / 腰围 / 臀围 三条曲线同图对比（此前是三张独立卡片，看不出相互走势） -->
      <MetricCard v-show="inTrendCat('body')" data-metric="girth" v-if="hasData('girth')" title="三围变化" unit="cm" color="#0d9488"
        :dates="chartDates" :full-dates="chartFullDates"
        :values="chartValues('bust')"
        :values2="chartValues('waist')"
        :values3="chartValues('hip')"
        :legend="['胸围', '腰围', '臀围']"
        :table-data="tableData('girth', 'bust', {
          cols: [
            { key: 'bust', label: '胸围' },
            { key: 'waist', label: '腰围' },
            { key: 'hip', label: '臀围' },
          ],
          format: girthText,
        })" />

      <!-- 产检 / B超测量（2026-12-22 补全；2026-12-23 增孕囊）：孕囊平均直径 / 宫高 / 腹围 / 宫颈长度 / 羊水指数 / 脐动脉S/D / 胎儿估重 -->
      <MetricCard v-show="inTrendCat('checkup')" data-metric="gestational_sac" v-if="hasData('gestational_sac')" title="孕囊变化" unit="mm" :color="categoryColor('gestational_sac')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('gestational_sac')"
        :table-data="tableData('gestational_sac', 'gestational_sac')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="fundal_height" v-if="hasData('fundal_height')" title="宫高变化" unit="cm" :color="categoryColor('fundal_height')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('fundal_height')"
        :table-data="tableData('fundal_height', 'fundal_height')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="abdominal_girth" v-if="hasData('abdominal_girth')" title="腹围变化" unit="cm" :color="categoryColor('abdominal_girth')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('abdominal_girth')"
        :table-data="tableData('abdominal_girth', 'abdominal_girth')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="cervical_length" v-if="hasData('cervical_length')" title="宫颈长度变化" unit="mm" :color="categoryColor('cervical_length')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('cervical_length')"
        :table-data="tableData('cervical_length', 'cervical_length')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="amniotic_fluid_index" v-if="hasData('amniotic_fluid_index')" title="羊水指数变化" unit="cm" :color="categoryColor('amniotic_fluid_index')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('amniotic_fluid_index')"
        :table-data="tableData('amniotic_fluid_index', 'amniotic_fluid_index')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="umbilical_sd" v-if="hasData('umbilical_sd')" title="脐动脉S/D变化" unit="比值" :color="categoryColor('umbilical_sd')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('umbilical_sd')"
        :table-data="tableData('umbilical_sd', 'umbilical_sd')" />
      <MetricCard v-show="inTrendCat('checkup')" data-metric="fetal_weight_est" v-if="hasData('fetal_weight_est')" title="胎儿估重变化" unit="g" :color="categoryColor('fetal_weight_est')"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('fetal_weight_est')"
        :table-data="tableData('fetal_weight_est', 'fetal_weight_est')" />

      <!-- 睡眠 -->
      <MetricCard v-show="inTrendCat('life')" data-metric="sleep" v-if="hasData('sleep')" title="睡眠时长" unit="小时" color="#8b5cf6"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('sleep_hours')"
        :table-data="tableData('sleep', 'sleep_hours', { extra: 'sleep_quality', extraLabel: '质量', extraFormat: (r: any) => sleepQualityLabel(r.sleep_quality) })" />

      <!-- 饮水 -->
      <MetricCard v-show="inTrendCat('life')" data-metric="water" v-if="hasData('water')" title="饮水量" :unit="waterUnitLabel" color="#3b82f6"
        :dates="chartDates" :full-dates="chartFullDates" :values="waterChartValues"
        :table-data="waterTableData" />

      <!-- 运动时长（记录页/快捷弹窗都能录入，此前统计里一直缺这一项） -->
      <!-- ⚠️ 配色从 utils/record-types.ts 取（类目色唯一真源），不要再写字面量：
           此前这里手写 #22c55e「沿用记录列表的运动色」，改一处忘一处两页就漂。 -->
      <MetricCard v-show="inTrendCat('life')" data-metric="exercise" v-if="hasData('exercise')" title="运动时长" unit="分钟" :color="categoryColor('exercise')"
        hint="曲线按每次运动时长绘制；只填类型或强度的记录见下方数据列表"
        no-chart-text="只填了运动类型或强度，没有时长可画曲线；记录见下方数据列表"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('exercise_duration')"
        :table-data="tableData('exercise', 'exercise_duration', {
          filter: (r: any) => r.exercise_duration != null || (r.exercise_type != null && r.exercise_type !== '') || (r.exercise_intensity != null && r.exercise_intensity !== ''),
          extra: 'exercise_type', extraLabel: '运动类型',
          noteField: 'exercise_intensity',
        })" />

      <!-- 胎心率（记录页有录入入口，此前统计里一直缺这一项） -->
      <MetricCard v-show="inTrendCat('body')" v-if="hasData('fhr')" data-metric="fhr" :class="{ 'card-flash': flashKey === 'fhr' }"
        title="胎心率" unit="bpm" color="#f472b6"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('fetal_heart_rate')"
        :ranges="[REF_RANGES.fetalHeartRate]"
        :table-data="tableData('fhr', 'fetal_heart_rate', { warn: (r: any) => judgeValue(REF_RANGES.fetalHeartRate, r.fetal_heart_rate) !== 'ok' })" />

      <!-- 胎动 -->
      <!-- ⚠️ 口径：一天可能记好几次会话（记录页会把每一次都列出来、可以往回翻），
           但曲线一天只画**一个点** —— 取当天**次数最高的那一次会话**。
           把一天几次相加会抬高曲线、也没有临床意义（胎动看的是单次计数）。 -->
      <MetricCard v-show="inTrendCat('baby')" data-metric="fm" v-if="hasData('fm')" title="胎动次数" unit="次" color="#10b981"
        hint="每天一个点：取当天次数最高的那一次会话（当天只用表格手填的日子，用手填值）"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('fetal_movement_count')"
        :table-data="tableData('fm', 'fetal_movement_count', { extra: 'fetal_movement_duration', extraLabel: '用时(分)' })" />

      <!-- 宫缩：主曲线用「持续时间(秒)」；间隔与疼痛放在表格里（单位不同，不共用一条 Y 轴） -->
      <!-- 口径同胎动：每天一个点，取当天**条数最多的那一次会话**，持续/间隔都取同一次 -->
      <MetricCard v-show="inTrendCat('baby')" data-metric="contraction" v-if="hasData('contraction')" title="宫缩持续时间" unit="秒" color="#dc2626"
        hint="每天一个点：取当天条数最多的那一次会话（持续与间隔都来自同一次，不会前后不一致）"
        no-chart-text="只记录了宫缩次数，没有持续时间可画曲线；次数见下方数据列表"
        :dates="chartDates" :full-dates="chartFullDates" :values="chartValues('contraction_duration')"
        :table-data="tableData('contraction', 'contraction_duration', {
          filter: (r: any) => (r.contraction_duration != null && r.contraction_duration !== '') || (r.contraction_count != null && r.contraction_count !== ''),
          format: contractionText,
          extra: 'contraction_interval', extraLabel: '间隔(分)', noteField: 'contraction_pain',
        })" />

      <!-- 自定义数值型记录条目（用户自建，2026-12-22）：趋势曲线卡（最新/平均/范围/变化 + 数据表） -->
      <MetricCard v-for="cc in customCharts" v-show="inTrendCat('custom')" :key="'custom-' + cc.id" :data-metric="'custom-' + cc.id"
        :title="cc.name" :unit="cc.unit" :color="cc.color"
        :dates="chartDates" :full-dates="chartFullDates" :values="cc.values" :table-data="cc.table" />

      <div v-if="hasSummaryCards" class="stats-section-head stats-section-head--spaced">
        <h3 class="stats-section-title">分布汇总</h3>
        <span class="stats-section-sub">文字与选项型记录的频次</span>
      </div>
      <!-- ============ 文字 / 选项型记录的汇总卡 ============
           此前统计页只有 13 张「数值 + 曲线」卡，水肿 / 症状 / 分泌物 / 皮肤 / 排尿 / 便便 /
           饮食备注 / 营养补充 / 用药 / 好习惯 / 心情 / 计划 / 爱爱 这 13 类**在统计里完全不可见**
           —— 记录页能录、列表能看、统计里一个数都没有。
           这些类没有数值可画趋势，价值在「频次与分布」，所以用 SummaryCard：
           统一口径 = 有记录的天数 +（能枚举的）取值频次 Top5。
           颜色统一取 record-types 的类目色，与记录列表同一份真源。 -->
      <div v-if="hasSummaryCards" class="summary-grid">
      <SummaryCard data-metric="edema" v-if="hasSummary('edema')" title="水肿" :color="categoryColor('edema')"
        :days="daysWith('edema')" :rows="rowsOf('edema_level')" />
      <SummaryCard data-metric="symptoms" v-if="hasSummary('symptoms')" title="症状" :color="categoryColor('symptoms')"
        :days="daysWith('symptoms')" :rows="rowsOfJson('symptoms')" />
      <SummaryCard data-metric="discharge" v-if="hasSummary('discharge')" title="分泌物" :color="categoryColor('discharge')"
        :days="daysWith('discharge')" :rows="rowsOf('vaginal_discharge')" />
      <SummaryCard data-metric="skin" v-if="hasSummary('skin')" title="皮肤状况" :color="categoryColor('skin')"
        :days="daysWith('skin')" :rows="rowsOf('skin_condition')" />
      <SummaryCard data-metric="urination" v-if="hasSummary('urination')" title="排尿情况" :color="categoryColor('urination')"
        :days="daysWith('urination')" :rows="rowsOf('urination_frequency')" />
      <SummaryCard data-metric="stool" v-if="hasSummary('stool')" title="便便" :color="categoryColor('stool')"
        :days="daysWith('stool')" :rows="rowsOf('stool')" />
      <SummaryCard data-metric="diet" v-if="hasSummary('diet')" title="饮食备注" :color="categoryColor('diet')"
        :days="daysWith('diet')" :rows="[]" />
      <SummaryCard data-metric="supplement" v-if="hasSummary('supplement')" title="营养补充" :color="categoryColor('supplement')"
        :days="daysWith('supplement')" :rows="rowsOfJson('supplement_record', 'name')" />
      <SummaryCard data-metric="medication" v-if="hasSummary('medication')" title="用药" :color="categoryColor('medication')"
        :days="daysWith('medication')" :rows="[]" />
      <SummaryCard data-metric="habit" v-if="hasSummary('habit')" title="好习惯" :color="categoryColor('habit')"
        :days="daysWith('habit')" :rows="[]" />
      <SummaryCard data-metric="mood" v-if="hasSummary('mood')" title="心情" :color="categoryColor('mood')"
        :days="daysWith('mood')" :rows="rowsOfMood()" />
      <SummaryCard data-metric="plan" v-if="hasSummary('plan')" title="计划" :color="categoryColor('plan')"
        :days="daysWith('plan')" :rows="[]" />
      <SummaryCard data-metric="intimacy" v-if="hasSummary('intimacy')" title="爱爱" :color="categoryColor('intimacy')"
        :days="daysWith('intimacy')" :rows="[]" />
      <!-- 胎位（选项型，2026-12-22 补）：有记录的天数 + 头位/臀位/横位/斜位 分布 -->
      <SummaryCard data-metric="fetal_position" v-if="hasSummary('fetal_position')" title="胎位" :color="categoryColor('fetal_position')"
        :days="daysWith('fetal_position')" :rows="rowsOf('fetal_position')" />

      <!-- 自定义记录条目（用户自建，2026-12-22）：文本 / 选项型给取值分布（数值型在上面出趋势曲线卡） -->
      <SummaryCard :data-metric="'custom-' + cs.id" v-for="cs in customStats" :key="cs.id" :title="cs.name" :color="cs.color"
        :days="cs.days" :rows="cs.rows" :hint="cs.hint" />
      </div>

      <!-- 有记录、但一张卡都出不来（隐藏了记录项 / 所选时段只有被隐藏的项）：
           给一句明说 + 管理入口，而不是留一片空白让人以为统计坏了 -->
      <div v-if="!hasAnyCard" class="stats-all-hidden">
        <span>当前没有可展示的统计项：记录项可能被隐藏了，或所选时段内只有被隐藏的记录。</span>
        <button type="button" class="stats-all-hidden-btn" @click="showVisibilityDialog = true">＋ 添加记录项</button>
      </div>
    </div>

    <RecordVisibilityDialog v-model:show="showVisibilityDialog" />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick, getCurrentInstance } from 'vue'
import { usePregnancyStore } from '@/stores/pregnancy'
import { dailyRecordApi } from '@/api/daily-record'
import dayjs from 'dayjs'
import { isValidDateStr, sleepQualityLabel, MOOD_OPTIONS } from '@/utils/format'
import { categoryColor } from '@/utils/record-types'
import { isRecordTypeVisible, hiddenRecordTypeCount } from '@/utils/record-visibility'
// 自定义记录条目（用户自建）：按原样读 daily_record.custom_records 里的值出汇总卡
import { customRecordTypes, customRecordValue, formatCustomRecordValue, loadCustomRecordTypes } from '@/utils/custom-record'
import { REF_RANGES, judgeValue, type RefRange } from '@/utils/metric-ranges'
import { weightUnit, weightUnitLabel, weightDisplay, formatWeightDisplay } from '@/utils/weight-unit'
import { loadUnitPrefs, toDisplayWater, toDisplayTemp, formatWaterDisplay, formatTempDisplay, unitLabel as unitLabelOf } from '@/utils/units'
import { formatRecordNumber, recordPrecision } from '@/utils/record-precision'
import { noteForType } from '@/utils/record-notes'
import MetricCard from './MetricCard.vue'
import SummaryCard from './SummaryCard.vue'
import TodayFormCard from './TodayFormCard.vue'
import RecordVisibilityDialog from '@/components/record/RecordVisibilityDialog.vue'

/**
 * 记录页「统计」标签 与 独立「统计」页 共用的面板。
 * ⚠️ 这里曾经是两份复制粘贴的代码（同 12 张卡各自写死），改一边必漏另一边；
 *    统一收进本组件后，两处天然一致，新增指标只改这里。
 */
const props = defineProps({
  /** 面板标题（记录页内嵌时可用更小的措辞） */
  title: { type: String, default: '数据统计' },
  /** 版式：compact = 嵌在记录页里的紧凑版；page = 独立「统计」页的大号版 */
  size: { type: String, default: 'compact' },
  /** 从记录页进入时沿用选定日期；直达统计页默认为今天。 */
  initialDate: { type: String, default: '' },
})

/** 独立页用 h2、内嵌用 h3（视觉相同，语义与页面层级一致） */
const titleTag = computed(() => (props.size === 'page' ? 'h2' : 'h3'))

const pregnancyStore = usePregnancyStore()
const panelTitleId = `stats-panel-title-${getCurrentInstance()?.uid ?? Math.floor(Math.random() * 1e6)}`

/**
 * 时段档位。
 * ⚠️ 档位直接决定「取哪一段数据」（本地过滤），**不是**靠图表内部缩放去遮住其余数据。
 *    老实现只有「本月 / 孕期全部」两档，且「孕期全部」是把 200+ 个点丢给图表、
 *    由 echarts 的 dataZoom 默认只显示末尾约 20 个点 —— 后果是血糖这种每 45 天才测一次的
 *    指标整张图**空白**（6 条数据全在视窗外），看起来像"数据丢了"。
 */
type Period = '7d' | '30d' | '90d' | 'all'
const PERIODS: Array<{ value: Period; label: string; days: number | null; short: string }> = [
  { value: '7d', label: '近7天', days: 7, short: '最近 7 天' },
  { value: '30d', label: '近30天', days: 30, short: '最近 30 天' },
  { value: '90d', label: '近90天', days: 90, short: '最近 90 天' },
  { value: 'all', label: '孕期全部', days: null, short: '孕期全部' },
]

const loading = ref(true)
/** 记录项显示管理弹窗（隐藏的项在统计里也不显示） */
const showVisibilityDialog = ref(false)
// 加载失败要说出来；空态与失败态必须分开，否则「没加载出来」会伪装成「没记过」
const loadError = ref('')
/** 当前账号确实没有孕期档案（区别于加载失败） */
const profileMissing = ref(false)
/** 该孕期的全部记录（分页取全，切时段在本地过滤 —— 顺带让「孕期增重」的基准稳定） */
const allRecords = ref<any[]>([])
/**
 * 每天「次数最高的那一次会话」（日期 → 该次会话的次数/持续/间隔）。
 * 只有「当天有会话」的日期在里面；只手填的日子沿用 daily_record 的值。
 */
const sessionDaily = ref<Record<string, any>>({})
const period = ref<Period>('30d')
const periodOptions = PERIODS
/** 「今天」的日期键：打开统计 / 切时段时刷新一次，供顶部「孕程表单」日期切换上限 */
const todayKey = ref(dayjs().format('YYYY-MM-DD'))
/** 顶部「孕程表单」当前查看的日期：默认今天；可前后翻天 / 选日期 */
const formDate = ref(dayjs().format('YYYY-MM-DD'))
const showExport = ref(false)

/**
 * 判断一条记录的日期是否落在「近 N 天」内。
 * 口径：含今天在内往前数 N 天，上界也必须是今天 —— 未来日期的脏数据/误填不算进近 N 天。
 * days=null 表示「孕期全部」，不过滤。抽成纯函数便于单测（verify_stats_view）。
 */
function isRecordDateInPeriod(recordDate: unknown, days: number | null, today: string): boolean {
  if (days == null) return true
  const d = String(recordDate || '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return false
  const t = new Date(`${today}T00:00:00Z`)
  if (Number.isNaN(t.getTime())) return false
  const span = Math.max(1, Math.floor(days))
  const start = new Date(t.getTime() - (span - 1) * 86400000).toISOString().slice(0, 10)
  return d >= start && d <= today
}

/** 按所选时段过滤（近 N 天 = 含今天在内往前数 N 天，且不含未来日期） */
const records = computed(() => {
  const p = PERIODS.find((x) => x.value === period.value)
  if (!p || p.days == null) return allRecords.value
  const today = todayKey.value
  return allRecords.value.filter((r: any) => isRecordDateInPeriod(r.record_date, p.days, today))
})

/**
 * 画图 / 列表用的记录：**只在胎动、宫缩这两项上**换成「当天次数最高的那一次会话」的值。
 *
 * 用户要求：「统计里面只统计今天最高的一个值来做曲线」。
 * 理由：一天可能记好几次会话（且每条都要保留、用户可以往回翻），
 * 把一天几次**相加**画到曲线上点会被抬高，也失去临床意义 ——
 * 胎动 / 宫缩看的都是**单次**计数。
 *
 * 实现上把「取哪一次」放在后端（`/daily-records/session-daily`），这里只做**字段覆盖**：
 *   · 当天有会话 ⇒ 用那一次会话的次数 / 持续 / 间隔（三项同源，不会出现
 *     「次数来自 A 次会话、间隔来自 B 次会话」这种前后不一致）；
 *   · 当天没会话（用户只手填）⇒ 原样沿用 daily_record 里的手填值，不会漏点。
 * 其它指标（体重 / 血压 / …）字段完全没动，曲线不受影响。
 */
/** 给单条 daily_record 套上「当天次数最高的那一次会话」的胎动/宫缩覆盖（两个表单/曲线共用同源口径） */
function applySessionDaily(r: any): any {
  const daily = sessionDaily.value || {}
  const rep = daily[String(r.record_date || '')]
  if (!rep) return r
  const out: any = { ...r }
  const fm = rep.fetal_movement
  if (fm) {
    out.fetal_movement_count = fm.count
    // 三项同源：该次会话没记时长时把日记录里的旧值清掉，避免"次数来自这次会话、时长来自旧值"
    out.fetal_movement_duration = fm.duration_minutes != null ? fm.duration_minutes : null
  }
  const ct = rep.contraction
  if (ct) {
    out.contraction_count = ct.count
    out.contraction_duration = ct.duration_seconds != null ? ct.duration_seconds : null
    out.contraction_interval = ct.interval_minutes != null ? ct.interval_minutes : null
  }
  return out
}

const chartRecords = computed(() => records.value.map(applySessionDaily))

/** 表单当前查看日期的那一条记录（从全部记录里找，不受时段过滤临时影响；胎动/宫缩口径与曲线一致）；没记则为 null */
const formRecord = computed(() => {
  const d = formDate.value
  const raw = allRecords.value.find((r: any) => String(r.record_date || '') === d)
  return raw ? applySessionDaily(raw) : null
})

/** 表单可选的最早日期：与当前统计时段下界对齐（孕期全部 = 不设下限） */
const formMinDate = computed(() => {
  const p = PERIODS.find((x) => x.value === period.value)
  if (!p || p.days == null) return ''
  const span = Math.max(1, Math.floor(p.days))
  return dayjs(todayKey.value).subtract(span - 1, 'day').format('YYYY-MM-DD')
})

function changeFormDate(date: string): void {
  if (!isValidDateStr(date)) return
  if (date > todayKey.value) return
  if (formMinDate.value && date < formMinDate.value) return
  formDate.value = date
}

const periodLabel = computed(() => {
  if (profileMissing.value) return '还没有孕期档案'
  const rows = records.value
  const head = period.value === 'all'
    ? (pregnancyStore.currentPregnancy?.last_period_date
        ? `从 ${dayjs(pregnancyStore.currentPregnancy.last_period_date).format('YYYY-MM')} 至今`
        : '孕期全部记录')
    : (PERIODS.find((p) => p.value === period.value)?.short || '')
  if (!rows.length) return `${head} · 暂无记录`
  // 跨年时用完整日期，避免 12/20 ~ 01/05 看起来像倒序
  const years = new Set(rows.map((r: any) => String(r.record_date || '').slice(0, 4)))
  const fmt = years.size > 1 ? 'YYYY/MM/DD' : 'MM/DD'
  const a = dayjs(rows[0].record_date).format(fmt)
  const b = dayjs(rows[rows.length - 1].record_date).format(fmt)
  return `${head} · 有记录 ${rows.length} 天（${a} ~ ${b}）`
})

const emptyText = computed(() => {
  if (profileMissing.value) return '还没有孕期档案，先填写末次月经或预产期，再查看统计'
  if (allRecords.value.length > 0) return '该时段暂无记录，可切换到「孕期全部」'
  return '暂无数据，先去记录一些吧'
})

// ====== 数据加载 ======
/**
 * 确保孕期档案已就绪。
 * ⚠️ 这里是「直链/刷新进来」的关键：pinia 里的 currentPregnancy 只在别的页面
 *    （首页、产检页等）调过 fetchActivePregnancy 后才有值。老的两份统计代码都没这一步，
 *    于是直接打开 #/stats 或在那页按 F5，会一直显示"暂无数据"（数据其实都在）。
 *    产检页早就是这么做的（CheckupScheduleView 里先 fetch 再取 id），这里补齐。
 */
async function ensurePregnancyId(): Promise<string | undefined> {
  if (pregnancyStore.currentPregnancy?.id) return pregnancyStore.currentPregnancy.id
  try {
    await pregnancyStore.fetchActivePregnancy()
  } catch (e) {
    console.error('[Stats] fetchActivePregnancy error:', e)
  }
  return pregnancyStore.currentPregnancy?.id
}

/** 后端 paging 上限是 200（services/paging.js maxSize=200）；要取全必须按 200 一页循环 */
const STATS_PAGE_SIZE = 200
/** 安全上限：孕期记录 ~280 天，20 页（4000 条）足够；超限宁可明说也不能把截断当全部 */
const MAX_RECORD_PAGES = 20
let requestSeq = 0
let runningPid = ''
let loadedPid = ''

function formatLoadError(e: any): string {
  if (e?.apiMessage) return String(e.apiMessage)
  if (e?.response?.status) return `统计加载失败（HTTP ${e.response.status}）`
  if (e?.message && /仅读取到|未能确认/.test(String(e.message))) return String(e.message)
  return '统计没能加载出来，可能是网络或服务暂时不可用'
}

function parseListResponse(res: any): { list: any[]; total: number | null } {
  const data = res?.data
  const list = Array.isArray(data?.list) ? data.list : (Array.isArray(data) ? data : [])
  const total = Number(data?.total)
  return { list, total: Number.isFinite(total) && total >= 0 ? total : null }
}

/**
 * 分页取回该孕期全部记录。
 * ⚠️ 之前 `page_size: 1000` 被后端静默夹到 200，且没读 total：
 *    记录超过 200 天时最早的记录被截掉，「孕期全部」少数据、孕期增重基线也会错。
 *    这里按 200 循环并核对 total；读不全就报错，不把不完整数据当「全部」展示。
 */
async function fetchAllRecords(pid: string): Promise<any[]> {
  const rows: any[] = []
  let total: number | null = null
  let reachedEnd = false
  for (let page = 1; page <= MAX_RECORD_PAGES; page++) {
    const res: any = await dailyRecordApi.list(pid, { page, page_size: STATS_PAGE_SIZE })
    if (!res || res.code !== 0) {
      const err: any = new Error((res && res.message) || '统计加载失败')
      err.apiMessage = (res && res.message) || '统计加载失败'
      throw err
    }
    const parsed = parseListResponse(res)
    if (parsed.total != null) total = parsed.total
    rows.push(...parsed.list)
    if (parsed.list.length < STATS_PAGE_SIZE) { reachedEnd = true; break }
    if (total != null && rows.length >= total) { reachedEnd = true; break }
  }
  if (total != null && rows.length < total) {
    throw new Error(`记录较多，仅读取到 ${rows.length}/${total} 条，请稍后重试`)
  }
  if (!reachedEnd && total == null) {
    throw new Error('记录较多，未能确认是否读取完整，请稍后重试')
  }
  rows.sort((a: any, b: any) => String(a.record_date || '').localeCompare(String(b.record_date || '')))
  return rows
}

function clearStatsData() {
  allRecords.value = []
  sessionDaily.value = {}
  loadedPid = ''
  showAlertList.value = false
  showAllAlerts.value = false
}

function applyRouteDate() {
  if (isValidDateStr(props.initialDate) && props.initialDate <= todayKey.value) {
    if (formMinDate.value && props.initialDate < formMinDate.value) period.value = 'all'
    changeFormDate(props.initialDate)
  } else {
    formDate.value = todayKey.value
  }
}
watch(() => props.initialDate, applyRouteDate)

async function loadData() {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  todayKey.value = dayjs().format('YYYY-MM-DD')
  if (seq === 1) applyRouteDate()
  if (formMinDate.value && formDate.value < formMinDate.value) formDate.value = todayKey.value
  try {
    const pid = await ensurePregnancyId()
    if (seq !== requestSeq) return
    if (!pid) {
      clearStatsData()
      runningPid = ''
      profileMissing.value = !pregnancyStore.loadError
      if (pregnancyStore.loadError) loadError.value = '孕期档案没能读取出来，请检查网络或服务后重试'
      return
    }
    runningPid = pid
    profileMissing.value = false
    if (pid !== loadedPid) clearStatsData()
    try {
      // 不传日期区间：分页取回该孕期全部记录，时段切换不再重复请求
      const [list, sd] = await Promise.all([
        fetchAllRecords(pid),
        dailyRecordApi.getSessionDaily(pid).catch((e: any) => {
          // 每天「次数最高的那一次会话」——取不到就退化成「全部用手填值」，
          // 不能因为这一个请求失败就让整页统计空白。
          console.error('[Stats] session-daily error:', e)
          return null
        }),
      ])
      if (seq !== requestSeq) return
      const sdData = (sd && sd.code === 0 && sd.data) ? sd.data : {}
      allRecords.value = list
      sessionDaily.value = sdData
      loadedPid = pid
      profileMissing.value = false
    } catch (e: any) {
      if (seq !== requestSeq) return
      console.error('[Stats] load error:', e)
      clearStatsData()
      loadError.value = formatLoadError(e)
    }
  } catch (e: any) {
    if (seq !== requestSeq) return
    console.error('[Stats] load error:', e)
    clearStatsData()
    loadError.value = formatLoadError(e)
  } finally {
    if (seq === requestSeq) {
      loading.value = false
      runningPid = ''
    }
  }
}

function switchPeriod(p: Period) {
  if (period.value === p) return
  period.value = p
  todayKey.value = dayjs().format('YYYY-MM-DD')
  // 切换图表范围时保留正在浏览的日期；仅当日期已被新范围排除时才回到今天。
  if (formMinDate.value && formDate.value < formMinDate.value) formDate.value = todayKey.value
  showAlertList.value = false
  showAllAlerts.value = false
  // 换了时段，原来选的趋势分类在新时段可能一张卡都没有：回到「全部」
  activeTrendCat.value = 'all'
}

// ⚠️ 这里曾经带 `{ immediate: true }`：watcher 在 setup 阶段就跑一次 loadData()，
// 紧接着 onMounted 又跑一次 —— 同一个 pid 的列表请求每次进统计页都打两遍。
// 现在 onMounted 负责首次加载；watch 负责后续切换孕期/id 清空，并用 runningPid 去重
// （ensurePregnancyId 设置 currentPregnancy 时触发的那次 watch 不再重复发请求）。
onMounted(() => { loadData(); loadCustomRecordTypes() })
watch(() => pregnancyStore.currentPregnancy?.id, (id) => {
  if (!id) {
    requestSeq++
    loading.value = false
    runningPid = ''
    clearStatsData()
    profileMissing.value = !pregnancyStore.loading && !pregnancyStore.loadError
    loadError.value = pregnancyStore.loadError ? '孕期档案没能读取出来，请检查网络或服务后重试' : ''
    return
  }
  if (loading.value && (runningPid === id || !runningPid)) return
  loadData()
})

// ====== 图表数据提取 ======
// ⚠️ 一律走 `chartRecords`（而不是 `records`）：它只在胎动 / 宫缩两项上换成了
//    「当天次数最高的那一次会话」的值，其它字段与 records 完全相同。
//    日期序列长度与顺序也一致，所以各指标共用同一份 chartDates 不会错位。
const chartDates = computed(() =>
  chartRecords.value.map((r: any) => dayjs(r.record_date).format('MM/DD'))
)

/** 完整日期（YYYY-MM-DD）：x 轴标签挤不下年份，提示框里必须给全 */
const chartFullDates = computed(() =>
  chartRecords.value.map((r: any) => String(r.record_date || ''))
)

/**
 * 本期「越界」汇总 —— 只覆盖有公认参考区间的三项（血压 / 血糖 / 胎心）。
 *
 * ⚠️ 口径：**按天计**。chartRecords 本来就是"一天一行"，所以顶部「N 天」和卡片里
 *    「超出参考 N 天」是同一个单位；两处都写"次"会让人以为统计错了。
 */
function countAlertDays(fields: string[], ranges: RefRange[]): number {
  return chartRecords.value.reduce((n: number, r: any) => {
    const bad = fields.some((f, i) => {
      const v = finiteNumber(r[f])
      if (v == null) return false
      const verdict = judgeValue(ranges[i], v)
      return verdict === 'high' || verdict === 'low'
    })
    return bad ? n + 1 : n
  }, 0)
}

const alertChips = computed(() => {
  const chips: Array<{ text: string; metric: 'bp' | 'glucose' | 'fhr' }> = []
  // 记录项被隐藏 ⇒ 它的越界提醒也一并收起（统计里不显示被隐藏的项）
  if (isRecordTypeVisible('blood_pressure')) {
    const bp = countAlertDays(
      ['blood_pressure_systolic', 'blood_pressure_diastolic'],
      [REF_RANGES.systolic, REF_RANGES.diastolic],
    )
    if (bp) chips.push({ text: `血压越界 ${bp} 天`, metric: 'bp' })
  }
  if (isRecordTypeVisible('blood_glucose')) {
    const glucose = countAlertDays(
      ['blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h'],
      [REF_RANGES.glucoseFasting, REF_RANGES.glucose1h, REF_RANGES.glucose2h],
    )
    if (glucose) chips.push({ text: `血糖越界 ${glucose} 天`, metric: 'glucose' })
  }
  if (isRecordTypeVisible('fetal_heart_rate')) {
    const fhr = countAlertDays(['fetal_heart_rate'], [REF_RANGES.fetalHeartRate])
    if (fhr) chips.push({ text: `胎心越界 ${fhr} 天`, metric: 'fhr' })
  }
  return chips
})

/**
 * 越界明细（日期 + 指标 + 数值）。只给天数，用户复诊时还是要自己翻 100 多条记录。
 * 按日期**倒序**：最近的那天最可能被追问。
 */
interface AlertRow {
  date: string
  label: string
  value: string
  unit: string
  verdict: 'high' | 'low'
}

// type = 对应的记录项（隐藏了哪个，就把它相关的越界明细一并收起）
const ALERT_DEFS: Array<{ type: string; field: string; range: RefRange; label: string; unit: string }> = [
  { type: 'blood_pressure', field: 'blood_pressure_systolic', range: REF_RANGES.systolic, label: '收缩压', unit: 'mmHg' },
  { type: 'blood_pressure', field: 'blood_pressure_diastolic', range: REF_RANGES.diastolic, label: '舒张压', unit: 'mmHg' },
  { type: 'blood_glucose', field: 'blood_glucose_fasting', range: REF_RANGES.glucoseFasting, label: '空腹血糖', unit: 'mmol/L' },
  { type: 'blood_glucose', field: 'blood_glucose_1h', range: REF_RANGES.glucose1h, label: '餐后1h', unit: 'mmol/L' },
  { type: 'blood_glucose', field: 'blood_glucose_2h', range: REF_RANGES.glucose2h, label: '餐后2h', unit: 'mmol/L' },
  { type: 'fetal_heart_rate', field: 'fetal_heart_rate', range: REF_RANGES.fetalHeartRate, label: '胎心率', unit: 'bpm' },
]

/** 明细最多展开多少条：再多就变成第二张"记录列表"，统计页会失去重点 */
const ALERT_ROW_LIMIT = 8
const showAlertList = ref(false)
const showAllAlerts = ref(false)

function alertRowLabel(o: AlertRow): string {
  const verdict = o.verdict === 'high' ? '偏高' : '偏低'
  return `${o.date} ${o.label} ${o.value} ${o.unit} ${verdict}，查看当天记录`
}

const alertRows = computed<AlertRow[]>(() => {
  const rows: AlertRow[] = []
  for (const d of ALERT_DEFS) {
    if (!isRecordTypeVisible(d.type)) continue
    for (const r of chartRecords.value) {
      const n = finiteNumber(r[d.field])
      if (n == null) continue
      const verdict = judgeValue(d.range, n)
      if (verdict === 'ok') continue
      rows.push({
        date: String(r.record_date || ''),
        label: d.label,
        value: formatRecordNumber(n) || String(n),
        unit: d.unit,
        verdict,
      })
    }
  }
  return rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
})

const visibleAlertRows = computed(() =>
  showAllAlerts.value ? alertRows.value : alertRows.value.slice(0, ALERT_ROW_LIMIT),
)

// 点胶囊 → 滚到对应卡片并闪一下。13 张卡全在页面上，靠肉眼找那一张很费劲。
const panelRoot = ref<HTMLElement>()
const flashKey = ref('')
let flashTimer: ReturnType<typeof setTimeout> | null = null

async function focusMetric(key: string) {
  // 正在按分类筛选时，目标卡可能被 v-show 隐藏掉：先切回「全部」并等 DOM 可见，再滚动/聚焦
  if (!metricCatVisible(key)) {
    activeTrendCat.value = 'all'
    await nextTick()
  }
  const el = panelRoot.value?.querySelector<HTMLElement>(`[data-metric="${key}"]`)
  if (!el) return
  const reduceMotion = typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' })
  // 键盘/读屏用户点完提醒胶囊后，把焦点一并带到目标卡片（卡片根节点 tabindex=-1）
  el.focus?.({ preventScroll: true })
  flashKey.value = key
  // 旧卡片只有 bp/glucose/fhr 绑定了 card-flash class；其余卡片用 WAAPI 轻脉冲，避免为 30 张卡重复绑 class
  const hasCssFlash = key === 'bp' || key === 'glucose' || key === 'fhr'
  if (!hasCssFlash && !reduceMotion && typeof el.animate === 'function') {
    try {
      el.animate(
        [
          { boxShadow: '0 0 0 0 rgba(196, 70, 128, 0)' },
          { boxShadow: '0 0 0 3px rgba(196, 70, 128, 0.35)' },
          { boxShadow: '0 0 0 0 rgba(196, 70, 128, 0)' },
        ],
        { duration: 1400, easing: 'ease-out' },
      )
    } catch { /* 旧 WebView 不支持 WAAPI 时忽略，滚动/聚焦仍然生效 */ }
  }
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => { flashKey.value = '' }, 1800)
}

onUnmounted(() => { if (flashTimer) clearTimeout(flashTimer) })

/**
 * 明细行 → 那天的记录。
 * 面板既在独立「统计」页里用，也嵌在记录页的「统计」子标签里：
 * 嵌着的时候光改 URL 不动子标签，用户会**停在统计标签上看不到任何变化**（静默无效）。
 * 所以这里只发事件，由各自的父级决定"切页"还是"切子标签 + 换日期"。
 */
const emit = defineEmits<{
  (e: 'open-day', date: string): void
  (e: 'date-change', date: string): void
}>()
watch(formDate, date => emit('date-change', date))
function openDay(date: string) {
  if (!isValidDateStr(date)) return
  emit('open-day', date)
}

/**
 * 这段时间里到底有没有「可判定」的数据。
 * 没有 ⇒ 不显示"参考区间内"那句话：**没测过 ≠ 正常**，这在孕期是个要命的区别。
 */
const hasRangeData = computed(() => {
  const bpOn = isRecordTypeVisible('blood_pressure')
  const gluOn = isRecordTypeVisible('blood_glucose')
  const fhrOn = isRecordTypeVisible('fetal_heart_rate')
  return chartRecords.value.some((r: any) =>
    (bpOn && (num(r, 'blood_pressure_systolic') || num(r, 'blood_pressure_diastolic')))
    || (gluOn && (num(r, 'blood_glucose_fasting') || num(r, 'blood_glucose_1h') || num(r, 'blood_glucose_2h')))
    || (fhrOn && num(r, 'fetal_heart_rate')),
  )
})

/**
 * "均在参考区间内"这句话里到底能点哪几个名字 —— 只列**这次真测过**的。
 * 原先把血压/血糖/胎心三个名字写死，只量了血压的半个月也会打出
 * 「已记录的血压 / 血糖 / 胎心均在参考区间内」，等于替没测过的两项背书，
 * 和"没测过 ≠ 正常"是同一条铁律的反面。
 */
const measuredRangeText = computed(() => {
  const has = (type: string, fields: string[]) => isRecordTypeVisible(type)
    && chartRecords.value.some((r: any) => fields.some((f) => num(r, f)))
  const names: string[] = []
  if (has('blood_pressure', ['blood_pressure_systolic', 'blood_pressure_diastolic'])) names.push('血压')
  if (has('blood_glucose', ['blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h'])) names.push('血糖')
  if (has('fetal_heart_rate', ['fetal_heart_rate'])) names.push('胎心')
  return names.join('、')
})

/** 只有有限数值才算有效（null / 空串 / 纯空白 / NaN / Infinity 都不算） */
function finiteNumber(v: unknown): number | null {
  if (v == null) return null
  if (typeof v === 'string' && v.trim() === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

function chartValues(field: string): (number | null)[] {
  return chartRecords.value.map((r: any) => finiteNumber(r[field]))
}

/**
 * 文字 / 选项型记录在所选时段内是否有记录。
 *
 * ⚠️ 判据与 hasData 同一套（都读 chartRecords），但**字段不同**：这些类没有数值列，
 *    只有各自的那一列文本/JSON 列。plan 走 plan_text（历史数据）；
 *    新计划实际写 reminder 表，不在 daily_record 里 —— 这里只统计能统计的部分，不造假数据。
 */
function hasSummary(kind: string): boolean {
  // 记录项被隐藏 ⇒ 统计里也不显示（数据仍在，重新打开就回来）
  if (!isRecordTypeVisible(kind)) return false
  return daysWith(kind) > 0
}

/** 某个类在所选时段里「有记录的天数」。chartRecords 本来就是一天一条 ⇒ 直接数条数。 */
function daysWith(kind: string): number {
  const has = (v: unknown) => v != null && v !== '' && v !== '[]' && v !== '{}'
  return chartRecords.value.filter((r: any) => {
    switch (kind) {
      case 'edema': return has(r.edema_level)
      case 'symptoms': return has(r.symptoms)
      case 'discharge': return has(r.vaginal_discharge)
      case 'skin': return has(r.skin_condition)
      case 'urination': return has(r.urination_frequency)
      case 'stool': return has(r.stool) || has(r.stool_record)
      case 'diet': return has(r.diet_note)
      case 'supplement': return has(r.supplement_record)
      case 'medication': return has(r.medication)
      case 'habit': return has(r.habit_text)
      case 'mood': return has(r.mood)
      case 'plan': return has(r.plan_text)
      case 'intimacy': return has(r.intimacy_record) || has(r.intimacy_note)
      case 'fetal_position': return has(r.fetal_position)
      default: return false
    }
  }).length
}

/** 把 [{列名: 计数}] 排序 + 算百分比 + 取 Top5；空的不显示。 */
function toRows(counts: Record<string, number>) {
  const entries = Object.entries(counts).filter(([, n]) => n > 0)
  const total = entries.reduce((sum, [, n]) => sum + n, 0) || 1
  return entries
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([label, count]) => ({ label, count, percent: Math.round((count / total) * 100) }))
}

/** 纯文本取值的分布（值本身就是中文，直接拿来当 label）。 */
function rowsOf(field: string) {
  const counts: Record<string, number> = {}
  for (const r of chartRecords.value as any[]) {
    const v = r[field]
    if (v == null || v === '') continue
    const key = String(v).trim()
    if (!key) continue
    counts[key] = (counts[key] || 0) + 1
  }
  return toRows(counts)
}

/**
 * JSON 列的分布。这些列历史上混着三种形状，统一在此兼容：
 *   · `["恶心","头痛"]`         —— 直接是字符串数组
 *   · `[{name:"叶酸"}]`         —— 对象数组（补剂就是这种），取 opts.key 指定的字段
 *   · `{count:2}`               —— 对象（便便），退化成「记了几天」不硬猜含义
 * 解析失败就当没有（绝不因为一个脏值让整张卡算错）。
 */
function rowsOfJson(field: string, key?: string) {
  const counts: Record<string, number> = {}
  for (const r of chartRecords.value as any[]) {
    const raw = r[field]
    if (raw == null || raw === '') continue
    let parsed: unknown
    try { parsed = JSON.parse(String(raw)) } catch { continue }
    const push = (v: unknown) => {
      const label = key && v && typeof v === 'object' ? (v as any)[key] : v
      if (typeof label !== 'string' || !label.trim()) return
      const k = label.trim()
      counts[k] = (counts[k] || 0) + 1
    }
    if (Array.isArray(parsed)) parsed.forEach(push)
    // 对象形状（如 {count:2}）没有可展示的枚举值 ⇒ 不猜，交给「记录天数」表达
  }
  return toRows(counts)
}

/** 心情：库里存的是 1~5，展示必须走 MOOD_OPTIONS 的唯一真源（别在统计页再写一份中文）。 */
function rowsOfMood() {
  const counts: Record<string, number> = {}
  for (const r of chartRecords.value as any[]) {
    const v = Number(r.mood)
    if (!v) continue
    const opt = MOOD_OPTIONS.find((o) => o.value === v)
    const label = opt ? opt.label : String(v)
    counts[label] = (counts[label] || 0) + 1
  }
  return toRows(counts)
}

/**
 * 数值列「真的有值」：null / 空串 / 非数字 一律算没填。
 * ⚠️ 不能只判 `!= null`：后端把没填的数值列读成 `''` 时，卡片照样渲染，
 *    里面却是「数据不足，无法绘制图表」+ 0 条表格 —— 看着像页面坏了。
 */
function num(r: any, field: string): boolean {
  return finiteNumber(r[field]) != null
}

/** 统计指标 key → 记录项 type（键名不同的几个在这里映射，用于「管理记录项」的隐藏判断） */
const METRIC_RECORD_TYPE: Record<string, string> = {
  bp: 'blood_pressure',
  glucose: 'blood_glucose',
  temp: 'temperature',
  girth: 'waist',
  fhr: 'fetal_heart_rate',
  fm: 'fetal_movement',
}
function metricVisible(metric: string): boolean {
  return isRecordTypeVisible(METRIC_RECORD_TYPE[metric] || metric)
}

function hasData(metric: string): boolean {
  // 记录项被隐藏 ⇒ 对应的统计卡不显示（数据仍在，重新打开就回来）
  if (!metricVisible(metric)) return false
  const any = (fn: (r: any) => boolean) => chartRecords.value.some(fn)
  switch (metric) {
    case 'weight': return any((r) => num(r, 'weight'))
    case 'bp': return any((r) => num(r, 'blood_pressure_systolic') || num(r, 'blood_pressure_diastolic'))
    case 'glucose': return any((r) => num(r, 'blood_glucose_fasting') || num(r, 'blood_glucose_1h') || num(r, 'blood_glucose_2h'))
    case 'hcg': return any((r) => num(r, 'hcg_value'))
    case 'progesterone': return any((r) => num(r, 'progesterone'))
    case 'estradiol': return any((r) => num(r, 'estradiol'))
    case 'lh': return any((r) => num(r, 'lh'))
    case 'hemoglobin': return any((r) => num(r, 'hemoglobin'))
    case 'tsh': return any((r) => num(r, 'tsh'))
    case 'ferritin': return any((r) => num(r, 'ferritin'))
    case 'vitamin_d': return any((r) => num(r, 'vitamin_d'))
    case 'hba1c': return any((r) => num(r, 'hba1c'))
    case 'bile_acid': return any((r) => num(r, 'bile_acid'))
    case 'uric_acid': return any((r) => num(r, 'uric_acid'))
    case 'temp': return any((r) => num(r, 'body_temperature'))
    // 三围：胸/腰/臀任一项有值即出图（三条曲线各自独立，缺的那条自然断开）
    case 'girth': return any((r) => num(r, 'bust') || num(r, 'waist') || num(r, 'hip'))
    case 'gestational_sac': return any((r) => num(r, 'gestational_sac'))
    case 'fundal_height': return any((r) => num(r, 'fundal_height'))
    case 'abdominal_girth': return any((r) => num(r, 'abdominal_girth'))
    case 'cervical_length': return any((r) => num(r, 'cervical_length'))
    case 'amniotic_fluid_index': return any((r) => num(r, 'amniotic_fluid_index'))
    case 'umbilical_sd': return any((r) => num(r, 'umbilical_sd'))
    case 'fetal_weight_est': return any((r) => num(r, 'fetal_weight_est'))
    case 'sleep': return any((r) => num(r, 'sleep_hours'))
    case 'water': return any((r) => num(r, 'water_intake'))
    // 运动：类型/时长/强度任一有值即出图（老数据可能只填了类型没填时长，曲线那份自然为空）
    case 'exercise': return any((r) => num(r, 'exercise_duration') || (r.exercise_type != null && r.exercise_type !== '') || (r.exercise_intensity != null && r.exercise_intensity !== ''))
    case 'fhr': return any((r) => num(r, 'fetal_heart_rate'))
    case 'fm': return any((r) => num(r, 'fetal_movement_count'))
    case 'contraction': return any((r) => num(r, 'contraction_duration') || num(r, 'contraction_count'))
    default: return false
  }
}

/**
 * 当前所选时段里是否有「任意一张卡」可显示。
 * ⚠️ 与模板里的卡片清单一一对应：记录项全被隐藏 / 只有被隐藏的记录时，
 *    charts-section 会一张卡都不渲染，必须给一句明说的提示 + 管理入口（不能留空白）。
 */
const CARD_METRICS = [
  'weight', 'bp', 'glucose', 'hcg', 'progesterone', 'estradiol', 'lh',
  // 孕期常见化验（2026-12-22 补）
  'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid', 'uric_acid',
  'temp', 'girth',
  // 产检 / B超测量（2026-12-22 补）
  'fundal_height', 'abdominal_girth', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est',
  'gestational_sac',
  'sleep', 'water', 'exercise', 'fhr', 'fm', 'contraction',
]
const SUMMARY_KINDS = [
  'edema', 'symptoms', 'discharge', 'skin', 'urination', 'stool', 'diet',
  'supplement', 'medication', 'habit', 'mood', 'plan', 'intimacy', 'fetal_position',
]

/**
 * 自定义数值型记录条目（用户自建，2026-12-22）在所选时段里的趋势曲线卡。
 * 用户给自建项追数值（比如喝水打卡 ml、自测评分）就是为了看趋势 ⇒ 与内置数值指标同款 MetricCard：
 * 最新 / 平均 / 范围 / 变化 + 数据表（共用同一份 chartDates，没值的日子留 null，不会错位）。
 * 隐藏的自定义项不出卡；时段内没有有效数值（NaN / 空串）不出卡。
 */
const customCharts = computed(() => {
  const out: Array<{
    id: string
    name: string
    unit: string
    color: string
    values: (number | null)[]
    table: TableCol[]
  }> = []
  for (const t of customRecordTypes.value) {
    if (t.kind !== 'number') continue
    if (!isRecordTypeVisible(t.id)) continue
    const values = chartRecords.value.map((r: any) => {
      const v = customRecordValue(r, t.id)
      return v === undefined ? null : finiteNumber(v)
    })
    if (!values.some((v) => v != null)) continue
    const table = tableData('custom_' + t.id, 'custom', {
      filter: (r: any) => customRecordValue(r, t.id) !== undefined,
      format: (r: any) => {
        const v = customRecordValue(r, t.id)
        return v === undefined ? '--' : formatCustomRecordValue(t, v, 0)
      },
    })
    out.push({ id: t.id, name: t.name, unit: t.unit || '', color: t.color, values, table })
  }
  return out
})

/**
 * 自定义记录条目（用户自建，2026-12-22）里「文本型 / 选项型」在所选时段里的汇总卡。
 *   · 数值型不走这里 —— 上面 customCharts 出趋势曲线卡（MetricCard 自带 最新/平均/范围/变化 + 数据表）；
 *   · 文本型 / 选项型：取值分布（与内置的 rowsOf 同一套 toRows 口径，Top5）。
 * 隐藏的自定义项不出卡；时段内一条记录都没有的自定义项不出卡（与 hasSummary 同口径）。坏值（空串）跳过。
 */
const customStats = computed(() => {
  const out: Array<{
    id: string
    name: string
    color: string
    days: number
    rows: { label: string; count: number; percent: number }[]
    hint: string
  }> = []
  for (const t of customRecordTypes.value) {
    if (t.kind === 'number') continue
    if (!isRecordTypeVisible(t.id)) continue
    const counts: Record<string, number> = {}
    let days = 0
    for (const r of chartRecords.value as any[]) {
      const v = customRecordValue(r, t.id)
      if (v === undefined) continue
      const raw = String(v).trim()
      if (!raw) continue
      days++
      // 用完整原值做 key：前 12 字相同的两条不同长文本不能被合并成同一项。
      // 超长标签由 SummaryCard 的 .sm-label 省略号 + title 展示全文。
      counts[raw] = (counts[raw] || 0) + 1
    }
    if (days === 0) continue
    out.push({ id: t.id, name: t.name, color: t.color, days, rows: toRows(counts), hint: '' })
  }
  return out
})

/**
 * 顶部孕程表记录项 type → 下方统计卡 data-metric 键。
 * 43 个内置记录项一个不落；自定义记录项另走 `custom-<id>`。
 * 两边必须一起改：verify_stats_view 会核对映射里的每个键都能在模板里找到 data-metric。
 */
const FORM_TYPE_METRIC: Record<string, string> = {
  weight: 'weight',
  blood_pressure: 'bp',
  blood_glucose: 'glucose',
  fetal_movement: 'fm',
  contraction: 'contraction',
  fetal_heart_rate: 'fhr',
  temperature: 'temp',
  waist: 'girth',
  gestational_sac: 'gestational_sac',
  fundal_height: 'fundal_height',
  abdominal_girth: 'abdominal_girth',
  fetal_position: 'fetal_position',
  cervical_length: 'cervical_length',
  amniotic_fluid_index: 'amniotic_fluid_index',
  umbilical_sd: 'umbilical_sd',
  fetal_weight_est: 'fetal_weight_est',
  edema: 'edema',
  symptoms: 'symptoms',
  discharge: 'discharge',
  skin: 'skin',
  urination: 'urination',
  stool: 'stool',
  sleep: 'sleep',
  water: 'water',
  diet: 'diet',
  exercise: 'exercise',
  supplement: 'supplement',
  medication: 'medication',
  habit: 'habit',
  hcg: 'hcg',
  progesterone: 'progesterone',
  estradiol: 'estradiol',
  lh: 'lh',
  hemoglobin: 'hemoglobin',
  tsh: 'tsh',
  ferritin: 'ferritin',
  vitamin_d: 'vitamin_d',
  hba1c: 'hba1c',
  bile_acid: 'bile_acid',
  uric_acid: 'uric_acid',
  mood: 'mood',
  plan: 'plan',
  intimacy: 'intimacy',
}
const SUMMARY_KIND_SET = new Set(SUMMARY_KINDS)

/** 下方当前真的有卡片的记录项（表单行据此显示「查看 ↓」；没有卡的项保持只读） */
const linkableTypes = computed(() => {
  const out: string[] = []
  for (const [type, key] of Object.entries(FORM_TYPE_METRIC)) {
    if (!isRecordTypeVisible(type)) continue
    const ok = SUMMARY_KIND_SET.has(key) ? hasSummary(key) : hasData(key)
    if (ok) out.push(type)
  }
  const customIds = new Set<string>()
  for (const cc of customCharts.value) customIds.add(cc.id)
  for (const cs of customStats.value) customIds.add(cs.id)
  for (const t of customRecordTypes.value) {
    if (customIds.has(t.id) && isRecordTypeVisible(t.id)) out.push(t.id)
  }
  return out
})

/** 表单行「查看 ↓」→ 滚动/聚焦到下方对应统计卡（复用提醒胶囊的 focusMetric） */
function focusTodayType(type: string): void {
  let key = FORM_TYPE_METRIC[type]
  if (!key) {
    const isCustom = customCharts.value.some((c) => c.id === type) || customStats.value.some((s) => s.id === type)
    if (isCustom) key = `custom-${type}`
  }
  if (key) focusMetric(key)
}

/** 分区标题显隐：只有真的有卡片时才出现标题，避免「趋势曲线」下面一张卡都没有 */
const hasTrendCards = computed(() =>
  CARD_METRICS.some((m) => hasData(m)) || customCharts.value.length > 0
)
const hasSummaryCards = computed(() =>
  SUMMARY_KINDS.some((k) => hasSummary(k)) || customStats.value.length > 0
)

const hasAnyCard = computed(() =>
  CARD_METRICS.some((m) => hasData(m)) || SUMMARY_KINDS.some((k) => hasSummary(k))
  || customCharts.value.length > 0 || customStats.value.length > 0,
)

/**
 * 趋势卡分类（只看不改数据）：三十张卡一路平铺很难找，先按类别收窄范围。
 * ⚠️ 与模板里每张 MetricCard 的 `v-show="inTrendCat('<key>')"` 一一对应，CARD_METRICS 一个不落。
 */
const TREND_CATS: Array<{ key: string; label: string; metrics: string[] }> = [
  { key: 'all', label: '全部', metrics: [] },
  { key: 'body', label: '身体体征', metrics: ['weight', 'bp', 'fhr', 'temp', 'girth'] },
  { key: 'sugar', label: '血糖激素', metrics: ['glucose', 'hcg', 'progesterone', 'estradiol', 'lh'] },
  { key: 'lab', label: '化验指标', metrics: ['hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid', 'uric_acid'] },
  { key: 'checkup', label: '产检B超', metrics: ['gestational_sac', 'fundal_height', 'abdominal_girth', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est'] },
  { key: 'life', label: '生活方式', metrics: ['sleep', 'water', 'exercise'] },
  { key: 'baby', label: '胎动宫缩', metrics: ['fm', 'contraction'] },
  { key: 'custom', label: '自定义', metrics: [] },
]
const activeTrendCat = ref('all')

/** 分类胶囊：只列当前时段里真有卡的类别；「全部」的计数 = 内置曲线卡数 + 自定义曲线卡数 */
const trendCats = computed(() =>
  TREND_CATS
    .map((c) => ({
      key: c.key,
      label: c.label,
      count: c.key === 'all'
        ? CARD_METRICS.filter((m) => hasData(m)).length + customCharts.value.length
        : c.key === 'custom'
          ? customCharts.value.length
          : c.metrics.filter((m) => hasData(m)).length,
    }))
    .filter((c) => c.count > 0),
)

/** 当前筛选下这张卡是否显示（catKey 传卡片所属分类键，与模板里的 v-show="inTrendCat('<分类>')" 对应） */
function inTrendCat(catKey: string): boolean {
  return activeTrendCat.value === 'all' || activeTrendCat.value === catKey
}

/** focusMetric 用：按 data-metric 键（含 custom-<id>）判断目标卡在当前筛选下是否可见 */
function metricCatVisible(key: string): boolean {
  if (activeTrendCat.value === 'all') return true
  if (key.startsWith('custom-')) return activeTrendCat.value === 'custom'
  const cat = TREND_CATS.find((c) => c.key === activeTrendCat.value)
  return !!cat && cat.metrics.includes(key)
}

// 时段/档案变化后，若当前选中的分类已经一张卡都没有，自动回落到「全部」（否则会看到空白）
watch(trendCats, (cats) => {
  if (activeTrendCat.value !== 'all' && !cats.some((c) => c.key === activeTrendCat.value)) {
    activeTrendCat.value = 'all'
  }
})

/** 体重专属汇总：孕期第一条体重 → 最新一条体重的增减（与所选时段无关，是个孕期级事实） */
const weightExtraStats = computed(() => {
  const rows = allRecords.value
    .map((r: any) => ({ d: String(r.record_date || ''), w: finiteNumber(r.weight) }))
    .filter((x): x is { d: string; w: number } => x.w != null)
  if (rows.length < 2) return []
  const first = rows[0].w
  const last = rows[rows.length - 1].w
  const d = last - first
  // 按当前体重单位展示（kg / 斤；库里始终是 kg）
  const disp = weightDisplay(Math.abs(d), weightUnit.value, recordPrecision.value) ?? Math.abs(d)
  const val = formatRecordNumber(disp) || String(disp)
  return [{ label: '孕期增重', value: (d > 0 ? '+' : d < 0 ? '−' : '±') + val + ' ' + weightUnitLabel.value }]
})

// 体重曲线 / 明细表按当前单位换算（用户反馈 1：可切 kg / 斤）
const weightChartValues = computed(() => chartValues('weight').map(v => weightDisplay(v, weightUnit.value, recordPrecision.value)))
const weightTableData = computed(() => tableData('weight', 'weight', { format: (r: any) => formatWeightDisplay(r.weight, weightUnit.value, recordPrecision.value) || '--' }))

// P3-74：饮水 / 体温曲线与明细表同样按本机偏好换算（库内仍是规范 ml / ℃）
const unitPrefs = loadUnitPrefs()
const waterUnitLabel = unitLabelOf('water', unitPrefs)
const tempUnitLabel = unitLabelOf('temp', unitPrefs)
const waterChartValues = computed(() => chartValues('water_intake').map(v => toDisplayWater(v, unitPrefs.water, recordPrecision.value)))
const waterTableData = computed(() => tableData('water', 'water_intake', { format: (r: any) => formatWaterDisplay(r.water_intake, unitPrefs.water, recordPrecision.value) || '--' }))
const tempChartValues = computed(() => chartValues('body_temperature').map(v => toDisplayTemp(v, unitPrefs.temp, recordPrecision.value)))
const tempTableData = computed(() => tableData('temp', 'body_temperature', { format: (r: any) => formatTempDisplay(r.body_temperature, unitPrefs.temp, recordPrecision.value) || '--' }))

interface TableCol {
  date: string
  /** 完整日期（YYYY-MM-DD），用于跨年时卡片头展示；表格内仍显示紧凑 MM-DD */
  fullDate?: string
  value: string | number
  extra?: string
  note?: string
  /**
   * 这一行的数值是否越了参考区间。
   * ⚠️ 只给有参考区间的指标用：表格里"哪天不正常"要能一眼扫出来，
   *    否则得逐行回看汇总/曲线，而这张表存在的意义就是给复诊时逐日核对。
   */
  warn?: boolean
}

/** 可展示数值统一按本机小数位偏好：非法/文本原样回落，不吞用户信息 */
function fmtOptional(v: any): string {
  if (v == null || v === '') return v == null ? '' : String(v)
  const s = formatRecordNumber(v)
  return s || String(v)
}

/** 血压明细：收缩/舒张各自按小数位偏好展示 */
function bpText(r: any): string {
  const sys = r.blood_pressure_systolic ? fmtOptional(r.blood_pressure_systolic) : '--'
  const dia = r.blood_pressure_diastolic ? fmtOptional(r.blood_pressure_diastolic) : '--'
  return `${sys}/${dia}`
}

/** 三围的「数值」列：三条曲线的值一起列，并带短标签，避免只显示胸围看不出另外两项 */
function girthText(r: any): string {
  const parts: Array<[string, any]> = [['胸', r.bust], ['腰', r.waist], ['臀', r.hip]]
  const shown = parts.filter(([, v]) => finiteNumber(v) != null)
  if (!shown.length) return '--'
  return shown.map(([k, v]) => k + fmtOptional(v)).join(' / ')
}

/** 宫缩数值列：持续时间为主，次数附在括号里；只记次数时也要能显示（不能整行丢掉） */
function contractionText(r: any): string {
  const dur = finiteNumber(r.contraction_duration)
  const cnt = finiteNumber(r.contraction_count)
  const durPart = dur != null ? `${fmtOptional(dur)} 秒` : ''
  const cntPart = cnt != null ? (dur != null ? `（${fmtOptional(cnt)} 次）` : `${fmtOptional(cnt)} 次`) : ''
  return (durPart + cntPart) || '--'
}

/** 统计指标 key → daily_record.record_notes 里的记录类型 key（备注列只显示该项自己的备注） */
const METRIC_NOTE_TYPE: Record<string, string> = {
  weight: 'weight', bp: 'blood_pressure', glucose: 'blood_glucose', hcg: 'hcg',
  progesterone: 'progesterone', estradiol: 'estradiol', lh: 'lh',
  hemoglobin: 'hemoglobin', tsh: 'tsh', ferritin: 'ferritin', vitamin_d: 'vitamin_d',
  hba1c: 'hba1c', bile_acid: 'bile_acid', uric_acid: 'uric_acid', temp: 'temperature',
  girth: 'waist', gestational_sac: 'gestational_sac', fundal_height: 'fundal_height',
  abdominal_girth: 'abdominal_girth', cervical_length: 'cervical_length',
  amniotic_fluid_index: 'amniotic_fluid_index', umbilical_sd: 'umbilical_sd',
  fetal_weight_est: 'fetal_weight_est', sleep: 'sleep', water: 'water',
  exercise: 'exercise', fhr: 'fetal_heart_rate', fm: 'fetal_movement', contraction: 'contraction',
}

function tableData(
  metric: string,
  mainField: string,
  opts?: {
    sub?: string
    format?: (r: any) => string
    cols?: Array<{ key: string; label: string }>
    /**
     * 「这行算不算有数据」的自定义判据（优先于 cols / format / mainField）。
     * ⚠️ 给「主数值可缺、但别的字段有值也算一条」的指标用：运动可以只填类型不填时长，
     *    若仍按 mainField 过滤，这类记录会在表格里凭空消失（卡片在、表却是 0 条）。
     */
    filter?: (r: any) => boolean
    extra?: string
    extraLabel?: string
    /**
     * 附加列的展示格式化。
     * ⚠️ 必须给「取值域会漂移」的列用它：`sleep_quality` 老数据是中文（好/一般/差）、
     *    新数据是英文（good/fair/poor），直接渲染会在同一张表里中英混排。
     */
    extraFormat?: (r: any) => string
    /** 备注列改成取该字段（如宫缩的疼痛程度），与用户自己的备注合并显示 */
    noteField?: string
    /** 这一行的数值是否越界（有参考区间的指标才传，表格里给个红字） */
    warn?: (r: any) => boolean
  }
): TableCol[] {
  // 同样走 chartRecords：胎动 / 宫缩表格里的数字与曲线**同源**，
  // 不会出现「曲线一个值、表格另一个值」这种自相矛盾
  return chartRecords.value
    .filter((r: any) => {
      if (opts?.filter) return opts.filter(r)
      if (opts?.cols) return opts.cols.some((c) => r[c.key] != null)
      if (opts?.format) return true
      return r[mainField] != null
    })
    .map((r: any) => {
      const parts: string[] = []
      if (opts?.noteField && r[opts.noteField] != null && r[opts.noteField] !== '') parts.push(String(r[opts.noteField]))
      // 只显示这一指标自己的备注（record_notes[type]），不回退共享 note 列，
      // 避免旧版按天共享备注、睡眠时段或日记 HTML 串到别的统计表里
      const noteType = METRIC_NOTE_TYPE[metric]
      const ownNote = noteType ? noteForType(r, noteType) : ''
      if (ownNote) parts.push(ownNote)
      /**
       * 数值列：`format` 优先；没有 format 但给了 `cols` 时，**把多列一起拼出来**。
       * ⚠️ 以前 `cols` 只参与"这行算不算有数据"的过滤、不参与渲染 —— 血糖表只显示空腹，
       *    某天只测了餐后 1h 的话整行数值是「--」，看着像那天什么都没记（数据其实在）。
       */
      const value = opts?.format
        ? opts.format(r)
        : opts?.cols
          ? (opts.cols.map((c) => (r[c.key] == null || r[c.key] === '' ? null : `${c.label} ${fmtOptional(r[c.key])}`)).filter(Boolean).join(' / ') || '--')
          : (r[mainField] == null || r[mainField] === '' ? '--' : fmtOptional(r[mainField]))
      return {
        date: dayjs(r.record_date).format('MM-DD'),
        fullDate: String(r.record_date || ''),
        value,
        extra: opts?.extra ? (opts?.extraFormat ? opts.extraFormat(r) : (r[opts.extra] == null || r[opts.extra] === '' ? '' : fmtOptional(r[opts.extra]))) : undefined,
        note: parts.length ? parts.join(' · ') : undefined,
        warn: opts?.warn ? opts.warn(r) : undefined,
      }
    })
    /**
     * 数值全是「--」的行直接不列。
     * ⚠️ 血压这类用 `format` 拼「收缩/舒张」的，上面那条过滤器一律放行（format 可能读多个字段），
     *    于是没量血压的那几天会留下「--/--」的空行 —— 打印出来像"那天量了但没记"。
     *    顺带也修正了卡片头「起止日期 · N 条」：它取的是这张表的首末行，空行会把范围撑到 7 条。
     */
    .filter((row) => {
      const noNum = String(row.value ?? '').replace(/[-\/\s]/g, '') === ''
      if (!noNum) return true
      // 但「没填数、别的列有内容」要留下：运动可以只选类型不填时长
      return !!(row.extra || row.note)
    })
}
</script>

<style scoped>
.stats-panel {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 0 2px;
}
.stats-header {
  position: relative;
  background: var(--bg-card, #ffffff);
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 18px;
  padding: 16px 16px 14px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-sm);
}
/* 头部顶部一层很淡的主题色晕染（走 --bg-tint-pink 令牌，深色模式自动换成深底），把标题区托起来 */
.stats-header::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 96px;
  border-radius: 18px 18px 0 0;
  background: linear-gradient(180deg, var(--bg-tint-pink, #fff5fa), transparent);
  pointer-events: none;
}
.stats-header > * { position: relative; }
.stats-header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-bottom: 12px;
}
.stats-title-row {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
}
.stats-title-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: 11px;
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  flex: none;
  box-shadow: var(--shadow-sm);
}
.stats-title {
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  letter-spacing: 0.2px;
  margin: 0;
  color: var(--text-color, #1e293b);
}
/* 时段切换：一条浅底分段条里嵌四颗胶囊，视觉上收成一组，不再是四颗散落的大按钮 */
.period-tabs {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 4px;
  margin-bottom: 8px;
  max-width: 100%;
  box-sizing: border-box;
  border-radius: 14px;
  background: var(--bg-color-2, #f6f1ee);
}
.period-tab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 14px;
  border: none;
  border-radius: 10px;
  background: transparent;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-secondary, #64748b);
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease, box-shadow 0.2s ease;
}
.period-tab:hover { color: var(--primary-color, #c44680); background: var(--tint-hover, rgba(196, 70, 128, 0.06)); }
.period-tab:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.period-tab.active {
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  box-shadow: var(--shadow-sm);
}
.period-info {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--text-secondary, #64748b);
}
.period-info::before {
  content: '';
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--primary-color, #c44680);
  opacity: 0.7;
  flex: none;
}
.stats-manage-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 4px 8px;
  margin-top: 0;
}
.stats-manage-hint {
  font-size: 12px;
  color: var(--text-secondary, #64748b);
}
.stats-manage-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  padding: 0 12px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease;
}
.stats-manage-link:hover { color: var(--primary-color-hover, #a83b6e); border-color: var(--primary-color, #c44680); background: var(--tint-hover, rgba(196, 70, 128, 0.06)); }
.stats-manage-link:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.stats-all-hidden {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 28px 16px;
  text-align: center;
  font-size: 13px;
  line-height: 1.6;
  color: var(--text-secondary, #64748b);
  background: var(--bg-card, #ffffff);
  border-radius: 14px;
}
.stats-all-hidden-btn {
  min-height: 44px;
  padding: 0 16px;
  border: none;
  border-radius: 10px;
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.stats-all-hidden-btn:hover { background: var(--primary-color-hover, #a83b6e); }
.stats-all-hidden-btn:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}

/* 本期提醒：越界项做成可换行的胶囊，窄屏也不会撑破卡片。
   颜色走语义令牌（--error-ink / --bg-tint-danger），深色模式下才读得出来。 */
.alert-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 10px;
  padding: 6px 8px 6px 10px;
  border-radius: 12px;
  background: var(--bg-color-2, #f6f1ee);
}
.alert-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary, #64748b);
  flex: none;
}
.alert-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  font-weight: 600;
  padding: 4px 10px;
  border-radius: 10px;
  color: var(--error-ink, #b32d2d);
  background: var(--bg-tint-danger, #fdf2f2);
  border: 1px solid rgba(230, 70, 70, 0.22);
  white-space: nowrap;
}
.alert-chip--ok {
  color: var(--success-ink, #3f7f42);
  background: var(--bg-tint-mint, #f1faf4);
  border-color: rgba(78, 167, 80, 0.24);
  white-space: normal;
}
/* 胶囊现在是按钮：清掉原生按钮样式，保留胶囊外观 */
button.alert-chip {
  min-height: 44px;
  padding: 0 12px;
  box-sizing: border-box;
  cursor: pointer;
  font-family: inherit;
  line-height: 1.5;
  transition: filter .15s ease;
}
button.alert-chip:hover { filter: brightness(0.97) saturate(1.1); }
button.alert-chip:active { transform: translateY(0.5px); }
button.alert-chip:focus-visible,
.alert-more-btn:focus-visible,
.alert-rest-toggle:focus-visible {
  outline: 2px solid var(--error-ink, #b32d2d);
  outline-offset: 2px;
}
.alert-more-btn {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  border: none;
  background: none;
  padding: 0 6px;
  font-size: 12px;
  font-family: inherit;
  color: var(--text-secondary, #5c5275);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}
.alert-more-btn:hover { color: var(--text-color, #1f1730); }

/* 明细：日期 · 指标 · 数值 · 偏高/偏低，一行一条，日期倒序 */
.alert-list {
  margin-top: 8px;
  border: 1px solid var(--border-color, #efe7ef);
  border-radius: 10px;
  background: var(--bg-color-2, #f6f1ee);
  padding: 6px 10px;
}
.alert-item {
  /* 是 <button>：整行可点（跳那天的记录），所以要自己抹掉按钮的默认外观 */
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 44px;
  padding: 6px 4px;
  box-sizing: border-box;
  border: 0;
  border-radius: 6px;
  background: none;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  text-align: left;
  color: var(--text-color, #1f1730);
  cursor: pointer;
}
.alert-item:hover { background: var(--tint-hover, rgba(196, 70, 128, .06)); }
.alert-item:focus-visible { outline: 2px solid var(--primary-color, #c44680); outline-offset: 1px; }
.alert-tip {
  padding-bottom: 4px;
  font-size: 12px;
  color: var(--text-hint, #6b6480);
}
.ai-go { flex: none; color: var(--text-hint, #6b6480); }
.alert-item + .alert-item { border-top: 1px dashed var(--border-color, #efe7ef); }
.ai-date {
  flex: none;
  color: var(--text-hint, #6b6480);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.ai-label { flex: none; color: var(--text-secondary, #5c5275); }
.ai-value {
  margin-left: auto;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
/* 偏高/偏低不再靠颜色区分主次：数值本身加粗，色只做提示 */
.ai-value--high { color: var(--error-ink, #b32d2d); }
.ai-value--low { color: var(--info-ink, #17709b); }
.ai-verdict { flex: none; width: 32px; text-align: right; color: var(--text-hint, #6b6480); }
.alert-rest {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  padding-top: 4px;
  font-size: 12px;
  color: var(--text-hint, #6b6480);
}
.alert-rest-toggle {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 0 4px;
  border: none;
  background: none;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: var(--primary-color, #c44680);
  text-decoration: underline;
  text-underline-offset: 2px;
  cursor: pointer;
}

/* 点胶囊跳转后的落点高亮：不加这一下，滚过去人也未必知道该看哪张卡 */
.card-flash {
  outline: 2px solid rgba(230, 70, 70, 0);
  outline-offset: 2px;
  animation: cardFlash 1.8s ease-out;
}
@keyframes cardFlash {
  from { outline-color: rgba(230, 70, 70, 0.7); }
  to { outline-color: rgba(230, 70, 70, 0); }
}
/* 参考区间说明：收起成一行可点开的摘要，不再常驻一大段文字把头部撑高 */
.alert-note-box { margin-top: 4px; }
.alert-note-summary {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-height: 32px;
  padding: 0 2px;
  list-style: none;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary, #64748b);
  cursor: pointer;
  user-select: none;
}
.alert-note-summary::-webkit-details-marker { display: none; }
.alert-note-summary::before {
  content: '▸';
  font-size: 11px;
  line-height: 1;
  transition: transform 0.15s ease;
}
.alert-note-box[open] .alert-note-summary::before { transform: rotate(90deg); }
.alert-note-summary:hover { color: var(--primary-color, #c44680); }
.alert-note-summary:focus-visible { outline: 2px solid var(--primary-color, #c44680); outline-offset: 2px; border-radius: 6px; }
.alert-note {
  margin-top: 4px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--bg-color-2, #f6f1ee);
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-secondary, #64748b);
}

.today-form-wrap {
  margin-bottom: 12px;
}
.stats-export-trigger { gap: 5px; }
.stats-export-trigger[aria-expanded='true'] { color: var(--rose-ink); background: var(--tint-active); }

/* 趋势分类筛选：一条可横滑的胶囊带（窄屏不换行、不挤爆页面） */
.metric-filter {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding: 2px 2px 4px;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
}
.metric-filter::-webkit-scrollbar { display: none; }
.metric-filter-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  flex: none;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid var(--border-color-soft, #f6f0f6);
  border-radius: 999px;
  background: var(--bg-card, #ffffff);
  color: var(--text-secondary, #64748b);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: background-color 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}
.metric-filter-chip:hover { border-color: var(--primary-color, #c44680); color: var(--primary-color, #c44680); }
.metric-filter-chip:focus-visible { outline: 2px solid var(--primary-color, #c44680); outline-offset: 2px; }
.metric-filter-chip.active {
  background: var(--primary-color, #c44680);
  border-color: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
}
.metric-filter-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  box-sizing: border-box;
  border-radius: 999px;
  background: var(--bg-color-2, #f6f1ee);
  color: var(--text-secondary, #64748b);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.metric-filter-chip.active .metric-filter-count {
  background: var(--bg-card);
  color: var(--rose-ink);
}
/* 分布汇总：间距收紧成一张网格（窄屏单列，宽屏两列），不再是一摞松散的卡 */
.summary-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
}
@media (min-width: 720px) {
  .summary-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
}
.stats-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  margin: 6px 2px 0;
}
.stats-section-head--spaced {
  margin-top: 12px;
}
.stats-section-title {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
}
.stats-section-title::before {
  content: '';
  width: 4px;
  height: 14px;
  border-radius: 2px;
  background: var(--primary-color, #c44680);
  flex: none;
}
.stats-section-sub {
  font-size: 12px;
  color: var(--text-secondary, #64748b);
}

.charts-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.stats-error {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--bg-tint-danger);
  color: var(--error-ink);
  font-size: 12px;
  line-height: 1.5;
}

.stats-error-text {
  flex: 1;
  min-width: 0;
}

.stats-retry-btn {
  flex: none;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 10px;
  border: 1px solid var(--error-ink);
  background: var(--bg-card, #ffffff);
  color: var(--error-ink);
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.stats-retry-btn:hover { background: var(--bg-tint-danger); }
.stats-retry-btn:disabled { opacity: 0.55; cursor: not-allowed; }
.stats-retry-btn:focus-visible {
  outline: 2px solid var(--error-ink);
  outline-offset: 2px;
}

.loading-state,
.empty-state {
  text-align: center;
  padding: 50px 20px;
  color: var(--text-hint, #94a3b8);
  font-size: 14px;
}
.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}
.empty-icon { font-size: 40px; display: block; margin-bottom: 8px; opacity: 0.4; line-height: 1; }
.empty-text { line-height: 1.6; }
.empty-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: 12px;
  background: var(--primary-color, #c44680);
  color: var(--text-inverse, #ffffff);
  font-size: 14px;
  font-weight: 600;
  text-decoration: none;
}
.empty-link:hover { background: var(--primary-color-hover, #a83b6e); }
.empty-link:focus-visible {
  outline: 2px solid var(--primary-color, #c44680);
  outline-offset: 2px;
}
.loading-spinner {
  display: inline-block;
  width: 20px;
  height: 20px;
  border: 3px solid var(--border-color, #e2e8f0);
  border-top-color: var(--primary-color, #c44680);
  border-radius: 50%;
  animation: spin 0.6s linear infinite;
  vertical-align: middle;
  margin-right: 6px;
}
@keyframes spin { to { transform: rotate(360deg); } }

@media (prefers-reduced-motion: reduce) {
  .period-tab,
  .metric-filter-chip,
  button.alert-chip,
  .alert-more-btn,
  .alert-item,
  .alert-rest-toggle,
  .stats-manage-link,
  .stats-all-hidden-btn,
  .stats-retry-btn,
  .empty-link {
    transition: none;
  }
  button.alert-chip:active { transform: none; }
  .card-flash {
    animation: none;
    outline: 2px solid var(--error-ink, #b32d2d);
  }
  .loading-spinner { animation: none; }
}

/* ====== 独立「统计」页的大号版式（与记录页内嵌共用同一份数据/图表逻辑）====== */
.stats-panel--page {
  flex: none;
  overflow: visible;
  padding: 0;
}
.stats-panel--page .stats-header {
  padding: 18px 18px 14px;
  margin-bottom: 14px;
  border-radius: 20px;
}
.stats-panel--page .today-form-wrap { margin-bottom: 14px; }
.stats-panel--page .stats-section-title { font-size: 15px; }
.stats-panel--page .stats-title {
  font-size: 18px;
  margin: 0;
}
.stats-panel--page .stats-title-badge { width: 34px; height: 34px; border-radius: 12px; }
.stats-panel--page .period-tabs { margin-bottom: 8px; }
.stats-panel--page .period-tab { padding: 0 16px; min-height: 44px; }
.stats-panel--page .charts-section { gap: 14px; }
.stats-panel--page .loading-state,
.stats-panel--page .empty-state {
  padding: 60px 20px;
  font-size: 15px;
}
.stats-panel--page .empty-icon { font-size: 48px; margin-bottom: 10px; }
.stats-panel--page .loading-spinner {
  width: 24px;
  height: 24px;
  margin-right: 8px;
}

@media (max-width: 768px) {
  .stats-header { padding: 14px 14px 12px; border-radius: 16px; }
  .stats-header::before { border-radius: 16px 16px 0 0; }
  .stats-header-top { margin-bottom: 10px; }
  .stats-title { font-size: 15px; }
  .stats-title-badge { width: 28px; height: 28px; border-radius: 9px; }
  .period-tabs { display: flex; width: 100%; }
  .period-tab { flex: 1 1 auto; padding: 0 10px; font-size: 12px; min-height: 44px; }

  .stats-panel--page .stats-header { padding: 14px 14px 12px; border-radius: 18px; }
  .stats-panel--page .stats-header::before { border-radius: 18px 18px 0 0; }
  .stats-panel--page .stats-title { font-size: 17px; }
  .stats-panel--page .stats-title-badge { width: 30px; height: 30px; border-radius: 10px; }
  .stats-panel--page .period-tab { padding: 0 10px; font-size: 13px; min-height: 44px; }

  /* 手机上提醒胶囊/明细行都要点：保持 44px 最小触控高度，不因头部密集而缩到难点 */
  button.alert-chip { padding: 0 12px; font-size: 12px; }
  .alert-more-btn { padding: 0 6px; }
  .alert-item { font-size: 12px; gap: 6px; }
  .ai-verdict { width: 30px; }
}
</style>
