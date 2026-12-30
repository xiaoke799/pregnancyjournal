/**
 * 记录类「全入口」静态核查
 *
 * 背景：记录类新增一个类型，至少要接上 6 个入口（历史上漏一处就会出现
 * 「用户说这个功能没有」）。本脚本把每个类型在每个入口的存在性逐一断言。
 *
 * 用法：node verify_record_entrypoints.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = require('./_env').REPO;
const F = {
  dialog: `${ROOT}/frontend/src/components/record/AddRecordDialog.vue`,
  list: `${ROOT}/frontend/src/components/record/RecordList.vue`,
  view: `${ROOT}/frontend/src/views/RecordView.vue`,
  /** 记录页「快捷小弹窗」抽出的共享实现（胎动 / 宫缩）。
   *  ⚠️ 2026-09-30 起这两类的表单/取值域/备注标签从 RecordView 搬到这里
   *  （首页也要用同一份，写得两遍必长歪）。**断言要连这个文件一起看**，
   *  只盯 RecordView 会得出「字段没了」的假红。 */
  quick: `${ROOT}/frontend/src/components/record/QuickLogDialog.vue`,
  /** 全项目「多处必须一致的字面量」的唯一真源（心情/睡眠质量/…）——铁律 #34 */
  fmt: `${ROOT}/frontend/src/utils/format.ts`,
  /** 统计卡片已抽成共享组件：手机端独立的「统计」二级页面（/stats）使用它。
   *  ⚠️ 三围/胎心/宫缩这些统计卡现在断言这个文件，别再回 RecordView 里找（会假红）。 */
  panel: `${ROOT}/frontend/src/views/StatsView/StatsPanel.vue`,
  dayForm: `${ROOT}/frontend/src/views/StatsView/TodayFormCard.vue`,
  dayRows: `${ROOT}/frontend/src/utils/today-form.ts`,
  /** 单张曲线卡：参考带 / 阈值线 / 越界点 / 数据列表都在这一个文件里 */
  card: `${ROOT}/frontend/src/views/StatsView/MetricCard.vue`,
  statsPage: `${ROOT}/frontend/src/views/StatsView.vue`,
  /** 手机端记录区顶部切换条：「记录 / 统计」两个独立二级页面的共用入口（不占底栏） */
  tabs: `${ROOT}/frontend/src/components/record/RecordSectionTabs.vue`,
  /** 安全区变量：顶部 safe-top 只在 PWA standalone/fullscreen 启用 */
  safeCss: `${ROOT}/frontend/src/styles/variables.css`,
  /** 主布局：手机底栏 / 主滚动容器 / 路由切换复位 */
  layout: `${ROOT}/frontend/src/layouts/MainLayout.vue`,
  /** 记录类别元数据（icon/label/color/addable）的唯一真源。
   *  ⚠️ 2026-10-15 起类别清单从 RecordList.vue 抽到这里（统计页也要用同一个类目色，
   *  "运动色两处硬写"就是这么来的）。**类别清单断言必须读这个文件**，
   *  再回 RecordList.vue 里正则找会得到空集 ⇒ 一批假红。 */
  catMeta: `${ROOT}/frontend/src/utils/record-types.ts`,
  /** 记录项显示偏好（隐藏不关心的项）的唯一真源 + 管理弹窗 */
  vis: `${ROOT}/frontend/src/utils/record-visibility.ts`,
  visDialog: `${ROOT}/frontend/src/components/record/RecordVisibilityDialog.vue`,
  types: `${ROOT}/frontend/src/types/index.ts`,
  db: `${ROOT}/app/server/node/db.js`,
  api: `${ROOT}/app/server/node/routes/daily-record.js`,
  /** 首页看板。它与记录页是**两个入口**，同一个类别的名字/口径必须对得上 ——
   *  以前只断言「记录页内部自洽」，首页悄悄漏掉一整类没人发现过（饮水/运动/…15 类
   *  在首页一个字都不提）。2026-09-30 起首页必须对这些类别"报到"。 */
  dash: `${ROOT}/frontend/src/views/DashboardView.vue`,
  /** 记录项单项删除/清空工具（类型→独占列映射；睡眠/日记旧 note 兼容清理） */
  clear: `${ROOT}/frontend/src/utils/record-item-clear.ts`,
};
const src = {};
for (const [k, p] of Object.entries(F)) src[k] = fs.readFileSync(p, 'utf-8');

let pass = 0, fail = 0;
const out = [];
function check(name, cond, extra) {
  if (cond) { pass++; out.push(`  ✔ ${name}`); }
  else { fail++; out.push(`  ✘ ${name}${extra ? '  ← ' + extra : ''}`); }
}
const has = (k, s) => src[k].includes(s);
const count = (k, re) => (src[k].match(re) || []).length;
/**
 * ⚠️ 匹配源码做断言前**必须先剥注释**（铁律 #33）：说明性注释里常会原样写出
 * 被禁用的写法（例如「不要写 `dayjs(x,'YYYY-MM-DD',true)`」），不剥就会把自己绊成恒红。
 */
function stripComments(s) { return s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1'); }

// ============ 三围（类型键 waist，含新增的 bust / hip）============
out.push('【三围：胸围 / 腰围 / 臀围】');
check('AddRecordDialog 类型清单里有「三围」', has('dialog', "{ value: 'waist', icon: '📏', label: '三围' }"));
check('AddRecordDialog 有 waist 表单块', has('dialog', "selectedType === 'waist'"));
check('AddRecordDialog 表单里有胸围/腰围/臀围三个输入', has('dialog', 'formData.bust') && has('dialog', 'formData.waist') && has('dialog', 'formData.hip'));
check('AddRecordDialog formData 有 bust/hip', has('dialog', 'bust: null as number | null') && has('dialog', 'hip: null as number | null'));
check('AddRecordDialog 回填含 bust/hip', has('dialog', 'formData.value.bust = r.bust'));
check('AddRecordDialog 保存含 bust/hip', has('dialog', 'data.bust = formData.value.bust') && has('dialog', 'data.hip = formData.value.hip'));
check('AddRecordDialog 保存校验「至少填一项」', has('dialog', '请至少填写胸围 / 腰围 / 臀围中的一项'));
check('AddRecordDialog 重置含 bust/hip', has('dialog', 'hip: null,'));
check('类别清单（真源 record-types.ts）里有「三围」', has('catMeta', "{ type: 'waist', icon: '📏', label: '三围'"));
check('RecordList hasDataForType 认 bust/hip', has('list', 'r.bust != null') && has('list', 'r.hip != null'));
check('RecordList getPreview 显示三围（按本机小数位偏好格式化）', has('list', "parts.push('胸 ' + formatRecordNumber(r.bust))") && has('list', "parts.push('臀 ' + formatRecordNumber(r.hip))"));
check('RecordView quickTypes 有「三围」', has('view', "{ value: 'waist', icon: '📏', label: '三围' }"));
check('RecordView 快捷弹窗是三围（含胸/臀输入）', has('view', 'waistForm.bust') && has('view', 'waistForm.hip'));
check('RecordView saveWaist 提交 bust/hip', has('view', 'payload.bust = bust') && has('view', 'payload.hip = hip'));
check('统计页单日概览按偏好显示三围', ['bust', 'waist', 'hip'].every(k => has('dayRows', `num(r.${k})`)));
check('记录页保留日历、操作栏和带数值的条目列表，不再重复渲染单日概览',
  has('view', '<MiniCalendar') && has('view', 'class="action-bar"') && has('view', '<RecordList')
  && has('list', 'class="row-preview"') && !/previewItems|preview-section|preview-grid|preview-card|<DayIconGrid|<TodayFormCard/.test(src.view));
check('仅统计页单日概览消费每日分组数据', has('panel', '<TodayFormCard') && has('dayForm', '<DayIconGrid')
  && has('dayForm', ':sections="sections"') && has('dayForm', 'buildTodayFormSections(props.record'));
check('统计面板三围卡有胸/腰/臀三条曲线', has('panel', "hasData('girth')") && has('panel', "chartValues('bust')") && has('panel', "chartValues('waist')") && has('panel', "chartValues('hip')") && has('panel', ":legend=\"['胸围', '腰围', '臀围']\""));
check('统计面板 hasData 认 bust/waist/hip', has('panel', "case 'girth': return any((r) => num(r, 'bust') || num(r, 'waist') || num(r, 'hip'))"));
// 断言「统计使用共享实现」——2026-12-25 起手机端记录区拆成「记录 / 统计」两个
// 独立二级页面（顶部切换条），记录页不再内嵌统计面板，echarts 只在进入 /stats 时加载。
check('记录页不再内嵌统计面板（不再受子标签控制，首屏不拉 echarts）',
  !has('view', 'StatsPanel')
  && !has('view', 'activeSubTab')
  && !has('view', 'StatsPanelAsync')
  && !/^\s*import StatsPanel from/m.test(src.view));
check('独立统计页用同一份 StatsPanel', has('statsPage', "import StatsPanel from './StatsView/StatsPanel.vue'") && has('statsPage', '<StatsPanel size="page"'));
check('记录页 / 统计页各自挂载顶部二级页切换条（记录 ↔ 统计）',
  /<RecordSectionTabs\s+:record-date="selectedDate"\s*\/>/.test(src.view)
  && has('statsPage', '<RecordSectionTabs />')
  && has('tabs', ':to="recordTo"') && has('tabs', ':to="statsTo"'));
check('记录 ↔ 统计切换时保留当前选中日期（记录→统计带 recordDate，统计→记录还原 ?date）',
  has('tabs', "defineProps<{ recordDate?: string }>()")
  && has('tabs', 'query: { recordDate: d }')
  && has('tabs', 'query: { date: d }')
  && has('tabs', 'isValidDateStr')
  && has('layout', 'route.query.recordDate')
  && has('layout', 'tabbarTo')
  && /:to="tabbarTo\(item\)"/.test(src.layout));
check('顶部切换条只在手机端显示（桌面端仍用侧边栏）',
  /@media \(max-width: 768px\)/.test(src.tabs)
  && /\.record-section-tabs\s*\{\s*display:\s*none;/.test(src.tabs));
const tabsRules = (src.tabs.match(/\.record-section-tabs\s*\{[^}]*\}/g) || []).join('\n');
check('顶部切换条不参与页面滚动（不再用 sticky + safe-top 偏移叠在内容上）',
  !/position:\s*sticky/.test(tabsRules)
  && !/\btop:\s*var\(--safe-top/.test(tabsRules)
  && /\.record-section-tabs\s*\{[^}]*display:\s*flex;[^}]*flex-shrink:\s*0;/s.test(src.tabs));
check('统计页手机端与记录页同壳：固定高度 flex 列，切换条常驻顶部、只有 .stats-body 滚动',
  /\.stats-view\s*\{[^}]*display:\s*flex;[^}]*flex-direction:\s*column;/s.test(src.statsPage)
  && /height:\s*calc\(100dvh - var\(--safe-top, 0px\) - var\(--tabbar-height, 60px\) - var\(--safe-bottom, 0px\)\)/.test(src.statsPage)
  && /\.stats-body\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;[^}]*overflow-y:\s*auto;[^}]*overscroll-behavior:\s*contain;/s.test(src.statsPage));
check('记录页手机端高度扣掉底栏与上下安全区（不会钻到底栏后面、外层不再产生滚动把顶栏卷走）',
  /height:\s*calc\(100dvh - var\(--safe-top, 0px\) - var\(--tabbar-height, 60px\) - var\(--safe-bottom, 0px\)\)/.test(src.view)
  && !/\.record-view\s*\{[^}]*height:\s*100dvh;/s.test(src.view));
check('顶部安全区只在 PWA 独立窗口/全屏启用（普通浏览器与宿主 WebView 不重复避让、不把顶栏推离页面顶）',
  /--safe-top:\s*0px;/.test(src.safeCss)
  && /@media \(display-mode: standalone\), \(display-mode: fullscreen\)\s*\{\s*:root\s*\{\s*--safe-top:\s*env\(safe-area-inset-top, 0px\);\s*\}\s*\}/s.test(src.safeCss));
check('MainLayout 路由切换后把主滚动容器复位到顶部（从滚到底的统计页切回记录页不落在半截）',
  has('layout', 'ref="mainContentRef"')
  && has('layout', 'watch(')
  && has('layout', '() => route.path')
  && has('layout', 'mainContentRef.value.scrollTop = 0'));
check('侧边栏 / 手机底栏的当前项带 aria-current（无障碍）',
  (src.layout.match(/isNavActive\(item\) \? 'page' : undefined/g) || []).length >= 2);

// ============ 运动（统计可视化 + 强度感受落库）============
// 【背景】运动数据一直有（类型 + 时长），但统计页 12 张卡里**从来没有运动**；
// 同时记录页小弹窗的「强度感受」收了值却从不提交（库里连列都没有）—— 用户选了等于白选。
out.push('');
out.push('【运动：统计可视化 + 强度感受落库】');
check('统计面板有「运动时长」卡（主曲线 exercise_duration）',
  has('panel', 'title="运动时长"') && has('panel', "hasData('exercise')") && has('panel', "chartValues('exercise_duration')"));
check('统计面板 hasData 认 exercise（时长/类型/强度任一有值）',
  has('panel', "case 'exercise': return any((r) => num(r, 'exercise_duration')"));
check('统计面板运动卡带「运动类型」补充列',
  has('panel', "extra: 'exercise_type'") && has('panel', "extraLabel: '运动类型'"));
check('统计面板运动表有自定义 filter（只填类型没填时长也进表格，不出现「卡片在、表 0 条」）',
  has('panel', 'filter: (r: any) => r.exercise_duration != null'));
check('统计面板运动表展示强度感受', has('panel', "noteField: 'exercise_intensity'"));
check('运动卡排位：饮水之后、胎心之前',
  src.panel.indexOf("hasData('exercise')") > src.panel.indexOf("hasData('water')")
  && src.panel.indexOf("hasData('exercise')") < src.panel.indexOf("hasData('fhr')"));

// 强度取值域必须只有一处出处（铁律 #34）：两个录入入口都不许再各写一份
check('强度取值域唯一真源在 utils/format.ts',
  has('fmt', "EXERCISE_INTENSITY_VALUES = ['轻松', '中等', '较累']"));
check('记录页小弹窗不再硬写强度选项', !has('view', 'value="轻松"') && has('view', 'exerciseIntensityOptions'));
check('大弹窗也不再硬写强度选项', !has('dialog', 'value="轻松"') && has('dialog', 'exerciseIntensityOptions'));
check('大弹窗运动块补齐强度（模板 + formData + 回填 + 保存 + 重置）',
  has('dialog', 'formData.exerciseIntensity') && has('dialog', 'data.exercise_intensity = formData.value.exerciseIntensity')
  && has('dialog', "formData.value.exerciseIntensity = (r.exercise_intensity || '')")
  && has('dialog', "exerciseIntensity: ''"));
check('记录页小弹窗 saveExercise 真的提交 exercise_intensity',
  has('view', 'exercise_intensity: exerciseForm.value.intensity || undefined'));
check('记录页小弹窗强度不预选（不替用户"顺手"记一个「轻松」）',
  has('view', "intensity: '' as '' | ExerciseIntensity"));
check('记录列表预览显示强度', has('list', 'r.exercise_intensity'));
check('记录列表 hasDataForType 认 exercise_intensity',
  has('list', '(r.exercise_type || r.exercise_duration || r.exercise_intensity)'));

out.push('');
out.push('【后端字段（exercise_intensity）】');
check('db.js 建表含 exercise_intensity', has('db', 'exercise_intensity TEXT,'));
check('db.js migrateDb 会补 exercise_intensity 列（老库升级）', has('db', 'exercise_intensity: null,'));
check('daily-record.js 更新字段含 exercise_intensity（POST + PUT 各 1）',
  count('api', /'exercise_duration', 'exercise_intensity'/g) >= 2,
  '出现 ' + count('api', /'exercise_duration', 'exercise_intensity'/g) + ' 次');
check('daily-record.js INSERT 列含 exercise_intensity',
  has('api', "'exercise_type', 'exercise_duration', 'exercise_intensity',"));
check('daily-record.js INSERT 参数含 exercise_intensity',
  has('api', 'req.body.exercise_intensity || null,'));
check('export.js CSV 导出字段含运动强度',
  fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8').includes("key: 'exercise_intensity'"));
// ⚠️ 「备份白名单是否登记了本列」**故意不在这里手写断言**：本脚本下方有一条**从建表语句自动派生**的
//    覆盖检查（「备份覆盖的每张表，白名单都包含其全部字段」）。手写版在反例验证时被 CSV 标签行
//    `key: 'exercise_intensity'` 误命中而恒绿（假绿），已删；交给那条自动派生的检查更可靠。
check('types/index.ts 有 exercise_intensity', has('types', 'exercise_intensity: string | null'));

// ============ 后端字段 ============
out.push('');
out.push('【后端字段（bust / hip）】');
check('db.js 建表含 bust/hip', /bust REAL,[\s\S]{0,40}waist REAL,[\s\S]{0,20}hip REAL,/.test(src.db));
check('db.js migrateDb 会补 bust/hip 列', has('db', 'bust: null,') && has('db', 'hip: null,'));
check('daily-record.js POST 更新字段含 bust/hip', count('api', /'bust', 'waist', 'hip'/g) >= 2, '出现 ' + count('api', /'bust', 'waist', 'hip'/g) + ' 次（应为 POST+PUT 各 1）');
check('daily-record.js INSERT 列含 bust/waist/hip', has('api', "'weight', 'fetal_heart_rate', 'body_temperature', 'bust', 'waist', 'hip',"));
check('daily-record.js INSERT 参数含 bust/hip', has('api', 'req.body.bust ?? null, req.body.waist ?? null, req.body.hip ?? null,'));
check('types/index.ts 有 bust/waist/hip', has('types', 'bust: number | null') && has('types', 'hip: number | null'));

// ============ 四个「表里有、界面原本没入口」的新类型 ============
// ⚠️ 这四类还额外要求「记录页有专属小弹窗」：2026-09-28 之前它们没有小弹窗，
//    点快捷菜单会掉进 26 个类型的选择器大弹窗，与其它 21 个类型的交互完全不同
//    （用户反馈「风格不统一」的根因）。qf = 小弹窗表单变量，modal = 小弹窗开关，
//    submit = 提交载荷里那一行字面量。
const NEW_TYPES = [
  { type: 'edema', label: '水肿', col: 'edema_level', form: 'edemaLevel',
    qf: 'edemaForm', modal: 'showEdemaModal', modalTitle: '记录水肿',
    submit: 'edema_level: edemaForm.value.level' },
  { type: 'discharge', label: '分泌物', col: 'vaginal_discharge', form: 'vaginalDischarge',
    qf: 'dischargeForm', modal: 'showDischargeModal', modalTitle: '记录分泌物',
    submit: 'vaginal_discharge: dischargeForm.value.value' },
  { type: 'skin', label: '皮肤状况', col: 'skin_condition', form: 'skinCondition',
    qf: 'skinForm', modal: 'showSkinModal', modalTitle: '记录皮肤状况',
    submit: 'skin_condition: skinForm.value.value' },
  { type: 'urination', label: '排尿情况', col: 'urination_frequency', form: 'urinationFrequency',
    qf: 'urinationForm', modal: 'showUrinationModal', modalTitle: '记录排尿情况',
    submit: 'urination_frequency: urinationForm.value.value' },
];

/** 按 title 把 RecordView 里某个 <n-modal>…</n-modal> 的整块源码切出来 */
function modalBlock(title) {
  const i = src.view.indexOf(`title="${title}"`);
  if (i < 0) return '';
  const start = src.view.lastIndexOf('<n-modal', i);
  const end = src.view.indexOf('</n-modal>', i);
  if (start < 0 || end < 0 || end < start) return '';
  return src.view.slice(start, end);
}
out.push('');
out.push('【新增记录类型（水肿 / 分泌物 / 皮肤状况 / 排尿情况）】');
for (const t of NEW_TYPES) {
  const errs = [];
  if (!has('dialog', `{ value: '${t.type}'`)) errs.push('弹窗类型清单');
  if (!has('dialog', `selectedType === '${t.type}'`)) errs.push('弹窗表单块');
  if (!has('dialog', `formData.${t.form}`)) errs.push('弹窗表单字段');
  if (!has('dialog', `case '${t.type}':`)) errs.push('弹窗回填/保存 case');
  if (!has('dialog', `data.${t.col} =`)) errs.push('保存到 DB 列 ' + t.col);
  if (!has('catMeta', `{ type: '${t.type}'`)) errs.push('类别清单');
  if (!has('list', `case '${t.type}':`)) errs.push('列表 hasData/preview');
  if (!has('view', `{ value: '${t.type}'`)) errs.push('快捷菜单');
  if (!has('dayRows', `r.${t.col}`)) errs.push('统计日概览读取 ' + t.col);
  // —— 专属小弹窗（统一风格）七件套 ——
  if (!has('view', `case '${t.type}': reset`)) errs.push('快捷弹窗分支 openQuickAdd');
  if (!has('view', `const ${t.qf} = ref(`)) errs.push('快捷弹窗表单 ' + t.qf);
  if (!has('view', t.submit)) errs.push('快捷弹窗提交 ' + t.col);
  if (!has('view', `v-model:show="${t.modal}"`)) errs.push('快捷弹窗开关 ' + t.modal);
  if (!has('view', `const ${t.modal} = ref(false)`)) errs.push('快捷弹窗开关定义 ' + t.modal);
  if (!has('view', `v-model:value="${t.qf}.note"`)) errs.push('快捷弹窗备注 ' + t.qf + '.note');
  // 提示文案必须落在**这个小弹窗自己的块里**（不是全文件里随便有就算）——
  // 否则弹窗块被挪乱/合并时，日期和选项还在、就医提示却跑到别处去了。
  const blk = modalBlock(t.modalTitle);
  if (!blk) errs.push('找不到小弹窗块 title="' + t.modalTitle + '"');
  else if (!/class="form-hint-text"/.test(blk)) errs.push('小弹窗内缺就医提示文案');
  check(`${t.label}：16 个入口全部接上`, errs.length === 0, errs.join('、'));
}
// ============ 早孕激素化验：孕酮 / 雌二醇 / 促黄体生成素（2026-12-22 用户建议新增）============
// 背景：用户发来化验单（β-hCG、孕酮、雌二醇、促黄体生成素），建议把后三项也能记下来。
// 新增一个记录项 = 又一条「全入口」链路；静态断言逐项核对，真后端往返由
// verify_record_page_functions.js 的 TYPES 矩阵覆盖（那里也登记了这三项）。
out.push('');
out.push('【早孕激素化验（孕酮 / 雌二醇 / 促黄体生成素）】');
const LAB_TYPES = [
  { type: 'progesterone', label: '孕酮', col: 'progesterone', form: 'progesterone',
    qf: 'progForm', modal: 'showProgModal', modalTitle: '孕酮记录',
    submit: 'progesterone: progForm.value.value', saveFn: 'saveProg', resetFn: 'resetProgForm',
    unit: 'ng/mL' },
  { type: 'estradiol', label: '雌二醇', col: 'estradiol', form: 'estradiol',
    qf: 'estForm', modal: 'showEstModal', modalTitle: '雌二醇记录',
    submit: 'estradiol: estForm.value.value', saveFn: 'saveEst', resetFn: 'resetEstForm',
    unit: 'pg/mL' },
  { type: 'lh', label: '促黄体生成素', col: 'lh', form: 'lh',
    qf: 'lhForm', modal: 'showLhModal', modalTitle: '促黄体生成素记录',
    submit: 'lh: lhForm.value.value', saveFn: 'saveLh', resetFn: 'resetLhForm',
    unit: 'mIU/mL' },
];
const expSrc = fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8');
for (const t of LAB_TYPES) {
  const errs = [];
  if (!has('dialog', `{ value: '${t.type}'`)) errs.push('弹窗类型清单');
  if (!has('dialog', `selectedType === '${t.type}'`)) errs.push('弹窗表单块');
  if (!has('dialog', `formData.${t.form}`)) errs.push('弹窗表单字段');
  if (!has('dialog', `case '${t.type}':`)) errs.push('弹窗回填/保存 case');
  if (!has('dialog', `data.${t.col} = formData.value.${t.form}`)) errs.push('弹窗保存到 ' + t.col);
  if (!has('catMeta', `{ type: '${t.type}'`)) errs.push('类别清单');
  if (!has('list', `case '${t.type}':`)) errs.push('列表 hasData/preview');
  if (!has('view', `{ value: '${t.type}'`)) errs.push('快捷菜单');
  if (!has('dayRows', `r.${t.col}`)) errs.push('统计日概览读取 ' + t.col);
  if (!has('view', `case '${t.type}': ${t.resetFn}();`)) errs.push('快捷弹窗分支 openQuickAdd');
  if (!has('view', `const ${t.qf} = ref(`)) errs.push('快捷弹窗表单 ' + t.qf);
  if (!has('view', t.submit)) errs.push('快捷弹窗提交 ' + t.col);
  if (!has('view', `async function ${t.saveFn}()`)) errs.push('保存函数 ' + t.saveFn);
  if (!has('view', `v-model:show="${t.modal}"`)) errs.push('快捷弹窗开关 ' + t.modal);
  if (!has('view', `const ${t.modal} = ref(false)`)) errs.push('快捷弹窗开关定义 ' + t.modal);
  if (!has('view', `v-model:value="${t.qf}.note"`)) errs.push('快捷弹窗备注 ' + t.qf + '.note');
  if (!has('view', t.unit)) errs.push('单位文案 ' + t.unit);
  const blk = modalBlock(t.modalTitle);
  if (!blk) errs.push('找不到小弹窗块 title="' + t.modalTitle + '"');
  else if (!/class="form-hint-text"/.test(blk)) errs.push('小弹窗内缺提示文案');
  check(`${t.label}：17 个前端入口全部接上`, errs.length === 0, errs.join('、'));

  const apiHits = count('api', new RegExp(`'${t.col}'`, 'g'));
  const dbCol = new RegExp(`\\b${t.col} REAL,`).test(src.db);
  const dbMig = has('db', `${t.col}: null,`);
  const tsType = has('types', `${t.col}: number | null`);
  const inCsv = expSrc.includes(`{ key: '${t.col}'`);
  const inWhitelist = expSrc.includes(`'${t.col}'`);
  const panelOk = has('panel', `hasData('${t.type}')`) && has('panel', `chartValues('${t.col}')`)
    && has('panel', `title="${t.label}变化"`) && has('panel', `case '${t.type}': return any((r) => num(r, '${t.col}'))`);
  const dashOk = has('dash', `label: '${t.label}'`);
  const errs2 = [];
  if (!dbCol) errs2.push('db.js 建表缺列');
  if (!dbMig) errs2.push('db.js migrateDb 缺补列（老库升级拿不到）');
  if (apiHits < 4) errs2.push(`daily-record.js 字段出现 ${apiHits} 次（POST 更新/PUT 更新/INSERT 列/INSERT 参数 应 ≥4）`);
  if (!tsType) errs2.push('types/index.ts 缺字段');
  if (!inCsv) errs2.push('export.js CSV_FIELDS 缺列');
  if (!inWhitelist) errs2.push('export.js TABLE_COLUMNS 白名单缺列');
  if (!panelOk) errs2.push('统计面板缺卡片 / hasData 分支');
  if (!dashOk) errs2.push('首页 OTHER_RECORD_CATEGORIES 未报到');
  check(`${t.label}：后端列/迁移/白名单/CSV/统计卡/首页全链路接上`, errs2.length === 0, errs2.join('、'));
}

// ============ 补全遗漏的记录字段（2026-12-22 第二弹）============
// 背景：用户问「还有什么遗漏的记录字段吗，能加上的都加上」。对照产检排期表（checkup_schedule.json）
// 的常规项目与 B 超 / 化验单：补 7 个产检/B超测量项（宫高/腹围/胎位/宫颈长度/羊水指数/脐动脉S/D/胎儿估重）
// + 6 个孕期常见化验项（血红蛋白/促甲状腺激素/铁蛋白/维生素D/糖化血红蛋白/总胆汁酸）。
// 12 个数值项走曲线卡（MetricCard：hasData + chartValues + 表格）；胎位是选项型，走汇总卡（SummaryCard）。
out.push('');
out.push('【补全遗漏的记录字段：产检/B超测量 7 项 + 孕期常见化验 6 项】');
const EXTRA_TYPES = [
  { type: 'gestational_sac', label: '孕囊', kind: 'num', unit: 'mm',
    qf: 'sacForm', modal: 'showSacModal', modalTitle: '孕囊记录', saveFn: 'saveSac', resetFn: 'resetSacForm',
    submit: 'gestational_sac: sacForm.value.value' },
  { type: 'fundal_height', label: '宫高', kind: 'num', unit: 'cm',
    qf: 'fundalForm', modal: 'showFundalModal', modalTitle: '宫高记录', saveFn: 'saveFundal', resetFn: 'resetFundalForm',
    submit: 'fundal_height: fundalForm.value.value' },
  { type: 'abdominal_girth', label: '腹围', kind: 'num', unit: 'cm',
    qf: 'girthForm', modal: 'showGirthModal', modalTitle: '腹围记录', saveFn: 'saveGirth', resetFn: 'resetGirthForm',
    submit: 'abdominal_girth: girthForm.value.value' },
  { type: 'fetal_position', label: '胎位', kind: 'text', unit: '头位',
    qf: 'positionForm', modal: 'showPositionModal', modalTitle: '胎位记录', saveFn: 'savePosition', resetFn: 'resetPositionForm',
    submit: 'fetal_position: positionForm.value.value' },
  { type: 'cervical_length', label: '宫颈长度', kind: 'num', unit: 'mm',
    qf: 'cervixForm', modal: 'showCervixModal', modalTitle: '宫颈长度记录', saveFn: 'saveCervix', resetFn: 'resetCervixForm',
    submit: 'cervical_length: cervixForm.value.value' },
  { type: 'amniotic_fluid_index', label: '羊水指数', kind: 'num', unit: 'cm',
    qf: 'afiForm', modal: 'showAfiModal', modalTitle: '羊水指数记录', saveFn: 'saveAfi', resetFn: 'resetAfiForm',
    submit: 'amniotic_fluid_index: afiForm.value.value' },
  { type: 'umbilical_sd', label: '脐动脉S/D', kind: 'num', unit: '比值',
    qf: 'sdForm', modal: 'showSdModal', modalTitle: '脐动脉S/D记录', saveFn: 'saveSd', resetFn: 'resetSdForm',
    submit: 'umbilical_sd: sdForm.value.value' },
  { type: 'fetal_weight_est', label: '胎儿估重', kind: 'num', unit: 'g',
    qf: 'efwForm', modal: 'showEfwModal', modalTitle: '胎儿估重记录', saveFn: 'saveEfw', resetFn: 'resetEfwForm',
    submit: 'fetal_weight_est: efwForm.value.value' },
  { type: 'hemoglobin', label: '血红蛋白', kind: 'num', unit: 'g/L',
    qf: 'hbForm', modal: 'showHbModal', modalTitle: '血红蛋白记录', saveFn: 'saveHb', resetFn: 'resetHbForm',
    submit: 'hemoglobin: hbForm.value.value' },
  { type: 'tsh', label: '促甲状腺激素', kind: 'num', unit: 'mIU/L',
    qf: 'tshForm', modal: 'showTshModal', modalTitle: '促甲状腺激素记录', saveFn: 'saveTsh', resetFn: 'resetTshForm',
    submit: 'tsh: tshForm.value.value' },
  { type: 'ferritin', label: '铁蛋白', kind: 'num', unit: 'ng/mL',
    qf: 'ferritinForm', modal: 'showFerritinModal', modalTitle: '铁蛋白记录', saveFn: 'saveFerritin', resetFn: 'resetFerritinForm',
    submit: 'ferritin: ferritinForm.value.value' },
  { type: 'vitamin_d', label: '维生素D', kind: 'num', unit: 'ng/mL',
    qf: 'vitdForm', modal: 'showVitdModal', modalTitle: '维生素D记录', saveFn: 'saveVitd', resetFn: 'resetVitdForm',
    submit: 'vitamin_d: vitdForm.value.value' },
  { type: 'hba1c', label: '糖化血红蛋白', kind: 'num', unit: '%',
    qf: 'hba1cForm', modal: 'showHba1cModal', modalTitle: '糖化血红蛋白记录', saveFn: 'saveHba1c', resetFn: 'resetHba1cForm',
    submit: 'hba1c: hba1cForm.value.value' },
  { type: 'bile_acid', label: '总胆汁酸', kind: 'num', unit: 'μmol/L',
    qf: 'bileForm', modal: 'showBileModal', modalTitle: '总胆汁酸记录', saveFn: 'saveBile', resetFn: 'resetBileForm',
    submit: 'bile_acid: bileForm.value.value' },
];
for (const t of EXTRA_TYPES) {
  const errs = [];
  if (!has('dialog', `{ value: '${t.type}'`)) errs.push('弹窗类型清单');
  if (!has('dialog', `selectedType === '${t.type}'`)) errs.push('弹窗表单块');
  if (!has('dialog', `formData.${t.type}`)) errs.push('弹窗表单字段');
  if (!has('dialog', `case '${t.type}':`)) errs.push('弹窗回填/保存 case');
  if (!has('dialog', `data.${t.type} = formData.value.${t.type}`)) errs.push('弹窗保存到 ' + t.type);
  if (!has('catMeta', `{ type: '${t.type}'`)) errs.push('类别清单');
  if (!has('list', `case '${t.type}':`)) errs.push('列表 hasData/preview');
  if (!has('view', `{ value: '${t.type}'`)) errs.push('快捷菜单');
  if (!has('dayRows', `r.${t.type}`)) errs.push('统计日概览读取 ' + t.type);
  if (!has('view', `case '${t.type}': ${t.resetFn}();`)) errs.push('快捷弹窗分支 openQuickAdd');
  if (!has('view', `const ${t.qf} = ref(`)) errs.push('快捷弹窗表单 ' + t.qf);
  if (!has('view', t.submit)) errs.push('快捷弹窗提交 ' + t.type);
  if (!has('view', `async function ${t.saveFn}()`)) errs.push('保存函数 ' + t.saveFn);
  if (!has('view', `v-model:show="${t.modal}"`)) errs.push('快捷弹窗开关 ' + t.modal);
  if (!has('view', `const ${t.modal} = ref(false)`)) errs.push('快捷弹窗开关定义 ' + t.modal);
  if (!has('view', `v-model:value="${t.qf}.note"`)) errs.push('快捷弹窗备注 ' + t.qf + '.note');
  if (!has('view', t.unit)) errs.push('单位/选项文案 ' + t.unit);
  const blk = modalBlock(t.modalTitle);
  if (!blk) errs.push('找不到小弹窗块 title="' + t.modalTitle + '"');
  else if (!/class="form-hint-text"/.test(blk)) errs.push('小弹窗内缺提示文案');
  check(`${t.label}：17 个前端入口全部接上`, errs.length === 0, errs.join('、'));

  const apiHits = count('api', new RegExp(`'${t.type}'`, 'g'));
  // 文本列（胎位）不进 NUMERIC_FIELDS：只有 POST 更新 / PUT 更新 / INSERT 列 3 处；
  // 数值列还多一处 NUMERIC_FIELDS（老库 TEXT 列读回归一）。
  const minHits = t.kind === 'text' ? 3 : 4;
  const dbCol = t.kind === 'text'
    ? new RegExp(`\\b${t.type} TEXT,`).test(src.db)
    : new RegExp(`\\b${t.type} REAL,`).test(src.db);
  const dbMig = has('db', `${t.type}: null,`);
  const tsType = has('types', t.kind === 'text' ? `${t.type}: string | null` : `${t.type}: number | null`);
  const inCsv = expSrc.includes(`{ key: '${t.type}'`);
  const inWhitelist = expSrc.includes(`'${t.type}'`);
  const panelOk = t.kind === 'text'
    ? has('panel', `hasSummary('${t.type}')`) && has('panel', `daysWith('${t.type}')`)
      && has('panel', `rowsOf('${t.type}')`) && has('panel', `case '${t.type}': return has(r.${t.type})`)
      && has('panel', `title="${t.label}"`)
    : has('panel', `hasData('${t.type}')`) && has('panel', `chartValues('${t.type}')`)
      && has('panel', `title="${t.label}变化"`) && has('panel', `case '${t.type}': return any((r) => num(r, '${t.type}'))`);
  const dashOk = has('dash', `label: '${t.label}'`);
  const errs2 = [];
  if (!dbCol) errs2.push('db.js 建表缺列');
  if (!dbMig) errs2.push('db.js migrateDb 缺补列（老库升级拿不到）');
  if (apiHits < minHits) errs2.push(`daily-record.js 字段出现 ${apiHits} 次（应 ≥${minHits}）`);
  if (!tsType) errs2.push('types/index.ts 缺字段');
  if (!inCsv) errs2.push('export.js CSV_FIELDS 缺列');
  if (!inWhitelist) errs2.push('export.js TABLE_COLUMNS 白名单缺列');
  if (!panelOk) errs2.push('统计面板缺卡片 / hasData 分支');
  if (!dashOk) errs2.push('首页 OTHER_RECORD_CATEGORIES 未报到');
  check(`${t.label}：后端列/迁移/白名单/CSV/统计卡/首页全链路接上`, errs2.length === 0, errs2.join('、'));
}
// ============ 孕囊大小（三径）与平均直径（2026-12-25，v0.0.40）============
// 用户反馈：B超报告单上写「孕囊回声，大小 14×13×10mm」，原来记录项只有平均直径一个数，
// 没法把报告单上的原始大小记下来。新增 gestational_sac_size（TEXT）存 14×13×10，
// gestational_sac 由三径均值自动计算；同时把纯函数服务真跑一遍，防止「字段接了、均值算错」。
out.push('');
out.push('【孕囊大小（三径）与平均直径（2026-12-25，v0.0.40）】');
const sacSvcPath = path.join(ROOT, 'app/server/node/services/gestational-sac.js');
const sacUtilPath = path.join(ROOT, 'frontend/src/utils/gestational-sac.ts');
const sacSvc = fs.existsSync(sacSvcPath) ? require(sacSvcPath) : null;
const sacUtilSrc = fs.existsSync(sacUtilPath) ? fs.readFileSync(sacUtilPath, 'utf-8') : '';
check('孕囊大小：服务端纯函数存在（gestational-sac.js）', !!sacSvc);
if (sacSvc) {
  const n1 = sacSvc.normalizeSacSize('14×13×10');
  check('孕囊大小：14×13×10 规范化并算出平均直径 12.3mm',
    !!(n1.ok && n1.value === '14×13×10' && n1.mean === 12.3 && n1.dims.join(',') === '14,13,10'),
    JSON.stringify(n1));
  const n2 = sacSvc.normalizeSacSize('15 x 12 * 9 mm');
  check('孕囊大小：兼容 x / * / 空格 / mm 后缀，规范化成 15×12×9、均值 12mm',
    !!(n2.ok && n2.value === '15×12×9' && n2.mean === 12), JSON.stringify(n2));
  const n3 = sacSvc.normalizeSacSize('20×19mm');
  check('孕囊大小：支持只量两径（20×19mm → 19.5mm）', !!(n3.ok && n3.value === '20×19' && n3.mean === 19.5), JSON.stringify(n3));
  const bads = ['14', '14×13×10×9', '14×abc×10', '0×13×10', '14×13×130', '-14×13×10', {}];
  const badPass = bads.every((b) => !sacSvc.normalizeSacSize(b).ok);
  check('孕囊大小：非法输入（单值/4径/非数字/0/超 120mm/负数/对象）全部拒绝', badPass,
    bads.map((b) => `${JSON.stringify(b)}=>${sacSvc.normalizeSacSize(b).ok}`).join(' '));
  const merged = sacSvc.applySacFieldsToBody({ gestational_sac: 99, gestational_sac_size: '14×13×10' });
  check('孕囊大小：同时传大小与矛盾的均值时，以三径均值 12.3 为准（两列不打架）',
    !!(merged.ok && merged.body.gestational_sac === 12.3 && merged.body.gestational_sac_size === '14×13×10'),
    JSON.stringify(merged.body));
  const oldBody = { gestational_sac: 18 };
  const oldMerged = sacSvc.applySacFieldsToBody(oldBody);
  check('孕囊大小：旧客户端只传平均直径时原样放行（兼容）',
    !!(oldMerged.ok && oldMerged.body === oldBody && oldMerged.body.gestational_sac === 18));
}
check('孕囊大小：db.js 建表有 gestational_sac_size TEXT 列', has('db', 'gestational_sac_size TEXT,'));
check('孕囊大小：db.js migrateDb 有补列（老库升级拿得到）', has('db', 'gestational_sac_size: null,'));
check('孕囊大小：前端 DailyRecord 类型有 gestational_sac_size', has('types', 'gestational_sac_size: string | null'));
check('孕囊大小：daily-record.js 的 POST/PUT/INSERT 列都接上（≥4 处）',
  count('api', /gestational_sac_size/g) >= 4, `实得 ${count('api', /gestational_sac_size/g)} 处`);
check('孕囊大小：导出白名单与 CSV 字段都包含（含单位标签）',
  expSrc.includes("'gestational_sac_size'") && expSrc.includes("{ key: 'gestational_sac_size', label: '孕囊大小(mm)' }"));
check('孕囊大小：前端纯函数工具存在（parse/均值/大小/展示）',
  /export function parseSacSize/.test(sacUtilSrc) && /export function sacMeanFromDims/.test(sacUtilSrc)
  && /export function sacSizeFromDims/.test(sacUtilSrc) && /export function sacDisplay/.test(sacUtilSrc));
check('孕囊大小：添加记录弹窗有三个径线输入 + 自动均值 + 保存大小',
  has('dialog', 'formData.sacLength') && has('dialog', 'formData.sacWidth') && has('dialog', 'formData.sacHeight')
  && has('dialog', 'sacAutoMean') && has('dialog', 'data.gestational_sac_size = sacSize')
  && has('dialog', "parseSacSize(r.gestational_sac_size)"));
check('孕囊大小：记录页快捷弹窗有三径输入 + 保存大小',
  has('view', 'sacForm.length') && has('view', 'sacForm.width') && has('view', 'sacForm.height')
  && has('view', 'gestational_sac_size: sacSize') && has('view', 'sacAutoMean'));
check('孕囊大小：列表/当天预览/首页摘要都认 gestational_sac_size',
  has('list', 'r.gestational_sac || r.gestational_sac_size') && has('list', 'sacDisplay(r.gestational_sac_size, r.gestational_sac)')
  && has('dayRows', 'textOf(r.gestational_sac_size)') && has('dayRows', "withUnit(r.gestational_sac, 'mm')")
  && has('dash', 'r.gestational_sac_size'));

// 症状标签：补 3 项 + 收口唯一真源（2026-12-22）；2026-12-25 加入自定义症状后，
// 内置清单仍在 utils/format.ts，合并清单/自定义增删在 utils/custom-symptom.ts，
// 两处症状弹窗都改用共享 SymptomPicker（不再各抄一份 symptomOptions）。
check('症状标签收口：内置清单在 utils/format 的 SYMPTOM_OPTIONS（含腹痛/阴道出血/皮肤瘙痒），合并真源在 custom-symptom.ts',
  has('fmt', 'export const SYMPTOM_OPTIONS') && has('fmt', "'腹痛'") && has('fmt', "'阴道出血'") && has('fmt', "'皮肤瘙痒'")
  && /import \{[^}]*SYMPTOM_OPTIONS[^}]*\} from '\.\/format'/.test(fs.readFileSync(`${ROOT}/frontend/src/utils/custom-symptom.ts`, 'utf-8'))
  && has('view', "import SymptomPicker from '@/components/record/SymptomPicker.vue'")
  && has('dialog', "import SymptomPicker from '@/components/record/SymptomPicker.vue'")
  && has('view', '<SymptomPicker v-model="symptomForm.items" :active="showSymptomModal" />')
  && has('dialog', "<SymptomPicker v-model=\"formData.symptoms\" :active=\"show && selectedType === 'symptoms'\" />")
  && !has('view', 'const symptomOptions = SYMPTOM_OPTIONS')
  && !has('dialog', 'const symptomOptions = SYMPTOM_OPTIONS'));

// ============ 记录项显示管理：选择展示哪些记录项（隐藏的项统计里也不显示）============
// 2026-12-22 用户反馈：记录项太多看不过来，每个人关心的不一样 ⇒ 允许按设备勾选要显示的项目。
// 这里做两件事：① 静态接线断言（列表/快捷菜单/添加弹窗/预览/统计/管理入口都在）；
// ② 把 utils/record-visibility.ts 用 esbuild 打成 CJS 在 node 里**真跑一遍**
//   （默认全显示 / 隐藏 / 落盘 / 刷新读回 / 未知类型 / 脏数据归一 / 全部显示）。
out.push('');
out.push('【记录项显示管理（隐藏不关心的记录项；统计里也不显示）】');
const VIS_FILE = `${ROOT}/frontend/src/utils/record-visibility.ts`;
const VIS_DIALOG = `${ROOT}/frontend/src/components/record/RecordVisibilityDialog.vue`;
const visSrc = fs.existsSync(VIS_FILE) ? fs.readFileSync(VIS_FILE, 'utf-8') : '';
const visDialog = fs.existsSync(VIS_DIALOG) ? fs.readFileSync(VIS_DIALOG, 'utf-8') : '';
check('utils/record-visibility.ts 存在（显示偏好的唯一真源）', !!visSrc);
check('偏好键为 pj-hidden-record-types，存 localStorage（按设备各存各的）',
  has('vis', "HIDDEN_RECORD_TYPES_KEY = 'pj-hidden-record-types'")
  && /localStorage\.getItem/.test(visSrc) && /localStorage\.setItem/.test(visSrc));
check('记录列表按可见性过滤（displayCategories）',
  /allCategories\s*\.filter\(cat => isRecordTypeVisible\(cat\.type\)\)/.test(stripComments(src.list)));
check('「＋」快捷菜单按可见性过滤（visibleQuickTypes）',
  has('view', 'computed(() => quickTypes.filter(t => isRecordTypeVisible(t.value)))')
  && has('view', 'v-for="t in visibleQuickTypes"'));
check('统计页单日概览过滤隐藏的内置项和自定义项',
  has('dayForm', 'isVisible: (type) => isRecordTypeVisible(type)') && has('dayRows', '!opts.isVisible(type)') && has('dayRows', '!opts.isVisible(t.id)'));
check('添加记录弹窗的类型选择器按可见性过滤',
  has('dialog', 'v-for="t in visibleRecordTypes"')
  && has('dialog', 'recordTypes.filter(t => isRecordTypeVisible(t.value))'));
check('统计面板 hasData / hasSummary 都先判可见性',
  has('panel', 'if (!metricVisible(metric)) return false')
  && has('panel', 'if (!isRecordTypeVisible(kind)) return false'));
check('统计面板越界提醒 / 参考区间文案 / 明细也按可见性收起',
  has('panel', "if (isRecordTypeVisible('blood_pressure'))")
  && has('panel', 'if (!isRecordTypeVisible(d.type)) continue')
  && has('panel', 'const bpOn = isRecordTypeVisible(')
  && has('panel', 'const has = (type: string, fields: string[]) => isRecordTypeVisible(type)'));
check('记录页有「管理记录项」入口 + 弹窗接线',
  has('view', 'class="record-manage-link"')
  && has('view', 'v-model:show="showVisibilityDialog"')
  && has('view', "import RecordVisibilityDialog from '@/components/record/RecordVisibilityDialog.vue'"));
check('统计面板有「管理记录项」入口 + 一张卡都没有时的明说提示',
  has('panel', 'class="stats-manage-link"') && has('panel', 'v-if="!hasAnyCard"')
  && has('panel', 'v-model:show="showVisibilityDialog"'));
check('管理弹窗：按组列出每个类别一个开关（n-switch）+ 组内全显示/全隐藏 +「全部显示」+ 不删数据的说明',
  has('visDialog', 'v-for="g in groups"') && has('visDialog', 'v-for="cat in g.cats"')
  && has('visDialog', 'recordTypeGroups') && has('visDialog', '<n-switch')
  && has('visDialog', '全部显示') && has('visDialog', 'onToggle')
  && has('visDialog', 'toggleGroup') && has('visDialog', '已记录的数据不会删除'));
check('「＋」快捷菜单：两列限高滚动（42 项不再竖排溢出屏幕）+ 底部「管理记录项」入口',
  has('view', 'v-model:show="typeMenuShow"')
  && has('view', 'class="type-menu-footer"')
  && has('view', 'openVisibilityFromMenu')
  && has('view', 'max-height: min(58vh, 440px)')
  && has('view', 'grid-template-columns: repeat(2, minmax(0, 1fr))'));

let visMod = null, visErr = '', visStore = null, visCode = '';
try {
  const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
  visStore = new Map();
  global.localStorage = {
    getItem: (k) => (visStore.has(k) ? visStore.get(k) : null),
    setItem: (k, v) => { visStore.set(k, String(v)); },
    removeItem: (k) => { visStore.delete(k); },
  };
  const built = esbuild.buildSync({
    entryPoints: [VIS_FILE], bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
  });
  visCode = built.outputFiles[0].text;
  visMod = {
    load: () => {
      const mod = { exports: {} };
      new Function('module', 'exports', 'require', visCode)(mod, mod.exports, require);
      return mod.exports;
    },
  };
} catch (e) { visErr = e.message; }
check('record-visibility.ts 能用 esbuild 打成 CJS 在 node 里执行（运行时反例的前提）', !!visMod, visErr);
if (visMod) {
  try {
    const m = visMod.load();
    const total = m.totalRecordTypeCount.value;
    check(`默认全部显示（共 ${total} 项，≥ 29 类）`,
      total >= 29 && m.hiddenRecordTypeCount.value === 0 && m.isRecordTypeVisible('weight') === true
      && m.isRecordTypeVisible('no_such_type') === true);
    m.setRecordTypeVisible('uric_acid', false);
    m.setRecordTypeVisible('weight', false);
    check('隐藏两项后：这两项不可见，其它仍可见',
      m.isRecordTypeVisible('uric_acid') === false && m.isRecordTypeVisible('weight') === false
      && m.isRecordTypeVisible('hcg') === true);
    check('隐藏后立即写入 localStorage（JSON 数组，顺序稳定）',
      visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight', 'uric_acid']),
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    m.setRecordTypeVisible('no_such_type', false);
    check('未知类型写不进隐藏清单（脏 id 不会污染偏好）',
      visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight', 'uric_acid']));
    m.setRecordTypeVisible('weight', true);
    check('重新打开开关 → 该项恢复可见、其余隐藏项不变',
      m.isRecordTypeVisible('weight') === true && m.isRecordTypeVisible('uric_acid') === false);
    m.showAllRecordTypes();
    check('「全部显示」清空隐藏清单并落盘',
      m.hiddenRecordTypeCount.value === 0 && visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === '[]');

    // 分组批量开关（管理弹窗组头的「全隐藏 / 全显示」→ setRecordTypesVisible）
    m.setRecordTypesVisible(['hemoglobin', 'tsh', 'ferritin'], false);
    check('批量隐藏一组：组内 3 项不可见、组外不受影响（按 allCategories 顺序落盘）',
      m.isRecordTypeVisible('hemoglobin') === false && m.isRecordTypeVisible('tsh') === false
      && m.isRecordTypeVisible('ferritin') === false && m.isRecordTypeVisible('hcg') === true
      && m.hiddenRecordTypeCount.value === 3
      && visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['hemoglobin', 'tsh', 'ferritin']),
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    m.setRecordTypesVisible(['hemoglobin', 'ghost', 'tsh', 'ferritin'], true);
    check('批量显示一组：组内 3 项恢复可见 + 未登记 id 被忽略（不污染偏好）',
      m.isRecordTypeVisible('hemoglobin') === true && m.isRecordTypeVisible('tsh') === true
      && m.isRecordTypeVisible('ferritin') === true && m.hiddenRecordTypeCount.value === 0
      && visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === '[]');

    // 刷新页面：重新加载模块，读回同一份偏好
    visStore.set(m.HIDDEN_RECORD_TYPES_KEY, JSON.stringify(['weight', 'lh']));
    const m2 = visMod.load();
    check('刷新页面后读回同一份偏好（按设备持久化）',
      m2.isRecordTypeVisible('weight') === false && m2.isRecordTypeVisible('lh') === false
      && m2.isRecordTypeVisible('hcg') === true && m2.hiddenRecordTypeCount.value === 2);

    // 脏数据归一：未知 id / 重复 / 非字符串 → 只留合法类型（保持 allCategories 顺序）
    visStore.set(m.HIDDEN_RECORD_TYPES_KEY, JSON.stringify(['lh', 'ghost', 'lh', 123, null, 'weight']));
    const m3 = visMod.load();
    check('脏数据（未知 id / 重复 / 非字符串）被归一成合法清单',
      JSON.stringify(m3.hiddenRecordTypes.value) === JSON.stringify(['weight', 'lh']),
      JSON.stringify(m3.hiddenRecordTypes.value));

    // 非 JSON 文本 → 退化为全部显示，不抛异常
    visStore.set(m.HIDDEN_RECORD_TYPES_KEY, '{bad json');
    const m4 = visMod.load();
    check('localStorage 内容损坏时退化为全部显示（不崩）',
      m4.hiddenRecordTypeCount.value === 0 && m4.isRecordTypeVisible('weight') === true);

    // 反例自检：把「是否隐藏」判断改成恒返回 true（假实现），断言必须能抓到
    const brokenCode = visCode.replace('return !hiddenTypes.value.includes(type)', 'return true');
    check('反例自检：能把可见性判断打成恒显示（假实现）做对照', brokenCode !== visCode);
    if (brokenCode !== visCode) {
      visStore.set(m.HIDDEN_RECORD_TYPES_KEY, JSON.stringify(['weight']));
      const bmod = { exports: {} };
      new Function('module', 'exports', 'require', brokenCode)(bmod, bmod.exports, require);
      check('反例自检：假实现下「隐藏后不可见」确实会失败（本段断言不是安慰剂）',
        bmod.exports.isRecordTypeVisible('weight') === true && bmod.exports.hiddenRecordTypeCount.value === 1);
    }

    // ---- 自定义记录条目（用户自建，id 形如 cr_xxxxxxxxxxxx）走同一份隐藏偏好 ----
    m.showAllRecordTypes();
    const baseTotal = m.totalRecordTypeCount.value;
    m.registerCustomRecordTypeIds(['cr_aaa111', 'cr_bbb222']);
    check('自定义条目登记：可选总数 += 自定义项数，默认全部显示',
      m.totalRecordTypeCount.value === baseTotal + 2 && m.hiddenRecordTypeCount.value === 0
      && m.isRecordTypeVisible('cr_aaa111') === true && m.visibleRecordTypeCount.value === baseTotal + 2);
    m.setRecordTypeVisible('cr_aaa111', false);
    check('隐藏一个自定义条目：它不可见（其它自定义项 / 内置项不受影响），计数 + 落盘',
      m.isRecordTypeVisible('cr_aaa111') === false && m.isRecordTypeVisible('cr_bbb222') === true
      && m.isRecordTypeVisible('weight') === true && m.hiddenRecordTypeCount.value === 1
      && m.visibleRecordTypeCount.value === baseTotal + 1
      && visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['cr_aaa111']),
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    m.setRecordTypeVisible('weight', false);
    check('内置项与自定义项混着隐藏：落盘顺序稳定（先内置，再自定义登记顺序）',
      visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight', 'cr_aaa111'])
      && m.hiddenRecordTypeCount.value === 2,
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    // 未登记 / 形状不对的 id 写不进去
    m.setRecordTypeVisible('cr_zzz999', false);
    m.setRecordTypeVisible('cr_bad-id', false);
    check('未登记的自定义 id / 形状不对的 cr id 写不进隐藏清单（脏 id 不污染偏好）',
      visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight', 'cr_aaa111']),
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    // 删掉一个自定义定义后再登记：它的隐藏记录要跟着剪掉（不能永久占着隐藏计数）
    m.registerCustomRecordTypeIds(['cr_bbb222']);
    check('自定义定义删掉后再登记：已不存在的 cr id 从隐藏清单里剪掉并更新计数',
      m.totalRecordTypeCount.value === baseTotal + 1 && m.hiddenRecordTypeCount.value === 1
      && visStore.get(m.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight'])
      && m.isRecordTypeVisible('cr_aaa111') === true,
      '实际=' + visStore.get(m.HIDDEN_RECORD_TYPES_KEY));
    // 刷新页面：定义还没拉到时，隐藏清单里的自定义 id 不能丢；登记后归位并计入计数
    visStore.set(m.HIDDEN_RECORD_TYPES_KEY, JSON.stringify(['weight', 'cr_bbb222', 'cr_gone999']));
    const m6 = visMod.load();
    check('刷新后定义未就绪：隐藏清单里的 cr id 先按形状保留（不会一刷新就把自定义项放出来）',
      m6.isRecordTypeVisible('weight') === false && m6.isRecordTypeVisible('cr_bbb222') === false
      && JSON.stringify(m6.hiddenRecordTypes.value) === JSON.stringify(['weight', 'cr_bbb222', 'cr_gone999'])
      && m6.hiddenRecordTypeCount.value === 1,
      JSON.stringify(m6.hiddenRecordTypes.value));
    m6.registerCustomRecordTypeIds(['cr_bbb222']);
    check('定义就绪后登记：已删除的 cr_gone999 被剪掉，cr_bbb222 计入隐藏数、总数含自定义项',
      JSON.stringify(m6.hiddenRecordTypes.value) === JSON.stringify(['weight', 'cr_bbb222'])
      && m6.hiddenRecordTypeCount.value === 2 && m6.totalRecordTypeCount.value === baseTotal + 1
      && m6.isRecordTypeVisible('cr_bbb222') === false
      && visStore.get(m6.HIDDEN_RECORD_TYPES_KEY) === JSON.stringify(['weight', 'cr_bbb222']),
      JSON.stringify(m6.hiddenRecordTypes.value));
    // 隐藏后「全部显示」也能把自定义项一起放出来
    m6.showAllRecordTypes();
    check('「全部显示」把隐藏的自定义条目一起恢复可见',
      m6.isRecordTypeVisible('cr_bbb222') === true && m6.hiddenRecordTypeCount.value === 0
      && visStore.get(m6.HIDDEN_RECORD_TYPES_KEY) === '[]');
    visStore.set(m.HIDDEN_RECORD_TYPES_KEY, '[]');
  } finally {
    delete global.localStorage;
  }
}

// 分组清单 recordTypeGroups 与 allCategories 对账：每个类型**恰好一次**（漏登记 → 弹窗只是落到「其他」兜底组，这里判红）
let rtMod = null, rtErr = '';
try {
  const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
  const built = esbuild.buildSync({
    entryPoints: [`${ROOT}/frontend/src/utils/record-types.ts`], bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
  });
  rtMod = { exports: {} };
  new Function('module', 'exports', 'require', built.outputFiles[0].text)(rtMod, rtMod.exports, require);
} catch (e) { rtErr = e.message; }
{
  const allTypes = rtMod ? rtMod.exports.allCategories.map(c => c.type) : [];
  const groups = rtMod ? (rtMod.exports.recordTypeGroups || []) : [];
  const grouped = groups.flatMap(g => g.types);
  const dupGrouped = grouped.filter((t, i) => grouped.indexOf(t) !== i);
  const unknownGrouped = grouped.filter(t => !allTypes.includes(t));
  const missingGrouped = allTypes.filter(t => !grouped.includes(t));
  check(`分组清单 recordTypeGroups 覆盖全部 ${allTypes.length} 个类型、组数≥3、每组非空、无重复/未知（否则管理弹窗分组不全）`,
    !!rtMod && groups.length >= 3 && groups.every(g => g.key && g.label && g.types.length > 0)
    && dupGrouped.length === 0 && unknownGrouped.length === 0 && missingGrouped.length === 0,
    rtErr || `重复=${dupGrouped.join('/') || '无'} 未知=${unknownGrouped.join('/') || '无'} 漏登记=${missingGrouped.join('/') || '无'}`);
}

// 快捷菜单点下去必须能真的打开界面（默认分支不能再只弹警告）
// 说明：现在快捷菜单里每个类型都有自己的小弹窗，default 分支只作为「将来新增类型漏接」的兜底。
check('通用大弹窗兜底分支仍在（不因为全部类型都有小弹窗就删掉 default）',
  !has('view', "message.warning('未知类型: ' + type)") && has('view', 'addDialogType.value = type'));

// ============ 弹窗每个类型都要有保存分支 ============
out.push('');
out.push('【一致性：类别清单里的每个类型都要能在弹窗里保存】');
const dialogTypes = [...src.dialog.matchAll(/\{ value: '([A-Za-z0-9_]+)', icon: '[^']*', label: '[^']*' \}/g)].map(m => m[1]);
const saveCases = new Set([...src.dialog.matchAll(/case '([A-Za-z0-9_]+)':/g)].map(m => m[1]));
const missingSave = dialogTypes.filter(t => !saveCases.has(t));
check(`弹窗类型 ${dialogTypes.length} 个，全部有 case 分支`, missingSave.length === 0, '缺: ' + missingSave.join('、'));

// ⚠️ 类别清单的唯一真源 2026-10-15 起是 utils/record-types.ts（不再在 RecordList.vue 里）
const listTypes = [...src.catMeta.matchAll(/\{ type: '([A-Za-z0-9_]+)', icon:/g)].map(m => m[1]);
const listCases = new Set([...src.list.matchAll(/case '([A-Za-z0-9_]+)':/g)].map(m => m[1]));
const missingList = listTypes.filter(t => !listCases.has(t));
check(`记录列表类别 ${listTypes.length} 个，全部有 hasData/preview 分支`, missingList.length === 0, '缺: ' + missingList.join('、'));

const quickValues = [...src.view.matchAll(/\{ value: '([A-Za-z0-9_]+)', icon: '[^']*', label: '[^']*' \}/g)].map(m => m[1]);
const quickMissing = quickValues.filter(t => !listTypes.includes(t));
check(`快捷菜单 ${quickValues.length} 个类型都在记录列表里有对应条目`, quickMissing.length === 0, '缺: ' + quickMissing.join('、'));

// ★ **反向**不变量：记录列表里的每个类型都要能在「＋」快捷菜单里点到。
//   反例（2026-09-30 实测）：`hcg` / `uric_acid` 把 openQuickAdd 分支、专属小弹窗、表单、
//   NOTE_FORMS 登记、记录列表条目**全都接上了**，唯独漏了 `quickTypes` 那一行
//   ⇒ 首页「今日记录」宫格显示得到它们的数值，记录页的 ＋ 里却找不到，只能碰运气点列表条目。
//   上面那条只查「菜单 ⊆ 列表」，抓不到这种"列表里有、菜单里没有"，所以要单独反向查一遍。
//   确实有意不进快捷菜单的类型写进下面的白名单，并写明理由（保持"零白名单"最好）。
const MENU_EXCLUDED = [];
const listMissingInMenu = listTypes.filter(t => !quickValues.includes(t) && !MENU_EXCLUDED.includes(t));
check(`记录列表 ${listTypes.length} 个类型都能在「＋」快捷菜单里点到（白名单 ${MENU_EXCLUDED.length} 个）`,
  listMissingInMenu.length === 0, '只差快捷菜单: ' + listMissingInMenu.join('、'));

// ★ **首页 ↔ 记录页**的类别对齐不变量。
//   背景（2026-09-30 实测）：首页「今日记录」板块只渲染 9 个健康指标 + 两张工具卡，
//   其余 15 类（饮水/运动/便便/症状/…）在首页**一个字都不提**；而板块的判据是
//   「today_record 有没有任意一列」，于是「只记了饮水」「只用过一次胎动计数器」
//   会渲染出一块 0px 高的空盒子（头部却写着「查看详情 →」）。修法见 DashboardView
//   的 healthCards / otherRecordedItems。
//   这条断言的作用：**记录页以后每新增一个类别，首页不跟上就红**，不再靠人眼发现。
//   确实已由首页别处呈现（宫格 / 工具卡 / 待办板块）的类别写进下面的白名单并注明理由。
// 宫格：左边是记录页的 type，右边是首页 healthCards 里的 `key:`（两套命名，体温不同名）
const DASH_GRID = [
  ['weight', 'weight'], ['mood', 'mood'], ['fetal_heart_rate', 'fetal_heart_rate'],
  ['sleep', 'sleep'], ['blood_pressure', 'blood_pressure'], ['temperature', 'body_temperature'],
  ['blood_glucose', 'blood_glucose'], ['uric_acid', 'uric_acid'], ['hcg', 'hcg'],
];
const DASH_TOOL_TYPES = ['fetal_movement', 'contraction'];    // → 首页两张「快捷记一笔」工具卡
// ⚠️ 胎动/宫缩**不**进白名单：它们既有工具卡、又写回当天记录，首页的「今天已记录」兜底
//    里也要按名字列出来（见 DashboardView 的 OTHER_RECORD_CATEGORIES）。只放白名单里
//    「首页别处已呈现、且不该在今日记录里重复出现」的类别。
const DASH_ELSEWHERE = [...DASH_GRID.map(p => p[0]), 'plan']; // plan → 首页「今日待办」板块

// 白名单必须**自证**：说「宫格已覆盖」的，就真要在 healthCards 里找到那张卡；
// 否则删掉一张卡也没人发现（白名单会变成静默放行）。
const gridMissing = DASH_GRID.filter(([, k]) => !src.dash.includes(`key: '${k}'`)).map(([t]) => t);
check(`首页宫格 ${DASH_GRID.length} 个健康指标卡片都真的在（healthCards）`,
  gridMissing.length === 0, '缺卡: ' + gridMissing.join('、'));
const toolMissing = DASH_TOOL_TYPES.filter(t => !new RegExp(`type="${t}"`).test(src.dash));
check(`首页 ${DASH_TOOL_TYPES.length} 张「快捷记一笔」工具卡都在`, toolMissing.length === 0, '缺卡: ' + toolMissing.join('、'));

// 记录页的 label 逐字出现在首页源码里 → 说明首页"报到"了
const listLabelOf = {};
for (const m of src.catMeta.matchAll(/\{ type: '([A-Za-z0-9_]+)', icon: '[^']*', label: '([^']+)'/g)) listLabelOf[m[1]] = m[2];
const dashMustMention = listTypes.filter(t => !DASH_ELSEWHERE.includes(t));
const dashMissed = dashMustMention.filter(t => !src.dash.includes(`'${listLabelOf[t]}'`));
check(`记录列表 ${dashMustMention.length} 个「非宫格」类别都在首页被提到（白名单 ${DASH_ELSEWHERE.length} 个）`,
  dashMissed.length === 0, '首页完全没提: ' + dashMissed.map(t => listLabelOf[t]).join('、'));
check(`能解析出记录列表类型→label 映射（≥20，实得 ${Object.keys(listLabelOf).length}）`,
  Object.keys(listLabelOf).length >= 20, '首页↔记录页对齐断言可能空集恒真');

// ⚠️ 先断言「确实解析到了类型」再断言内容 —— 正则会因为格式微调而解析出 0 个，
//    那样下面的 ⊆ 断言会空集恒真（假绿）。这就是铁律 #27 说的「必须断言解析到预期数量」。
check(`能解析出快捷菜单类型（≥20，实得 ${quickValues.length}）`, quickValues.length >= 20);

// 快捷菜单里的每个类型都必须有**专属小弹窗**——有一个漏了就会掉进 26 个类型的
// 选择器大弹窗，这一类的交互体验跟别的不一样。**两种落地形态都算数**：
//   ① 内联：`case 'X': resetXForm(); showXModal.value = true`（21 个类型仍在 RecordView 里）
//   ② 抽出共享组件：`case 'X': showXModal.value = true`（只开开关，不 reset）+
//      模板 `<QuickLogDialog v-model:show="showXModal" type="X">` + 组件里有 `type === 'X'` 分支。
//      ⚠️ 少了组件里那条分支 ⇒ 弹窗打开是**空白**的（比"掉进大弹窗"更隐蔽），所以三条都要断言。
//   掉进 default 分支开通用大弹窗，仍然算漏。
const SHARED_MODAL_TYPES = ['fetal_movement', 'contraction'];
function sharedModalWired(t) {
  const m = src.view.match(new RegExp(`case '${t}': (show\\w+Modal)\\.value = true`));
  if (!m) return { ok: false, why: 'openQuickAdd 没开开关' };
  const varName = m[1];
  const tpl = new RegExp(`<QuickLogDialog[\\s\\S]{0,400}?v-model:show="${varName}"[\\s\\S]{0,400}?type="${t}"`).test(src.view);
  const inShared = new RegExp(`type === '${t}'`).test(src.quick);
  return { ok: tpl && inShared, why: `模板接线=${tpl} / 共享组件有该类型分支=${inShared}` };
}
// 只对「没内联 reset 分支」的类型走共享形态检查，避免把将来同时写两套的写法误判
const inlineCaseTypes = new Set([...src.view.matchAll(/case '([A-Za-z0-9_]+)': reset/g)].map(m => m[1]));
// ★ 不变量：共享组件**声明的每个类型都必须有模板分支**。
//   组件里曾用 `v-else` 兜宫缩 ⇒ 将来往 QuickLogType 加第三个类型且忘写分支时，
//   弹窗会"打开是空白"且运行时不报错（比掉进大弹窗更隐蔽）。故要求逐个显式 `type === 'X'`。
const quickUnion = [...(((src.quick.match(/type QuickLogType = ([^\n]+)/) || [, ''])[1]).matchAll(/'([^']+)'/g))]
  .map((m) => m[1]);
check(`共享小弹窗声明的每个类型都有模板分支（声明 ${quickUnion.length} 类：${quickUnion.join('/')}）`,
  quickUnion.length >= 2 && quickUnion.every((t) => new RegExp(`type === '${t}'`).test(src.quick)),
  '缺分支的：' + quickUnion.filter((t) => !new RegExp(`type === '${t}'`).test(src.quick)).join('、'));
const sharedOk = [];
const sharedBad = [];
for (const t of SHARED_MODAL_TYPES) {
  if (inlineCaseTypes.has(t)) continue; // 已内联，不用看共享形态
  const r = sharedModalWired(t);
  (r.ok ? sharedOk : sharedBad).push(t + (r.ok ? '' : `（${r.why}）`));
}
check(`快捷菜单类型都能解析出 openQuickAdd 分支（≥20，实得 ${inlineCaseTypes.size} 内联 + ${sharedOk.length} 共享）`,
  inlineCaseTypes.size + sharedOk.length >= 20);
const noQuickModal = quickValues.filter(t => !inlineCaseTypes.has(t) && !sharedOk.includes(t));
check(`快捷菜单 ${quickValues.length} 个类型都有专属小弹窗（内联或共享组件，统一风格）`,
  noQuickModal.length === 0 && sharedBad.length === 0,
  '只有大弹窗、没有小弹窗: ' + noQuickModal.join('、') + (sharedBad.length ? '；共享形态没接全: ' + sharedBad.join('、') : ''));

// ============ 导出/恢复的字段覆盖度（数据完整性）============
// 恢复走 TABLE_COLUMNS 白名单：/restore-latest 先 DELETE FROM 表 再按白名单插入，
// 白名单里没有的列会被永久丢掉（备份里有也白搭）。所以「白名单 ⊇ 建表字段」是不变量。
out.push('');
out.push('【导出/恢复字段覆盖度】');
const exp = fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8');

const schemaCols = {};
for (const m of src.db.matchAll(/CREATE TABLE IF NOT EXISTS (\w+) \(([\s\S]*?)\n\);/g)) {
  schemaCols[m[1]] = m[2].split('\n').map(l => l.trim())
    .filter(l => l && !l.startsWith('--'))
    .map(l => l.split(/\s+/)[0])
    .filter(c => /^[A-Za-z0-9_]+$/.test(c) && !['primary', 'foreign', 'unique'].includes(c.toLowerCase()));
}
const allTables = [...exp.match(/const ALL_TABLES = \[([\s\S]*?)\];/)[1].matchAll(/'([A-Za-z0-9_]+)'/g)].map(m => m[1]);
const wlBlock = exp.match(/const TABLE_COLUMNS = \{([\s\S]*?)\n\};/)[1];
const whitelist = {};
for (const m of wlBlock.matchAll(/(\w+): \[([^\]]*)\]/g)) {
  whitelist[m[1]] = [...m[2].matchAll(/'([A-Za-z0-9_]+)'/g)].map(x => x[1]);
}

const notExported = Object.keys(schemaCols).filter(t => !allTables.includes(t));
out.push(`  · 建表 ${Object.keys(schemaCols).length} 张表，备份覆盖 ${allTables.length} 张；未纳入备份: ${notExported.join('、') || '无'}`);

let coverBad = [];
for (const t of allTables) {
  const cols = schemaCols[t];
  if (!cols) continue;
  const miss = cols.filter(c => !(whitelist[t] || []).includes(c));
  if (miss.length) coverBad.push(`${t}(缺 ${miss.join('/')})`);
}
check('备份覆盖的每张表，白名单都包含其全部字段（否则恢复时会被丢/置空）',
  coverBad.length === 0, coverBad.join('；'));

const csvKeys = [...exp.match(/const CSV_FIELDS = \[([\s\S]*?)\n\];/)[1].matchAll(/key: '([A-Za-z0-9_]+)'/g)].map(m => m[1]);
check('CSV 健康记录导出含三围（bust/waist/hip）',
  ['bust', 'waist', 'hip'].every(k => csvKeys.includes(k)), '实际含: ' + ['bust', 'waist', 'hip'].filter(k => csvKeys.includes(k)).join('/'));

// 反向断言：白名单里不该出现建表里没有的列名（拼错时会静默失效）
const ghost = [];
for (const [t, cols] of Object.entries(whitelist)) {
  if (!schemaCols[t]) continue;
  const bad = cols.filter(c => !schemaCols[t].includes(c));
  if (bad.length) ghost.push(`${t}(${bad.join('/')})`);
}
check('白名单里没有不存在的列（防拼写错误导致静默失效）', ghost.length === 0, ghost.join('；'));

// ============ 「死字段」检查：建表里有、但整个应用都写不到 ============
// 背景：edema_level / vaginal_discharge / skin_condition / urination_frequency 这 4 列
// 曾经只在 types/index.ts 里出现 —— 表里有列、类型里有字段，但**没有任何界面能录**，
// 属于做了一半的功能（用户根本发现不了，只有做差集才能看出来）。
out.push('');
out.push('【死字段检查：daily_record 的每个用户列都得有「写入方」】');
{
  const drCols = (src.db.match(/CREATE TABLE IF NOT EXISTS daily_record \(([\s\S]*?)\n\);/)[1] || '')
    .split('\n').map(l => l.trim())
    .filter(l => l && !l.startsWith('--'))
    .map(l => l.split(/\s+/)[0])
    .filter(c => /^[A-Za-z0-9_]+$/.test(c) && !['primary', 'foreign', 'unique'].includes(c.toLowerCase()));
  const INTERNAL = ['id', 'pregnancy_id', 'record_date', 'created_at', 'updated_at'];

  // ⚠️ 只看「后端有没有这个字段」是不够的 —— 后端 INSERT 列表里本来就有全部列名，
  // 所以那样写永远查不出问题（实测：把前端引用全删掉，检查照样通过 = 假绿）。
  // 真正要问的是「**界面能不能把这个值提交上去**」，因此只在**前端**里找写入表达式。
  const feFiles = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      // ⚠️ 路径分隔符：Windows 下 path.join 给的是反斜杠，
      // 直接 endsWith('types/index.ts') 会匹配不到 ⇒ 类型定义文件没被排除 ⇒ 检查永远为真（假绿）。
      else if (/\.(vue|ts)$/.test(e.name) && !p.replace(/\\/g, '/').endsWith('types/index.ts')) feFiles.push(p);
    }
  })(`${ROOT}/frontend/src`);
  const feText = feFiles.map(p => fs.readFileSync(p, 'utf-8')).join('\n');

  // 视为「有写入方」的三种写法：
  //   ① data.<col> = / payload.<col> =   （弹窗与快捷弹窗的提交载荷）
  //   ② <col>:                            （对象字面量 key，如 doUpsert({ waist: ... })）
  //   ③ <col> =                           （直接赋值）
  const hasWriter = (col) => [
    new RegExp(`(?:data|payload|body)\\.${col}\\b`),
    new RegExp(`\\b${col}\\s*:`),
    new RegExp(`\\b${col}\\s*=(?!=)`),
  ].some((p) => p.test(feText));

  // 已知未使用：曾经有 5 个（contraction_record / fetal_movement_record / sleep_record /
  // diet_record / exercise_record），2026-09-25 已从建表语句、INSERT 列表、导出白名单、
  // CSV 表头、类型定义里全部清理（对照 v0.0.27 源码确认从未被任何版本写过）。
  // 保留这个机制是为了将来出现「确实要预留但暂时没人写」的列时有地方登记。
  //
  // intimacy_note（2026-09-29 登记）：爱爱的备注**统一改存 note**（与小弹窗一致，
  // 根因是把 intimacy_record 的 JSON 原文回填进备注框）。
  // 这一列从此不再写入，但**只承载历史数据** —— 读侧仍有回退链
  // （AddRecordDialog：`r.note || r.intimacy_note`；RecordList hasData：`r.intimacy_record || r.intimacy_note`），
  // 所以既不能删列，也不该被当成"死字段"。
  //
  // plan_text / plan_date（2026-09-30 登记）：计划改为存进「待办」（reminder 表）——
  // 当天记录**一天一条**，放不下同一天多个时间点的安排（写了 9 点产检就写不下下午散步）；
  // 待办一条一记录、支持任意多条，而且**本来就在推送链路里**（push-engine 扫 reminder 表），
  // 存进去就自动获得「到点提醒」，不必为计划再单做一套推送。
  // 这两列从此不再写入，但**只承载历史计划**：读侧仍有回退（RecordList 在当天没有待办计划时
  // 回退显示 `r.plan_text`）⇒ 既不能删列，也不该被当成"死字段"。
  const KNOWN_UNUSED = ['intimacy_note', 'plan_text', 'plan_date'];

  const dead = drCols.filter((c) => !INTERNAL.includes(c) && !KNOWN_UNUSED.includes(c) && !hasWriter(c));
  check(`daily_record 的 ${drCols.length} 列中，没有「谁也写不到」的死字段`,
    dead.length === 0, dead.length ? '死字段: ' + dead.join('、') : '');

  // 豁免必须站得住脚：登记成 KNOWN_UNUSED 的列，读侧得真的有人在读它 ——
  // 否则「豁免」就成了掩盖"真死字段"的借口。
  check('intimacy_note 的豁免成立：读侧仍保留回退链（老数据仍可见）',
    /r\.intimacy_note/.test(src.dialog) && /r\.intimacy_record \|\| r\.intimacy_note/.test(src.list),
    '读侧回退链被删了 ⇒ 应改为真删列，而不是继续豁免');
  check('plan_text 的豁免成立：读侧仍能显示历史计划',
    /r\.plan_text/.test(src.list),
    'RecordList 里读历史 plan_text 的回退被删了 ⇒ 应改为真删列，而不是继续豁免');
}

// ============ INSERT 列 ↔ 参数「逐位对应」（历史上出过生产事故）============
// 曾经：手写的 50 个 `?` 配 51 个列名 ⇒ "50 values for 51 columns" ⇒ 所有日常记录都写不进去，
// 接口却仍然返回 HTTP 200 只带业务码 1001。事后加了「数量自检」抛错。
// 但**只比数量不够**：删/加字段时若两个列表各动了不同的项，数量仍相等、位置却错开，
// 会静默把 A 的值写进 B 的列。所以这里逐位比对。
out.push('');
out.push('【INSERT 列与参数逐位对应】');
{
  const api = fs.readFileSync(`${ROOT}/app/server/node/routes/daily-record.js`, 'utf-8');
  const colBlock = api.match(/const INSERT_COLUMNS = \[([\s\S]*?)\n    \];/);
  const paramBlock = api.match(/const insertParams = \[([\s\S]*?)\n    \];/);
  if (!colBlock || !paramBlock) {
    check('能解析出 INSERT_COLUMNS 与 insertParams', false, '正则未匹配到（脚本需更新）');
  } else {
    const cols = [...colBlock[1].matchAll(/'([A-Za-z0-9_]+)'/g)].map((m) => m[1]);
    // 前三个位置是字面量变量：id, pregnancy_id, record_date
    const params = ['id', 'pregnancy_id', 'record_date',
      ...[...paramBlock[1].matchAll(/req\.body\.([A-Za-z0-9_]+)/g)].map((m) => m[1])];
    const bad = cols.length === params.length
      ? cols.map((c, i) => (c === params[i] ? null : `${i}:${c}≠${params[i]}`)).filter(Boolean)
      : ['长度不等'];
    check(`INSERT 的 ${cols.length} 列与参数逐位一一对应（不是只比数量）`,
      bad.length === 0, bad.slice(0, 5).join(' | '));
  }
}

// ============ 取值域 / 文案 / 备注语义的「唯一真源」核查（2026-09-29 修复）============
// 背景：这几处曾经「同一个字段、多套口径」，且症状都是**静默**的 ——
//   · 睡眠质量：小弹窗写中文、大弹窗写英文 ⇒ 编辑一次就静默改域，同一列中英混排；
//   · 上架/统计/列表三处各抄一份映射，改了 A 忘改 B；
//   · 「当天备注」其实是**按天共享的一列**，各类型盲写覆盖 ⇒ 静默丢备注。
// 下面这些断言的作用是：**再分裂一次就会红**。
out.push('');
out.push('【取值域与文案的唯一真源】');

// —— 睡眠质量 ——
check('format.ts 定义规范取值域 SLEEP_QUALITY_VALUES', has('fmt', 'export const SLEEP_QUALITY_VALUES = [' ))
check('format.ts 导出 SLEEP_QUALITY_OPTIONS / normalizeSleepQuality / sleepQualityLabel',
  has('fmt', 'export const SLEEP_QUALITY_OPTIONS') && has('fmt', 'export function normalizeSleepQuality') && has('fmt', 'export function sleepQualityLabel'));
check('format.ts 里 SLEEP_QUALITY_OPTIONS 只定义一份',
  count('fmt', /export const SLEEP_QUALITY_OPTIONS/g) === 1, '出现 ' + count('fmt', /export const SLEEP_QUALITY_OPTIONS/g) + ' 次');
check('format.ts 的中文历史值映射覆盖 好/一般/差',
  /好: 'good'/.test(src.fmt) && /一般: 'fair'/.test(src.fmt) && /差: 'poor'/.test(src.fmt));

// 「好→good」这份映射在**全前端**只允许存在一处（format.ts）——这正是防再次分裂的断言
const dupSleepMap = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    if (!/\.(vue|ts)$/.test(e.name)) continue;
    if (p.replace(/\\/g, '/').endsWith('utils/format.ts')) continue;
    const txt = fs.readFileSync(p, 'utf-8');
    if (/['"](?:好|一般|差)['"]\s*:\s*['"](?:good|fair|poor)['"]/.test(txt)) dupSleepMap.push(path.relative(ROOT, p));
  }
})(`${ROOT}/frontend/src`);
check('全前端只有 format.ts 一处「中文睡眠质量 → 英文」映射（防再次分裂）',
  dupSleepMap.length === 0, dupSleepMap.join('、'));

check('RecordView 睡眠质量选项取自共享真源', has('view', 'SLEEP_QUALITY_OPTIONS as sleepQualityOptions') && has('view', 'v-for="q in sleepQualityOptions"'));
check('RecordView 睡眠质量表单值用共享类型（不再是中文字面量）',
  has('view', "quality: 'fair' as SleepQuality") && has('view', "quality: 'fair',") && !/quality: '(?:好|一般|差)'/.test(src.view));
check('AddRecordDialog 无本地 sleepQualityOptions 数组（已收口到 format.ts）', !/const sleepQualityOptions = \[/.test(src.dialog));
check('AddRecordDialog 选项与归一同取自共享真源',
  has('dialog', 'SLEEP_QUALITY_OPTIONS as sleepQualityOptions') && has('dialog', 'normalizeSleepQuality(r.sleep_quality)'));
check('RecordList 展示走共享归一与中文标签（无本地映射表）',
  has('list', 'sleepQualityLabel(record.value.sleep_quality)') && has('list', 'normalizeSleepQuality(record.value.sleep_quality)') && !/sleepQualityMap|sqMap/.test(src.list));
check('统计面板「质量」列也走共享归一（否则老数据中文/新数据英文在同一张表里混排）',
  has('panel', 'extraFormat: (r: any) => sleepQualityLabel(r.sleep_quality)'));

// —— 取值域取「并集」：同一个字段在小弹窗与大弹窗必须同域 ——
// ⚠️ 取值域的真源在 utils/format（铁律 #34）：这里从那里解析出来再断言两处 UI，
//    免得又出现「脚本里抄一份数组、源码改了脚本还绿」的假绿。
const painVals = [...(src.fmt.match(/CONTRACTION_PAIN_VALUES = \[([^\]]*)\]/) || [, ''])[1]
  .matchAll(/'([^']+)'/g)].map((m) => m[1]);
check(`能从 utils/format 解析出宫缩疼痛取值域（预期 4，实得 ${painVals.length}）`, painVals.length === 4);
const PAIN = painVals.length === 4 ? painVals : ['无感', '轻微', '明显', '剧烈'];
// 宫缩小弹窗（宫缩疼痛的 4 个单选项所在处）2026-09-30 起在共享组件里。
// ⚠️ 要求这 4 个值**完整落在同一处**，不是"两边加起来凑够 4 个"——凑数会放过
//    「拆成两半分居两文件」这种同样会出问题的写法。
const painInView = PAIN.every((v) => has('view', `n-radio-button value="${v}"`));
const painInQuick = PAIN.every((v) => has('quick', `n-radio-button value="${v}"`));
check('记录页小弹窗（内联或共享组件）宫缩疼痛取值域 = 无感/轻微/明显/剧烈',
  painInView || painInQuick,
  `完整取值域必须落在同一处：内联=${painInView} 共享=${painInQuick}；取值域真源是 utils/format`);
check('AddRecordDialog 宫缩疼痛取值域 = 无感/轻微/明显/剧烈',
  PAIN.every((v) => has('dialog', `{ label: '${v}', value: '${v}' }`)) && !has('dialog', "{ label: '中度', value: '中度' }"));
check('AddRecordDialog 宫缩疼痛回填走共享归一（老数据「中度」不再显示成裸文本）',
  has('dialog', 'normalizeContractionPain(r.contraction_pain)'),
  '取值域改了，回填就必须归一，否则老记录在下拉框里显示成一串原文');
const UA = ['空腹', '餐后2小时', '随机'];
check('RecordView 尿酸时段取值域 = 空腹/餐后2小时/随机',
  UA.every((v) => has('view', `{ label: '${v}', value: '${v}' }`)));
check('AddRecordDialog 尿酸时段取值域 = 空腹/餐后2小时/随机',
  UA.every((v) => has('dialog', `{ label: '${v}', value: '${v}' }`)));
check('RecordView 不再有旧的「餐后」孤值（与弹窗不同域）', !has('view', "{ label: '餐后', value: '餐后' }"));

// —— 「用药」入口：历史上整个丢失，现在四处都要在 ——
out.push('');
out.push('【用药（medication）：入口四处齐全】');
check('RecordView 快捷菜单有「用药」', has('view', "{ value: 'medication', icon: '💊', label: '用药' }"));
check('RecordView openQuickAdd 有 medication 分支', has('view', "case 'medication': resetMedicationForm()"));
check('RecordView 有用药小弹窗（表单/开关/保存）',
  has('view', 'const medForm = ref(') && has('view', 'const showMedicationModal = ref(false)') && has('view', 'async function saveMedication()'));
check('RecordView 用药写入 medication 列（JSON 数组）', has('view', 'medication: JSON.stringify([{'));
check('AddRecordDialog 类型清单有「用药」', has('dialog', "{ value: 'medication'"));
check('类别清单（真源 record-types.ts）里有「用药」', has('catMeta', "{ type: 'medication'"));
check('RecordList hasData/preview 都有 medication 分支',
  count('list', /case 'medication':/g) >= 2, '出现 ' + count('list', /case 'medication':/g) + ' 次');

// —— 「备注」是按记录项隔离的一列（record_notes[type]）：必须各自预填、可清空 ——
out.push('');
out.push('【「备注」语义（按记录项隔离）】');
// 42 = RecordView 内联小弹窗 39 处 + 自定义项 1 处 + 计划 1 处 + 共享组件 QuickLogDialog 1 处。
const NOTE_LABELS = count('view', /<label>备注（可选）<\/label>/g) + count('quick', /<label>备注（可选）<\/label>/g);
check(`记录页弹窗备注标签统一为「备注（可选）」共 42 处（内联 39 + 自定义项 1 + 计划 1 + 共享 1）`,
  NOTE_LABELS === 42, '实得 ' + NOTE_LABELS + '（RecordView ' + count('view', /<label>备注（可选）<\/label>/g) + ' + 共享 ' + count('quick', /<label>备注（可选）<\/label>/g) + '）');
check('不再残留旧的按天共享标签「当天备注」',
  !/当天备注/.test(src.view) && !/当天备注/.test(src.quick), '仍出现「当天备注」');
// 传 undefined 会被后端整列跳过 ⇒ 用户删掉备注保存后又"长回来"。必须显式传字符串（空串=清空）
check('RecordView 的 note 写入一律显式传字符串（可清空）',
  !/\.value\.note \|\| undefined/.test(src.view), '仍有 ' + count('view', /\.value\.note \|\| undefined/g) + ' 处');
check('打开弹窗时预填当天该记录项自己的备注（不再读共享 note）',
  has('view', 'const NOTE_FORMS') && has('view', 'nf.value.note = noteForType(currentRecords.value[0], type)')
    && has('view', "from '@/utils/record-notes'"));
check('RecordView 快捷弹窗保存改用 record_notes 按类型补丁',
  has('view', 'record_notes: makeRecordNotePatch(') && has('view', 'makeRecordNotePatch'),
  '仍把备注写进共享 note 列会跨类型串台');
check('心情备注单独预填（mood 用自己的 mood_note 列）',
  has('view', "moodForm.value.note = (currentRecords.value[0] && currentRecords.value[0].mood_note)"));
// ★ 不变量：模板里**每个带备注输入框的表单**都必须登记进 NOTE_FORMS，
//   否则那个弹窗打开时不预填 ⇒ 保存时把当天已有备注清掉（静默丢数据）。
{
  const tplForms = [...new Set([...src.view.matchAll(/v-model:value="(\w+)\.note"/g)].map((m) => m[1]))]
    .filter((f) => f !== 'moodForm' && f !== 'customForm' && f !== 'planForm'); // mood / custom / plan 单独预填或本来就留空（见下）
  const nmBlock = src.view.match(/const NOTE_FORMS: Record<string, any> = \{([\s\S]*?)\n\}/);
  const nmText = nmBlock ? nmBlock[1] : '';
  const unregistered = tplForms.filter((f) => !new RegExp(`\\b${f}\\b`).test(nmText));
  // 下限 38 = 现有内联表单数（原 20 处里的胎动/宫缩已抽走；2026-12-22 两轮新增 孕酮/雌二醇/促黄体生成素 3 处 + 产检/B超&化验 13 处；
  // 2026-12-29 补全 症状/补充/习惯/饮食 4 处）。
  // ⚠️ 只降到"刚好现在能过"会失去绊线意义，所以同时断言共享组件的两类也必须预填（下一条），
  //    两条合起来覆盖全部带备注输入框的表单。
  check(`内联快捷表单 ${tplForms.length} 个（带备注输入框）全部登记进 NOTE_FORMS`,
    tplForms.length >= 38 && unregistered.length === 0,
    '未登记: ' + unregistered.join('、') + (nmBlock ? '' : '（没解析到 NOTE_FORMS 块）'));
  // 抽到共享组件的胎动/宫缩：备注改由 `:note` prop 预填、日期切换按当天该类型重取。
  //   ① RecordView 按类型取备注并预填 ② 两个调用点都传 ③ 组件初始/切日都写进表单。
  const sharedNoteOk = has('view', 'function recordNoteForType(')
    && has('view', 'return noteForType(currentRecords.value[0], type)')
    && count('view', /:note="recordNoteForType\('(?:fetal_movement|contraction)'\)"/g) >= 2
    && has('quick', "form.value.note = props.note || ''")
    && has('quick', 'fillNote(noteForType(row, props.type))');
  check('共享小弹窗的两类（胎动/宫缩）备注同样预填（走 :note prop，且切日期按类型读取）',
    sharedNoteOk,
    '缺：按类型取备注=' + has('view', 'function recordNoteForType(')
      + ' / 两个调用点都传=' + (count('view', /:note="recordNoteForType\('(?:fetal_movement|contraction)'\)"/g) >= 2)
      + ' / 组件初始写进表单=' + has('quick', "form.value.note = props.note || ''")
      + ' / 切日期按类型读取=' + has('quick', 'fillNote(noteForType(row, props.type))'));
  // 2026-12-29：所有记录项按情况加备注（症状/补充/习惯/饮食 补上之前缺的独立备注；自定义项也独立存）。
  const newQuickSpecs = [
    ['symptoms', 'symptomForm'],
    ['supplement', 'supplementForm'],
    ['habit', 'habitForm'],
    ['diet', 'dietForm'],
  ];
  const newQuickMissing = newQuickSpecs.filter(([type, form]) => !(
    has('view', `v-model:value="${form}.note"`)
    && has('view', `makeRecordNotePatch('${type}', ${form}.value.note)`)
    && new RegExp(`\\b${type}:\\s*${form}\\b`).test(nmText)
  )).map(([type]) => type);
  check('快捷弹窗：症状/补充/习惯/饮食 都有独立备注输入、登记预填并写各自 record_notes',
    newQuickMissing.length === 0,
    '缺：' + newQuickMissing.join('、'));
  check('自定义记录项：备注按自定义项 id 独立预填/保存/清空',
    has('view', 'noteForType(currentRecords.value[0], t.id)')
      && has('view', 'makeRecordNotePatch(t.id, customForm.value.note)')
      && has('view', "makeRecordNotePatch(t.id, '')"),
    '自定义项备注须走 record_notes[<自定义项id>]，不能共用别的记录项');
  check('计划：快捷弹窗有独立备注并写入 reminder.notes（不共用记录项备注）',
    has('view', 'v-model:value="planForm.note"')
      && has('view', 'notes: planForm.value.note.trim() || null')
      && has('view', "function resetPlanForm() { planForm.value = { date: '', time: null, text: '', note: '' } }")
      && has('dialog', 'notes: formData.value.recordNote.trim() || null'),
    '计划备注应存 reminder.notes，并在大弹窗新增计划时同步传入');
  const dlgEx = (src.dialog.match(/const GENERIC_NOTE_EXCLUDED = new Set\(\[([^\]]*)\]\)/) || [])[1] || '';
  check('大弹窗：除心情/爱爱（专属备注）与日记（富文本正文）外都有通用备注，计划备注也纳入',
    !!dlgEx && !/'(symptoms|supplement|habit|diet|plan)'/.test(dlgEx)
      && /'mood'/.test(dlgEx) && /'intimacy'/.test(dlgEx) && /'diary'/.test(dlgEx)
      && has('dialog', 'data.record_notes = makeRecordNotePatch(selectedType.value, formData.value.recordNote)'),
    'GENERIC_NOTE_EXCLUDED=[' + dlgEx + ']');
  check('睡眠/日记独立列：不再把时段或 HTML 写进共享 note，读侧兼容旧 note',
    has('view', 'sleep_start: sleepForm.value.bedtime || undefined')
      && has('view', 'sleep_end: sleepForm.value.waketime || undefined')
      && has('dialog', 'data.sleep_start = formData.value.sleepBedtime || null')
      && has('dialog', 'data.sleep_end = formData.value.sleepWaketime || null')
      && has('dialog', 'data.diary_html = htmlContent')
      && !has('dialog', 'data.note = htmlContent')
      && !has('dialog', 'data.note = `${formData.value.sleepBedtime}~${formData.value.sleepWaketime}`')
      && has('clear', "sleep: ['sleep_hours', 'sleep_quality', 'sleep_start', 'sleep_end']")
      && has('clear', "diary: ['diary_html']"),
    '睡眠时段→sleep_start/sleep_end，日记正文→diary_html；旧 note 只做读回退与兼容清理');
  check('列表备注展示：心情/爱爱专属列与计划 reminder.notes 都按各自项显示',
    has('list', "if (type === 'mood') return noteForType(r, 'mood') || String(r?.mood_note || '').trim()")
      && has('list', "if (type === 'intimacy') return noteForType(r, 'intimacy') || String(r?.intimacy_note || '').trim()")
      && has('list', "if (type === 'plan')"),
    'RecordList.noteOf 需分别回退 mood_note / intimacy_note，并合并 dayPlans[].notes');
  // 弹窗内改日期：备注跟着目标日期同一项走，不能把 A 天的备注写进 B 天（2026-12-30）
  const datePickers = (src.view.match(/<n-date-picker\b/g) || []).length
  const quickDateBindings = (src.view.match(/@update:formatted-value="onQuickDateChange\('[a-z0-9_]+', \$event\)"/g) || []).length
  const customDateBindings = (src.view.match(/@update:formatted-value="onCustomDateChange\(\$event\)"/g) || []).length
  check(`RecordView 全部 ${datePickers} 个日期选择器都绑定了改日期同步（内置快捷 ${quickDateBindings} + 自定义项 ${customDateBindings}）`,
    datePickers >= 42 && quickDateBindings === datePickers - 1 && customDateBindings === 1,
    `pickers=${datePickers} quick=${quickDateBindings} custom=${customDateBindings}`);
  check('快捷小弹窗改日期：只有未手动改过的备注才换成目标日期该项自己的备注，并有请求序号防乱序',
    has('view', 'function onQuickDateChange(type: string, rawDate: any)')
      && has('view', 'const quickNoteSeed: Record<string, string> = {}')
      && has('view', 'const quickNoteReqSeq: Record<string, number> = {}')
      && has('view', 'if (quickNoteReqSeq[type] !== seq) return')
      && has('view', "if (noteClean && 'note' in form.value && quickNoteValueOf(type) === seedAtRequest.note)")
      && has('view', "if (type === 'intimacy') return noteForType(row, 'intimacy') || String((row && row.intimacy_note) || '').trim()"),
    '改日期前先比对「打开时自动填入的 seed」，用户改过就不动；目标日期只取同一记录项的备注');
  check('睡眠小弹窗改日期：未手动改动的入睡/起床/质量也跟随目标日期（目标日无记录时清空回默认）',
    has('view', 'let quickSleepSeed')
      && has('view', 'prefillSleepFormFromRecord(row)')
      && has('view', "sleepForm.value.quality = 'fair'")
      && has('view', "const sleepClean = type === 'sleep' && !!quickSleepSeed"),
    '否则只换备注不换时段/质量，或把 A 天的时段带到 B 天');
  check('自定义项弹窗改日期：取值/备注/「清除本项」按钮状态随目标日期刷新，手动改过不覆盖',
    has('view', 'function onCustomDateChange(rawDate: any)')
      && has('view', 'function fillCustomFormFromRecord(row: any, t: CustomRecordType)')
      && has('view', 'if (!isCustomFormClean()) return')
      && has('view', 'customHasSaved.value = saved !== undefined')
      && has('view', 'customSeed = { num: customForm.value.num, text: customForm.value.text, note: customForm.value.note }'),
    'customHasSaved 以前只算当前选中日期，改到别的日期后按钮状态与值/备注都会错');
  check('爱爱旧备注列 intimacy_note 读侧带出、保存时清旧列（避免清空备注后被旧列回退显示出来）',
    has('view', "if (type === 'intimacy' && nf && !nf.value.note)")
      && has('view', 'intimacy_note: null,')
      && has('dialog', 'data.intimacy_note = null'),
    '旧数据仅在未编辑时靠列表回退显示；编辑保存后统一迁移到 record_notes.intimacy 并清旧列');
}

// —— 饮食备注格式统一为 JSON 数组（与「添加记录」大弹窗一致）——
out.push('');
out.push('【写入格式统一】');
check('RecordView saveDiet 写 JSON 数组（不再是纯文本，避免被大弹窗改写）',
  has('view', "diet_note: JSON.stringify([{ type: dietForm.value.meal"));
check('RecordView 非法日期报错中止（不再静默改成今天）',
  has('view', "message.error('日期无效，请重新选择日期')"));
check('AddRecordDialog 非法日期同样报错中止',
  has('dialog', "message.error('日期无效，请重新选择日期')"));
check('AddRecordDialog 心情备注显式写入（可清空）',
  has('dialog', 'data.mood_note = formData.value.moodNote ||'), '若为条件式写入则删不掉');

// —— 三处记录类型清单的「相对顺序」必须一致 ——
// 条目数本来不同（各自职责不同：菜单 24 / 列表 26 / 弹窗 27），
// 但**交集部分的顺序必须相同**，否则用户在三个界面看到三种排列 —— 就是「乱」的来源。
// 2026-09-30 按「功能分组 + 常用优先」统一过一次，这条断言防止再次分叉。
function typeKeys(text, declRe, keyRe) {
  const m = text.match(declRe);
  if (!m) return null;
  const start = m.index + m[0].length;
  const end = text.indexOf('\n]', start);
  if (end < 0) return null;
  return [...text.slice(start, end).matchAll(keyRe)].map((x) => x[1]);
}
const KEY_Q = typeKeys(src.view, /const quickTypes = \[/, /value: '([a-z_]+)'/g);
const KEY_C = typeKeys(src.catMeta, /const allCategories[^=]*= \[/, /type: '([a-z_]+)'/g);
const KEY_T = typeKeys(src.dialog, /const recordTypes = \[/, /value: '([a-z_]+)'/g);
check(`能从三处解析出类型清单（菜单/列表/弹窗 = ${(KEY_Q || []).length}/${(KEY_C || []).length}/${(KEY_T || []).length}）`,
  (KEY_Q || []).length >= 20 && (KEY_C || []).length >= 20 && (KEY_T || []).length >= 20);
if (KEY_Q && KEY_C && KEY_T) {
  const common = KEY_Q.filter((k) => KEY_C.includes(k) && KEY_T.includes(k));
  const only = (arr) => arr.filter((k) => common.includes(k));
  const a = only(KEY_Q), b = only(KEY_C), c = only(KEY_T);
  check(`三处共有的 ${common.length} 个类型相对顺序一致`,
    JSON.stringify(a) === JSON.stringify(b) && JSON.stringify(a) === JSON.stringify(c),
    `菜单[${a.slice(0, 6)}] 列表[${b.slice(0, 6)}] 弹窗[${c.slice(0, 6)}]`);
  // 「常用优先」：核心体征必须排在最前
  const HIGH = ['weight', 'blood_pressure', 'fetal_movement', 'contraction', 'fetal_heart_rate'];
  check('三处的前 5 项都是高频核心体征（体重/血压/胎动/宫缩/胎心）',
    JSON.stringify(a.slice(0, 5)) === JSON.stringify(HIGH) &&
    JSON.stringify(c.slice(0, 5)) === JSON.stringify(HIGH),
    `实际 菜单[${a.slice(0, 5)}] 弹窗[${c.slice(0, 5)}]`);
}

// —— 时间选择器的空值必须是 null，不能是空字符串 ——
// naive-ui 的 n-time-picker 绑 formatted-value，收到 '' 会把它当日期解析并抛
// `RangeError: Invalid time value` ⇒ 被 App.vue 错误边界接住 ⇒ 整页「这个页面出错了」。
// 触发条件很隐蔽：**备注里没有 HH:mm~HH:mm**（用记录页小弹窗记的宫缩，备注常为空）时，
// 回填不会给这两个字段赋值 ⇒ 保持默认值 ⇒ 一点「查看」必崩（2026-09-29 实测复现）。
const D_NOCOMMENT = stripComments(src.dialog);
check('宫缩开始/结束时间初值为 null（不是空字符串）',
  /contractionStart:\s*null as string \| null/.test(D_NOCOMMENT) &&
  /contractionEnd:\s*null as string \| null/.test(D_NOCOMMENT),
  "写成 '' 会让 n-time-picker 抛 Invalid time value");
check('宫缩回填前显式清成 null（避免残留空字符串）',
  /formData\.value\.contractionStart = null/.test(D_NOCOMMENT),
  '只在匹配到时间时才赋值，未匹配时应保持 null');
// 所有 n-time-picker 绑定的字段，初值都必须是 null（空字符串会让 naive-ui 抛
// `Invalid time value` ⇒ 整页崩）。新增 time-picker 时照此办理，不必再改本断言。
{
  const tpVars = [...D_NOCOMMENT.matchAll(/<n-time-picker[^>]*v-model:formatted-value="formData\.([a-zA-Z]+)"/g)]
    .map((m) => m[1]);
  const badTp = tpVars.filter((v) => !new RegExp(v + ':\\s*null as string \\| null').test(D_NOCOMMENT));
  check(`大弹窗 ${tpVars.length} 个 time-picker 绑定字段的初值都是 null`,
    tpVars.length >= 3 && badTp.length === 0,
    badTp.length ? '初值不是 null 的: ' + badTp.join('、') : '只解析到 ' + tpVars.length + ' 个（少于 3 说明绑定丢了）');
}
// n-date-picker 的 formatted-value 同样怕空字符串（抛 `Cannot read properties of undefined
// (reading 'peers')`）。大弹窗里绑它的字段只有 recordDate / planDate —— 两者都必须用 null。
check('计划日期初值为 null 且回填不留空字符串',
  /planDate:\s*null as string \| null/.test(D_NOCOMMENT) &&
  /formData\.value\.planDate = r\.plan_date \|\| null/.test(D_NOCOMMENT),
  "`planDate = r.plan_date || ''` 会让 n-date-picker 崩");
check('大弹窗里没有任何把空字符串喂给日期/时间选择器的地方',
  !/(planDate|recordDate|contractionStart|contractionEnd)\s*=[^;\n]*\|\|\s*''/.test(D_NOCOMMENT) &&
  !/recordDate:\s*''/.test(D_NOCOMMENT),
  '这些字段都绑 formatted-value，空字符串会崩，统一用 null');

// —— 日期校验：「静态 + 运行时反例」双保险 ——
// ⚠️ 只断言源码里写了 message.error('日期无效…') 会**假绿**（铁律 #11）。2026-09-29 实测：
//    `dayjs(x,'YYYY-MM-DD',true)` 因为全项目没有 dayjs.extend(customParseFormat) 而**完全不生效**，
//    越界日期被"溢出进位"成另一个日期照样放行（2026-13-45 → 2027-02-14、0000-00-00 → 1899-11-30）。
//    所以这里把 utils/format.ts 里那个**真函数**抠出来，拿真 dayjs 跑一组反例。
out.push('');
out.push('【日期校验：运行时反例】');
const fmtFn = (src.fmt.match(/export function isValidDateStr[\s\S]*?\n\}/) || [''])[0]
  .replace('export ', '')
  .replace(/\(\s*(\w+)[^)]*\)\s*:\s*\w+\s*\{/, '($1) {'); // 剥掉 TS 类型注解才能在 node 里跑
check('utils/format 导出 isValidDateStr（日期校验唯一真源）', fmtFn.includes('function isValidDateStr'));
// 两个调用点都必须走共享函数；再裸写严格模式 = 又一次纸糊校验。
// ⚠️ 必须先剥注释再匹配（铁律 #33）：说明注释里就写了 `dayjs(x,'YYYY-MM-DD',true)`
//    这几个字，不剥注释 ⇒ 注释把自己绊倒、两条断言恒红（已实测踩到）。
//    （stripComments 定义在文件上部，供全脚本共用。）
const RAW_STRICT = /dayjs\([^)]*,\s*'YYYY-MM-DD',\s*true\s*\)/;
check('RecordView 不再裸用 dayjs 严格模式（不生效的写法）', !RAW_STRICT.test(stripComments(src.view)));
check('AddRecordDialog 不再裸用 dayjs 严格模式（不生效的写法）', !RAW_STRICT.test(stripComments(src.dialog)));
let _dayjs = null;
try { _dayjs = require(path.join(ROOT, 'frontend', 'node_modules', 'dayjs')) } catch (_) { /* 缺依赖则不静默跳过 */ }
check('能加载 dayjs 以运行日期反例', !!_dayjs, '缺 frontend/node_modules/dayjs');
if (fmtFn.includes('function isValidDateStr') && _dayjs) {
  // ⚠️ 抠出来的函数体一旦含 TS 语法（如 `as any`、泛型），new Function 会抛而不是返回 false
  // ⇒ 必须兜住，让「提取不出来」变成一条**失败的断言**，而不是整个脚本崩掉（崩了就没人看见红）。
  let isValidDateStr = null, compileErr = '';
  try {
    isValidDateStr = new Function('dayjs', fmtFn + '; return isValidDateStr')(_dayjs);
  } catch (e) { compileErr = e.message; }
  check('isValidDateStr 能在 node 里直接执行（函数体是纯 JS，无 TS 语法）', !!isValidDateStr, compileErr);
  if (isValidDateStr) {
    const goodCases = ['2026-09-29', '2024-02-29', '2026-12-31'];
    const badCases = ['2026-13-45', '2026-02-30', '2026-12-32', '0000-00-00', '2026-9-9', 'abcdef', ''];
    const killed = goodCases.filter((c) => !isValidDateStr(c));
    const leaked = badCases.filter((c) => isValidDateStr(c));
    check(`合法日期全部通过（${goodCases.length} 个）`, killed.length === 0, '误杀: ' + killed.join('、'));
    check(`越界 / 畸形日期全部拦下（${badCases.length} 个）`, leaked.length === 0, '漏判: ' + leaked.join('、'));
    // 反例自检：证明「旧写法确实拦不住」。若哪天装上 customParseFormat 让旧写法也生效，
    // 这条会变红 ⇒ 提醒本段断言可以放宽，而不是让它默默失去意义。
    const oldLeaks = badCases.filter((c) => _dayjs(c, 'YYYY-MM-DD', true).isValid());
    check('反例自检：旧写法确实存在漏判（本段断言仍然有意义）', oldLeaks.length > 0,
      '旧写法已能拦住全部反例 ⇒ 插件可能已装上，请复核本段');
  }
}

// —— 参考区间（血压 / 血糖 / 胎心）：阈值唯一真源 + 运行时反例 ——
// 为什么要在这里钉：2026-12-11 给统计图加"正常带"时发现，同样的界值在
// RecordList.vue 里另有一份手写实现（血糖餐后 1h/2h 都按 <7.8 判"正常"），
// 而统计页按妊娠期 OGTT 的 10.0 / 8.5 —— 同一笔记录两处两种说法。
// 阈值写成两处必长歪，所以：数字只许写在 utils/metric-ranges.ts，
// 这里再把那个**真函数**抠出来跑压线反例（照抄一份常量就成了"假绿"，
// 常量改了两边一起错，测不出来）。
out.push('');
out.push('【参考区间：阈值口径唯一真源】');
const RANGE_FILE = `${ROOT}/frontend/src/utils/metric-ranges.ts`;
let rangeSrc = '';
try { rangeSrc = fs.readFileSync(RANGE_FILE, 'utf-8'); } catch { /* 缺失下面会红 */ }
check('utils/metric-ranges.ts 存在（血压/血糖/胎心参考区间的唯一真源）', !!rangeSrc);
check('统计页从唯一真源取区间', /from '@\/utils\/metric-ranges'/.test(src.panel) && /REF_RANGES/.test(src.panel));
check('记录列表从唯一真源取阈值（judgeValue）',
  /import \{[^}]*judgeValue[^}]*\} from '@\/utils\/metric-ranges'/.test(stripComments(src.list)));
// 反例：列表里再出现硬编码界值 = 第二次长出平行实现
const LIST_NC = stripComments(src.list);
const localThreshold = LIST_NC.match(/(>=\s*(?:140|110|160)\b|>=\s*90\b|<\s*5\.1\b)/);
check('记录列表不再硬写血压/血糖/胎心界值', !localThreshold,
  localThreshold ? `又写回了 ${localThreshold[0]}` : '');

// 把 judgeValue 与 REF_RANGES 当纯 JS 跑起来（两处 TS 语法需先剥：export / as RefRange）
const judgeSrc = (rangeSrc.match(/export function judgeValue[\s\S]*?\n\}/) || [''])[0]
  .replace('export ', '')
  .replace(/\([^)]*\)[^{]*\{/, '(range, value) {');
const rangesSrc = (rangeSrc.match(/export const REF_RANGES = \{[\s\S]*?\n\}/) || [''])[0]
  .replace('export ', '')
  .replace(/ as RefRange/g, '');
let judgeValue = null, REF = null, judgeErr = '';
try {
  judgeValue = new Function(judgeSrc + '; return judgeValue')();
  REF = new Function(rangesSrc + '; return REF_RANGES')();
} catch (e) { judgeErr = e.message; }
check('judgeValue / REF_RANGES 能在 node 里直接执行（没有 TS 语法残留）', !!judgeValue && !!REF, judgeErr);

if (judgeValue && REF) {
  // 界值本身也钉一下：改数字必须是一次"有人看过指南"的改动，而不是顺手调参。
  const pinned = [
    ['收缩压上界 = 140（≥140 即高血压）', REF.systolic.max === 140 && REF.systolic.maxInclusive === false],
    ['舒张压上界 = 90', REF.diastolic.max === 90 && REF.diastolic.maxInclusive === false],
    ['血糖空腹上界 = 5.3（妊娠期管理目标）', REF.glucoseFasting.max === 5.3 && REF.glucoseFasting.maxInclusive === false],
    ['血糖 1h 上界 = 7.8', REF.glucose1h.max === 7.8 && REF.glucose1h.maxInclusive === false],
    ['血糖 2h 上界 = 6.7', REF.glucose2h.max === 6.7 && REF.glucose2h.maxInclusive === false],
    ['胎心区间 110~160（闭区间）', REF.fetalHeartRate.min === 110 && REF.fetalHeartRate.max === 160],
  ];
  const drifted = pinned.filter(([, ok]) => !ok).map(([n]) => n);
  check(`6 个界值与指南口径一致（血压/血糖/胎心）`, drifted.length === 0, drifted.join('；'));

  const cases = [
    ['systolic', 139, 'ok'], ['systolic', 140, 'high'], ['systolic', 89, 'low'], ['systolic', 90, 'ok'],
    ['diastolic', 89, 'ok'], ['diastolic', 90, 'high'],
    ['glucoseFasting', 5.2, 'ok'], ['glucoseFasting', 5.3, 'high'], ['glucoseFasting', 3.2, 'low'],
    ['glucose1h', 7.7, 'ok'], ['glucose1h', 7.8, 'high'],
    ['glucose2h', 6.6, 'ok'], ['glucose2h', 6.7, 'high'],
    ['fetalHeartRate', 110, 'ok'], ['fetalHeartRate', 160, 'ok'],
    ['fetalHeartRate', 109, 'low'], ['fetalHeartRate', 161, 'high'],
  ];
  const wrong = cases.filter(([k, v, want]) => judgeValue(REF[k], v) !== want)
    .map(([k, v, want]) => `${k}=${v} 期望 ${want} 实得 ${judgeValue(REF[k], v)}`);
  check(`压线即报 / 上一档不误报（${cases.length} 例）`, wrong.length === 0, wrong.join('；'));
  // 空值不能算越界：空串是 SQLite 空列的常见形态，判成 0 会平白多出一堆"越界"
  check('空值 / 空串 / 非数字都按"没测"处理，不算越界',
    judgeValue(REF.systolic, null) === 'ok' && judgeValue(REF.systolic, undefined) === 'ok'
    && judgeValue(REF.systolic, '') === 'ok' && judgeValue(REF.systolic, NaN) === 'ok'
    && judgeValue(null, 999) === 'ok');

  // 反例自检：把 `>=` 改回 `>` 应当**漏掉压线的那一档**。
  // 若这条不红了，说明上面的"压线即报"其实没被断言到（例如函数体被改写成了别的写法）。
  const looseSrc = judgeSrc.replace('v >= range.max', 'v > range.max');
  let loose = null;
  try { loose = new Function(looseSrc + '; return judgeValue')(); } catch { /* 下面会红 */ }
  check('反例自检：改回 `>` 确实会漏掉压线值（本段断言有意义）',
    !!loose && loose(REF.systolic, 140) === 'ok' && loose(REF.glucoseFasting, 5.3) === 'ok');
}

// ============ 提醒明细 → 那一天 ============
// 【背景】明细能看出「12-04 餐后1h 7.8 偏高」，下一步必然是回去看那天的备注/吃了什么。
// 2026-12-25 起统计是独立 /stats 页面：点明细 → 跳 /record?date= → 记录页读 query 定位到那天并回顶。
out.push('');
out.push('【提醒明细 → 跳到那天的记录】');
check('明细行是按钮且发 open-day（面板不自己 router.push）',
  has('panel', '@click="openDay(o.date)"') && has('panel', "emit('open-day', date)")
  && !has('panel', "path: '/record'"));
check('独立统计页接住 open-day → 跳记录页并带 ?date',
  has('statsPage', '@open-day="openDay"') && has('statsPage', 'query: { date }'));
check('记录页读取 ?date → 定位到那天并回顶（统计明细跳转落点）',
  has('view', 'route.query') && has('view', 'selectedDate.value = s')
  && has('view', 'scrollPageToTop(pageRoot.value)'));

// ============ 数据列表：多列 + 越界标红 ============
// 【背景】这张表是"复诊时逐日核对"用的，两个坑都真出过：
//  ① `cols` 只参与了"这行算不算有数据"的过滤、没参与渲染 ⇒ 血糖表只显示空腹，
//     某天只测了餐后 1h 的话整行是「--」，看着像那天什么都没记（数据其实在）。
//  ② `.col-value--warn` 被 `.data-table td`（类+标签，优先级更高）压成普通字色 ⇒
//     "类加了、颜色没变"，正常值和越界值长得一模一样。
out.push('');
out.push('【数据列表：多列一起显示 + 只有越界标红】');
check('数值列会拼出 cols 的所有列（血糖表不再只显示空腹）',
  has('panel', 'opts.cols.map((c) =>') && has('panel', "join(' / ') || '--'"));
check('表格数值列只有越界行标红，且样式带 .data-table 前缀（否则被 td 选择器压掉）',
  has('card', 'row.warn') && has('card', '.data-table .col-value--warn'));
check('有参考区间的三张表都接了 warn 判据（血压/血糖/胎心）',
  has('panel', "warn: (r: any) => judgeValue(REF_RANGES.systolic")
  && has('panel', 'judgeValue(REF_RANGES.glucose2h')
  && has('panel', 'judgeValue(REF_RANGES.fetalHeartRate'));
// 注意：这段注释里就写着旧文案，断言必须先剥注释（铁律 #33），否则自己把自己绊红。
check('"均在参考区间内"按实际测过的项拼名字，不再硬写三项',
  has('panel', 'measuredRangeText')
  && !stripComments(src.panel).includes('已记录的血压 / 血糖 / 胎心'));
// 表格里「--/--」的空行不留：卡片头「起止日期 · N 条」取的就是这张表的首末行，
// 空行会把「5 条血压」写成「7 条」
check('数据列表会滤掉数值全空的行（血压表不再出现 --/--）',
  has('panel', 'const noNum') && has('panel', 'return !!(row.extra || row.note)'));

// ============ 自定义记录条目（2026-12-22 用户需求）============
// 【背景】记录项涨到 42 个后用户提出「增加一下自定义记录条目」：自己定义记录项（名称 / 数值·文本·选项 /
// 单位 / 选项 / 图标），在记录页录入，进记录列表 / 今日预览 / 统计面板，每天的取值随 daily_record 走导出备份。
// 这条链路最容易断在「定义读到了但保存没合并 JSON」「删定义把历史取值也删了」这类静默处 —— 逐段钉住。
out.push('');
out.push('【自定义记录条目】');
{
  const customUtil = fs.readFileSync(`${ROOT}/frontend/src/utils/custom-record.ts`, 'utf-8');
  const customApi = fs.readFileSync(`${ROOT}/frontend/src/api/custom-record.ts`, 'utf-8');
  const customRoute = fs.readFileSync(`${ROOT}/app/server/node/routes/custom-record.js`, 'utf-8');
  check('自定义记录条目：前端真源 utils/custom-record.ts 导出定义/解析/取值/格式化',
    /export const customRecordTypes = ref</.test(customUtil)
    && /export function loadCustomRecordTypes/.test(customUtil)
    && /export function parseCustomRecords/.test(customUtil)
    && /export function customRecordValue/.test(customUtil)
    && /export function formatCustomRecordValue/.test(customUtil)
    && /export async function createCustomRecordType/.test(customUtil)
    && /export async function updateCustomRecordType/.test(customUtil)
    && /export async function deleteCustomRecordType/.test(customUtil));
  check('自定义记录条目：API 走 /custom-record-types 四个动作（list/create/update/remove）',
    /'\/custom-record-types'/.test(customApi) && /`\/custom-record-types\/\$\{id\}`/.test(customApi)
    && /customRecordApi\.list\(\)/.test(customUtil) && /customRecordApi\.create\(/.test(customUtil)
    && /customRecordApi\.update\(/.test(customUtil) && /customRecordApi\.remove\(/.test(customUtil));
  check('自定义记录条目：后端路由 CRUD 齐全且定义存 app_config，删除只删定义（走写队列 serialize）',
    /router\.get\('\/custom-record-types'/.test(customRoute)
    && /router\.post\('\/custom-record-types'/.test(customRoute)
    && /router\.put\('\/custom-record-types\/:id'/.test(customRoute)
    && /router\.delete\('\/custom-record-types\/:id'/.test(customRoute)
    && /CONFIG_KEY = 'custom_record_types'/.test(customRoute)
    && /serialize\(/.test(customRoute));
  check('自定义记录条目：server.js 注册 ./routes/custom-record',
    fs.readFileSync(`${ROOT}/app/server/node/server.js`, 'utf-8').includes("'./routes/custom-record'"));
  check('管理记录项弹窗里有「自定义记录项」区（新建/编辑/删除），内置分组保持不动',
    has('visDialog', '自定义记录项') && has('visDialog', 'beginCreate') && has('visDialog', 'beginEdit(t)')
    && has('visDialog', 'askRemove(t)') && has('visDialog', 'v-for="g in groups"'));
  check('记录页：「＋」快捷菜单追加自定义条目（不改 visibleQuickTypes 的隐藏过滤）',
    has('view', 'v-for="t in customQuickTypes"') && has('view', 'const customQuickTypes = computed(')
    && has('view', 'openCustomRecordModal(type)') && has('view', 'loadCustomRecordTypes()'));
  check('记录页：自定义取值保存前按日期读旧 custom_records 再合并（不抹掉同一天其它自定义项）',
    has('view', 'async function customRecordsOfDate') && has('view', 'const map = await customRecordsOfDate(date)')
    && has('view', 'map[t.id] = value') && has('view', 'custom_records: JSON.stringify(map)')
    && has('view', 'delete map[t.id]'));
  check('统计页单日概览含自定义条目（有值或备注才进、数值带单位）',
    has('dayForm', 'customTypes: customRecordTypes.value.map') && has('dayRows', 'for (const t of opts.customTypes || [])')
    && has('dayRows', 'if (!value && !note) return null') && has('dayRows', 'value = t.unit ? `${n} ${t.unit}` : n'));
  check('统计页单日概览包含 HCG 和尿酸及对应单位',
    has('dayRows', "withUnit(r.hcg_value, 'mIU/mL')") && has('dayRows', "withUnit(r.uric_acid, 'μmol/L')"));
  check('记录列表：自定义条目进 displayCategories（同样按可见性过滤）且点条目走 add-type（弹窗里回填当天值）',
    has('list', 'const custom = customRecordTypes.value') && has('list', '.filter(t => isRecordTypeVisible(t.id))')
    && has('list', 'isCustomRecordTypeId(cat.type)')
    && has('list', 'hasData: hasDataForType(t.id)'));
  check('统计面板：数值型自定义条目出趋势曲线卡（MetricCard：最新/平均/范围/变化 + 数据表）',
    has('panel', 'const customCharts = computed(') && has('panel', 'v-for="cc in customCharts"')
    && has('panel', ':values="cc.values"') && has('panel', ':table-data="cc.table"')
    && has('panel', 'formatCustomRecordValue(t, v, 0)'));
  check('统计面板：文本/选项型自定义条目出汇总卡（分布），两者都先判可见性并计入 hasAnyCard',
    has('panel', 'const customStats = computed(') && has('panel', 'v-for="cs in customStats"')
    && has('panel', "if (t.kind === 'number') continue")
    && has('panel', '|| customCharts.value.length > 0 || customStats.value.length > 0'));
  check('SummaryCard 支持可选 hint（不传仍是原来的默认文案）',
    fs.readFileSync(`${ROOT}/frontend/src/views/StatsView/SummaryCard.vue`, 'utf-8').includes('{{ hint || `记了 ${days} 天（这类多为自由文字，不做取值分布）` }}'));
  check('daily_record.custom_records 进了导出白名单与 CSV 表头',
    /daily_record: \[[^\]]*'intimacy_record','custom_records','created_at'/.test(fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8'))
    && /\{ key: 'custom_records', label: '自定义记录' \}/.test(fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8')));

  // ---- 第二轮完善（「全面思考完善」）----
  const expSrc2 = fs.readFileSync(`${ROOT}/app/server/node/routes/export.js`, 'utf-8');
  check('CSV 导出把 custom_records 的 JSON 翻成可读「名称：值」（读不到定义退回原文）',
    /function describeCustomRecords\(raw, typesById\)/.test(expSrc2)
    && /f\.key === 'custom_records' \? describeCustomRecords\(row\.custom_records, customTypesById\)/.test(expSrc2)
    && /custom_record_types/.test(expSrc2));
  check('首页「今日记录」兜底里也报出今天记过的自定义条目（同读 daily_record.custom_records，且尊重显示偏好）',
    has('dash', "from '@/utils/custom-record'") && has('dash', 'loadCustomRecordTypes()')
    && has('dash', 'for (const t of customRecordTypes.value)')
    && has('dash', 'if (isRecordTypeVisible(t.id) && customRecordValue(r, t.id) !== undefined) items.push(t.name)')
    && has('dash', 'items.push(t.name)'));
  check('管理弹窗：自定义项不许和内置 42 项 / 其它自定义项重名（即时提示，后端也会拦）',
    has('visDialog', '已经是内置记录项的名字了') && has('visDialog', '已经有同名的自定义记录项')
    && has('visDialog', 'allCategories.find((c) => c.label === name)'));
  check('管理弹窗打开时强制刷新定义（别的设备改过 / 恢复备份后不会看到旧清单）',
    has('visDialog', 'loadCustomRecordTypes(true)'));
  check('记录页：进入页面强制刷新定义 + 选项型兼容「已从清单移除的旧值」',
    has('view', "onMounted(() => { loadCustomRecordTypes(true) })")
    && has('view', 'const customOptionChoices = computed')
    && has('view', 'v-for="opt in customOptionChoices"')
    && has('view', '!customOptionChoices.value.includes(customForm.value.text)'));

  // ---- 第三轮深入完善（「深入完善一下相关的功能」）----
  check('显示偏好纳入自定义条目：record-visibility 支持登记 cr_ 自定义 id（总数/计数随之变化、已删定义自动剪掉）',
    has('vis', 'const CUSTOM_ID_RE = /^cr_[a-z0-9]+$/i')
    && has('vis', 'export function registerCustomRecordTypeIds(ids: string[])')
    && has('vis', 'export const totalRecordTypeCount = computed<number>')
    && has('vis', 'export const visibleRecordTypeCount = computed<number>')
    && has('vis', 'if (!isBuiltin(t) && !isRegisteredCustom(t)) continue')
    && has('vis', 'hiddenTypes.value.filter((t) => known.has(t))'));
  check('custom-record 拉到 / 增删自定义定义后调 registerCustomRecordTypeIds 登记（隐藏状态跟着定义走）',
    customUtil.includes("import { registerCustomRecordTypeIds } from './record-visibility'")
    && (customUtil.match(/registerCustomRecordTypeIds\(customRecordTypes\.value\.map\(/g) || []).length >= 3);
  check('管理弹窗：自定义记录项这一行也有关闭显示的开关（n-switch + onToggle(t.id)）',
    /v-for="t in customRecordTypes"[\s\S]*?<n-switch[\s\S]*?:value="isRecordTypeVisible\(t\.id\)"[\s\S]*?@update:value="\(v: boolean\) => onToggle\(t\.id, v\)"/.test(src.visDialog));
  check('记录页「＋」快捷菜单：自定义条目同样按可见性过滤（隐藏后不出现在快捷菜单）',
    has('view', 'customRecordTypes.value') && has('view', '.filter((t: CustomRecordType) => isRecordTypeVisible(t.id))')
    && !has('view', 'visibleRecordTypeCount + customQuickTypes.length'));
  check('统计面板：自定义趋势卡 / 汇总卡都先判可见性（隐藏的自定义项统计里不显示）',
    count('panel', /if \(!isRecordTypeVisible\(t\.id\)\) continue/g) >= 2
    && has('panel', "if (t.kind !== 'number') continue"));
  check('首页「今日记录」也按显示偏好过滤（隐藏的宫格/兜底项不在首页露出，全隐藏时给重新打开引导）',
    has('dash', "from '@/utils/record-visibility'")
    && has('dash', "if (isRecordTypeVisible('weight') && r.weight != null)")
    && has('dash', "if (isRecordTypeVisible('uric_acid') && r.uric_acid != null)")
    && has('dash', '(!c.type || isRecordTypeVisible(c.type)) && c.has(r)')
    && has('dash', 'const hiddenTodayItems = computed')
    && has('dash', '今天的记录项已隐藏')
    && has('dash', '在记录页右上角「＋ 添加记录项」里可以重新打开'));

  // ---- 第四轮完善（2026-12-22「继续完善」）：自定义条目置顶 + custom_records 落库归一 ----
  const dailyRecSrc = fs.readFileSync(`${ROOT}/app/server/node/routes/daily-record.js`, 'utf-8');
  check('自定义条目置顶：记录列表和快捷菜单保留自建项优先顺序',
    has('list', 'return [...custom, ...builtIn]')
    && src.view.indexOf('v-for="t in customQuickTypes"') > -1
    && src.view.indexOf('v-for="t in customQuickTypes"') < src.view.indexOf('v-for="t in visibleQuickTypes"'));
  check('记录页：合并保存自定义取值时读不到当天旧值就中止（整列覆盖写，不能拿空对象抹掉当天其它自定义项）',
    has('view', 'Promise<Record<string, string | number> | null>')
    && has('view', "if (res && res.code === 1001 && /不存在/.test(String(res.message || ''))) return {}")
    && count('view', /if \(map === null\) \{ message\.warning\(/g) >= 2);
  check('自定义记录保存/清除：当天记录加载中或失败时拒绝合并写；非法日期报错不静默落到今天',
    has('view', 'if (recordsLoading.value || recordsError.value) return null')
    && has('view', 'function customFormDateOrWarn(): string | null')
    && has('view', "message.error('日期无效，请重新选择日期')")
    && count('view', /const date = customFormDateOrWarn\(\)/g) >= 2);
  check('daily-record：custom_records 落库前走 sanitizeCustomRecords（POST 更新 / POST 插入 / PUT 三处全接，不再原样入库）',
    /function sanitizeCustomRecords\(raw\)/.test(dailyRecSrc)
    && /const CUSTOM_RECORDS_MAX_KEYS = 60/.test(dailyRecSrc)
    && (dailyRecSrc.match(/field === 'custom_records' \? sanitizeCustomRecords\(req\.body\[field\]\)/g) || []).length === 2
    && /sanitizeCustomRecords\(req\.body\.custom_records\),/.test(dailyRecSrc)
    && !/req\.body\.custom_records \|\| null/.test(dailyRecSrc));

  // ============ 自定义症状（2026-12-25 用户需求）============
  // 【背景】用户提出「记录里面症状增加自定义症状添加」：在症状多选弹窗里可以自己添加
  // 标签（如：孕吐、腰酸），保存到 NAS 的 app_config（custom_symptoms），两台设备共用；
  // 取值仍走 daily_record.symptoms（字符串数组），删除自定义症状只从可选列表移除、不动历史记录。
  // 两个弹窗（记录页快捷症状弹窗 + 添加/编辑记录大弹窗）统一用 SymptomPicker，避免两份 UI 长歪。
  out.push('');
  out.push('【自定义症状（症状多选里自己添加标签）】');
  {
    const symptomUtil = fs.readFileSync(`${ROOT}/frontend/src/utils/custom-symptom.ts`, 'utf-8');
    const symptomApi = fs.readFileSync(`${ROOT}/frontend/src/api/custom-record.ts`, 'utf-8');
    const symptomRoute = fs.readFileSync(`${ROOT}/app/server/node/routes/custom-record.js`, 'utf-8');
    const symptomPicker = fs.readFileSync(`${ROOT}/frontend/src/components/record/SymptomPicker.vue`, 'utf-8');
    check('自定义症状：前端真源 utils/custom-symptom.ts 导出清单/合并/加载/新增/删除',
      /export const customSymptoms = ref/.test(symptomUtil)
      && /export const allSymptomOptions = computed/.test(symptomUtil)
      && /export function loadCustomSymptoms/.test(symptomUtil)
      && /export async function addCustomSymptom/.test(symptomUtil)
      && /export async function removeCustomSymptom/.test(symptomUtil)
      && /export function isCustomSymptom/.test(symptomUtil)
      && /CUSTOM_SYMPTOM_MAX = 30/.test(symptomUtil) && /CUSTOM_SYMPTOM_LEN_MAX = 16/.test(symptomUtil));
    check('自定义症状：前端本地先拦空名/超长/斜杠/控制符/重名内置/重名自定义/超上限（不白跑接口）',
      symptomUtil.includes("「${name}」已经是内置症状，直接点选就行")
      && symptomUtil.includes("已经有同名症状「${name}」了")
      && symptomUtil.includes('自定义症状最多 ${CUSTOM_SYMPTOM_MAX} 个')
      && symptomUtil.includes("if (/[\\/\\\\]/.test(name))")
      && symptomUtil.includes('BAD_CHAR_RE.test(name)'));
    check('自定义症状：API 走 /custom-symptoms 三个动作（list/create/remove，删除用 encodeApiPathSegment）',
      /export const customSymptomApi = \{/.test(symptomApi)
      && /list: \(\) => client\.get\('\/custom-symptoms'\)/.test(symptomApi)
      && /create: \(name: string\) => client\.post\('\/custom-symptoms', \{ name \}\)/.test(symptomApi)
      && /const seg = encodeApiPathSegment\(name\)/.test(symptomApi)
      && /client\.delete\(`\/custom-symptoms\/\$\{seg\}`\)/.test(symptomApi)
      && /customSymptomApi\.list\(\)/.test(symptomUtil) && /customSymptomApi\.create\(/.test(symptomUtil)
      && /customSymptomApi\.remove\(/.test(symptomUtil));
    check('自定义症状：后端 GET/POST/DELETE /custom-symptoms 存 app_config（custom_symptoms），写操作走 serialize，重名/上限/校验齐全',
      /router\.get\('\/custom-symptoms'/.test(symptomRoute)
      && /router\.post\('\/custom-symptoms'/.test(symptomRoute)
      && /router\.delete\('\/custom-symptoms\/:name'/.test(symptomRoute)
      && /CONFIG_KEY_SYMPTOMS = 'custom_symptoms'/.test(symptomRoute)
      && /list\.length >= MAX_SYMPTOMS/.test(symptomRoute)
      && /sameName\(s, v\.value\.name\)/.test(symptomRoute)
      && /validateSymptomPayload\(req\.body\)/.test(symptomRoute)
      && /normalizeStoredSymptoms\(parsed\)/.test(symptomRoute)
      && (symptomRoute.match(/serialize\(/g) || []).length >= 3
      && /'custom_symptoms'/.test(symptomRoute) && /app_config/.test(symptomRoute));
    check('自定义症状：共享 SymptomPicker 分「我的自定义症状 / 常见症状」两组（自定义置顶、已选旧值补回、组内计数）',
      /from '@\/utils\/custom-symptom'/.test(symptomPicker)
      && /import \{ SYMPTOM_OPTIONS \} from '@\/utils\/format'/.test(symptomPicker)
      && symptomPicker.includes('customOptions')
      && symptomPicker.includes('optionGroups')
      && symptomPicker.includes("title: '我的自定义症状'")
      && symptomPicker.includes("title: '常见症状'")
      && symptomPicker.includes('isLegacy(s)')
      && symptomPicker.includes('isDeletableCustom(s)')
      && symptomPicker.includes('v-model="draft"')
      && symptomPicker.includes('@submit.prevent="onAdd"')
      && symptomPicker.includes('addCustomSymptom(raw)')
      && symptomPicker.includes('removeCustomSymptom(target)')
      && symptomPicker.includes('loadCustomSymptoms(true)')
      && symptomPicker.includes('symptom-chip-x'));
    check('自定义症状：输入栏 16 字计数（Unicode 码点）/ 超长禁用 / 30 个上限禁用，添加与删除都有状态反馈',
      symptomPicker.includes('draftLen = computed')
      && symptomPicker.includes('CUSTOM_SYMPTOM_LEN_MAX * 2')
      && symptomPicker.includes('tooLong')
      && symptomPicker.includes('atLimit')
      && symptomPicker.includes('symptom-add-count')
      && symptomPicker.includes('noticeText')
      && symptomPicker.includes('已添加并自动选中')
      && symptomPicker.includes('当前记录里已选中的它仍保留')
      && symptomPicker.includes('watch(draft'));
    check('自定义症状：每次弹窗重新打开都强制刷新清单（props.active 变化 + 关闭时清残留输入/确认框）',
      symptomPicker.includes('active?: boolean')
      && /watch\(\(\) => props\.active/.test(symptomPicker)
      && symptomPicker.includes('if (props.active) loadCustomSymptoms(true)'));
    check('自定义症状：记录页快捷症状弹窗 & 添加/编辑记录大弹窗都用同一个 SymptomPicker，旧清单变量已清掉',
      has('view', '<SymptomPicker v-model="symptomForm.items" :active="showSymptomModal" />')
      && has('dialog', "<SymptomPicker v-model=\"formData.symptoms\" :active=\"show && selectedType === 'symptoms'\" />")
      && !has('view', 'function toggleSymptomItem')
      && !has('dialog', 'function toggleSymptom(')
      && !has('dialog', 'const symptomOptions'));
    check('自定义症状：从「＋」快捷入口补记症状时预填当天已有症状（含自定义，不把原有症状覆盖没）',
      has('view', "if (type === 'symptoms')")
      && has('view', 'symptomForm.value.items = prev')
      && has('view', 'currentRecords.value[0].symptoms'));
    check('自定义症状：快捷弹窗有「清空本项」（仅当天已保存症状时显示，清空不动自定义清单/其它记录项）',
      has('view', 'const symptomHasSaved = computed')
      && has('view', '<n-button v-if="symptomHasSaved" quaternary size="small"')
      && has('view', 'async function clearSymptom()')
      && has('view', "symptoms: '[]'")
      && has('view', "if (symptomForm.value.date !== selectedDate.value) return false"));
  }

  // ---- 第五轮（2026-12-23 用户反馈 1~4）：体重单位 / HCG 自动孕周 / 添加记录项入口 / 产检检查结果 ----
  const addDlgSrc = fs.readFileSync(`${ROOT}/frontend/src/components/record/AddRecordDialog.vue`, 'utf-8');
  const weightUtilSrc = fs.readFileSync(`${ROOT}/frontend/src/utils/weight-unit.ts`, 'utf-8');
  const checkupViewSrc = fs.readFileSync(`${ROOT}/frontend/src/views/CheckupScheduleView.vue`, 'utf-8');
  const checkupSrvSrc = fs.readFileSync(`${ROOT}/app/server/node/routes/checkup.js`, 'utf-8');
  const checkupApiSrc = fs.readFileSync(`${ROOT}/frontend/src/api/checkup.ts`, 'utf-8');
  const dashboardSrc = fs.readFileSync(`${ROOT}/frontend/src/views/DashboardView.vue`, 'utf-8');
  check('体重单位可切换（kg / 斤）：库里仍存 kg，录入 / 列表 / 今日预览 / 统计 / 首页全部按偏好换算',
    /pj-weight-unit/.test(weightUtilSrc) && /export function weightToKg/.test(weightUtilSrc)
    && /export function weightDisplay/.test(weightUtilSrc) && /export function formatWeightDisplay/.test(weightUtilSrc)
    && /1 kg = 2 斤/.test(weightUtilSrc) && /addEventListener\('storage'/.test(weightUtilSrc)
    && has('view', "from '@/utils/weight-unit'") && has('view', 'class="qf-unit-switch"')
    && has('view', 'changeWeightUnit(u.value)') && has('view', 'const kg = weightToKg(weightForm.value.value)')
    && has('view', 'weight: kg,') && has('dayForm', 'weightUnit: weightUnit.value')
    && has('dayForm', 'precision: recordPrecision.value') && has('dayRows', 'formatWeightDisplay(r.weight, unit, p)')
    && addDlgSrc.includes("from '@/utils/weight-unit'") && addDlgSrc.includes('class="weight-unit-switch"')
    && addDlgSrc.includes('changeWeightUnit(u.value)') && addDlgSrc.includes('const kg = weightToKg(formData.value.weight)')
    && addDlgSrc.includes('data.weight = kg')
    && has('list', "from '@/utils/weight-unit'") && has('list', 'formatWeightDisplay(r.weight, weightUnit.value, recordPrecision.value)')
    && has('panel', ':unit="weightUnitLabel"') && has('panel', 'weightChartValues') && has('panel', 'weightTableData')
    && dashboardSrc.includes("from '@/utils/weight-unit'") && dashboardSrc.includes('weightDisplay(r.weight, weightUnit.value, recordPrecision.value)')
    && dashboardSrc.includes('weightUnitLabel.value')
    && !dashboardSrc.includes("value: r.weight, unit: 'kg', label: '体重'")
    && !dashboardSrc.includes("name: '妈妈(kg)'"));
  check('HCG 孕周自动计算：按记录日期 + 档案末次月经/预产期自动填入，可手动改并一键按日期重算',
    /export function gestationalAgeForPregnancyOn/.test(fs.readFileSync(`${ROOT}/frontend/src/utils/gestational.ts`, 'utf-8'))
    && has('view', 'gestationalAgeForPregnancyOn')
    && has('view', 'autoFillHcgWeeks(true)') && has('view', 'onHcgWeeksInput')
    && has('view', 'hcgAutoAge.valid') && has('view', 'hcgAutoNote') && has('view', '按日期自动计算')
    && addDlgSrc.includes('gestationalAgeForPregnancyOn') && addDlgSrc.includes('autoHcgAge.valid')
    && addDlgSrc.includes('applyAutoHcgWeeks(true)') && addDlgSrc.includes('onHcgWeeksInput')
    && addDlgSrc.includes(':value="formData.hcgWeeks"') && addDlgSrc.includes('hcgAutoNote')
    && addDlgSrc.includes("if (props.editRecord && selectedType.value === 'hcg' && formData.value.hcgWeeks != null) hcgWeeksTouched.value = true")
    && addDlgSrc.includes('formData.value.hcgWeeks = null')
    && has('view', 'hcgForm.value.weeks = null'));
  check('记录项添加入口：快捷菜单 / 管理栏 / 统计页 / 弹窗标题统一为「添加记录项」，弹窗说明打开即添加、关闭即隐藏',
    has('view', 'class="type-menu-item type-menu-add"') && has('view', '>＋ 添加记录项</button>')
    && has('panel', '>＋ 添加记录项</button>') && has('visDialog', 'title="添加记录项"')
    && has('visDialog', '想加哪个就打开哪个') && has('visDialog', '已记录的数据不会删除'));
  check('产检检查结果：前后端有 GET/PUT /checkups/:id/result（文字 + 数值项），视图有填写/查看结果弹窗与读失败禁存',
    /router\.get\('\/checkups\/:id\/result'/.test(checkupSrvSrc)
    && /router\.put\('\/checkups\/:id\/result'/.test(checkupSrvSrc)
    && /function _sanitizeResultLabs/.test(checkupSrvSrc)
    && /function _labScopeKey/.test(checkupSrvSrc) && /RESULT_SUFFIX/.test(checkupSrvSrc)
    && /function _composeResultNotes/.test(checkupSrvSrc)
    && /const checkupIdentity = require\('\.\.\/services\/checkup-identity'\)/.test(checkupSrvSrc)
    && /getResult:/.test(checkupApiSrc) && /saveResult:/.test(checkupApiSrc)
    && checkupViewSrc.includes('class="checkup-result-section"') && checkupViewSrc.includes('openResultDialog(item)')
    && checkupViewSrc.includes('saveCheckupResult') && checkupViewSrc.includes(':disabled="resultLoading || !!resultLoadError"')
    && checkupViewSrc.includes('if (resultLoading.value || resultLoadError.value)') && checkupViewSrc.includes('hasResultOf(item)'));
  check('产检检查结果：列表摘要一次批量取回（刷新后卡片仍显示查看/修改+摘要）；自定义备注不被覆盖、删除时清理数值项',
    /router\.get\('\/checkups\/results'/.test(checkupSrvSrc)
    && /listResults:/.test(checkupApiSrc) && checkupViewSrc.includes('checkupApi.listResults(pid)')
    && checkupViewSrc.includes('labs_count')
    && /DELETE FROM lab_result WHERE checkup_id = \?', \[_labScopeKey\(existing\.pregnancy_id, req\.params\.id\)\]/.test(checkupSrvSrc)
    && /DELETE FROM lab_result WHERE checkup_id = \?', \[_labScopeKey\(existing\.pregnancy_id, tagId\)\]/.test(checkupSrvSrc));
  check('产检检查结果：日期走共享严格校验（拦截 2026-02-30 溢位）；数值行用稳定 key（删中间行焦点不错位）',
    checkupViewSrc.includes("import { isValidDateStr } from '@/utils/format'")
    && checkupViewSrc.includes('!date || !isValidDateStr(date)')
    && !checkupViewSrc.includes('!dayjs(date).isValid()')
    && checkupViewSrc.includes('const resultLabKeys = useStableKeys(0)')
    && checkupViewSrc.includes(':key="resultLabKeys.keyList[idx]"')
    && checkupViewSrc.includes('resultLabKeys.push()') && checkupViewSrc.includes('resultLabKeys.removeAt(idx)')
    && checkupViewSrc.includes('resultLabKeys.reset(resultForm.value.labs.length)'));

// ---- 日记 / 记录插图：上传前自动压缩（2026-12-24，用户反馈「为啥限制图片大小」） ----
  const compressSrc = fs.readFileSync(`${ROOT}/frontend/src/utils/image-compress.ts`, 'utf-8');
  const diarySrc = fs.readFileSync(`${ROOT}/frontend/src/views/DiaryView.vue`, 'utf-8');
  const dailyRecordSrvSrc = fs.readFileSync(`${ROOT}/app/server/node/routes/daily-record.js`, 'utf-8');
  const chunkedSrvSrc = fs.readFileSync(`${ROOT}/app/server/node/services/chunked-upload.js`, 'utf-8');
  check('日记 / 记录插图上传前自动压缩：>5MB 缩放重编码为 JPEG（≤5MB 原样不重编码），两处入口都接入且不再硬拦 5MB',
    compressSrc.includes('DIARY_IMAGE_MAX_BYTES = 5 * 1024 * 1024')
    && compressSrc.includes('DIARY_IMAGE_MAX_INPUT_BYTES = 200 * 1024 * 1024')
    && compressSrc.includes('DIARY_IMAGE_DECODE_TIMEOUT_MS = 120000')
    && compressSrc.includes('export function fitImageDimensions')
    && compressSrc.includes('export async function prepareDiaryImage')
    && compressSrc.includes("canvasToJpegBlob(canvas, quality)")
    && compressSrc.includes('if (originalSize <= maxBytes)')
    && compressSrc.includes('if (originalSize > maxInputBytes)')
    && compressSrc.includes('canvas.width = 0')
    && addDlgSrc.includes("from '@/utils/image-compress'") && addDlgSrc.includes('prepareDiaryImage(file)')
    && addDlgSrc.includes('prepared.file, prepared.file.name')
    && addDlgSrc.includes("prepared.compressed ? '图片已自动压缩并插入' : '图片已插入'")
    && addDlgSrc.includes('loadingMsg.destroy()') && !addDlgSrc.includes('图片大小不能超过 5MB')
    && !addDlgSrc.includes('file.size > 5 * 1024 * 1024')
    && diarySrc.includes("from '@/utils/image-compress'") && diarySrc.includes('prepareDiaryImage(file)')
    && diarySrc.includes('prepared.file, prepared.file.name')
    && diarySrc.includes("prepared.compressed ? '图片已自动压缩并插入' : '图片已插入'")
    && !diarySrc.includes('图片大小不能超过 5MB') && !diarySrc.includes('file.size > 5 * 1024 * 1024')
    && dailyRecordSrvSrc.includes('maxBytes: 5 * 1024 * 1024')
    && chunkedSrvSrc.includes('diary_image: 5 * 1024 * 1024'));
  check('记录大弹窗插图上传加并发保护：上传中禁用图片/保存按钮、忽略重复选择，弹窗关了不往编辑器硬插',
    addDlgSrc.includes('const imageUploading = ref(false)')
    && addDlgSrc.includes('if (imageUploading.value) {')
    && addDlgSrc.includes("if (!props.show) {")
    && addDlgSrc.includes(':disabled="imageUploading"')
    && /if \(imageUploading\.value\) \{\s*message\.warning\('图片还在上传，请稍候再保存'\)/.test(addDlgSrc)
    && addDlgSrc.includes('imageUploading.value = false'));

// ---- 运行时：把 utils/custom-record.ts 打成 CJS，起一个 node 子进程真跑一遍 ----
  // （parse/value/format 是纯函数；load/create/update/delete 用假 API 验证响应式列表的增删改与错误分支。
  //   子进程是因为断言里要 await，而本脚本结尾是同步 process.exit，微任务排不到。）
  let crPack = null, crErr = '';
  try {
    const os = require('os');
    const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
    const built = esbuild.buildSync({
      entryPoints: [`${ROOT}/frontend/src/utils/custom-record.ts`],
      bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
      external: ['vue', '@/api/custom-record'],
    });
    crPack = built.outputFiles[0].text;
  } catch (e) { crErr = e.message; }
  check('custom-record.ts 能用 esbuild 打成 CJS 在 node 里执行（运行时断言的前提，假 API 替身）', !!crPack, crErr);
  if (crPack) {
    const harnessSrc = [
      "const Module = require('module');",
      "const origLoad = Module._load;",
      "Module._load = function (request) { if (request === 'vue') return { ref: (v) => ({ value: v }), computed: (fn) => ({ get value() { return fn() } }) }; if (request === '@/api/custom-record') return { customRecordApi: { list: (...a) => global.__CR_API_STUB__.list(...a), create: (...a) => global.__CR_API_STUB__.create(...a), update: (...a) => global.__CR_API_STUB__.update(...a), remove: (...a) => global.__CR_API_STUB__.remove(...a) } }; return origLoad.apply(this, arguments); };",
      "const m = require(process.argv[2]);",
      "const results = [];",
      "const ck = (name, cond, extra) => results.push({ name, ok: !!cond, extra: extra || '' });",
      "(async () => {",
      "  const stub = global.__CR_API_STUB__ = {",
      "    list: async () => ({ code: 0, data: { items: [] } }),",
      "    create: async () => ({ code: 1001, message: 'x' }),",
      "    update: async () => ({ code: 1001, message: 'x' }),",
      "    remove: async () => ({ code: 1001, message: 'x' }),",
      "  };",
      "  ck('parseCustomRecords：null / 空串 / 坏 JSON / 数组 一律当空（不崩）',",
      "    Object.keys(m.parseCustomRecords(null)).length === 0 && Object.keys(m.parseCustomRecords('')).length === 0",
      "    && Object.keys(m.parseCustomRecords('{bad')).length === 0 && Object.keys(m.parseCustomRecords('[1,2]')).length === 0);",
      "  const parsed = m.parseCustomRecords(JSON.stringify({ cr_a: 0, cr_b: 12.5, cr_c: 'hello', cr_d: '', cr_e: '   ', cr_f: null, cr_g: true }));",
      "  ck('parseCustomRecords：保留 0 与有限数值 / 非空字符串，丢掉空串 / null / 布尔',",
      "    parsed.cr_a === 0 && parsed.cr_b === 12.5 && parsed.cr_c === 'hello'",
      "    && !('cr_d' in parsed) && !('cr_e' in parsed) && !('cr_f' in parsed) && !('cr_g' in parsed));",
      "  const rec = { custom_records: JSON.stringify({ cr_a: 0, cr_b: 5 }) };",
      "  ck('customRecordValue：0 算有值（不能被 !! 判成没记）、没有 / 坏 JSON 返回 undefined',",
      "    m.customRecordValue(rec, 'cr_a') === 0 && m.customRecordValue(rec, 'cr_b') === 5",
      "    && m.customRecordValue(rec, 'cr_x') === undefined && m.customRecordValue(null, 'cr_a') === undefined",
      "    && m.customRecordValue({ custom_records: 'not-json' }, 'cr_a') === undefined);",
      "  const numType = { id: 'cr_n', name: '喝水', kind: 'number', unit: 'ml', options: [], icon: '💧', color: '#000' };",
      "  const txtType = { id: 'cr_t', name: '故事', kind: 'text', unit: '', options: [], icon: '📝', color: '#000' };",
      "  ck('formatCustomRecordValue：数值带单位 / 无单位不带空格 / 文本原样 / 空值空串 / 超长截断',",
      "    m.formatCustomRecordValue(numType, 1500) === '1500 ml'",
      "    && m.formatCustomRecordValue({ ...numType, unit: '' }, 1500) === '1500'",
      "    && m.formatCustomRecordValue(txtType, '小红帽') === '小红帽'",
      "    && m.formatCustomRecordValue(numType, undefined) === ''",
      "    && m.formatCustomRecordValue(txtType, '一二三四五六七八九十', 5) === '一二三四五…');",
      "  stub.list = async () => ({ code: 0, data: { items: [",
      "    { id: 'cr_1', name: '喝水打卡', kind: 'number', unit: 'ml', icon: '💧', color: '#0ea5e9' },",
      "    { id: 'cr_bad', kind: 'text' },",
      "    { id: 'cr_2', name: '胎教方式', kind: 'banana' },",
      "  ] } });",
      "  await m.loadCustomRecordTypes();",
      "  ck('loadCustomRecordTypes：归一化返回（无 name 的脏项丢掉 / 坏 kind 退 text / 图标颜色补齐）',",
      "    m.customRecordTypes.value.length === 2 && m.customRecordTypeById('cr_1').name === '喝水打卡'",
      "    && m.customRecordTypeById('cr_2').kind === 'text' && !!m.customRecordTypeById('cr_2').icon",
      "    && m.customRecordTypesLoaded.value === true);",
      "  ck('isCustomRecordTypeId / customRecordTypeById 只认已定义 id',",
      "    m.isCustomRecordTypeId('cr_1') === true && m.isCustomRecordTypeId('weight') === false);",
      "  stub.create = async () => ({ code: 0, data: { id: 'cr_3', name: '胎教故事', kind: 'text', icon: '📝', color: '#8b5cf6' } });",
      "  const cRes = await m.createCustomRecordType({ name: '胎教故事', kind: 'text' });",
      "  ck('createCustomRecordType：成功后追加进响应式列表',",
      "    cRes.ok === true && m.customRecordTypes.value.length === 3 && m.isCustomRecordTypeId('cr_3'));",
      "  stub.create = async () => ({ code: 1001, message: '已经有同名的记录项了' });",
      "  const cBad = await m.createCustomRecordType({ name: '胎教故事', kind: 'text' });",
      "  ck('createCustomRecordType：后端拒绝时 ok=false 且带回原因、列表不变',",
      "    cBad.ok === false && cBad.message === '已经有同名的记录项了' && m.customRecordTypes.value.length === 3);",
      "  stub.update = async () => ({ code: 0, data: { id: 'cr_2', name: '胎教方式（改）', kind: 'text', icon: '🎯', color: '#0ea5e9' } });",
      "  const uRes = await m.updateCustomRecordType('cr_2', { name: '胎教方式（改）', kind: 'text' });",
      "  ck('updateCustomRecordType：成功后按 id 原地替换（改名生效、不重复追加）',",
      "    uRes.ok === true && m.customRecordTypes.value.length === 3 && m.customRecordTypeById('cr_2').name === '胎教方式（改）');",
      "  stub.remove = async () => ({ code: 0, data: { id: 'cr_3' } });",
      "  const dRes = await m.deleteCustomRecordType('cr_3');",
      "  ck('deleteCustomRecordType：成功后从列表移除',",
      "    dRes.ok === true && m.customRecordTypes.value.length === 2 && !m.isCustomRecordTypeId('cr_3'));",
      "  stub.list = async () => { throw new Error('网络挂了'); };",
      "  await m.loadCustomRecordTypes(true);",
      "  ck('loadCustomRecordTypes 失败（网络异常）保持现有列表、不抛异常', m.customRecordTypes.value.length === 2);",
      "  console.log('__CR_RESULTS__' + JSON.stringify(results));",
      "})().catch((e) => { console.log('__CR_RESULTS__' + JSON.stringify([{ name: 'custom-record.ts 运行时断言执行完成', ok: false, extra: String(e && e.message || e) }])); });",
    ].join('\n');
    const os2 = require('os');
    const bundlePath = path.join(os2.tmpdir(), 'pj-custom-record-bundle.cjs');
    const harnessPath = path.join(os2.tmpdir(), 'pj-custom-record-harness.cjs');
    fs.writeFileSync(bundlePath, crPack);
    fs.writeFileSync(harnessPath, harnessSrc);
    let crResults = [];
    try {
      const outp = require('child_process').execFileSync(process.execPath, [harnessPath, bundlePath], { encoding: 'utf8', timeout: 60000 });
      const line = outp.split('\n').find((l) => l.startsWith('__CR_RESULTS__'));
      crResults = line ? JSON.parse(line.slice('__CR_RESULTS__'.length)) : [{ name: 'custom-record.ts 运行时断言输出可解析', ok: false, extra: outp.slice(0, 200) }];
    } catch (e) {
      crResults = [{ name: 'custom-record.ts 运行时断言子进程正常退出', ok: false, extra: e.message }];
    }
    for (const r of crResults) check(r.name, r.ok, r.extra);
  }

  // ---- 运行时：把 utils/custom-symptom.ts 打成 CJS，用假 API 真跑一遍 ----
  // （合并内置+自定义 / 脏数据归一 / 重名与超长拦截 / 新增成功 / 后端拒绝 / 删除 / 网络异常保留原清单）
  let csPack = null, csErr = '';
  try {
    const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
    const built = esbuild.buildSync({
      entryPoints: [`${ROOT}/frontend/src/utils/custom-symptom.ts`],
      bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent',
      external: ['vue', '@/api/custom-record'],
    });
    csPack = built.outputFiles[0].text;
  } catch (e) { csErr = e.message; }
  check('custom-symptom.ts 能用 esbuild 打成 CJS 在 node 里执行（运行时断言的前提，假 API 替身）', !!csPack, csErr);
  if (csPack) {
    const csHarnessSrc = [
      "const Module = require('module');",
      "const origLoad = Module._load;",
      "Module._load = function (request) {",
      "  if (request === 'vue') return { ref: (v) => ({ value: v }), computed: (fn) => ({ get value() { return fn() } }) };",
      "  if (request === '@/api/custom-record') return { customSymptomApi: {",
      "    list: (...a) => global.__CS_API__.list(...a),",
      "    create: (...a) => global.__CS_API__.create(...a),",
      "    remove: (...a) => global.__CS_API__.remove(...a),",
      "  } };",
      "  return origLoad.apply(this, arguments);",
      "};",
      "const m = require(process.argv[2]);",
      "const results = [];",
      "const ck = (name, cond, extra) => results.push({ name, ok: !!cond, extra: extra || '' });",
      "const stub = global.__CS_API__ = { listCalls: 0, createCalls: [], removeCalls: [] };",
      "stub.list = async () => { stub.listCalls++; return { code: 0, data: { items: [' 孕吐 ', '孕吐', 123, '', 'a/b', null, '腰酸', 'YunTie', 'yuntie', '胸胀'] } }; };",
      "stub.create = async () => ({ code: 1001, message: '不应调用' });",
      "stub.remove = async () => ({ code: 1001, message: '不应调用' });",
      "(async () => {",
      "  await m.loadCustomSymptoms();",
      "  ck('loadCustomSymptoms：脏项归一（trim/去重忽略大小写/丢非字符串与空值/丢带斜杠）',",
      "    JSON.stringify(m.customSymptoms.value) === JSON.stringify(['孕吐', '腰酸', 'YunTie', '胸胀']), JSON.stringify(m.customSymptoms.value));",
      "  ck('allSymptomOptions：内置 + 自定义合并去重，自定义可识别、内置不算自定义',",
      "    m.allSymptomOptions.value.includes('恶心') && m.allSymptomOptions.value.includes('孕吐')",
      "    && m.allSymptomOptions.value.filter((x) => x === '孕吐').length === 1",
      "    && m.allSymptomOptions.value.length === 20 + 4",
      "    && m.isCustomSymptom('孕吐') === true && m.isCustomSymptom('恶心') === false);",
      "  const calls0 = stub.createCalls.length;",
      "  const rEmpty = await m.addCustomSymptom('  ');",
      "  const rBuiltin = await m.addCustomSymptom('恶心');",
      "  const rDup = await m.addCustomSymptom(' 孕吐 ');",
      "  const rLong = await m.addCustomSymptom('😀'.repeat(17));",
      "  const rSlash = await m.addCustomSymptom('腰/酸');",
      "  const rCtrl = await m.addCustomSymptom('腰\\u0000酸');",
      "  ck('addCustomSymptom：空名/重名内置/重名自定义/超 16 码点/斜杠/控制符都在前端拦下（不调接口、清单不变）',",
      "    !rEmpty.ok && !rBuiltin.ok && /内置症状/.test(rBuiltin.message) && !rDup.ok && /同名/.test(rDup.message)",
      "    && !rLong.ok && /最多 16/.test(rLong.message) && !rSlash.ok && /斜杠/.test(rSlash.message)",
      "    && !rCtrl.ok && stub.createCalls.length === calls0 && m.customSymptoms.value.length === 4);",
      "  stub.create = async (name) => { stub.createCalls.push(name); return { code: 0, data: { name } }; };",
      "  const rOk = await m.addCustomSymptom(' 腿麻 ');",
      "  ck('addCustomSymptom：成功后按 trim 后名字追加进响应式清单，并传给后端',",
      "    rOk.ok === true && rOk.name === '腿麻' && stub.createCalls.join(',') === '腿麻'",
      "    && m.customSymptoms.value.includes('腿麻') && m.allSymptomOptions.value.includes('腿麻'));",
      "  stub.create = async () => ({ code: 1001, message: '已经有同名症状「手麻」了' });",
      "  const rReject = await m.addCustomSymptom('手麻');",
      "  ck('addCustomSymptom：后端拒绝时 ok=false 带回原因、清单不追加',",
      "    rReject.ok === false && rReject.message === '已经有同名症状「手麻」了'",
      "    && !m.customSymptoms.value.includes('手麻') && m.customSymptoms.value.length === 5);",
      "  stub.create = async () => { throw new Error('网络挂了'); };",
      "  const rNet = await m.addCustomSymptom('手麻');",
      "  ck('addCustomSymptom：网络异常返回 ok=false 文案，不抛异常',",
      "    rNet.ok === false && /网络挂了/.test(rNet.message || '') && m.customSymptoms.value.length === 5);",
      "  stub.remove = async (name) => { stub.removeCalls.push(name); return { code: 0, data: { name } }; };",
      "  const rDel = await m.removeCustomSymptom(' 腰酸 ');",
      "  ck('removeCustomSymptom：成功后从清单与合并选项里移除（历史记录里的值不归这里管）',",
      "    rDel.ok === true && stub.removeCalls.join(',') === '腰酸'",
      "    && !m.customSymptoms.value.includes('腰酸') && !m.allSymptomOptions.value.includes('腰酸'));",
      "  stub.remove = async () => ({ code: 1001, message: '自定义症状不存在' });",
      "  const rDelBad = await m.removeCustomSymptom('不存在');",
      "  ck('removeCustomSymptom：后端拒绝时 ok=false 带回原因、清单不变',",
      "    rDelBad.ok === false && rDelBad.message === '自定义症状不存在' && m.customSymptoms.value.length === 4);",
      "  const keep = [...m.customSymptoms.value];",
      "  m.customSymptoms.value = Array.from({ length: 30 }, (_, i) => '自定义症状' + i);",
      "  const callsBeforeMax = stub.createCalls.length;",
      "  const rMax = await m.addCustomSymptom('超上限新症状');",
      "  ck('超上限保护：清单满 30 个后前端直接拒绝新增（不调接口）',",
      "    rMax.ok === false && /最多 30/.test(rMax.message || '') && stub.createCalls.length === callsBeforeMax);",
      "  m.customSymptoms.value = keep;",
      "  const lc = stub.listCalls;",
      "  await m.loadCustomSymptoms();",
      "  ck('loadCustomSymptoms 幂等：已加载过不重复请求', stub.listCalls === lc);",
      "  stub.list = async () => { stub.listCalls++; throw new Error('列表接口挂了'); };",
      "  await m.loadCustomSymptoms(true);",
      "  ck('loadCustomSymptoms 失败（网络异常）保留原清单、记录错误且不抛异常',",
      "    m.customSymptoms.value.length === 4 && /列表接口挂了/.test(m.customSymptomsError.value));",
      "  console.log('__CS_RESULTS__' + JSON.stringify(results));",
      "})().catch((e) => { console.log('__CS_RESULTS__' + JSON.stringify([{ name: 'custom-symptom.ts 运行时断言执行完成', ok: false, extra: String(e && e.message || e) }])); });",
    ].join('\n');
    const os3 = require('os');
    const csBundlePath = path.join(os3.tmpdir(), 'pj-custom-symptom-bundle.cjs');
    const csHarnessPath = path.join(os3.tmpdir(), 'pj-custom-symptom-harness.cjs');
    fs.writeFileSync(csBundlePath, csPack);
    fs.writeFileSync(csHarnessPath, csHarnessSrc);
    let csResults = [];
    try {
      const outp = require('child_process').execFileSync(process.execPath, [csHarnessPath, csBundlePath], { encoding: 'utf8', timeout: 60000 });
      const line = outp.split('\n').find((l) => l.startsWith('__CS_RESULTS__'));
      csResults = line ? JSON.parse(line.slice('__CS_RESULTS__'.length)) : [{ name: 'custom-symptom.ts 运行时断言输出可解析', ok: false, extra: outp.slice(0, 200) }];
    } catch (e) {
      csResults = [{ name: 'custom-symptom.ts 运行时断言子进程正常退出', ok: false, extra: e.message }];
    }
    for (const r of csResults) check(r.name, r.ok, r.extra);
  }

  // ---- 运行时：体重单位换算 + HCG 自动孕周（纯函数，用 esbuild 打 CJS 子进程真跑） ----
  let hPack = null, hErr = '';
  try {
    const esbuild = require(path.join(ROOT, 'frontend', 'node_modules', 'esbuild'));
    const built = esbuild.buildSync({
      stdin: {
        contents: "export * from './utils/weight-unit';\nexport * from './utils/gestational';\nexport * from './utils/image-compress';",
        resolveDir: path.join(ROOT, 'frontend', 'src'), loader: 'ts',
      },
      bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent', external: ['vue'],
    });
    hPack = built.outputFiles[0].text;
  } catch (e) { hErr = e.message; }
  check('体重单位 / HCG 孕周工具函数能打成 CJS 在 node 里执行（运行时断言的前提）', !!hPack, hErr);
  if (hPack) {
    const harnessSrc = [
      "const Module = require('module');",
      "const origLoad = Module._load;",
      "Module._load = function (request) { if (request === 'vue') return { ref: (v) => ({ value: v }), computed: (fn) => ({ get value() { return fn() } }) }; return origLoad.apply(this, arguments); };",
      "const store = new Map();",
      "global.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };",
      "const m = require(process.argv[2]);",
      "const results = [];",
      "const ck = (name, cond, extra) => results.push({ name, ok: !!cond, extra: extra || '' });",
      "class SimpleFile { constructor(parts, name, opts) { this.parts = parts; this.name = String(name || ''); this.type = (opts && opts.type) || ''; this.size = parts.reduce((n, p) => n + (typeof p === 'string' ? p.length : (p && p.size) || 0), 0); } }",
      "global.File = SimpleFile;",
      "global.window = global;",
      "let mockDecodeFail = false; let mockHang = false; let mockDrawThrow = false;",
      "global.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} };",
      "global.Image = class { constructor() { this.naturalWidth = 4000; this.naturalHeight = 3000; this._src = ''; global.__lastImg = this; } removeAttribute(name) { if (name === 'src') this._src = ''; } set src(v) { this._src = v; if (!v) return; setTimeout(() => { if (mockHang) return; if (mockDecodeFail) { this.onerror && this.onerror(new Error('decode')); } else { this.onload && this.onload(); } }, 0); } };",
      "global.document = { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() { if (mockDrawThrow) throw new Error('draw failed'); } }), toBlob(cb, type, q) { const size = Math.round(this.width * this.height * q * 0.35); setTimeout(() => cb({ size, type }), 0); } }; return c; } };",
      "(async () => {",
      "ck('weight-unit：默认 kg（显示一位小数、格式化带单位；空值/非法值返回 null 不崩）',",
      "  m.weightUnit.value === 'kg' && m.weightDisplay(60.5) === 60.5 && m.formatWeightDisplay(60.5) === '60.5 kg'",
      "  && m.weightDisplay(null) === null && m.formatWeightDisplay(null) === '' && m.weightToKg('abc') === null);",
      "m.setWeightUnit('jin');",
      "ck('weight-unit：切到斤后同一 kg 值换算显示（1kg=2斤）、录入斤回算 kg、偏好落 localStorage',",
      "  m.weightUnit.value === 'jin' && m.weightDisplay(60.5) === 121 && m.weightToKg(121) === 60.5",
      "  && m.formatWeightDisplay(60.5) === '121 斤' && store.get('pj-weight-unit') === 'jin' && m.weightUnitLabel.value === '斤');",
      "m.setWeightUnit('kg');",
      "ck('weight-unit：切回 kg 后恢复原口径', m.weightDisplay(60.5) === 60.5 && m.formatWeightDisplay(60.5) === '60.5 kg');",
      "const pregDue = { due_date: '2027-08-01', last_period_date: '' };",
      "const a1 = m.gestationalAgeForPregnancyOn(pregDue, '2026-12-23');",
      "ck('gestationalAgeForPregnancyOn：按预产期倒推末次月经算孕周（2027-08-01 / 2026-12-23 → 8 周 3 天 / 8.4）',",
      "  a1.valid === true && a1.weeks === 8 && a1.days === 3 && a1.decimal === 8.4 && a1.beforePregnancy === false);",
      "const a2 = m.gestationalAgeForPregnancyOn(pregDue, '2025-01-01');",
      "ck('gestationalAgeForPregnancyOn：早于末次月经 → valid=false 且 beforePregnancy=true（孕前日期不能被填成 0 周）',",
      "  a2.valid === false && a2.beforePregnancy === true);",
      "const pregLmp = { due_date: '', last_period_date: '2026-11-11' };",
      "const a3 = m.gestationalAgeForPregnancyOn(pregLmp, '2026-12-23');",
      "ck('gestationalAgeForPregnancyOn：没有预产期时回退末次月经（2026-11-11 → 2026-12-23 = 6 周 0 天）',",
      "  a3.valid === true && a3.weeks === 6 && a3.days === 0 && a3.decimal === 6);",
      "ck('gestationalAgeForPregnancyOn：没有档案 / 没有日期 → 不报错、valid=false',",
      "  m.gestationalAgeForPregnancyOn(null, '2026-12-23').valid === false && m.gestationalAgeForPregnancyOn(pregDue, '').valid === false);",
      "const a4 = m.gestationalAgeForPregnancyOn(pregDue, '2027-10-01');",
      "ck('gestationalAgeForPregnancyOn：超过 42 周 + 6 天 → valid=false（不自动填离谱孕周）', a4.valid === false);",
      "const fd1 = m.fitImageDimensions(4000, 3000, 2560);",
      "const fd2 = m.fitImageDimensions(1000, 4000, 2560);",
      "const fd3 = m.fitImageDimensions(800, 600, 2560);",
      "ck('image-compress：fitImageDimensions 等比缩放不放大（横图 4000x3000→2560x1920；竖图 1000x4000→640x2560；小图不变）',",
      "  fd1.width === 2560 && fd1.height === 1920 && fd2.width === 640 && fd2.height === 2560 && fd3.width === 800 && fd3.height === 600);",
      "const tiny = { size: 1024, name: 'tiny.jpg', type: 'image/jpeg' };",
      "const r0 = await m.prepareDiaryImage(tiny);",
      "ck('image-compress：<=5MB 的图片原样返回（不压缩、不重编码）', r0.compressed === false && r0.file === tiny && r0.size === 1024);",
      "const r1 = await m.prepareDiaryImage({ size: 6 * 1024 * 1024, name: 'IMG_1234.JPG', type: 'image/jpeg' });",
      "ck('image-compress：6MB 原图自动缩放并重编码为 JPEG（<=5MB、长边 2560、扩展名 .jpg、compressed=true）',",
      "  r1.compressed === true && r1.size <= 5 * 1024 * 1024 && r1.width === 2560 && r1.height === 1920",
      "  && r1.file && r1.file.name === 'IMG_1234.jpg' && r1.file.type === 'image/jpeg');",
      "const r1b = await m.prepareDiaryImage({ size: 60 * 1024 * 1024, name: 'IMG_60MB.JPG', type: 'image/jpeg' });",
      "ck('image-compress：30~200MB 的高像素原图也能自动压缩（60MB 原图 → <=5MB JPEG，不再被 30MB 硬拦）',",
      "  r1b.compressed === true && r1b.size <= 5 * 1024 * 1024 && r1b.width === 2560 && r1b.height === 1920 && r1b.file.name === 'IMG_60MB.jpg');",
      "ck('image-compress：压缩完成后主动释放原图（img.src 清空，避免大图位图内存滞留）', global.__lastImg && global.__lastImg._src === '');",
      "mockDecodeFail = true; let errHeic = ''; try { await m.prepareDiaryImage({ size: 6 * 1024 * 1024, name: 'x.heic', type: 'image/heic' }); } catch (e) { errHeic = String(e && e.message || e); } mockDecodeFail = false;",
      "ck('image-compress：浏览器解不开的 HEIC 大图 → 给可读错误（换图/先用相册压缩），不静默失败', /HEIC/.test(errHeic) && /无法直接压缩/.test(errHeic));",
      "mockHang = true; let errTimeout = ''; try { await m.prepareDiaryImage({ size: 6 * 1024 * 1024, name: 'slow.jpg', type: 'image/jpeg' }, { decodeTimeoutMs: 20 }); } catch (e) { errTimeout = String(e && e.message || e); } mockHang = false;",
      "ck('image-compress：解码超时给可读错误（不会一直卡在加载中）', /读取超时/.test(errTimeout) && /裁剪或压缩/.test(errTimeout));",
      "mockDrawThrow = true; let errDraw = ''; try { await m.prepareDiaryImage({ size: 6 * 1024 * 1024, name: 'weird.jpg', type: 'image/jpeg' }); } catch (e) { errDraw = String(e && e.message || e); } mockDrawThrow = false;",
      "ck('image-compress：画布绘制失败给可读错误（不把浏览器英文异常直接抛给用户）', /尺寸过大或格式异常/.test(errDraw) && !/draw failed/.test(errDraw));",
      "let errHuge = ''; try { await m.prepareDiaryImage({ size: 220 * 1024 * 1024, name: 'huge.jpg', type: 'image/jpeg' }); } catch (e) { errHuge = String(e && e.message || e); }",
      "ck('image-compress：超过 200MB 的原图直接拒绝（不塞进 canvas 解码）', /200MB/.test(errHuge) && /图片太大/.test(errHuge));",
      "console.log('__HELPER_RESULTS__' + JSON.stringify(results));",
      "})().catch((e) => { results.push({ name: '体重单位 / HCG 孕周 / 图片压缩运行时断言未抛异常', ok: false, extra: String(e && e.stack || e) }); console.log('__HELPER_RESULTS__' + JSON.stringify(results)); });",
    ].join('\n');
    const os2 = require('os');
    const bundlePath = path.join(os2.tmpdir(), 'pj-record-helpers-bundle.cjs');
    const harnessPath = path.join(os2.tmpdir(), 'pj-record-helpers-harness.cjs');
    fs.writeFileSync(bundlePath, hPack);
    fs.writeFileSync(harnessPath, harnessSrc);
    let hResults = [];
    try {
      const outp = require('child_process').execFileSync(process.execPath, [harnessPath, bundlePath], { encoding: 'utf8', timeout: 60000 });
      const line = outp.split('\n').find((l) => l.startsWith('__HELPER_RESULTS__'));
      hResults = line ? JSON.parse(line.slice('__HELPER_RESULTS__'.length)) : [{ name: '体重单位 / HCG 孕周运行时断言输出可解析', ok: false, extra: outp.slice(0, 200) }];
    } catch (e) {
      hResults = [{ name: '体重单位 / HCG 孕周运行时断言子进程正常退出', ok: false, extra: e.message }];
    }
    for (const r of hResults) check(r.name, r.ok, r.extra);
  }
}
// =====================================================================
// D. AddRecordDialog 表单提示医学口径（P3-102，2026-12-23 打磨轮）
// ---------------------------------------------------------------------
// 背景：AddRecordDialog 是「添加/编辑记录」的大弹窗，40 个记录类型的
// form-hint 是用户在家自测/自填时唯一看到的「这个数怎么读」口径。旧文案
// 里的问题不是笔误而是口径错：饮水 1500-2000ml 与膳食指南（2022）的
// 孕早期 1500~1700 / 孕中晚期 1700 不符；体温把 36.5-37.2℃ 写死成正常
// 范围；尿酸直接套非孕女性 155-357；血压/血糖/胎动/宫缩 4 个最关键的自测
// 项完全没有提示；羊水指数、宫颈长度、S/D、铁蛋白、维生素D 等缺关键
// 界值或适用孕周。提示写错比不写更糟（假安心）——本段把它们锁死。
//
// 阈值唯一真源：utils/metric-ranges.ts（血压 ≥140/90；血糖管理目标
// 空腹 ＜5.3 / 餐后1h ＜7.8 / 餐后2h ＜6.7；胎心 110~160）；
// 胎动口径：《胎动管理专家共识（2025）》（28 周起、左侧卧位、连续 2h、≥10 次）；
// 饮水口径：《中国居民膳食指南（2022）》（孕早期 1500~1700 ml、孕中晚期 1700 ml）。
// =====================================================================
out.push('\n【D. AddRecordDialog 表单提示医学口径（P3-102）】');
{
  const DIALOG_REQUIRED = {
    weight: ['孕早期体重变化通常不大', '孕前 BMI', '咨询医生'],
    waist: ['只填其中一两项也可以', '晨起空腹'],
    edema: ['单侧下肢肿胀', '静脉血栓', '头痛、视物模糊'],
    discharge: ['胎膜早破', '清亮液体'],
    skin: ['无皮疹的全身瘙痒', '胆汁淤积'],
    urination: ['尿路感染', '不要自行用药'],
    blood_pressure: ['≥140/90', '≥160/110', '头痛、视物模糊'],
    blood_glucose: ['＜5.3', '＜7.8', '＜6.7', 'mmol/L', '日常自测口径'],
    fetal_movement: ['28 周起', '左侧卧位', '2 小时', '≥10 次', 'NST'],
    contraction: ['假性宫缩', '5~6 分钟', '30 秒', '阴道流液'],
    symptoms: ['剧烈腹痛', '阴道出血', '立即就医'],
    medication: ['咨询医生或药师', '不要自行停药或减量'],
    diet: ['生熟分开', '避免饮酒', '巴氏消毒'],
    exercise: ['150 分钟', '中等强度', '停止运动'],
    sleep: ['侧卧', '避免长时间仰卧'],
    water: ['1500~1700 ml', '1700 ml', '中国居民膳食指南（2022）'],
    stool: ['膳食纤维', '便血'],
    temperature: ['0.3~0.5℃', '37.3℃', '38℃'],
    hcg: ['8~10 周达到峰值', '检验报告单为准'],
    progesterone: ['参考范围因孕周和检测方法不同而异'],
    estradiol: ['参考范围因孕周和检测方法不同而异'],
    lh: ['孕期检测多用于辅助判断'],
    fundal_height: ['耻骨联合上缘'],
    gestational_sac: ['B超', '平均直径', '医生解读为准'],
    abdominal_girth: ['经肚脐绕腹一周'],
    fetal_position: ['30 周前臀位多可自行转为头位', '是否入盆'],
    cervical_length: ['16~24 周', '≥25mm', '早产风险'],
    amniotic_fluid_index: ['8~24cm', '≤5cm', '≥25cm'],
    umbilical_sd: ['30 周后', '＜3.0', '医生解读为准'],
    fetal_weight_est: ['±10%~15%', '医生评估'],
    hemoglobin: ['低于 110 g/L', '妊娠期贫血', '缺铁性贫血'],
    tsh: ['以检验报告单为准'],
    ferritin: ['低于 20 ng/mL', '铁缺乏'],
    vitamin_d: ['低于 20 ng/mL', '缺乏'],
    hba1c: ['2~3 个月', 'OGTT'],
    bile_acid: ['ICP', '手足心'],
    uric_acid: ['非孕期', '150~360', '随孕周变化', '检验报告单为准'],
    supplement: ['燕窝', '鱼胶', '均衡饮食优先'],
    intimacy: ['前置胎盘', '胎膜早破', '遵医嘱'],
    mood: ['情绪低落', '产科医生'],
    fetal_heart_rate: ['110~160 bpm', '休息后复测', '及时就医'],
  };
  const DIALOG_FORBIDDEN = [
    '孕期建议每日饮水1500-2000ml',
    '36.5-37.2',
    '孕8-10周达到峰值',
    '偏低可能是贫血',
    '孕期偏低常见，是否补铁请遵医嘱',
    '是否补充及剂量请遵医嘱',
    '孕期控制目标请遵医嘱',
    '孕晚期筛查胆汁淤积',
    '女性正常范围155-357',
    '孕期一般 ≥25mm',
    '孕晚期一般 8-25cm',
    '孕晚期一般 <3.0',
    '正常孕期可适当同房',
    '正常胎心范围：110-160 bpm',
    '±10%~15% 误差',
  ];
  function splitDialogHints(dialogSrc) {
    const tpl = dialogSrc.split('<script')[0];
    const blocks = {};
    const re = /<template v-if="selectedType === '([a-z0-9_]+)'">([\s\S]*?)<\/template>/g;
    let m;
    while ((m = re.exec(tpl))) blocks[m[1]] = m[2];
    const hintOf = (type) => {
      const b = blocks[type] || '';
      const hs = b.match(/<div class="form-hint">([\s\S]*?)<\/div>/g) || [];
      return hs.map((s) => s.replace(/<[^>]+>/g, '')).join(' ');
    };
    return { tpl, blocks, hintOf };
  }
  function auditDialogHints(dialogSrc) {
    const errs = [];
    const { tpl, blocks, hintOf } = splitDialogHints(dialogSrc);
    for (const [type, anchors] of Object.entries(DIALOG_REQUIRED)) {
      if (!blocks[type]) { errs.push(`[${type}] 表单块缺失`); continue; }
      const h = hintOf(type);
      if (!h) { errs.push(`[${type}] 缺 form-hint`); continue; }
      for (const a of anchors) if (!h.includes(a)) errs.push(`[${type}] 提示缺「${a}」`);
    }
    for (const s of DIALOG_FORBIDDEN) if (tpl.includes(s)) errs.push(`[forbidden] 旧口径残留「${s}」`);
    return errs;
  }
  const anchorCount = Object.values(DIALOG_REQUIRED).reduce((n, a) => n + a.length, 0);
  const errs = auditDialogHints(src.dialog);
  check(`AddRecordDialog 40 个记录类型 form-hint 医学口径全部达标（${Object.keys(DIALOG_REQUIRED).length} 类 / ${anchorCount} 条锚点 / ${DIALOG_FORBIDDEN.length} 条旧口径清零）`, errs.length === 0, errs.slice(0, 8).join('；'));
  check('AddRecordDialog 40 个 selectedType 表单块都能被切出（审计正则未漏块）', Object.keys(DIALOG_REQUIRED).every((k) => !!splitDialogHints(src.dialog).blocks[k]));
  const dlgTpl = splitDialogHints(src.dialog).tpl;
  const dlgHint = (t) => splitDialogHints(src.dialog).hintOf(t);
  check('阈值提示与唯一真源 metric-ranges 对齐：血压 ≥140/90、≥160/110；血糖目标 ＜5.3 / ＜7.8 / ＜6.7；胎心 110~160 bpm',
    dlgHint('blood_pressure').includes('≥140/90') && dlgHint('blood_pressure').includes('≥160/110')
    && dlgHint('blood_glucose').includes('＜5.3') && dlgHint('blood_glucose').includes('＜7.8') && dlgHint('blood_glucose').includes('＜6.7')
    && dlgHint('fetal_heart_rate').includes('110~160 bpm'));
  check('数胎动提示对齐《胎动管理专家共识（2025）》：28 周起 + 左侧卧位 + 连续 2 小时 + ≥10 次 + NST / 超声',
    ['28 周起', '左侧卧位', '2 小时', '≥10 次', 'NST'].every((a) => dlgHint('fetal_movement').includes(a)));
  check('饮水提示对齐《中国居民膳食指南（2022）》：孕早期 1500~1700 ml、孕中晚期 1700 ml（不再写 1500-2000ml）',
    dlgHint('water').includes('1500~1700 ml') && dlgHint('water').includes('1700 ml') && !dlgTpl.includes('1500-2000ml'));
  check('体温 / 尿酸旧口径清零：不再把 36.5-37.2℃ 写成正常范围、不再套用非孕女性 155-357 μmol/L',
    !dlgTpl.includes('36.5-37.2') && !dlgTpl.includes('155-357') && dlgHint('temperature').includes('37.3℃') && dlgHint('uric_acid').includes('非孕期'));
  // 反例（写回旧口径 / 删关键锚点，auditDialogHints 必须判红）
  const badEdema = src.dialog.replace('；若出现单侧下肢肿胀、疼痛，需警惕静脉血栓，请及时就诊', '');
  check('反例：水肿提示删掉单侧下肢肿痛 / 静脉血栓 → audit 判红 edema', auditDialogHints(badEdema).some((e) => e.includes('[edema]')));
  const badWater = src.dialog.replace('孕期每日饮水建议：孕早期约 1500~1700 ml，孕中晚期约 1700 ml（《中国居民膳食指南（2022）》）；出汗多或天热可适当增加', '孕期建议每日饮水1500-2000ml');
  check('反例：饮水提示写回 1500-2000ml → audit 判红（缺锚点 + 旧口径残留）', auditDialogHints(badWater).filter((e) => e.includes('[water]') || e.includes('[forbidden]')).length >= 2);
  const badTemp = src.dialog.replace('孕期基础体温可较平时略高（约 0.3~0.5℃）；腋温 ≥37.3℃ 建议复测，≥38℃ 或伴寒战、咽痛等不适请及时就医', '孕期正常体温略高，36.5-37.2℃为正常范围');
  check('反例：体温提示写回 36.5-37.2℃ 正常范围 → audit 判红 temperature + forbidden', auditDialogHints(badTemp).some((e) => e.includes('[temperature]')) && auditDialogHints(badTemp).some((e) => e.includes('[forbidden]')));
  const badUric = src.dialog.replace('非孕期女性约 150~360 μmol/L；孕期血尿酸随孕周变化（孕早期偏低、孕晚期逐渐回升），参考范围以检验报告单为准，明显升高请咨询医生', '女性正常范围155-357 μmol/L');
  check('反例：尿酸提示写回女性正常范围 155-357 → audit 判红 uric_acid + forbidden', auditDialogHints(badUric).some((e) => e.includes('[uric_acid]')) && auditDialogHints(badUric).some((e) => e.includes('[forbidden]')));
  const badMove = src.dialog.replace('取左侧卧位（不要仰卧），', '');
  check('反例：胎动提示删掉左侧卧位 → audit 判红 fetal_movement', auditDialogHints(badMove).some((e) => e.includes('[fetal_movement]')));
  const badBp = src.dialog.replace(/\s*<div class="form-hint">孕期血压 ≥140\/90[^<]*<\/div>/, '');
  check('反例：整块删掉血压提示 → audit 判红 blood_pressure（缺 form-hint）', auditDialogHints(badBp).some((e) => e.includes('[blood_pressure]')));
  const badGlucose = src.dialog.replace('餐后1小时 ＜7.8', '餐后1小时 ＜8.5');
  check('反例：血糖提示把 ＜7.8 改成 OGTT 诊断界值 ＜8.5 → audit 判红 blood_glucose', auditDialogHints(badGlucose).some((e) => e.includes('[blood_glucose]')));
  const badFerritin = src.dialog.replace('低于 20 ng/mL 提示铁缺乏，是否补铁及剂量请遵医嘱', '孕期偏低常见，是否补铁请遵医嘱');
  check('反例：铁蛋白提示删掉 20 ng/mL 界值 → audit 判红 ferritin + forbidden', auditDialogHints(badFerritin).some((e) => e.includes('[ferritin]')) && auditDialogHints(badFerritin).some((e) => e.includes('[forbidden]')));
  check('干净断言：未改动的 dialog 源码 auditDialogHints 返回空数组', auditDialogHints(src.dialog).length === 0);
}
console.log(out.join('\n'));
console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
