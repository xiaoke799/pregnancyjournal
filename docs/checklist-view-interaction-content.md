# 清单页 ChecklistView.vue 交互 / 文案 / 无障碍 25 点打磨（P3-104）

- 日期：2026-12-23（打磨轮 05:17）
- 对象：`frontend/src/views/ChecklistView.vue`（修前 660 行 / 29,244 B / CRLF）＋ `frontend/src/components/common/AppIcon.vue`（新增 3 枚线性图标）
- 修后：`ChecklistView.vue` 803 行 / 36,169 B / CRLF（CR=LF=803，无 BOM）；`AppIcon.vue` 171 行（LF）
- 依据：文件内既有结论（第 155-157 行「结构位置不用彩色 emoji，Android WebView 强制反色会变形」）、后端 `routes/checklist.js` `POST /checklists/:id/init-default` 实现（`DELETE FROM checklist_item WHERE checklist_id = ? AND is_custom = 0` 后重建 → 默认条目勾选全部清空）、仓库二次确认口径（`useDialog`，见 `CheckupScheduleView.confirmDeletePreviewReport`）、通用交互正确性。

## 一、逐项打磨点（25 点）

| # | 修前问题（证据） | 修后 |
|---|---|---|
| 1 | 新分类输入框打字一字即消失：`@input` 把 `newItemCats[cl.id]` 改成 `__custom__:…`，第 65 行 `v-if="!newItemCats[cl.id]?.startsWith('__new__:')"` 立即为真 → `<select>` 重新出现替换输入框 | 哨兵改为裸值 `'__new__'`；`v-if="newItemCats[cl.id] !== '__new__'"`；输入只写 `newItemCustomCat`，不再改 `newItemCats` |
| 2 | 新分类名被拼前缀：`__custom__:${newItemCats[cl.id].split(':')[1]}${e.target.value}` 把选项值里的 `👩 妈妈` 拼到用户输入前（分类变「👩 妈妈宝宝」） | `addCustomItem` 只在 `cat === '__new__'` 时取 `newItemCustomCat[cl.id].trim()`；空名 `message.warning('请填写新分类名')` 且不提交 |
| 3 | 新分类选项写死 `value="__new__:👩 妈妈"`，选项文案却叫「新分类」 | 改为 `<option value="__new__">新分类</option>`，`不分类` 直接 `'_none_'` |
| 4 | 选中「新分类」后无法退回下拉选择（旧写法同理，只能刷新页面） | 新增「返回选分类」按钮 + `cancelNewCategory()` 清空哨兵与输入 |
| 5 | 点「+ 添加物品」自动聚焦后激活态立刻丢失：输入框 `@focus="showAddItemFor(cl)"` 复用 toggle，函数首行「已经激活 → 置 null」把刚设的 `activeAddChecklistId` 清掉，`.active` 样式一闪即失 | 拆成 `activateAddItem`（只激活）与 `focusAddItem`（激活 + 展开 + 滚动聚焦）；`@focus` 走 `activateAddItem` |
| 6 | 「+ 添加物品」二次点击把添加栏收起（toggle 语义），已输入文字 / 焦点丢失 | 按钮走 `focusAddItem`，再次点击只保持激活并聚焦，不收起、不清输入；`@keydown.stop` 防冒泡触发卡片折叠 |
| 7 | 添加物品无提交中保护：双击 / 连按回车会重复 POST 插入重复条目 | 新增 `addingCustom` 在途标记：入口 `if (!name || addingCustom[cl.id]) return`，`finally` 复位；按钮 `:disabled="… || !!addingCustom[cl.id]"` |
| 8 | 搜索词未 trim：判断用 `f.search.trim()`，但 `const query = f.search.toLowerCase()` 带首尾空格 → 搜不到 | 改为 `f.search.trim().toLowerCase()` |
| 9 | 筛选/搜索后组头计数与百分比仍是全量（选「未准备」组头显示 5/5 100%，点开 0 条） | 新增 `visibleGroups()`：按筛选结果重算 `checked / items.length / percentage`，无命中分组隐藏；模板改用 `visibleGroups(cl.id)` |
| 10 | 筛选/搜索无结果无提示：`Object.keys(groupedItems(cl.id)).length > 0` 永远为真，只剩一排组头，用户以为渲染坏了 | 空态文案区分：`hasActiveFilter(cl.id) ? '没有符合条件的条目' : '暂无条目'` |
| 11 | 加载失败 + 空清单同时显示：`loadError` 红条下面 StateBlock `v-else-if="checklists.length === 0"` 仍出「暂无清单数据」，把失败说成空 | 空态条件加 `&& !loadError` |
| 12 | `ensureDefaults` 返回 `code!==0`（如 1004「档案在 NAS 上不存在，请回设置页重新选择档案」）被忽略，随后 `list` 返回空数组 → 只显示「暂无清单数据」，可操作文案被吞 | 读出 `ensureRes.code !== 0` 存 `initError`；列表为空时写入 `loadError` 展示后端原文 |
| 13 | `ensureDefaults` 网络异常直接抛进外层 catch，阻断后面的只读 `list`（已有清单也读不出来） | 单独 try/catch `console.warn`，失败后继续 `await checklistApi.list(...)` |
| 14 | 切空孕期档案（`currentPregnancy?.id` 变 undefined）时 `watch` 里 `if (pid) loadChecklists()` 什么都不做，上一份档案的清单继续挂在页面；切档案也未清各清单搜索/筛选/展开态 | 新增 `resetChecklistState()`：清空 `checklists` / `expandedLists` / `expandedGroups` / `initializedLists` / `knownGroups` / `perChecklistFilter` / 添加栏状态 / `loadError`；`watch` 先 reset 再按新 pid 加载 |
| 15 | 每次 `loadChecklists` 都把全部清单重新塞进 `expandedLists` 并展开所有分组：用户折叠后任意一次 add/delete/refresh 后全部被强行展开 | 新增 `syncExpandedState()` + `initializedLists` + `knownGroups`：只在首次见到清单/分组时默认展开，reload 保留用户折叠态，新分组默认展开 |
| 16 | 勾选条目无并发保护、非乐观更新：快速双击两次都按旧值算目标态，后回来的响应按「当前值取反」把本地状态改回 0，而服务器是 1（界面/库漂移）；点击还要等接口回来 checkbox 才动 | 新增 `itemBusy` 在途忽略 + 乐观更新（先翻本地）+ 失败回滚 `item.is_checked = prev` + 文案「更新失败，已恢复原状态」 |
| 17 | 「刷新默认清单（含必备标签）」一键无二次确认：后端 `init-default` 会删掉所有 `is_custom=0` 条目重建 → 默认条目勾选状态全部清零，用户不知道 | 改走 `confirmRefreshDefaults()` → `useDialog.warning`（说明「已勾选的默认条目会恢复为未准备，自定义物品保留」），确认后才刷新 |
| 18 | 刷新按钮文案「含必备标签」不准确（实际是重建默认条目并重置勾选）；空清单时按钮仍显示，点了循环 0 次还提示「刷新成功」 | 文案改「刷新默认清单（重置默认条目勾选，保留自定义物品）」；`.refresh-section` 加 `v-if="checklists.length > 0"` |
| 19 | 刷新中途失败只 `message.error('刷新失败')`，前面几张清单可能已被重置但界面不重新加载（界面与库不一致） | `refreshAllDefaults` 逐张计数 `failed`，`finally` 必 `await loadChecklists()`，按 `failed` 提示「有 N 套清单刷新失败，已重新加载当前数据」/ 成功 |
| 20 | 删除自定义物品一键即删，无二次确认；删除按钮用 `close`（关闭语义）图标 | 新增 `confirmDeleteItem()`（`dialog.warning`：删除后无法恢复）；图标改 `AppIcon name="trash"` |
| 21 | 未分类条目分组头直接显示内部占位符 `_none_` | 模板显示 `catName === '_none_' ? '未分类' : catName` |
| 22 | 清单说明文案旧词与病句：`生产时产房用品` / `待产用品、及生产完住院用品`（多一个「及」）/ `坐月子用品` | 改 `分娩时产房用品` / `待产及住院期间用品` / `产褥期（坐月子）用品` |
| 23 | 卡片图标 🛏️🏥🤱📋 是结构位置彩色 emoji，与本文件第 155-157 行自述「Android WebView 强制反色时会变形，结构位置改线性 SVG」矛盾 | `getChecklistIcon` 返回 `bed / hospital / baby / clipboard`，模板改 `<AppIcon :name="..." :size="18" />`；`AppIcon.vue` 新增 `bed / hospital / baby` 三枚 24×24 线性图标 |
| 24 | 卡片头 / 分组头是裸 `<div @click>`，无 `role`、`tabindex`、键盘事件、`aria-expanded`，键盘用户无法展开/折叠 | 两处均加 `role="button" tabindex="0" :aria-expanded` + `@keydown.enter.prevent` / `@keydown.space.prevent` 调同一个 toggle |
| 25 | 死代码：`searchQuery`、`filterStatus` refs 从未使用；模板 `ref="addInputRefs"` 无对应 `ref` 声明 | 全部删除 |

## 二、验证

- 套件扩展：`tools/verify/verify_checklist_progress.js` 新增 E3 段 26 项（新分类哨兵/输入/提交 4 项、添加栏激活/聚焦/防重 3 项、搜索/筛选/空态 4 项、加载/切档案/展开态 4 项、勾选/刷新/删除 5 项、文案/图标/无障碍/死代码 6 项），套件 **53 → 79 项，79 通过 / 0 失败**。
- Red Check：换回修前 `ChecklistView.vue` + `AppIcon.vue` → **53 通过 / 26 失败（exit 1）**，E3 全红；还原修后 79/0，sha256 `826C192EA203262CF0C858C7FADC7CD5E875172C4A63A358DB3A186183B46E7C` 一致。
- Break Check：写回 `__new__:👩 妈妈`、去掉搜索 trim、空态条件退回 `checklists.length === 0`、改回「生产时产房用品」→ **75 通过 / 4 失败（exit 1）**（对应 4 条断言红）；还原 79/0。
- gate：`node tools/verify/gate.js --staged`（私有 index，本轮 5 个文件）→ 退出码 0；必跑 9/9 套全绿、0 个脚本、291 项：verify_checklist_progress 79、verify_template_vars PASS、verify_render 15 页 PASS(45s)、verify_week_text 39、verify_stable_list_keys 3、verify_state_block 49、verify_harness_discipline 71/0/1 skip、verify_inflight_baseline 42、verify_rule_coverage 8/8；唯一红灯 `verify_frontend_types` 为在途基线（`AuditCard.vue(14,52)` TS2322，vue-tsc 日志仅此 1 条，非本轮文件，闸门不拦截）。

## 三、Not run / 遗留

- `npm run build`：并行在途期不构建（`verify_checkup_frontend_patch` 的 S2 等下次构建后统一补验）。
- 真机验证：打磨阶段 A，留待阶段 B。
- 交互行为（focus 不丢失 active、二次确认弹窗、键盘 Tab/Enter）已有源码级断言与浏览器渲染（verify_render）覆盖，未做真实手机 WebView 点击走查（阶段 B 补）。
- 清单说明文案里的「产褥期（坐月子）」为通俗+规范并写，保留用户可理解性。