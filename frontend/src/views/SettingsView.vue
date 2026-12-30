<template>
  <div class="settings-view">
    <header class="preferences-head">
      <div class="preferences-brand">
        <span class="preferences-mark"><OptionsOutline aria-hidden="true" /></span>
        <h1>设置</h1>
      </div>
      <div class="pref-search" @keydown.esc="clearSearch">
        <SearchOutline aria-hidden="true" />
        <input ref="searchField" v-model="searchTerm" type="search" aria-label="搜索设置" placeholder="搜索设置" autocomplete="off"
          @keydown.enter.prevent="openFirstMatch" />
        <button v-if="searchTerm" type="button" aria-label="清空搜索" @click="clearSearch"><CloseOutline aria-hidden="true" /></button>
      </div>
    </header>
    <div v-if="isWebSession" class="setting-hint web-session-limited" data-testid="settings-web-limited-note">
      家庭 Web 访问仅提供日常设置与数据导出。备份恢复、推送、日志和组网请在飞牛桌面管理。
    </div>
    <div v-if="query" class="settings-matches">
      <p role="status">{{ matches.length ? `找到 ${matches.length} 项设置` : '没有匹配的设置，请换个关键词。' }}</p>
      <button v-for="match in matches" :key="match.key + match.detail" type="button" @click="selectMatch(match)">
        <component :is="match.icon" aria-hidden="true" />
        <span>{{ match.label }}<small v-if="match.detail"> / {{ match.detail }}</small></span>
        <ChevronForwardOutline aria-hidden="true" />
      </button>
    </div>
    <div v-show="!query" class="preferences-body">
      <nav class="preferences-nav" aria-label="设置分类">
        <button v-for="item in visibleNav" :key="item.key" type="button" :data-group="item.key"
          :aria-current="selected === item.key ? 'true' : undefined"
          :data-testid="item.key === 'network' ? 'settings-network-entry' : undefined"
          :aria-label="item.key === 'network' ? '进入组网与 Web 访问设置' : item.label"
          @click="selectSection(item.key)">
          <span class="pref-icon" aria-hidden="true"><component :is="item.icon" /></span>
          <span class="pref-label">{{ item.label }}</span>
          <OpenOutline v-if="item.key === 'network'" class="external-mark" aria-hidden="true" />
        </button>
      </nav>
      <div ref="panelRoot" class="settings-sections" tabindex="-1" role="region" :aria-label="activeSectionName">
      <div v-show="selected === 'appearance'" class="preferences-group">
      <!-- 外观 -->
      <div class="section appearance-section">
        <h3>外观主题 <span class="pref-note">本机自动保存</span></h3>
        <div class="theme-choices" role="group" aria-label="外观主题">
          <button v-for="choice in themes" :key="choice.value" type="button" :aria-pressed="appStore.themeMode === choice.value"
            :class="`theme-${choice.value}`" @click="appStore.setThemeMode(choice.value)">
            <span class="theme-sample" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
            <span class="theme-caption"><component :is="choice.icon" aria-hidden="true" />{{ choice.label }}</span>
            <span v-if="appStore.themeMode === choice.value" class="theme-tick"><CheckmarkOutline aria-hidden="true" /></span>
          </button>
        </div>
      </div>

      <!-- 记录单位（P3-74：体重 / 饮水 / 体温三项一起，localStorage pj-unit-prefs；库内仍存规范单位） -->
      <div class="section unit-section">
        <h3>记录单位</h3>
        <div class="form-group">
          <label class="form-label">体重</label>
          <n-radio-group :value="unitPrefs.weight" @update:value="setWeightPref" size="medium">
            <n-radio-button value="kg">kg</n-radio-button>
            <n-radio-button value="jin">斤</n-radio-button>
          </n-radio-group>
          <div class="form-hint-text">库里统一按 kg 保存；填「斤」自动换算（1 kg = 2 斤）</div>
        </div>
        <div class="form-group">
          <label class="form-label">饮水量</label>
          <n-radio-group :value="unitPrefs.water" @update:value="setWaterPref" size="medium">
            <n-radio-button value="ml">ml</n-radio-button>
            <n-radio-button value="l">L</n-radio-button>
          </n-radio-group>
          <div class="form-hint-text">库里统一按 ml 保存；填「L」自动换算（1 L = 1000 ml）</div>
        </div>
        <div class="form-group">
          <label class="form-label">体温</label>
          <n-radio-group :value="unitPrefs.temp" @update:value="setTempPref" size="medium">
            <n-radio-button value="c">℃</n-radio-button>
            <n-radio-button value="f">℉</n-radio-button>
          </n-radio-group>
          <div class="form-hint-text">库里统一按 ℃ 保存；填「℉」自动换算。腋温 37.3℃ / 38℃ 就医阈值仍按 ℃ 计，不随单位换算</div>
        </div>
        <div class="form-group" data-testid="record-precision-setting">
          <label class="form-label">数值小数位</label>
          <n-radio-group :value="recordPrecision" @update:value="setPrecisionPref" size="medium">
            <n-radio-button v-for="opt in RECORD_PRECISION_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</n-radio-button>
          </n-radio-group>
          <div class="form-hint-text">按此位数四舍五入（末尾 0 不补，「整数」即取整）；只改本机显示，库内仍保存完整原始值，导出 / 备份不变。</div>
          <div class="form-hint-text" data-testid="record-precision-example" style="margin-top: 4px;">示例：61.255 → {{ precisionExample.weight }}，36.55 → {{ precisionExample.temp }}；越界提醒仍按原始数值判断。</div>
        </div>
        <div class="form-hint-text" style="margin-top: 6px;">以上偏好只保存在本机：单位影响录入与展示，小数位只影响展示。</div>
      </div>

      </div>
      <div v-show="selected === 'profile'" class="preferences-group">
      <!-- 孕期管理 -->
      <div class="section profile-section">
        <h3>孕期管理</h3>
        <div v-if="pregnancyStore.loading && !pregnancyStore.currentPregnancy" class="pref-state" role="status">正在读取孕期档案…</div>
        <div v-else-if="pregnancyStore.loadError" class="pref-state pref-error" role="alert">
          未能读取当前孕期，暂时不能修改档案。
          <button type="button" class="settings-retry" @click="loadProfile">重试</button>
        </div>
        <template v-else>
        <div v-if="pregnancyStore.currentPregnancy" class="pregnancy-status">
          <div class="profile-identity">
            <span class="profile-avatar"><HeartOutline aria-hidden="true" /></span>
            <div><span class="status-label">当前档案</span><strong>{{ pregnancyStore.currentPregnancy.baby_name || '宝宝' }}</strong></div>
          </div>
          <div class="status-row">
            <div class="status-item" v-if="pregnancyStore.currentPregnancy.delivery_date">
              <span class="status-label">分娩日期</span>
              <strong>{{ pregnancyStore.currentPregnancy.delivery_date }}</strong>
            </div>
            <div class="status-item" v-else-if="pregnancyStore.gestationalAge && pregnancyStore.gestationalAge.stageKey !== 'unknown'">
              <span class="status-label">当前孕周</span>
              <span class="gestational-info">
                <strong v-if="!pregnancyStore.gestationalAge.isPrePregnancy">{{ pregnancyStore.gestationalAge.weeks }}周{{ pregnancyStore.gestationalAge.days }}天</strong>
                <n-tag size="small" :type="trimesterTagType" :bordered="false">{{ pregnancyStore.gestationalAge.trimester }}</n-tag>
              </span>
            </div>
            <div class="status-item">
              <span class="status-label">预产期</span>
              <strong>{{ pregnancyStore.currentPregnancy.due_date || '未设置' }}</strong>
            </div>
          </div>
        </div>
        <p v-else class="pref-state">还没有孕期档案。选择末次月经日期或直接填写预产期，开始记录。</p>
        <div class="pregnancy-form">
          <div class="form-group">
            <label class="form-label">设置方式</label>
            <n-radio-group v-model:value="dueDateMode" size="medium" :disabled="profileBusy" aria-label="预产期设置方式">
              <n-radio-button value="lmp">末次月经推算</n-radio-button>
              <n-radio-button value="direct">直接输入预产期</n-radio-button>
            </n-radio-group>
          </div>

          <div class="form-group">
            <label class="form-label" for="profile-date">{{ dueDateMode === 'lmp' ? '末次月经日期' : '预产期' }}</label>
            <input
              id="profile-date"
              :disabled="profileBusy"
              type="date"
              v-model="primaryDate"
              class="date-input"
              :placeholder="dueDateMode === 'lmp' ? '请选择末次月经日期' : '请选择预产期'"
            />
          </div>

          <div class="form-group">
            <label class="form-label" for="profile-name">宝宝昵称</label>
            <n-input v-model:value="babyName" :disabled="profileBusy" :input-props="{ id: 'profile-name' }" placeholder="可选，给宝贝起个小名" style="width: 100%" size="large" />
          </div>

          <div class="form-actions">
            <span class="calculated-due" v-if="dueDateMode === 'lmp' && calculatedDueDate" aria-live="polite">
              推算预产期 <strong>{{ calculatedDueDate }}</strong>
            </span>
            <n-button type="primary" size="large" @click="savePregnancy" :loading="savingPregnancy" :disabled="profileBusy">
              {{ pregnancyStore.currentPregnancy ? '更新孕期信息' : '创建孕期档案' }}
            </n-button>
          </div>
        </div>
        </template>
      </div>

      <!-- 多孕期切换 -->
      <div v-if="allPregnancies.length > 1" class="section">
        <h3>孕期切换</h3>
        <button
          v-for="p in allPregnancies"
          :key="p.id" type="button" :aria-pressed="p.id === activePregnancyId"
          :disabled="profileBusy || p.id === activePregnancyId"
          class="pregnancy-item"
          :class="{ active: p.id === activePregnancyId }"
          @click="switchPregnancy(p.id)"
        >
          <span class="pregnancy-name">{{ p.baby_name || '宝宝' }}</span>
          <span class="pregnancy-due">预产期：{{ p.due_date || '未设置' }}</span>
          <n-tag v-if="p.is_active" size="small" type="success">当前</n-tag>
        </button>
      </div>

      </div>
      <div v-if="!isWebSession" v-show="selected === 'backup'" class="preferences-group">

      <!-- 数据备份（备份/导出任何人都能做；只有「恢复」会覆盖记录，锁管理员） -->
      <div class="section backup-section">
        <h3>数据备份与恢复</h3>
        <div class="backup-overview">
          <div><span>最近备份</span>
            <strong v-if="backupListError">读取失败 <button class="settings-retry" type="button" @click="loadBackups">重试</button></strong>
            <strong v-else-if="!backupsLoaded">读取中…</strong>
            <strong v-else-if="latestBackup">{{ fmtBackupTime(latestBackup.snapshot_at || latestBackup.created_at) }}</strong>
            <strong v-else>暂无备份</strong>
          </div>
          <div v-if="diskInfo"><span>磁盘已用 {{ diskInfo.used_pct }}%</span>
            <strong>剩余 {{ fmtBytes(diskInfo.free_bytes) || '0 B' }} / 共 {{ fmtBytes(diskInfo.total_bytes) }}</strong>
            <div class="disk-meter" :class="{ low: diskInfo.used_pct >= 90 }" role="meter" aria-label="磁盘已用百分比" :aria-valuenow="diskInfo.used_pct" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: diskInfo.used_pct + '%' }"></i></div>
          </div>
        </div>
        <div class="pref-segments backup-tabs" role="group" aria-label="备份操作">
          <button v-for="item in backupOptions" :key="item.key" type="button" :aria-pressed="backupTab === item.key" :disabled="importing || backingUp" @click="backupTab = item.key">{{ item.label }}</button>
        </div>

        <div class="backup-simple">
          <div v-show="backupTab === 'create'" class="backup-card">
            <div class="backup-card-icon"><SaveOutline aria-hidden="true" /></div>
            <div class="backup-card-body">
              <div class="backup-card-title">创建备份</div>
              <div class="backup-card-desc">自动备份全部数据（记录、日记、相册等）。每次都会新建一份带时间戳的备份，<b>历史备份会一直保留、不会覆盖</b>，都放在下方「保存位置」里（可在文件管理器中查看；长期使用建议偶尔清理较早的备份）</div>
              <div v-if="defaultBackupDir" class="backup-path-hint">
                📍 保存位置：<code>{{ defaultBackupDir }}</code>
              </div>
              <!-- 备份所在盘的水位：真机上 20G 盘被 4 份备份打到 99%，备份直接失败而界面毫无预兆。
                   后端一直在算 disk.used_pct，界面从来没显示过 —— 等于白算（L-060） -->
              <div v-if="diskInfo" class="backup-path-hint" :class="{ 'backup-stale-hint': diskInfo.used_pct >= 90 }">
                💽 磁盘：可用 {{ fmtBytes(diskInfo.free_bytes) }} / 共 {{ fmtBytes(diskInfo.total_bytes) }}（已用 {{ diskInfo.used_pct }}%）
                <span v-if="diskInfo.used_pct >= 90" class="backup-stale-note">
                  ⚠️ 空间紧张：单份备份约 300–400 MB，建议到文件管理器里删掉较早的备份再继续
                </span>
              </div>
            </div>
            <n-button type="primary" @click="handleBackup" :loading="backingUp" :disabled="backingUp">
              立即备份
            </n-button>
          </div>

          <div v-if="backupResult && backupTab === backupFeedbackTab" role="status" class="backup-result" :class="{ success: backupResult.success, error: !backupResult.success }">
            {{ backupResult.message }}
          </div>

          <div v-show="backupTab === 'restore'" class="backup-card restore-zone">
            <div class="backup-card-icon"><ShieldCheckmarkOutline aria-hidden="true" /></div>
            <div class="backup-card-body">
              <div class="backup-card-title">一键恢复</div>
              <div class="backup-card-desc">
                从最新备份数据自动恢复（<b>会覆盖当前数据</b>）。为防止误点，恢复前要先输入恢复码——恢复码可在下方「修改恢复码」里设置或更换。
              </div>

              <!-- 恢复前先说清「要恢复到哪一份」。只说「最新备份」等于什么都没说（L-059） -->
              <div class="backup-path-hint" :class="{ 'backup-stale-hint': latestBackupIsOld }">
                🕒 将恢复到：<code>{{ latestBackupText }}</code>
                <span v-if="latestBackupIsOld" class="backup-stale-note">
                  ⚠️ 这是 {{ latestBackupAgeDays }} 天前的快照，恢复后这段时间的新记录不在里面
                </span>
              </div>

              <div class="restore-code-row">
                <n-input
                  v-model:value="restoreCodeInput"
                  type="password"
                  show-password-on="click"
                  size="small"
                  placeholder="输入恢复码"
                  class="restore-code-input"
                  @keyup.enter="handleRestoreLatest"
                />
                <n-button text size="tiny" type="primary" @click="toggleRestoreCodeEditor">
                  {{ hasRestoreCode ? '修改恢复码' : '设置恢复码' }}
                </n-button>
              </div>

              <div v-if="!hasRestoreCode" class="restore-code-tip">
                ⚠️ 还没有恢复码：先设置一个（4–20 位字母或数字），之后每次恢复都要输入它。
              </div>
              <div v-else class="restore-code-forgot">
                <n-button text size="tiny" type="info" @click="confirmingReset = true">忘记恢复码？</n-button>
                <span class="restore-code-forgot-note">清空需要管理员，清空后必须重新设置才能恢复</span>
              </div>
              <!-- 二次确认不做成 window.confirm：原生弹窗会卡住页面，也不能在自动化里验 -->
              <div v-if="confirmingReset" class="restore-code-confirm">
                <span>清空后恢复码作废，<b>需重新设置才能恢复</b>（清空期间谁都恢复不了）。</span>
                <n-button size="tiny" type="error" :loading="resettingRestoreCode" @click="doResetRestoreCode">确认清空</n-button>
                <n-button size="tiny" text @click="confirmingReset = false">取消</n-button>
              </div>

              <!-- 恢复的二次确认：把「要恢复到哪一份」原样摆出来（L-059） -->
              <div v-if="confirmRestore" class="restore-code-confirm restore-confirm">
                <div>
                  确认整库覆盖？将恢复到 <b>{{ latestBackup?.name || '（未读取到备份）' }}</b>
                  —— 快照 {{ fmtBackupTime(latestBackup?.snapshot_at) }}（{{ backupAgeText(latestBackup) }}）<template v-if="latestBackup?.rows != null">，{{ latestBackup.rows }} 条记录</template><template v-if="latestBackup?.size">，{{ fmtBytes(latestBackup.size) }}</template>。
                  <b>当前数据会被整库覆盖且不可撤销</b>，建议先点「立即备份」留一份当下的。
                </div>
                <n-button size="tiny" type="error" :loading="importing" @click="doRestoreLatest">确认覆盖并恢复</n-button>
                <n-button size="tiny" text :disabled="importing" @click="confirmRestore = false">取消</n-button>
              </div>

              <div v-if="showRestoreCodeEditor" class="restore-code-editor">
                <n-input
                  v-if="hasRestoreCode"
                  v-model:value="oldRestoreCode"
                  type="password"
                  show-password-on="click"
                  size="small"
                  placeholder="原恢复码"
                />
                <n-input
                  v-model:value="newRestoreCode"
                  type="password"
                  show-password-on="click"
                  size="small"
                  placeholder="新恢复码（4–20 位字母/数字）"
                  @keyup.enter="handleSaveRestoreCode"
                />
                <n-button size="small" type="primary" :loading="savingRestoreCode" :disabled="!newRestoreCode" @click="handleSaveRestoreCode">
                  保存
                </n-button>
              </div>
            </div>
            <n-button
              type="warning"
              @click="handleRestoreLatest"
              :loading="importing"
              :disabled="importing || !restoreCodeInput"
            >
              恢复数据
            </n-button>
          </div>

          <!-- 导出备份到指定位置：原有的「立即备份」完全不受影响，这是额外多存一份的能力 -->
          <div v-show="backupTab === 'copy'" class="backup-card export-card">
            <div class="backup-card-body">
              <div class="backup-card-title"><FolderOpenOutline aria-hidden="true" />导出备份到指定位置</div>
              <div class="backup-card-desc">
                把完整备份（数据库 + 照片 + 检查报告）另存到你指定的目录，方便同步到别的硬盘或网盘。
              </div>

              <div class="export-target">
                <span class="export-target-label">导出到：</span>
                <span class="export-target-path" :class="{ empty: !exportDir }" :title="exportDir || ''">
                  {{ exportDirSemantic || exportDir || '尚未选择' }}
                </span>
                <button class="db-nav-btn" @click="toggleExportBrowser">
                  {{ showExportBrowser ? '收起' : '选择目录' }}
                </button>
                <button v-if="exportDir" class="db-nav-btn" @click="exportDir = ''">清除</button>
              </div>

              <div class="export-manual">
                <span class="export-target-label">或直接填路径：</span>
                <input
                  v-model="manualDir"
                  class="export-input"
                  placeholder="/vol1/1000/备份"
                  @keyup.enter="applyManualDir"
                />
                <button class="db-nav-btn" :disabled="!manualDir.trim() || checkingDir" @click="applyManualDir">
                  {{ checkingDir ? '检查中…' : '检查并使用' }}
                </button>
              </div>

              <div class="export-guide" :class="{ 'export-guide-ok': authorizedDirs.length }">
                <template v-if="authorizedDirs.length">
                  已读到 {{ authorizedDirs.length }} 个授权目录<template v-if="permStatus?.live_count">（实时查询，改完授权点一下就生效）</template>。
                  要新增？到 <b>飞牛应用中心 → 孕程记 → 应用设置 → 授权目录</b> 添加文件夹，再点
                </template>
                <template v-else>
                  还没有读到授权目录。到 <b>飞牛应用中心 → 孕程记 → 应用设置 → 授权目录</b>
                  添加一个文件夹（例如存储空间 1 里的「备份」），再点
                </template>
                <button class="db-nav-btn" :disabled="refreshingPerm" @click="refreshAuthDirs(true)">
                  {{ refreshingPerm ? '刷新中…' : '刷新授权目录' }}
                </button>
                <template v-if="!authorizedDirs.length">
                  —— <b>不需要重启应用</b>。实在拿不到也不耽误：下面的「或直接填路径」当场能用。
                </template>
              </div>

              <!-- 排查区：授权了目录却读不到时，这里的原始值能直接说明是哪一环断了 -->
              <details v-if="diag" class="export-diag">
                <summary>看不到我刚授权的目录？点这里排查</summary>
                <!-- ⚠️ .selectable：全局已把界面文字设成「不可选中」（防点击时误选、光标像在编辑文档），
                     但这一块是**给人复制去排查**的（路径、版本、uid），必须留口子。 -->
                <div class="diag-body selectable">
                  <div class="diag-row">
                    <span class="diag-k">版本 / 启动于</span>
                    <span class="diag-v">
                      v{{ diag.trim_env?.TRIM_APPVER || '?' }} ·
                      {{ diag.started_at }}（{{ diag.uptime_sec }} 秒前）
                    </span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">授权目录原始值</span>
                    <span class="diag-v" :class="{ bad: !diag.accessible_raw }">
                      {{ diag.accessible_raw || '（空 —— 系统没把这个变量给应用进程）' }}
                    </span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">解析后的授权目录</span>
                    <span class="diag-v">{{ (diag.accessible_parsed || []).join('  |  ') || '（无）' }}</span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">共享目录原始值</span>
                    <span class="diag-v">{{ diag.share_raw || '（空）' }}</span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">系统版本 / 架构</span>
                    <span class="diag-v">
                      {{ diag.trim_env?.TRIM_SYS_VERSION || '未知' }} / {{ diag.trim_env?.TRIM_SYS_ARCH || '未知' }}
                    </span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">应用运行用户</span>
                    <span class="diag-v">{{ diag.trim_env?.TRIM_USERNAME || '未知' }}（uid={{ diag.uid }} / gid={{ diag.gid }}）</span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">收到的 TRIM_ 变量</span>
                    <span class="diag-v wrap">{{ (diag.trim_env_keys || []).join(', ') || '（一个都没有）' }}</span>
                  </div>
                  <div class="diag-row">
                    <span class="diag-k">开放 API（实时查授权/查权限）</span>
                    <span class="diag-v" :class="{ bad: permStatus && !permStatus.open_api?.available }">
                      <template v-if="permStatus?.open_api">
                        {{ permStatus.open_api.available ? '可用' : ('不可用：' + (permStatus.open_api.reason || '未知原因')) }}
                        <template v-if="permStatus.open_api.last_error">· 最近错误：{{ permStatus.open_api.last_error }}</template>
                      </template>
                      <template v-else>（未查询）</template>
                    </span>
                  </div>
                  <div class="diag-tip">
                    授权路径在<b>应用启动时</b>由系统注入；本应用额外接入了飞牛开放 API，
                    可以<b>运行时</b>查询授权目录，所以正常情况下点上面的「刷新授权目录」就够了，不需要重启。
                    若「开放 API」显示不可用，才需要「停用 → 启用」一次（或直接用「或直接填路径」）。
                  </div>
                </div>
              </details>

              <div v-if="showExportBrowser" class="dir-browser-inline">
                <div v-if="quickDirs.length" class="db-quick-select">
                  <div class="db-quick-label">推荐位置</div>
                  <div class="db-quick-list">
                    <button
                      v-for="d in quickDirs"
                      :key="d.path"
                      class="db-quick-btn"
                      :class="[d.type, { active: exportDir === d.path, ro: !d.canRW }]"
                      :disabled="!d.canRW"
                      @click="pickQuickDir(d)"
                    >
                      <span class="db-quick-icon"><AppIcon name="folder" :size="15" /></span>
                      <span class="db-quick-text">
                        <span class="db-quick-name">{{ d.name }}</span>
                        <span class="db-quick-desc" :title="d.path">{{ d.semantic || d.path }}{{ d.canRW ? '' : '（只读）' }}</span>
                      </span>
                    </button>
                  </div>
                </div>

                <div class="db-path">
                  <span class="db-path-text">{{ currentBrowsePath }}</span>
                  <span v-if="currentCanRW === false" class="db-path-tag db-rw-no">只读，无法导出到这里</span>
                  <span v-else-if="currentCanRW === true" class="db-path-tag db-rw-ok">可写</span>
                </div>
                <div v-if="dirLoading" class="db-loading">加载中…</div>
                <div v-else-if="!dirItems.length" class="db-empty">该目录下没有子文件夹</div>
                <div v-else class="db-list">
                  <div
                    v-for="it in dirItems"
                    :key="it.path"
                    class="db-item"
                    :class="{ ro: !it.canRW }"
                    @click="selectDir(it.path)"
                    @dblclick="navigateTo(it.path)"
                  >
                    <span><AppIcon :name="it.canRW ? 'folder' : 'lock'" :size="16" /></span>
                    <span>{{ it.name }}</span>
                  </div>
                </div>

                <div class="db-bar">
                  <button class="db-nav-btn" :disabled="!canNavigateUp" @click="navigateUp">上一级</button>
                  <span class="db-bar-tip">单击选中 · 双击进入</span>
                  <button class="db-confirm-btn" :disabled="currentCanRW === false" @click="confirmExportDir">
                    用这个目录
                  </button>
                </div>
              </div>

              <div class="export-actions">
                <n-button type="primary" :loading="exportingBackup" :disabled="!exportDir" @click="handleExportBackup">
                  📤 导出备份
                </n-button>
              </div>

              <div
                v-if="exportResult"
                class="backup-result"
                :class="{ success: exportResult.success, error: !exportResult.success }"
                style="margin-top: 8px;"
              >
                {{ exportResult.message }}
              </div>
            </div>
          </div>

          <!-- 定时全量备份（2026-12-23 用户反馈：硬盘坏了，数据和同盘备份一起没） -->
          <div v-show="backupTab === 'schedule'" class="backup-card schedule-card">
            <div class="backup-card-body">
              <div class="backup-card-title"><TimeOutline aria-hidden="true" />定时备份</div>
              <div class="backup-card-desc">
                按设定频率自动做一次<b>完整备份</b>（记录 + 相册/视频 + 检查单原件 + 配置），放到你指定的文件夹。
                想真正防硬盘损坏，请把目标目录选到<b>另一块硬盘 / 存储空间</b>上；这里只按「保留份数」清理<b>定时备份自己生成</b>的旧份，不会碰手动备份和你的原始备份。
              </div>

              <div v-if="schedLoading" class="pref-state" role="status">正在读取定时备份设置…</div>
              <div v-else-if="schedLoadError" class="pref-state pref-error" role="alert">
                无法读取定时备份设置，请先重试，避免覆盖原有配置。
                <button class="settings-retry" type="button" @click="loadSchedule()">重试</button>
              </div>
              <template v-else-if="schedStatus">
              <fieldset class="schedule-fields" :disabled="schedSaving || schedRunning" aria-label="定时备份设置">
              <div class="schedule-row">
                <span class="schedule-label">开关</span>
                <n-switch v-model:value="schedForm.enabled" :disabled="schedSaving || schedRunning" aria-label="启用定时备份" size="small" />
                <span class="schedule-tip">{{ schedForm.enabled ? '到点自动备份' : '关闭中：不会自动备份' }}</span>
              </div>

              <div class="schedule-row">
                <span class="schedule-label">频率</span>
                <select v-model="schedForm.frequency" class="export-input schedule-select">
                  <option value="daily">每天</option>
                  <option value="weekly">每周</option>
                  <option value="every_n_days">每 N 天</option>
                </select>
                <select
                  v-if="schedForm.frequency === 'weekly'"
                  v-model.number="schedForm.weekday"
                  class="export-input schedule-select"
                >
                  <option v-for="w in weekdayOptions" :key="w.value" :value="w.value">{{ w.label }}</option>
                </select>
                <template v-if="schedForm.frequency === 'every_n_days'">
                  <input
                    v-model.number="schedForm.every_days"
                    type="number" min="2" max="30"
                    class="export-input schedule-num"
                  />
                  <span class="schedule-tip">天一次（2–30）</span>
                </template>
                <span class="schedule-label schedule-gap">时间</span>
                <n-time-picker v-model:formatted-value="schedForm.time" :clearable="false" :disabled="schedSaving || schedRunning" format="HH:mm" size="small" style="width: 108px" />
              </div>

              <div class="schedule-row">
                <span class="schedule-label">保留</span>
                <input
                  v-model.number="schedForm.keep"
                  type="number" min="1" max="10"
                  class="export-input schedule-num"
                />
                <span class="schedule-tip">份（1–10；只清理定时备份自己生成的旧份）</span>
              </div>

              <div class="schedule-row schedule-dir-row">
                <span class="schedule-label">目标目录</span>
                <span class="export-target-path" :class="{ empty: !schedForm.dir }" :title="schedForm.dir || ''">
                  {{ schedDirText }}
                </span>
                <button v-if="schedForm.dir" class="db-nav-btn" @click="setSchedDir('')">改回默认</button>
              </div>
              <div v-if="authorizedDirs.length" class="schedule-quick">
                <span class="schedule-tip">已授权目录：</span>
                <button
                  v-for="d in authorizedDirs"
                  :key="d.path"
                  class="db-nav-btn"
                  :class="{ active: schedForm.dir === d.path }"
                  :disabled="!d.canRW"
                  :title="d.semantic || d.path"
                  @click="setSchedDir(d.path)"
                >
                  {{ d.semantic || d.name || d.path }}
                </button>
              </div>
              <div class="export-manual">
                <span class="export-target-label">或填路径：</span>
                <input
                  v-model="schedManualDir"
                  class="export-input"
                  placeholder="/vol1/1000/备份"
                  @keyup.enter="applySchedManualDir"
                />
                <button class="db-nav-btn" :disabled="!schedManualDir.trim() || schedCheckingDir" @click="applySchedManualDir">
                  {{ schedCheckingDir ? '检查中…' : '检查并使用' }}
                </button>
              </div>

              <!-- 同盘提醒：只在后端明确判为「同一存储空间」时亮红；null=判断不了就不吓人 -->
              <div v-if="schedTarget.same_disk === true" class="schedule-disk-warn">
                ⚠️ 目标目录和当前数据在<b>同一个存储空间</b>上：硬盘坏了照样一起没。要真正防硬盘损坏，请换到<b>另一块硬盘 / 另一个存储卷</b>上的文件夹。
              </div>
              <div v-else-if="schedTarget.same_disk === false" class="schedule-disk-ok">
                ✅ 目标目录和当前数据不在同一个存储空间，能防硬盘损坏。
              </div>
              <div v-if="schedTarget.target_allowed === false" class="schedule-disk-warn">
                ⚠️ 当前填写的目录不在应用授权范围内，保存会被拒绝。请先在「飞牛应用中心 → 孕程记 → 设置 → 授权目录」里添加它，或改用已授权目录 / 默认位置。
              </div>

              </fieldset>
              <div class="schedule-status" aria-live="polite">
                <p v-if="scheduleDirty" class="schedule-draft">设置尚未生效，请先保存再执行备份。</p>
                <template v-if="!scheduleDirty && schedForm.enabled && schedStatus?.next_run_at">
                  🕒 下次自动备份：{{ fmtScheduleTime(schedStatus.next_run_at) }}<br />
                </template>
                <template v-if="schedStatus?.state?.last_result">
                  📋 上次：{{ schedStatus.state.last_result.ok ? '成功' : '失败' }}
                  （{{ fmtScheduleTime(schedStatus.state.last_result.at) }}{{ schedStatus.state.last_result.trigger === 'manual' ? ' · 手动触发' : '' }}）
                  {{ schedStatus.state.last_result.message }}
                </template>
                <template v-else>📋 还没有运行记录</template>
              </div>

              <div class="export-actions">
                <n-button type="primary" size="small" :loading="schedSaving" :disabled="schedRunning || schedCheckingDir" @click="saveSchedule">保存设置</n-button>
                <n-button size="small" :loading="schedRunning" :disabled="schedSaving || schedCheckingDir || scheduleDirty" @click="runScheduleNow">
                  {{ schedRunning ? '备份中…' : '立即执行一次' }}
                </n-button>
              </div>
              <div
                v-if="schedResult"
                class="backup-result"
                :class="{ success: schedResult.success, error: !schedResult.success }"
                style="margin-top: 8px;"
              >
                {{ schedResult.message }}
              </div>
              </template>
            </div>
          </div>
        </div>
      </div>

      </div>
      <!-- 数据导出（只读导出，不动现有数据，所有账号可用） -->
      <div v-show="selected === 'export'" class="section export-section">
        <h3>数据导出</h3>
        <div class="downloads">
          <div class="download-row">
            <div><strong>健康记录</strong><span>CSV · 所有健康指标，可用 Excel 打开</span></div>
            <n-button @click="handleExportCsv" :loading="exportingCsv"><AppIcon name="clipboard" :size="15" /> 导出健康记录 CSV</n-button>
          </div>
          <div class="download-row">
            <div><strong>统计与每日清单</strong><span>CSV · 按天汇总统计结果和记录项目</span></div>
            <StatsExportButton variant="inline" />
          </div>
          <div class="download-row">
            <div><strong>孕期日记</strong><span>PDF · 按时间整理日记</span></div>
            <n-button @click="handleExportDiaryPdf" :loading="exportingDiary"><AppIcon name="book" :size="15" /> 导出日记 PDF</n-button>
          </div>
          <div class="download-row">
            <div><strong>相册纪念册</strong><span>PDF · 将孕期照片整理成册</span></div>
            <n-button @click="handleGeneratePdf" :loading="generatingPdf"><AppIcon name="image" :size="15" /> 生成纪念册</n-button>
          </div>
          <div class="download-row">
            <div><strong>相册按孕周分册</strong><span>ZIP · 每周一本 PDF，每 4 周一个文件夹</span></div>
            <n-button @click="handleExportAlbumWeekly" :loading="exportingAlbumWeekly"><AppIcon name="image" :size="15" /> 相册按孕周分册</n-button>
          </div>
        </div>
        <div class="setting-hint">导出不会修改原始记录。手机上可在下载列表或「文件」应用里查看。</div>
      </div>

      <div v-if="!isWebSession" v-show="selected === 'push'" class="preferences-group">
      <div class="section push-picker">
        <h3>消息推送</h3>
        <div class="pref-segments" role="group" aria-label="推送渠道">
          <button v-for="ch in pushOptions" :key="ch.key" type="button" :aria-pressed="pushTab === ch.key" @click="pushTab = ch.key">
            <span v-if="channelState[ch.key]?.configured" class="channel-dot" aria-hidden="true"></span>{{ ch.label }}
          </button>
        </div>
      </div>
      <!-- 渠道保持挂载，切换查看不会丢掉尚未保存的输入。 -->
      <div v-for="ch in pushChannelMeta" v-show="pushTab === ch.key" :key="ch.key" class="section wecom-section">
        <h3>{{ ch.name }}推送
          <span class="pref-note" v-if="channelLoading">读取中…</span>
          <span class="pref-note" v-else-if="!channelError">{{ channelState[ch.key].configured ? (channelState[ch.key].enabled ? '已启用' : '已暂停') : '未配置' }}</span>
        </h3>
        <div v-if="channelError" class="pref-state pref-error" role="alert">未能读取推送设置。<button type="button" class="settings-retry" @click="loadChannels">重试</button></div>
        <div v-show="!channelError && !channelLoading">
        <div class="setting-item" style="flex-direction: column; align-items: stretch; gap: 8px;">
          <label>Webhook URL</label>
          <n-input
            v-model:value="channelState[ch.key].url"
            :disabled="channelState[ch.key].saving"
            type="textarea"
            :autosize="{ minRows: 2, maxRows: 4 }"
            :placeholder="channelState[ch.key].placeholder || ch.urlPlaceholder"
          />
        </div>
        <div v-if="ch.needsSecret" class="setting-item" style="flex-direction: column; align-items: stretch; gap: 8px;">
          <label>加签密钥</label>
          <n-input
            v-model:value="channelState[ch.key].secret"
            :disabled="channelState[ch.key].saving"
            type="password"
            show-password-on="click"
            :placeholder="channelState[ch.key].secretSet ? '已设置（留空则不改动）' : '可留空'"
          />
          <!-- 长提示不塞 placeholder：Naive UI 的 placeholder 是 nowrap，360px 的手机上会「」半截字直接切掉 -->
          <span class="secret-hint">仅当机器人开启「签名校验」时需要填写；不开就留空</span>
        </div>
        <!-- 推送开关和内容选项 -->
        <div v-if="channelState[ch.key].configured" class="setting-item">
          <label>推送开关</label>
          <n-switch :value="channelState[ch.key].enabled" :disabled="channelState[ch.key].saving" @update:value="value => saveChannelPrefs(ch.key, { enabled: !!value })" />
        </div>
        <div v-if="channelState[ch.key].configured && channelState[ch.key].enabled" class="setting-item" style="flex-direction:column; align-items:stretch; gap:6px;">
          <label style="font-size:13px;color:var(--text-secondary);">推送内容</label>
          <n-checkbox-group :value="channelState[ch.key].types" :disabled="channelState[ch.key].saving" @update:value="value => saveChannelPrefs(ch.key, { types: value.map(String) })">
            <n-space>
              <n-checkbox value="push_daily" label="孕期概览" />
              <n-checkbox value="push_checkup" label="产检安排" />
              <n-checkbox value="push_reminder" label="提醒事项" />
            </n-space>
          </n-checkbox-group>
          <span style="font-size:12px;color:var(--text-secondary);">到达「每日推送时间」后，会推送上面勾选的内容（至少勾选一项，改完立即生效）</span>
        </div>
        <!-- 用药/补充提醒：是「到点单独推」，不并进每日看板，所以单列一个开关 -->
        <div v-if="channelState[ch.key].configured && channelState[ch.key].enabled" class="setting-item">
          <label>用药/补充提醒</label>
          <n-switch :value="channelState[ch.key].dose" :disabled="channelState[ch.key].saving" @update:value="value => saveChannelPrefs(ch.key, { dose: !!value })" />
          <span style="font-size:12px;color:var(--text-secondary);margin-left:8px;">按方案时间单独提醒。分次打卡只停止本次提醒，按天打卡则停止当天该项提醒。</span>
        </div>
        <div v-if="channelState[ch.key].configured && channelState[ch.key].enabled" class="setting-item">
          <label>每日推送时间</label>
          <n-time-picker :formatted-value="channelState[ch.key].time" :disabled="channelState[ch.key].saving" :clearable="false" format="HH:mm" style="width: 130px" @update:formatted-value="value => value && saveChannelPrefs(ch.key, { time: value })" />
          <span style="font-size:12px;color:var(--text-secondary);margin-left:8px;">到达该时间会自动推送，失败会自动重试</span>
        </div>
        <div class="channel-actions">
          <n-button type="primary" @click="saveChannel(ch.key)" :loading="channelState[ch.key].saving">保存</n-button>
          <n-button @click="sendChannelTest(ch.key)" :loading="channelState[ch.key].testing" :disabled="!channelState[ch.key].configured || channelState[ch.key].saving">测试发送</n-button>
          <n-button v-if="channelState[ch.key].configured" :disabled="channelState[ch.key].saving || channelState[ch.key].testing" type="warning" quaternary @click="confirmChannelClear = ch.key">清除</n-button>
        </div>
        <div v-if="confirmChannelClear === ch.key" class="pref-state pref-error" role="alert">
          确认清除{{ ch.name }}的推送配置？重新填写地址后才能继续使用。
          <n-button size="small" @click="confirmChannelClear = ''">取消</n-button>
          <n-button size="small" type="error" :disabled="channelState[ch.key].saving" @click="clearChannel(ch.key)">确认清除</n-button>
        </div>
        <div v-if="channelState[ch.key].configured" class="setting-item">
          <label>状态</label>
          <n-tag :type="channelState[ch.key].status?.success ? 'success' : 'error'" size="small">{{ channelState[ch.key].status?.message || '已配置' }}</n-tag>
        </div>
        <details class="channel-help"><summary>如何配置{{ ch.name }}？</summary><p>{{ ch.hint }}</p></details>
        </div>
      </div>

      <!-- 自定义推送出口（2026-12-22）：可增删多条，每条一个独立渠道 custom:<id> -->
      <div v-show="pushTab === 'custom'" class="section">
        <h3>自定义推送</h3>
        <CustomPushCard @configured="customConfigured = $event" @list="onCustomList" />
      </div>

      <!-- 推送记录（两个渠道合并展示，可按渠道筛选） -->
      <div v-if="anyChannelConfigured && !isWebSession" v-show="pushTab === 'history'" class="section push-history">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px;">
          <h3 style="margin:0;">
            推送记录
            <span v-if="pushLogs.length" class="push-log-count">
              共 {{ pushLogs.length }} 条<template v-if="pushLogs.length >= PUSH_LOG_LIMIT">（仅显示最近 {{ PUSH_LOG_LIMIT }} 条）</template>
              · 只保留最近 {{ PUSH_LOG_RETENTION_DAYS }} 天
            </span>
          </h3>
          <n-button size="small" @click="loadPushLogs">刷新</n-button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
          <n-radio-group v-model:value="pushLogFilter" size="small" @update:value="loadPushLogs">
            <n-radio-button value="today">今天</n-radio-button>
            <n-radio-button value="week7">近7天</n-radio-button>
            <n-radio-button value="all">全部</n-radio-button>
          </n-radio-group>
          <n-radio-group v-model:value="pushLogChannel" size="small" @update:value="loadPushLogs">
            <n-radio-button value="">全部渠道</n-radio-button>
            <n-radio-button v-for="ch in pushChannelMeta" :key="ch.key" :value="ch.key">{{ ch.name }}</n-radio-button>
            <!-- 多条自定义出口：按出口名单独筛，否则只能一起看「自定义推送」 -->
            <n-radio-button v-for="ep in customEndpoints" :key="ep.id" :value="'custom:' + ep.id">{{ ep.name }}</n-radio-button>
          </n-radio-group>
        </div>
        <div v-if="pushLogLoading" class="pref-state" role="status">正在读取推送记录…</div>
        <div v-else-if="pushLogError" class="pref-state pref-error" role="alert">{{ pushLogError }}<button type="button" class="settings-retry" @click="loadPushLogs">重试</button></div>
        <div v-else-if="pushLogs.length === 0" class="pref-state">当前筛选下暂无推送记录</div>
        <div v-else class="push-log-list">
          <div v-for="log in pushLogs" :key="log.id" class="push-log-item">
            <div class="push-log-left">
              <n-tag :bordered="false" size="small" style="background:var(--bg-elev,#f1f5f9); color:var(--text-secondary,#64748b);">{{ channelLabel(log.channel, log.channel_name) }}</n-tag>
              <n-tag :type="log.status === 'success' ? 'success' : log.status === 'failed' ? 'error' : 'default'" size="small">
                {{ log.status === 'success' ? '成功' : log.status === 'failed' ? '失败' : '等待中' }}
              </n-tag>
              <span class="push-log-type">{{ typeLabel(log.push_type) }}</span>
              <span class="push-log-content">{{ log.push_content }}</span>
            </div>
            <div class="push-log-right">
              <span class="push-log-time">{{ formatLogTime(log) }}</span>
              <n-button v-if="log.status === 'failed'" size="tiny" type="primary" text :loading="retryingId === log.id" @click="retryPush(log.id)">重试</n-button>
            </div>
            <div v-if="log.error_message" class="push-log-error">{{ log.error_message }}</div>
          </div>
        </div>
      </div>

      </div>
      <!-- 软件日志 -->
      <div v-if="!isWebSession" v-show="selected === 'logs'" class="section log-section">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <h3>软件日志</h3>
          <div class="log-actions">
            <n-button size="small" @click="loadLogs" :loading="logLoading">刷新</n-button>
            <n-button size="small" @click="confirmLogClear = true" :disabled="logLoading || !logText" type="error" ghost>清空</n-button>
          </div>
        </div>
        <div v-if="confirmLogClear" class="pref-state pref-error" role="alert">
          清空后无法恢复这些日志。
          <n-button size="small" @click="confirmLogClear = false">取消</n-button>
          <n-button size="small" type="error" @click="confirmLogClear = false; clearLogs()">确认清空日志</n-button>
        </div>
        <div v-if="logInfo" class="log-info">
          <span>PID: {{ logInfo.pid }}</span>
          <span>运行: {{ formatUptime(logInfo.uptime) }}</span>
          <span>内存: {{ logInfo.memory }}</span>
          <span>Node: {{ logInfo.node_version }}</span>
        </div>
        <div class="log-box">{{ logText || '暂无日志' }}</div>
      </div>

      <!-- 关于 -->
      <div v-show="selected === 'about'" class="section about-section">
        <h3>关于孕程记</h3>
        <div class="setting-item">
          <label>应用</label>
          <span>孕程记 (Pregnancy Journal)</span>
        </div>
        <div class="setting-item">
          <label>理念</label>
          <span>数据私有 · NAS 本地 · 零上云</span>
        </div>
        <div class="setting-item" data-testid="settings-disclaimer-row">
          <label>免责声明与隐私</label>
          <div>
            <n-button size="small" @click="openDisclaimerModal" data-testid="settings-disclaimer-open">查看</n-button>
          </div>
        </div>
        <div v-if="isWebSession" class="setting-item" data-testid="settings-web-session-row">
          <label>家庭访问</label>
          <div>
            <n-button size="small" @click="logoutWebSession" data-testid="settings-web-logout">退出登录</n-button>
          </div>
        </div>
        <div class="setting-item">
          <label>反馈</label>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <a class="feedback-link" href="mailto:celiang-xiang@foxmail.com">邮箱：celiang-xiang@foxmail.com</a>
            <a class="feedback-link" href="https://github.com/xiaoke799" target="_blank" rel="noopener">GitHub：github.com/xiaoke799</a>
            <a class="feedback-link" href="https://qm.qq.com/q/BYvbmcnI4g" target="_blank" rel="noopener">QQ群：689881692（xiaoke799 开发学习）</a>
          </div>
        </div>

        <div v-if="visibleDonateCodes.length" class="setting-item donate-item">
          <label>赞赏</label>
          <div class="donate-box">
            <div class="donate-text">
              下面是作者的<b>微信赞赏码</b>与<b>支付宝收款码</b>。孕程记完全免费开源，数据也只留在你自己的 NAS 上。<br />
              如果它帮到了你，可以请作者喝杯奶茶 ☕
            </div>
            <div class="donate-codes">
              <div v-for="c in visibleDonateCodes" :key="c.key" class="donate-code">
                <img
                  class="donate-thumb"
                  :src="c.img"
                  :alt="c.label"
                  title="点击放大"
                  @click="openDonate(c.key)"
                  @error="markDonateMissing(c.key)"
                />
                <div class="donate-label">{{ c.label }}</div>
              </div>
            </div>
            <div class="donate-hint">点击图片放大，再用对应 App 的「扫一扫」</div>
          </div>
        </div>
      </div>
      </div>
    </div>

    <!-- 赞赏码放大 -->
    <n-modal
      v-model:show="showDonateQr"
      preset="card"
      :title="activeDonate.label"
      style="max-width: 420px;"
    >
      <img class="donate-large" :src="activeDonate.img" :alt="activeDonate.label" />
      <div class="donate-modal-tip">{{ activeDonate.tip }}，或长按图片识别</div>
    </n-modal>

    <!-- 免责声明与隐私说明（唯一文案真源来自后端公开接口） -->
    <n-modal
      v-model:show="showDisclaimerModal"
      preset="card"
      title="免责声明与隐私说明"
      style="max-width: 640px;"
      data-testid="settings-disclaimer-modal"
    >
      <div style="max-height: 62vh; overflow-y: auto;" data-testid="settings-disclaimer-body">
        <p v-if="disclaimerLoading" style="margin: 12px 0; font-size: 13px; color: var(--text-hint); text-align: center;">正在加载免责声明…</p>
        <p v-else-if="disclaimerError" style="margin: 12px 0; font-size: 13px; color: #b52b2b;" role="alert">{{ disclaimerError }}</p>
        <DisclaimerContent v-else-if="disclaimerDoc" :doc="disclaimerDoc" />
      </div>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, reactive, computed, nextTick, onMounted, watch } from 'vue'
import {
  OptionsOutline, SearchOutline, CloseOutline, OpenOutline, ChevronForwardOutline,
  CalendarOutline, ColorPaletteOutline, NotificationsOutline, CloudDownloadOutline,
  ServerOutline, PhonePortraitOutline, DocumentTextOutline, InformationCircleOutline,
  SunnyOutline, MoonOutline, DesktopOutline, CheckmarkOutline, HeartOutline,
  SaveOutline, TimeOutline, FolderOpenOutline, ShieldCheckmarkOutline,
} from '@vicons/ionicons5'
import { useRouter } from 'vue-router'
import { NInput, NButton, NRadioGroup, NRadioButton, NTag, NSwitch, NCheckboxGroup, NCheckbox, NSpace, NModal, NTimePicker, useMessage } from 'naive-ui'
import dayjs from 'dayjs'
import { usePregnancyStore } from '@/stores/pregnancy'
import { useAppStore } from '@/stores/app'
import AppIcon from '@/components/common/AppIcon.vue'
import CustomPushCard from '@/components/settings/CustomPushCard.vue'
import DisclaimerContent from '@/components/web/DisclaimerContent.vue'
import StatsExportButton from '@/views/StatsView/StatsExportButton.vue'
import { webAuthState, clearWebAuthSession } from '@/utils/web-auth'
import { fetchDisclaimerDoc, type DisclaimerDoc } from '@/utils/web-disclaimer'
import { pregnancyApi } from '@/api/pregnancy'
import { exportApi } from '@/api/export'
import client from '@/api/client'
import { pushApi } from '@/api/push'
import { getApiBase } from '@/utils/api-base'
import { isValidDateStr } from '@/utils/format'
import { loadUnitPrefs, saveUnitPrefs, type UnitPrefs, type WaterUnit, type TempUnit } from '@/utils/units'
import { setWeightUnit, type WeightUnit } from '@/utils/weight-unit'
import {
  recordPrecision, setRecordPrecision, RECORD_PRECISION_OPTIONS,
  formatRecordNumber, type RecordPrecision,
} from '@/utils/record-precision'
const router = useRouter()
const unitPrefs = ref<UnitPrefs>(loadUnitPrefs())
/** 当前小数位下的实时示例，让用户切换前就能看出 0 / 1 / 2 / 3 位的差别 */
const precisionExample = computed(() => ({
  // 用 61.255 让 0/1/2/3 位分别显示 61 / 61.3 / 61.26 / 61.255，切换时一眼能看出差别
  weight: formatRecordNumber(61.255) || '61.255',
  temp: formatRecordNumber(36.55) || '36.55',
}))
function setPrecisionPref(v: RecordPrecision | string | number) {
  setRecordPrecision(Number(v))
}
function setWeightPref(v: WeightUnit | string) {
  if (v !== 'kg' && v !== 'jin') return
  setWeightUnit(v)
  unitPrefs.value = loadUnitPrefs()
}
function setWaterPref(v: WaterUnit | string) {
  if (v !== 'ml' && v !== 'l') return
  unitPrefs.value = saveUnitPrefs({ water: v })
}
function setTempPref(v: TempUnit | string) {
  if (v !== 'c' && v !== 'f') return
  unitPrefs.value = saveUnitPrefs({ temp: v })
}

const logText = ref('')
const logInfo = ref<any>(null)
const logLoading = ref(false)
const confirmLogClear = ref(false)

// 收款码图片放在 frontend/public/images/ 下（构建后是 app/ui/images/*.png），
// 用 BASE_URL 拼接，避免写死 /app/pregnancyjournal 前缀（dev 与本机预览都不带该前缀）。
// 这两张图**不入库**（.gitignore 有规则）：从仓库克隆后重新构建是没有的，
// 此时下面 v-if 会把整个「赞赏」区块隐藏掉，不会出现裂图。
const showDonateQr = ref(false)
const donateActive = ref('wechat')
const donateCodes = [
  { key: 'wechat', label: '微信赞赏码', tip: '打开微信「扫一扫」', img: `${import.meta.env.BASE_URL}images/donation_wechat.png` },
  { key: 'alipay', label: '支付宝收款码', tip: '打开支付宝「扫一扫」', img: `${import.meta.env.BASE_URL}images/donation_alipay.png` },
]
const donateFailed = ref<string[]>([])
const visibleDonateCodes = computed(() => donateCodes.filter((c) => !donateFailed.value.includes(c.key)))
const activeDonate = computed(
  () => donateCodes.find((c) => c.key === donateActive.value) || donateCodes[0],
)
function openDonate(key: string) {
  donateActive.value = key
  showDonateQr.value = true
}
function markDonateMissing(key: string) {
  if (!donateFailed.value.includes(key)) donateFailed.value.push(key)
}

async function loadLogs() {
  logLoading.value = true
  try {
    const res: any = await exportApi.getLogs()
    if (res.code === 0 && res.data) {
      logText.value = res.data.logs || ''
      logInfo.value = res.data
    }
  } catch (e: any) { logText.value = '加载失败：' + (e?.message || '未知错误') }
  logLoading.value = false
}

async function clearLogs() {
  try { await exportApi.clearLogs(); logText.value = '' }
  catch (e: any) { message.error(e?.message || '清空日志失败') }
}

function formatUptime(sec: number) {
  if (!sec) return '-'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${h}时${m}分` : `${m}分${sec % 60}秒`
}

/** 备份体积：真实占用（后端递归求和）。旧接口给的是目录项大小，永远 4 KB，没法用。 */
function fmtBytes(n: number) {
  if (!n || n < 0) return ''
  if (n >= 1024 * 1024 * 1024) return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(0)} MB`
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${n} B`
}

/** 快照时间（后端给 ISO/UTC）：显示成本地时间，恢复前确认要看的就是这个。 */
function fmtBackupTime(iso?: string | null) {
  if (!iso) return '时间未知'
  const d = dayjs(iso)
  return d.isValid() ? d.format('YYYY-MM-DD HH:mm') : String(iso)
}

/** 「这份备份多久以前」：旧快照要显眼提示，别让人以为在恢复昨天的数据。 */
function backupAgeText(b: any) {
  const iso = b?.snapshot_at || b?.created_at
  if (!iso || !dayjs(iso).isValid()) return ''
  const days = dayjs().diff(dayjs(iso), 'day')
  if (days >= 1) return `${days} 天前`
  return `${Math.max(0, dayjs().diff(dayjs(iso), 'hour'))} 小时内`
}

/** 读备份列表：后端按内容时间（data.json 的 exported_at）倒序，data[0] 就是 restore-latest 会选中的那份。 */
const backupListError = ref(false)
async function loadBackups() {
  backupsLoaded.value = false
  backupListError.value = false
  try {
    const res: any = await exportApi.backups()
    if (res.code !== 0 || !Array.isArray(res.data)) throw new Error('备份列表不可用')
    backups.value = res.data
  } catch {
    backups.value = []
    backupListError.value = true
  } finally { backupsLoaded.value = true }
}

const pregnancyStore = usePregnancyStore()
const appStore = useAppStore()

// 安全获取 message（防止在特殊上下文中失败导致整个组件崩溃）
let message: any = { success: () => {}, error: () => {}, warning: () => {}, info: () => {} }
try { message = useMessage() } catch {}

// ===== 独立 Web 访问（0.0.41） =====
const isWebSession = computed(() => webAuthState.channel === 'web')
const showDisclaimerModal = ref(false)
const disclaimerDoc = ref<DisclaimerDoc | null>(null)
const disclaimerLoading = ref(false)
const disclaimerError = ref('')

async function openDisclaimerModal(): Promise<void> {
  showDisclaimerModal.value = true
  if (disclaimerDoc.value) return
  disclaimerLoading.value = true
  disclaimerError.value = ''
  try {
    disclaimerDoc.value = await fetchDisclaimerDoc()
  } catch (e: any) {
    disclaimerError.value = e?.message || '读取免责声明失败，请稍后重试'
  } finally {
    disclaimerLoading.value = false
  }
}

async function logoutWebSession(): Promise<void> {
  try {
    const res: any = await client.post('/web-auth/logout', {})
    if (res && res.code === 0) clearWebAuthSession('')
  } catch (e: any) {
    // 401/会话已失效：全局拦截器已清本地并写入提示，直接回登录页即可。
    // 网络错误/5xx 时服务端会话可能仍有效（Cookie 是 HttpOnly，前端删不掉）：
    // 必须保留登录态并明确报错，否则用户以为退出了、刷新页面又被自动登录。
    if (!webAuthState.authenticated) return
    if (e?.response?.status === 401) {
      clearWebAuthSession('登录状态已失效，请重新登录家庭访问')
      return
    }
    try { message?.error?.('退出登录失败，请检查网络后重试') } catch { /* ignore */ }
  }
}

const dueDateMode = ref<'lmp' | 'direct'>('lmp')
const primaryDate = ref('')
const babyName = ref('')
const savingPregnancy = ref(false)
const switchingProfile = ref(false)
const profileBusy = computed(() => pregnancyStore.loading || savingPregnancy.value || switchingProfile.value)
const backingUp = ref(false)
const importing = ref(false)
const generatingPdf = ref(false)
const exportingAlbumWeekly = ref(false)
const exportingCsv = ref(false)
const exportingDiary = ref(false)
const backupResult = ref<{ success: boolean; message: string } | null>(null)

// ===== 恢复码（2026-12-07）=====
// 恢复会整库覆盖，挡的是「手滑」，所以用口令而不是身份：谁都能恢复，但得先把码敲对。
// 没设码时后端是 fail-closed（直接 403），前端这里也把按钮灰掉并引导去设码。
const hasRestoreCode = ref(true)      // 默认 true，等 status 回来再纠正（避免首屏闪一下「去设置」）
const restoreCodeInput = ref('')      // 恢复时输入的码
const showRestoreCodeEditor = ref(false)
const oldRestoreCode = ref('')
const newRestoreCode = ref('')
const savingRestoreCode = ref(false)
const confirmingReset = ref(false)      // 「忘记恢复码」的页面内二次确认
const resettingRestoreCode = ref(false)
// ===== 恢复前的二次确认（2026-12-08）=====
// 原来这里是 window.confirm(「确定要从最新备份数据恢复吗？」)。问题不在「有没有二次确认」，
// 而在**它说不出是哪一份**：真机上三份备份（9 月两份、当天一份）在列表里长得一样，
// 用户（包括我自己）把 9 月的旧备份恢复进生产库时，弹窗只问了一句「确定吗」。
// 现在把「备份名 + 快照时间 + 行数 + 体积」摆出来再确认 —— 该点取消的时候一眼就能看出来。
const confirmRestore = ref(false)      // 页面内确认面板（不用原生弹窗，自动化才验得到）
const backups = ref<any[]>([])
const backupsLoaded = ref(false)
/** 与后端 /restore-latest 同一份列表的 data[0]（后端按 snapshot_at 倒序，就是会恢复的那份） */
const latestBackup = computed(() => (backups.value.length ? backups.value[0] : null))
const latestBackupText = computed(() => {
  const b = latestBackup.value
  if (backupListError.value) return '未读取到备份，请重试'
  if (!b) return backupsLoaded.value ? '暂无备份' : '正在读取备份列表…'
  return `${b.name}（${fmtBackupTime(b.snapshot_at || b.created_at)}${b.rows != null ? `，${b.rows} 条记录` : ''}${b.size ? `，${fmtBytes(b.size)}` : ''}）`
})

/** 最新备份距今多少天（>=7 天按「旧快照」显眼提示，与后端成功消息的阈值一致） */
const latestBackupAgeDays = computed(() => {
  const iso = latestBackup.value?.snapshot_at || latestBackup.value?.created_at
  if (!iso || !dayjs(iso).isValid()) return 0
  return Math.max(0, dayjs().diff(dayjs(iso), 'day'))
})
const latestBackupIsOld = computed(() => latestBackupAgeDays.value >= 7)

// ===== 导出备份到指定位置 =====
// 与「立即备份」完全独立：立即备份照旧写到默认位置，这里是额外把它另存到用户指定目录。
const exportDir = ref('')
const exportingBackup = ref(false)
const showExportBrowser = ref(false)
const exportResult = ref<{ success: boolean; message: string } | null>(null)
const authorizedDirs = ref<any[]>([])
const defaultBackupDir = ref('')
/** 备份所在盘水位（后端 /storage-info 的 disk；探不到就是 null，界面不显示） */
const diskInfo = ref<{ total_bytes: number; free_bytes: number; used_pct: number } | null>(null)
const storageLoaded = ref(false)
const diag = ref<any>(null)
/** 文件导出权限体检：开放 API 是否可用、授权目录（运行时查询）、当前用户是否可写 */
const permStatus = ref<any>(null)
const refreshingPerm = ref(false)
const manualDir = ref('')
const checkingDir = ref(false)
// 注：这里曾用 `isAdmin` 决定「备份/导出/恢复」整块的可见性。2026-12-07 定版后
// 备份与导出对所有人开放，恢复改由「恢复码」把关（见 hasRestoreCode），因此不再需要身份状态。
// 诊断信息（diag）仍由后端按管理员裁剪，模板用 `v-if="diag"` 兜住，非管理员拿到 null 自然收起。

const currentBrowsePath = ref('/')
const dirRoots = ref<any[]>([])
const dirItems = ref<any[]>([])
const dirLoading = ref(false)
const selectedDirPath = ref('')
const currentCanRW = ref<boolean | null>(null)

const allPregnancies = ref<any[]>([])
const activePregnancyId = ref('')

// ===== 推送（企业微信 / 飞书 / 钉钉 / Bark）=====
// 各渠道的界面结构完全一致，用同一套模板 + 按渠道分片的状态渲染。
const pushChannelMeta = [
  {
    key: 'wecom' as const,
    name: '企业微信',
    icon: '💬',
    needsSecret: false,
    urlPlaceholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=xxxxxxxx',
    hint: '在企业微信群聊里点「⋯ → 群机器人 → 添加机器人」，复制它的 Webhook 地址粘贴到上面，再点「保存」即可。',
  },
  {
    key: 'feishu' as const,
    name: '飞书',
    icon: '🐦',
    needsSecret: true,
    urlPlaceholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx-xxxx-xxxx',
    hint: '在飞书群里点「设置 → 群机器人 → 添加机器人 → 自定义机器人」，复制 Webhook 地址。若机器人安全设置选了「签名校验」，请把加签密钥填到上面；选了「自定义关键词」，关键词请填「孕程记」；选了「IP 白名单」，需把 NAS 的出口 IP 加进去。',
  },
  {
    key: 'dingtalk' as const,
    name: '钉钉',
    icon: '🔹',
    needsSecret: true,
    urlPlaceholder: 'https://oapi.dingtalk.com/robot/send?access_token=xxxxxxxx',
    hint: '在钉钉群里点「群设置 → 机器人 → 添加机器人 → 自定义（Webhook 接入）」，复制 Webhook 地址。若安全设置选了「加签」，请把 SEC 开头的密钥填到上面；选了「自定义关键词」，关键词请填「孕程记」；选了「IP 白名单」，需把 NAS 的出口 IP 加进去。',
  },
  {
    key: 'bark' as const,
    name: 'Bark',
    icon: '🔔',
    needsSecret: false,
    urlPlaceholder: 'https://api.day.app/你的Key',
    hint: 'iPhone 在 App Store 安装 Bark 后打开 App，复制它给出的推送 URL（https://api.day.app/你的Key）粘贴到上面。自建 Bark 服务器的填自建地址，http/https 都可以。',
  },
]

type ChannelState = {
  url: string
  secret: string
  placeholder: string
  secretSet: boolean
  configured: boolean
  enabled: boolean
  types: string[]
  dose: boolean
  time: string
  status: any
  saving: boolean
  testing: boolean
}

const channelState = reactive<Record<string, ChannelState>>({
  wecom: { url: '', secret: '', placeholder: '', secretSet: false, configured: false, enabled: true, types: ['push_daily', 'push_checkup', 'push_reminder'], dose: true, time: '08:00', status: null, saving: false, testing: false },
  feishu: { url: '', secret: '', placeholder: '', secretSet: false, configured: false, enabled: true, types: ['push_daily', 'push_checkup', 'push_reminder'], dose: true, time: '08:00', status: null, saving: false, testing: false },
  dingtalk: { url: '', secret: '', placeholder: '', secretSet: false, configured: false, enabled: true, types: ['push_daily', 'push_checkup', 'push_reminder'], dose: true, time: '08:00', status: null, saving: false, testing: false },
  bark: { url: '', secret: '', placeholder: '', secretSet: false, configured: false, enabled: true, types: ['push_daily', 'push_checkup', 'push_reminder'], dose: true, time: '08:00', status: null, saving: false, testing: false },
})

// 自定义推送出口至少有一条时，也要让下面的「推送记录」区块出现
const customConfigured = ref(false)
// 出口列表（由卡片 emit 上来）：记录页的渠道筛选与名字都要用它
const customEndpoints = ref<any[]>([])

/** 出口列表变了（新增/删除）：当前筛的那条没了就退回「全部渠道」，否则会卡在一个空列表上 */
function onCustomList(list: any[]) {
  customEndpoints.value = list || []
  const cur = pushLogChannel.value
  if (cur.startsWith('custom:') && !customEndpoints.value.some(ep => 'custom:' + ep.id === cur)) {
    pushLogChannel.value = ''
    loadPushLogs()
  }
}

const anyChannelConfigured = computed(() =>
  customConfigured.value || pushChannelMeta.some(ch => channelState[ch.key].configured))

// 设置导航只索引功能名称，不检索用户档案、路径、密钥或日志内容。
const themes = [
  { value: 'light', label: '浅色', icon: SunnyOutline },
  { value: 'dark', label: '深色', icon: MoonOutline },
  { value: 'system', label: '跟随系统', icon: DesktopOutline },
] as const
const sectionList = [
  { key: 'profile', label: '孕期档案', icon: CalendarOutline, words: '孕期管理 孕期切换 宝宝 昵称 孕周 预产期 末次月经', desktop: false },
  { key: 'appearance', label: '外观与单位', icon: ColorPaletteOutline, words: '主题 浅色 深色 夜间 跟随系统 记录单位 体重 饮水量 体温 小数位 精度 kg 斤 ml', desktop: false },
  { key: 'export', label: '数据导出', icon: CloudDownloadOutline, words: '健康记录 CSV Excel 日记 PDF 纪念册 相册 孕周分册 统计 每日清单 下载', desktop: false },
  { key: 'backup', label: '备份与恢复', icon: ServerOutline, words: '数据库 存储', desktop: true },
  { key: 'push', label: '消息推送', icon: NotificationsOutline, words: '通知 提醒 机器人 webhook 加签', desktop: true },
  { key: 'network', label: '组网与访问', icon: PhonePortraitOutline, words: '手机 App 设备 配对 同步 冲突 对账 连接 网络', desktop: true },
  { key: 'logs', label: '软件日志', icon: DocumentTextOutline, words: '运行 日志 诊断', desktop: true },
  { key: 'about', label: '关于应用', icon: InformationCircleOutline, words: '孕程记 隐私 免责声明 反馈 联系 赞赏 开源', desktop: false },
] as const
type SettingsKey = typeof sectionList[number]['key']
const visibleNav = computed(() => sectionList.filter(item => !item.desktop || !isWebSession.value))
const selected = ref<SettingsKey>('profile')
const activeSectionName = computed(() => visibleNav.value.find(item => item.key === selected.value)?.label || '设置')
const backupOptions = [
  { key: 'create', label: '创建备份', words: '立即备份 保存位置 磁盘' },
  { key: 'schedule', label: '定时备份', words: '自动备份 周期 频率 时间' },
  { key: 'copy', label: '另存备份', words: '导出备份 目录 授权 另存 位置 NAS' },
  { key: 'restore', label: '恢复数据', words: '一键恢复 恢复码 找回 整库' },
]
const backupTab = ref('create')
const backupFeedbackTab = ref<'create' | 'restore'>('create')
const pushTab = ref('wecom')
const confirmChannelClear = ref('')
watch([pushTab, selected], () => { confirmChannelClear.value = '' })
const pushOptions = computed(() => [
  ...pushChannelMeta.map(ch => ({ key: ch.key as string, label: ch.name })),
  { key: 'custom', label: '自定义' },
  ...(anyChannelConfigured.value ? [{ key: 'history', label: '推送记录' }] : []),
])
watch(pushOptions, options => {
  if (!options.some(opt => opt.key === pushTab.value)) pushTab.value = 'wecom'
})
watch(isWebSession, web => {
  if (web && !visibleNav.value.some(x => x.key === selected.value)) selected.value = 'profile'
})
const panelRoot = ref<HTMLElement | null>(null)
const searchField = ref<HTMLInputElement | null>(null)
const searchTerm = ref('')
const query = computed(() => searchTerm.value.trim().toLowerCase())
interface SettingsMatch { key: SettingsKey; label: string; detail: string; sub: string; icon: typeof CalendarOutline }
const matches = computed(() => {
  const found: SettingsMatch[] = []
  const hit = (words: string) => words.toLowerCase().includes(query.value)
  for (const group of visibleNav.value) {
    const options = group.key === 'backup' ? backupOptions : group.key === 'push' ? pushOptions.value : []
    const specific = options.filter(x => hit(`${x.label} ${'words' in x ? x.words : ''}`))
    // 搜索分类本身时仍能回到完整面板，如「推送」不应只命中「推送记录」。
    if (group.label === query.value || group.label.replace('与', '') === query.value || (group.key === 'push' && query.value === '推送')) {
      found.push({ ...group, sub: '', detail: '' })
      continue
    }
    if (specific.length) {
      for (const opt of specific) found.push({ ...group, sub: opt.key, detail: opt.label })
    } else if (hit(`${group.label} ${group.words}`) || (group.key === 'about' && isWebSession.value && hit('退出登录 家庭访问'))
      || (group.key === 'network' && webAuthState.canManageWeb && hit('Web 访问 局域网 公网反代'))) {
      found.push({ ...group, sub: '', detail: '' })
    }
  }
  return found
})
function clearSearch() {
  searchTerm.value = ''
  searchField.value?.focus()
}
function openFirstMatch(event: KeyboardEvent) {
  if (!event.isComposing && matches.value.length) selectMatch(matches.value[0])
}
function selectMatch(match: SettingsMatch) {
  if (match.key === 'backup' && match.sub && !importing.value && !backingUp.value) backupTab.value = match.sub
  if (match.key === 'push' && match.sub) pushTab.value = match.sub
  selectSection(match.key)
}
async function selectSection(key: SettingsKey) {
  if (!visibleNav.value.some(x => x.key === key)) return
  searchTerm.value = ''
  if (key === 'network') { goNetworkSettings(); return }
  selected.value = key
  await nextTick()
  const panel = panelRoot.value
  if (!panel) return
  panel.focus({ preventScroll: true })
  if (panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: 'start' })
}
// 离开恢复区后不保留整库覆盖确认或已输入的恢复码。
watch([selected, backupTab], () => {
  confirmLogClear.value = false
  if (selected.value === 'backup' && backupTab.value === 'restore') return
  confirmRestore.value = confirmingReset.value = showRestoreCodeEditor.value = false
  restoreCodeInput.value = oldRestoreCode.value = newRestoreCode.value = ''
})

// 推送记录
const pushLogs = ref<any[]>([])
const pushLogFilter = ref<'today' | 'week7' | 'all'>('all')
const pushLogChannel = ref<string>('')
const retryingId = ref<string | null>(null)

const calculatedDueDate = computed(() => {
  if (!primaryDate.value || dueDateMode.value !== 'lmp') return ''
  return dayjs(primaryDate.value).add(280, 'day').format('YYYY-MM-DD')
})

const trimesterTagType = computed(() => {
  const t = pregnancyStore.gestationalAge?.trimester
  if (t === '孕早期') return 'warning'
  if (t === '孕中期') return 'info'
  if (t === '孕晚期') return 'error'
  return 'default'
})

watch(dueDateMode, () => {
  try { loadDateForMode() } catch {}
})

function loadDateForMode() {
  const p = pregnancyStore.currentPregnancy
  if (!p) {
    primaryDate.value = ''
    return
  }
  if (dueDateMode.value === 'lmp') {
    primaryDate.value = p.last_period_date || ''
  } else {
    primaryDate.value = p.due_date || ''
  }
}

async function loadProfile() {
  await pregnancyStore.fetchActivePregnancy()
  const p = pregnancyStore.currentPregnancy
  if (p) {
    dueDateMode.value = !p.last_period_date && p.due_date ? 'direct' : 'lmp'
    loadDateForMode()
    babyName.value = p.baby_name || ''
  }
}

onMounted(() => {
  loadProfile()
  loadAllPregnancies()
  if (isWebSession.value) return // Web 会话只保留日常与页面导出；隐藏区的加载器一律不发请求（否则会被 403）
  loadChannels()
  loadLogs()
  loadStorageInfo()
  loadRestoreCodeStatus()
  loadBackups()
  loadSchedule()
})

// 组网 / Web / 手机配对 / 数据对账统一进二级页，避免设置主页越堆越长
function goNetworkSettings(): void {
  router.push('/settings/network')
}

/** 只读状态：有没有设过恢复码（不返回码本身，也拿不到） */
async function loadRestoreCodeStatus() {
  try {
    const res: any = await exportApi.restoreCodeStatus()
    if (res.code === 0 && res.data) hasRestoreCode.value = !!res.data.has_code
  } catch { /* 拿不到就保持默认 true，恢复时后端仍会兜底 403 */ }
}

function toggleRestoreCodeEditor() {
  showRestoreCodeEditor.value = !showRestoreCodeEditor.value
  if (!showRestoreCodeEditor.value) { oldRestoreCode.value = ''; newRestoreCode.value = '' }
}

async function handleSaveRestoreCode() {
  const code = (newRestoreCode.value || '').trim()
  if (!code) return
  if (!/^[A-Za-z0-9]{4,20}$/.test(code)) {
    message.warning('恢复码只能用字母和数字，4–20 位')
    return
  }
  savingRestoreCode.value = true
  try {
    const res: any = await exportApi.setRestoreCode(code, hasRestoreCode.value ? oldRestoreCode.value.trim() : undefined)
    if (res.code === 0) {
      hasRestoreCode.value = true
      // 保存期间切走时，不能将已经清掉的输入再次回填。
      if (selected.value === 'backup' && backupTab.value === 'restore' && showRestoreCodeEditor.value) restoreCodeInput.value = code
      oldRestoreCode.value = ''
      newRestoreCode.value = ''
      showRestoreCodeEditor.value = false
      message.success('恢复码已保存')
    } else {
      message.error(res.message || '保存失败')
    }
  } catch (e: any) {
    message.error(e?.message || '保存失败（原恢复码可能不对）')
  }
  savingRestoreCode.value = false
}

/**
 * 忘记恢复码：清空（后端只允许管理员）。
 * 清空后回到「没设码」——**仍然不能恢复**，必须先重设一个，所以这里顺手把编辑面板打开。
 * 二次确认用页面内的一行按钮，不用 window.confirm：原生弹窗会阻塞渲染、自动化也点不动。
 * 不做前端身份判断：不是管理员会被后端 403 挡回，文案直接给用户看。
 */
async function doResetRestoreCode() {
  resettingRestoreCode.value = true
  try {
    const res: any = await exportApi.resetRestoreCode()
    if (res.code === 0) {
      hasRestoreCode.value = false
      restoreCodeInput.value = ''
      oldRestoreCode.value = ''
      newRestoreCode.value = ''
      confirmingReset.value = false
      showRestoreCodeEditor.value = true      // 直接把「设置恢复码」摊开，少点一次
      message.success(res.message || '恢复码已清空，请设置一个新的')
    } else {
      message.error(res.message || '重置失败')
    }
  } catch (e: any) {
    message.error(e?.message || '重置失败（需要管理员权限）')
  }
  resettingRestoreCode.value = false
}

async function loadAllPregnancies() {
  try {
    const res: any = await pregnancyApi.list()
    if (res.code === 0) {
      allPregnancies.value = res.data?.items || res.data || []
      const active = allPregnancies.value.find((p: any) => p.is_active)
      if (active) activePregnancyId.value = active.id
    }
  } catch {
    // 忽略
  }
}

async function switchPregnancy(id: string) {
  if (profileBusy.value || !id || id === pregnancyStore.currentPregnancy?.id) return
  switchingProfile.value = true
  try {
    await pregnancyStore.activatePregnancy(id)
    if (pregnancyStore.currentPregnancy?.id !== id) {
      message.error('未能核对当前档案，请刷新后再试')
      await loadAllPregnancies()
      return
    }
    activePregnancyId.value = id
    if (pregnancyStore.currentPregnancy) {
      // ⚠️ 必须按当前模式回填（loadDateForMode），不能无脑取 last_period_date：
      //    后端 PUT 会双向派生（给了 LMP 就重算预产期、给了预产期就反推 LMP），
      //    所以两个字段都有值。若「直接填预产期」模式下把 LMP 填进标着「预产期」的框，
      //    用户看着是错的；再点一次保存就会被当成新预产期写回去 ⇒ 孕周整体差 280 天。
      loadDateForMode()
      babyName.value = pregnancyStore.currentPregnancy.baby_name || ''
    }
    await loadAllPregnancies()
    message.success('已切换孕期')
  } catch {
    message.error('切换失败')
  } finally { switchingProfile.value = false }
}

// ========== 孕期管理 ==========
async function savePregnancy() {
  if (savingPregnancy.value || switchingProfile.value || pregnancyStore.loading || pregnancyStore.loadError) return
  const profile = pregnancyStore.currentPregnancy
  const name = babyName.value.trim()
  const previousDate = dueDateMode.value === 'lmp' ? profile?.last_period_date : profile?.due_date
  if (primaryDate.value && !isValidDateStr(primaryDate.value)) {
    message.warning('请选择有效的日期')
    return
  }
  if (previousDate && !primaryDate.value) {
    message.warning('请选择日期，原日期不会被直接清空')
    return
  }
  if (!profile && dueDateMode.value === 'lmp' && !primaryDate.value && !name) {
    message.warning('请输入末次月经日期或宝宝昵称')
    return
  }
  if (dueDateMode.value === 'direct' && !primaryDate.value) {
    message.warning('请输入预产期日期')
    return
  }
  const payload: { last_period_date?: string; due_date?: string; baby_name?: string } = {}
  // 后端会根据日期反推另一日期；只改昵称时不要重算医生校正过的预产期。
  if (primaryDate.value && primaryDate.value !== previousDate) {
    if (dueDateMode.value === 'lmp') payload.last_period_date = primaryDate.value
    else payload.due_date = primaryDate.value
  }
  if (name !== (profile?.baby_name || '')) payload.baby_name = name
  if (!Object.keys(payload).length) { message.info('没有需要保存的修改'); return }
  savingPregnancy.value = true
  try {
    const response: any = profile?.id ? await pregnancyApi.update(profile.id, payload) : await pregnancyApi.create(payload)
    const expectedId = profile?.id || response?.data?.id
    await pregnancyStore.fetchActivePregnancy()
    const saved = pregnancyStore.currentPregnancy
    if (!saved || (expectedId && saved.id !== expectedId) || (saved.baby_name || '') !== name
      || (payload.due_date && saved.due_date !== payload.due_date)
      || (payload.last_period_date && saved.last_period_date !== payload.last_period_date)) {
      message.warning('保存请求已提交，但未能核对最新档案，请刷新确认')
      return
    }
    loadDateForMode()
    babyName.value = saved.baby_name || ''
    await loadAllPregnancies()
    message.success(profile ? '孕期信息已更新' : '孕期档案创建成功')
  } catch {
    message.error('保存失败，请重试')
  } finally { savingPregnancy.value = false }
}

// ========== 目录浏览器 ==========
const canNavigateUp = computed(() => currentBrowsePath.value !== '/' && currentBrowsePath.value.length > 1)

// 可选起点一览：用户授权目录 / 应用共享目录 / 存储卷（没授权任何目录时的兜底）。
// 不再单独排一行「根目录按钮」——集合与这里完全一致，两排只会显得重复。
const quickDirs = computed(() => dirRoots.value)

async function loadDirRoots() {
  dirLoading.value = true
  try {
    const res: any = await exportApi.browseDir('/')
    if (res.code === 0 && res.data) {
      // 语义化名字来自 /permission-status（见 refreshAuthDirs 建立的 dirSemantic），
      // browse-dir 只返回内部路径，这里按 path 贴回展示名。
      dirRoots.value = (res.data.roots || []).map((r: any) => ({ ...r, semantic: dirSemantic.value[r.path] || '' }))
      if (dirRoots.value.length > 0) {
        currentBrowsePath.value = dirRoots.value[0].path
        currentCanRW.value = dirRoots.value[0].canRW || false
        await loadDirItems(currentBrowsePath.value)
      }
    }
  } catch (e) { console.error('loadDirRoots:', e); dirRoots.value = [] }
  dirLoading.value = false
}

async function navigateTo(dirPath: string) {
  if (!dirPath) return
  currentBrowsePath.value = dirPath
  selectedDirPath.value = dirPath
  const root = dirRoots.value.find((r: any) => r.path === dirPath || dirPath.startsWith(r.path))
  currentCanRW.value = root ? root.canRW : null
  await loadDirItems(dirPath)
}

async function loadDirItems(dirPath: string) {
  dirLoading.value = true
  try {
    const res: any = await exportApi.browseDir(dirPath)
    if (res.code === 0 && res.data) {
      dirItems.value = res.data.items || []
      if (res.data.canRW !== undefined) currentCanRW.value = res.data.canRW
      if (!dirRoots.value.length && res.data.roots) dirRoots.value = res.data.roots
    }
  } catch (e) { console.error('loadDirItems:', e); dirItems.value = [] }
  dirLoading.value = false
}

function navigateUp() {
  const parts = currentBrowsePath.value.split('/').filter(Boolean)
  parts.pop()
  navigateTo('/' + parts.join('/') || '/')
}

function selectDir(path: string) { selectedDirPath.value = path }

// ========== 导出备份到指定位置 ==========
/** 目录内部路径 → 语义化展示路径（官方要求页面别直接展示 /vol1/...）。
 *  开放 API 不可用时为空，模板会自动退回显示真实路径，不影响功能。 */
const dirSemantic = ref<Record<string, string>>({})
const exportDirSemantic = computed(() => dirSemantic.value[exportDir.value] || '')

/** 读取「默认备份落点 + 用户已授权目录」。
 *  授权目录有两个来源，缺一不可：
 *    ① 启动时注入的 TRIM_DATA_ACCESSIBLE_PATHS（同步、但授权后要重启才更新）；
 *    ② 运行时调飞牛开放 API 查（`/permission-status`，授权后点「刷新」即可，不重启）。
 *  ② 不可用时（非 fnOS / scope 未生效）自动退回 ①，功能不会因此不可用。 */
async function loadStorageInfo() {
  try {
    const res: any = await exportApi.storageInfo()
    if (res.code === 0 && res.data) {
      defaultBackupDir.value = res.data.default_backup_dir || ''
      authorizedDirs.value = res.data.authorized_dirs || []
      diskInfo.value = res.data.disk || null
      diag.value = res.data.diag || null
    }
  } catch (e) {
    console.error('loadStorageInfo:', e)
  }
  storageLoaded.value = true
  await refreshAuthDirs(false)
}

/** 拉一次权限体检。force=true 跳过后端 8s 缓存（用户刚授权完点时用）。 */
async function refreshAuthDirs(force = false) {
  if (refreshingPerm.value) return
  refreshingPerm.value = true
  try {
    const res: any = await exportApi.permissionStatus(force)
    if (res.code === 0 && res.data) {
      permStatus.value = res.data
      if (Array.isArray(res.data.items)) {
        // 只把「确实存在」的目录当可用项；用户级可写与 app 级可写都要过，
        // 但开放 API 不可用时 user_can_write 是 null，不能当成「不可写」。
        authorizedDirs.value = res.data.items.map((it: any) => ({
          path: it.path,
          name: it.name,
          canRW: it.app_can_write !== false && it.user_can_write !== false,
          exists: it.exists,
          semantic: it.semantic || '',
          userCanWrite: it.user_can_write,
          source: it.source,
        }))
        // 目录浏览器（browse-dir）只给内部路径；这里把语义化名字按路径贴回去，
        // 让「推荐位置」和「导出到」都显示用户能看懂的名字。
        const map: Record<string, string> = {}
        for (const it of res.data.items) if (it.semantic) map[it.path] = it.semantic
        // 应用共享目录不在授权列表里（它是系统给的），单独贴一次，
        // 否则「共享-pregnancyjournal」这一项只能显示 /vol1/@appshare/... 这种内部路径。
        if (res.data.share_dir && res.data.share_semantic) map[res.data.share_dir] = res.data.share_semantic
        dirSemantic.value = map
        dirRoots.value = dirRoots.value.map((r: any) => ({ ...r, semantic: map[r.path] || r.semantic || '' }))
        // 授权目录若是在应用启动之后才加的（环境变量没赶上），browse-dir 返回的 roots 里就没有它，
        // 「推荐位置」只剩共享目录和整卷 —— 用户会觉得「我授权了却选不到」。
        // 用 permission-status 刚读到的实时授权目录补齐这一排。
        for (const d of authorizedDirs.value) {
          if (!d.exists) continue
          if (dirRoots.value.some((r: any) => r.path === d.path)) continue
          dirRoots.value.push({ path: d.path, canRW: d.canRW, semantic: map[d.path] || '', name: d.name })
        }
      }
    }
  } catch (e) {
    console.error('refreshAuthDirs:', e)
  } finally {
    refreshingPerm.value = false
  }
}

async function toggleExportBrowser() {
  if (showExportBrowser.value) {
    showExportBrowser.value = false
    return
  }
  showExportBrowser.value = true
  selectedDirPath.value = exportDir.value
  currentCanRW.value = null
  if (!dirRoots.value.length) {
    await loadDirRoots()
  }
  if (exportDir.value) {
    currentBrowsePath.value = exportDir.value
    await loadDirItems(exportDir.value)
  }
}

/** 点「推荐位置」里的快捷目录：直接选定并进入 */
function pickQuickDir(d: any) {
  if (!d || d.canRW === false) return
  exportDir.value = d.path
  navigateTo(d.path)
}

function confirmExportDir() {
  const p = selectedDirPath.value || currentBrowsePath.value
  if (!p) return
  exportDir.value = p
  showExportBrowser.value = false
}

/** 手动填路径：交给后端做真实写入测试，写得进去才认（ACL 就是授权凭证） */
async function applyManualDir() {
  const p = manualDir.value.trim()
  if (!p) return
  checkingDir.value = true
  try {
    const res: any = await exportApi.trustDir(p)
    if (res.code === 0) {
      exportDir.value = res.data?.dir || p
      manualDir.value = ''
      message.success('目录可写，已选为导出位置')
      loadStorageInfo()
    } else {
      message.error(res.message || '该目录不可用')
    }
  } catch (e: any) {
    message.error('检查失败：' + (e?.message || ''))
  }
  checkingDir.value = false
}

async function handleExportBackup() {
  if (!exportDir.value) {
    message.warning('请先选择导出目录')
    return
  }
  exportingBackup.value = true
  exportResult.value = null
  try {
    const res: any = await exportApi.backup(exportDir.value)
    if (res.code === 0) {
      const where = res.data?.dir || exportDir.value
      exportResult.value = {
        success: true,
        message: `导出完成！共 ${res.data?.total_rows || 0} 条记录、${res.data?.files?.total || 0} 个文件。位置：${where}`,
      }
      message.success('备份已导出')
      loadStorageInfo()
    } else {
      exportResult.value = { success: false, message: res.message || '导出失败' }
      message.error('导出失败')
    }
  } catch (e: any) {
    exportResult.value = { success: false, message: '导出失败: ' + (e?.message || '') }
    message.error('导出失败')
  }
  exportingBackup.value = false
}

// ========== 定时全量备份（2026-12-23） ==========
// 用户反馈：硬盘坏了 → 数据与同盘备份一起没。这里把「完整备份」按频率自动写到用户指定目录。
// 配置与状态都在后端（services/backup-schedule.js），本页只读配置 + 保存 + 触发一次。
type SchedFrequency = 'daily' | 'weekly' | 'every_n_days'
type SchedForm = {
  enabled: boolean
  frequency: SchedFrequency
  weekday: number
  every_days: number
  time: string
  dir: string
  keep: number
}
const weekdayOptions = [
  { value: 1, label: '周一' }, { value: 2, label: '周二' }, { value: 3, label: '周三' },
  { value: 4, label: '周四' }, { value: 5, label: '周五' }, { value: 6, label: '周六' },
  { value: 7, label: '周日' },
]
const schedStatus = ref<any>(null)
const schedLoading = ref(true)
const schedLoadError = ref(false)
const savedSchedule = ref('')
let scheduleRequest = 0
let targetRequest = 0
const schedForm = reactive<SchedForm>({
  enabled: false, frequency: 'daily', weekday: 1, every_days: 3, time: '03:30', dir: '', keep: 3,
})
/** 落点体检（后端 inspectBackupTarget）：same_disk 三态 true/false/null（null=判断不了，不提示） */
const schedTarget = reactive<{ same_disk: boolean | null; target_base: string; target_is_default: boolean; target_allowed: boolean }>({
  same_disk: null, target_base: '', target_is_default: true, target_allowed: true,
})
const schedManualDir = ref('')
const scheduleDirty = computed(() => !!savedSchedule.value &&
  (JSON.stringify(schedForm) !== savedSchedule.value || !!schedManualDir.value.trim()))
const schedCheckingDir = ref(false)
const schedSaving = ref(false)
const schedRunning = ref(false)
const schedResult = ref<{ success: boolean; message: string } | null>(null)

const schedDirText = computed(() => {
  const d = schedForm.dir
  if (d) return dirSemantic.value[d] || d
  return defaultBackupDir.value ? `默认位置（${defaultBackupDir.value}）` : '默认位置'
})

function applySchedTarget(data: any) {
  if (!data) return
  schedTarget.same_disk = data.same_disk === true ? true : (data.same_disk === false ? false : null)
  schedTarget.target_base = data.target_base || ''
  schedTarget.target_is_default = data.target_is_default !== false
  schedTarget.target_allowed = data.target_allowed !== false
}

/** applyConfig=true：连同表单一起回填（首次加载 / 保存后）；false：只刷新状态（立即执行后） */
function applySchedData(data: any, applyConfig = true) {
  if (!data) return
  schedStatus.value = data
  if (!applyConfig || !data.config) return
  targetRequest++
  applySchedTarget(data)
  const c = data.config
  schedForm.enabled = !!c.enabled
  schedForm.frequency = (c.frequency || 'daily') as SchedFrequency
  schedForm.weekday = Number(c.weekday) || 1
  schedForm.every_days = Number(c.every_days) || 3
  schedForm.time = c.time || '03:30'
  schedForm.dir = c.dir || ''
  schedForm.keep = Number(c.keep) || 3
  savedSchedule.value = JSON.stringify(schedForm)
}

async function loadSchedule(applyConfig = true) {
  const seq = ++scheduleRequest
  if (applyConfig) {
    schedLoading.value = true
    schedLoadError.value = false
  }
  try {
    const res: any = await exportApi.getBackupSchedule()
    if (seq !== scheduleRequest) return
    if (res?.code !== 0 || !res.data?.config) throw new Error('配置读取失败')
    applySchedData(res.data, applyConfig)
  } catch {
    if (seq !== scheduleRequest) return
    if (applyConfig) schedLoadError.value = true
    else message.warning('备份状态未能刷新，请稍后重新查看')
  } finally {
    if (seq === scheduleRequest) schedLoading.value = false
  }
}

/** 表单里换了目录（还没保存）：只向后端预览「是否同盘 / 在不在授权范围」，不落盘 */
async function previewSchedDir(dirVal: string) {
  const seq = ++targetRequest
  // 切换目录后先撤掉旧盘的提示，避免网络出错时仍显示「不在同一个存储空间」。
  applySchedTarget({})
  try {
    const res: any = await exportApi.getBackupSchedule(dirVal, true)
    if (seq !== targetRequest || dirVal !== schedForm.dir) return
    if (res.code === 0 && res.data) applySchedTarget(res.data)
  } catch {
    if (seq === targetRequest) message.warning('无法核对目标目录，保存时会再次检查')
  }
}

function setSchedDir(dirVal: string) {
  schedForm.dir = dirVal
  previewSchedDir(dirVal)
}

/** 手动填路径：先走 /trust-dir 做真实写入测试（写得进去才认），再选为定时备份目录 */
async function applySchedManualDir() {
  const p = schedManualDir.value.trim()
  if (!p) return
  schedCheckingDir.value = true
  try {
    const res: any = await exportApi.trustDir(p)
    if (res.code === 0) {
      schedManualDir.value = ''
      setSchedDir(res.data?.dir || p)
      message.success('目录可写，已选为定时备份位置')
      loadStorageInfo()
    } else {
      message.error(res.message || '该目录不可用')
    }
  } catch (e: any) {
    message.error('检查失败：' + (e?.message || ''))
  }
  schedCheckingDir.value = false
}

async function saveSchedule() {
  if (schedSaving.value || schedRunning.value || schedLoading.value || schedLoadError.value || !savedSchedule.value || schedCheckingDir.value) return
  if (schedManualDir.value.trim()) { message.warning('请先检查并使用填写的路径，或清空该输入框'); return }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(schedForm.time || '')) {
    message.warning('时间格式应为 HH:MM（例如 03:30）')
    return
  }
  if (schedForm.frequency === 'every_n_days' && (!Number.isInteger(Number(schedForm.every_days)) || Number(schedForm.every_days) < 2 || Number(schedForm.every_days) > 30)) {
    message.warning('每隔天数需为 2–30 的整数')
    return
  }
  if (!Number.isInteger(Number(schedForm.keep)) || Number(schedForm.keep) < 1 || Number(schedForm.keep) > 10) {
    message.warning('保留份数需为 1–10 的整数')
    return
  }
  schedSaving.value = true
  scheduleRequest++
  schedResult.value = null
  try {
    const res: any = await exportApi.saveBackupSchedule({
      enabled: !!schedForm.enabled,
      frequency: schedForm.frequency,
      weekday: Number(schedForm.weekday) || 1,
      every_days: Number(schedForm.every_days) || 3,
      time: schedForm.time,
      dir: schedForm.dir || '',
      keep: Number(schedForm.keep) || 3,
    })
    if (res.code === 0 && res.data?.config) {
      applySchedData(res.data, true)
      message.success(res.message || '定时备份已保存')
    } else {
      schedResult.value = { success: false, message: res.message || '保存失败' }
      message.error(res.message || '保存失败')
    }
  } catch (e: any) {
    schedResult.value = { success: false, message: '保存失败：' + (e?.message || '') }
    message.error('保存失败')
  }
  schedSaving.value = false
}

async function runScheduleNow() {
  if (schedRunning.value || schedSaving.value || schedLoading.value || schedCheckingDir.value || schedLoadError.value || !savedSchedule.value) return
  if (scheduleDirty.value) { message.warning('请先保存设置，再执行定时备份'); return }
  schedRunning.value = true
  schedResult.value = null
  try {
    const res: any = await exportApi.runBackupScheduleNow()
    if (res.code === 0) {
      const where = res.data?.dir || schedTarget.target_base || ''
      schedResult.value = {
        success: true,
        message: `定时备份完成！共 ${res.data?.total_rows || 0} 条记录、${res.data?.files?.total || 0} 个文件。位置：${where}`,
      }
      message.success('定时备份已完成')
      loadBackups()          // 新生成的 backup_sched_* 也会进备份列表（一键恢复认得它）
      loadStorageInfo()      // 备份会吃掉盘，水位顺手刷新
      loadSchedule(false)    // 只刷新状态（上次结果 / 下次时间），不动表单
    } else {
      schedResult.value = { success: false, message: res.message || '定时备份失败' }
      message.error(res.message || '定时备份失败')
    }
  } catch (e: any) {
    schedResult.value = { success: false, message: '定时备份失败：' + (e?.message || '') }
    message.error('定时备份失败')
  }
  schedRunning.value = false
}

function fmtScheduleTime(iso?: string | null) {
  if (!iso || !dayjs(iso).isValid()) return '—'
  return dayjs(iso).format('YYYY-MM-DD HH:mm')
}

// ========== 数据管理 ==========
async function handleBackup() {
  backingUp.value = true
  backupFeedbackTab.value = 'create'
  backupResult.value = null
  try {
    // 不传目录 = 后端按「用户指定 > 共享目录/backups > …」自动挑落点（与 /backup 的注释一致）
    const res: any = await exportApi.backup()
    if (res.code === 0) {
      const dirPath = res.data?.dir || '未知路径'
      backupResult.value = { success: true, message: `备份完成！共 ${res.data?.total_rows || 0} 条记录，${res.data?.files?.total || 0} 个文件。备份位置：${dirPath}，请手动复制该备份文件到安全位置保存。` }
      message.success('备份成功')
      loadBackups()          // 刚建的这份马上成为「将恢复到」的目标，列表要跟着变
      loadStorageInfo()      // 备份会吃掉盘，水位顺手刷新
    } else {
      backupResult.value = { success: false, message: res.message || '备份失败' }
      message.error('备份失败: ' + (res.message || ''))
    }
  } catch (e: any) {
    backupResult.value = { success: false, message: '备份失败: ' + (e?.message || '') }
    message.error('备份失败')
  }
  backingUp.value = false
}

async function handleRestoreLatest() {
  // 第一道：码必填（按钮已灰，回车键也能触发）；第二道是页面内确认面板（见 doRestoreLatest）
  const code = (restoreCodeInput.value || '').trim()
  if (!code) { message.warning('请先输入恢复码'); return }
  await loadBackups()          // 点下去现取一次，确认面板要显示的就是马上要恢复的那份
  if (selected.value !== 'backup' || backupTab.value !== 'restore' || !restoreCodeInput.value) return
  if (backupListError.value || !latestBackup.value) {
    message.warning(backupListError.value ? '未能读取备份列表，请重试' : '暂无可恢复的备份')
    return
  }
  confirmRestore.value = true
}

async function doRestoreLatest() {
  const code = (restoreCodeInput.value || '').trim()
  if (!code) { message.warning('请先输入恢复码'); confirmRestore.value = false; return }
  importing.value = true
  backupFeedbackTab.value = 'restore'
  backupResult.value = null
  try {
    const res: any = await exportApi.restoreLatest(code)
    if (res.code === 0) {
      confirmRestore.value = false
      backupResult.value = { success: true, message: res.message || '恢复成功！页面将刷新...' }
      message.success('恢复成功，正在刷新...')
      setTimeout(() => window.location.reload(), 1500)
    } else {
      backupResult.value = { success: false, message: res.message || '恢复失败' }
      message.error('恢复失败: ' + (res.message || ''))
    }
  } catch (e: any) {
    // 403 时后端 message 已是人话（「恢复码不对，已取消恢复」/「还没设置恢复码…」），直接展示
    const msg = e?.message || '恢复失败'
    backupResult.value = { success: false, message: msg }
    message.error(msg)
  }
  importing.value = false
}

/**
 * 导出下载（手机端友好）
 *
 * 先向服务端「预检」有没有数据（只数条数、不生成文件），有数据再把**接口地址直接交给浏览器**：
 * 服务端响应带 `Content-Disposition: attachment`，这是各端（含手机 WebView / 系统浏览器）
 * 都认的标准下载路径，安装包里的 WebView 会把下载交给系统处理。
 *
 * 为什么不再走 fetch + Blob + <a download>：手机端 WebView 对 blob 下载支持很差 ——
 * 典型表现就是「点了没反应」或「提示成功但找不到文件」（电脑端一直正常，所以很难发现）。
 */
async function exportViaDownload(opts: {
  endpoint: string
  params: Record<string, any>
  emptyTip: string
  okTip: string
  /** check=1 预检返回 over_limit 时的提示（后端只回标志，不回文案）。 */
  overLimitTip?: (data: any) => string
}): Promise<void> {
  try {
    const check: any = await client.get(opts.endpoint, { params: { ...opts.params, check: 1 } })
    if (!check || check.code !== 0) {
      message.warning(check?.message || opts.emptyTip)
      return
    }
    // 🔴 预检通过 ≠ 能下载：相册 PDF 超限（over_limit）时 check=1 仍回 code 0，
    //    真下载才回 code 1001 的 JSON。若这里不拦，会弹「已开始生成并下载」，
    //    而用户只拿到一个装着错误提示的文件，永远看不到「请分批导出」。
    if (check.data?.over_limit) {
      message.warning(opts.overLimitTip
        ? opts.overLimitTip(check.data)
        : '要导出的数据量过大，请分批导出后再试')
      return
    }
    if (!Number(check.data?.count)) {
      message.warning(opts.emptyTip)
      return
    }
    const qs = new URLSearchParams(
      Object.entries(opts.params)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => [k, String(v)])
    ).toString()
    const url = `${getApiBase()}${opts.endpoint}${qs ? '?' + qs : ''}`
    // 用隐藏链接点一下即可触发下载：同源 + attachment 响应头，不会把当前页面导航走
    const a = document.createElement('a')
    a.href = url
    a.rel = 'noopener'
    a.style.display = 'none'
    document.body.appendChild(a)
    a.click()
    document.body.removeChild(a)
    message.success(opts.okTip)
  } catch (e: any) {
    message.error('导出失败: ' + (e?.message || ''))
  }
}

async function handleExportCsv() {
  if (!pregnancyStore.currentPregnancy?.id) { message.warning('请先创建孕期档案'); return }
  exportingCsv.value = true
  try {
    await exportViaDownload({
      endpoint: '/export/csv',
      params: { pregnancy_id: pregnancyStore.currentPregnancy.id },
      emptyTip: '还没有健康记录，先去记录几笔再导出',
      okTip: '已开始下载 CSV，稍等片刻（文件在浏览器的下载列表里）',
    })
  } finally {
    exportingCsv.value = false
  }
}

async function handleExportDiaryPdf() {
  if (!pregnancyStore.currentPregnancy?.id) { message.warning('请先创建孕期档案'); return }
  exportingDiary.value = true
  try {
    await exportViaDownload({
      endpoint: '/export/diary-pdf',
      params: { pregnancy_id: pregnancyStore.currentPregnancy.id },
      emptyTip: '还没有写日记，先记几篇再导出',
      okTip: '已开始生成并下载日记 PDF，稍等片刻',
    })
  } finally {
    exportingDiary.value = false
  }
}

async function handleGeneratePdf() {
  if (!pregnancyStore.currentPregnancy?.id) {
    message.warning('请先创建孕期档案')
    return
  }
  generatingPdf.value = true
  try {
    await exportViaDownload({
      endpoint: '/export/album-pdf',
      params: { pregnancy_id: pregnancyStore.currentPregnancy.id },
      emptyTip: '相册里还没有照片，先上传几张再生成',
      okTip: '已开始生成并下载纪念册 PDF，照片较多时需要等一会儿',
      overLimitTip: (d: any) =>
        `照片太多，一次生成预计占用约 ${d?.est_peak_mb ?? '较多'}MB 内存，可能拖垮 NAS。` +
        '请分批导出（每次约 80 张以内，可用孕期周数筛选）',
    })
  } finally {
    generatingPdf.value = false
  }
}

/**
 * 相册按孕周分册：整本 /export/album-pdf 有 400MB 内存闸门，大相册走这条逐册生成，
 * 服务端只归档不合并，用户拿到 ZIP 后想合成月册可自行用桌面端工具。
 */
async function handleExportAlbumWeekly() {
  if (!pregnancyStore.currentPregnancy?.id) { message.warning('请先创建孕期档案'); return }
  exportingAlbumWeekly.value = true
  try {
    await exportViaDownload({
      endpoint: '/export/album-weekly-zip',
      params: { pregnancy_id: pregnancyStore.currentPregnancy.id },
      emptyTip: '相册里还没有照片，先上传几张再生成',
      okTip: '已开始逐周生成并下载 ZIP，照片较多时需要等一会儿',
    })
  } finally {
    exportingAlbumWeekly.value = false
  }
}

// ========== 推送渠道（企业微信 / 飞书）==========
async function loadChannel(chKey: string) {
  const st = channelState[chKey]
  try {
    const res: any = await pushApi.getChannelConfig(chKey as any)
    const d = res?.data || {}
    st.configured = !!d.configured
    st.enabled = d.enabled !== false
    if (d.url_placeholder) st.placeholder = d.url_placeholder
    st.secretSet = !!d.secret_set
    const types: string[] = []
    if (d.push_daily !== false) types.push('push_daily')
    if (d.push_checkup !== false) types.push('push_checkup')
    if (d.push_reminder !== false) types.push('push_reminder')
    st.types = types
    st.dose = d.push_dose !== false
    st.time = d.push_time || '08:00'
    // 地址与密钥不回显，输入框留空（重新填写才会覆盖）
    st.url = ''
    st.secret = ''
    st.status = d.status || null
  } catch {
    // 忽略
  }
}

const channelLoading = ref(false)
const channelError = ref(false)
async function loadChannels() {
  channelLoading.value = true
  channelError.value = false
  try {
    const res: any = await pushApi.getChannels()
    if (!Array.isArray(res?.data)) throw new Error('未能读取推送设置')
    for (const ch of res.data) {
      const st = channelState[ch.channel]
      if (!st) continue
      st.configured = !!ch.configured
      st.enabled = ch.enabled !== false
      if (ch.url_placeholder) st.placeholder = ch.url_placeholder
      st.secretSet = !!ch.secret_set
      const types: string[] = []
      if (ch.push_daily !== false) types.push('push_daily')
      if (ch.push_checkup !== false) types.push('push_checkup')
      if (ch.push_reminder !== false) types.push('push_reminder')
      st.types = types
      st.dose = ch.push_dose !== false
      st.time = ch.push_time || '08:00'
      st.status = ch.status || null
    }
  } catch {
    channelError.value = true
  } finally {
    channelLoading.value = false
  }
  loadPushLogs()
}

/** 保存地址（重新填写时才带地址；地址留空则只保存当前偏好） */
async function saveChannel(chKey: string) {
  const st = channelState[chKey]
  if (st.saving || st.testing) return
  confirmChannelClear.value = ''
  if (!st.url.trim() && !st.configured) {
    message.warning('请输入 Webhook URL')
    return
  }
  st.saving = true
  try {
    const payload: any = {
      enabled: st.enabled,
      push_daily: st.types.includes('push_daily'),
      push_checkup: st.types.includes('push_checkup'),
      push_reminder: st.types.includes('push_reminder'),
      push_dose: st.dose !== false,
      push_time: st.time,
    }
    if (st.url.trim()) payload.webhook_url = st.url.trim()
    if (st.secret.trim()) payload.secret = st.secret.trim()

    const res: any = await pushApi.saveChannelConfig(chKey as any, payload)
    if (res.code === 0) {
      // 配置一定已保存；测试发送可能因网络抖动失败，用 warning 区分提示
      if (res.data && res.data.test_failed) message.warning(res.message || '配置已保存，但测试发送失败')
      else message.success(res.message || '保存成功')
      if (st.url.trim()) st.configured = true
      await loadChannel(chKey)
    } else {
      message.error(res.message || '保存失败')
    }
  } catch (e: any) {
    message.error('保存失败: ' + (e?.message || ''))
  }
  st.saving = false
}

async function sendChannelTest(chKey: string) {
  const st = channelState[chKey]
  st.testing = true
  try {
    const res: any = await pushApi.sendTest(chKey as any)
    if (res.code === 0) message.success(res.message || '测试消息已发送到群聊，请查看')
    else message.error(res.message || '发送失败')
  } catch (e: any) {
    message.error('发送失败: ' + (e?.message || ''))
  }
  st.testing = false
}

async function clearChannel(chKey: string) {
  const st = channelState[chKey]
  if (confirmChannelClear.value !== chKey || st.saving || st.testing) return
  confirmChannelClear.value = ''
  st.saving = true
  const meta = pushChannelMeta.find(c => c.key === chKey)
  try {
    const res: any = await pushApi.saveChannelConfig(chKey as any, { webhook_url: '' })
    if (res.code === 0) {
      st.configured = false
      st.status = null
      st.url = ''
      st.secret = ''
      st.secretSet = false
      message.info(res.message || `已清除${meta?.name || ''}配置`)
      loadPushLogs()
    } else {
      message.error(res.message || '操作失败')
    }
  } catch (e: any) {
    message.error('操作失败: ' + (e?.message || ''))
  } finally { st.saving = false }
}

async function saveChannelPrefs(chKey: string, patch: Partial<Pick<ChannelState, 'enabled' | 'types' | 'dose' | 'time'>>) {
  const st = channelState[chKey]
  if (!st.configured || st.saving) return
  const next = { ...st, ...patch }
  if (next.enabled && !next.types.length) { message.warning('至少选择一项每日推送内容'); return }
  st.saving = true
  try {
    const res: any = await pushApi.saveChannelConfig(chKey as any, {
      enabled: next.enabled,
      push_checkup: next.types.includes('push_checkup'),
      push_daily: next.types.includes('push_daily'),
      push_reminder: next.types.includes('push_reminder'),
      push_dose: next.dose !== false,
      push_time: next.time,
    })
    if (res?.code !== 0) throw new Error('保存失败')
    Object.assign(st, patch)
  } catch {
    message.error('推送设置未能确认，仍显示上次保存的值，请刷新后核对')
  } finally { st.saving = false }
}

// ========== 推送记录 ==========
// 一次最多取多少条（与后端默认一致）。应用每天推送，「全部」拿全量会把页面撑爆，
// 所以这里显式限量，并在标题处注明「仅显示最近 N 条」。
const PUSH_LOG_LIMIT = 300
// 后端只保留最近 30 天的推送记录（push-engine.js 的 PUSH_LOG_RETENTION_DAYS），
// 这里仅用于把策略告诉用户 —— 免得他们以为旧记录丢了。
const PUSH_LOG_RETENTION_DAYS = 30

let pushLogRequest = 0
const pushLogLoading = ref(false)
const pushLogError = ref('')
async function loadPushLogs() {
  const seq = ++pushLogRequest
  pushLogLoading.value = true
  pushLogError.value = ''
  pushLogs.value = []
  try {
    const res: any = await pushApi.getLogs(pushLogFilter.value, pushLogChannel.value as any, PUSH_LOG_LIMIT)
    if (seq !== pushLogRequest) return
    if (!Array.isArray(res?.data)) throw new Error('记录格式不正确')
    pushLogs.value = res.data
  } catch {
    if (seq === pushLogRequest) pushLogError.value = '推送记录读取失败，请重新加载。'
  } finally {
    if (seq === pushLogRequest) pushLogLoading.value = false
  }
}

async function retryPush(logId: string) {
  retryingId.value = logId
  try {
    const res: any = await pushApi.retry(logId)
    if (res.code === 0) { message.success(res.message || '重试成功'); loadPushLogs() }
    else message.warning(res.message || '重试失败')
  } catch (e: any) { message.error(e?.message || '重试失败') }
  finally { retryingId.value = null }
}

function channelLabel(ch?: string, name?: string): string {
  // 显示名由后端给（channel_name）：自定义出口要显示用户自己填的名字。
  // 以前这里只能拿 key、统一写成「自定义推送」—— 一条出口时无感，多条时
  // 「哪条失败了」在记录页里根本分不清（这恰恰是多出口才暴露的问题）。
  if (name) return name
  if (ch && ch.startsWith('custom:')) return '自定义推送'
  const map: Record<string, string> = { wecom: '企业微信', feishu: '飞书', dingtalk: '钉钉', bark: 'Bark' }
  return map[ch || 'wecom'] || (ch || '企业微信')
}

function typeLabel(type: string): string {
  const map: Record<string, string> = { daily: '每日看板', test: '测试', checkup: '产检提醒', reminder: '提醒' }
  return map[type] || type
}

function formatLogTime(log: { pushed_at?: string; created_at?: string }): string {
  if (!log) return ''
  // ⚠️ push_log 两个时间字段都是【本地时间】字符串，一律用裸 dayjs 解析：
  //   · pushed_at  —— 推送成功后 localStamp() 写（重启去重 LIKE '今天%' 依赖本地日期）
  //   · created_at —— recordPushLog() 显式传入 localStamp()，同样不是 UTC
  //     （push-engine.js 的 INSERT 与两条降级 SQL 都带 created_at 列，从不落到表的
  //      DEFAULT (datetime('now'))；后端筛选/清理也用 localStamp() 同格式比较）
  //   0.0.35 曾把 created_at 误当 UTC 走 parseServerTime，导致「待推送 / 失败」
  //   （pushed_at 为 NULL）的记录显示快 8 小时；0.0.34 的本地解析本来是对的。
  const raw = log.pushed_at || log.created_at
  if (!raw) return ''
  const d = dayjs(raw)
  if (!d.isValid()) return String(raw)
  return d.format('MM-DD HH:mm')
}

</script>

<style scoped>
.settings-view {
  max-width: 1080px; padding: 20px 18px 32px; margin: 0 auto; container: settings / inline-size;
  color: var(--text-color); --pref-gap: 16px;
}
.preferences-head, .preferences-brand, .pref-search, .pref-search button,
.settings-matches button, .preferences-nav button, .pref-segments, .channel-actions, .log-actions, .log-info {
  display: flex; align-items: center; gap: 10px;
}
.preferences-head { justify-content: space-between; gap: 8px 16px; flex-wrap: wrap; margin-bottom: var(--pref-gap); }
.preferences-brand h1 { font-size: 24px; font-weight: 750; margin: 0; letter-spacing: .02em; }
.preferences-mark, .pref-icon, .profile-avatar, .backup-card-icon {
  display: grid; place-items: center; width: 38px; height: 38px; flex: none; border-radius: 13px;
  color: var(--rose-ink); background: var(--bg-tint-pink);
}
.preferences-mark { background: var(--nav-active-bg); }
.preferences-mark svg, .pref-icon svg, .backup-card-icon svg { width: 22px; height: 22px; }
.pref-search { gap: 8px; width: min(100%, 354px); min-height: 44px; padding: 0 10px 0 14px; background: var(--bg-card); border-radius: 14px; border: 1px solid var(--border-color); color: var(--text-secondary); }
.pref-search svg, .settings-matches svg { width: 19px; height: 19px; flex: none; }
.pref-search input { min-width: 0; flex: 1; padding: 8px 0; border: 0; background: transparent; color: var(--text-color); font: inherit; outline: none; }
.pref-search input::placeholder { color: var(--text-hint); }
.pref-search input::-webkit-search-cancel-button { display: none; }
.pref-search:focus-within { border-color: var(--primary-color); box-shadow: 0 0 0 3px var(--focus-ring-color); }
.pref-search button { background: transparent; border: 0; color: inherit; padding: 8px; }
.settings-view :is(button, summary, a):focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }
.preferences-body { display: grid; grid-template-columns: minmax(0,1fr); gap: var(--pref-gap); align-items: start; }
.settings-sections { min-width: 0; outline: none; scroll-margin-top: 12px; }
.preferences-group { display: grid; gap: var(--pref-gap); grid-template-columns: minmax(0,1fr); }
.section, .preferences-nav, .settings-matches {
  background: var(--bg-card); min-width: 0; border: 1px solid var(--border-color);
  box-shadow: var(--shadow-sm); border-radius: 20px; padding: 22px; overflow-wrap: anywhere;
}
.section h3 { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 9px; margin: 0 0 16px; font-size: 17px; font-weight: 700; }
.section h3::before { content: ''; width: 4px; height: 16px; background: var(--primary-color); border-radius: 6px; }
.pref-note { margin-left: auto; border-radius: 12px; background: var(--bg-tint-mint); color: var(--success-ink); font-size: 12px; font-weight: 500; padding: 4px 9px; }
.preferences-nav { display: grid; grid-template-columns: repeat(4,minmax(0,1fr)); padding: 10px; gap: 6px; }
.preferences-nav button, .settings-matches button, .theme-choices button, .pref-segments button {
  position: relative; color: var(--text-secondary); font: inherit; font-weight: 550; cursor: pointer;
  border-radius: 14px; background: transparent; border: 1px solid transparent; padding: 9px 10px;
}
.preferences-nav button { flex-direction: column; justify-content: center; gap: 6px; padding: 10px 2px; font-size: 13px; min-width: 0; }
.preferences-nav button[data-group='network'] .pref-icon, .preferences-nav button[data-group='export'] .pref-icon { background: var(--bg-tint-blue); color: var(--info-ink); }
.preferences-nav button[data-group='appearance'] .pref-icon, .preferences-nav button[data-group='about'] .pref-icon { background: var(--bg-tint-blue); color: var(--lilac-ink); }
.preferences-nav button[data-group='backup'] .pref-icon, .preferences-nav button[data-group='logs'] .pref-icon { background: var(--bg-tint-mint); color: var(--success-ink); }
.preferences-nav button[data-group='push'] .pref-icon { color: var(--warning-ink); background: var(--bg-tint-cream); }
.preferences-nav button[aria-current='true'] { color: var(--rose-ink); background: var(--nav-active-bg); font-weight: 700; }
.preferences-nav button[aria-current='true'] .pref-icon { background: var(--primary-color); color: var(--text-inverse); }
.external-mark { position: absolute; top: 8px; right: 8px; width: 14px; height: 14px; color: var(--text-secondary); }
.settings-matches p { color: var(--text-secondary); margin: 0 0 10px; font-size: 13px; }
.settings-matches button { width: 100%; min-height: 52px; text-align: left; color: var(--text-color); }
.settings-matches button + button { border-top: 1px solid var(--divider-color); }
.settings-matches button small { color: var(--text-secondary); font-size: 13px; }
.settings-matches svg:first-child { color: var(--rose-ink); }
.settings-matches svg:last-child { width: 15px; margin-left: auto; }
@media (hover: hover) {
  .preferences-nav button:hover, .settings-matches button:hover, .pref-segments button:hover { background-color: var(--tint-hover); }
  .theme-choices button:hover { border-color: var(--primary-soft); }
}
@container settings (min-width: 571px) and (max-width: 799px) {
  .preferences-nav { gap: 5px; padding: 8px; }
  .preferences-nav button { flex-direction: row; justify-content: flex-start; padding: 8px 10px; gap: 9px; }
  .pref-icon { width: 32px; height: 32px; border-radius: 10px; }
  .pref-icon svg { width: 19px; height: 19px; }
  .external-mark { position: static; flex: none; margin-left: -4px; width: 12px; }
  .preferences-nav button[data-group='network'] { padding-right: 2px; }
}
@container settings (min-width: 800px) {
  .preferences-body { grid-template-columns: 210px minmax(0,1fr); gap: 20px; }
  .preferences-nav { position: sticky; top: 16px; grid-template-columns: 1fr; max-height: calc(100vh - 32px); overflow-y: auto; }
  .preferences-nav button { padding: 9px 12px; font-size: 14px; flex-direction: row; justify-content: flex-start; gap: 12px; }
  .external-mark { position: static; margin-left: auto; }
}
.settings-view .web-session-limited { margin: 0 0 12px; padding: 12px 16px; border-radius: 14px; line-height: 1.65; color: var(--info-ink); background: var(--bg-tint-blue); }
.pref-state { margin: 0 0 14px; padding: 12px 14px; border-radius: 12px; color: var(--text-secondary); background: var(--bg-color); font-size: 14px; }
.pref-error { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; background: var(--bg-tint-danger); color: var(--error-ink); }
.settings-retry { border: none; padding: 6px 10px; min-height: 40px; background: transparent; color: var(--rose-ink); cursor: pointer; }
.setting-item { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--border-color, #e2e8f0); }
.setting-item:last-child { border-bottom: none; }
.setting-item label { min-width: 72px; color: var(--text-secondary, #64748b); font-size: 14px; flex-shrink: 0; }
.feedback-link { color: var(--primary-color, #c44680); text-decoration: none; font-size: 14px; transition: opacity .15s; word-break: break-all; }
.feedback-link:hover { text-decoration: underline; opacity: .82; }

/* 赞赏码 */
.donate-item { align-items: flex-start; }
.donate-box { display: flex; flex-direction: column; gap: 8px; }
.donate-text { font-size: 13px; line-height: 1.7; color: var(--text-secondary, #64748b); }
.donate-codes { display: flex; gap: 16px; flex-wrap: wrap; }
.donate-code { display: flex; flex-direction: column; align-items: center; gap: 6px; }
.donate-label { font-size: 12px; color: var(--text-secondary, #64748b); }
.donate-thumb {
  width: 160px; height: 160px; object-fit: contain; cursor: zoom-in;
  border: 1px solid var(--border-color, #e2e8f0); border-radius: 10px;
  background: var(--bg-card, #fff); transition: transform .15s, box-shadow .15s;
}
.donate-thumb:hover { transform: scale(1.03); box-shadow: 0 4px 14px rgba(0,0,0,.12); }
.donate-hint { font-size: 12px; color: var(--text-hint, #94a3b8); }
.donate-large { width: 100%; max-width: 340px; margin: 0 auto; display: block; border-radius: 10px; }
.donate-modal-tip { margin-top: 10px; text-align: center; font-size: 13px; color: var(--text-secondary, #64748b); }
.setting-hint, .settings-view .form-hint-text { font-size: 12.5px; color: var(--text-secondary); margin: 0; line-height: 1.65; }
.settings-view .setting-hint { margin-top: 12px; }
.pregnancy-status {
  display: flex; align-items: center; justify-content: space-between; gap: 18px 24px; flex-wrap: wrap;
  background: linear-gradient(115deg, var(--bg-tint-pink), var(--bg-tint-blue));
  border-radius: 16px; padding: 20px; margin-bottom: 20px; border: 1px solid var(--border-color-soft);
}
.profile-identity { display: flex; align-items: center; gap: 12px; flex: 1 1 140px; min-width: 0; }
.profile-identity > div, .status-item { display: flex; flex-direction: column; min-width: 0; gap: 5px; }
.profile-identity strong { font-size: 18px; line-height: 1.4; overflow-wrap: anywhere; }
.profile-avatar { width: 48px; height: 48px; color: var(--primary-color); background: var(--bg-card); box-shadow: var(--shadow-xs); border-radius: 16px; }
.profile-avatar svg { width: 27px; height: 27px; }
.status-row, .gestational-info { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.status-row { gap: 14px 26px; }
.status-label { font-size: 12px; color: var(--text-secondary); }
.status-item strong { font-size: 16px; }
.pregnancy-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.pregnancy-form > :first-child, .form-actions { grid-column: 1 / -1; }
.form-group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.form-actions { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 14px; border-top: 1px solid var(--divider-color); padding-top: 18px; }
.form-actions :deep(.n-button) { margin-left: auto; min-height: 44px; border-radius: 12px; }
.calculated-due { font-size: 13px; color: var(--text-secondary); }
.calculated-due strong { color: var(--rose-ink); font-size: 15px; margin-left: 6px; }
.profile-section :deep(.n-radio-group), .unit-section :deep(.n-radio-group) { display: flex; align-self: flex-start; min-width: 0; max-width: 100%; }
.profile-section :deep(.n-radio-button), .unit-section :deep(.n-radio-button) { display: inline-flex; align-items: center; justify-content: center; min-height: 40px; }
.unit-section .form-group { display: grid; grid-template-columns: minmax(80px, 1fr) auto; align-items: center; gap: 4px 12px; padding: 14px 0; border-top: 1px solid var(--divider-color); }
.unit-section .form-group > .form-hint-text { grid-column: 1 / -1; }
.unit-section .form-group > .form-label { font-size: 15px; color: var(--text-color); }
.unit-section .form-hint-text[data-testid] { background: var(--bg-tint-blue); color: var(--info-ink); border-radius: 10px; padding: 8px 12px; }
.theme-choices { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 12px; }
.theme-choices button { min-width: 0; border-color: var(--border-color); padding: 9px; }
.theme-choices button[aria-pressed='true'] { border-color: var(--primary-color); box-shadow: inset 0 0 0 1px var(--primary-color); background: var(--tint-hover); }
.theme-caption { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; gap: 6px; margin-top: 9px; font-size: 14px; color: var(--text-color); }
.theme-caption svg { width: 17px; height: 17px; }
.theme-tick { display: grid; place-items: center; width: 22px; height: 22px; position: absolute; top: 6px; right: 6px; border-radius: 50%; background: var(--primary-color); color: var(--text-inverse); }
.theme-tick svg { width: 15px; height: 15px; }
/* 缩略图模拟两种固定外观，不能随当前主题反转。 */
.theme-sample { display: grid; grid-template-columns: 23% 1fr; grid-template-rows: 2fr 1fr 1fr; gap: 5px 8px; height: 68px; border-radius: 9px; padding: 10px; background: var(--gradient-dawn); }
.theme-dark .theme-sample { background: linear-gradient(120deg, #291e38, #14142a); }
.theme-system .theme-sample { background: linear-gradient(115deg, var(--primary-50) 49.5%, #221c34 50%); }
.theme-sample i { background: currentColor; opacity: .22; border-radius: 5px; color: #8b7b9f; }
.theme-sample i:first-child { grid-row: 1 / -1; opacity: .34; }
.theme-sample i:nth-child(2) { background: var(--accent-warm); opacity: .8; }
.theme-sample i:last-child { width: 68%; }
.form-label { font-size: 14px; font-weight: 600; color: var(--text-secondary, #64748b); }
.date-input {
  width: 100%; height: 40px; padding: 0 12px;
  border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px;
  font-size: 15px; color: var(--text-color, #1e293b);
  background: var(--bg-elev, #ffffff); outline: none; transition: border-color 0.2s; box-sizing: border-box;
}
.date-input:focus { border-color: var(--primary-color, #c44680); box-shadow: 0 0 0 2px var(--focus-ring-color, rgba(196,70,128,.15)); }
.date-input::-webkit-calendar-picker-indicator { cursor: pointer; }
.pregnancy-item {
  width: 100%; font: inherit; color: var(--text-color); background: var(--bg-card); text-align: left;
  display: flex; align-items: center; flex-wrap: wrap; gap: 12px; padding: 10px 12px;
  border-radius: 8px; cursor: pointer; transition: background-color 0.2s, border-color 0.2s;
  border: 2px solid transparent; margin-bottom: 4px;
}
.pregnancy-item:hover { background: var(--tint-hover, rgba(232,160,191,0.05)); }
.pregnancy-item.active { border-color: var(--primary-color, #c44680); background: var(--tint-active, rgba(232,160,191,0.1)); }
.log-box {
  background: #1e1e2e;
  color: #a6e3a1;
  border-radius: 8px;
  padding: 12px;
  font-family: "Cascadia Code", "Fira Code", monospace;
  font-size: 11px;
  line-height: 1.5;
  max-height: 300px;
  overflow-y: auto;
  white-space: pre-wrap;
  word-break: break-all;
}
.pregnancy-name { font-weight: 600; }
.pregnancy-due { color: var(--text-secondary, #64748b); font-size: 13px; flex: 1; }

.log-info, .channel-actions, .log-actions { flex-wrap: wrap; }
.log-info { padding: 10px 0; color: var(--text-secondary); font-size: 12px; }
.channel-actions { margin-top: 12px; }
.channel-help { margin-top: 16px; padding: 0 14px; background: var(--bg-tint-blue); border-radius: 12px; }
.channel-help summary { min-height: 44px; line-height: 1.6; padding-block: 11px; font-size: 13px; color: var(--info-ink); cursor: pointer; }
.channel-help p { padding-bottom: 14px; margin: 0; color: var(--text-secondary); font-size: 13px; line-height: 1.75; }
.wecom-section :deep(.n-tag__content) { white-space: normal; overflow-wrap: anywhere; }
.pref-segments { flex-wrap: wrap; gap: 6px; }
.pref-segments button { min-height: 44px; background: var(--bg-color); color: var(--text-secondary); font-size: 13px; flex: 1 0 auto; border: 1px solid var(--border-color); border-radius: 12px; }
.pref-segments button[aria-pressed='true'] { background: var(--nav-active-bg); border-color: var(--primary-soft); color: var(--rose-ink); font-weight: 650; }
.pref-segments .channel-dot { display: inline-block; width: 7px; height: 7px; margin-right: 5px; border-radius: 50%; background: var(--success-color); }
.push-history :deep(.n-radio-group) { display: flex; flex-wrap: wrap; row-gap: 6px; max-width: 100%; }
.push-history :deep(.n-radio-button) { max-width: 100%; height: auto; min-height: 36px; white-space: normal; overflow-wrap: anywhere; }
.download-row { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; border-top: 1px solid var(--divider-color); padding: 16px 0; }
.download-row > div { display: flex; flex-direction: column; gap: 4px; flex: 1 1 190px; }
.download-row strong { font-size: 15px; font-weight: 600; }
.download-row > div span { font-size: 13px; color: var(--text-secondary); }
.download-row :deep(.n-button), .channel-actions :deep(.n-button) { min-height: 42px; border-radius: 11px; }
.export-section .setting-hint { padding: 10px 12px; border-radius: 10px; background: var(--bg-tint-blue); color: var(--info-ink); }
.backup-overview { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%,190px),1fr)); padding: 16px; border-radius: 14px; background: linear-gradient(125deg, var(--bg-tint-mint),var(--bg-tint-blue)); gap: 14px 22px; margin-bottom: 14px; }
.backup-overview > div { display: flex; flex-direction: column; gap: 5px; font-variant-numeric: tabular-nums; }
.backup-overview span { color: var(--text-secondary); font-size: 12px; }
.disk-meter { height: 5px; background: var(--border-color); border-radius: 8px; overflow: hidden; }
.disk-meter i { display: block; height: 100%; border-radius: inherit; background: var(--accent-mint); }
.disk-meter.low i { background: var(--warning-color); }
.backup-tabs { margin-bottom: 16px; }
.backup-tabs button:disabled { opacity: .65; cursor: wait; }
.backup-section :is(.export-card,.schedule-card) { display: grid; grid-template-columns: minmax(0,1fr); }
.backup-card-title svg { width: 20px; height: 20px; margin-right: 8px; vertical-align: -4px; color: var(--info-ink); }
.backup-section .schedule-row :is(input, select) { min-height: 38px; }
.backup-section .export-input { max-width: 100%; min-height: 38px; }
.backup-section .export-target-path { overflow-wrap: anywhere; }
.backup-section .backup-card-icon { background: var(--bg-card); color: var(--info-ink); }
.backup-section .backup-card-desc { color: var(--text-secondary); line-height: 1.7; margin: 6px 0; font-size: 13px; }
.backup-section .restore-zone { background: var(--bg-tint-cream); }
.restore-zone .backup-card-icon, .restore-zone .backup-card-title { color: var(--warning-ink); }
.restore-zone .restore-code-tip, .backup-section .backup-stale-note { color: var(--warning-ink); }
.restore-zone .restore-code-confirm { background: var(--bg-tint-danger); color: var(--error-ink); border-color: var(--error-color); }
.backup-card .db-nav-btn, .backup-card .db-confirm-btn { min-height: 38px; }
.backup-card .db-nav-btn { color: var(--text-color); }
.backup-card .db-confirm-btn { color: var(--text-inverse); background: var(--primary-color); }
.backup-card .db-confirm-btn:hover:not(:disabled) { background: var(--primary-color-hover); }
.backup-section .backup-card > .n-button { min-height: 44px; border-radius: 12px; }
.about-section .setting-item { gap: 8px 16px; padding: 14px 0; }
.about-section .setting-item > label { min-width: 110px; font-weight: 600; }
.about-section .setting-item > div { min-width: 0; flex: 1 1 250px; }
.about-section .feedback-link { color: var(--info-ink); }
/* 状态行的 n-tag 常常是一长串（"已配置，可正常推送（每日 08:00） · 最近成功：…"），
   n-tag 默认不换行、flex 里又不收缩，会把整页撑出横向滚动。
   允许它在行内换行；放不下时整行折行（配合 .setting-item 的 flex-wrap）。 */
.wecom-section .n-tag { max-width: 100%; white-space: normal; height: auto; min-height: 24px; }
.wecom-section .n-tag .n-tag__content { white-space: normal; word-break: break-all; }

/* 推送记录列表：**在区域内滚动**，不把设置页无限拉长（与 .preset-picker-body 同为 55vh）。
   · max-height + overflow-y ⇒ 条数再多也只占这么高，列表内部上下滑动；
   · scrollbar-gutter: stable ⇒ 预留滚动条宽度，从「今天」切到「全部」时卡片不会左右跳；
   · overscroll-behavior: contain ⇒ 滚到底不会把整页带着一起滚（手机端尤其明显）。 */
.push-log-list {
  display: flex; flex-direction: column; gap: 6px;
  max-height: 55vh;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding-right: 2px;
  overscroll-behavior: contain;
}
.push-log-count { margin-left: 6px; font-size: 12px; font-weight: 400; color: var(--text-hint, #94a3b8); }
.push-log-item { background: var(--bg-color-2, #f8fafc); border-radius: 8px; padding: 10px 12px; font-size: 13px; }
.push-log-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .push-log-type { font-weight: 500; color: var(--text-color, #333); font-size: 12px; }
  .push-log-content { color: var(--text-secondary, #666); font-size: 12px; max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.push-log-right { display: flex; align-items: center; gap: 8px; margin-top: 4px; justify-content: flex-end; }
.push-log-time { color: var(--text-secondary); font-size: 12px; }
.push-log-error { color: var(--error-ink); font-size: 12px; margin-top: 4px; }

.dir-browser-inline {
  border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; overflow: hidden;
  background: var(--bg-color-2, #fafbfc); margin-top: 6px;
}
/* 旧「备份/恢复目录选择器」的样式已随 2026-10-15 死代码清理一并移除（模板已无对应 class）。 */
.db-path {
  display: flex; align-items: center; gap: 6px;
  padding: 7px 12px; font-size: 13px; color: var(--text-secondary, #475569);
  border-bottom: 1px solid var(--border-color, #e2e8f0); background: var(--bg-elev, #ffffff);
}
.db-path-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-path-tag { flex-shrink: 0; font-size: 12px; }
.db-rw-ok { color: #16a34a; font-weight: 600; }
.db-rw-no { color: var(--error-ink, #dc2626); font-weight: 600; }
.db-loading, .db-empty {
  padding: 24px; text-align: center; color: #94a3b8; font-size: 13px;
}
.db-list { max-height: 200px; overflow-y: auto; }
.db-item {
  padding: 8px 14px; cursor: pointer; display: flex; align-items: center; gap: 6px;
  font-size: 13.5px; border-bottom: 1px solid var(--bg-color-2, #f1f5f9); transition: background 0.15s;
}
.db-item:hover { background: var(--bg-tint-blue, #eff6ff); }
.db-item.ro { opacity: 0.55; }
.db-bar {
  display: flex; justify-content: space-between; align-items: center;
  padding: 8px 12px; border-top: 1px solid var(--border-color, #e2e8f0); background: var(--bg-color-2, #f8fafc);
}
.db-nav-btn {
  padding: 5px 14px; border: 1px solid var(--border-color-strong, #cbd5e1); border-radius: 6px;
  background: var(--bg-elev, #ffffff); cursor: pointer; font-size: 12.5px;
}
.db-nav-btn:hover:not(:disabled) { background: var(--bg-color-2, #f1f5f9); }
.db-nav-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.db-confirm-btn {
  padding: 5px 16px; border: none; border-radius: 6px;
  background: #2563eb; color: white; cursor: pointer; font-size: 12.5px; font-weight: 600;
}
.db-confirm-btn:hover:not(:disabled) { background: #1d4ed8; }
.db-confirm-btn:disabled { opacity: 0.4; cursor: not-allowed; }

/* 快捷目录选择区 */
.db-quick-select {
  padding: 10px 12px;
  background: linear-gradient(135deg, var(--bg-tint-blue, #f0f9ff), var(--bg-tint-pink, #faf5ff));
  border-bottom: 1px solid var(--border-color, #e2e8f0);
}
.db-quick-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--indigo-ink, #6366f1);
  text-transform: uppercase;
  letter-spacing: 0.5px;
  margin-bottom: 8px;
}
.db-quick-list {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.db-quick-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 7px 14px;
  border: 1.5px solid var(--border-color, #c7d2fe);
  border-radius: 10px;
  background: var(--bg-elev, #ffffff);
  cursor: pointer;
  font-size: 13px;
  transition: all 0.2s;
  position: relative;
}
.db-quick-btn:hover { border-color: #818cf8; background: var(--bg-tint-blue, #eef2ff); transform: translateY(-1px); box-shadow: 0 2px 8px rgba(99,102,241,0.15); }
.db-quick-btn.accessible { border-color: #a5b4fc; }
.db-quick-btn.accessible:hover, .db-quick-btn.accessible.active { border-color: #6366f1; background: var(--bg-tint-pink, #ede9fe); }
.db-quick-btn.share { border-color: #93c5fd; }
.db-quick-btn.share:hover, .db-quick-btn.share.active { border-color: #3b82f6; background: var(--bg-tint-blue, #dbeafe); }
.db-quick-btn.volume { border-color: #86efac; }
.db-quick-btn.volume:hover, .db-quick-btn.volume.active { border-color: #22c55e; background: var(--bg-tint-mint, #dcfce7); }
.db-quick-btn.active { font-weight: 600; box-shadow: 0 0 0 2px rgba(99,102,241,0.3); }
.db-quick-btn.ro { opacity: 0.5; cursor: not-allowed; }
.db-quick-icon { font-size: 16px; }
.db-quick-name { font-weight: 500; color: var(--text-color, #334155); }
.db-quick-desc { font-size: 10px; color: #94a3b8; }

/* 简化备份恢复 */
.backup-simple { display: flex; flex-direction: column; gap: 12px; }
.backup-card {
  display: flex; align-items: flex-start; gap: 14px;
  /* 360px 手机上「图标 + 正文 + 按钮」一行塞不下：正文曾被压到 ~150px，
     「将恢复到 backup_2026-12-09T21-00-01」被折成一字一行（CS-32）。
     基础样式就允许换行，窄屏时按钮整块掉到下一行、右对齐。 */
  flex-wrap: wrap; row-gap: 12px;
  padding: 14px 16px; border-radius: 14px;
  background: var(--bg-color); border: 1px solid var(--border-color);
}
.backup-card-icon { font-size: 28px; flex-shrink: 0; }
/* 正文给一个 240px 的下限：不够就换行，而不是把正文压成一条竖缝 */
.backup-card-body { flex: 1 0 240px; min-width: 0; }
.backup-card > .n-button { margin-left: auto; }
.backup-card-title { font-size: 15px; font-weight: 600; color: var(--text-color, #1e293b); }
.backup-card-desc { font-size: 12px; color: var(--text-hint, #94a3b8); margin-top: 2px; line-height: 1.4; }
.backup-result {
  padding: 10px 14px; border-radius: 8px; font-size: 13px; line-height: 1.5;
  word-break: break-all;
}
.backup-result.success { background: var(--bg-tint-mint, #f0fdf4); color: var(--success-ink, #166534); border: 1px solid var(--bg-tint-mint, #bbf7d0); }
.backup-result.error { background: var(--bg-tint-danger, #fef2f2); color: var(--error-ink, #991b1b); border: 1px solid #fecaca; }

/* ===== 导出备份到指定位置 ===== */
.backup-path-hint { margin-top: 4px; font-size: 12px; color: var(--text-secondary, #64748b); word-break: break-all; }
.backup-path-hint code { background: var(--bg-color-2, #f1f5f9); padding: 1px 5px; border-radius: 4px; font-size: 11.5px; color: var(--text-secondary, #475569); }
/* 恢复码：一行输入 + 一行可展开的「设置/修改」，窄屏不挤 */
.restore-code-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
/* 恢复码输入框：窄屏（360px）时不许被「修改恢复码」按钮挤成 71px —— 那会把 placeholder 切掉半截。
   flex 给 basis 180 + min-width 150，让整行换行而不是压缩输入框（CS-32）。 */
.restore-code-input { flex: 0 1 180px; min-width: 150px; }
.secret-hint { font-size: 12px; color: var(--text-hint, #94a3b8); line-height: 1.6; }
.restore-code-tip { margin-top: 6px; font-size: 12px; color: var(--warning-color, #f59e0b); }
.restore-code-forgot { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.restore-code-forgot-note { font-size: 12px; color: var(--text-hint); }
.restore-code-confirm { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; padding: 8px; border-radius: 8px; background: var(--bg-color-2, #f8fafc); font-size: 12px; color: var(--text-secondary); }
/* 恢复的二次确认：面板要能放下「备份名 + 时间 + 行数 + 体积」一整句，所以是竖排 */
.restore-confirm { align-items: flex-start; flex-direction: column; border: 1px solid var(--warning-color, #f59e0b); background: var(--bg-color-2, #fffbeb); }
.restore-confirm > div { line-height: 1.7; color: var(--text-color, #1e293b); }
.restore-confirm > div > div, .restore-confirm .n-button { align-self: flex-start; }
/* 备份旧 / 磁盘紧：同一套「这条要当心」的语气，别让它们看起来像普通提示 */
.backup-stale-hint { background: var(--bg-color-2, #fffbeb); border-left: 3px solid var(--warning-color, #f59e0b); padding-left: 8px; border-radius: 6px; }
.backup-stale-note { display: block; margin-top: 4px; font-size: 12px; color: var(--warning-color, #b45309); }
.restore-code-editor { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; padding: 8px; border-radius: 8px; background: var(--bg-color-2, #f8fafc); }

.export-card { align-items: flex-start; }
.export-target {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px;
}
.export-target-label { font-size: 12.5px; color: var(--text-secondary, #64748b); }
.export-target-path {
  font-size: 12.5px; color: var(--text-color, #1e293b); background: var(--bg-card, #fff);
  border: 1px solid var(--border-color, #e2e8f0); border-radius: 6px; padding: 4px 10px;
  max-width: 100%; word-break: break-all;
}
.export-target-path.empty { color: var(--text-hint, #94a3b8); font-style: italic; }

.export-manual { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
.export-input {
  flex: 1 1 190px; min-width: 0; padding: 5px 10px; font-size: 12.5px;
  border: 1px solid var(--border-color, #cbd5e1); border-radius: 6px;
  background: var(--bg-card, #fff); color: var(--text-color, #1e293b);
}
.export-input:focus { outline: none; border-color: #6366f1; box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.15); }

.export-guide {
  margin-top: 10px; padding: 10px 12px; border-radius: 8px;
  background: var(--bg-tint-cream, #fffbeb); border: 1px solid #fde68a;
  font-size: 12.5px; color: var(--warning-ink, #92400e); line-height: 1.6;
}
.export-guide code { background: var(--bg-tint-cream, #fef3c7); padding: 1px 5px; border-radius: 4px; }
/* 已经读到授权目录时，这条从「警示黄」降级成「信息蓝」—— 它不是问题，只是入口提示 */
.export-guide-ok {
  background: var(--bg-tint-blue, #eff6ff);
  border-color: #bfdbfe;
  color: var(--info-ink, #1e40af);
}
.export-guide .db-nav-btn { margin: 0 4px; }

/* 授权目录排查区 */
.export-diag {
  margin-top: 10px; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px;
  background: var(--bg-color-2, #f8fafc); overflow: hidden;
}
.export-diag > summary {
  padding: 9px 12px; cursor: pointer; color: var(--text-secondary, #475569); font-size: 12.5px;
  list-style: none; user-select: none;
}
.export-diag > summary::-webkit-details-marker { display: none; }
.export-diag > summary::before {
    content: ''; display: inline-block; width: 0; height: 0;
    margin-right: 6px; vertical-align: middle;
    border-left: 5px solid #94a3b8;
    border-top: 4px solid transparent; border-bottom: 4px solid transparent;
    transition: transform 0.15s ease;
  }
  .export-diag[open] > summary::before { transform: rotate(90deg); }
.export-diag[open] > summary {
  border-bottom: 1px solid var(--border-color, #e2e8f0); background: var(--bg-color-2, #f1f5f9);
  color: var(--text-color, #1e293b); font-weight: 600;
}
.diag-body { padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.diag-row { display: flex; flex-wrap: wrap; gap: 2px 8px; }
.diag-k { flex: 0 0 124px; color: var(--text-secondary, #64748b); font-size: 12px; }
.diag-v {
  flex: 1 1 150px; min-width: 0; color: var(--text-color, #1e293b); word-break: break-all;
  font-family: ui-monospace, Consolas, monospace; font-size: 11.5px;
}
.diag-v.bad { color: var(--error-ink, #dc2626); font-weight: 600; }
.diag-v.wrap { font-size: 11px; line-height: 1.5; }
.diag-tip {
  margin-top: 4px; padding: 8px 10px; border-radius: 6px;
  background: var(--bg-tint-cream, #fffbeb); border: 1px solid #fde68a; color: var(--warning-ink, #92400e);
  font-size: 12px; line-height: 1.6;
}

.export-card .dir-browser-inline { margin-top: 10px; }
/* 起点按钮：路径可能很长（/vol1/@appshare/...），限宽 + 省略号，别把按钮撑成两行 */
.db-quick-btn { max-width: 100%; overflow: hidden; }
.db-quick-btn .db-quick-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; align-items: flex-start; gap: 1px; }
.db-quick-btn .db-quick-name,
.db-quick-btn .db-quick-desc { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.db-bar-tip { font-size: 11px; color: #94a3b8; }
.export-actions { margin-top: 12px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.schedule-fields { border: 0; padding: 0; margin: 0; min-width: 0; }
.schedule-fields:disabled { opacity: .75; }
.schedule-draft { padding: 8px 12px; color: var(--warning-ink); background: var(--bg-tint-cream); border-radius: 9px; }
.schedule-quick .db-nav-btn { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }

/* ===== 定时备份（2026-12-23） ===== */
.schedule-card { align-items: flex-start; }
.schedule-card .backup-card-body { flex: 1 1 100%; }
.schedule-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; }
.schedule-label { font-size: 12.5px; color: var(--text-secondary, #64748b); }
.schedule-gap { margin-left: 6px; }
.schedule-tip { font-size: 12px; color: var(--text-hint, #94a3b8); }
.schedule-select { flex: 0 1 auto; width: auto; min-width: 88px; }
.schedule-num { flex: 0 0 76px; width: 76px; }
.schedule-dir-row .export-target-path { max-width: 100%; }
.schedule-quick { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.db-nav-btn.active { background: var(--bg-tint-blue, #eff6ff); border-color: #bfdbfe; color: var(--info-ink, #1e40af); }
/* 同盘提醒：黄底醒目，和「导出引导」同一套「这条要当心」的语气；不同盘用绿条给正反馈 */
.schedule-disk-warn {
  margin-top: 10px; padding: 9px 12px; border-radius: 8px; font-size: 12.5px; line-height: 1.6;
  background: var(--bg-tint-cream, #fffbeb); border: 1px solid #fde68a; color: var(--warning-ink, #92400e);
}
.schedule-disk-ok {
  margin-top: 10px; padding: 9px 12px; border-radius: 8px; font-size: 12.5px; line-height: 1.6;
  background: var(--bg-tint-mint, #f0fdf4); border: 1px solid var(--bg-tint-mint, #bbf7d0); color: var(--success-ink, #166534);
}
.schedule-status { margin-top: 10px; font-size: 12.5px; color: var(--text-secondary, #475569); line-height: 1.7; word-break: break-all; }

@media (max-width: 768px) {
  .settings-view { --pref-gap: 12px; padding: 12px 10px 28px; }
  .preferences-brand h1 { font-size: 21px; }
  .section { padding: 18px; border-radius: 17px; }
}
@container settings (max-width: 570px) {
  .preferences-head { flex-wrap: nowrap; gap: 12px; }
  .preferences-brand { flex: none; gap: 7px; }
  .preferences-mark { width: 34px; height: 34px; border-radius: 11px; }
  .pref-search { width: 62%; gap: 6px; padding: 0 6px 0 10px; }
  .preferences-nav { padding: 6px; gap: 4px; border-radius: 16px; }
  .preferences-nav button { padding: 7px 1px; font-size: 12px; gap: 5px; border-radius: 11px; }
  .pref-icon { width: 32px; height: 32px; border-radius: 11px; }
  .pref-icon svg { width: 20px; height: 20px; }
  .external-mark { right: 3px; top: 4px; width: 12px; height: 12px; }
  .section, .settings-matches { padding: 14px; }
  .section h3 { font-size: 16px; margin-bottom: 12px; }
  .pregnancy-status { padding: 14px; gap: 14px; margin-bottom: 14px; }
  .profile-identity { flex-basis: 100%; }
  .profile-avatar { width: 40px; height: 40px; border-radius: 13px; }
  .status-row { width: 100%; justify-content: space-between; gap: 12px; }
  .status-item strong { font-size: 15px; }
  .pregnancy-form { grid-template-columns: minmax(0,1fr); gap: 14px; }
  .form-group { gap: 6px; }
  .form-actions { padding-top: 12px; gap: 10px; }
  .form-actions :deep(.n-button), .download-row :deep(.n-button), .backup-card > .n-button { width: 100%; }
  .profile-section :deep(.n-radio-group) { width: 100%; }
  .profile-section :deep(.n-radio-button) { flex: 1 1 auto; padding: 0 6px; font-size: 13px; }
  .theme-choices { gap: 6px; }
  .theme-choices button { padding: 6px; border-radius: 12px; }
  .theme-sample { height: 52px; padding: 7px; gap: 4px; }
  .theme-caption { gap: 3px; font-size: 12px; margin-top: 7px; }
  .theme-caption svg { width: 14px; height: 14px; }
  .unit-section [data-testid='record-precision-setting'] { display: flex; gap: 8px; align-items: stretch; }
  .unit-section :deep(.n-radio-button) { min-width: 52px; padding: 0 10px; }
  .unit-section [data-testid='record-precision-setting'] :deep(.n-radio-group) { width: 100%; }
  .unit-section [data-testid='record-precision-setting'] :deep(.n-radio-button) { flex: 1 1 auto; padding: 0 4px; font-size: 13px; }
  .backup-section .backup-card { padding: 12px; gap: 10px; }
  .backup-section .backup-card-body { flex-basis: 100%; max-width: 100%; }
  .backup-section .backup-card-icon { display: none; }
  .backup-overview { padding: 12px; }
  .backup-tabs { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); }
  .pref-segments button { padding: 6px 10px; }
  .download-row { padding: 13px 0; gap: 8px; }
  .log-section > div:first-child, .push-history > div:first-child { flex-wrap: wrap; gap: 6px; }
  .donate-codes { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 10px; }
  .donate-thumb { width: 100%; height: auto; aspect-ratio: 1; max-width: 160px; }
  .db-bar, .db-path, .db-quick-list, .push-log-right { flex-wrap: wrap; }
}
@container settings (max-width: 340px) {
  .theme-caption svg { display: none; }
  .preferences-nav { gap: 4px 2px; padding: 5px; }
  .preferences-nav button { font-size: 12px; line-height: 1.45; overflow-wrap: anywhere; }
  .profile-section .status-row { gap: 10px 6px; }
  .profile-section .status-item strong { font-size: 14px; font-variant-numeric: tabular-nums; }
  .profile-section :deep(.n-radio-button) { font-size: 12px; padding-inline: 3px; }
  .settings-matches button { padding-inline: 0; }
}
</style>
