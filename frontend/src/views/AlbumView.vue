<template>
  <div class="album-view" :class="{ 'selecting': selectMode }">
    <!-- 顶部操作栏 -->
    <div class="album-header">
      <div class="album-heading">
        <h2 class="album-title">孕期相册</h2>
        <!-- 总数：以前整个页面不告诉你到底存了多少张，翻到底才知道 -->
        <span v-if="countText" class="album-count">{{ countText }}</span>
      </div>
      <div class="album-header-actions">
        <!-- 选择模式（2026-12-11）：一次删几十张不用一张一张点「删除」再确认 -->
        <n-button v-if="allPhotos.length" size="small" @click="toggleSelectMode">
          {{ selectMode ? '退出选择' : '选择' }}
        </n-button>
        <n-button type="primary" size="small" @click="showUploadDialog = true">上传</n-button>
      </div>
    </div>

    <!-- 相册分类 Tab：role=tab + 键盘可达（原来 div 裸 @click 只能鼠标点） -->
    <div class="album-tabs" role="tablist" aria-label="相册分类">
      <div v-for="tab in albumTabs" :key="tab.key"
        class="album-tab" :class="{ active: activeAlbumTab === tab.key }"
        role="tab" :aria-selected="activeAlbumTab === tab.key"
        :tabindex="activeAlbumTab === tab.key ? 0 : -1"
        @click="activeAlbumTab = tab.key"
        @keydown.enter.prevent="activeAlbumTab = tab.key"
        @keydown.space.prevent="activeAlbumTab = tab.key">
        <AppIcon :name="tab.icon" :size="14" /> {{ tab.label }}
      </div>
    </div>

    <!-- 自定义标签筛选（2026-12-11）：只在真有标签时出现，不占空相册的版面 -->
    <div v-if="allTags.length" class="album-tags" role="group" aria-label="按标签筛选">
      <span class="tag-chip" :class="{ active: activeTag === '' }" role="button" tabindex="0"
        :aria-pressed="activeTag === ''"
        @click="activeTag = ''"
        @keydown.enter.prevent="activeTag = ''"
        @keydown.space.prevent="activeTag = ''">全部标签</span>
      <span v-for="t in allTags" :key="t" class="tag-chip" :class="{ active: activeTag === t }"
        role="button" tabindex="0" :aria-pressed="activeTag === t"
        @click="activeTag = activeTag === t ? '' : t"
        @keydown.enter.prevent="activeTag = activeTag === t ? '' : t"
        @keydown.space.prevent="activeTag = activeTag === t ? '' : t">{{ t }}</span>
    </div>

    <!-- 搜索（2026-12-11）：相册一多，「上个月那张 B 超」就只能靠翻。
         纯前端过滤已经加载的列表 —— 相册本来就整表返回，不必为搜索再加一个接口。 -->
    <div v-if="allPhotos.length" class="album-search">
      <input
        class="album-search-input"
        type="search"
        aria-label="搜索相册（描述、标签、日期或孕周）"
        :value="keyword"
        placeholder="搜描述、标签、日期或孕周（如 B超 / 2026-09 / 孕27）"
        @input="keyword = ($event.target as HTMLInputElement).value"
      />
      <button v-if="keyword" type="button" class="search-clear" @click="keyword = ''">清除</button>
    </div>

    <!-- 分组方式（2026-12-11）：孕期相册最有用的看法不是"几月拍的"，而是"孕几周"——
         孕 12 周和孕 28 周的肚子摆在一起才有意义。按月仍是默认（老习惯）。 -->
    <div v-if="allPhotos.length" class="album-toolbar">
      <span class="toolbar-label">分组</span>
      <span class="group-switch">
        <button
          class="group-btn" :class="{ active: groupMode === 'month' }"
          @click="groupMode = 'month'">按月</button>
        <button
          class="group-btn" :class="{ active: groupMode === 'week' }"
          @click="groupMode = 'week'">按孕周</button>
      </span>
    </div>

    <!-- 三态：加载中 / 真的一张都没有 / 有时间线。
         以前只有两种，加载期间落到 v-else 的空时间线里，下方一片空白，
         要等照片全部回来才突然冒出来。 -->
    <!-- 加载失败 ≠ 空相册（L-058：接口挂了却显示「上传第一张照片」，会被当成数据丢了）。
         单独一态 + 重试按钮，别让用户以为照片没了。 -->
    <!-- 四态统一走 StateBlock（加载 / 加载失败 / 真的一张都没有 / 被筛掉了）。
         ⚠️ 四者**互斥且都必要**：把「没加载出来」显示成「没数据」，
         用户会以为照片丢了（L-058 就是这么踩的）；把「被筛掉了」显示成
         「相册是空的」同理（真机反馈过）。 -->
    <StateBlock
      v-if="loading && allPhotos.length === 0"
      state="loading"
      text="正在加载照片…"
    />

    <StateBlock
      v-else-if="loadFailed && allPhotos.length === 0"
      state="error"
      icon="image"
      text="照片没能加载出来"
      hint="网络或服务暂时不可用 —— 这不代表相册是空的"
    >
      <template #action>
        <n-button @click="retryLoad">重新加载</n-button>
      </template>
    </StateBlock>

    <!-- 没有孕期档案 ≠ 空相册：别给「上传第一张照片」把用户引到上传框再被拒 -->
    <StateBlock
      v-else-if="allPhotos.length === 0 && !loading && !pregnancyStore.isActive"
      state="empty"
      icon="baby"
      text="还没有孕期档案"
      hint="请先在首页创建或激活孕期档案，再回来记录宝宝的每一张照片"
    >
      <template #action>
        <n-button type="primary" @click="goHome">去首页</n-button>
      </template>
    </StateBlock>

    <!-- 空相册 -->
    <StateBlock
      v-else-if="allPhotos.length === 0 && !loading"
      state="empty"
      icon="camera"
      text="记录你珍贵的孕期时光"
      hint="支持 JPG、PNG、WebP、GIF、BMP、HEIC/HEIF 与常见视频格式"
    >
      <template #action>
        <n-button type="primary" @click="showUploadDialog = true">上传第一张照片</n-button>
      </template>
    </StateBlock>

    <!-- 「筛掉了」不等于「一张都没有」。 -->
    <StateBlock
      v-else-if="filteredPhotos.length === 0"
      state="empty"
      icon="camera"
      :text="filterEmptyText"
      :hint="filterEmptyHint"
    >
      <template #action>
        <n-button @click="resetFilters">查看全部</n-button>
      </template>
    </StateBlock>

    <!-- 时间线视图 -->
    <div v-else class="timeline-container">
      <div
        v-for="(group, gIdx) in groupedPhotos"
        :key="group.monthKey"
        class="timeline-month"
      >
        <!-- 月份 / 孕周 分组标题 -->
        <div class="month-header">
          <span>{{ group.monthLabel }}</span>
          <span class="month-count">{{ group.items.length }} 项</span>
        </div>

        <!-- 时间线项目 -->
        <div
          v-for="(item, iIdx) in group.items"
          :key="item.id"
          class="timeline-item"
        >
          <!-- 左侧时间轴线 -->
          <div class="timeline-axis">
            <div class="axis-line"></div>
            <div class="axis-dot" :class="{ 'dot-video': item.media_type === 'video' }"></div>
          </div>

          <!-- 右侧内容卡片 -->
          <div class="timeline-card" :class="{ 'card-picked': selectMode && isSelected(item) }">
            <div
              class="card-media"
              role="button"
              tabindex="0"
              :aria-label="cardMediaAria(item)"
              @click="onCardClick(item)"
              @keydown.enter.prevent="onCardClick(item)"
              @keydown.space.prevent="onCardClick(item)"
            >
              <!-- 照片 -->
              <!-- loading="lazy"：相册一次返回全部照片，不懒加载的话进页面瞬间
                   就会并发几十个图片请求（手机上尤其明显），把带宽挤光。
                   decoding="async" 让解码不卡住主线程，滚动更顺。 -->
              <img
                v-if="item.media_type !== 'video' && !item._imgFailed"
                :src="thumbnailUrl(item.id)"
                :alt="item.note || '孕期照片'"
                class="media-thumb"
                loading="lazy"
                decoding="async"
                @error="onImageError(item)"
              />
              <div
                v-else-if="item.media_type !== 'video' && item._imgFailed"
                class="media-thumb media-fallback"
                title="无法预览：文件缺失，或该格式浏览器不支持（如 TIFF）"
              >
                <AppIcon name="camera" :size="32" />
              </div>
              <!-- 视频缩略图：**优先用后端抽的首帧封面**（jpg，几十 KB）。
                   此前直接 `<video :src=原文件 + '#t=0.5'>`，等于每段视频都把整个文件拉下来，
                   真机实测一段 77 MB —— 一屏 5 段就是几百 MB。
                   没有封面（抽帧失败/老数据尚未回填）时才退回 <video> 取首帧，
                   编码不支持再退到占位图标。 -->
              <div v-else class="video-thumb-wrapper">
                <img
                  v-if="!item._posterFailed"
                  :src="thumbnailUrl(item.id)"
                  :alt="item.note || '视频封面'"
                  class="media-thumb"
                  loading="lazy"
                  decoding="async"
                  @error="onVideoPosterError(item)"
                />
                <video
                  v-else-if="!item._videoFailed"
                  :src="fileUrl(item.id) + '#t=0.5'"
                  class="media-thumb"
                  preload="metadata"
                  muted
                  playsinline
                  @error="onVideoError(item)"
                ></video>
                <div
                  v-else
                  class="media-thumb media-fallback"
                  title="无法预览：该视频编码浏览器不支持（常见于 iPhone 的 HEVC）"
                >
                  <AppIcon name="video" :size="32" />
                </div>
                <div class="video-play-overlay">
                  <div class="play-icon">▶</div>
                </div>
              </div>
              <!-- 封面标（2026-12-11）：导出的纪念相册会拿这张当封面，页面里得能看出来是哪张 -->
              <div v-if="item.is_cover" class="cover-flag">封面</div>
              <!-- 选择模式：点图不再放大，改成勾选。不换点击目标的话，
                   想批量删的人会一直误触放大，得先关掉再重来 -->
              <div v-if="selectMode" class="pick-mark" :class="{ 'pick-mark-on': isSelected(item) }">
                <span v-if="isSelected(item)">✓</span>
              </div>
            </div>
            <div class="card-text">
              <div class="card-date">{{ cardMeta(item) }}</div>
              <div v-if="item.note" class="card-note">{{ item.note }}</div>
              <div v-if="tagList(item).length" class="card-tags">
                <span v-for="t in tagList(item)" :key="t" class="tag-chip" role="button" tabindex="0"
                  :aria-label="`按标签 ${t} 筛选`"
                  @click.stop="pickTag(t)"
                  @keydown.enter.stop.prevent="pickTag(t)"
                  @keydown.space.stop.prevent="pickTag(t)">{{ t }}</span>
              </div>
              <div v-if="!selectMode" class="card-actions">
                <button type="button" class="card-action-btn" :disabled="deletingId === item.id" @click.stop="editPhoto(item)">编辑</button>
                <button type="button" class="card-action-btn card-action-del" :disabled="deletingId !== null" @click.stop="confirmDeletePhoto(item)">{{ deletingId === item.id ? '删除中…' : '删除' }}</button>
                <!-- 封面只有照片能当（视频没有静帧可用），视频不给这个按钮 -->
                <button
                  v-if="item.media_type !== 'video'"
                  type="button"
                  class="card-action-btn"
                  :class="{ 'card-action-cover': item.is_cover }"
                  :disabled="coverBusyId !== null || deletingId !== null"
                  @click.stop="toggleCover(item)"
                >{{ coverBusyId === item.id ? '设置中…' : (item.is_cover ? '取消封面' : '设为封面') }}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 批量操作条（选择模式下才出现）：固定在底部，离拇指近，且不遮卡片 -->
    <div v-if="selectMode" class="bulk-bar">
      <div class="bulk-info">
        已选 {{ selectedIds.length }} 项
        <span v-if="hiddenSelectedCount" class="bulk-hidden">（{{ hiddenSelectedCount }} 项不在当前筛选）</span>
        <span v-if="bulkDeleting" class="bulk-progress">· 正在删除 {{ bulkDone + 1 }}/{{ bulkTotal }}</span>
      </div>
      <div class="bulk-actions">
        <button class="bulk-btn" :disabled="bulkDeleting || !filteredPhotos.length" @click="selectAllVisible">
          {{ allVisibleSelected ? '取消全选' : '全选当前' }}
        </button>
        <button class="bulk-btn" :disabled="!selectedIds.length || bulkDeleting" @click="clearSelection">清空</button>
        <button
          class="bulk-btn bulk-btn-del"
          :disabled="!selectedIds.length || bulkDeleting || bulkConfirming"
          @click="confirmBulkDelete"
        >删除</button>
        <!-- 退出必须在这里也留一个：删到最后一张时顶部的「选择」按钮跟着消失
             （它 v-if="allPhotos.length"），只靠头部退出会把用户困在选择模式里 -->
        <button class="bulk-btn" :disabled="bulkDeleting" @click="exitSelectMode">退出</button>
      </div>
    </div>

    <!-- 上传对话框 -->
    <n-modal
      v-model:show="showUploadDialog"
      preset="card"
      title="上传照片/视频"
      style="max-width: 480px; width: 95vw;"
      :closable="!uploading"
      :close-on-esc="!uploading"
      :mask-closable="!uploading"
      @after-leave="resetUploadForm"
    >
      <div style="padding: 8px 0;">
        <n-form label-placement="top">
          <n-form-item label="选择文件">
            <!-- ⚠️ 这里必须包一层纵向容器：n-form-item 的内容区是横向 flex，
                 把格式说明和文件框平铺在一起的话，说明会被挤成一条 63px 宽的
                 "竖排文字"（手机端实测），整块还把对话框顶出屏幕 —— 就是用户
                 反馈的「提示撑大页面」。包起来后各占一行，宽度跟随对话框。 -->
            <div class="file-col">
              <!-- 2026-12-11 用户反馈：相册要能一次选多张。multiple 只能放开选择，
                   真正的上传仍然逐张串行（一张失败不影响其余，进度也能看清是第几张） -->
              <input
                ref="fileInputRef"
                type="file"
                accept="image/*,video/*"
                class="file-input"
                multiple
                @change="onFileSelect"
              />
              <!-- 2026-12-25 用户反馈：相册不能从 NAS 导入。NAS 上的照片/视频不必先下载到手机再选，
                   在弹窗里直接浏览 NAS 目录并多选，沿用下面的分类/日期/标签/描述一起导入 -->
              <div v-if="!isWebSession" class="nas-pick-row">
                <n-button size="small" secondary :disabled="uploading" @click="openNasPicker">从 NAS 选择</n-button>
                <span class="nas-pick-hint">直接选 NAS 上的照片/视频，可多选</span>
              </div>
              <div v-if="uploadFiles.length" class="file-name">
                已选 {{ uploadFiles.length }} 个文件{{ uploadFiles.length === 1 ? `（${uploadFiles[0].name} · ${fileSizeText}）` : `（合计 ${totalSizeText}）` }}
              </div>
              <div v-if="nasFiles.length" class="nas-selected-box">
                <div class="file-name">已选 {{ nasFiles.length }} 个 NAS 文件（{{ nasTotalSizeText }}）</div>
                <div class="nas-selected-list">
                  <span v-for="f in nasFiles" :key="f.path" class="nas-selected-chip" :title="f.path">{{ f.name }}</span>
                </div>
                <n-button v-if="!uploading" size="tiny" quaternary @click="clearNasFiles">清空 NAS 选择</n-button>
              </div>
              <!-- 上传中的进度反馈（用户实测反馈：点「上传」后毫无变化，像没反应。
                   视频常有几十 MB，必须有可见的"在传、传到哪了"，否则会被当成卡死） -->
              <div v-if="uploading && !nasImporting" class="upload-progress">
                <n-progress type="line" :percentage="uploadProgress" :height="8" :border-radius="4"
                  color="#c44680" rail-color="#f1ebf2" :show-indicator="false" />
                <div class="upload-progress-text">
                  {{ uploadFileLabel }}正在上传 {{ uploadProgress }}%<template v-if="uploadProgressDetail">（{{ uploadProgressDetail }}）</template> —— 视频较大时请连接 Wi-Fi、不要关闭页面
                </div>
                <div class="upload-progress-actions">
                  <n-button size="small" secondary :disabled="!uploading" @click="cancelUpload">停止上传</n-button>
                </div>
              </div>
              <div v-else-if="uploading && nasImporting" class="upload-progress">
                <!-- NAS 导入是服务端逐条复制，拿不到字节进度：按已完成条数推进，不假装 100% -->
                <n-progress type="line" :percentage="nasImportPercent" :height="8" :border-radius="4"
                  color="#c44680" rail-color="#f1ebf2" :show-indicator="false" />
                <div class="upload-progress-text">{{ nasImportLabel }} —— 正在由 NAS 复制处理，请勿关闭</div>
              </div>
              <div class="format-hint">
                <div><span class="fh-label">照片</span>JPG、PNG、WebP、GIF、BMP、HEIC/HEIF —— iPhone 拍的 HEIC 会自动转成 JPG 保存（原图保留）</div>
                <div><span class="fh-label">视频</span>MP4、MOV、WebM、M4V 等常见格式，单个文件最大 500MB</div>
                <div class="fh-muted">大视频请连接 Wi-Fi 上传并保持页面打开；手机 App 走分块上传，弱网断了可续传</div>
                <div class="fh-muted">iPhone 录的 HEVC 视频（.MOV）在电脑浏览器上放不出来，手机上或下载后可正常观看；TIFF 图片暂不支持（浏览器无法预览）</div>
              </div>
            </div>
          </n-form-item>
          <n-form-item label="分类">
            <div class="photo-type-select">
              <span v-for="pt in photoTypeOptions" :key="pt.key" role="button" tabindex="0"
                :aria-pressed="uploadPhotoType === pt.key"
                class="pt-option" :class="{ selected: uploadPhotoType === pt.key }"
                @click="uploadPhotoType = pt.key"
                @keydown.enter.prevent="uploadPhotoType = pt.key"
                @keydown.space.prevent="uploadPhotoType = pt.key">
                <AppIcon :name="pt.icon" :size="14" /> {{ pt.label }}
              </span>
            </div>
          </n-form-item>
          <n-form-item label="日期">
            <div class="date-col">
              <input
                type="date"
                class="album-date-input"
                :value="uploadDate"
                @input="uploadDate = ($event.target as HTMLInputElement).value"
              />
              <div v-if="uploadWeekPreview" class="tag-hint">{{ uploadWeekPreview }}</div>
            </div>
          </n-form-item>
          <n-form-item label="标签（可选）">
            <div class="tag-editor">
              <div class="tag-quick">
                <span v-for="t in quickTags" :key="t" class="tag-chip tag-chip-sm"
                  :class="{ active: hasTagText(uploadTags, t) }"
                  role="button" tabindex="0" :aria-pressed="hasTagText(uploadTags, t)"
                  @click="clickQuickTag('upload', t)"
                  @keydown.enter.prevent="clickQuickTag('upload', t)"
                  @keydown.space.prevent="clickQuickTag('upload', t)">{{ t }}</span>
              </div>
              <n-input v-model:value="uploadTags" placeholder="自定义标签，用逗号分隔（如 孕肚,胎心,四维）" />
              <div class="tag-hint">最多 8 个，每个 16 字以内；相册顶部会按标签筛选</div>
            </div>
          </n-form-item>
          <n-form-item label="描述">
            <n-input v-model:value="uploadNote" type="textarea" :rows="2" placeholder="添加描述（可选）" />
          </n-form-item>
        </n-form>
      </div>
      <template #action>
        <n-button :disabled="uploading" @click="showUploadDialog = false">取消</n-button>
        <n-button type="primary" :disabled="(!uploadFiles.length && !nasFiles.length) || uploading" :loading="uploading" @click="handleUploadSubmit">{{ nasFiles.length ? '导入' : '上传' }}</n-button>
      </template>
    </n-modal>

    <!-- 从 NAS 选择照片/视频（2026-12-25）：可跨目录多选，只列图片/视频（与上传白名单同一套扩展名） -->
    <n-modal
      v-model:show="showNasPicker"
      preset="card"
      title="从 NAS 选择照片/视频"
      style="max-width: 600px; width: 94vw; height: 72vh;"
      :closable="!nasLoading"
      :mask-closable="false"
    >
      <div class="nas-browser">
        <div class="nas-breadcrumb">
          <n-button size="tiny" quaternary @click="nasGoUp" :disabled="!nasParent || nasLoading">上层</n-button>
          <span class="nas-current-path" :title="nasCurrentPath">{{ nasCurrentPath }}</span>
          <n-button v-if="nasFileEntries.length" size="tiny" quaternary @click="toggleSelectAllCurrent">
            {{ allCurrentNasSelected ? '取消本层' : '全选本层' }}
          </n-button>
        </div>
        <div class="nas-pick-tip">点文件夹进入；跨文件夹勾选也可以，已选 {{ nasSelected.length }} 个</div>
        <div class="nas-pick-hint">只显示应用能访问的目录；找不到 NAS 里的文件夹时，请先到 飞牛应用中心 → 孕程记 → 授权目录 添加。</div>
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
            :class="{ 'is-dir': entry.type === 'dir', 'is-file': entry.type === 'file', 'is-selected': entry.type === 'file' && isNasSelected(entry.path) }"
            @click="entry.type === 'dir' ? navigateNas(entry.path) : toggleNasEntry(entry)"
          >
            <span class="nas-entry-check" aria-hidden="true">{{ entry.type === 'file' ? (isNasSelected(entry.path) ? '✓' : '') : '›' }}</span>
            <span class="nas-entry-icon"><AppIcon :name="entry.type === 'dir' ? 'folder' : 'file'" :size="20" /></span>
            <span class="nas-entry-name">{{ entry.name }}</span>
            <span v-if="entry.type === 'file'" class="nas-entry-size">{{ uploadBytesText(entry.size || 0) }}</span>
          </div>
          <div v-if="nasEntries.length === 0" class="nas-empty">{{ nasCurrentPath === '/' ? '暂无可访问的文件夹。请到 飞牛应用中心 → 孕程记 → 授权目录 添加存放照片/视频的文件夹，再回来点「重试」' : '此目录没有照片或视频' }}</div>
        </div>
      </div>
      <template #action>
        <n-button @click="showNasPicker = false">取消</n-button>
        <n-button type="primary" :disabled="!nasSelected.length || nasLoading" @click="confirmNasPick">选择这 {{ nasSelected.length }} 个</n-button>
      </template>
    </n-modal>

    <!-- 照片全屏预览（2026-12-11 补齐左右翻页）。
         原来只能「点开 → 关掉 → 再点下一张」，看一组孕肚照要来回点十几次。
         现在：按钮、键盘 ←/→、手机上左右滑都能翻，右上角显示「3 / 28」。 -->
    <n-modal
      v-model:show="showImagePreview"
      preset="card"
      :style="{ width: '92vw', maxWidth: '760px' }"
      :closable="true"
      :bordered="false"
    >
      <div
        class="preview-stage"
        @touchstart.passive="onPreviewTouchStart"
        @touchend.passive="onPreviewTouchEnd"
      >
        <img
          v-if="!imagePreviewFailed"
          :key="previewImageUrl"
          :src="previewImageUrl"
          class="preview-media"
          :alt="previewItemData?.note || '照片'"
          @error="imagePreviewFailed = true"
        />
        <div v-else class="preview-fallback">
          <div class="preview-fallback-icon"><AppIcon name="image" :size="32" /></div>
          <div>这个文件无法在浏览器里预览</div>
          <div class="preview-fallback-hint">可能是文件已丢失，或该格式浏览器不支持（如 TIFF）</div>
          <a :href="previewImageUrl" download class="preview-download">下载原文件</a>
        </div>
        <template v-if="previewList.length > 1">
          <button class="preview-nav preview-nav-prev" aria-label="上一项" @click.stop="stepPreview(-1)">‹</button>
          <button class="preview-nav preview-nav-next" aria-label="下一项" @click.stop="stepPreview(1)">›</button>
          <div class="preview-counter">{{ previewIndex + 1 }} / {{ previewList.length }}</div>
        </template>
      </div>
      <div v-if="previewItemData" class="preview-info">
        <div class="preview-info-title">{{ previewItemData.dateText }}{{ weekSuffix(previewItemData.week) }}<span v-if="previewItemData.isCover" class="cover-flag cover-flag-inline">封面</span></div>
        <div v-if="previewItemData.note" class="preview-info-note">{{ previewItemData.note }}</div>
        <div v-if="previewItemData.tags.length" class="card-tags">
          <span v-for="t in previewItemData.tags" :key="t" class="tag-chip tag-chip-sm">{{ t }}</span>
        </div>
        <div class="preview-info-type">{{ previewItemData.mediaLabel }} · {{ previewItemData.typeLabel }}</div>
      </div>
    </n-modal>

    <!-- 视频播放弹窗（与图片共用一套翻页逻辑，翻到视频就换这个弹窗） -->
    <n-modal v-model:show="showVideoPreview" preset="card" :style="{ width: '92vw', maxWidth: '760px' }" :closable="true">
      <div
        class="preview-stage"
        @touchstart.passive="onPreviewTouchStart"
        @touchend.passive="onPreviewTouchEnd"
      >
        <video
          v-if="showVideoPreview && !videoPreviewFailed"
          :key="previewVideoUrl"
          :src="previewVideoUrl"
          controls
          autoplay
          playsinline
          class="preview-media preview-video"
          @error="videoPreviewFailed = true"
        ></video>
        <div v-else-if="videoPreviewFailed" class="preview-fallback">
          <div class="preview-fallback-icon"><AppIcon name="video" :size="32" /></div>
          <div>当前浏览器无法播放这个视频</div>
          <div class="preview-fallback-hint">
            常见于 iPhone 录制的 HEVC / H.265 格式：手机上的浏览器一般能播，电脑端的 Chrome / Edge 不行。
          </div>
          <a :href="previewVideoUrl" download class="preview-download">下载视频</a>
          <span class="preview-fallback-hint">（用手机或 VLC 等本地播放器打开）</span>
        </div>
        <template v-if="previewList.length > 1">
          <button class="preview-nav preview-nav-prev" aria-label="上一项" @click.stop="stepPreview(-1)">‹</button>
          <button class="preview-nav preview-nav-next" aria-label="下一项" @click.stop="stepPreview(1)">›</button>
          <div class="preview-counter">{{ previewIndex + 1 }} / {{ previewList.length }}</div>
        </template>
      </div>
      <!-- 视频也放信息栏：翻到视频时突然少了一半信息，会让人以为看错了 -->
      <div v-if="previewItemData" class="preview-info">
        <div class="preview-info-title">{{ previewItemData.dateText }}{{ weekSuffix(previewItemData.week) }}<span v-if="previewItemData.isCover" class="cover-flag cover-flag-inline">封面</span></div>
        <div v-if="previewItemData.note" class="preview-info-note">{{ previewItemData.note }}</div>
        <div v-if="previewItemData.tags.length" class="card-tags">
          <span v-for="t in previewItemData.tags" :key="t" class="tag-chip tag-chip-sm">{{ t }}</span>
        </div>
        <div class="preview-info-type">{{ previewItemData.mediaLabel }} · {{ previewItemData.typeLabel }}</div>
      </div>
    </n-modal>

    <!-- 编辑照片/视频对话框 -->
    <n-modal
      v-model:show="showEditDialog"
      preset="card"
      :title="editingIsVideo ? '编辑视频信息' : '编辑照片信息'"
      style="max-width: 480px; width: 95vw;"
      :mask-closable="!editSaving"
      :close-on-esc="!editSaving"
      :closable="!editSaving"
    >
      <div style="padding: 8px 0;">
        <n-form label-placement="top">
          <n-form-item label="日期">
            <div class="date-col">
              <input
                type="date"
                class="album-date-input"
                :value="editDate"
                @input="editDate = ($event.target as HTMLInputElement).value"
              />
              <div v-if="editWeekPreview" class="tag-hint">{{ editWeekPreview }}</div>
            </div>
          </n-form-item>
          <n-form-item label="分类">
            <div class="photo-type-select">
              <span v-for="pt in photoTypeOptions" :key="pt.key" role="button" tabindex="0"
                :aria-pressed="editPhotoType === pt.key"
                class="pt-option" :class="{ selected: editPhotoType === pt.key }"
                @click="editPhotoType = pt.key"
                @keydown.enter.prevent="editPhotoType = pt.key"
                @keydown.space.prevent="editPhotoType = pt.key">
                <AppIcon :name="pt.icon" :size="14" /> {{ pt.label }}
              </span>
            </div>
          </n-form-item>
          <n-form-item label="标签">
            <div class="tag-editor">
              <div class="tag-quick">
                <span v-for="t in quickTags" :key="t" class="tag-chip tag-chip-sm"
                  :class="{ active: hasTagText(editTags, t) }"
                  role="button" tabindex="0" :aria-pressed="hasTagText(editTags, t)"
                  @click="clickQuickTag('edit', t)"
                  @keydown.enter.prevent="clickQuickTag('edit', t)"
                  @keydown.space.prevent="clickQuickTag('edit', t)">{{ t }}</span>
              </div>
              <n-input v-model:value="editTags" placeholder="自定义标签，用逗号分隔（清空即去掉全部标签）" />
              <div class="tag-hint">最多 8 个，每个 16 字以内；点常用标签可快速增删</div>
            </div>
          </n-form-item>
          <n-form-item label="描述">
            <n-input v-model:value="editNote" type="textarea" :rows="2" placeholder="修改描述..." />
          </n-form-item>
        </n-form>
      </div>
      <template #action>
        <n-button :disabled="editSaving" @click="showEditDialog = false">取消</n-button>
        <n-button type="primary" :loading="editSaving" :disabled="editSaving" @click="handleEditSave">保存</n-button>
      </template>
    </n-modal>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NModal, NForm, NFormItem, NInput, NProgress, useMessage, useDialog } from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { photoApi } from '@/api/photo'
import AppIcon from '@/components/common/AppIcon.vue'
import StateBlock from '@/components/common/StateBlock.vue'
import { usePhotoUpload } from '@/composables/usePhotoUpload'
import dayjs from 'dayjs'
import { parseServerTime } from '@/utils/format'
import { gestationalAgeOn } from '@/utils/gestational'
import { webAuthState } from '@/utils/web-auth'

const pregnancyStore = usePregnancyStore()
const router = useRouter()
/** 家庭 Web 会话不开放 NAS 目录浏览（服务端 /photos/nas* 同样拒绝），只保留本地文件上传 */
const isWebSession = computed(() => webAuthState.channel === 'web')
const { uploading } = usePhotoUpload()
const message = useMessage()
// 删除确认走应用内对话框：手机 WebView 里原生 confirm 有时直接被吞掉 ⇒ 点了删除没反应也没提示
//（同一个坑 CheckupScheduleView 已经踩过一次，见那里的注释）
const dialog = useDialog()

interface PhotoItem {
  id: string
  pregnancy_id: string
  photo_type: string
  gestational_week: number | null
  file_path: string
  thumbnail_path: string | null
  note: string | null
  /** 自定义标签（2026-12-11 新增，库列 tags）：逗号连接文本，空为 null */
  tags?: string | null
  /** 纪念相册封面（2026-12-11 新增，库列 is_cover）：1 = 用户指定的封面，同孕期只有一张 */
  is_cover?: number | null
  media_type: string
  created_at: string
  _imgFailed?: boolean
  _videoFailed?: boolean
  _posterFailed?: boolean
}

interface PhotoGroup {
  monthKey: string
  monthLabel: string
  /** 组排序键：按月 = YYYYMM 数字；按孕周 = 周数（未记录孕周为 -1，排最后） */
  sortKey: number
  items: PhotoItem[]
}

/** NAS 浏览器条目（后端 /photos/nas/browse 返回：仅目录 + 图片/视频） */
interface NasEntry {
  name: string
  path: string
  type: 'dir' | 'file'
  size: number | null
  mtime?: number | null
}

const allPhotos = ref<PhotoItem[]>([])
const loading = ref(false)
/** 加载失败（与「一张都没有」分开：前者要能重试，后者是真空） */
const loadFailed = ref(false)
const showUploadDialog = ref(false)
/** 多选：一次可以选多张（2026-12-11 用户反馈）；上传仍逐张串行，失败不影响其余 */
const uploadFiles = ref<File[]>([])
const uploadNote = ref('')
const uploadTags = ref('')
const uploadDate = ref<string>(dayjs().format('YYYY-MM-DD'))
/** 当前正在传第几张（多选时显示「3/5」） */
const uploadFileIndex = ref(0)
/** 上传进度（0-100），由 photoApi.upload 的 onUploadProgress 回调驱动 */
const uploadProgress = ref(0)
/** 当前文件已传 / 总字节（进度文案里显示「123.4 / 500.0 MB」） */
const uploadLoadedBytes = ref(0)
const uploadTotalBytes = ref(0)
// ── 从 NAS 导入照片/视频（2026-12-25 用户反馈：相册不能从 NAS 导入） ──
/** 已从 NAS 选中、待导入的条目（与 uploadFiles 二选一：选本地会清 NAS，选 NAS 会清本地） */
const nasFiles = ref<NasEntry[]>([])
const showNasPicker = ref(false)
const nasLoading = ref(false)
const nasError = ref('')
const nasCurrentPath = ref('/')
const nasParent = ref<string | null>(null)
const nasEntries = ref<NasEntry[]>([])
/** 跨目录多选：按 path 去重，目录导航不清空选择 */
const nasSelected = ref<NasEntry[]>([])
/** 正在由服务端从 NAS 复制/导入（不能用 multipart 的 0–100% 进度语义） */
const nasImporting = ref(false)
const nasImportIndex = ref(0)
const nasImportTotal = ref(0)
const nasImportName = ref('')
const nasFileEntries = computed(() => nasEntries.value.filter(e => e.type === 'file'))
const allCurrentNasSelected = computed(() => (
  nasFileEntries.value.length > 0 && nasFileEntries.value.every(e => nasSelected.value.some(s => s.path === e.path))
))
const nasTotalSizeText = computed(() => {
  const total = nasFiles.value.reduce((n, f) => n + (Number(f.size) || 0), 0)
  return uploadBytesText(total)
})
const nasImportLabel = computed(() => {
  const total = Math.max(1, nasImportTotal.value)
  const idx = Math.min(nasImportIndex.value + 1, total)
  const prefix = nasImportTotal.value > 1 ? `第 ${idx}/${nasImportTotal.value} 个 · ` : ''
  return `正在从 NAS 导入${prefix}${nasImportName.value || ''}`
})
/** 已开始处理的条数占比（最后一条复制完前最多 99%，避免进度条提前满格让人以为卡住） */
const nasImportPercent = computed(() => {
  const total = nasImportTotal.value
  if (!total) return 0
  return Math.min(99, Math.round((nasImportIndex.value / total) * 100))
})
/** 大视频在弱网下不能干等十几分钟：45 秒没有任何进度就主动 abort 并提示 */
const UPLOAD_STALL_MS = 45000
let uploadAbort: AbortController | null = null
let uploadWatchdog: ReturnType<typeof setInterval> | null = null
let uploadCancelledByUser = false
let uploadStalled = false
/** 标签筛选：空串 = 不筛 */
const activeTag = ref('')
/** 分组方式：按月（默认）/ 按孕周 —— 孕期相册的主线其实是「孕几周」 */
const groupMode = ref<'month' | 'week'>('month')
/** 搜索词（纯前端过滤已加载的列表；空格分隔的多个词按「都要命中」处理） */
const keyword = ref('')
/** 选择模式（批量删）：开启后点图 = 勾选，不再放大预览 */
const selectMode = ref(false)
/** 已勾选的 id（用数组而不是 Set：模板里直接 .length / includes，够用且类型简单） */
const selectedIds = ref<string[]>([])
/** 批量删进度（串行删，逐条失败不影响其余） */
const bulkDeleting = ref(false)
const bulkDone = ref(0)
const bulkTotal = ref(0)
/** 确认框已经开着：批量条上的「删除」按一次只弹一个框，连点不会叠出两个
 *  （叠出来的话，两次确认会各自跑一遍删除，第二次拿的是同一批 id） */
const bulkConfirming = ref(false)
/** 正在设置封面的那张（请求在飞时锁住按钮，避免连点「设上又取消」） */
const coverBusyId = ref<string | null>(null)
/** 单张删除确认框开着（与批量删 bulkConfirming 同一道闸门：连点不叠框） */
const deleteConfirmingId = ref<string | null>(null)
/** 正在删除的那张（DELETE 在途时锁住卡片按钮，防重复删除） */
const deletingId = ref<string | null>(null)
/** 编辑保存请求在途（防连点保存发两次 PUT） */
const editSaving = ref(false)

/** 常用标签（点一下就填进输入框，用户仍然可以自己写 —— 只是少打字） */
const quickTags = ['孕肚', 'B超', '胎心', '四维', '第一次', '婴儿房']

/** 已选文件的大小文案（选中那一刻就能看到，方便判断大视频要等多久） */
const fileSizeText = computed(() => {
  const f = uploadFiles.value[0]
  if (!f) return ''
  const mb = f.size / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(f.size / 1024))} KB`
})
const totalSizeText = computed(() => {
  const total = uploadFiles.value.reduce((n, f) => n + f.size, 0)
  const mb = total / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(total / 1024))} KB`
})
/** 进度条上的「第几张」前缀 */
const uploadFileLabel = computed(() => {
  const n = uploadFiles.value.length
  if (n <= 1) return ''
  return `第 ${Math.min(uploadFileIndex.value + 1, n)}/${n} 个 · `
})
function uploadBytesText(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  const mb = bytes / 1024 / 1024
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
}
const uploadProgressDetail = computed(() => (
  uploadTotalBytes.value > 0
    ? `${uploadBytesText(uploadLoadedBytes.value)} / ${uploadBytesText(uploadTotalBytes.value)}`
    : ''
))
function clearUploadWatchdog() {
  if (uploadWatchdog) { clearInterval(uploadWatchdog); uploadWatchdog = null }
}
/** 用户主动点「停止上传」：只停止当前这轮队列，未传完的文件留在待传列表可重试 */
function cancelUpload() {
  if (!uploading.value) return
  uploadCancelledByUser = true
  if (uploadAbort) uploadAbort.abort()
}
const fileInputRef = ref<HTMLInputElement | null>(null)

// ── 从 NAS 选择照片/视频 ──
function isNasSelected(path: string): boolean {
  return nasSelected.value.some(s => s.path === path)
}
function toggleNasEntry(entry: NasEntry) {
  if (entry.type !== 'file') return
  const i = nasSelected.value.findIndex(s => s.path === entry.path)
  if (i >= 0) nasSelected.value.splice(i, 1)
  else nasSelected.value.push(entry)
}
function toggleSelectAllCurrent() {
  const files = nasFileEntries.value
  if (!files.length) return
  if (allCurrentNasSelected.value) {
    const cur = new Set(files.map(f => f.path))
    nasSelected.value = nasSelected.value.filter(s => !cur.has(s.path))
  } else {
    for (const f of files) if (!isNasSelected(f.path)) nasSelected.value.push(f)
  }
}
async function openNasPicker() {
  if (isWebSession.value || uploading.value) return // 家庭 Web 会话：NAS 浏览/导入服务端 403，仅允许本地上传
  // 已选过 NAS 文件时再点「从 NAS 选择」：沿用当前选中项（可继续跨目录加选），
  // 不再无提示清空上一次的选择；全新打开（nasFiles 为空）时自然从 0 开始。
  nasSelected.value = nasFiles.value.slice()
  nasError.value = ''
  showNasPicker.value = true
  await navigateNas('/')
}
let nasBrowseSeq = 0
async function navigateNas(path: string) {
  const seq = ++nasBrowseSeq
  if (isWebSession.value) {
    nasEntries.value = []
    nasError.value = '家庭 Web 访问不支持浏览 NAS，请改用本地上传'
    nasLoading.value = false
    return
  }
  nasLoading.value = true
  nasError.value = ''
  try {
    const res: any = await photoApi.browseNas(path)
    if (seq !== nasBrowseSeq) return
    if (res && res.code === 0 && res.data) {
      nasCurrentPath.value = res.data.path || path
      nasParent.value = res.data.parent || null
      nasEntries.value = Array.isArray(res.data.entries) ? res.data.entries : []
    } else {
      nasError.value = '目录读取失败，请稍后重试'
    }
  } catch (e: any) {
    if (seq !== nasBrowseSeq) return
    nasError.value = '读取 NAS 目录失败：' + (e?.message || '未知原因')
  } finally {
    if (seq === nasBrowseSeq) nasLoading.value = false
  }
}
function nasGoUp() {
  if (nasParent.value && !nasLoading.value) navigateNas(nasParent.value)
}
function confirmNasPick() {
  if (!nasSelected.value.length) return
  nasFiles.value = nasSelected.value.slice()
  // 本地文件与 NAS 文件同一批只走一种来源：选了 NAS 就清掉本地选择，避免元信息/进度混淆
  uploadFiles.value = []
  if (fileInputRef.value) fileInputRef.value.value = ''
  showNasPicker.value = false
}
function clearNasFiles() {
  if (uploading.value) return
  nasFiles.value = []
}

// 照片预览
const showImagePreview = ref(false)
const previewImageUrl = ref('')
const imagePreviewFailed = ref(false)
const showVideoPreview = ref(false)
const previewVideoUrl = ref('')
const videoPreviewFailed = ref(false)
const activeAlbumTab = ref('all')
const uploadPhotoType = ref('belly')

// 编辑照片
const showEditDialog = ref(false)
const editingPhoto = ref<PhotoItem | null>(null)
const editDate = ref('')
const editNote = ref('')
const editPhotoType = ref('belly')
/** 编辑时的标签文本（逗号连接），保存时原样交给后端归一 */
const editTags = ref('')
const editingIsVideo = computed(() => editingPhoto.value?.media_type === 'video')

// 预览信息
const previewItemData = ref<{ dateText: string; week: number | null; note: string; typeLabel: string; tags: string[]; isCover: boolean; mediaLabel: string } | null>( null)
/** 当前预览项在「当前筛选结果」里的位置（-1 = 没在预览）。翻页就在这个列表上走。 */
const previewIndex = ref(-1)
/** 手机左右滑的起点 X（touchend 时和终点比差值） */
let previewTouchX = 0

// 分类图标走 AppIcon 线性图标（原来用 emoji，安卓 WebView 强制反色会变形）
const albumTabs = [
  { key: 'all', icon: 'image', label: '全部' },
  { key: 'maternity', icon: 'heart', label: '孕妇照' },
  { key: 'belly', icon: 'camera', label: '孕肚照' },
  { key: 'baby', icon: 'baby', label: '婴儿照' },
  { key: 'video', icon: 'video', label: '视频' },
]

const photoTypeOptions = [
  { key: 'maternity', icon: 'heart', label: '孕妇照' },
  { key: 'belly', icon: 'camera', label: '孕肚照' },
  { key: 'baby', icon: 'baby', label: '婴儿照' },
]

/** 分类的中文名（卡片/预览/搜索都要用，别在三处各写一份 map） */
const PHOTO_TYPE_LABELS: Record<string, string> = {
  maternity: '孕妇照',
  belly: '孕肚照',
  baby: '婴儿照',
}
function typeLabelOf(photoType: string): string {
  return PHOTO_TYPE_LABELS[photoType] || photoType
}

/** 孕期档案的末次月经基准日（缺 LMP 时用预产期倒推 280 天） */
function lmpBaseOf(): string {
  const p = pregnancyStore.currentPregnancy
  if (!p) return ''
  if (p.last_period_date) return p.last_period_date
  if (p.due_date) return dayjs(p.due_date).subtract(280, 'day').format('YYYY-MM-DD')
  return ''
}

/**
 * 指定日期当天的孕周（不是「今天」的孕周）。
 * 为什么不直接用 gestationalAge.weeks：补传旧照片或修正照片日期时，按今天算会把
 * 孕 18 周的 B 超标成孕 30 周 —— 按孕周分组、搜索「孕18」与按孕周分册导出都会落错册
 * （与 DiaryView「孕周按日记那天算」同源）。日期早于末次月经或档案缺日期时返回 null。
 */
function gestationalWeekOn(dateStr: string): number | null {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const lmp = lmpBaseOf()
  if (!lmp) return null
  const age = gestationalAgeOn(lmp, dateStr)
  if (!age.valid || age.beforePregnancy) return null
  return age.weeks
}

/** 上传/编辑对话框日期下方的小字：告诉用户这个日期会被算成孕几周 */
function weekHintFor(dateStr: string): string {
  if (!dateStr) return ''
  const week = gestationalWeekOn(dateStr)
  if (week != null) return `按所选日期计算：孕 ${week} 周（自动同步）`
  const lmp = lmpBaseOf()
  if (!lmp) return '档案未填末次月经/预产期，该日期不记孕周'
  const age = gestationalAgeOn(lmp, dateStr)
  if (age.valid && age.beforePregnancy) return '该日期早于末次月经，不记孕周'
  return ''
}
const uploadWeekPreview = computed(() => weekHintFor(uploadDate.value))
const editWeekPreview = computed(() => (editingPhoto.value ? weekHintFor(editDate.value) : ''))

/** 一张照片的标签数组（库列是逗号连接文本，这里只拆不改写） */
function tagList(item: PhotoItem): string[] {
  return String(item.tags || '')
    .split(/[,，、;；|]/)
    .map(t => t.trim())
    .filter(Boolean)
}

/** 全相册出现过的标签（去重、按首次出现顺序），供顶部筛选条 */
const allTags = computed<string[]>(() => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const p of allPhotos.value) {
    for (const t of tagList(p)) {
      const key = t.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push(t)
    }
  }
  return out
})

/** 只拆不改写（上限与去重由前端判，落库前的清洗仍归后端 photo-tags 唯一真源） */
function splitTagText(text: string): string[] {
  return String(text || '').split(/[,，、;；|]/).map(x => x.trim()).filter(Boolean)
}
function hasTagText(current: string, t: string): boolean {
  return splitTagText(current).some(x => x.toLowerCase() === t.toLowerCase())
}
/**
 * 常用标签点一下 = 追加/移除（纯函数：传入当前文本、返回新文本）。
 * 模板里 ref 会被自动拆箱，所以这里不能收 Ref 对象。
 */
function toggleTagText(current: string, t: string): string {
  const list = splitTagText(current)
  const idx = list.findIndex(x => x.toLowerCase() === t.toLowerCase())
  if (idx >= 0) list.splice(idx, 1)
  else if (list.length < 8) list.push(t)
  return list.join(',')
}
/**
 * 常用标签点一下（两个对话框共用）：满 8 个还想加时明确提示。
 * 以前模板直接套 toggleTagText —— 第 9 个点了没反应也没提示，像按钮坏了。
 */
function clickQuickTag(which: 'upload' | 'edit', t: string) {
  const cur = which === 'upload' ? uploadTags.value : editTags.value
  if (!hasTagText(cur, t) && splitTagText(cur).length >= 8) {
    message.warning('最多添加 8 个标签，先删掉一个再加')
    return
  }
  const next = toggleTagText(cur, t)
  if (which === 'upload') uploadTags.value = next
  else editTags.value = next
}

/**
 * 一条记录是否命中搜索词。
 * 搜的是「用户记得住的东西」：描述、标签、日期、分类名、孕周。
 * 多个词用空格分开时要求**每个词都命中**（"孕27 B超" 才不会把 9 月的 B 超也捞出来）。
 */
function matchKeyword(item: PhotoItem): boolean {
  const words = keyword.value.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const date = parseServerTime(item.created_at)
  const hay = [
    item.note || '',
    tagList(item).join(' '),
    date.format('YYYY-MM-DD'),
    date.format('M月D日'),
    item.photo_type,
    typeLabelOf(item.photo_type),
    item.gestational_week != null ? `孕${item.gestational_week}周` : '',
    // 用户嘴里的词与库里的词不是一套：相册里能点的分类叫「视频」，库里是 media_type；
    // 界面上有个「封面」标，库里是 is_cover。不补这两句，搜「视频」「封面」会是 0 条。
    item.media_type === 'video' ? '视频' : '照片',
    Number(item.is_cover) === 1 ? '封面' : '',
  ].join(' ').toLowerCase()
  return words.every(w => hay.includes(w))
}

/** 按分类过滤后的照片（再叠一层标签筛选与搜索词） */
const filteredPhotos = computed(() => {
  let list = allPhotos.value
  if (activeAlbumTab.value === 'video') list = list.filter(p => p.media_type === 'video')
  else if (activeAlbumTab.value !== 'all') list = list.filter(p => p.photo_type === activeAlbumTab.value)
  if (activeTag.value) {
    const want = activeTag.value.toLowerCase()
    list = list.filter(p => tagList(p).some(t => t.toLowerCase() === want))
  }
  if (keyword.value.trim()) list = list.filter(matchKeyword)
  return list
})

/** 顶部总量：照片和视频分开数（"12 张照片 · 3 段视频"比"共 15 张"更贴事实） */
const countText = computed(() => {
  const total = allPhotos.value.length
  if (!total) return ''
  const videos = allPhotos.value.filter(p => p.media_type === 'video').length
  const photos = total - videos
  const parts: string[] = []
  if (photos) parts.push(`${photos} 张照片`)
  if (videos) parts.push(`${videos} 段视频`)
  const shown = filteredPhotos.value.length
  const base = `共 ${parts.join(' · ')}`
  return shown === total ? base : `${base}（当前 ${shown} 项）`
})

/** 当前分类的名字（空态文案要用） */
const activeTabLabel = computed(() => albumTabs.find(t => t.key === activeAlbumTab.value)?.label || '全部')

/** 「筛掉了」和「一张都没有」的文案必须分开，否则用户会以为数据丢了 */
const filterEmptyText = computed(() => {
  if (keyword.value.trim()) return `没有匹配「${keyword.value.trim()}」的内容`
  if (activeTag.value) return `没有「${activeTag.value}」标签的内容`
  return `「${activeTabLabel.value}」分类下还没有内容`
})

/** 空态下那句小字：搜索导致的「0 条」，再说「换个分类或标签」就是答非所问 */
const filterEmptyHint = computed(() => {
  if (keyword.value.trim()) return '关键词越短越容易搜到（可以只搜「B超」「9月」「孕27」）'
  return `相册里还有 ${allPhotos.value.length} 项，换个分类或标签就能看到`
})

/** 清掉分类、标签与搜索（空态里给一个出口，别让人自己猜怎么回去） */
function resetFilters() {
  activeAlbumTab.value = 'all'
  activeTag.value = ''
  keyword.value = ''
  exitSelectMode()
}

/** 退出选择模式前把勾选清干净：留着的话下次进来会「莫名其妙已选 8 项」 */
function exitSelectMode() {
  selectMode.value = false
  selectedIds.value = []
}

/** 缩略图 URL */
function thumbnailUrl(id: string): string {
  return photoApi.thumbnailUrl(id)
}

/** 原图 URL */
function fileUrl(id: string): string {
  return photoApi.fileUrl(id)
}

/** 格式化日期（created_at 为后端 UTC 串，须按 UTC 解析） */
function formatDate(dateStr: string): string {
  if (!dateStr) return ''
  return parseServerTime(dateStr).format('MM/DD')
}

/**
 * 孕周后缀。**不能用 `week || '?'`**：孕 0~3 周是真实值（刚测出来），
 * `||` 会把 0 当空值，卡片上显示成「孕?周」，等于告诉用户"没记录"。
 */
function weekSuffix(week: number | null | undefined): string {
  return week != null && week >= 0 ? ` · 孕${week}周` : ''
}

/** 卡片左上角那行元信息：日期 + 孕周（没有孕周就只显示日期，不印问号） */
function cardMeta(item: PhotoItem): string {
  return formatDate(item.created_at) + weekSuffix(item.gestational_week)
}

/**
 * 点卡片上的标签 = 按这个标签筛。
 * 必须同时把分类重置成「全部」：标签是全相册维度的，而当前分类可能正好不含这张，
 * 否则点完标签只看到「这个分类下还没有内容」，像是把照片筛没了。
 */
function pickTag(t: string) {
  activeTag.value = t
  activeAlbumTab.value = 'all'
}

/**
 * 分组（按月 / 按孕周）。
 * 组内一律按日期倒序；组之间按月倒序，或按孕周倒序（「未记录孕周」排最后）。
 * 按孕周是孕期相册的主线：孕 12 周和孕 28 周摆在一起才看得出变化。
 */
const groupedPhotos = computed<PhotoGroup[]>(() => {
  const groups: Map<string, PhotoGroup> = new Map()
  for (const photo of filteredPhotos.value) {
    const date = parseServerTime(photo.created_at)
    let key: string
    let label: string
    let sortKey: number
    if (groupMode.value === 'week') {
      const week = photo.gestational_week
      const hasWeek = week != null && week >= 0
      key = hasWeek ? `w${week}` : 'w-unknown'
      label = hasWeek ? `孕 ${week} 周` : '未记录孕周'
      sortKey = hasWeek ? week : -1
    } else {
      key = date.format('YYYY-MM')
      label = date.format('YYYY年M月')
      sortKey = Number(date.format('YYYYMM'))
    }
    if (!groups.has(key)) {
      groups.set(key, { monthKey: key, monthLabel: label, sortKey, items: [] })
    }
    groups.get(key)!.items.push(photo)
  }
  // 每组内按时间倒序
  for (const group of groups.values()) {
    group.items.sort((a, b) => parseServerTime(b.created_at).valueOf() - parseServerTime(a.created_at).valueOf())
  }
  return Array.from(groups.values()).sort((a, b) => b.sortKey - a.sortKey)
})

/** 预览用的扁平列表 = 当前筛选结果（翻页跟着筛选走：所见即所翻） */
const previewList = computed(() => filteredPhotos.value)

/**
 * 打开第 i 项（越界自动回绕）。图片/视频共用一套导航，类型变了就换弹窗。
 * 以前点开只能看一张：想看下一张必须先关掉、再点开、再等原图加载。
 */
function openPreviewAt(i: number) {
  const list = previewList.value
  if (!list.length) return
  const idx = ((i % list.length) + list.length) % list.length
  const item = list[idx]
  previewIndex.value = idx
  previewItemData.value = {
    dateText: parseServerTime(item.created_at).format('YYYY年MM月DD日'),
    week: item.gestational_week,
    note: item.note || '',
    typeLabel: typeLabelOf(item.photo_type),
    tags: tagList(item),
    isCover: Number(item.is_cover) === 1,
    mediaLabel: item.media_type === 'video' ? '视频' : '照片',
  }
  if (item.media_type === 'video') {
    showImagePreview.value = false
    previewVideoUrl.value = fileUrl(item.id)
    videoPreviewFailed.value = false
    showVideoPreview.value = true
  } else {
    showVideoPreview.value = false
    previewImageUrl.value = fileUrl(item.id)
    imagePreviewFailed.value = false
    showImagePreview.value = true
  }
}

/** 预览照片/视频 */
function previewItem(item: PhotoItem) {
  const idx = previewList.value.findIndex(p => p.id === item.id)
  openPreviewAt(idx < 0 ? 0 : idx)
}

/**
 * 点缩略图：选择模式下 = 勾选，平时 = 放大预览。
 * 两个动作必须分开，否则想批量删的人每点一张就弹一次大图。
 */
function onCardClick(item: PhotoItem) {
  if (selectMode.value) { toggleSelect(item); return }
  previewItem(item)
}

/** 缩略图作为按钮时的读屏文案（选择模式说清是勾选还是取消） */
function cardMediaAria(item: PhotoItem): string {
  const what = item.media_type === 'video' ? '视频' : '照片'
  const label = item.note || cardMeta(item)
  if (selectMode.value) return `${isSelected(item) ? '取消选中' : '选中'}${what}：${label}`
  return `预览${what}：${label}`
}

function toggleSelectMode() {
  if (selectMode.value) { exitSelectMode(); return }
  selectMode.value = true
  selectedIds.value = []
}

function isSelected(item: PhotoItem): boolean {
  return selectedIds.value.includes(item.id)
}

function toggleSelect(item: PhotoItem) {
  const i = selectedIds.value.indexOf(item.id)
  if (i >= 0) selectedIds.value.splice(i, 1)
  else selectedIds.value.push(item.id)
}

/** 当前筛选出来的是否已经全被选中（按钮文案要在「全选当前 / 取消全选」之间切换） */
const allVisibleSelected = computed(() => {
  const vis = filteredPhotos.value
  return vis.length > 0 && vis.every(p => selectedIds.value.includes(p.id))
})

/**
 * 选中但不在当前筛选结果里的数量。
 * 这个数不显示出来就是陷阱：在「全部」里选了 10 张，再切到「B超」只看到 2 张，
 * 点删除会把这 10 张全删掉。批量条上明写一句，用户才有机会发现。
 */
const hiddenSelectedCount = computed(() => {
  const vis = new Set(filteredPhotos.value.map(p => p.id))
  return selectedIds.value.filter(id => !vis.has(id)).length
})

/** 全选范围 = 当前筛选结果，不是整个相册。搜到 3 个再全选，删的就只是这 3 个 */
function selectAllVisible() {
  if (allVisibleSelected.value) { selectedIds.value = []; return }
  selectedIds.value = filteredPhotos.value.map(p => p.id)
}

function clearSelection() {
  selectedIds.value = []
}

/**
 * 批量删除确认。正文里说清「几张照片 + 几段视频」——
 * 只写「删除 12 项」的话，误选了视频也看不出来，而视频往往是最难补拍的。
 *
 * 这里必须是「点一次删除 → 弹一次框 → 点框里的删除才真删」，没有旁路：
 *   · 批量条上的按钮只调本函数，本函数里没有任何直接删除的分支
 *   · 真正发 DELETE 的入口只有 doBulkDelete，它只被 onPositiveClick 调用
 *   · bulkConfirming / bulkDeleting 双重闸门：框开着或正在删时，再点批量条不叠加
 */
function confirmBulkDelete() {
  if (bulkConfirming.value || bulkDeleting.value) return
  const ids = selectedIds.value.slice()
  if (!ids.length) return
  const picked = allPhotos.value.filter(p => ids.includes(p.id))
  if (!picked.length) {
    message.warning('选中的照片已不在相册里，请重新选择')
    selectedIds.value = []
    return
  }
  const videos = picked.filter(p => p.media_type === 'video').length
  const photoCount = picked.length - videos
  const parts: string[] = []
  if (photoCount) parts.push(`${photoCount} 张照片`)
  if (videos) parts.push(`${videos} 段视频`)
  // 删到封面照片要说一声：导出的纪念相册封面页会退回纯文字，用户在 PDF 里才发现就晚了
  const coverCount = picked.filter(p => Number(p.is_cover) === 1).length
  const coverTip = coverCount ? `其中 ${coverCount} 张是纪念相册的封面。` : ''
  bulkConfirming.value = true
  const done = () => { bulkConfirming.value = false }
  // 弹框本身抛错（provider 缺失等）时必须把闸门放掉，否则「删除」永远 disabled，
  // 用户只会觉得按了没反应 —— 但也绝不能在 catch 里直接删，那是绕过确认
  const fail = (e: unknown) => {
    bulkConfirming.value = false
    message.error('确认框没能打开，请刷新页面后重试')
    console.error('[相册] 打开删除确认框失败', e)
  }
  try {
    dialog.warning({
      title: `删除选中的 ${picked.length} 项？`,
      content: `${parts.join(' · ')}。${coverTip}文件会一起从 NAS 上删除，无法恢复。`,
      positiveText: '删除',
      negativeText: '取消',
      // 破坏性操作用红色主按钮，避免顺手点成默认高亮的那个
      positiveButtonProps: { type: 'error' },
      onPositiveClick: () => { void doBulkDelete(ids); done() },
      onNegativeClick: done,
      onClose: done,
      onMaskClick: done,
    })
  } catch (e) {
    fail(e)
  }
}

/**
 * 串行批量删。逐条发 DELETE 而不是拼一个批量接口：
 * ① 单条失败不连累其余；② 能说清「删到第几条」；③ 复用已有的文件/去重逻辑，不另开一条写路径。
 */
async function doBulkDelete(ids: string[]) {
  // 唯一发 DELETE 的地方，也是唯一该被确认框调用的地方：重入直接忽略，
  // 免得两个确认（或一次误触）对同一批 id 发两遍删除
  if (bulkDeleting.value || !ids.length) return
  bulkDeleting.value = true
  bulkTotal.value = ids.length
  bulkDone.value = 0
  const failed: string[] = []
  try {
    for (let i = 0; i < ids.length; i += 1) {
      try {
        await photoApi.delete(ids[i])
        bulkDone.value += 1
      } catch {
        failed.push(ids[i])
      }
    }
    const okCount = ids.length - failed.length
    if (okCount > 0) message.success(`已删除 ${okCount} 项`)
    if (failed.length) {
      // 失败的留在选中列表里，用户可以直接再点一次「删除」重试
      message.error(`有 ${failed.length} 项没删掉（网络或服务异常），已留在选中列表里`)
    }
    selectedIds.value = failed
    showImagePreview.value = false
    showVideoPreview.value = false
    previewIndex.value = -1
    await loadPhotos()
    // 删空了就连筛选一起清掉：只退选择模式的话，搜索词还留在框里（框跟着 allPhotos
    // 一起消失），用户接着传一张新照片，结果被上一次的搜索词过滤成 0 张 ——
    // 看起来就是「传上去了但相册里没有」
    if (!allPhotos.value.length) resetFilters()
  } finally {
    bulkDeleting.value = false
  }
}

/**
 * 设为 / 取消「纪念相册封面」。互斥由后端 PUT 负责（设 1 时把同孕期其它清 0），
 * 前端只发一个字段 —— 前端串行请求中途失败就会留下两张封面，那种活儿不该交给界面。
 */
async function toggleCover(item: PhotoItem) {
  // 连点两下会「设上又取消」，最终啥也没变还各弹一次提示：请求在飞时先锁住按钮
  if (coverBusyId.value) return
  coverBusyId.value = item.id
  const want = Number(item.is_cover) === 1 ? 0 : 1
  try {
    await photoApi.update(item.id, { is_cover: want })
  } catch {
    message.error('设置封面失败')
    return // finally 里会解锁
  } finally {
    coverBusyId.value = null
  }
  message.success(want ? '已设为相册封面' : '已取消封面')
  // 刷新失败只影响列表的新鲜度，不能说成「设置失败」—— 设置其实已经成功了
  await loadPhotos()
}

/** 翻页 ±1；到头回绕（第一张再往左 = 最后一张），不出现「按了没反应」 */
function stepPreview(delta: number) {
  if (previewIndex.value < 0) return
  openPreviewAt(previewIndex.value + delta)
}

/** 手机左右滑翻页：起点记 X，松手比位移 */
function onPreviewTouchStart(e: TouchEvent) {
  previewTouchX = e.changedTouches?.[0]?.clientX ?? 0
}
function onPreviewTouchEnd(e: TouchEvent) {
  const endX = e.changedTouches?.[0]?.clientX ?? previewTouchX
  const dx = endX - previewTouchX
  if (Math.abs(dx) < 40) return // 小位移当误触，别把「点开」读成「翻页」
  stepPreview(dx < 0 ? 1 : -1)
}

/** 键盘 ←/→ 翻页（电脑上看照片更顺手）；只在预览打开时接管，输入框里的方向键不动 */
function onPreviewKeydown(e: KeyboardEvent) {
  if (!showImagePreview.value && !showVideoPreview.value) return
  const tag = (e.target as HTMLElement)?.tagName
  if (tag === 'INPUT' || tag === 'TEXTAREA') return
  // 视频拿到焦点时，←/→ 是原生快进/快退，别抢
  if (tag === 'VIDEO') return
  if (e.key === 'ArrowLeft') { e.preventDefault(); stepPreview(-1) }
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepPreview(1) }
}

/** 编辑照片 */
function editPhoto(item: PhotoItem) {
  editingPhoto.value = item
  editDate.value = parseServerTime(item.created_at).format('YYYY-MM-DD')
  editNote.value = item.note || ''
  editPhotoType.value = item.photo_type
  editTags.value = tagList(item).join(',')
  showEditDialog.value = true
}

/** 保存编辑 */
async function handleEditSave(): Promise<boolean> {
  if (!editingPhoto.value || editSaving.value) return false
  editSaving.value = true
  try {
    await photoApi.update(editingPhoto.value.id, {
      photo_date: editDate.value,
      note: editNote.value,
      photo_type: editPhotoType.value,
      // 空串 = 显式清空全部标签（后端把 "" 归一成 NULL，与「没传」区分开）
      tags: editTags.value,
      // 日期改了孕周也要跟着变：后端 PUT 支持 gestational_week 列；null = 该日期不在孕期，清掉旧孕周
      gestational_week: gestationalWeekOn(editDate.value),
    })
    message.success('保存成功')
    showEditDialog.value = false
    await loadPhotos()
    return true
  } catch {
    message.error('保存失败')
    return false
  } finally {
    editSaving.value = false
  }
}

/**
 * 删除确认（应用内对话框，不用原生 confirm）。
 * 原生 confirm 在部分手机 WebView 里会被直接吞掉 —— 点「删除」既不弹窗也不删，
 * 用户只觉得按了没反应（CheckupScheduleView 踩过同一个坑）。正文里带上日期/孕周，
 * 删之前能确认删的是哪一张。
 */
function confirmDeletePhoto(item: PhotoItem) {
  // 连点「删除」不叠第二个确认框（与批量删 bulkConfirming 同一道闸门）
  if (deleteConfirmingId.value || deletingId.value) return
  const isVideo = item.media_type === 'video'
  const when = parseServerTime(item.created_at).format('YYYY年M月D日')
  const week = weekSuffix(item.gestational_week)
  const rawNote = String(item.note || '').trim()
  const note = rawNote ? ` · ${rawNote.length > 20 ? `${rawNote.slice(0, 20)}…` : rawNote}` : ''
  // 这张是纪念相册封面时要点明：删完导出的封面页会退回纯文字，事后在 PDF 里发现就晚了
  const coverTip = Number(item.is_cover) === 1 ? '这是纪念相册的封面。' : ''
  deleteConfirmingId.value = item.id
  const done = () => { deleteConfirmingId.value = null }
  try {
    dialog.warning({
      title: `删除这${isVideo ? '段视频' : '张照片'}？`,
      content: `${when}${week}${note}。${coverTip}文件会一起从 NAS 上删除，无法恢复。`,
      positiveText: '删除',
      negativeText: '取消',
      // 破坏性操作用红色主按钮，与批量删保持一致
      positiveButtonProps: { type: 'error' },
      onPositiveClick: () => { void deletePhoto(item); done() },
      onNegativeClick: done,
      onClose: done,
      onMaskClick: done,
    })
  } catch (e) {
    deleteConfirmingId.value = null
    message.error('确认框没能打开，请刷新页面后重试')
    console.error('[相册] 打开删除确认框失败', e)
  }
}

/** 执行删除照片 */
async function deletePhoto(item: PhotoItem) {
  if (deletingId.value) return
  deletingId.value = item.id
  try {
    await photoApi.delete(item.id)
    message.success('删除成功')
    // 预览正开着就关掉：删完还停在原位置，翻页会指向已不存在的项
    showImagePreview.value = false
    showVideoPreview.value = false
    previewIndex.value = -1
    await loadPhotos()
  } catch {
    message.error('删除失败')
  } finally {
    deletingId.value = null
  }
}

/** 文件选择（多选）：一次可以选多张，逐个校验后再批量上传 */
function onFileSelect(e: Event) {
  const target = e.target as HTMLInputElement
  const files = Array.from(target.files || [])
  uploadFiles.value = files
  // 清空原生 input：不清的话重选同一个文件不会触发 change（浏览器只在值变了才派发）
  target.value = ''
  // 本地文件与 NAS 选择二选一：选了本地文件就丢掉之前的 NAS 选中，避免混传来源不明
  if (files.length) nasFiles.value = []
}

/**
 * 提交上传（2026-12-11 支持多张）。
 * 逐张**串行**发：① 一张失败不影响其余；② 进度条能明确说「第 3/5 个」；
 * ③ 500MB 上限在发之前就判，超限的那张跳过并记账，不拦着其余几张。
 */
async function handleUploadSubmit(): Promise<boolean> {
  // 上传在途时忽略重复点击（按钮已 loading，这里再兜一层，防回车/脚本触发重入）
  if (uploading.value) return false
  // ⚠️ 这里的每个提前退出都必须给人话提示 —— 静默 return 会让用户觉得"点了没反应"
  //    （2026-09-26 用户实测：上传视频点击后毫无反馈。复现脚本 repro_album_video_upload.js：
  //      ① 无孕期档案时静默 return（请求不发、零提示）；② 上传全程按钮无 loading；
  //      ③ 超 500MB 被后端拒绝，但原因被 catch 吞掉只显示"上传失败"。）
  if (!uploadFiles.value.length && !nasFiles.value.length) { message.warning('请先选择要上传的文件，或从 NAS 选择'); return false }
  if (!pregnancyStore.currentPregnancy) {
    // 直链/刷新进来时档案可能还没加载：补取一次；仍没有则明确提示（不再静默返回）
    try { await pregnancyStore.fetchActivePregnancy() } catch { /* 下面统一提示 */ }
  }
  if (!pregnancyStore.currentPregnancy) {
    // 档案加载失败（网络/服务异常）≠ 真的没有档案：以前都提示「先去创建档案」，误导用户
    if (pregnancyStore.loadError) message.error('孕期档案没能加载出来（网络或服务异常），请稍后重试')
    else message.warning('请先在首页创建孕期档案，再来上传')
    return false
  }
  if (nasFiles.value.length) return await handleNasImportSubmit()

  const files = uploadFiles.value
  const MAX_UPLOAD_MB = 500
  const pregnancyId = pregnancyStore.currentPregnancy.id
  // 孕周按「所选照片日期」算（不是今天）：补传旧照片/改日期时按今天算会把周数标错
  const uploadDateStr = uploadDate.value || dayjs().format('YYYY-MM-DD')
  const weekOnDate = gestationalWeekOn(uploadDateStr)
  const okFiles = files.filter(f => {
    if (f.size > MAX_UPLOAD_MB * 1024 * 1024) {
      message.error(`${f.name} 过大（${(f.size / 1024 / 1024).toFixed(1)} MB），最大 ${MAX_UPLOAD_MB}MB —— 已跳过`)
      return false
    }
    return true
  })
  if (!okFiles.length) return false

  uploading.value = true
  uploadProgress.value = 0
  uploadLoadedBytes.value = 0
  uploadTotalBytes.value = 0
  uploadCancelledByUser = false
  uploadStalled = false
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  uploadAbort = controller
  let done = 0
  let cancelled = false
  let remainingOnCancel: File[] = []
  const failedFiles: File[] = []
  const failedReasons: string[] = []
  try {
    for (let i = 0; i < okFiles.length; i += 1) {
      const file = okFiles[i]
      uploadFileIndex.value = i
      uploadProgress.value = 0
      uploadLoadedBytes.value = 0
      uploadTotalBytes.value = file.size
      const isVideo = file.type.startsWith('video/')
      const formData = new FormData()
      formData.append('file', file)
      formData.append('pregnancy_id', pregnancyId)
      formData.append('photo_type', uploadPhotoType.value)
      formData.append('media_type', isVideo ? 'video' : 'photo')
      if (weekOnDate != null) formData.append('gestational_week', String(weekOnDate))
      if (uploadDate.value) formData.append('photo_date', uploadDate.value)
      if (uploadNote.value) formData.append('note', uploadNote.value)
      if (uploadTags.value) formData.append('tags', uploadTags.value)
      let lastProgressAt = Date.now()
      // 字节已经全部发完、正在等服务端落盘/生成缩略图时，不能再按「无进度」中止：
      // 500MB 视频传完后服务端还要移动临时文件、跑 ffmpeg 首帧，耗时可能超过 45 秒；这段由 axios 超时兜底
      let allBytesSent = false
      clearUploadWatchdog()
      if (controller) {
        // 看门狗：45 秒没有进度事件（Wi-Fi 掉线 / 切后台被冻结）就主动中止，别让用户对着进度条干等十几分钟
        uploadWatchdog = setInterval(() => {
          if (!allBytesSent && Date.now() - lastProgressAt > UPLOAD_STALL_MS) {
            uploadStalled = true
            controller.abort()
          }
        }, 5000)
      }
      try {
        // 按体积动态放宽超时：500MB 在较慢 Wi-Fi 上单次上传也要几分钟，固定 2 分钟会误报超时
        const timeoutMs = Math.max(120000, 120000 + Math.ceil(file.size / (1024 * 1024)) * 1500)
        await photoApi.upload(formData, (pct, loaded, total) => {
          const loadedN = Number(loaded) || 0
          const totalN = Number(total) || 0
          uploadProgress.value = pct
          uploadLoadedBytes.value = loadedN
          if (totalN) uploadTotalBytes.value = totalN
          // 字节全部发完 ⇒ 关掉看门狗（否则服务端处理稍慢就会被误判成「上传卡住」）
          if (totalN > 0 && loadedN >= totalN) {
            allBytesSent = true
            clearUploadWatchdog()
          }
          lastProgressAt = Date.now()
        }, { timeoutMs, signal: controller?.signal })
        done += 1
      } catch (e: any) {
        if (uploadCancelledByUser || uploadStalled) {
          const reason = uploadStalled ? '超过 45 秒没有上传进度，已自动停止' : '已手动停止上传'
          failedFiles.push(file)
          failedReasons.push(`${file.name}（${reason}）`)
          remainingOnCancel = okFiles.slice(i + 1)
          cancelled = true
          break
        }
        failedFiles.push(file)
        failedReasons.push(`${file.name}（${humanizeUploadError(e)}）`)
      } finally {
        clearUploadWatchdog()
      }
    }
    if (cancelled) {
      const left = failedFiles.concat(remainingOnCancel)
      uploadFiles.value = left
      message.info(`${uploadStalled ? '超过 45 秒没有上传进度，已自动停止' : '已停止上传'}；还有 ${left.length} 个文件没传完，已留在待传列表，检查网络后可再点「上传」重试`)
    } else {
      if (failedFiles.length) {
        message.error(`有 ${failedFiles.length} 个没传上去：${failedReasons.join('；')}。`
          + `这几个已留在待传列表，再点一次「上传」只重试它们`)
      }
      if (done > 0) message.success(okFiles.length > 1 ? `${done} 个文件上传成功` : '上传成功')
      // 🔴 2026-12-11 二修：原来不管成败都把选择清空 —— 部分失败时对话框还开着，
      //    但"已选 0 个文件"，用户得关掉重开、重选一遍、把描述和标签再填一遍。
      //    现在只有**全成功**才清空并关框；有失败就把失败的那几张留在选择里，
      //    描述/标签/日期一并保留（重试的就是同一批，元信息不该被清掉）。
      if (failedFiles.length) {
        uploadFiles.value = failedFiles
      } else {
        uploadFiles.value = []
        uploadNote.value = ''
        uploadTags.value = ''
        uploadDate.value = dayjs().format('YYYY-MM-DD')
        if (fileInputRef.value) fileInputRef.value.value = ''
        showUploadDialog.value = false
      }
    }
    uploadProgress.value = 0
    uploadLoadedBytes.value = 0
    uploadTotalBytes.value = 0
    uploadFileIndex.value = 0
    await loadPhotos()
    return done > 0
  } finally {
    clearUploadWatchdog()
    uploadAbort = null
    uploading.value = false
  }
}

/**
 * 从 NAS 批量导入（2026-12-25）。
 * 与本地多选上传同一套元信息（分类/日期/标签/描述）与失败留存策略：逐条串行、一条失败不影响其余，
 * 失败项留在 nasFiles 里可重试；全部成功才清空并关闭对话框。
 */
async function handleNasImportSubmit(): Promise<boolean> {
  if (uploading.value) return false
  if (isWebSession.value) { message.warning('家庭 Web 访问不支持从 NAS 导入，请改用本地上传'); return false }
  const preg = pregnancyStore.currentPregnancy
  if (!preg) { message.warning('请先在首页创建孕期档案，再来导入'); return false }
  const list = nasFiles.value.slice()
  if (!list.length) return false
  const pregnancyId = preg.id
  const uploadDateStr = uploadDate.value || dayjs().format('YYYY-MM-DD')
  const weekOnDate = gestationalWeekOn(uploadDateStr)
  uploading.value = true
  nasImporting.value = true
  nasImportTotal.value = list.length
  nasImportIndex.value = 0
  nasImportName.value = list[0]?.name || ''
  let done = 0
  const failed: NasEntry[] = []
  const failedReasons: string[] = []
  try {
    for (let i = 0; i < list.length; i += 1) {
      const entry = list[i]
      nasImportIndex.value = i
      nasImportName.value = entry.name
      try {
        const isVideo = /\.(mp4|webm|mov|avi|ogg|mkv|flv|wmv|m4v|3gp|3g2|mts|m2ts|ts|vob|rm|rmvb|asf)$/i.test(entry.name)
        await photoApi.importFromNas({
          nas_path: entry.path,
          pregnancy_id: pregnancyId,
          photo_type: uploadPhotoType.value,
          media_type: isVideo ? 'video' : 'image',
          photo_date: uploadDateStr,
          gestational_week: weekOnDate,
          ...(uploadNote.value ? { note: uploadNote.value } : {}),
          ...(uploadTags.value ? { tags: uploadTags.value } : {}),
        })
        done += 1
      } catch (e: any) {
        failed.push(entry)
        failedReasons.push(`${entry.name}（${humanizeUploadError(e)}）`)
      }
    }
    if (failed.length) {
      nasFiles.value = failed
      message.error(`有 ${failed.length} 个没导进去：${failedReasons.join('；')}。这几个已留在列表里，可再点「导入」重试`)
    } else {
      nasFiles.value = []
      uploadNote.value = ''
      uploadTags.value = ''
      uploadDate.value = dayjs().format('YYYY-MM-DD')
      message.success(list.length > 1 ? `${done} 个文件已从 NAS 导入` : '已从 NAS 导入')
      showUploadDialog.value = false
    }
    await loadPhotos()
    return done > 0
  } finally {
    uploading.value = false
    nasImporting.value = false
    nasImportIndex.value = 0
    nasImportTotal.value = 0
    nasImportName.value = ''
    if (!showUploadDialog.value) resetUploadForm()
  }
}

/** 把 axios 的英文错误翻成人话（原来只显示一句泛泛的"上传失败"，原因被吞掉） */
function humanizeUploadError(e: any): string {
  // 服务端明确给的原因（如「文件过大，最大支持 500MB」「视频格式不支持」）优先原样带出来
  const serverMsg = String(e?.response?.data?.message || '').trim()
  if (serverMsg) return serverMsg
  const raw = String(e?.message || '')
  if (/timeout/i.test(raw)) return '上传超时，请检查网络后重试（大视频建议连接 Wi-Fi）'
  if (/network/i.test(raw)) return '网络中断，未传完'
  if (e?.code === 'ERR_CANCELED' || /canceled/i.test(raw)) return '已取消'
  if (Number(e?.response?.status) === 413) return '文件太大，服务器拒绝了这次上传'
  return raw || '未知原因'
}

/**
 * 关掉上传对话框（含取消/点遮罩）时把选择与元信息清干净（2026-12-11 二修）。
 * 不清的话下次点「上传」会看到上一次残留的「已选 3 个文件」——用户以为已经传过，
 * 直接点上传又把旧文件重传一遍（多选之后这种情况的概率高得多）。
 */
function resetUploadForm() {
  // 上传在途时绝不清表单：清掉选择会让进度条消失、部分失败的文件也无处可回
  //（关闭入口已在模板里锁住：遮罩/Esc/关闭按钮/取消按钮上传中都不可用）
  if (uploading.value) return
  uploadFiles.value = []
  nasFiles.value = []
  nasSelected.value = []
  showNasPicker.value = false
  uploadNote.value = ''
  uploadTags.value = ''
  uploadDate.value = dayjs().format('YYYY-MM-DD')
  uploadPhotoType.value = 'belly'
  uploadProgress.value = 0
  uploadLoadedBytes.value = 0
  uploadTotalBytes.value = 0
  uploadFileIndex.value = 0
  if (fileInputRef.value) fileInputRef.value.value = ''
}

/** 请求序号：切换档案 / 连续刷新时只认最后一次发出的请求，旧回包直接丢 */
let loadSeq = 0

/** 列表变化后把已选中但已不存在的 id 清掉（其它端删了照片再刷新，别让幽灵 id 一直占着「已选」） */
function pruneSelection(photos: PhotoItem[]) {
  if (!selectedIds.value.length) return
  const alive = new Set(photos.map(p => p.id))
  selectedIds.value = selectedIds.value.filter(id => alive.has(id))
}

/** 加载照片列表 */
async function loadPhotos() {
  if (!pregnancyStore.currentPregnancy) return
  const seq = ++loadSeq
  loading.value = true
  loadFailed.value = false
  try {
    const pid = pregnancyStore.currentPregnancy.id
    const res: any = await photoApi.list(pid)
    if (seq !== loadSeq) return
    const photos: PhotoItem[] = res?.data || []
    photos.sort((a, b) => parseServerTime(b.created_at).valueOf() - parseServerTime(a.created_at).valueOf())
    allPhotos.value = photos
    pruneSelection(photos)
  } catch {
    if (seq !== loadSeq) return
    // 拉取失败 ≠ 相册为空（L-058 同类陷阱）：首次没有任何数据时进可重试的失败态；
    // 已有列表时保留旧数据并提示，别因为一次刷新失败把用户正在看的照片全清掉。
    if (allPhotos.value.length === 0) loadFailed.value = true
    else message.error('刷新相册失败，当前显示的可能是旧列表，请稍后重试')
  } finally {
    if (seq === loadSeq) loading.value = false
  }
}

/**
 * 重新加载入口（挂载 / 错误态按钮 / 切档案共用）。
 * 档案接口失败时 store 会把 currentPregnancy 置空 —— 必须先把档案拉回来再取照片，
 * 不能让「档案没加载出来」伪装成「空相册」，也不能让错误态的重试按钮点了没反应。
 */
async function retryLoad() {
  loadFailed.value = false
  const hadPregnancy = !!pregnancyStore.currentPregnancy
  if (!hadPregnancy) {
    loading.value = true
    try {
      await pregnancyStore.fetchActivePregnancy()
    } finally {
      loading.value = false
    }
  }
  if (pregnancyStore.isActive) {
    // 档案是这次拉取里刚出现的：watch（null → id）会重置并接手加载，这里不重复发请求
    if (!hadPregnancy) return
    await loadPhotos()
    return
  }
  if (pregnancyStore.loadError) loadFailed.value = true
}

/** 归档切换时把上一个档案的列表、筛选、选择与预览状态清干净 */
function resetAlbumState() {
  loadSeq += 1
  allPhotos.value = []
  loadFailed.value = false
  loading.value = false
  activeAlbumTab.value = 'all'
  activeTag.value = ''
  keyword.value = ''
  exitSelectMode()
  showImagePreview.value = false
  showVideoPreview.value = false
  previewIndex.value = -1
  previewItemData.value = null
  showEditDialog.value = false
  editingPhoto.value = null
  deleteConfirmingId.value = null
  deletingId.value = null
}

watch(
  () => pregnancyStore.currentPregnancy?.id,
  (pid, oldPid) => {
    if (pid === oldPid) return
    resetAlbumState()
    if (pid) void retryLoad()
  },
)

async function onImageError(item: PhotoItem) {
  item._imgFailed = true
}

/** 视频缩略图加载失败（编码不被浏览器支持时）→ 退化成占位图标 */
function onVideoError(item: PhotoItem) {
  item._videoFailed = true
}

/**
 * 视频封面（后端抽的首帧）加载失败 → 先退回 <video> 取首帧，别直接给用户一块灰瓦片。
 * 触发场景：老视频还没回填封面（此时 /thumbnail 返回原 mp4，<img> 解不开）、或封面文件丢失。
 */
function onVideoPosterError(item: PhotoItem) {
  item._posterFailed = true
}

function goHome() {
  router.push('/')
}

onMounted(async () => {
  window.addEventListener('keydown', onPreviewKeydown)
  await retryLoad()
})

onUnmounted(() => {
  // 不摘监听的话，离开相册后方向键还会在其它页面里翻这个已经卸载的列表
  window.removeEventListener('keydown', onPreviewKeydown)
})
</script>

<style scoped>
.album-view {
  max-width: 800px;
  margin: 0 auto;
  padding: 16px;
}

.album-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.album-heading {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  flex-wrap: wrap;
}

/* 总量：小字跟着标题，不另起一行抢版面 */
.album-count {
  font-size: 12px;
  color: var(--text-hint);
}

/* 分组方式切换 */
.album-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
}

/* 顶部按钮组（选择 / 上传） */
.album-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

/* 搜索行 */
.album-search {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0 0 8px;
}
.album-search-input {
  flex: 1;
  min-width: 0;
  padding: 8px 12px;
  font-size: 13px;
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-color);
}
.album-search-input:focus {
  border-color: var(--primary-color);
  outline: none;
  box-shadow: 0 0 0 3px var(--focus-ring-color);
}
.search-clear {
  flex-shrink: 0;
  padding: 4px 12px;
  font-size: 12px;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
}
.toolbar-label {
  font-size: 12px;
  color: var(--text-hint);
}
.group-switch {
  display: inline-flex;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-full);
  overflow: hidden;
}
.group-btn {
  font-size: 12px;
  padding: 4px 12px;
  border: 0;
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}
.group-btn.active {
  background: var(--primary-color);
  color: var(--text-inverse);
}

.album-title {
  font-size: 20px;
  font-weight: 700;
  margin: 0;
}

/* 相册分类 Tab */
.album-tabs {
  display: flex;
  gap: 6px;
  margin-bottom: 16px;
  overflow-x: auto;
  padding-bottom: 4px;
}
.album-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 14px;
  border-radius: 20px;
  font-size: 13px;
  cursor: pointer;
  background: var(--bg-color, #f8fafc);
  border: 1px solid var(--border-color, #e2e8f0);
  color: var(--text-color);
  white-space: nowrap;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s;
}
.album-tab.active {
  background: var(--primary-color, #c44680);
  border-color: var(--primary-color, #c44680);
  color: var(--text-inverse);
}

/* 上传分类选择 */
.photo-type-select {
  display: flex;
  gap: 8px;
}
.pt-option {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border-radius: 8px;
  font-size: 13px;
  cursor: pointer;
  color: var(--text-color);
  border: 1px solid var(--border-color, #e2e8f0);
  transition: background-color 0.2s, border-color 0.2s, color 0.2s;
}
.pt-option.selected {
  background: var(--primary-color, #c44680);
  border-color: var(--primary-color, #c44680);
  color: var(--text-inverse);
}

/* 空状态已统一到 components/common/StateBlock.vue（原先此处一份，
   ChecklistView / CheckupScheduleView 又各有一份 ⇒ 三处样式与文案风格不一致）。 */

/* 时间线容器 */
.timeline-container {
  position: relative;
}

.timeline-month {
  margin-bottom: 8px;
}

.month-header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  font-size: 16px;
  font-weight: 700;
  color: var(--text-color, #1e293b);
  padding: 12px 0 8px;
  border-bottom: 2px solid var(--border-color, #e2e8f0);
  margin-bottom: 8px;
}
.month-count {
  font-size: 12px;
  font-weight: 400;
  color: var(--text-hint);
}

/* 时间线项目 */
.timeline-item {
  display: flex;
  gap: 16px;
  min-height: 80px;
}

/* 左侧时间轴 */
.timeline-axis {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 24px;
  flex-shrink: 0;
  position: relative;
}

.axis-line {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 50%;
  width: 2px;
  background: var(--border-color, #e2e8f0);
  transform: translateX(-50%);
}

.axis-dot {
  position: relative;
  z-index: 1;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--primary-color, #c44680);
  border: 2px solid var(--bg-card, white);
  box-shadow: 0 0 0 2px var(--primary-color, #c44680);
  margin-top: 24px;
  flex-shrink: 0;
}

.axis-dot.dot-video {
  background: var(--stage-mid-color, #4FC3F7);
  box-shadow: 0 0 0 2px var(--stage-mid-color, #4FC3F7);
}

/* 右侧内容卡片 */
.timeline-card {
  flex: 1;
  background: var(--bg-card, white);
  border-radius: var(--radius-lg, 12px);
  padding: 12px;
  margin-bottom: 12px;
  box-shadow: var(--shadow-sm, 0 1px 3px rgba(0, 0, 0, 0.05));
  transition: transform 0.2s;
  display: flex;
  gap: 14px;
  align-items: flex-start;
}

.timeline-card:hover {
  transform: translateY(-1px);
  box-shadow: var(--shadow-md, 0 4px 12px rgba(0, 0, 0, 0.08));
}

.card-date {
  font-size: 12px;
  color: var(--text-hint, #94a3b8);
  margin-bottom: 6px;
}

.card-text {
  flex: 1;
  min-width: 0;
}

.card-media {
  cursor: pointer;
  border-radius: 8px;
  overflow: hidden;
  flex-shrink: 0;
  width: 140px;
  /* 封面标 / 勾选圈都压在图上，靠它定位 */
  position: relative;
}

/* 选择模式：整张卡片描一圈主色，扫一眼就知道哪几张被选中了 */
.timeline-card.card-picked {
  box-shadow: 0 0 0 2px var(--primary-color);
}

/* 封面标（左上皮色小牌） */
.cover-flag {
  position: absolute;
  top: 6px;
  left: 6px;
  padding: 2px 8px;
  border-radius: var(--radius-full);
  background: var(--primary-color);
  color: var(--text-inverse);
  font-size: 11px;
  line-height: 1.6;
  font-weight: 600;
  pointer-events: none;
}
/* 预览信息栏里的封面标：跟着标题走，不要绝对定位 */
.cover-flag-inline {
  position: static;
  display: inline-block;
  margin-left: 8px;
  vertical-align: middle;
}

/* 勾选圈（右上）。40×40 只算热区、视觉上是 26 的小圆，所以不跟全局 min-height 抬高度 */
.pick-mark {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-full);
  border: 2px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-inverse);
  font-size: 14px;
  line-height: 1;
}
.pick-mark-on {
  background: var(--primary-color);
  border-color: var(--primary-color);
}

/* 批量操作条：固定底部，离拇指近；出现时页面底部要让出等高的空档（.selecting） */
.album-view.selecting {
  padding-bottom: 96px;
}
.bulk-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  max-width: 800px;
  margin: 0 auto;
  padding: 10px 16px calc(10px + var(--safe-bottom));
  background: var(--bg-elev);
  border-top: 1px solid var(--border-color);
  box-shadow: var(--shadow-lg);
}
.bulk-info {
  font-size: 13px;
  color: var(--text-color);
  min-width: 0;
}
.bulk-progress {
  color: var(--text-hint);
  font-size: 12px;
}
/* 「有 N 项不在当前筛选」：不喧宾夺主，但也不能被当成主计数的一部分 */
.bulk-hidden {
  color: var(--text-hint);
  font-size: 12px;
}
.bulk-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}
.bulk-btn {
  padding: 4px 12px;
  font-size: 13px;
  border: 1px solid var(--border-color-strong);
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--text-secondary);
  cursor: pointer;
}
.bulk-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.bulk-btn-del {
  border-color: var(--primary-color);
  background: var(--primary-color);
  color: var(--text-inverse);
}

.media-thumb {
  width: 100%;
  max-height: 240px;
  object-fit: cover;
  border-radius: 8px;
  display: block;
}

.video-thumb-wrapper {
  position: relative;
}

.video-play-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.2);
  border-radius: 8px;
  transition: background 0.2s;
}

.video-play-overlay:hover {
  background: rgba(0, 0, 0, 0.35);
}

.play-icon {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  /* 圆底必须走令牌：原来写死半透明白 + var(--text-color)，深色模式下 --text-color 近白，
     白三角压在亮圆上几乎看不见。改 bg-card 底 + 描边后，深色底亮三角、浅色底深三角都清楚。 */
  background: var(--bg-card);
  border: 1px solid var(--border-color-strong);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  color: var(--text-color);
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.2);
}

.card-note {
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  margin-top: 8px;
  line-height: 1.5;
}

/* 上传表单 */
.file-col {
  /* n-form-item 内容区默认横向 flex：这里竖排，且宽度吃满对话框（防挤扁/溢出） */
  display: flex;
  flex-direction: column;
  width: 100%;
  min-width: 0;
}
/* 日期 + 孕周小字：竖排占满，避免 n-form-item 横向 flex 把小字挤到日期旁边 */
.date-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
  min-width: 0;
}

.file-input {
  margin-bottom: 8px;
  max-width: 100%;
}

/* 从 NAS 选择（2026-12-25） */
.nas-pick-row {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin: 2px 0 6px;
}
.nas-selected-box {
  background: var(--bg-tint-pink);
  border: 1px solid var(--border-color);
  border-radius: 8px;
  padding: 8px 10px;
  margin-bottom: 6px;
}
.nas-selected-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 6px 0 2px;
}
.nas-selected-chip {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--primary-700);
  background: var(--primary-100);
  border-radius: 10px;
  padding: 2px 8px;
}
.nas-browser {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}
.nas-breadcrumb {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--border-color);
  margin-bottom: 8px;
}
.nas-current-path {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nas-pick-tip {
  font-size: 12px;
  color: var(--text-secondary);
  margin-bottom: 6px;
}
.nas-pick-hint {
  font-size: 12px;
  line-height: 1.5;
  color: var(--text-hint);
  margin-bottom: 8px;
}
.nas-loading,
.nas-empty {
  text-align: center;
  padding: 40px 12px;
  color: var(--text-secondary);
  font-size: 14px;
}
.nas-error {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 32px 12px;
  color: var(--error-ink);
  font-size: 14px;
  text-align: center;
}
.nas-file-list {
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  -webkit-overflow-scrolling: touch;
}
.nas-entry {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 11px 8px;
  cursor: pointer;
  border-radius: 8px;
  user-select: none;
}
.nas-entry:hover {
  background: var(--bg-hover);
}
.nas-entry.is-selected {
  background: var(--tint-active);
}
.nas-entry-check {
  flex: 0 0 20px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 1px solid var(--border-color-strong);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 1;
  color: var(--text-inverse);
  background: var(--bg-card);
}
.nas-entry.is-dir .nas-entry-check {
  border-color: transparent;
  background: transparent;
  color: var(--text-hint);
  font-size: 18px;
}
.nas-entry.is-file.is-selected .nas-entry-check {
  background: var(--primary-color);
  border-color: var(--primary-color);
}
.nas-entry-icon {
  display: inline-flex;
  align-items: center;
  color: var(--primary-soft);
}
.nas-entry-name {
  flex: 1;
  min-width: 0;
  font-size: 14px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text-color);
}
.nas-entry-size {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--text-secondary);
}

.album-date-input {
  width: 100%;
  padding: 8px 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 8px;
  font-size: 14px;
  background: var(--bg-card, #fff);
  color: var(--text-color, #1f2937);
}
.album-date-input:focus {
  border-color: var(--primary-color, #c44680);
  outline: none;
  box-shadow: 0 0 0 3px var(--focus-ring-color, rgba(196, 70, 128, 0.12));
}

.file-name {
  font-size: 13px;
  color: var(--text-secondary, #64748b);
  margin-top: 4px;
  word-break: break-all;
}

/* 上传进度（大文件/视频时给"确实在传"的反馈） */
.upload-progress {
  margin: 2px 0 8px;
}
.upload-progress-text {
  font-size: 12px;
  color: var(--text-secondary, #64748b);
  margin-top: 4px;
  overflow-wrap: anywhere;
}
.upload-progress-actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 6px;
}

/* 上传对话框里的「支持格式」说明 */
.format-hint {
  margin-top: 8px;
  padding: 8px 10px;
  background: var(--bg-color-2, #f8fafc);
  border: 1px solid var(--border-color, #eef2f7);
  border-radius: 8px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--text-secondary, #64748b);
  /* 中英混排的长说明：允许在任意字符间断行，杜绝撑宽容器 */
  overflow-wrap: anywhere;
}
.format-hint .fh-label {
  display: inline-block;
  min-width: 34px;
  margin-right: 6px;
  color: var(--lilac-ink, #7c3aed);
  font-weight: 500;
}
.format-hint .fh-muted {
  color: #94a3b8;
}

/* 卡片操作按钮 */
.card-actions {
  margin-top: 10px;
  display: flex;
  gap: 8px;
}

.card-action-btn {
  padding: 4px 12px;
  font-size: 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 16px;
  background: var(--bg-elev, #ffffff);
  cursor: pointer;
  transition: all 0.2s;
  color: var(--text-secondary, #64748b);
}
.card-action-btn:hover {
  background: var(--bg-color-2, #f8fafc);
  border-color: var(--border-color-strong, #cbd5e1);
}
.card-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.card-action-del:hover {
  background: var(--bg-tint-danger, #fef2f2);
  border-color: #fca5a5;
  color: var(--error-ink, #dc2626);
}

/* 「取消封面」是当前状态，用主色标出来，别和「设为封面」长得一样 */
.card-action-cover {
  border-color: var(--primary-color);
  color: var(--primary-color);
}

/* 自定义标签（2026-12-11）：筛选条 / 卡片芯片 / 编辑器。
   颜色一律走 variables.css 令牌（主题令牌体检会拦硬写亮色，深色模式也不能靠硬编码蒙混） */
.album-tags {
  display: flex; flex-wrap: wrap; gap: 6px; margin: 4px 0 12px;
}
.tag-chip {
  font-size: 12px; line-height: 1; padding: 5px 9px; border-radius: 12px;
  background: var(--bg-color-2); color: var(--primary-color);
  border: 1px solid var(--border-color-strong); cursor: pointer; white-space: nowrap;
}
.tag-chip.active { background: var(--primary-color); color: var(--text-inverse); border-color: var(--primary-color); }
.tag-chip-sm { font-size: 11px; padding: 4px 8px; }
.card-tags { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.tag-editor { width: 100%; display: flex; flex-direction: column; gap: 6px; }
.tag-quick { display: flex; flex-wrap: wrap; gap: 5px; }
.tag-hint { font-size: 11px; color: var(--text-secondary); }

/* 日期选择器在弹窗中的 z-index 修复 */
:deep(.n-date-picker) {
  z-index: 1000;
}

/* 大图预览：图片撑满可用高度、翻页按钮压在图上、张数计数在右上角。
   容器统一 max-width:100%，避免 92vw 的弹窗里再被图片撑出横向滚动。 */
.preview-stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 220px;
  max-width: 100%;
  overflow: hidden;
  touch-action: pan-y; /* 左右滑交给翻页，上下滑仍可滚页面 */
}
.preview-media {
  display: block;
  max-width: 100%;
  max-height: 70vh;
  width: auto;
  height: auto;
  object-fit: contain;
  border-radius: var(--radius-sm);
  background: var(--bg-color-2);
}
.preview-video {
  width: 100%;
  max-height: 80vh;
}
.preview-nav {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  /* 40×40：正好等于移动端全局的「可点区域 ≥40px」下限（global.css 里 button 有 min-height:40px，
   写 36 会被它抬成 36×40 的椭圆） */
  width: 40px;
  height: 40px;
  border-radius: var(--radius-full);
  /* 底色走令牌（--bg-card 深浅两套都有值）：硬写半透明白在深色模式下是一块刺眼的白斑，
     主题令牌体检也会当场拦红 */
  border: 1px solid var(--border-color-strong);
  background: var(--bg-card);
  color: var(--text-color);
  font-size: 22px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: var(--shadow-md);
  transition: background-color var(--transition-fast);
  opacity: 0.92;
}
.preview-nav:hover {
  background: var(--bg-elev);
  opacity: 1;
}
.preview-nav-prev { left: 6px; }
.preview-nav-next { right: 6px; }
.preview-counter {
  position: absolute;
  top: 6px;
  right: 6px;
  padding: 3px 8px;
  border-radius: var(--radius-full);
  background: rgba(0, 0, 0, 0.55);
  color: var(--text-inverse);
  font-size: 12px;
  line-height: 1.4;
}
.preview-fallback {
  padding: 32px 16px;
  text-align: center;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1.8;
}
.preview-fallback-icon {
  margin-bottom: 8px;
}
.preview-fallback-hint {
  font-size: 13px;
  color: var(--text-hint);
  margin-top: 4px;
}
.preview-download {
  display: inline-block;
  margin-top: 12px;
  color: var(--lilac-ink);
}
.preview-info {
  margin-top: 16px;
  text-align: left;
  padding: 12px;
  background: var(--bg-color-2);
  border-radius: var(--radius-sm);
}
.preview-info-title {
  font-weight: 600;
  margin-bottom: 8px;
  color: var(--text-color);
}
.preview-info-note {
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1.6;
}
.preview-info-type {
  color: var(--text-hint);
  font-size: 12px;
  margin-top: 8px;
}

/* 键盘可达：div/span 模拟按钮后补焦点环（原生 button 已有全局样式） */
.album-tab:focus-visible,
.tag-chip:focus-visible,
.pt-option:focus-visible,
.card-media:focus-visible {
  outline: 2px solid var(--primary-color);
  outline-offset: 2px;
}

/* 响应式 */
@media (max-width: 768px) {
  .album-view { padding: 8px; }
  .album-header { margin-bottom: 12px; }
  .album-title { font-size: 17px; }
  .album-tabs { gap: 4px; }
  .album-tab { padding: 5px 10px; font-size: 12px; }
  /* 手机端：卡片上下布局（图片在上，文字在下）。
     整体目标：一屏能看到约两张卡片（用户反馈「页面很大、交互难」）——
     图更矮、内边距更小、时间线轴收窄，把宽度还给内容。 */
  .timeline-card { flex-direction: column; gap: 8px; padding: 10px; margin-bottom: 10px; }
  .card-media { width: 100%; max-width: none; }
  .media-thumb { max-height: 150px; width: 100%; object-fit: cover; }
  .timeline-item { gap: 6px; }
  .timeline-axis { width: 14px; }
  .axis-dot { width: 8px; height: 8px; margin-top: 18px; border-width: 1px; }
  .month-header { font-size: 14px; padding: 10px 0 6px; }
  .card-date { font-size: 12px; }
  .card-actions { margin-top: 6px; }
  .card-action-btn { padding: 4px 10px; }
  /* 空状态与提示的窄屏保护已随 StateBlock 一起搬走（长英文词组 HEIC/HEIF 不撑破窄屏）。 */
  /* 预览：手机上把图放矮一点，留出可点区域又不挡画面 */
  .preview-media { max-height: 58vh; }
  .preview-info { padding: 10px; }
  .album-toolbar { flex-wrap: wrap; }
  /* 批量条在窄屏上不换行：按钮组允许被压缩，但删除按钮要一直够得着 */
  .bulk-bar { padding: 8px 10px calc(8px + var(--safe-bottom)); gap: 6px; }
  .bulk-actions { gap: 6px; }
  .bulk-btn { padding: 4px 10px; font-size: 12px; }
  .album-view.selecting { padding-bottom: 88px; }
}
</style>
