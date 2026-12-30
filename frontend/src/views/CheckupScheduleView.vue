<template>
  <div class="checkup-schedule-view">
    <header class="summary-section" :style="summaryStyle">
      <div class="summary-stats">
        <div class="visit-ring" role="progressbar" aria-label="产检完成进度" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100">
          <svg viewBox="0 0 80 80" aria-hidden="true">
            <circle cx="40" cy="40" r="34" />
            <circle v-if="progressPercent" cx="40" cy="40" r="34" pathLength="100" :stroke-dasharray="`${progressPercent} 100`" />
          </svg>
          <strong>{{ progressPercent }}<small>%</small></strong>
        </div>
        <div>
          <h1>我的产检</h1>
          <div class="visit-count">已完成 <strong>{{ completedCount }}</strong> / {{ totalCount }} 项</div>
        </div>
      </div>
      <div class="visit-jumps">
        <button v-if="nextCheckup" class="visit-jump" type="button" @click="jumpToVisit(nextCheckup._key)">
          <CalendarOutline aria-hidden="true" />
          <span><small>下一次产检</small><b>{{ nextCheckup.name }}</b><span class="jump-week">（{{ nextCheckup.week_range || '孕周待定' }}）</span></span>
          <ChevronForwardOutline aria-hidden="true" />
        </button>
        <span v-else-if="totalCount && !loading && !scheduleError" class="visit-finished">已完成全部产检安排</span>
        <button v-if="currentCheckup && currentCheckup.id !== nextCheckup?.id" class="visit-jump current-recommend" type="button" @click="jumpToVisit(`std_${currentCheckup.id}`)">
          <TimeOutline aria-hidden="true" />
          <span><small>当前孕周对应项目</small><b>{{ currentCheckup.name }}</b><span class="jump-week">（{{ currentCheckup.week_range }}）</span></span>
          <ChevronForwardOutline aria-hidden="true" />
        </button>
      </div>
    </header>

    <div class="action-bar">
      <h2 class="action-bar-title">产检列表</h2>
      <div class="action-bar-btns">
        <button type="button" class="visit-export" :aria-expanded="showExports" aria-controls="checkup-exports" @click="showExports = !showExports">
          <CloudDownloadOutline aria-hidden="true" />导出
        </button>
        <n-button v-if="pregnancyStore.currentPregnancy" type="primary" size="small" @click="showAddDialog = true">+ 添加自定义</n-button>
        <router-link v-else to="/settings" class="visit-export">设置孕期档案</router-link>
      </div>
    </div>
    <div id="checkup-exports" v-show="showExports" class="visit-exports">
      <n-button size="small" :loading="exportingKeepsake" @click="handleExportKeepsake">生成孕期纪念册</n-button>
      <n-button size="small" :loading="exportingOriginals" @click="handleExportOriginals">下载原始文件</n-button>
      <n-button size="small" :loading="exportingWeekly" @click="handleExportWeekly">按孕周分册导出</n-button>
    </div>
    <div class="visit-filters" role="group" aria-label="筛选产检">
      <button v-for="tab in visitFilters" :key="tab.key" type="button" :aria-pressed="visitFilter === tab.key" @click="visitFilter = tab.key">
        {{ tab.label }} <span>{{ tab.count }}</span>
      </button>
    </div>
    <div v-if="scheduleError || summaryError" class="visit-load-error" role="alert">
      <span>{{ scheduleError || '检查结果摘要未能加载，可单独打开检查结果，或重试。' }}</span>
      <button type="button" :disabled="loading" @click="loadAll">重试</button>
    </div>
    <div v-if="!loading && !scheduleError && !summaryError && totalCount && !visibleVisits.length" class="visit-empty" role="status">
      {{ visitFilter === 'results' ? '还没有填写检查结果，上传的报告可在对应产检中查看。' : '当前筛选下没有产检项目。' }}
      <button type="button" @click="visitFilter = 'all'">查看全部</button>
    </div>

    <p v-if="visitFilter === 'results' && visibleVisits.length" class="result-order">按检查日期从近到远排列 · 点击卡片查看完整结果</p>
    <div v-if="visitFilter === 'results' && loading && !visibleVisits.length && totalCount" class="visit-empty" role="status">正在整理检查结果…</div>
    <!-- 产检列表 -->
    <div class="checkup-list" :class="{ 'result-archive': visitFilter === 'results' }">
      <div
        v-for="item in visibleVisits"
        :key="item._key"
        :id="`visit-${item._key}`"
        tabindex="-1" role="group" :aria-label="item.name"
        class="checkup-card"
        :class="{
          'is-completed': item.is_completed,
          'is-current': item.id === currentCheckupId && item._type === 'standard',
          'is-mandatory': item.is_mandatory,
          'is-custom': item._type === 'custom',
        }"
      >
        <div v-if="visitFilter !== 'results'" class="card-header">
          <div class="card-left">
            <span v-if="item._type === 'standard' && item.week_range" class="week-badge">{{ item.week_range }}</span>
            <span v-else-if="item._type === 'custom' && item.week_start" class="week-badge">孕{{ item.week_start }}周</span>
            <span v-else class="week-badge">自定义</span>
            <span class="checkup-name">{{ item.name }}</span>
            <!-- ⚠️「预计日期」只在 .card-right 保留一处（紧挨着完成日期输入框）。
                 这里原来还有一个重复的，移动端会多占一整行，已按用户要求去掉。 -->
            <n-tag v-if="item._type === 'standard' && item.is_recommended !== false" size="tiny" type="warning" :bordered="false">推荐</n-tag>
            <n-tag v-if="item._type === 'custom'" size="tiny" type="info" :bordered="false">自定义</n-tag>
          </div>
          <div class="card-right">
            <!-- 状态 + 日期口径（2026-12-10 修 F6 / F3）：
                 ① 已完成的卡片【绝不倒计时】：绿底「✓ 已完成」同排却写「预计 10/13 · 已过58天」，
                    读起来像漏了一个产检。完成态只报实际完成日期。
                 ② 日期框拆成两层含义，不再混用一个输入框：框里一律是「计划日」（哪天去），
                    实际完成日期来自完成记录（completed_at），只读展示。
                    9-26 用户截图里「0/15 已完成」却已填 2026/09/25 —— 就是当时框里混进了计划日，
                    看起来像已经记过（F3）。 -->
            <span v-if="item.is_completed" class="expected-date-tag is-done">
              已完成<template v-if="actualDateOf(item)"> · 实际 {{ dayjs(actualDateOf(item)).format('MM/DD') }}</template>
            </span>
            <span
              v-else-if="item.expected_date"
              class="expected-date-tag"
              :class="{ 'is-urgent': daysUntilExpected(item.expected_date) <= 7 && daysUntilExpected(item.expected_date) >= 0 }"
            >
              预计 {{ dayjs(item.expected_date).format('MM/DD') }}
              <template v-if="daysUntilExpected(item.expected_date) === 0"> · 今天</template>
              <template v-else-if="daysUntilExpected(item.expected_date) > 0"> · 还有{{ daysUntilExpected(item.expected_date) }}天</template>
              <template v-else-if="daysUntilExpected(item.expected_date) < 0"> · 已过{{ Math.abs(daysUntilExpected(item.expected_date)) }}天</template>
            </span>
            <!-- 计划日（可输入）：只表示「约定/计划哪天去」，与是否完成无关 -->
            <div class="date-field">
              <span class="date-label">计划</span>
              <input
                type="date"
                class="date-input-small"
                :value="scheduleDates[item.id] || ''"
                :placeholder="'计划日'"
                :aria-label="`${item.name}计划日期`"
                :disabled="loading || !!pendingDates[item._key] || !!pendingComplete[item._key] || !pregnancyStore.currentPregnancy"
                @change="(e) => onDateChange(item, e.target as HTMLInputElement)"
                @click.stop
              />
            </div>
            <n-tag v-if="item.is_mandatory" size="small" type="error" :bordered="false">必检</n-tag>
            <n-tag v-else-if="item._type === 'standard'" size="small" type="default" :bordered="false">选检</n-tag>
            <n-button
              v-if="item._type === 'custom'"
              size="tiny"
              quaternary
              type="error"
              :aria-label="`删除产检 ${item.name || ''}`"
              @click="confirmDeleteCustom(item)"
            ><AppIcon name="trash" :size="16" /></n-button>
          </div>
        </div>

        <div v-if="reportErrors[item._key]" class="report-read-error" role="alert">
          报告列表未能刷新，显示内容可能不完整。
          <button type="button" @click="loadReportsForItem(item)">重试</button>
        </div>
        <!-- 结论摘要直接来自批量接口；点击后才读取该次产检的全部数值。 -->
        <div class="checkup-result-section" v-if="hasResultOf(item)">
          <button class="visit-result-preview" type="button" @click="openResultDialog(item)" :aria-label="`查看${item.name}的检查结果`">
            <span v-if="visitFilter === 'results'" class="archive-name">
              <b>{{ item.name }}</b>
              <span :class="{ 'archive-done': item.is_completed }">{{ item.is_completed ? '已完成' : '未标记完成' }}</span>
            </span>
            <span class="visit-result-meta">
              <DocumentTextOutline aria-hidden="true" /><span v-if="visitFilter !== 'results'">检查结果</span>
              <time v-if="cachedResultOf(item)?.checkup_date">{{ cachedResultOf(item)?.checkup_date }}</time>
              <span v-if="cachedResultOf(item)?.labs_count" class="lab-total">{{ cachedResultOf(item)?.labs_count }} 项指标</span>
              <span v-if="visitFilter === 'results' && getItemReportCount(item)" class="lab-total">{{ getItemReportCount(item) }} 份报告</span>
              <span class="result-more">查看详情 <ChevronForwardOutline aria-hidden="true" /></span>
            </span>
            <span v-if="cachedResultOf(item)?.result_text" class="result-excerpt">{{ cachedResultOf(item)?.result_text }}</span>
          </button>
        </div>
        <template v-if="visitFilter !== 'results'">
        <!-- 准备事项（仅标准产检显示） -->
        <div v-if="item._type === 'standard' && item.preparation?.length" class="preparation-section">
          <button type="button" class="preparation-toggle" :aria-expanded="prepCollapsed[item.id] === false" @click="togglePrepCollapse(item.id)">
            <span class="prep-title">检查准备</span>
            <span class="prep-count">{{ item.preparation.length }} 条提示</span>
            <ChevronDownOutline class="fold-icon" aria-hidden="true" />
          </button>
          <div v-if="prepCollapsed[item.id] === false" class="preparation-list">
            <div v-for="(tip, ti) in item.preparation" :key="ti" class="prep-item" :class="{ 'is-warning': tip.includes('⚠️') }">
              <span class="prep-bullet">{{ tip.includes('⚠️') ? '!' : '·' }}</span>
              <span class="prep-text">{{ tip }}</span>
            </div>
          </div>
        </div>

        <!-- 有子项的产检（标准或自定义）：子项可折叠 -->
        <div v-if="item.items?.length" class="sub-items-section">
          <!-- 子项折叠头 -->
          <button type="button" class="sub-items-toggle" :aria-expanded="subItemsCollapsed[item._key] === false" @click="toggleSubItemsCollapse(item)">
            <span class="sub-items-title">检查内容与报告</span>
            <span class="sub-items-count">{{ item.items.length }} 项</span>
            <span v-if="item._type === 'standard'" class="sub-items-badge-required">必检 {{ item.items.filter(si => isSubItemRequired(item, si)).length }}</span>
            <span v-if="getItemReportCount(item)" class="sub-items-arrow">{{ getItemReportCount(item) }} 份报告</span>
            <ChevronDownOutline class="fold-icon" aria-hidden="true" />
          </button>
          <!-- 子项列表（默认折叠） -->
          <div v-if="subItemsCollapsed[item._key] === false" class="sub-items-body">
          <div v-for="(subItem, idx) in item.items" :key="idx" class="sub-item-row" :class="{ collapsed: isSubItemCollapsed(item, subItem) }">
            <div class="sub-item-header" @click="toggleSubItemCollapse(item, subItem)">
              <span class="sub-item-name">{{ subItemName(item, subItem) }}</span>
              <!-- 必检/推荐标签 -->
              <span v-if="isSubItemRequired(item, subItem)" class="sub-item-required-tag">必检</span>
              <span v-else class="sub-item-recommended-tag">推荐</span>
              <span class="sub-item-cat-tag" :class="'cat-' + autoCategory(subItemName(item, subItem))">{{ autoCategoryLabel(subItemName(item, subItem)) }}</span>
              <span v-if="getSubItemReportCount(item, subItemName(item, subItem))" class="sub-item-count">{{ getSubItemReportCount(item, subItemName(item, subItem)) }}份</span>
              <span class="sub-item-fold">{{ isSubItemCollapsed(item, subItem) ? '▸' : '▾' }}</span>
              <label class="sub-item-upload-btn" @click.stop>
                <!-- 🔴 2026-12-11 二修：手机相册/文件选择器**支持一次勾多张**，
                     旧代码只取 files[0]，一次选了 3 张只有第 1 张进库，其余静默丢弃
                     —— 用户看到的就是「我传了 3 张，只出来 1 张，名字还对不上」。
                     现在 multiple + 逐张串行，按钮原地显示「上传中 2/3」。 -->
                <input type="file" accept="image/*,.pdf" multiple style="display:none" @change="(e) => handleSubItemUpload(e, item, subItemName(item, subItem))" />
                <span>{{ uploadBtnText(item, subItemName(item, subItem)) }}</span>
              </label>
              <span v-if="!isWebSession" class="sub-item-nas-btn" @click.stop="handleSubItemNasSelect(item, subItemName(item, subItem))"><AppIcon name="monitor" :size="16" /></span>
            </div>
            <div v-if="!isSubItemCollapsed(item, subItem) && getSubItemReports(item, subItemName(item, subItem)).length" class="sub-item-reports">
              <!-- 🔴 2026-12-11 用户反馈：「手机端点开图片很容易误删」。
                   真凶是每个缩略图右上角那个 18×18 的删除按钮 —— 桌面靠 :hover 才显形，
                   手机上**一直占着位置却常常看不见**，点图片偏一点就命中，而且删完没有二次确认。
                   现在缩略图只管「打开预览」，删除只在预览弹窗里给一个明确按钮 + 确认框；
                   同时在缩略图下方显示文件名（此前图片干脆没有名字）。 -->
              <div v-for="r in getSubItemReports(item, subItemName(item, subItem))" :key="r.id" class="report-thumb-sm" :title="r.filename" @click="openReport(r)">
                <div class="thumb-box">
                  <img v-if="isImageReport(r)" :src="getReportUrl(r.id)" :alt="r.filename" class="report-img-sm" />
                  <div v-else class="report-pdf-sm"><span class="pdf-label-sm pdf-badge-sm">PDF</span><span class="pdf-label-sm">{{ r.filename }}</span></div>
                </div>
                <div class="report-name-xs">{{ r.filename }}</div>
              </div>
            </div>
          </div>
          </div><!-- /sub-items-body -->
          <!-- 未分类报告（旧数据兼容） -->
          <div v-if="getUncategorizedReports(item).length" class="sub-item-row" :class="{ collapsed: isSubItemCollapsed(item, '__uncategorized__') }">
            <div class="sub-item-header" @click="toggleSubItemCollapse(item, '__uncategorized__')">
              <span class="sub-item-name">其他报告</span>
              <span class="sub-item-count">{{ getUncategorizedReports(item).length }}份</span>
              <span class="sub-item-fold">{{ isSubItemCollapsed(item, '__uncategorized__') ? '▸' : '▾' }}</span>
            </div>
            <div v-if="!isSubItemCollapsed(item, '__uncategorized__')" class="sub-item-reports">
              <div v-for="r in getUncategorizedReports(item)" :key="r.id" class="report-thumb-sm" :title="r.filename" @click="openReport(r)">
                <div class="thumb-box">
                  <img v-if="isImageReport(r)" :src="getReportUrl(r.id)" :alt="r.filename" class="report-img-sm" />
                  <div v-else class="report-pdf-sm"><span class="pdf-label-sm pdf-badge-sm">PDF</span><span class="pdf-label-sm">{{ r.filename }}</span></div>
                </div>
                <div class="report-name-xs">{{ r.filename }}</div>
              </div>
            </div>
          </div>
          <div v-if="subItemsCollapsed[item._key] === false && !reportErrors[item._key] && getItemReportCount(item) === 0" class="sub-items-empty">{{ loading ? '正在读取报告…' : '可在对应项目旁上传图片或 PDF' }}</div>
        </div>

        <!-- 自定义产检 / 无子项的标准产检：保持原有上传方式 -->
        <div v-else class="report-section">
          <div class="report-header">
            <span class="report-label">报告 ({{ getItemReportCount(item) }})</span>
          </div>
          <div class="category-tabs">
            <button v-for="cat in allCategories" :key="cat.value" class="cat-tab" :class="{ active: activeCategory[item._key] === cat.value }" @click="activeCategory[item._key] = cat.value">
              {{ cat.label }}
              <span class="cat-count" v-if="getCategoryCount(item, cat.value)">{{ getCategoryCount(item, cat.value) }}</span>
            </button>
          </div>
          <div class="upload-bar">
            <label class="report-upload-btn">
              <!-- 同上：一次可选多份（手机端孕期检查单常是一连几张），逐张串行上传 -->
              <input type="file" accept="image/*,.pdf" multiple style="display:none" @change="(e) => handleReportUpload(e, item)" />
              <span>{{ uploadBtnText(item, undefined, '本地上传') }}</span>
            </label>
            <span v-if="!isWebSession" class="upload-link nas-upload" @click.stop="openNasBrowser(item)">NAS选择</span>
            <span class="current-cat-hint">当前: {{ getCurrentCatLabel(item) }}</span>
          </div>
          <div class="report-grid" v-if="filteredReports(item).length">
            <!-- 同上：删除按钮从瓦片上撤掉，改为预览弹窗里的明确按钮（防误删）；瓦片下方显示文件名 -->
            <div v-for="r in filteredReports(item)" :key="r.id" class="report-thumb" :title="r.filename" @click="openReport(r)">
              <span class="thumb-cat-tag">{{ r.report_category || '其他' }}</span>
              <div class="thumb-box">
                <img v-if="isImageReport(r)" :src="getReportUrl(r.id)" :alt="r.filename" class="report-img" />
                <div v-else class="report-pdf-icon">
                  <span class="pdf-badge">PDF</span>
                  <span class="pdf-name">{{ r.filename }}</span>
                  <span class="pdf-size">{{ formatSize(r.file_size || 0) }}</span>
                </div>
              </div>
              <div class="report-name">{{ r.filename }}</div>
            </div>
          </div>
          <div v-else-if="!reportErrors[item._key]" class="report-empty">{{ loading ? '正在读取报告…' : '暂无报告，点击上方上传' }}</div>
        </div>

        <div v-if="pregnancyStore.currentPregnancy" class="card-footer">
          <button v-if="!hasResultOf(item)" type="button" class="checkup-result-btn" @click="openResultDialog(item)">
            <CreateOutline aria-hidden="true" />{{ summaryError ? '读取检查结果' : loading ? '检查结果' : '填写结果' }}
          </button>
          <button v-else type="button" class="checkup-result-btn" @click="openResultDialog(item, true)">
            <CreateOutline aria-hidden="true" />编辑结果
          </button>
          <n-button
            v-if="!item.is_completed"
            size="small"
            type="primary"
            ghost
            :loading="!!pendingComplete[item._key]"
            :disabled="!!pendingComplete[item._key] || !!pendingDates[item._key]"
            @click="markComplete(item)"
          >
            标记完成
          </n-button>
          <template v-else>
            <span class="completed-text"><AppIcon name="check" :size="12" />已完成</span>
            <!-- 误按「标记完成」的兜底：可撤销。只回退本应用自己产生的那条完成记录，用户手填的数据不动。 -->
            <n-button
              size="tiny"
              quaternary
              :loading="!!pendingComplete[item._key]"
              :disabled="!!pendingComplete[item._key] || !!pendingDates[item._key]"
              @click="cancelComplete(item)"
            >取消完成</n-button>
          </template>
        </div>
        </template>
      </div>
    </div>

    <!-- 两态：加载中 / 真的没有。
         ⚠️ 加载期间原本**什么都不渲染**（条件是 `!loading`）⇒ 页面一片空白，
         用户分不清是「还在加载」还是「没有产检计划」。
         图标原先是 emoji 📋 —— 安卓 WebView 强制反色时彩色 emoji 会变形，
         统一改成线性 SVG 图标。 -->
    <StateBlock
      v-if="loading && mergedList.length === 0"
      state="loading"
      text="正在加载产检安排…"
    />
    <StateBlock
      v-else-if="mergedList.length === 0 && !scheduleError"
      state="empty"
      icon="inbox"
      text="暂无产检时间表数据"
    />

    <!-- 添加自定义产检对话框 -->
    <n-modal v-model:show="showAddDialog" preset="card" title="添加自定义产检" style="max-width: 480px">
      <n-form label-placement="left" label-width="80">
        <n-form-item label="检查名称">
          <n-input v-model:value="customForm.name" placeholder="如：额外B超、专项复查" clearable />
        </n-form-item>
        <n-form-item label="检查子项">
          <div class="custom-items-editor">
            <!-- 已选子项列表 -->
            <div v-if="customForm.items.length" class="custom-items-list">
              <!-- ⚠️ key 用稳定 id，不能用下标 idx：
                   子项列表**会在中间删除**，用下标当 key 时 Vue 会复用被删项的 DOM，
                   n-input 的焦点/光标会串到隔壁那行（"删了一行，另一行的字跳过来"）。
                   删除走 removeCustomItem()，与 customItemKeys 成对删 key。 -->
              <div v-for="(item, idx) in customForm.items" :key="customItemKeys.keyList[idx]" class="custom-item-row">
                <n-input v-model:value="customForm.items[idx]" placeholder="如：B超、血常规" size="small" style="flex:1" />
                <span class="custom-item-del" role="button" tabindex="0" :aria-label="`删除子项 ${item || idx + 1}`" @click="removeCustomItem(idx)" @keyup.enter="removeCustomItem(idx)"><AppIcon name="close" :size="14" /></span>
              </div>
            </div>
            <div v-else class="no-items-hint">暂未添加子项</div>
            <n-button size="small" dashed type="primary" block style="margin-top:8px" @click="showPresetPicker = true">
              + 从常用项目中选择
            </n-button>
            <n-button size="tiny" quaternary type="primary" style="margin-top:6px" @click="addCustomItem()">+ 手动输入子项</n-button>
            <div class="custom-items-hint">添加后每个子项可独立上传分类报告</div>
          </div>
        </n-form-item>
        <n-form-item label="计划日期" :show-feedback="false">
          <input
            type="date"
            class="custom-date-input"
            :value="customForm.checkup_date"
            @input="(e: Event) => customForm.checkup_date = (e.target as HTMLInputElement).value"
            placeholder="请选择或输入日期"
          />
        </n-form-item>
        <n-form-item label="备注">
          <n-input v-model:value="customForm.notes" type="textarea" placeholder="检查备注（选填）" :rows="2" />
        </n-form-item>
      </n-form>
      <template #action>
        <n-button @click="showAddDialog = false">取消</n-button>
        <n-button type="primary" :loading="savingCustom" @click="handleAddCustom">添加</n-button>
      </template>
    </n-modal>

    <!-- 检查项目选择子弹窗 -->
    <n-modal v-model:show="showPresetPicker" preset="card" title="选择检查项目" style="max-width: 560px">
      <div class="preset-picker-body">
        <div class="preset-search">
          <n-input v-model:value="presetSearchText" placeholder="搜索检查项目..." clearable>
            <template #prefix><AppIcon name="search" :size="16" /></template>
          </n-input>
        </div>
        <div class="preset-category-list">
          <div v-for="(items, cat) in filteredPresetCategories" :key="cat" class="preset-category-group">
            <div class="preset-category-title">{{ cat }}</div>
            <div class="preset-items-grid">
              <span
                v-for="pi in items"
                :key="pi"
                class="preset-item-tag"
                :class="{ 'is-added': customForm.items.includes(pi) }"
                @click="togglePresetItem(pi)"
              >{{ pi }}</span>
            </div>
          </div>
        </div>
        <div v-if="Object.keys(filteredPresetCategories).length === 0" class="preset-no-result">未找到匹配项目</div>
      </div>
      <div class="preset-picker-footer">
        <span class="preset-selected-count">已选 {{ customForm.items.length }} 项</span>
        <n-button type="primary" @click="showPresetPicker = false">确定</n-button>
      </div>
    </n-modal>

    <!-- NAS 文件浏览器 -->
    <n-modal v-model:show="showNasBrowser" preset="card" title="从NAS选择文件" style="max-width: 600px; height: 70vh">
      <div class="nas-browser">
        <div class="nas-breadcrumb">
          <n-button size="tiny" quaternary @click="nasGoUp" :disabled="!nasParent">上层</n-button>
          <span class="nas-current-path">{{ nasCurrentPath }}</span>
        </div>
        <div class="nas-tip">只显示应用能访问的目录；找不到 NAS 里的文件夹时，请先到 飞牛应用中心 → 孕程记 → 授权目录 添加。</div>
        <div v-if="nasLoading" class="nas-loading">加载中...</div>
        <div v-else-if="nasError" class="nas-error">
          <span>{{ nasError }}</span>
          <n-button size="small" secondary @click="navigateNas(nasCurrentPath)">重试</n-button>
        </div>
        <div v-else class="nas-file-list">
          <div
            v-for="entry in nasEntries"
            :key="entry.path"
            class="nas-entry"
            :class="{ 'is-dir': entry.type === 'dir', 'is-file': entry.type === 'file' }"
            @click="entry.type === 'dir' ? navigateNas(entry.path) : nasSelectFile(entry)"
          >
            <span class="nas-entry-icon"><AppIcon :name="entry.type === 'dir' ? 'folder' : 'file'" :size="20" /></span>
            <span class="nas-entry-name">{{ entry.name }}</span>
            <span v-if="entry.type === 'file'" class="nas-entry-size">{{ formatSize(entry.size) }}</span>
          </div>
          <div v-if="nasEntries.length === 0 && !nasLoading" class="nas-empty">{{ nasCurrentPath === '/' ? '暂无可访问的文件夹。请到 飞牛应用中心 → 孕程记 → 授权目录 添加存放报告的文件夹，再回来点「重试」' : '此目录为空' }}</div>
        </div>
      </div>
      <template #action>
        <n-button @click="showNasBrowser = false">取消</n-button>
      </template>
    </n-modal>

    <!-- 检查单预览：PDF 交给浏览器内置阅读器（同源 iframe），图片放大看。
         ⚠️ 不再 window.open 下载直链 —— 后端对 PDF 是 attachment，点开只会下载，
            手机 WebView 里还常常「点了没反应」。预览与下载走同一接口的两个参数。 -->
    <n-modal
      v-model:show="showReportPreview"
      preset="card"
      :title="previewReport?.filename || '检查单预览'"
      style="width: min(94vw, 1000px)"
    >
      <div v-if="previewUrl" class="report-preview-body">
        <iframe
          v-if="previewReport && isPdfReport(previewReport)"
          :src="previewUrl"
          class="report-preview-frame"
          title="检查单 PDF 预览"
        />
        <img v-else :src="previewUrl" :alt="previewReport?.filename || ''" class="report-preview-image" />
      </div>
      <!-- 记录单 OCR（2026-12-23，2026-12-25 支持 PDF）：NAS 本地识别，不上云。图片与 PDF 都可识别；
           PDF 数字版直接读文字层（秒级），扫描件逐页 OCR（多页需 1–3 分钟）。
           识别结果仅供参考：手写体认不出，数字/药品名请对照报告原件核对。 -->
      <div v-if="previewReport" class="report-ocr-panel">
        <div class="report-ocr-head">
          <span class="report-ocr-title">识别文字</span>
          <span v-if="ocrLoading" class="report-ocr-status">{{ isPdfReport(previewReport) ? '正在识别 PDF，多页扫描件可能需要 1–3 分钟，请稍候…' : '正在识别，约需 10–60 秒，请稍候…' }}</span>
          <span v-else-if="ocrError" class="report-ocr-error">{{ ocrError }}</span>
          <span v-else-if="ocrText" class="report-ocr-hint">识别结果仅供参考，请对照报告原件核对</span>
          <span v-else class="report-ocr-hint">只在 NAS 本地识别，不会上传到云端</span>
          <n-button
            v-if="ocrText && !ocrLoading"
            size="tiny"
            type="primary"
            ghost
            @click="recognizePreviewReport"
          >重新识别</n-button>
        </div>
        <textarea
          v-if="ocrText"
          class="report-ocr-text"
          readonly
          rows="6"
          :value="ocrText"
          aria-label="记录单识别文字结果"
        ></textarea>
        <div v-if="ocrText && !ocrLoading && ocrFields.length" class="report-ocr-extract">
          <div class="report-ocr-extract-head">
            <span class="report-ocr-extract-title">识别到 {{ ocrFields.length }} 项可写入日常记录</span>
            <n-button size="tiny" type="primary" @click="openOcrRecordDialog">确认添加到记录</n-button>
          </div>
          <div class="report-ocr-chips">
            <span v-for="f in ocrFields.slice(0, 8)" :key="f.key" class="report-ocr-chip">{{ f.label }} {{ f.display }}</span>
            <span v-if="ocrFields.length > 8" class="report-ocr-chip">…等 {{ ocrFields.length }} 项</span>
          </div>
          <div class="report-ocr-extract-tip">确认前可逐项核对、修改或取消勾选；确认后才写入日常记录。</div>
        </div>
        <div v-else-if="ocrText && !ocrLoading" class="report-ocr-extract-tip">没有识别到可写入日常记录的数值，可复制上方文字手动记录。</div>
        <div v-else-if="!ocrLoading && !ocrError" class="report-ocr-extract-tip">{{ isPdfReport(previewReport) ? 'PDF 数字版通常几秒完成；扫描件会逐页识别（最多前 5 页），请耐心等待。' : '支持 JPG / PNG / WebP 检查单；手写体可能识别不出，可重拍后再试。' }}</div>
      </div>
      <template #action>
        <div class="report-preview-actions">
          <span class="report-preview-hint">
            {{ previewReport ? (isPdfReport(previewReport) ? 'PDF 文档 · ' : '图片 · ') + formatSize(previewReport.file_size || 0) : '' }}
          </span>
          <n-button
            v-if="previewReport && !ocrText"
            size="small"
            type="primary"
            :loading="ocrLoading"
            :disabled="ocrLoading"
            @click="recognizePreviewReport"
          >{{ ocrLoading ? '识别中…' : '识别文字' }}</n-button>
          <n-button v-if="ocrText && !ocrLoading && ocrFields.length" size="small" type="primary" @click="openOcrRecordDialog">添加到记录</n-button>
          <n-button v-if="ocrText && !ocrLoading" size="small" @click="copyOcrText">复制全部</n-button>
          <!-- 删除只在这里出现（缩略图上不再有），并且必须二次确认 —— 手机误触一次就丢一份产检原图 -->
          <n-button v-if="previewReport" size="small" type="error" ghost @click="confirmDeletePreviewReport">删除</n-button>
          <a v-if="previewReport" :href="previewDownloadUrl" class="report-preview-download" :download="previewReport.filename">下载原件</a>
          <n-button size="small" @click="showReportPreview = false">关闭</n-button>
        </div>
      </template>
    </n-modal>

    <!-- OCR 结果确认 → 写入日常记录（2026-12-25）：必须用户确认后才写库，可逐项勾选/改值/改日期 -->
    <n-modal
      v-model:show="showOcrRecordDialog"
      preset="card"
      title="确认添加到日常记录"
      style="width: min(94vw, 620px);"
      :mask-closable="!ocrRecordSaving"
    >
      <div class="ocr-add-dialog">
        <div class="ocr-add-tip">请先对照报告原件核对下面每一项；只勾选确认要写入的项目，识别错的数字可直接修改。</div>
        <div class="ocr-add-date-row">
          <label class="ocr-add-date-label" for="ocr-record-date">记录日期</label>
          <input id="ocr-record-date" v-model="ocrRecordDate" type="date" class="date-input-small" />
        </div>
        <div class="ocr-add-list">
          <div v-for="item in ocrFieldDrafts" :key="item.key" class="ocr-add-item" :class="{ 'is-unchecked': !item.checked }">
            <n-checkbox v-model:checked="item.checked" />
            <div class="ocr-add-item-main">
              <div class="ocr-add-item-label">
                {{ item.label }}<span v-if="item.unit" class="ocr-add-unit">（{{ item.unit }}）</span>
              </div>
              <n-input
                v-model:value="item.valueText"
                size="small"
                :placeholder="item.kind === 'sac' ? '如 14×13×10' : ''"
                :disabled="!item.checked"
              />
              <div v-if="item.kind === 'sac'" class="ocr-add-item-hint">{{ ocrSacMeanHint(item.valueText) }}</div>
              <div v-else-if="item.raw" class="ocr-add-item-raw" :title="item.raw">原文：{{ item.raw }}</div>
            </div>
          </div>
        </div>
        <div class="ocr-add-warn">识别结果与自动计算的平均直径仅供参考，数值和单位请以报告原件、医生解读为准。</div>
      </div>
      <template #action>
        <div class="ocr-add-actions">
          <n-button :disabled="ocrRecordSaving" @click="showOcrRecordDialog = false">取消</n-button>
          <n-button type="primary" :loading="ocrRecordSaving" :disabled="ocrRecordSaving" @click="saveOcrFieldsToRecords">
            确认添加到记录
          </n-button>
        </div>
      </template>
    </n-modal>

    <!-- 先读结果，明确进入编辑后才显示输入控件。 -->
    <n-modal v-model:show="showResultModal" preset="card" class="visit-sheet"
      :title="resultEditing ? (savedResult ? '编辑检查结果' : '填写检查结果') : '检查结果'"
      style="max-width: 620px; width: 94vw;"
      :mask-closable="!resultSaving && !resultEditing" :close-on-esc="!resultSaving && !resultEditing"
      :closable="!resultSaving && !resultEditing" @after-leave="resetResultDialog">
      <div v-if="resultItem" ref="resultBody" class="result-dialog" :aria-busy="resultLoading || resultSaving">
        <div class="result-identity">
          <div class="result-emblem"><DocumentTextOutline aria-hidden="true" /></div>
          <div><h3>{{ resultItem.name }}</h3>
            <div class="result-identity-meta">
              <span v-if="resultItem.week_range">{{ resultItem.week_range }}</span>
              <span v-if="!resultEditing && savedResult?.checkup_date">检查日期 {{ savedResult.checkup_date }}</span>
              <span v-if="!resultLoading && !resultLoadError">{{ resultItem.is_completed ? '已标记完成' : '尚未标记完成' }}</span>
            </div>
          </div>
        </div>
        <div v-if="resultLoading" class="result-state" role="status">正在读取已保存的结果…</div>
        <div v-else-if="resultLoadError" class="result-state result-error" role="alert">
          <span>{{ resultLoadError }}</span>
          <button type="button" class="result-retry" @click="reloadResultDialog">重试</button>
        </div>
        <template v-else-if="!resultEditing && savedResult">
          <div v-if="savedResult.result_text" class="result-conclusion">
            <h4>检查结论</h4><p>{{ savedResult.result_text }}</p>
          </div>
          <section v-if="savedResult.labs.length" class="lab-readings">
            <h4>数值指标 <span>{{ savedResult.labs.length }} 项</span></h4>
            <table aria-label="本次检查数值指标">
              <thead><tr><th scope="col">项目</th><th scope="col">数值</th><th scope="col">单位</th></tr></thead>
              <tbody>
                <tr v-for="(lab, i) in savedResult.labs" :key="i">
                  <th scope="row">{{ lab.name }}</th><td>{{ lab.value ?? '—' }}</td><td>{{ lab.unit || '—' }}</td>
                </tr>
              </tbody>
            </table>
          </section>
          <div v-if="reportErrors[resultItem._key]" class="report-read-error" role="alert">
            原始报告列表读取失败。<button type="button" @click="loadReportsForItem(resultItem)">重试</button>
          </div>
          <div v-else-if="loading && !getItemReportCount(resultItem)" class="result-state" role="status">正在读取原始报告…</div>
          <div v-if="getItemReportCount(resultItem)" class="visit-files">
            <h4>原始报告 <span>{{ getItemReportCount(resultItem) }} 份</span></h4>
            <button v-for="r in getItemReports(resultItem)" :key="r.id" type="button" @click="openReport(r)">
              <AttachOutline aria-hidden="true" /><span>{{ r.filename }}</span><ChevronForwardOutline aria-hidden="true" />
            </button>
          </div>
          <p class="result-tip">仅展示录入的内容。参考范围和检查结论请以医院报告为准。</p>
        </template>
        <template v-else-if="resultEditing">
          <div class="result-row result-when">
            <label class="result-label" for="visit-result-date">检查日期</label>
            <input id="visit-result-date" v-model="resultForm.date" type="date" class="date-input-small result-date-input" :disabled="resultSaving" />
          </div>
          <div class="result-row">
            <label class="result-label" for="visit-result-text">检查结果 / 医生结论</label>
            <n-input v-model:value="resultForm.text" type="textarea" :rows="3" maxlength="1000" show-count
              :input-props="{ id: 'visit-result-text' }" :disabled="resultSaving" placeholder="按报告填写检查结论或复查建议（选填）" />
          </div>
          <div class="result-row">
            <div class="result-labs-head">
              <span class="result-label">数值指标 <small>{{ resultForm.labs.length }} / 60</small></span>
              <n-button size="small" secondary type="primary" :disabled="resultLoading || resultSaving || resultForm.labs.length >= 60" @click="addResultLabRow">＋ 添加数值项</n-button>
            </div>
            <div v-if="!resultForm.labs.length" class="result-state">可只记结论，也可以添加报告里的项目、数值和单位。</div>
            <div v-for="(row, idx) in resultForm.labs" :key="resultLabKeys.keyList[idx]" class="result-lab-row">
              <n-input v-model:value="row.name" :disabled="resultSaving" maxlength="40" placeholder="项目名称" :input-props="{ 'aria-label': `第${idx+1}项名称` }" />
              <n-input-number v-model:value="row.value" :disabled="resultSaving" :show-button="false" placeholder="数值" :input-props="{ 'aria-label': `第${idx+1}项数值` }" />
              <n-input v-model:value="row.unit" :disabled="resultSaving" maxlength="20" placeholder="单位" :input-props="{ 'aria-label': `第${idx+1}项单位` }" />
              <button type="button" class="result-lab-del" :disabled="resultSaving" :aria-label="`删除第${idx+1}行 ${row.name}`" @click="removeResultLabRow(idx)"><AppIcon name="trash" :size="17" /></button>
            </div>
          </div>
          <p class="result-tip">保存结果不会自动标记完成。请核对检查日期、数值和单位。</p>
        </template>
      </div>
      <template #action>
        <div class="result-actions">
          <template v-if="resultEditing">
            <n-button :disabled="resultSaving" @click="cancelResultEdit">取消</n-button>
            <n-button type="primary" :loading="resultSaving" :disabled="resultLoading || !!resultLoadError" @click="saveCheckupResult()">保存结果</n-button>
          </template>
          <template v-else>
            <n-button @click="showResultModal = false">关闭</n-button>
            <n-button v-if="savedResult && !resultLoading && !resultLoadError" type="primary" @click="beginResultEdit">编辑结果</n-button>
          </template>
        </div>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, nextTick, onMounted, watch } from 'vue'
import { CalendarOutline, TimeOutline, CloudDownloadOutline, DocumentTextOutline, ChevronForwardOutline, ChevronDownOutline, CreateOutline, AttachOutline } from '@vicons/ionicons5'
import { useStableKeys } from '@/composables/useStableKeys'
import { NTag, NButton, NModal, NForm, NFormItem, NInput, NInputNumber, NCheckbox, useMessage, useDialog } from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { markCheckupCompleted, unmarkCheckupCompleted, getCheckupSchedule } from '@/api/checkup-schedule'
import AppIcon from '@/components/common/AppIcon.vue'
import StateBlock from '@/components/common/StateBlock.vue'
import { checkupApi } from '@/api/checkup'
import { dailyRecordApi } from '@/api/daily-record'
import { exportApi } from '@/api/export'
import { getApiBase } from '@/utils/api-base'
import { isValidDateStr } from '@/utils/format'
import { parseSacSize, sacMeanFromDims, sacSizeFromDims } from '@/utils/gestational-sac'
import { webAuthState } from '@/utils/web-auth'
import dayjs from 'dayjs'

const pregnancyStore = usePregnancyStore()
const message = useMessage()
/** 家庭 Web 会话只能本地选择报告上传；NAS 目录浏览/按路径导入仅限飞牛桌面 */
const isWebSession = computed(() => webAuthState.channel === 'web')
// 删除确认框：naive-ui 的 dialog 提供者已在 App.vue 挂好（NCDialogProvider），
// 比原生 confirm() 在各家手机 WebView 里更可靠（有的 WebView 直接吞掉 confirm）
const dialog = useDialog()

// ========== 产检时间表默认数据（内嵌，不依赖后端） ==========
// 检查子项结构：{ name: 名称, required: true(必检) | false(推荐) }
interface CheckupSubItem { name: string; required: boolean }

// 产检时间表已改为唯一数据源：后端 checkup_schedule.json（经 /checkup-schedule 接口下发），页面不再内嵌。

interface MergedItem {
  _key: string
  _type: 'standard' | 'custom'
  id: string
  name: string
  week_range?: string
  week_start?: number
  week_end?: number
  checkup_date?: string | null
  items?: (string | CheckupSubItem)[]   // 标准产检为CheckupSubItem[]，自定义为string[]
  is_mandatory?: boolean
  description?: string
  notes?: string | null
  is_completed: boolean | number
  is_recommended?: boolean
  preparation?: string[]
  expected_date?: string  // 预计检查日期（基于LMP推算）
  completed_at?: string | null  // 实际完成日期（后端从"标记完成"的产检记录推导，纯读取）
}

interface ReportItem {
  id: string; checkup_id: string; checkup_type: string; filename: string
  file_path: string; file_type: string; file_size: number; report_category: string
  sub_item?: string; created_at: string
  /** 后端读时归一字段：旧版后端没有，所以全部 optional，前端要能自己兜底 */
  mime_type?: string; is_pdf?: boolean; is_image?: boolean; kind?: string
  /** 记录单 OCR（2026-12-23）：NAS 本地识别的文本 / 状态（done|failed）/ 时间 */
  ocr_text?: string | null; ocr_status?: string | null; ocr_at?: string | null
  /** 服务端从 ocr_text 抽出的可写入日常记录字段（2026-12-25；未识别或无命中时缺省） */
  ocr_fields?: OcrFieldItem[]; ocr_record_date?: string | null
}

/** OCR 文本里抽出的一个「可写入日常记录」候选字段 */
interface OcrFieldItem {
  key: string; label: string; value: string | number; unit: string
  kind: 'number' | 'text' | 'sac'; display: string; mean?: number; raw?: string
}
interface OcrFieldDraft extends OcrFieldItem {
  checked: boolean; valueText: string
}

interface NasEntry { name: string; path: string; type: 'dir' | 'file'; size: number; mtime: number }

// ========== 状态 ==========
const schedule = ref<any[]>([])  // 数据来自后端 /checkup-schedule（唯一数据源：checkup_schedule.json）
const customCheckups = ref<any[]>([])
const reportMap = ref<Record<string, ReportItem[]>>({})
const loading = ref(true)

// 数据版本号（非响应式）：任何「用户操作造成的本地乐观改动」或「新一轮 loadAll」都会把它 +1。
// loadAll 在把网络结果写回 schedule / customCheckups / scheduleDates 之前，先核对序号：
// 若期间已被更新的操作/刷新取代，就丢弃本次结果 —— 避免「过期的后台刷新把刚变绿/刚取消的状态覆盖回去」。
let dataSeq = 0
const showExports = ref(false)
const scheduleError = ref('')
const summaryError = ref(false)
type VisitFilter = 'all' | 'pending' | 'done' | 'results'
const visitFilter = ref<VisitFilter>('all')
const showAddDialog = ref(false)
const customForm = ref({ name: '', items: [] as string[], checkup_date: '', notes: '' })

/**
 * 子项列表的稳定 key。
 * 列表会在中间删除，用下标当 :key 会让 Vue 复用被删项的 DOM（n-input 焦点串行）。
 */
const customItemKeys = useStableKeys(0)

function addCustomItem() {
  customForm.value.items.push('')
  customItemKeys.push()
}

function removeCustomItem(idx: number) {
  customForm.value.items.splice(idx, 1)
  customItemKeys.removeAt(idx)
}
const savingCustom = ref(false)
const exportingKeepsake = ref(false)
const exportingOriginals = ref(false)
const exportingWeekly = ref(false)
const showPresetPicker = ref(false)
const presetSearchText = ref('')

// 预设项目按类别分组（用于子弹窗展示）
const presetCategories: Record<string, string[]> = {
  '🔬 筛查类': [
    '早期唐筛(血清学)', '中期唐筛(二联/三联)', '无创DNA(NIPT)',
    '染色体核型分析(G显带)', '染色体微阵列(CMA)', '全外显子组测序(WES)', '单基因病携带者筛查',
    '地中海贫血筛查(血常规/血红蛋白电泳)', '地中海贫血基因检测(α/β)', 'G6PD缺乏症(蚕豆病)筛查',
    '脊髓性肌萎缩症(SMA)携带者筛查', '耳聋基因筛查',
    'TORCH筛查(弓形虫/风疹/巨细胞/单纯疱疹)', 'HIV抗体', '梅毒螺旋体(TPPA/RPR)',
    'NT超声(颈项透明层)', '早孕B超(确认宫内)',
  ],
  '📊 超声类': [
    '经阴道B超', '经腹部B超', '大排畸超声(系统B超)', '小排畸超声(生长测量)', '三维/四维B超',
    '胎儿心脏彩超(胎儿超声心动图)', '胎儿生物物理评分(BPP)', '宫颈长度测量(经阴道)',
    '羊水指数(AFI)测量', '羊水最大深度测量', '胎盘位置及成熟度评估',
    '脐动脉血流S/D比值监测', '脐带绕颈评估', '胎位确认(B超)',
  ],
  '🩺 阴道/妇科': [
    '白带常规(阴道分泌物)', 'BV检测(细菌性阴道病)', '外阴阴道假丝酵母菌病(VVC)检查',
    '支原体培养+药敏', '衣原体抗原检测', '淋球菌检测',
    'TCT(液基薄层细胞学)', 'HPV分型检测(高危+低危)', '阴道镜检查', '宫颈活检',
    '绒毛穿刺取样术(CVS)(10-13周+6)', '羊膜腔穿刺术(羊水穿刺)(16-22周)', '脐血穿刺',
  ],
  '❤️ 胎心监护': [
    '胎心监护(NST,20分钟)', '胎心监护(NST,40分钟)', '缩宫素激惹试验(OCT/CST)',
    '多普勒听胎心', '电子胎心监护(产时)',
  ],
  '📋 体格检查': [
    '体重测量', '血压测量(收缩压/舒张压)', '宫高测量', '腹围测量',
    '骨盆测量(外测量)', '骨盆测量(内测量/CT)', '胎位检查(四步触诊法)',
    '宫颈检查(Bishop评分)', '乳房检查', '水肿评估', '静脉曲张检查',
    '心电图(ECG)', '眼底检查', '口腔检查', '骨密度检测',
  ],
  '🩸 血液检验': [
    '血常规(五分类)', '血型鉴定(ABO+Rh)', 'ABO溶血筛查', '空腹血糖(FPG)',
    '餐后2h血糖', '随机血糖', 'OGTT糖耐量试验(75g,3次抽血)', '糖化血红蛋白(HbA1c)',
    '胰岛素释放试验', 'C肽释放试验', '肝功能(全套8项)', '总胆汁酸(TBA)',
    '肾功能(肌酐/尿素氮/尿酸)', '电解质(K/Na/Cl/Ca)',
    '甲状腺功能(甲功5项)', '甲状腺功能(甲功7项)',
    '抗甲状腺过氧化物酶抗体(TPOAb)', '抗甲状腺球蛋白抗体(TgAb)',
    '凝血功能4项(PT/APTT/TT/FIB)', 'D-二聚体(D-Dimer)', 'C反应蛋白(CRP,超敏)',
    '乙肝五项(两对半)', 'HBV-DNA定量', '丙肝抗体(HCV-Ab)', '甲肝抗体(HAV)', '戊肝抗体(HEV)',
    '铁代谢(铁蛋白/血清铁/总铁结合力/转铁蛋白饱和度)', '叶酸水平', '25-羟基维生素D(25-OH-VitD)',
    '同型半胱氨酸(Hcy)', '血脂四项', '血沉(ESR)',
  ],
  '💧 尿液检验': [
    '尿常规(11项)', '尿沉渣镜检', '尿蛋白定性', '24小时尿蛋白定量',
    '尿培养+药敏', '尿酮体', '尿糖',
  ],
  '📌 其他': [
    '孕前BMI计算', '孕期体重管理评估', '营养咨询', '盆底肌评估',
    '产后康复评估', '母乳喂养指导',
  ],
}

// 搜索过滤后的分类
const filteredPresetCategories = computed(() => {
  const keyword = (presetSearchText.value || '').trim().toLowerCase()
  if (!keyword) return presetCategories
  const result: Record<string, string[]> = {}
  for (const [cat, items] of Object.entries(presetCategories)) {
    const matched = items.filter(i => i.toLowerCase().includes(keyword))
    if (matched.length > 0) result[cat] = matched
  }
  return result
})

const scheduleDates = ref<Record<string, string>>({})
/** 每张卡片「标记完成 / 取消完成」的在途标志：置位时按钮转圈并禁用，避免手机端连点重复请求。 */
const pendingComplete = ref<Record<string, boolean>>({})
const collapsedItems = ref<Record<string, boolean>>({})
const prepCollapsed = ref<Record<string, boolean>>({})
const subItemsCollapsed = ref<Record<string, boolean>>({})
const activeCategory = ref<Record<string, string>>({})

/**
 * 报告上传的在途标志与进度（2026-12-11 二修，配合 multiple 多选）。
 * key = `条目::upload` 或 `条目::upload::子项`，所以同一张卡片里不同子项互不干扰。
 * 手机端一张检查单照片 3~8MB，串行传 3 张要几秒，不给反馈就会被当成"点了没反应"。
 */
const uploadingKeys = ref<Record<string, boolean>>({})
const uploadProgressLabel = ref<Record<string, string>>({})

const allCategories = [
  { label: '全部', value: '_all_' }, { label: 'B超', value: 'b超' }, { label: '血检', value: '血检' },
  { label: '尿检', value: '尿检' }, { label: '血压', value: '血压' }, { label: '血糖', value: '血糖' },
  { label: '胎心', value: '胎心' }, { label: '其他', value: '其他' },
]

// NAS browser
const showNasBrowser = ref(false)
const nasLoading = ref(false)
const nasError = ref('')
const nasCurrentPath = ref('/')
const nasParent = ref<string | null>(null)
const nasEntries = ref<NasEntry[]>([])
const nasTargetItem = ref<MergedItem | null>(null)
const nasTargetSubItem = ref<string | null>(null)

// ========== 计算属性 ==========
const currentWeek = computed(() => pregnancyStore.gestationalAge?.weeks ?? 0)

/** 实际完成日期（YYYY-MM-DD）：优先用户手填的「完成日期」，其次后端从"标记完成"记录推导的日期。
 *  纯读取，不写入任何数据 —— 老用户没手填过也能拿到真实完成时间。
 *  manualDates 仅用于测试注入，默认读组件内的 scheduleDates。 */
function completionDateOf(item: MergedItem, manualDates?: Record<string, string>): string {
  if (!item.is_completed) return ''
  const map = manualDates || scheduleDates.value
  const manual = item.id ? (map[item.id] || '') : ''
  if (manual) return manual
  return item._type === 'standard' ? (item.completed_at || '') : ''
}

/** 卡片上「实际完成」那一天（YYYY-MM-DD）：只取"完成这件事"留下的证据，**不读计划日**。
 *  - 标准条目：完成记录的日期（后端从"标记完成"那条记录推导的 completed_at）；
 *  - 自定义条目：约定的检查日期（自定义产检没有单独的完成记录）。
 *  未完成或推导不出 → ''（界面就不写日期，不编造）。 */
function actualDateOf(item: MergedItem): string {
  if (!item.is_completed) return ''
  if (item._type === 'standard') return item.completed_at || ''
  return item.checkup_date || ''
}

/** 排序用日期：已完成的用【实际完成日期】，未完成的用【计划日期】
 *  （标准 = LMP 推算的预计日期；自定义 = 约定的检查日期）。 */
function sortDateOf(item: MergedItem, manualDates?: Record<string, string>): string {
  const done = completionDateOf(item, manualDates)
  if (done) return done
  return item._type === 'standard' ? (item.expected_date || '') : (item.checkup_date || '')
}

/** 产检列表排序比较器：以「真实日期」为准 —— 已完成按实际完成日期、未完成按计划日期。
 *  传 hasLmp 才启用日期排序：没设置孕期时标准条目推不出计划日期，此时保持原有的孕周顺序。
 *  为什么不再用 week_start（计划孕周）当主键：那是"整周取整"，会让 5月1日 的条目
 *  挤到 4月10日 与 4月28日 之间（周号相邻/相同），顺序和真实时间对不上。
 *  manualDates 仅用于测试注入。 */
function compareCheckupItems(a: MergedItem, b: MergedItem, hasLmp: boolean, manualDates?: Record<string, string>): number {
  if (hasLmp) {
    const da = sortDateOf(a, manualDates)
    const db = sortDateOf(b, manualDates)
    const hasA = da !== ''
    const hasB = db !== ''
    if (hasA !== hasB) return hasA ? -1 : 1          // 有日期的在前，推不出日期的沉底
    if (hasA && da !== db) return da < db ? -1 : 1   // YYYY-MM-DD 可直接按字典序比
  }
  // 同日期（或未设置孕期、拿不到计划日期）时的稳定次序，保持原有相对顺序
  const aWeek = a.week_start ?? 999
  const bWeek = b.week_start ?? 999
  if (aWeek !== bWeek) return aWeek - bWeek
  if (a._type !== b._type) return a._type === 'standard' ? -1 : 1
  return (a.checkup_date || '').localeCompare(b.checkup_date || '')
}

const mergedList = computed<MergedItem[]>(() => {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date
  function dateToWeek(dateStr?: string | null): number | undefined {
    if (!dateStr || !lmp) return undefined
    const totalDays = dayjs(dateStr).diff(dayjs(lmp), 'day')
    return totalDays >= 0 ? Math.floor(totalDays / 7) : undefined
  }
  const standard: MergedItem[] = schedule.value.map(s => {
    // 基于LMP + week_start 计算预计检查日期
    let expectedDate: string | undefined
    if (lmp && s.week_start) {
      expectedDate = dayjs(lmp).add(s.week_start * 7, 'day').format('YYYY-MM-DD')
    }
    return {
      _key: `std_${s.id}`, _type: 'standard' as const, id: s.id, name: s.name,
      week_range: s.week_range, week_start: s.week_start, week_end: s.week_end,
      items: s.items, is_mandatory: s.is_mandatory, description: s.description,
      is_completed: s.is_completed, is_recommended: s.is_recommended ?? true,
      preparation: s.preparation,
      expected_date: expectedDate,
      completed_at: s.completed_at ?? null,
    }
  })
  const custom: MergedItem[] = customCheckups.value.map(c => {
    const weekStart = dateToWeek(c.checkup_date)
    let subItems: string[] | undefined
    if (Array.isArray(c.items)) subItems = c.items
    else if (typeof c.items === 'string') { try { subItems = JSON.parse(c.items) } catch { subItems = undefined } }
    return {
      _key: `cst_${c.id}`, _type: 'custom' as const, id: c.id, name: c.name,
      week_start: weekStart, checkup_date: c.checkup_date, notes: c.notes,
      items: subItems, is_completed: c.is_completed === 1,
    }
  })
  const all = [...standard, ...custom]
  all.sort((a, b) => compareCheckupItems(a, b, !!lmp))
  return all
})

const currentCheckupId = computed(() => {
  const week = currentWeek.value
  for (const item of schedule.value) {
    if (week >= item.week_start && week <= item.week_end) return item.id
  }
  return ''
})

const currentCheckup = computed(() => {
  if (!currentCheckupId.value) return null
  return schedule.value.find((s: any) => s.id === currentCheckupId.value) || null
})

const completedCount = computed(() => mergedList.value.filter(s => s.is_completed).length)
const totalCount = computed(() => mergedList.value.length)
const progressPercent = computed(() => totalCount.value === 0 ? 0 : Math.round((completedCount.value / totalCount.value) * 100))

const nextCheckup = computed(() => {
  const week = currentWeek.value
  const upcoming = mergedList.value.filter(s => !s.is_completed && ((s.week_start ?? 999) >= week))
  if (upcoming.length > 0) return upcoming[0]
  return mergedList.value.find(s => !s.is_completed) || null
})

/** 摘要卡片的底色跟着孕期阶段走，但只取全局的「浅色底」token（--bg-tint-*）。
 *  原来用的是 --stage-*-bg（橙 #fff5e8 / 蓝 #e8f5fc / 粉 #fde7ed），
 *  三块饱和底色随孕期整块变，是全页最扎眼、也最"换一页换一个色"的一处；
 *  而且 --stage-*-bg 没有深色适配。现在色相只作很弱的提示，
 *  主体仍是中性卡 + 品牌粉进度条。（深色模式若接上，--bg-tint-* 会自动跟随） */
const summaryStyle = computed(() => {
  const stage = pregnancyStore.gestationalAge?.trimester || 'early'
  const tintMap: Record<string, string> = {
    early: 'var(--bg-tint-cream)',
    mid: 'var(--bg-tint-blue)',
    late: 'var(--bg-tint-pink)',
  }
  const tint = tintMap[stage] || (stage === '孕中期' ? tintMap.mid : stage === '孕晚期' ? tintMap.late : tintMap.early)
  return { background: `linear-gradient(120deg, var(--bg-tint-pink), ${tint})` }
})

// ========== 工具函数 ==========
/** 缩略图用「不带下载参数」的直链：图片默认 inline；PDF 的预览另走 ?preview=1 */
function getReportUrl(reportId: string) { return checkupApi.getReportFileUrl(reportId) }

/**
 * 🔴 不能写死 `r.file_type === 'image'`：库里 file_type 一直存的是**扩展名**（jpg/pdf…），
 *    那个判定恒为假 —— 历史上所有图片报告都只显示文件名，一张缩略图都不出。
 * 新版后端列表会返回归一字段 is_image / is_pdf；连到旧版后端时按文件名 / file_type / mime 兜底。
 */
function isImageReport(r: ReportItem): boolean {
  if (typeof r.is_image === 'boolean') return r.is_image
  if (isPdfReport(r)) return false
  return /\.(jpe?g|png|webp|gif|bmp|heic|heif|avif|tiff?)$/i.test(r.filename || '')
    || /^(jpe?g|png|webp|gif|bmp|heic|heif|avif|tiff?|image)$/i.test(r.file_type || '')
    || /^image\//i.test(r.mime_type || '')
}

function isPdfReport(r: ReportItem): boolean {
  if (typeof r.is_pdf === 'boolean') return r.is_pdf
  return /\.pdf$/i.test(r.filename || '')
    || String(r.file_type || '').toLowerCase() === 'pdf'
    || /pdf/i.test(r.mime_type || '')
}

// 预览弹窗：关闭时清掉 src，避免 iframe 在后台继续持有 PDF 流
const showReportPreview = ref(false)
const previewReport = ref<ReportItem | null>(null)
const previewUrl = computed(() => previewReport.value ? checkupApi.getReportPreviewUrl(previewReport.value.id) : '')
const previewDownloadUrl = computed(() => previewReport.value ? checkupApi.getReportDownloadUrl(previewReport.value.id) : '')
// 记录单 OCR（2026-12-23）：预览弹窗里点「识别文字」的状态（结果服务端缓存，打开时从行上带出来）
const ocrLoading = ref(false)
const ocrText = ref('')
const ocrError = ref('')
// OCR 结构化结果 → 用户确认 → 写入日常记录（2026-12-25）
const ocrFields = ref<OcrFieldItem[]>([])
const ocrSuggestedDate = ref('')
const showOcrRecordDialog = ref(false)
const ocrFieldDrafts = ref<OcrFieldDraft[]>([])
const ocrRecordDate = ref('')
const ocrRecordSaving = ref(false)
/** 与后端 services/ocr-fields.js 的量程一致：只做前端预检，最终仍以后端写入口校验为准 */
const OCR_NUM_RANGES: Record<string, [number, number]> = {
  gestational_sac: [1, 120], fetal_heart_rate: [60, 220], weight: [25, 250],
  blood_pressure_systolic: [60, 250], blood_pressure_diastolic: [30, 160],
  fundal_height: [5, 60], abdominal_girth: [40, 200], cervical_length: [5, 80],
  amniotic_fluid_index: [1, 50], umbilical_sd: [0.5, 10], fetal_weight_est: [50, 6000],
  hemoglobin: [30, 250], hba1c: [2, 20], blood_glucose_fasting: [2, 30],
  blood_glucose_1h: [2, 30], blood_glucose_2h: [2, 30], tsh: [0.005, 100],
  ferritin: [1, 2000], vitamin_d: [1, 150], bile_acid: [0, 200], uric_acid: [30, 1500],
  hcg_value: [0.1, 1000000], progesterone: [0.1, 300], estradiol: [1, 20000], lh: [0.01, 200],
}
watch(showReportPreview, (open) => {
  if (!open) {
    previewReport.value = null
    ocrLoading.value = false
    ocrText.value = ''
    ocrError.value = ''
    ocrFields.value = []
    ocrSuggestedDate.value = ''
    showOcrRecordDialog.value = false
    ocrFieldDrafts.value = []
    ocrRecordSaving.value = false
  }
})

/** 计算距离预计日期还有多少天 */
function daysUntilExpected(dateStr: string): number {
  return dayjs(dateStr).diff(dayjs().startOf('day'), 'day')
}

function getItemReports(item: MergedItem) { return reportMap.value[item._key] || [] }
function getItemReportCount(item: MergedItem) { return getItemReports(item).length }
function getCheckupTypeKey(item: MergedItem): string { return item._type === 'custom' ? 'custom' : 'standard' }
function formatSize(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}
function getCategory(item: MergedItem): string {
  const key = item._key
  if (!(key in activeCategory.value)) activeCategory.value[key] = '_all_'
  return activeCategory.value[key] === '_all_' ? '其他' : activeCategory.value[key]
}
function filteredReports(item: MergedItem): ReportItem[] {
  const reports = getItemReports(item) || []
  const cat = activeCategory.value[item._key]
  if (!cat || cat === '_all_') return reports
  return reports.filter(r => r.report_category === cat)
}
function getCategoryCount(item: MergedItem, catValue: string): number {
  if (catValue === '_all_') return getItemReports(item).length
  return getItemReports(item).filter(r => r.report_category === catValue).length
}
function getCurrentCatLabel(item: MergedItem): string {
  const cat = activeCategory.value[item._key] || '全部'
  return allCategories.find(c => c.value === cat)?.label || cat
}

function autoCategory(itemName: string): string {
  if (/B超|彩超|超声|NT|排畸|羊水指数|羊水最大深度|羊水量|AFI|胎盘位置|胎盘成熟度|脐动脉|S\/D|脐血流|脐带|生物物理|BPP|宫颈长度/i.test(itemName)) return 'b超'
  if (/血常规|血型|溶血|肝功|肾功|乙肝|丙肝|甲肝|戊肝|HCV|梅毒|HIV|唐氏|唐筛|DNA|糖耐|OGTT|凝血|GBS|链球菌|甲状腺|TPOAb|TgAb|铁蛋白|铁代谢|血清铁|叶酸|维生素|胆汁酸|电解质|D-二聚体|纤维蛋白|CRP|降钙素原|PCT|血沉|同型半胱氨酸|血脂|HCG|孕酮|地贫|地中海贫血|子痫|TORCH|弓形虫|风疹|巨细胞|单纯疱疹/i.test(itemName)) return '血检'
  if (/尿常规|尿蛋白|尿沉渣|尿培养|尿酮|尿糖|24小时尿/i.test(itemName)) return '尿检'
  if (/血压|体重|宫高|腹围/i.test(itemName)) return '血压'
  if (/血糖|糖化血红蛋白|HbA1c|胰岛素|C肽/i.test(itemName)) return '血糖'
  if (/胎心|胎监|OCT|CST|催产素|缩宫素/i.test(itemName)) return '胎心'
  return '其他'
}
function autoCategoryLabel(itemName: string): string {
  const map: Record<string, string> = { 'b超': 'B超', '血检': '血检', '尿检': '尿检', '血压': '血压/体重', '血糖': '血糖', '胎心': '胎心', '其他': '其他' }
  return map[autoCategory(itemName)] || '其他'
}

function subItemKey(item: MergedItem, subItem: string | CheckupSubItem): string { return `${item._key}::${subItemName(item, subItem)}` }
function isSubItemCollapsed(item: MergedItem, subItem: string | CheckupSubItem): boolean { return !!collapsedItems.value[subItemKey(item, subItem)] }
function toggleSubItemCollapse(item: MergedItem, subItem: string | CheckupSubItem) {
  const key = subItemKey(item, subItem); collapsedItems.value[key] = !collapsedItems.value[key]
}
function togglePrepCollapse(itemId: string) {
  prepCollapsed.value[itemId] = prepCollapsed.value[itemId] === false
}
function toggleSubItemsCollapse(item: MergedItem) {
  subItemsCollapsed.value[item._key] = subItemsCollapsed.value[item._key] === false
}

// 子项辅助函数（兼容 string | CheckupSubItem 两种格式）
function subItemName(item: MergedItem, subItem: string | CheckupSubItem): string {
  return typeof subItem === 'string' ? subItem : subItem.name
}
function isSubItemRequired(item: MergedItem, subItem: string | CheckupSubItem): boolean {
  if (typeof subItem !== 'string') return subItem.required
  // 自定义子项默认为必检
  return true
}
function getSubItemReports(item: MergedItem, subItem: string): ReportItem[] { return getItemReports(item).filter(r => r.sub_item === subItem) }
function getSubItemReportCount(item: MergedItem, subItem: string): number { return getSubItemReports(item, subItem).length }
// 「其他报告」兜底：凡是没有 sub_item、或 sub_item 未匹配上本条目【当前任何子项名】的报告，都收进来。
// 目的：排期按国标校正时删/改过子项名（cs_005 删 GBS、cs_007/cs_008 删 NST、cs_009 GBS 改名），
// 老报告若只按旧名匹配会既不在子项行、也不在兜底行，界面上彻底失去入口。这里保证它一定可见、可点开、可删。
function getUncategorizedReports(item: MergedItem): ReportItem[] {
  const currentNames = new Set((item.items || []).map((si: any) => subItemName(item, si)))
  return getItemReports(item).filter(r => !r.sub_item || !currentNames.has(r.sub_item))
}

// ========== 操作函数 ==========
/** 上传在途 key：同一卡片的不同子项各算一条 */
function uploadBusyKey(item: MergedItem, subItem?: string): string {
  return subItem ? `${item._key}::upload::${subItem}` : `${item._key}::upload`
}

/** 按钮文案：空闲显示 idle 文案，在途显示「上传中 2/3」——用户点完立刻有反馈 */
function uploadBtnText(item: MergedItem, subItem?: string, idle = '上传'): string {
  const key = uploadBusyKey(item, subItem)
  if (!uploadingKeys.value[key]) return idle
  const p = uploadProgressLabel.value[key]
  return p ? `上传中 ${p}` : '上传中…'
}

/**
 * 报告上传的唯一入口（2026-12-11 二修，本地上传 / 子项上传共用）。
 *
 * 为什么改成多文件串行：
 *   · 手机相册/文件选择器本来就能一次勾多张，界面却只读 `files[0]`
 *     ⇒ 选 3 张只进 1 张，且没有任何提示（用户反馈的「加了图片，名字还对不上」）；
 *   · 逐张**串行**而不是并发：NAS 是 ARM、上传同时落盘+缩略图，并发几张大图容易超时；
 *     串行还能把「第 2/3 个」说清楚；
 *   · 一张失败不拦其余，失败逐条列文件名与原因 —— 不要用一句"上传失败"糊过去。
 */
async function uploadReportsSerial(files: File[], item: MergedItem, category: string, subItem?: string) {
  if (!files.length) return
  const key = uploadBusyKey(item, subItem)
  uploadingKeys.value[key] = true
  const failed: string[] = []
  let done = 0
  try {
    for (let i = 0; i < files.length; i += 1) {
      if (files.length > 1) uploadProgressLabel.value[key] = `${i + 1}/${files.length}`
      try {
        // 子项上传一定带 sub_item（报告按子项名归档，缺了就会掉进「其他报告」兜底行）
        await checkupApi.uploadReport(item.id, files[i], getCheckupTypeKey(item), category, subItem)
        done += 1
      } catch (e: any) {
        failed.push(`${files[i].name}（${e?.message || '未知原因'}）`)
      }
    }
  } finally {
    uploadingKeys.value[key] = false
    uploadProgressLabel.value[key] = ''
    await loadReportsForItem(item)
  }
  if (failed.length) message.error(`有 ${failed.length} 份没传上去：${failed.join('；')}`)
  if (done > 0) message.success(files.length > 1 ? `${done} 份报告上传成功` : '上传成功')
}

async function handleSubItemUpload(e: Event, item: MergedItem, subItem: string) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files || [])
  // 先清空 input：同一批文件再选一次也能触发 change（否则第二次选同名文件没反应）
  target.value = ''
  await uploadReportsSerial(files, item, autoCategory(subItem), subItem)
}

async function handleSubItemNasSelect(item: MergedItem, subItem: string) {
  if (isWebSession.value) return // 家庭 Web 会话：NAS 浏览/按路径导入服务端 403，入口与程序化调用均禁用
  nasTargetItem.value = item; nasTargetSubItem.value = subItem; showNasBrowser.value = true; await navigateNas('/')
}

const pendingDates = ref<Record<string, boolean>>({})
async function onDateChange(item: MergedItem, input: HTMLInputElement) {
  const previous = scheduleDates.value[item.id] || ''
  const dateStr = input.value
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid || !isValidDateStr(dateStr) || pendingDates.value[item._key]) {
    input.value = previous
    if (!dateStr && previous) message.warning('计划日不能直接清空，请选择新的日期')
    return
  }
  const pending = pendingDates.value
  pending[item._key] = true
  try {
    const res: any = await checkupApi.setScheduleDate(pid, item.id, dateStr)
    if (pending !== pendingDates.value || pid !== pregnancyStore.currentPregnancy?.id) return
    if (res?.code !== 0) throw new Error('保存未确认')
    planDateRevision++
    scheduleDates.value[item.id] = dateStr
  } catch {
    if (pending !== pendingDates.value) return
    input.value = previous
    message.error('计划日未能保存，已恢复原日期')
  } finally { delete pending[item._key] }
}

const visitsWithResults = computed(() => mergedList.value.filter(hasResultOf).sort((a, b) =>
  (cachedResultOf(b)?.checkup_date || '').localeCompare(cachedResultOf(a)?.checkup_date || ''),
))
const visitFilters = computed(() => [
  { key: 'all', label: '全部', count: totalCount.value },
  { key: 'pending', label: '待完成', count: totalCount.value - completedCount.value },
  { key: 'done', label: '已完成', count: completedCount.value },
  { key: 'results', label: '有结果', count: summaryError.value || loading.value ? '—' : visitsWithResults.value.length },
] as const)
const visibleVisits = computed(() => {
  if (visitFilter.value === 'results') return visitsWithResults.value
  if (visitFilter.value === 'all') return mergedList.value
  return mergedList.value.filter(item => !!item.is_completed === (visitFilter.value === 'done'))
})
async function jumpToVisit(key: string) {
  if (visitFilter.value === 'results' || !visibleVisits.value.some(item => item._key === key)) visitFilter.value = 'all'
  await nextTick()
  const card = document.getElementById(`visit-${key}`)
  card?.focus({ preventScroll: true })
  card?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

async function markComplete(item: MergedItem) {
  if (!pregnancyStore.currentPregnancy) { message.warning('请先设置孕期信息'); return }
  if (pendingComplete.value[item._key]) return   // 在途，忽略连点
  const pid = pregnancyStore.currentPregnancy.id

  // ① 先做本地「乐观更新」：卡片立刻变绿，不等网络。
  //    ⚠️ 原实现把状态更新写在 await 之后 —— 手机端一次请求 1~3 秒，点完界面毫无变化、
  //    按钮也不 loading，用户以为没点上就去点下一条；等第一条响应回来才变绿 ⇒
  //    「点下一条，上一条才显示完成」。改动日期 2026-09-26（复现脚本 repro_checkup_complete.js）。
  const prevCompleted = item.is_completed
  const prevCompletedAt: any = item._type === 'standard' ? (item.completed_at ?? null) : null
  const todayStr = dayjs().format('YYYY-MM-DD')
  if (item._type === 'custom') {
    const c = customCheckups.value.find(c => c.id === item.id); if (c) c.is_completed = 1
  } else {
    const s: any = schedule.value.find(s => s.id === item.id)
    // 乐观补上完成日期只为了界面能立刻显示「已完成 · 实际 今天」，后端返回后以真实值为准
    if (s) { s.is_completed = true; if (!s.completed_at) s.completed_at = todayStr }
  }
  // ⚠️ 这里【不】再往 scheduleDates 里垫今天（2026-12-10 修 F3）：
  //    schedule_dates 表示「计划/约定哪天去」，把完成日垫进去会让「计划」一栏凭空多出今天，
  //    也让老数据里一个手工填的计划日看起来像"完成日期"。完成日期只由完成记录给出。

  dataSeq++   // 本轮乐观改动作数：让任何在途的旧 loadAll 结果作废
  pendingComplete.value[item._key] = true
  try {
    if (item._type === 'custom') {
      await checkupApi.markCustomComplete(item.id)
    } else {
      await markCheckupCompleted(item.id, pid)
    }
    message.success('已标记完成')
    // 后台同步后端状态（不阻塞 UI 更新）
    loadAll().catch(() => {})
  } catch (e: any) {
    // ② 失败必须回滚本地乐观状态，界面绝不停在"假已完成"
    if (item._type === 'custom') {
      const c = customCheckups.value.find(c => c.id === item.id); if (c) c.is_completed = prevCompleted ? 1 : 0
    } else {
      const s: any = schedule.value.find(s => s.id === item.id)
      if (s) { s.is_completed = !!prevCompleted; s.completed_at = prevCompletedAt }
    }
    message.error(e?.message || '操作失败，请重试')
  } finally {
    delete pendingComplete.value[item._key]
  }
}

/** 取消完成 —— 给「标记完成」误按兜底。
 *  只回退【本应用「标记完成」自己产生的那条完成记录】；用户手填的「完成日期」后端不会删，
 *  这里也就不动本地 scheduleDates（只有后端明确回报 date_cleared 时才删）。 */
async function cancelComplete(item: MergedItem) {
  if (!pregnancyStore.currentPregnancy) { message.warning('请先设置孕期信息'); return }
  if (pendingComplete.value[item._key]) return
  const pid = pregnancyStore.currentPregnancy.id

  // 本地快照，用于「后端说不是本页标记的」或请求失败时回滚
  const prevCompleted = item.is_completed
  const prevCompletedAt: any = item._type === 'standard' ? (item.completed_at ?? null) : null
  const prevDate = scheduleDates.value[item.id]

  const applyLocal = (done: boolean) => {
    if (item._type === 'custom') {
      const c = customCheckups.value.find(c => c.id === item.id); if (c) c.is_completed = done ? 1 : 0
    } else {
      const s: any = schedule.value.find(s => s.id === item.id)
      if (s) { s.is_completed = done; if (!done) s.completed_at = null }
    }
  }
  const restoreCompletedAt = () => {
    const s: any = schedule.value.find(s => s.id === item.id)
    if (s && prevCompletedAt) s.completed_at = prevCompletedAt
  }

  // 乐观更新：先本地取消，避免手机端等网络（与 markComplete 同理）
  applyLocal(false)
  dataSeq++   // 本轮乐观改动作数：让任何在途的旧 loadAll 结果作废
  pendingComplete.value[item._key] = true
  try {
    if (item._type === 'custom') {
      await checkupApi.unmarkCustomComplete(item.id)
    } else {
      const res: any = await unmarkCheckupCompleted(item.id, pid)
      // 没有找到"标记完成"写下的那条记录 ⇒ 这条完成状态来自别处（如用户自己添加的产检记录），
      // 不在本页悄悄改用户数据：回滚本地状态并如实告知。
      if (res && res.data && res.data.changed === 0) {
        applyLocal(!!prevCompleted)
        restoreCompletedAt()
        message.warning('这条完成记录不是在本页标记的，无法在这里取消')
        return
      }
      // 只有后端明确回报清掉了自动写入的日期，才删本地日期缓存；用户手填的日期保留
      const cleared = res && res.data ? res.data.date_cleared : null
      if (cleared) delete scheduleDates.value[item.id]
      // ⚠️ 后端撤销了本页的标记，但如果用户自己填写的产检记录仍命中该孕周，
      // 显示口径下这项**依然算完成**。此时本地状态不要置成未完成 —— 否则 loadAll()
      // 拉回来又变绿，用户看到的就是「提示已取消、状态没变」的自相矛盾。
      // 如实保持完成态，并告诉用户真实原因。
      if (res && res.data && res.data.still_completed) {
        applyLocal(true)
        restoreCompletedAt()
        message.info('已撤销本页的标记；不过你在该孕周还有自己填写的产检记录，所以仍显示为已完成')
        return
      }
    }
    message.success('已取消完成')
    loadAll().catch(() => {})
  } catch (e: any) {
    applyLocal(!!prevCompleted)
    restoreCompletedAt()
    if (prevDate) scheduleDates.value[item.id] = prevDate
    else delete scheduleDates.value[item.id]
    message.error(e?.message || '操作失败，请重试')
  } finally {
    delete pendingComplete.value[item._key]
  }
}

function togglePresetItem(item: string) {
  const idx = customForm.value.items.indexOf(item)
  if (idx >= 0) {
    customForm.value.items.splice(idx, 1)
    customItemKeys.removeAt(idx)
  } else {
    customForm.value.items.push(item)
    customItemKeys.push()
  }
}

async function handleAddCustom() {
  const name = (customForm.value.name || '').trim()
  if (!pregnancyStore.currentPregnancy || !name) { message.warning('请输入检查名称'); return }
  if (!customForm.value.checkup_date) { message.warning('请选择计划日期'); return }
  savingCustom.value = true
  try {
    const filteredItems = customForm.value.items.filter(i => i.trim())
    await checkupApi.createCustom({
      pregnancy_id: pregnancyStore.currentPregnancy.id,
      name,
      items: filteredItems.length ? filteredItems : undefined,
      checkup_date: customForm.value.checkup_date,
      notes: customForm.value.notes || undefined,
    })
    message.success('添加成功'); showAddDialog.value = false
    customForm.value = { name: '', items: [], checkup_date: '', notes: '' }
    customItemKeys.reset(0)
    if (visitFilter.value === 'results' || visitFilter.value === 'done') visitFilter.value = 'all'
    await loadAll()
  } catch (e: any) {
    console.error('[handleAddCustom] error:', e)
    message.error(e.message || '添加失败，请重试')
  } finally { savingCustom.value = false }
}

function confirmDeleteCustom(item: MergedItem) {
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid || item._type !== 'custom') return
  dialog.warning({
    title: '删除自定义产检？',
    content: `将删除「${item.name}」及关联的检查结果，无法恢复。`,
    positiveText: '确认删除', negativeText: '取消',
    onPositiveClick: () => {
      if (pid === pregnancyStore.currentPregnancy?.id) return deleteCustom(item.id)
    },
  })
}
async function deleteCustom(id: string) {
  try { await checkupApi.deleteCustom(id); message.success('已删除'); await loadAll() } catch { message.error('删除失败') }
}

async function handleReportUpload(e: Event, item: MergedItem) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files || [])
  target.value = ''
  await uploadReportsSerial(files, item, getCategory(item))
}

/**
 * 孕期纪念册 / 原始文件包共用「先 ?check=1 预检、再隐藏 <a> 直链」路径。
 * 服务端 Content-Disposition: attachment 是各端（含手机 WebView）都认的标准下载方式，
 * 不用 fetch + Blob（手机端常见「点了没反应」）。⚠️ 直链必须带网关前缀，否则 401。
 *
 * 🔴 两个接口的体积上限**故意不同**：纪念册要把所有 PDF 原件读进内存拼接（300MB），
 *    原始文件包是流式打包（1GB）。所以超限提示必须按接口分别给 —— 纪念册超限时
 *    指向「下载原始文件」是**能走通**的，反过来则不能。
 */
async function exportViaCheck(
  check: () => Promise<any>,
  url: string,
  label: string,
  loading: { value: boolean },
  overLimitHint: string,
) {
  if (loading.value) return
  loading.value = true
  try {
    const res: any = await check()
    if (!res || res.code !== 0) {
      message.warning(res?.message || `${label}暂不可用`)
      return
    }
    const d = res.data || {}
    const count = Number(d.count || 0)
    if (!count) {
      message.warning('还没有检查单或产检照片，先去产检卡片里上传几份')
      return
    }
    // 🔴 超限后端会返回 code=1001 的 JSON，直链会把它存成 .pdf/.zip —— 必须提前拦
    if (d.over_limit) {
      message.warning(overLimitHint)
      return
    }
    // 🔴 ZIP 预检会报 readable：一个原文件都读不到时后端同样返回 code=1001 的 JSON，
    //    隐藏直链会把它存成 .zip（E 段真后端验过）。纪念册预检没有这个字段，不受影响。
    if (d.readable === 0) {
      message.warning('所有原文件都不在允许目录或已丢失，应用里的记录仍在；请先在应用内核对文件位置')
      return
    }
    const a = document.createElement('a')
    a.href = url
    a.rel = 'noopener'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    const chapterHint = Array.isArray(d.chapters) && d.chapters.length
      ? `，按 ${d.chapters.map((c: any) => c.name).join(' / ')} 分章` : ''
    const missingHint = d.missing ? `，${d.missing} 份原文件已缺失（记录仍在应用里）` : ''
    message.success(`已开始生成${label}（共 ${count} 份${chapterHint}${missingHint}），文件较多时需要等一会儿`)
  } catch (e: any) {
    message.error(`${label}失败：` + (e?.message || '未知原因'))
  } finally {
    loading.value = false
  }
}

function handleExportKeepsake() {
  return exportViaCheck(
    exportApi.checkupKeepsakePdfCheck,
    `${getApiBase()}/export/checkup-keepsake-pdf`,
    '孕期纪念册', exportingKeepsake,
    '文件总量超过纪念册单次生成上限，请点「下载原始文件」把原图原 PDF 取回本地（记录仍在应用里）',
  )
}
function handleExportOriginals() {
  return exportViaCheck(
    exportApi.checkupReportsZipCheck,
    `${getApiBase()}/export/checkup-reports-zip`,
    '原始文件包', exportingOriginals,
    '原始文件合计体积超过单次打包上限，请先清理不再需要的大文件后再试',
  )
}
/**
 * 按孕周分册：一周一本完整小合集、每 4 孕周一个文件夹，服务端不合并整本。
 * 照片/报告很多时逐册生成会慢一些，提示里如实说明，别让用户以为点了没反应。
 */
function handleExportWeekly() {
  return exportViaCheck(
    exportApi.checkupWeeklyZipCheck,
    `${getApiBase()}/export/checkup-weekly-zip`,
    '按孕周分册', exportingWeekly,
    '检查单合计体积超过单次打包上限，请点「下载原始文件」分批取回本地',
  )
}

/** 点缩略图 → 应用内预览；「下载原件」才走 ?download=1。 */
function openReport(report: ReportItem) {
  previewReport.value = report
  ocrText.value = report.ocr_text || ''
  ocrFields.value = Array.isArray(report.ocr_fields) ? report.ocr_fields : []
  ocrSuggestedDate.value = report.ocr_record_date || ''
  // 上次在 NAS 上识别失败过（格式不支持/超时/坏图）：打开就把上回的结果说清楚，别让用户以为没点过
  ocrError.value = !report.ocr_text && report.ocr_status === 'failed' ? '上次识别没有成功，可点「识别文字」重试' : ''
  ocrLoading.value = false
  showReportPreview.value = true
}

/**
 * 记录单 OCR（2026-12-23）：NAS 本地识别，不上云。
 * 已有结果点「重新识别」会带 force=1 重跑；2 核 NAS 首识别 10–60 秒，
 * 期间按钮 loading 且不可重复点（后端也有 in-flight 合并兜底）。
 */
async function recognizePreviewReport() {
  const report = previewReport.value
  if (!report || ocrLoading.value) return
  ocrLoading.value = true
  ocrError.value = ''
  // 请求可能跑 10–60 秒：期间用户可能关掉弹窗，或点开了另一份报告。
  // 回来时只有「还停在同一份报告上」才动界面状态（否则旧结果会串到新报告上、
  // 或把新报告正在 loading 的按钮提前关掉）；列表行对象上的缓存始终回填。
  const isActive = () => !!previewReport.value && previewReport.value.id === report.id
  try {
    const force = !!ocrText.value
    const res: any = await checkupApi.ocrReport(report.id, force)
    if (res && res.code === 0 && res.data) {
      const text = res.data.text || ''
      const fields: OcrFieldItem[] = Array.isArray(res.data.fields) ? res.data.fields : []
      const suggestedDate = res.data.record_date || ''
      // 同步回列表行：下次再点开这份报告不用再等；结构化字段也一并缓存到行对象
      report.ocr_text = text
      report.ocr_status = 'done'
      report.ocr_fields = fields
      report.ocr_record_date = suggestedDate
      if (!isActive()) {
        if (text) message.success('识别完成')
        return
      }
      ocrText.value = text
      ocrFields.value = fields
      ocrSuggestedDate.value = suggestedDate
      const emptyMsg = isPdfReport(report)
        ? '这份 PDF 没有可识别的文字，可截图放大后上传'
        : '没有识别到文字，请换一张更清晰的图片'
      ocrError.value = text ? '' : (res.data.engine === 'pdf-ocr' || res.data.engine === 'pdf-hybrid'
        ? '这份 PDF 是扫描件，没有识别出文字，可截图放大后上传'
        : emptyMsg)
      if (text) message.success(fields.length ? `识别完成，已找到 ${fields.length} 项可写入记录` : '识别完成')
      else message.info(ocrError.value)
    }
  } catch (e: any) {
    if (isActive()) {
      const timedOut = e?.code === 'ECONNABORTED' || /timeout/i.test(String(e?.message || ''))
      ocrError.value = timedOut
        ? '识别超时，请稍后重试；PDF 扫描件页数多时可拆页或截图后上传'
        : (e?.message || '识别失败')
      message.error(ocrError.value)
    }
  } finally {
    if (isActive()) ocrLoading.value = false
  }
}

async function copyOcrText() {
  if (!ocrText.value) return
  const text = ocrText.value
  let ok = false
  // NAS 常见访问方式是局域网 http://（非安全上下文）—— 那里 navigator.clipboard 不存在，
  // 只走 Clipboard API 会百分百失败；退回隐藏 textarea + execCommand('copy') 的老办法。
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text)
      ok = true
    }
  } catch (e) { ok = false }
  if (!ok) {
    try {
      const ta = document.createElement('textarea')
      ta.value = text
      ta.setAttribute('readonly', '')
      ta.style.position = 'fixed'
      ta.style.top = '-9999px'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      ta.setSelectionRange(0, text.length)
      ok = document.execCommand('copy')
      document.body.removeChild(ta)
    } catch (e) { ok = false }
  }
  if (ok) message.success('已复制识别文字')
  else message.warning('复制失败，请长按/手动选择文字复制')
}

/**
 * 删除入口只剩预览弹窗这一个（2026-12-11）。
 * 旧的缩略图右上角「×」在手机上既是隐形按钮、又没有二次确认 —— 用户反馈点开图片
 * 就被删掉过。现在改成：明确按钮 + 二次确认 + 删完刷新整页报告。
 */
/**
 * 打开「确认添加到日常记录」弹窗：默认全选，日期优先用报告单上的检查/检验日期，
 * 没有日期就用今天，用户都可以改。确认前可逐项取消勾选或修正识别错的数字。
 */
function openOcrRecordDialog() {
  if (!pregnancyStore.currentPregnancy) { message.warning('请先设置孕期信息'); return }
  if (!ocrFields.value.length) { message.info('没有识别到可写入记录的项目'); return }
  ocrRecordDate.value = ocrSuggestedDate.value && isValidDateStr(ocrSuggestedDate.value)
    ? ocrSuggestedDate.value
    : dayjs().format('YYYY-MM-DD')
  ocrFieldDrafts.value = ocrFields.value.map((f) => ({
    ...f,
    checked: true,
    valueText: String(f.value ?? ''),
  }))
  showOcrRecordDialog.value = true
}

function ocrSacMeanHint(valueText: string): string {
  const dims = parseSacSize(valueText)
  const mean = sacMeanFromDims(dims[0], dims[1], dims[2])
  return mean == null ? '格式应为 2～3 个 0～120 的数值，如 14×13×10' : `平均直径 ${mean} mm（自动计算）`
}

async function saveOcrFieldsToRecords() {
  const preg = pregnancyStore.currentPregnancy
  if (!preg) { message.warning('请先设置孕期信息'); return }
  if (ocrRecordSaving.value) return
  const date = String(ocrRecordDate.value || '').trim()
  if (!isValidDateStr(date)) { message.warning('请选择一个有效的记录日期'); return }
  const selected = ocrFieldDrafts.value.filter((i) => i.checked)
  if (!selected.length) { message.warning('请至少勾选一项要添加到记录的内容'); return }
  const payload: Record<string, any> = { pregnancy_id: preg.id, record_date: date }
  for (const item of selected) {
    const rawText = String(item.valueText ?? '').trim()
    if (item.kind === 'sac') {
      const dims = parseSacSize(rawText)
      const size = sacSizeFromDims(dims[0], dims[1], dims[2])
      if (!size) {
        message.warning(`${item.label}格式不正确，请填写 2～3 个 0～120 的数值，如 14×13×10`)
        return
      }
      payload.gestational_sac_size = size // 平均直径由后端按三径自动计算，保证两列一致
    } else if (item.kind === 'number') {
      const n = Number(rawText)
      if (!rawText || !Number.isFinite(n)) { message.warning(`${item.label}请输入数字`); return }
      const range = OCR_NUM_RANGES[item.key]
      if (range && (n < range[0] || n > range[1])) {
        message.warning(`${item.label}数值超出合理范围（${range[0]}～${range[1]} ${item.unit}），请对照报告核对`)
        return
      }
      payload[item.key] = n
    } else {
      if (!rawText) { message.warning(`${item.label}不能为空`); return }
      payload[item.key] = rawText
    }
  }
  ocrRecordSaving.value = true
  try {
    const res: any = await dailyRecordApi.upsert(payload)
    if (res && res.code === 0) {
      const count = selected.length
      showOcrRecordDialog.value = false
      message.success(`已添加到 ${date} 的日常记录（${count} 项）`)
    } else {
      message.error((res && res.message) || '添加失败，请稍后重试')
    }
  } catch (e: any) {
    message.error(e?.message || '添加失败，请稍后重试')
  } finally {
    ocrRecordSaving.value = false
  }
}

function confirmDeletePreviewReport() {
  const report = previewReport.value
  if (!report) return
  dialog.warning({
    title: '删除这份检查单？',
    content: `${report.filename}\n删除后无法恢复，需要重新上传原件。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await checkupApi.deleteReport(report.id)
        message.success('已删除')
        showReportPreview.value = false
        previewReport.value = null
        await loadAll()
      } catch {
        message.error('删除失败')
      }
    },
  })
}

const reportErrors = ref<Record<string, boolean>>({})
const reportRequests = new Map<string, number>()
let reportSeq = 0
async function loadReportsForItem(item: MergedItem) {
  const key = item._key
  const seq = ++reportSeq
  reportRequests.set(key, seq)
  try {
    const res: any = await checkupApi.listReports(item.id, getCheckupTypeKey(item))
    if (seq !== reportRequests.get(key)) return
    if (res?.code !== 0 || !Array.isArray(res.data)) throw new Error('报告列表不可用')
    reportMap.value[key] = res.data
    delete reportErrors.value[key]
  } catch {
    if (seq === reportRequests.get(key)) reportErrors.value[key] = true
  }
}

// NAS browser
async function openNasBrowser(item: MergedItem) {
  if (isWebSession.value) return // 同上：Web 会话仅允许本地选择报告上传
  nasTargetItem.value = item; showNasBrowser.value = true; await navigateNas('/')
}

async function navigateNas(path: string) {
  if (isWebSession.value) {
    nasEntries.value = []
    nasError.value = '家庭 Web 访问不支持浏览 NAS，请改用本地上传'
    nasLoading.value = false
    return
  }
  nasLoading.value = true
  nasError.value = ''
  try {
    const res: any = await checkupApi.browseNasFiles(path)
    if (res.code === 0 && res.data) {
      nasCurrentPath.value = res.data.path
      nasParent.value = res.data.parent
      nasEntries.value = res.data.entries || []
    } else {
      // 后端 1001（无权限 / 目录不存在等）以前被静默吞掉，界面停在上一层的列表里；现在直接展示原因并可重试
      nasEntries.value = []
      nasError.value = res?.message || '目录读取失败'
    }
  } catch (e: any) {
    nasEntries.value = []
    nasError.value = '浏览失败：' + (e?.message || '未知原因')
  }
  nasLoading.value = false
}
function nasGoUp() { if (nasParent.value) navigateNas(nasParent.value) }

async function nasSelectFile(entry: NasEntry) {
  if (isWebSession.value) return // 服务端 /reports/from-nas 对 Web 会话 403，不发无意义请求
  if (!nasTargetItem.value || !pregnancyStore.currentPregnancy) return
  try {
    const item = nasTargetItem.value; const subItem = nasTargetSubItem.value || undefined
    const category = subItem ? autoCategory(subItem) : getCategory(item)
    await checkupApi.uploadReportFromNas(item.id, entry.path, getCheckupTypeKey(item), category, subItem)
    message.success('已从NAS添加报告'); showNasBrowser.value = false; nasTargetSubItem.value = null; await loadReportsForItem(item)
  } catch (e: any) { message.error('添加失败：' + (e?.message || '未知原因')) }
}

let planDateRevision = 0
async function loadScheduleDates(seqGuard?: number) {
  if (!pregnancyStore.currentPregnancy) return
  const revision = planDateRevision
  try {
    const res: any = await checkupApi.getScheduleDates(pregnancyStore.currentPregnancy.id)
    if (revision !== planDateRevision) return
    // seqGuard 存在时：只有仍是同一轮刷新才写回，避免「过期刷新」覆盖用户最新操作。
    if (seqGuard !== undefined && seqGuard !== dataSeq) return
    if (res.code !== 0 || !res.data || typeof res.data !== 'object') throw new Error('计划日期不可用')
    scheduleDates.value = res.data
  } catch {
    if (seqGuard === undefined || seqGuard === dataSeq) scheduleError.value = '计划日期读取失败，请重试。'
  }
}

// ========== 核心加载逻辑：默认数据始终可用，后端只补充完成状态 ==========
let activeLoad = 0
let resultRevision = 0
const resultVersions = new Map<string, number>()
async function loadAll() {
  // 记下本轮序号：网络往返期间若用户又做了「标记完成/取消完成」等操作（或触发了更新的刷新），
  // 序号会变，本次结果即视为过期而丢弃 —— 这是「点了没反应 / 状态被刷回去」类问题的根因护栏。
  const mySeq = ++dataSeq
  loading.value = true
  scheduleError.value = ''
  const loadToken = ++activeLoad
  const summaryVersion = resultRevision
  try {
    const pid = pregnancyStore.currentPregnancy?.id

    // 产检时间表：唯一数据源 = 后端 checkup_schedule.json（经 /checkup-schedule 接口下发，含完成状态）。
    // ⚠️ 必须放在 if (pid) 之外：未设置孕期的用户也要能看到完整排期。
    // 后端已允许省略 pregnancy_id（只回排期本体、不带完成状态）。
    try {
      const res: any = await getCheckupSchedule(pid)
      if (res.code === 0 && Array.isArray(res.data)) {
        // 相等才写回；否则本轮结果已过期（期间有更新的操作），丢弃以免覆盖用户最新状态。
        if (mySeq === dataSeq) schedule.value = res.data
      } else {
        if (mySeq === dataSeq) scheduleError.value = '产检安排未能加载，请重试。'
      }
    } catch (e) {
      if (mySeq === dataSeq) scheduleError.value = '产检安排未能加载，请重试。'
      console.warn('获取产检时间表失败:', e)
    }

    if (pid) {
      // 获取自定义产检
      try {
        const res: any = await checkupApi.listCustom(pid)
        if (res.code === 0 && Array.isArray(res.data)) {
          if (mySeq === dataSeq) customCheckups.value = res.data
        } else {
          if (mySeq === dataSeq) scheduleError.value = '部分产检安排未能加载，请重试。'
        }
      } catch (e) {
        if (mySeq === dataSeq) scheduleError.value = '部分产检安排未能加载，请重试。'
        console.warn('获取自定义产检失败:', e)
      }

      await loadScheduleDates(mySeq)
    }

    if (mySeq !== dataSeq) return
    // 附件与结果摘要互不依赖。单项重试和上传后的刷新共享同一序号，旧回包不覆盖新列表。
    const reportsReady = Promise.all(mergedList.value.map(loadReportsForItem))

    // 检查结果摘要（一次批量取回）：刷新页面后卡片也能直接显示「查看 / 修改」与结果摘要，
    // 不用等用户点开弹窗才知道填过结果
    if (pid) {
      try {
        const rr: any = await checkupApi.listResults(pid)
        if (rr && rr.code === 0 && rr.data && rr.data.items && typeof rr.data.items === 'object') {
          const nextCache: Record<string, CheckupResultData> = {}
          for (const [itemId, raw] of Object.entries(rr.data.items as Record<string, any>)) {
            nextCache[`${pid}::${itemId}`] = {
              result_text: String((raw && raw.result_text) || ''),
              checkup_date: (raw && raw.checkup_date) || null,
              labs: [],
              labs_count: Number(raw && raw.labs_count) || 0,
            }
          }
          if (mySeq === dataSeq) {
            // 刷新期间刚保存的条目以保存回包为准，其他条目仍采用本轮批量摘要。
            for (const [key, version] of resultVersions) {
              if (version > summaryVersion && resultCache.value[key]) nextCache[key] = resultCache.value[key]
            }
            resultCache.value = nextCache
            summaryError.value = false
          }
        } else if (mySeq === dataSeq) summaryError.value = true
      } catch (e) {
        if (mySeq === dataSeq) summaryError.value = true
        console.warn('获取检查结果摘要失败:', e)
      }
    }
    await reportsReady
  } finally { if (loadToken === activeLoad) loading.value = false }
}

onMounted(async () => {
  // 档案已在（壳层预取命中，最常见的情形）→ 加载一次就够
  if (pregnancyStore.currentPregnancy?.id) {
    loadAll()
    return
  }
  // 档案还没到：等它到手。
  // ⚠️ 等来之后**不要**在这里再补一次 loadAll()：id 从「无」变「有」会让下面的
  // watch 自动触发，自己再调一次，整套请求（排期 1 个 + 逐项报告 15+ 个）就打了两遍。
  // 只有「拉完仍然没有档案」才需要自己兜底 —— 那种情况 watch 永远不会触发，
  // 而产检排期对尚未建档的用户同样要展示（只是不带完成状态）。
  await pregnancyStore.fetchActivePregnancy().catch(() => { /* 没有档案就保持空，不影响排期展示 */ })
  if (!pregnancyStore.currentPregnancy?.id) loadAll()
})
watch(() => pregnancyStore.currentPregnancy?.id, () => {
  dataSeq++
  showResultModal.value = false
  resetResultDialog()
  resultCache.value = {}
  resultVersions.clear()
  summaryError.value = false
  visitFilter.value = 'all'
  scheduleDates.value = {}
  customCheckups.value = []
  reportRequests.clear()
  reportErrors.value = {}
  pendingDates.value = {}
  reportMap.value = {}
  showReportPreview.value = false
  showAddDialog.value = false
  showNasBrowser.value = false
  schedule.value = []
  loadAll()
})

// ========== 检查结果（2026-12-23 用户反馈 4） ==========
interface ResultLabRow { name: string; value: number | null; unit: string }
interface CheckupResultData { result_text: string; checkup_date: string | null; labs: Array<{ name: string; value: number; unit?: string }>; labs_count?: number }

const resultCache = ref<Record<string, CheckupResultData>>({})
const showResultModal = ref(false)
const resultItem = ref<MergedItem | null>(null)
const resultLoading = ref(false)
const resultLoadError = ref('')
const resultSaving = ref(false)
const resultEditing = ref(false)
const resultBody = ref<HTMLElement | null>(null)
watch(resultEditing, () => { if (resultBody.value) resultBody.value.scrollTop = 0 }, { flush: 'post' })
// 列表摘要只有指标数量，不能用作编辑表单或详情的原始值。
const savedResult = ref<CheckupResultData | null>(null)
let editOnOpen = false
const resultForm = ref<{ date: string; text: string; labs: ResultLabRow[] }>({ date: '', text: '', labs: [] })
/** 数值项每行稳定 key（按行下标当 key 时，删中间一行会让后面输入框的焦点/校验状态错位） */
const resultLabKeys = useStableKeys(0)
let resultSeq = 0

function resultCacheKey(item: MergedItem) {
  return `${pregnancyStore.currentPregnancy?.id || 'none'}::${item.id}`
}
function cachedResultOf(item: MergedItem): CheckupResultData | null {
  return resultCache.value[resultCacheKey(item)] || null
}
function hasResultOf(item: MergedItem) {
  const d = cachedResultOf(item)
  if (!d) return false
  const labCount = (d.labs || []).length || Number(d.labs_count) || 0
  return !!((d.result_text || '').trim() || labCount > 0)
}
function setResultDetails(item: MergedItem, data: CheckupResultData) {
  const key = resultCacheKey(item)
  const details = { ...data, labs_count: data.labs.length }
  resultCache.value[key] = details
  resultVersions.set(key, ++resultRevision)
  savedResult.value = hasResultOf(item) ? details : null
}
function beginResultEdit() {
  const item = resultItem.value
  if (!item || resultSaving.value || resultLoading.value || resultLoadError.value) return
  const data = savedResult.value
  resultForm.value = {
    date: data?.checkup_date || actualDateOf(item) || item.checkup_date || scheduleDates.value[item.id] || dayjs().format('YYYY-MM-DD'),
    text: data?.result_text || '',
    labs: (data?.labs || []).map(l => ({ name: l.name, value: l.value, unit: l.unit || '' })),
  }
  resultLabKeys.reset(resultForm.value.labs.length)
  resultEditing.value = true
}
function cancelResultEdit() {
  if (resultSaving.value) return
  if (savedResult.value) resultEditing.value = false
  else showResultModal.value = false
}
function resetResultDialog() {
  if (showResultModal.value) return
  resultSeq++
  savedResult.value = null
  resultEditing.value = false
  resultSaving.value = false
  resultItem.value = null
  resultLoadError.value = ''
  resultLoading.value = false
  resultForm.value = { date: '', text: '', labs: [] }
  resultLabKeys.reset(0)
}
async function fetchResultFor(item: MergedItem) {
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid) {
    resultLoadError.value = '还没有孕期档案，暂时无法读取检查结果'
    return
  }
  const mySeq = ++resultSeq
  resultLoading.value = true
  resultLoadError.value = ''
  try {
    const res: any = await checkupApi.getResult(item.id, pid)
    if (mySeq !== resultSeq) return
    if (!res || res.code !== 0) {
      resultLoadError.value = (res && res.message) || '读取结果失败，请重试'
      return
    }
    if (!res.data || !Array.isArray(res.data.labs) || typeof res.data.result_text !== 'string'
      || res.data.labs.some((lab: any) => !lab || typeof lab.name !== 'string' || !lab.name.trim() || !Number.isFinite(lab.value))) {
      resultLoadError.value = '结果数据不完整，请重试后再编辑'
      return
    }
    setResultDetails(item, res.data)
    resultLoading.value = false
    if (!savedResult.value || editOnOpen) beginResultEdit()
  } catch (e: any) {
    if (mySeq === resultSeq) resultLoadError.value = e?.message || '读取结果失败，请重试'
  } finally {
    if (mySeq === resultSeq) resultLoading.value = false
  }
}
function openResultDialog(item: MergedItem, edit = false) {
  if (resultSaving.value) return
  savedResult.value = null
  editOnOpen = edit
  resultEditing.value = false
  resultItem.value = item
  resultForm.value = { date: '', text: '', labs: [] }
  resultLabKeys.reset(0)
  showResultModal.value = true
  fetchResultFor(item)
}
function reloadResultDialog() {
  if (resultItem.value) fetchResultFor(resultItem.value)
}
async function addResultLabRow() {
  if (resultForm.value.labs.length < 60) {
    resultForm.value.labs.push({ name: '', value: null, unit: '' })
    resultLabKeys.push()
    await nextTick()
    resultBody.value?.querySelector<HTMLInputElement>('.result-lab-row:last-child input')?.focus()
  }
}
function removeResultLabRow(idx: number) {
  if (idx < 0 || idx >= resultForm.value.labs.length) return
  resultForm.value.labs.splice(idx, 1)
  resultLabKeys.removeAt(idx)
}
async function saveCheckupResult(confirmClear = false) {
  const item = resultItem.value
  if (!item || resultSaving.value || !resultEditing.value) return
  const pid = pregnancyStore.currentPregnancy?.id
  if (!pid) { message.warning('还没有孕期档案'); return }
  // 读取失败 / 读取中一律不许保存：数值项是整组覆盖写，空表单保存会把已存的数值全清掉
  if (resultLoading.value || resultLoadError.value) {
    message.warning('还没读到已保存的结果，请先点重试再保存')
    return
  }
  const date = String(resultForm.value.date || '').trim()
  // 用共享的严格校验：dayjs('2026-02-30').isValid() 会溢位进位成 3 月，放过非法日期
  if (!date || !isValidDateStr(date)) { message.warning('请选择有效的检查日期'); return }
  const labs: Array<{ name: string; value: number; unit: string }> = []
  for (let i = 0; i < resultForm.value.labs.length; i++) {
    const row = resultForm.value.labs[i]
    const name = String(row.name || '').trim()
    const unit = String(row.unit || '').trim()
    if (!name && row.value == null && !unit) continue
    if (!name || row.value == null || !isFinite(Number(row.value))) {
      message.warning(!name ? `第 ${i + 1} 行缺少项目名称` : `「${name}」还没填有效数值`)
      const invalidRow = resultBody.value?.querySelectorAll('.result-lab-row')[i]
      invalidRow?.querySelectorAll('input')[name ? 1 : 0]?.focus()
      return
    }
    labs.push({ name, value: Number(row.value), unit })
  }
  const text = resultForm.value.text.trim()
  const seq = resultSeq
  if (!labs.length && !text && !confirmClear) {
    if (!savedResult.value) { message.warning('请填写检查结论或至少一项数值'); return }
    dialog.warning({
      title: '清空本次检查结果？', content: '现有结论和数值将被清空，已上传的报告不受影响。',
      positiveText: '确认清空', negativeText: '取消',
      onPositiveClick: () => { if (seq === resultSeq && showResultModal.value) return saveCheckupResult(true) },
    })
    return
  }
  resultSaving.value = true
  try {
    const res: any = await checkupApi.saveResult(item.id, {
      pregnancy_id: pid,
      checkup_date: date,
      result_text: text,
      labs,
    })
    if (seq !== resultSeq || pregnancyStore.currentPregnancy?.id !== pid) return
    if (!res || res.code !== 0) {
      message.error((res && res.message) || '保存失败，请重试')
      return
    }
    if (!res.data || !Array.isArray(res.data.labs) || typeof res.data.result_text !== 'string') {
      message.error('未能核对保存结果，请重新打开检查结果确认')
      return
    }
    setResultDetails(item, res.data)
    // 服务端将结果日期同步到自定义项目或已完成记录，不改计划日和完成标记。
    if (res.data.checkup_date && item._type === 'custom') {
      const visit = customCheckups.value.find(v => v.id === item.id)
      if (visit) visit.checkup_date = res.data.checkup_date
    } else if (res.data.checkup_date && res.data.completed) {
      const visit = schedule.value.find(v => v.id === item.id)
      if (visit) visit.completed_at = res.data.checkup_date
    }
    resultEditing.value = false
    if (!savedResult.value) showResultModal.value = false
    message.success(savedResult.value ? '检查结果已保存' : '检查结果已清空')
  } catch (e: any) {
    if (seq === resultSeq) message.error(e?.message || '保存失败，请重试')
  } finally {
    if (seq === resultSeq) resultSaving.value = false
  }
}
</script>

<style scoped>
/* ============================================================================
   产检排期页 · 配色令牌（本页唯一色彩来源）
   ----------------------------------------------------------------------------
   这一页历史上硬写了 60 余种颜色，混了 4 套互不相干的色板（Tailwind slate、
   Material 彩虹、另一套 Material 分类色、Tailwind amber/red），但只用了 21 处
   全局变量 —— 所以看着"杂"，也和 App 其它页面不是一套。

   现在收敛成 5 个角色（与 App.vue 里的 Naive 主题色一一对应，组件与自写样式
   因此自动同色）：

     粉 --ck-accent   可操作 / 选中 / 必检竖条   （= primaryColor #c44680）
     蓝 --ck-info     孕周 / 信息 / 自定义标识   （= infoColor    #4fb6e8）
     绿 --ck-done     已完成                     （= successColor #4ea750）
     琥 --ck-attn     待办 / 提醒 / 本次推荐      （= warningColor #f0a020）
     红 --ck-danger   必检标记 / 逾期 / 删除      （= errorColor   #e64646）

   其余一律走灰阶（--ck-ink-* / --ck-line-* / --ck-surface*）。

   ⚠️ 令牌挂在 :global(:root) 而不是组件根类上：Naive 的 n-modal 会把弹窗内容
      teleport 到 body 之外，挂在组件根上的自定义属性继承不进去（弹窗里有
      「选择检查项目」「从NAS选择」两个界面）。--ck- 前缀保证不与全局 token 冲突。
   ⚠️ 深浅底一律取全局的 --bg-tint-* 与 --text-* / --border-*：深色模式已由
      App.vue 接上 DOM（html.dark + Naive darkTheme），这些变量会被自动覆盖，
      本页不需要再维护第二套深色值。
   ============================================================================ */
:global(:root) {
  /* 表面与线条 */
  --ck-surface: var(--bg-card, #ffffff);
  --ck-surface-2: var(--bg-color-2, #f6f1ee);
  --ck-line: var(--border-color, #efe7ef);
  --ck-line-soft: var(--divider-color, #f1ebf2);
  --ck-line-strong: var(--border-color-strong, #e1d5e3);
  /* 文字三级 */
  --ck-ink: var(--text-color, #1f1730);
  --ck-ink-2: var(--text-secondary, #5c5275);
  --ck-ink-3: var(--text-hint, #6b6480);
  /* 粉：可操作 / 选中 / 必检 */
  --ck-accent: var(--primary-color, #c44680);
  --ck-accent-soft: var(--primary-soft, #e8a0bf);
  --ck-accent-bg: var(--bg-tint-pink, #fff5fa);
  /* 蓝：孕周 / 信息。
     ⚠️ ink 比 fill(--ck-info #4fb6e8) 明显更深：fill 是给图形（描边、圆点）用的，
     用来写字对比度只有 2 出头（原生 #4FC3F7 on #E1F5FE 实测 1.78，严重不达标）。
     #17709b on --ck-info-bg 实测 5.15:1，11px 小字也够。 */
  --ck-info: var(--info-color, #4fb6e8);
  --ck-info-bg: var(--bg-tint-blue, #f4f8ff);
  --ck-info-ink: var(--info-ink);
  --ck-done: var(--success-color);
  --ck-done-bg: var(--bg-tint-mint);
  --ck-done-ink: var(--success-ink);
  --ck-attn: var(--warning-color);
  --ck-attn-bg: var(--bg-tint-cream);
  --ck-attn-line: var(--border-color-strong);
  --ck-attn-ink: var(--warning-ink);
  --ck-danger: var(--error-color);
  --ck-danger-bg: var(--bg-tint-danger);
  --ck-danger-line: var(--border-color-strong);
  --ck-danger-ink: var(--error-ink);
}

.checkup-schedule-view { max-width: 1040px; margin: 0 auto; padding: 18px 18px 32px; container: visits / inline-size; }
.checkup-schedule-view button, .result-dialog button { font-family: inherit; cursor: pointer; }
.checkup-schedule-view :is(button, input, .checkup-card):focus-visible, .result-dialog button:focus-visible {
  outline: 2px solid var(--primary-color); outline-offset: 2px;
}
.summary-section {
  display: flex; align-items: center; flex-wrap: wrap; gap: 12px 28px;
  padding: 20px; margin-bottom: 16px; border-radius: 22px;
  color: var(--ck-ink); border: 1px solid var(--ck-line); box-shadow: var(--shadow-sm);
}
.summary-stats { display: flex; align-items: center; gap: 16px; }
.summary-stats h1 { margin: 0 0 4px; font-size: 22px; font-weight: 750; }
.visit-count { color: var(--ck-ink-2); font-size: 14px; }
.visit-count strong { font-size: 17px; color: var(--rose-ink); }
.visit-ring { width: 80px; aspect-ratio: 1; position: relative; display: grid; place-items: center; }
.visit-ring svg { position: absolute; inset: 0; transform: rotate(-90deg); width: 100%; fill: none; stroke: var(--ck-line); stroke-width: 7; }
.visit-ring circle + circle { stroke: var(--ck-accent); stroke-linecap: round; }
.visit-ring strong { font-size: 20px; font-variant-numeric: tabular-nums; }
.visit-ring small { font-size: 12px; }
.visit-jumps { flex: 1 1 340px; min-width: 0; display: grid; gap: 6px; }
.visit-jump {
  display: grid; grid-template-columns: 24px minmax(0,1fr) 16px; align-items: center; gap: 10px;
  background: var(--ck-surface); color: var(--ck-ink); border: 1px solid var(--ck-line-soft);
  border-radius: 14px; padding: 10px 14px; text-align: left; font-size: 15px; overflow-wrap: anywhere;
}
.visit-jump svg { width: 100%; color: var(--rose-ink); }
.visit-jump small { display: block; font-size: 12px; color: var(--ck-ink-2); margin-bottom: 2px; }
.visit-jump:hover { border-color: var(--ck-accent); }
.jump-week { font-size: 12px; color: var(--ck-ink-2); }
.current-recommend { background: transparent; border-color: transparent; padding-block: 6px; }
.current-recommend svg { color: var(--info-ink); }
.visit-finished { color: var(--success-ink); font-weight: 600; }
.visit-export, .visit-load-error button, .visit-empty button {
  display: inline-flex; align-items: center; gap: 5px; min-height: 44px; padding: 0 10px;
  color: var(--rose-ink); background: transparent; border: none; border-radius: 10px; font-size: 14px;
}
.visit-export svg { width: 18px; }
.visit-export[aria-expanded='true'], .visit-export:hover { background: var(--tint-active); }
.visit-exports { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-bottom: 12px; }
.visit-filters { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); padding: 4px; margin-bottom: 14px; background: var(--ck-surface); border: 1px solid var(--ck-line); border-radius: 16px; }
.visit-filters button { display: flex; align-items: center; flex-wrap: wrap; justify-content: center; gap: 2px 7px; font-size: 14px; color: var(--ck-ink-2); min-height: 44px; background: transparent; border-radius: 12px; border: none; padding: 5px 2px; }
.visit-filters button[aria-pressed='true'] { background: var(--nav-active-bg); color: var(--rose-ink); font-weight: 700; }
.visit-filters button:hover { box-shadow: inset 0 0 0 1px var(--ck-line); }
.visit-filters button span { font-size: 12px; font-variant-numeric: tabular-nums; }
.visit-load-error, .visit-empty { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; justify-content: center; padding: 16px; background: var(--ck-surface); color: var(--ck-ink-2); border-radius: 14px; margin-bottom: 12px; }
.visit-load-error { color: var(--error-ink); background: var(--bg-tint-danger); }

.action-bar { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; row-gap: 8px; }
/* 标题永远不折行：2026-12-09 真机 504px 下「产检列表」被四个按钮挤成「产检列 / 表」两行，
   因为换行只在 ≤480px 的媒体查询里开。现在基础样式就允许整条换行，标题再锁死单行。 */
.action-bar-title { font-size: 16px; font-weight: 700; color: var(--ck-ink); white-space: nowrap; flex: 0 0 auto; }
.action-bar-btns { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-left: auto; }

.checkup-list { display: flex; flex-direction: column; gap: 12px; }

.action-bar-title { margin: 0; }
.action-bar-btns :deep(.n-button), .card-footer :deep(.n-button), .visit-exports :deep(.n-button) { min-height: 40px; border-radius: 11px; }

/* ---------- 卡片 ---------- */
/* 左竖条只表达状态，颜色全部来自令牌：中性=普通 粉=必检 蓝虚线=自定义 绿=已完成。
   加了一圈 1px 描边：原来只靠 box-shadow 分层，深底上阴影几乎看不见。 */
.checkup-card {
  background: var(--ck-surface);
  border-radius: 18px; padding: 18px;
  border: 1px solid var(--ck-line);
  border-left: 4px solid var(--ck-line-strong);
  box-shadow: var(--shadow-sm);
  scroll-margin-block: 12px; min-width: 0; overflow-wrap: anywhere;
}
.checkup-card.is-mandatory { border-left-color: var(--ck-accent); }
.checkup-card.is-custom { border-left-color: var(--ck-info); border-left-style: dashed; }
/* 已完成仍是可回查的检查项目，状态用左侧色条和完成徽标表达，标题保持可读。 */
.checkup-card.is-completed {
  background: linear-gradient(115deg, var(--ck-done-bg), var(--ck-surface) 62%);
  border-left: 4px solid var(--ck-done);
}
.checkup-card.is-current:not(.is-completed) { border-color: var(--ck-attn); }
.card-left, .card-right { min-width: 0; max-width: 100%; }
.card-left .checkup-name { font-size: 17px; order: -1; line-height: 1.5; }
.checkup-card .expected-date-tag { font-size: 12px; margin-left: 0; padding: 4px 9px; }
.checkup-card .date-input-small { min-height: 38px; width: 166px; }
.checkup-card .date-label { font-size: 12px; color: var(--ck-ink-2); }
.checkup-card .preparation-section { background: var(--bg-tint-cream); border-color: var(--ck-line-soft); border-radius: 12px; margin-bottom: 7px; }
.checkup-card .prep-count { background: transparent; }
.checkup-card .preparation-toggle, .checkup-card .sub-items-toggle {
  width: 100%; min-height: 44px; flex-wrap: wrap; text-align: left; border-radius: 11px; font-size: 13px;
}
.checkup-card .preparation-toggle { border: none; background: transparent; }
.checkup-card .preparation-toggle:hover { background: var(--bg-hover); }
.checkup-card .preparation-toggle:focus-visible { outline-offset: -3px; }
.checkup-card .sub-items-title { flex: 1 1 95px; }
.fold-icon { width: 16px; height: 16px; color: var(--ck-ink-2); }
[aria-expanded='true'] .fold-icon { transform: rotate(180deg); }
.checkup-card .card-footer { flex-wrap: wrap; margin-top: 10px; gap: 6px; }
@container visits (min-width: 760px) {
  .checkup-card { display: grid; grid-template-columns: minmax(0,1fr) minmax(0,1.1fr); align-items: start; gap: 10px; }
  .checkup-card > * { grid-column: 1 / -1; min-width: 0; }
  .checkup-card .card-header, .checkup-card .card-footer,
  .checkup-card .preparation-section, .checkup-card .sub-items-section { margin: 0; }
  .checkup-card .preparation-section:has(.preparation-toggle[aria-expanded='false']):has(+ .sub-items-section .sub-items-toggle[aria-expanded='false']) { grid-column: 1; }
  .checkup-card .preparation-section:has(.preparation-toggle[aria-expanded='false']) + .sub-items-section:has(.sub-items-toggle[aria-expanded='false']) { grid-column: 2; }
}

.card-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; flex-wrap: wrap; gap: 8px; }
.card-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.card-right { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.week-badge { background: var(--ck-info-bg); color: var(--ck-info-ink); padding: 2px 10px; border-radius: 12px; font-size: 12px; font-weight: 700; }
/* 完成卡整体已是浅绿底，徽章改用卡片同色才看得见（原来徽章和卡片同色，等于隐形） */
.is-completed .week-badge { background: var(--ck-surface); color: var(--ck-done-ink); }
.checkup-name { font-size: 15px; font-weight: 700; color: var(--ck-ink); }

/* 预计日期标签 —— 与「孕周」徽章同属"时间/信息"，统一用蓝（原来两个蓝不一样） */
.expected-date-tag {
  display: inline-flex; align-items: center; gap: 2px;
  padding: 1px 7px; border-radius: 10px; font-size: 11px;
  background: var(--ck-info-bg); color: var(--ck-info-ink); margin-left: 4px;
  transition: background .25s, color .25s, font-weight .25s;
}
.expected-date-tag.is-urgent { background: var(--ck-attn-bg); color: var(--ck-attn-ink); font-weight: 600; }
/* 完成态标签：与卡片绿底同族，且不再用警示色（已完成的项目不该看起来像欠了债） */
.expected-date-tag.is-done { background: var(--ck-done-bg); color: var(--ck-done-ink); font-weight: 600; }
/* 「计划」小标 + 日期框成组，窄屏折行时也不与标签分离 */
.date-field { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
.date-label {
  font-size: 11px;
  color: var(--ck-ink-3);
  flex: 0 0 auto;
  white-space: nowrap;
}
.date-input-small {
  padding: 4px 8px;
  border: 1px solid var(--ck-line);
  border-radius: 8px;
  font-size: 13px;
  background: var(--ck-surface);
  color: var(--ck-ink);
  width: 148px;
  /* 原生 type=date 控件要放下「日历图标 + yyyy/mm/dd」，太窄会被截掉最后一位。
     给一个下限，宁可让它换行到下一行也不要把控件压扁。 */
  min-width: 138px;
  box-sizing: border-box;
}
.custom-date-input {
  width: 100%;
  padding: 10px 12px;
  border: 1px solid var(--ck-line);
  border-radius: 10px;
  font-size: 14px;
  background: var(--ck-surface);
  color: var(--ck-ink);
  outline: none;
  transition: border-color .2s;
}
.custom-date-input:focus { border-color: var(--ck-accent); }

/* 说明：以下 5 条（.card-body / .checkup-items / .checkup-item-tag / .is-completed .checkup-item-tag /
   .checkup-desc）在模板里已无对应元素（「检查项平铺成标签」被下面的子项列表取代了），
   本次审查发现后删除，不再为死规则维护颜色。 */

/* ---------- 子项分类上传 ---------- */
.sub-items-section { margin-bottom: 12px; }
/* 子项折叠头 */
.sub-items-toggle {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 12px; cursor: pointer; user-select: none;
  background: var(--ck-surface-2); border: 1px solid var(--ck-line); border-radius: 8px;
  transition: background .15s;
}
.sub-items-toggle:hover { background: var(--ck-line-soft); }
.sub-items-title { font-size: 13px; font-weight: 600; color: var(--ck-ink-2); flex: 1; }
.sub-items-count { font-size: 11px; color: var(--ck-ink-3); background: var(--ck-line); padding: 1px 7px; border-radius: 10px; }
.sub-items-badge-required {
  font-size: 11px; color: var(--ck-danger-ink); font-weight: 600;
  background: var(--ck-danger-bg); padding: 1px 7px; border-radius: 10px;
}
.sub-items-arrow { font-size: 11px; color: var(--ck-ink-3); white-space: nowrap; }
/* 子项内容区 */
.sub-items-body { padding-top: 4px; }
.sub-items-empty { font-size: 12px; color: var(--ck-ink-3); text-align: center; padding: 12px 0; }
.sub-item-row { padding: 6px 0; border-bottom: 1px solid var(--ck-line-soft); transition: background .15s; }
.sub-item-row:last-child { border-bottom: none; }
.sub-item-row.collapsed { opacity: .75; }
.sub-item-header {
  display: flex; align-items: center; gap: 8px; cursor: pointer;
  padding: 4px 0; border-radius: 6px; transition: background .15s;
}
.sub-item-header:hover { background: rgba(0,0,0,.02); }
.sub-item-name { font-size: 13px; font-weight: 500; color: var(--ck-ink); flex: 1; min-width: 80px; }
/* 子项必检/推荐标签 */
.sub-item-required-tag {
  font-size: 10px; padding: 1px 6px; border-radius: 8px; font-weight: 700;
  background: var(--ck-danger-bg); color: var(--ck-danger-ink); flex-shrink: 0;
}
.sub-item-recommended-tag {
  font-size: 10px; padding: 1px 6px; border-radius: 8px; font-weight: 600;
  background: var(--ck-attn-bg); color: var(--ck-attn-ink); flex-shrink: 0;
}
/* 分类标签：原来 6 个分类各用一种 Material 彩虹色（b超蓝 / 血检粉 / 尿检橙 /
   血压紫 / 血糖绿 / 胎心黄），是全页最"花"的地方。分类名字本来就在标签文字里，
   不靠颜色区分，统一收成中性小标签。 */
.sub-item-cat-tag {
  font-size: 10px; padding: 1px 6px; border-radius: 8px; font-weight: 600;
  background: var(--ck-surface-2); color: var(--ck-ink-3); flex-shrink: 0;
}
.sub-item-count { font-size: 11px; color: var(--ck-accent); font-weight: 600; flex-shrink: 0; }
.sub-item-fold { font-size: 10px; color: var(--ck-ink-3); flex-shrink: 0; transition: transform .2s; }
.sub-item-upload-btn {
  font-size: 11px; color: var(--ck-accent); cursor: pointer;
  padding: 2px 8px; border: 1px dashed var(--ck-accent); border-radius: 6px;
  transition: background .2s; white-space: nowrap; flex-shrink: 0;
}
.sub-item-upload-btn:hover { background: var(--ck-accent-bg); }
.sub-item-nas-btn {
  font-size: 12px; cursor: pointer; padding: 2px 4px; opacity: .6;
  transition: opacity .2s; flex-shrink: 0;
}
.sub-item-nas-btn:hover { opacity: 1; }
.sub-item-reports {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(64px, 1fr)); gap: 6px;
  margin-top: 8px; padding: 8px; background: var(--ck-surface-2); border-radius: 8px; border: 1px solid var(--ck-line-soft);
}
/* 子项报告缩略图：**竖排 = 图 + 文件名**（2026-12-11 用户反馈「图片没有名字」）。
   瓦片上不再挂删除按钮：手机端点图就误删，改为预览弹窗内确认删除。 */
.report-thumb-sm {
  position: relative; width: 100%; cursor: pointer;
  display: flex; flex-direction: column; gap: 2px;
}
.thumb-box {
  position: relative; width: 100%; aspect-ratio: 1; border-radius: 8px; overflow: hidden;
  border: 1px solid var(--ck-line); background: var(--ck-surface);
  transition: border-color .15s, transform .15s;
}
.report-thumb-sm:hover .thumb-box { border-color: var(--ck-accent); transform: scale(1.03); }
.report-img-sm { width: 100%; height: 100%; object-fit: cover; }
.report-pdf-sm { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; font-size: 20px; }
.pdf-label-sm { font-size: 8px; color: var(--ck-ink-3); display: block; max-width: 58px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; }
.report-name-xs {
  font-size: 9px; line-height: 1.2; color: var(--ck-ink-3); text-align: center;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%;
}

/* 自定义子项编辑器 */
.custom-items-editor { width: 100%; }
.preset-items-grid {
  display: flex; flex-wrap: wrap; gap: 5px;
  padding: 8px; background: var(--ck-surface-2); border-radius: 8px; border: 1px solid var(--ck-line);
}
.preset-item-tag {
  display: inline-block; padding: 3px 10px; border-radius: 14px; font-size: 12px;
  background: var(--ck-surface); border: 1px solid var(--ck-line-strong); color: var(--ck-ink-2); cursor: pointer;
  transition: all .15s; user-select: none; line-height: 1.6;
}
.preset-item-tag:hover { border-color: var(--ck-accent); color: var(--ck-accent); }
.preset-item-tag.is-added {
  background: var(--ck-accent); color: #fff; border-color: transparent;
}
.custom-items-list { margin-top: 8px; }

/* ---------- 检查准备 ---------- */
/* 原来这一个小黄块里塞了 8 种颜色（#fef3c7/#fffbeb/#fde68a/#92400e/#b45309/#78350f/
   #fbbf24/#ef4444），现在收敛成"琥珀=待办 + 红=警告"两组。 */
.preparation-section {
  margin: 0 0 10px; padding: 0;
  border-radius: 8px; overflow: hidden;
  border: 1px solid var(--ck-attn-line); background: var(--ck-attn-bg);
}
.preparation-toggle {
  display: flex; align-items: center; gap: 6px; padding: 8px 12px;
  cursor: pointer; user-select: none; transition: background .15s;
}
.preparation-toggle:hover { background: rgba(0,0,0,.04); }
.prep-title { font-size: 13px; font-weight: 600; color: var(--ck-attn-ink); flex: 1; }
.prep-count { font-size: 11px; color: var(--ck-attn-ink); background: var(--ck-attn-line); padding: 1px 7px; border-radius: 10px; }
.prep-arrow { font-size: 11px; color: var(--ck-attn-ink); transition: transform .2s; }
.preparation-list { padding: 0 12px 10px 28px; }
.prep-item {
  display: flex; align-items: flex-start; gap: 6px; padding: 3px 0;
  font-size: 12.5px; line-height: 1.6; color: var(--ck-ink-2);
}
.prep-item.is-warning { color: var(--ck-danger-ink); font-weight: 600; }
/* 圆点里的字形用深色：白字在琥珀上只有 2.15（改前 #fbbf24 更低，1.67），
   深色 --ck-ink 是 7.97。警告那条保留白字（白 on 红 3.94，作为图形符号达标）。 */
.prep-bullet {
  flex-shrink: 0; width: 16px; height: 16px; line-height: 16px; text-align: center;
  border-radius: 50%; font-size: 11px; font-weight: 700; margin-top: 1px;
  background: var(--ck-attn); color: var(--ck-ink);
}
.is-warning .prep-bullet { background: var(--ck-danger); color: #fff; }
.prep-text { flex: 1; }
.custom-item-row { display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
.custom-item-del {
  width: 20px; height: 20px; border-radius: 50%; background: var(--ck-danger-bg); color: var(--ck-danger);
  display: flex; align-items: center; justify-content: center; cursor: pointer;
  font-size: 11px; flex-shrink: 0; transition: background .15s;
}
.custom-item-del:hover { background: var(--ck-danger-line); }
.custom-items-hint { font-size: 11px; color: var(--ck-ink-3); margin-top: 4px; }
.no-items-hint { font-size: 12px; color: var(--ck-ink-3); padding: 12px 0; text-align: center; background: var(--ck-surface-2); border-radius: 8px; border: 1px dashed var(--ck-line); }

/* 检查项目选择子弹窗 */
.preset-picker-body { max-height: 55vh; overflow-y: auto; }
.preset-search { margin-bottom: 12px; position: sticky; top: 0; background: var(--ck-surface); z-index: 1; padding-bottom: 4px; }
.preset-category-list { display: flex; flex-direction: column; gap: 14px; }
.preset-category-group { }
.preset-category-title {
  font-size: 13px; font-weight: 700; color: var(--ck-ink);
  padding-bottom: 4px; border-bottom: 1px solid var(--ck-line-soft); margin-bottom: 6px;
}
.preset-picker-footer {
  display: flex; justify-content: space-between; align-items: center;
  margin-top: 14px; padding-top: 10px; border-top: 1px solid var(--ck-line-soft);
}
.preset-selected-count { font-size: 13px; color: var(--ck-ink-3); font-weight: 500; }
.preset-no-result {
  text-align: center; padding: 30px 0; font-size: 13px; color: var(--ck-ink-3);
}

.report-section { margin-bottom: 12px; padding: 12px 14px; background: var(--ck-surface-2); border-radius: 10px; }
.report-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
.report-label { font-size: 13px; font-weight: 600; color: var(--ck-ink-3); }

/* 分类标签平铺 */
.category-tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
.cat-tab {
  display: flex; align-items: center; gap: 4px;
  padding: 5px 12px; border: 1px solid var(--ck-line); border-radius: 16px;
  background: var(--ck-surface); font-size: 12px; cursor: pointer;
  transition: background-color .2s, border-color .2s, color .2s; color: var(--ck-ink-3); font-weight: 500;
}
.cat-tab:hover { border-color: var(--ck-accent); color: var(--ck-accent); }
.cat-tab.active {
  background: var(--ck-accent); color: #fff; border-color: transparent;
}
.cat-count { background: rgba(0,0,0,.1); font-size: 10px; padding: 0 5px; border-radius: 8px; min-width: 16px; text-align: center; }
.cat-tab.active .cat-count { background: rgba(255,255,255,.3); }

/* 上传按钮区 */
.upload-bar { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
.upload-link { font-size: 12px; color: var(--ck-accent); font-weight: 600; cursor: pointer; white-space: nowrap; padding: 5px 12px; border: 1px dashed var(--ck-accent); border-radius: 8px; transition: background .2s; text-decoration: none; }
.upload-link:hover { background: var(--ck-accent-bg); }
/* NAS 选择用蓝（信息色），跟"本地/主色"的粉区分开 */
.nas-upload { color: var(--ck-info) !important; border-color: var(--ck-info) !important; }
.nas-upload:hover { background: var(--ck-info-bg) !important; }
.current-cat-hint { font-size: 11px; color: var(--ck-ink-3); margin-left: auto; }

/* 报告缩略图：瓦片 + 下方文件名（84px 宽的方图之外再给一行 10px 名字） */
.report-grid { display: flex; flex-wrap: wrap; gap: 10px; }
.report-thumb {
  position: relative; width: 84px; cursor: pointer; display: flex; flex-direction: column; gap: 2px;
}
.report-thumb .thumb-box { border: 2px solid transparent; border-radius: 8px; }
.report-thumb:hover .thumb-box { border-color: var(--ck-accent); transform: scale(1.03); }
.report-name {
  font-size: 9px; line-height: 1.2; color: var(--ck-ink-3); text-align: center;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 84px;
}
.report-img { width: 100%; height: 100%; object-fit: cover; }
.report-pdf-icon { display: flex; flex-direction: column; align-items: center; justify-content: center; height: 100%; gap: 2px; padding: 4px; }
.pdf-name { font-size: 9px; color: var(--ck-ink-3); text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 74px; }
.pdf-badge { font-size: 10px; font-weight: 700; color: var(--ck-accent); letter-spacing: .5px; }
.pdf-badge-sm { font-weight: 700; color: var(--ck-accent); }
.pdf-size { font-size: 8px; color: var(--ck-ink-3); }

/* 检查单预览弹窗：n-modal 会 teleport 到 body 之外，颜色只能用挂在 :global(:root) 上的令牌 */
.report-preview-body { height: min(70vh, 700px); display: flex; align-items: center; justify-content: center; background: var(--ck-surface-2); border-radius: 8px; overflow: hidden; }
.report-preview-frame { width: 100%; height: 100%; border: 0; background: var(--ck-surface); }
.report-preview-image { max-width: 100%; max-height: 100%; object-fit: contain; }
.report-preview-actions { display: flex; align-items: center; gap: 12px; width: 100%; flex-wrap: wrap; }
.report-preview-hint { font-size: 12px; color: var(--ck-ink-3); margin-right: auto; }
.report-preview-download { font-size: 13px; color: var(--ck-accent); text-decoration: none; }
.report-preview-download:hover { text-decoration: underline; }
    /* ====== 记录单 OCR（2026-12-23）====== */
    .report-ocr-panel { margin-top: 10px; padding: 10px 12px; border-radius: 8px; background: var(--ck-surface-2); }
    .report-ocr-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .report-ocr-title { font-size: 13px; font-weight: 600; color: var(--ck-ink); }
    .report-ocr-hint { font-size: 12px; color: var(--ck-ink-3); margin-right: auto; }
    .report-ocr-status { font-size: 12px; color: var(--ck-accent); margin-right: auto; }
    .report-ocr-error { font-size: 12px; color: var(--error-ink, #b32d2d); margin-right: auto; }
    .report-ocr-text {
      display: block; width: 100%; margin-top: 8px; padding: 8px 10px;
      font-size: 13px; line-height: 1.6; color: var(--ck-ink); background: var(--ck-surface);
      border: 1px solid var(--ck-line); border-radius: 6px; resize: vertical; white-space: pre-wrap;
    }
    .report-ocr-extract { margin-top: 10px; padding-top: 9px; border-top: 1px dashed var(--ck-line); }
    .report-ocr-extract-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .report-ocr-extract-title { font-size: 13px; font-weight: 600; color: var(--ck-ink); }
    .report-ocr-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
    .report-ocr-chip {
      display: inline-flex; align-items: center; max-width: 100%;
      padding: 2px 8px; border-radius: 999px; font-size: 12px; line-height: 1.6;
      color: var(--ck-ink); background: var(--ck-surface); border: 1px solid var(--ck-line);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    }
    .report-ocr-extract-tip { margin-top: 8px; font-size: 12px; line-height: 1.6; color: var(--ck-ink-3); }
    /* OCR 确认弹窗（同样 teleport，颜色只用 CSS 变量） */
    .ocr-add-dialog { display: flex; flex-direction: column; gap: 10px; }
    .ocr-add-tip { font-size: 13px; line-height: 1.65; color: var(--ck-ink-2, var(--ck-ink)); }
    .ocr-add-date-row { display: flex; align-items: center; gap: 10px; }
    .ocr-add-date-label { font-size: 13px; font-weight: 600; color: var(--ck-ink); }
    .ocr-add-list { display: flex; flex-direction: column; gap: 8px; max-height: 52vh; overflow-y: auto; padding-right: 2px; }
    .ocr-add-item {
      display: flex; align-items: flex-start; gap: 8px;
      padding: 8px 10px; border: 1px solid var(--ck-line); border-radius: 8px; background: var(--ck-surface);
    }
    .ocr-add-item.is-unchecked { opacity: .62; }
    .ocr-add-item-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .ocr-add-item-label { font-size: 13px; font-weight: 600; color: var(--ck-ink); }
    .ocr-add-unit { font-weight: 400; color: var(--ck-ink-3); }
    .ocr-add-item-hint { font-size: 12px; color: var(--ck-accent); }
    .ocr-add-item-raw { font-size: 11px; color: var(--ck-ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .ocr-add-warn { font-size: 12px; line-height: 1.6; color: var(--ck-ink-3); }
    .ocr-add-actions { display: flex; justify-content: flex-end; gap: 10px; width: 100%; }
    @media (max-width: 520px) {
      .ocr-add-list { max-height: 46vh; }
      .ocr-add-actions .n-button { flex: 1; }
    }
.thumb-cat-tag {
  position: absolute; top: 0; left: 0; right: 0;
  background: linear-gradient(transparent, rgba(0,0,0,.55));
  color: #fff; font-size: 9px; padding: 10px 4px 3px; text-align: center;
  z-index: 1; font-weight: 600;
}
.report-empty { font-size: 12px; color: var(--ck-ink-3); text-align: center; padding: 12px 0; }

.card-footer { display: flex; justify-content: flex-end; align-items: center; gap: 8px; }
/* 「已完成」徽章：绿描边 + 浅绿底 + 深绿字（--ck-done-ink on --ck-done-bg 实测约 4.7:1，达标）。
   原先是 13px 浅色小字 —— 完成态在手机上几乎没有存在感。 */
.completed-text {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 2px 10px; border-radius: 999px;
  background: var(--ck-done-bg); color: var(--ck-done-ink);
  border: 1px solid var(--ck-done);
  font-size: 12px; font-weight: 600; line-height: 1.6;
  white-space: nowrap;
}
/* 「取消完成」做成次要按钮：能点到，但不抢「标记完成」的视觉重量 */
.card-footer .n-button { flex-shrink: 0; }

/* 空状态已统一到 components/common/StateBlock.vue */

/* NAS browser */
.nas-browser { display: flex; flex-direction: column; height: 100%; }
.nas-breadcrumb { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--ck-line); margin-bottom: 8px; }
.nas-current-path { font-size: 13px; color: var(--ck-ink-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nas-file-list { flex: 1; overflow-y: auto; }
.nas-entry { display: flex; align-items: center; gap: 10px; padding: 10px 8px; cursor: pointer; border-radius: 8px; }
.nas-entry:hover { background: var(--ck-surface-2); }
.nas-entry-icon { font-size: 20px; }
.nas-entry-name { flex: 1; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ck-ink); }
.nas-entry-size { font-size: 12px; color: var(--ck-ink-3); }
.nas-empty { text-align: center; padding: 40px; color: var(--ck-ink-3); }
.nas-loading { text-align: center; padding: 40px; color: var(--ck-ink-3); }
.nas-tip { font-size: 12px; line-height: 1.5; color: var(--ck-ink-3); margin-bottom: 8px; }
.nas-error { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 32px 12px; text-align: center; font-size: 14px; color: var(--ck-ink-2); }

/* ⚠️ 这里原本有一条 `.native-date-input`：本文件模板用的是 `.date-input-small`，
   其它页面里虽然也有同名类，但那是它们自己的 scoped 规则、管不到这里 ——
   即本文件这条是死规则。本次审查发现后删除。 */

@media (max-width: 768px) {
  .checkup-schedule-view { padding: 10px 10px 24px; }
  .summary-section { padding: 14px; border-radius: 18px; margin-bottom: 10px; }
  .summary-stats { gap: 12px; }
  .summary-stats h1 { font-size: 19px; margin: 0; }
  .visit-ring { width: 66px; }
  .visit-ring strong { font-size: 17px; }
  .visit-jump { padding: 8px; gap: 7px; font-size: 14px; grid-template-columns: 20px minmax(0,1fr) 14px; }
  .action-bar { margin-bottom: 8px; }
  .visit-filters button { gap: 3px; font-size: 13px; }
  .card-header { flex-direction: column; align-items: flex-start; }
  .card-left { width: 100%; }
  .card-right { width: 100%; row-gap: 8px; }
  .card-left .checkup-name { font-size: 16px; }
  .visit-filters { margin-bottom: 10px; }
  .report-section { padding: 10px 8px; }
  .report-header { flex-wrap: wrap; gap: 4px; }

  /* 分类标签移动端 */
  .category-tabs { gap: 4px; margin-bottom: 8px; overflow-x: auto; flex-wrap: nowrap; -webkit-overflow-scrolling: touch; padding-bottom: 4px; }
  .cat-tab { padding: 4px 10px; font-size: 11px; white-space: nowrap; flex-shrink: 0; }

  /* 上传栏 */
  .upload-bar { flex-direction: row; gap: 6px; }
  .upload-link { padding: 4px 10px; font-size: 11px; }
  .current-cat-hint { display: none; }

  /* 报告缩略图 */
  .report-thumb { width: 64px; height: 64px; }
  .pdf-name { max-width: 54px; font-size: 8px; }
  /* 完成日期：手机上独占一整行、占满宽度。
     原生 type=date 控件要放下日历图标 + "yyyy/mm/dd"，原来写死 100px 会被截成
     "yyyy/mm"（显示不全）；给满宽度既能完整显示，点按区域也更大更好用。
     字号不在这里设：global.css 已用 input{font-size:16px!important} 防 iOS 聚焦缩放。 */
  .date-input-small {
    order: 9;
    flex: 1 1 100%;
    width: 100%;
    max-width: 280px;   /* 平板宽度下别拉成一整行；手机最窄 320px 时仍能拿到 228px */
    min-width: 0;
    padding: 6px 10px;
  }
  /* 「计划」+ 日期框作为一组独占第二行（order 与输入框一致，避免被拆到两行） */
  .date-field { order: 9; flex: 1 1 210px; max-width: 280px; width: 100%; }
  /* 组内输入框改为「填满剩下宽度」，否则两条 100% 规则叠起来会把「计划」挤出组外 */
  .date-field .date-input-small { flex: 1 1 auto; width: auto; max-width: none; }
  /* 输入框换到第二行后，把「必检/选检 + ✅」推到右侧，视觉上仍然成组 */
  .card-right .n-tag { margin-left: auto; }
  .checkup-card { padding: 12px; }
  .sub-item-name { font-size: 12px; min-width: 60px; }
  .sub-item-reports { gap: 4px; padding: 6px; grid-template-columns: repeat(auto-fill, minmax(52px, 1fr)); }
}
/* 窄屏下按钮更紧凑（换行本身已由基础样式的 flex-wrap 负责） */
@media (max-width: 560px) {
  .category-tabs { gap: 3px; }
  .cat-tab { padding: 3px 8px; font-size: 10px; }
  .upload-bar { justify-content: center; }
  .report-thumb { width: 56px; height: 56px; }
  .report-preview-body { height: 62vh; }
  /* 窄屏下标题与按钮换行，别互相挤压 */
  .action-bar { gap: 6px; }
  .action-bar-btns { gap: 6px; }
}

.report-read-error { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding: 6px 12px; background: var(--bg-tint-cream); border-radius: 12px; color: var(--warning-ink); font-size: 13px; }
.report-read-error button { min-height: 40px; margin-left: auto; background: transparent; color: var(--rose-ink); border: none; padding-inline: 10px; }
/* 检查结论预览与排期状态相互独立；完整内容由详情弹窗展示。 */
.checkup-result-section { margin-bottom: 10px; min-width: 0; }
.visit-result-preview {
  display: block; width: 100%; text-align: left; background: var(--bg-tint-blue);
  padding: 14px; border-radius: 14px; border: 1px solid var(--ck-line-soft);
  color: var(--ck-ink); font-size: 14px; line-height: 1.6;
}
.visit-result-preview:hover { border-color: var(--ck-info); }
.result-order { margin: 0 2px 12px; font-size: 12px; color: var(--text-secondary); }
.result-archive .checkup-card { padding: 0; border: 0; background: transparent; border-radius: 16px; }
.result-archive .checkup-result-section { margin: 0; }
.result-archive .visit-result-preview { padding: 16px; background: var(--bg-card); border-color: var(--border-color); border-radius: 16px; }
.result-archive .visit-result-preview:hover { border-color: var(--primary-color); }
.archive-name { display: flex; justify-content: space-between; gap: 4px 10px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
.archive-name b { font-size: 16px; }
.archive-name > span { padding: 2px 9px; color: var(--text-secondary); border-radius: 10px; font-size: 12px; background: var(--bg-color-2); }
.archive-name > .archive-done { background: var(--bg-tint-mint); color: var(--success-ink); }
.result-archive .lab-total { background: var(--bg-tint-blue); }
.result-archive .result-excerpt { color: var(--text-secondary); margin-top: 10px; border-top: 1px solid var(--divider-color); padding-top: 8px; }
.visit-result-meta, .result-more, .checkup-result-btn, .result-identity-meta, .result-actions, .result-labs-head {
  display: flex; gap: 6px 10px; align-items: center; flex-wrap: wrap;
}
.visit-result-meta { color: var(--info-ink); font-weight: 650; }
.visit-result-meta time { font-size: 13px; font-weight: 500; color: var(--ck-ink-2); }
.visit-result-meta svg, .checkup-result-btn svg, .visit-files svg { width: 18px; height: 18px; flex: none; }
.lab-total { background: var(--ck-surface); padding: 2px 8px; border-radius: 8px; font-size: 12px; }
.result-more { gap: 3px; margin-left: auto; font-size: 13px; color: var(--rose-ink); }
.result-more svg { width: 14px; }
.result-excerpt { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; white-space: pre-line; margin-top: 7px; }
.checkup-result-btn {
  margin-right: auto; gap: 6px; border: 0; background: var(--tint-active); color: var(--rose-ink);
  border-radius: 11px; padding: 4px 14px; min-height: 44px; font-size: 14px; font-weight: 600;
}
.checkup-result-btn:hover { box-shadow: inset 0 0 0 1px var(--ck-accent); }
.result-dialog {
  display: flex; flex-direction: column; gap: 16px; padding: 3px 5px 8px;
  max-height: 66vh; max-height: min(68dvh, calc(100dvh - 188px)); overflow: auto; overscroll-behavior: contain;
  color: var(--text-color); overflow-wrap: anywhere; font-variant-numeric: tabular-nums;
}
.result-dialog > * { flex-shrink: 0; min-width: 0; }
.result-identity { display: flex; align-items: center; gap: 12px; padding: 14px; background: linear-gradient(105deg, var(--bg-tint-pink), var(--bg-tint-blue)); border-radius: 15px; }
.result-identity h3 { font-size: 17px; margin: 0 0 4px; }
.result-emblem { width: 42px; height: 42px; padding: 9px; border-radius: 13px; background: var(--bg-card); color: var(--rose-ink); flex: none; }
.result-identity-meta { color: var(--text-secondary); font-size: 12px; gap: 3px 12px; }
.result-dialog h4, .result-label { font-size: 14px; font-weight: 650; margin: 0; color: var(--text-color); }
.result-dialog h4 span, .result-label small { font-size: 12px; margin-left: 5px; font-weight: 500; color: var(--text-secondary); }
.result-conclusion { border-left: 3px solid var(--primary-soft); padding-left: 12px; }
.result-conclusion p { white-space: pre-wrap; line-height: 1.8; font-size: 15px; margin: 5px 0 0; }
.lab-readings table { margin-top: 9px; border: 1px solid var(--border-color); border-spacing: 0; table-layout: fixed; width: 100%; border-radius: 12px; overflow: hidden; }
.lab-readings :is(th, td) { padding: 11px 12px; font-size: 14px; text-align: left; font-weight: 500; overflow-wrap: anywhere; }
.lab-readings thead th { color: var(--text-secondary); background: var(--bg-color-2); font-size: 12px; }
.lab-readings th:first-child { width: 45%; }
.lab-readings :is(th, td):nth-child(2) { width: 28%; text-align: right; }
.lab-readings tbody td:nth-child(2) { color: var(--text-color); font-size: 16px; font-weight: 700; }
.lab-readings tbody td:last-child { color: var(--text-secondary); font-size: 13px; }
.lab-readings tbody tr + tr > * { border-top: 1px solid var(--divider-color); }
.lab-readings tbody tr:nth-child(even) { background: var(--bg-color); }
.visit-files button { display: flex; align-items: center; gap: 8px; width: 100%; padding: 10px; min-height: 44px; background: var(--bg-tint-blue); color: var(--info-ink); border: none; border-radius: 10px; margin-top: 6px; text-align: left; overflow-wrap: anywhere; }
.visit-files button span { min-width: 0; flex: 1; }
.result-tip { font-size: 12px; color: var(--text-secondary); line-height: 1.65; margin: 0; }
.result-row { display: flex; flex-direction: column; gap: 8px; }
.result-when { flex-flow: row wrap; justify-content: space-between; align-items: center; }
.result-date-input { width: 172px; max-width: 100%; min-height: 42px; }
.result-labs-head { justify-content: space-between; }
.result-state { padding: 15px; font-size: 13px; line-height: 1.6; border-radius: 12px; color: var(--text-secondary); background: var(--bg-color); }
.result-error { display: flex; align-items: center; justify-content: space-between; gap: 6px; background: var(--bg-tint-danger); color: var(--error-ink); }
.result-retry { border: none; background: transparent; color: var(--rose-ink); min-height: 44px; flex: none; }
.result-lab-row { display: grid; grid-template-columns: minmax(0,1.6fr) minmax(0,1fr) minmax(0,1fr) 42px; gap: 8px; align-items: center; }
.result-lab-row > * { min-width: 0; }
.result-lab-del { min-height: 44px; border: none; background: transparent; color: var(--error-ink); border-radius: 10px; }
.result-lab-del:hover { background: var(--bg-tint-danger); }
.result-lab-del:disabled { opacity: .5; cursor: not-allowed; }
.result-actions { justify-content: flex-end; }
.result-actions :deep(.n-button), .result-labs-head :deep(.n-button) { min-height: 42px; border-radius: 10px; }
@media (max-width: 540px) {
  .result-lab-row { grid-template-columns: minmax(0,1fr) minmax(0,1fr) 40px; background: var(--bg-color); padding: 9px; border-radius: 12px; gap: 6px; }
  .result-lab-row > :first-child { grid-column: 1 / 3; }
  .result-lab-del { grid-column: 3; grid-row: 1; }
  .result-lab-row > :nth-child(3) { grid-column: 2 / -1; }
  .result-identity { padding: 10px; gap: 8px; }
  .result-identity h3 { font-size: 15px; }
  .lab-readings :is(th,td) { padding: 9px 7px; }
  .result-actions { display: grid; grid-template-columns: 1fr 1.5fr; }
  .result-actions > :only-child { grid-column: 1 / -1; }
}
@container visits (max-width: 430px) {
  .visit-filters button { font-size: 13px; column-gap: 4px; }
  .visit-jump .jump-week { display: block; margin: 2px 0 0; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
  .visit-jump b { display: block; line-height: 1.45; overflow-wrap: anywhere; }
  .action-bar-btns :deep(.n-button), .action-bar-btns .visit-export { min-height: 44px; }
  .visit-result-preview { overflow-wrap: anywhere; }
  .visit-result-preview { padding: 11px; }
  .visit-result-meta { gap: 4px 6px; }
  .checkup-result-btn { padding-inline: 9px; font-size: 13px; }
  .checkup-card .completed-text { display: none; }
  .checkup-card .sub-items-toggle { padding: 8px; }
}
</style>
