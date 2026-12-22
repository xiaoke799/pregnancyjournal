# 相册页 AlbumView.vue 交互 / 孕周口径 / 无障碍 47 点打磨（P3-106）

- 日期：2026-12-23（打磨轮 06:17）
- 对象：`frontend/src/views/AlbumView.vue`（修前 74,329 B / 1,969 行 / CRLF）＋ `frontend/src/stores/pregnancy.ts`（修前 4,097 B / 125 行 / LF）
- 修后：`AlbumView.vue` 87,966 B / 2,263 行 / CRLF（CR=LF=2,263，无 BOM，sha256 `E529C7BE40455B2F0F2D8B8E86E5A78E4831161B731C8E62E88E22B5D710D65A`）；`pregnancy.ts` 4,616 B / 132 行 / LF（sha256 `094C18EA0593E2A279A4F578465352551407DC80FAE1DCE73B7759324AD251A5`）
- 依据：后端 `routes/photo.js`（POST 把 `req.body.gestational_week` 直接入库、`gestational_week || null`；PUT 支持更新 `gestational_week` 列）、`GET /pregnancies/active` 无档案时回 `{code:1001,message:'没有活跃的孕期档案'}` → axios 拦截器 reject → store catch 吞成 `currentPregnancy=null`；`probe_timezone_display`（AlbumView 必须恰好 2 处用 `parseServerTime` 排序）、`verify_user_feedback_038`、`verify_video_poster`、`probe_theme_tokens`（AlbumView 硬写白额度 1 处，现 0 处）、`docs/LESSONS.md` L-058（「没档案」与「没拉到」要区分）、孕周口径（孕周 = 所选日期与 LMP 的整周差，缺 LMP 用预产期 − 280 天反推；早于 LMP 不记孕周）。

## 一、逐项打磨点（47 点）

| # | 修前问题（证据） | 修后 |
|---|---|---|
| 1 | 档案只有预产期（due_date）没填 LMP 时，无法按日期算孕周（`gestationalAge` 依赖 LMP） | 新增 `lmpBaseOf()`：优先 `currentPregnancy.lmp`，缺失时用 `due_date` − 280 天反推 |
| 2 | 相册没有「某天的孕周」计算口径，上传/编辑都只能拿当前孕周 | 新增 `gestationalWeekOn(dateStr)`：调 `gestationalAgeOn(lmpBase, dateStr)`，早于 LMP / 基准日无效 / 日期非法返回 `null` |
| 3 | 日期输入框下方无孕周提示，用户不知道这张照片会记成第几周 | 新增 `weekHintFor(dateStr)`：返回「约孕 N 周」或「早于末次月经，不记录孕周」/「档案缺末次月经或预产期，不记录孕周」 |
| 4 | 上传/编辑两处日期与孕周无联动 | 新增 `uploadWeekPreview` / `editWeekPreview` computed，随日期选择实时刷新 |
| 5 | 上传时 `gestational_week` 取今天的 `pregnancyStore.gestationalAge?.weeks`：补传 20 周时的旧照片会被标成今天的 28 周（后端 POST 直接入库） | 上传按 `uploadDate` 算 `weekOnDate = gestationalWeekOn(uploadDateStr)` 传 `gestational_week`（无基准/早于 LMP 传 null），不再用当前孕周 |
| 6 | 编辑改了照片日期后 `gestational_week` 不重算（旧孕周留在库里，卡片显示与日期矛盾） | 保存发 `gestational_week: gestationalWeekOn(editDate.value)`：改日期孕周跟着变，null 清掉旧值 |
| 7 | 上传框、编辑框日期下方无孕周反馈 | 两对话框日期下方显示孕周预览（`uploadWeekPreview` / `editWeekPreview`） |
| 8 | 日期早于 LMP 或档案缺基准日时，用户不清楚为什么没记孕周 | 预览文案明确说明「早于末次月经，不记录孕周」/「档案缺末次月经或预产期，不记录孕周」 |
| 9 | 上传在途时可点关闭 / Esc / 遮罩关掉上传框，正在上传的文件状态丢失、上传结果无处反馈 | `:closable="!uploading"` `:close-on-esc="!uploading"` `:mask-closable="!uploading"` |
| 10 | 上传在途「取消」按钮仍可点 | 取消按钮 `:disabled="uploading"` |
| 11 | 未选文件时「上传」可点；连点 / 回车会重复触发上传 | 上传按钮 `:disabled="!uploadFiles.length || uploading"`；`handleUploadSubmit` 开头 `if (uploading.value) return false` 拦重入 |
| 12 | 关框触发 `@after-leave="resetUploadForm"`，若上传在途会把正在传的文件清空；分类选择残留上一次的值 | `resetUploadForm` 开头 `if (uploading.value) return`，并把 `uploadPhotoType.value = 'belly'` 重置回默认 |
| 13 | 标签拆分 / 是否已选判断在两处模板各写一遍（split 逻辑不一致难维护） | 抽出 `splitTagText(text)` 与 `hasTagText(current, t)` |
| 14 | 标签已有 8 个时点常用标签「没反应」，用户不知道上限 | 抽出 `clickQuickTag(which, t)`：满 8 个时 `message.warning('最多添加 8 个标签，先删掉一个再加')`；上传与编辑两处模板统一走它 |
| 15 | 常用标签不显示已选态，点过没点过分不清；键盘不可达 | 快捷标签 `:class="{ active: hasTagText(...) }"` + `aria-pressed` + 键盘 Enter/Space；两处模板均改 `clickQuickTag` |
| 16 | 编辑框没有标签上限说明，与上传框口径不一致 | 编辑框补提示「最多 8 个，每个 16 字以内；点常用标签可快速增删」 |
| 17 | 选完同一文件再次选择不触发 `change`（原生 input 值未清） | `onFileSelect` 末尾 `target.value = ''` |
| 18 | 档案拉取失败（网络 / 服务异常）也提示「去建档 / 先上传第一张」，方向错了 | 上传前若 `pregnancyStore.loadError` 为真，提示「孕期档案没能加载出来（网络或服务异常），请稍后重试」，否则保留原提示 |
| 19 | 编辑视频时弹窗标题写死「编辑照片信息」 | 新增 `editingIsVideo` computed，modal `:title="editingIsVideo ? '编辑视频信息' : '编辑照片信息'"` |
| 20 | 编辑保存无在途锁：连点会发两次 PUT；保存中还能关框 | 新增 `editSaving`：`handleEditSave` guard `if (!editingPhoto.value || editSaving.value) return false` + finally 复位；保存按钮 `:loading="editSaving" :disabled="editSaving"`、取消 disabled、modal closable/close-on-esc/mask-closable 绑 `!editSaving` |
| 21 | 档案 store 把「真没档案（code 1001）」与「网络 / 5xx 没拉到」都吞成 `currentPregnancy=null`，页面只能当没档案处理（L-058 同类陷阱） | `pregnancy.ts` 新增 `loadError` ref：try 开头置 false，catch 里 `loadError.value = !/没有活跃/.test(...)`，`clearState` 置 false，并在 return 导出 |
| 22 | 挂载时只调 `loadPhotos`：档案没拉到（store 为空）时相册直接走空态，没有重试路径 | 新增 `retryLoad()`：先补拉档案再 `loadPhotos`（用 `hadPregnancy` 防 watch 重复请求；`loadError` 时置 `loadFailed=true`）；`onMounted` 改 `await retryLoad()` |
| 23 | 错误态「重试」只重拉照片，档案失败时点了没反应 | 错误态按钮 `@click="retryLoad"` |
| 24 | 没有孕期档案时显示「上传第一张照片」空态，诱导用户点上传（后端必然 1004 失败） | 模板新增无档案空态 StateBlock：`v-else-if="allPhotos.length === 0 && !loading && !pregnancyStore.isActive"`，`icon="baby"` `text="还没有孕期档案"` + 「去首页」按钮 |
| 25 | 切换当前孕期档案不刷新相册（旧档案照片留在页面），筛选/选择/预览态也不清 | 新增 `watch(() => pregnancyStore.currentPregnancy?.id, ...)`：先 `resetAlbumState()` 再重载 |
| 26 | 无档案空态没有去首页的入口 | 新增 `goHome()` → `router.push('/')` |
| 27 | `loadPhotos` 无请求序号：慢的旧回包会覆盖新筛选/新档案的列表，并提前把新请求的 loading 关掉 | 新增模块级 `let loadSeq = 0`：`const seq = ++loadSeq`，回包时 `seq !== loadSeq` 直接 return；`finally` 仅 `seq === loadSeq` 时关 loading |
| 28 | 刷新相册失败时清空已在看的列表变错误页（网络抖一下整页没了） | catch 中仅首次无数据才 `loadFailed=true`；已有列表保留并 `message.error('刷新相册失败，当前显示的可能是旧列表，请稍后重试')` |
| 29 | 刷新后其它端删掉的照片仍以幽灵 id 留在 `selectedIds`，批量删会带上不存在的项 | 新增 `pruneSelection(photos)`，刷新后按现存 id 修剪 `selectedIds` |
| 30 | 批量删除未拦截空选中，会弹「删除选中的 0 项？」 | `confirmBulkDelete` 开头 `if (!picked.length)` 提示并 return |
| 31 | 当前筛选无结果时「全选当前」仍可点 | 全选按钮 `:disabled="bulkDeleting || !filteredPhotos.length"` |
| 32 | 单张删除确认框可连点叠框 / 同批发两次 DELETE；确认按钮不是危险色；遮罩关闭不复位闸门 | 新增 `deleteConfirmingId`：`confirmDeletePhoto` 加闸门 `if (deleteConfirmingId.value || deletingId.value) return`、`positiveButtonProps: { type: 'error' }`、onNegativeClick/onClose/onMaskClick 复位闸门 |
| 33 | 删除确认里孕周显示与卡片不同口径（各写一遍） | 确认文案改用 `weekSuffix(item.gestational_week)`，与卡片同口径 |
| 34 | 单张删除在途无锁，连点重复 DELETE；按钮无进行中反馈 | 新增 `deletingId`：`deletePhoto` 开头 `if (deletingId.value) return`，`deletingId = item.id`，finally 清空；删除按钮文案「删除中…」 |
| 35 | 卡片按钮未标 `type="button"`；删除中还能点编辑 / 设封面；封面设置中按钮只是灰了没文案 | 卡片按钮统一 `type="button"`；删除按钮 `:disabled="deletingId !== null"`；编辑 `:disabled="deletingId === item.id"`；封面按钮 `:disabled="coverBusyId !== null || deletingId !== null"`，文案「设置中…」 |
| 36 | 预览信息栏只写分类，不区分照片/视频 | `previewItemData` 增 `mediaLabel`（视频/照片），图片与视频两处预览信息栏均改 `{{ previewItemData.mediaLabel }} · {{ previewItemData.typeLabel }}` |
| 37 | 预览翻页读屏文案写「上一张 / 下一张」，视频也叫「张」 | 两处导航按钮 `aria-label` 改「上一项 / 下一项」 |
| 38 | 无描述照片 `alt` 为空，读屏跳过 | 照片 `:alt="item.note || '孕期照片'"` |
| 39 | `.play-icon` 用 `rgba(255,255,255,0.9)` 白圆底 + 近白三角，深色模式下三角形几乎看不见 | 改 `background: var(--bg-card); border: 1px solid var(--border-color-strong); color: var(--text-color)` |
| 40 | `.album-tab.active` / `.pt-option.selected` 写死 `color: white`（token 纪律例外） | 改 `color: var(--text-inverse)`（`probe_theme_tokens --list-hard` AlbumView 硬写白 0 处） |
| 41 | 新元素缺样式：`.date-col` 未定义；禁用按钮无视觉；键盘焦点无焦点环 | 新增 `.date-col`、`.card-action-btn:disabled`，`.album-tab / .tag-chip / .pt-option / .card-media:focus-visible` 焦点环 |
| 42 | 分类 Tab / 分类选项用 emoji（📷💞等），安卓 WebView 强制反色会变形，且与 AppIcon 图标体系不一致 | `albumTabs` 图标改 AppIcon 名（image/heart/camera/baby/video），`photoTypeOptions` 改 heart/camera/baby，`PHOTO_TYPE_LABELS` 去 emoji；模板 tab 改 `<AppIcon :name="tab.icon" :size="14" />` |
| 43 | 分类 Tab 是裸 div，无 `role="tablist"/"tab"`、`aria-selected`、`tabindex`，键盘不可切换 | tabs 加 `role="tablist"` / `role="tab"` `:aria-selected` `:tabindex` + Enter/Space 键盘事件 |
| 44 | 标签筛选、卡片标签、分类选项、快捷标签均 `role="button" tabindex="0"` 缺失，无 `aria-pressed`，键盘不可用 | 四类元素统一 `role="button" tabindex="0"` + `aria-pressed` / `aria-label` + keydown Enter/Space |
| 45 | 卡片缩略图点击预览 / 勾选是裸 div，键盘不可达且读屏无文案 | `.card-media` 加 `role="button" tabindex="0" :aria-label="cardMediaAria(item)"` + 键盘；新增 `cardMediaAria(item)`（按选择态区分「预览/取消选择」文案） |
| 46 | 搜索框无 `aria-label`；清除按钮未标 `type` | 搜索框 `aria-label="搜索相册（描述、标签、日期或孕周）"`，清除按钮 `type="button"` |
| 47 | `.album-tab` / `.pt-option` 是块级布局，图标文字不居中；颜色未走 token | 加 `display: inline-flex; align-items: center` + `color: var(--text-color)`（`--text-inverse` 反色态） |

## 二、验证

- 套件扩展：`tools/verify/verify_user_feedback_038.js` 末尾新增 `P3-105` 断言段 155 行、48 条 `ok()`（孕周口径 5、上传框 8、编辑框 2、加载/切档案/竞态 8、选择/删除/封面 7、预览/样式 6、无障碍/图标 8，含 2 条反例：不再用今天的 `gestationalAge.weeks`、错误态按钮不再直接调 `loadPhotos`），套件 **151 → 199 项，199 通过 / 0 失败**。
- Red Check：还原修前 `AlbumView.vue` + `pregnancy.ts` → **151 通过 / 48 失败（exit 1）**，48 条新增断言全红；还原修后 199/0，sha256 `E529C7BE…D65A` / `094C18EA…51A5` 一致。
- Break Check：在修后文件上注入 6 处回退（上传孕周退回 `gestationalAge?.weeks`、上传框三属性退回 `true`、删除确认孕周退回手写拼接、刷新失败退回清空列表、tabs 去掉 `role="tablist"`、store 的 `loadError` 恒 false）→ **192 通过 / 7 失败（exit 1）**（对应 7 条断言红）；还原修后 199/0。
- 单独套件：`verify_template_vars` PASS（35 组件 / 3238 表达式）、`verify_state_block` 49/0、`verify_video_poster` 28/0/1 skip、`probe_timezone_display` 48/0（AlbumView 2 处 `parseServerTime` 排序保持）、`probe_theme_tokens --list-hard` AlbumView 硬写白 0 处（额度 1）。
- gate：`node tools/verify/gate.js --staged`（私有 index，本轮 5 个文件）→ 退出码 0；必跑 11/11 套全绿、476 项：verify_user_feedback_038 199、probe_timezone_display 48、verify_dose_rules 17、verify_template_vars PASS、verify_render 15 页 PASS(44s)、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8；唯一红灯 `verify_frontend_types` 为在途基线（`AuditCard.vue(14,52)` TS2322，vue-tsc 日志仅此 1 条，非本轮文件，闸门不拦截）。
- 后端观察（未改，`routes/photo.js` 并行脏只读）：POST 用 `gestational_week || null`，若前端传 0（满 40 周整）会被后端吞成 null；本页传 `gestationalWeekOn`（0 周仅 LMP 当天，临床上按 0 周记也少见），留作后续在后端修复时一并改成 `?? null`。

## 三、Not run / 遗留

- `npm run build`：并行在途期不构建（`verify_render` 渲染的是 `app/ui` 旧构建，本轮源码级 + 静态验证已过，真实打包留阶段 B）。
- 真机验证：打磨阶段 A，留待阶段 B。
- 真实手机 WebView 点击 / 键盘 Tab / 深色模式走查：已有源码级断言与多套件守护，真机走查留阶段 B。
- `routes/photo.js` POST 的 `gestational_week || null` 吞 0 问题属后端在途文件，本轮不碰，建议后端下一次改动时改 `?? null`。
- 曾尝试优化 `groupedPhotos` 排序（预计算时间戳）但因 `probe_timezone_display` 锁定两处 `parseServerTime` 排序而回滚，不计入本轮成果。