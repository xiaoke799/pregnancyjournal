/**
 * 记录类别元数据（icon / label / color / addable）—— **唯一真源**。
 *
 * 【为什么抽出来】这份数组原本只存在于 RecordList.vue 内部，而统计页
 * `StatsView/StatsPanel.vue` 的 MetricCard 也要用同一个类目色 ⇒ 运动色在两边各写一遍
 * （`#22c55e`），改一处忘一处就会两页配色不一致。现在统一从这里取。
 *
 * ⚠️ 新增记录类型时：这里加一行即可，顶部菜单（RecordView）、记录列表（RecordList）、
 *    统计页（StatsPanel）三处都读同一份，不会再有「加了类型但某处没有入口」的事
 *    （用药类型当初就是三处全漏，数据通路齐了却录不进去）。
 */

export interface CategoryDef {
  type: string
  icon: string
  label: string
  color: string
  addable: boolean
  badge?: string
  badgeColor?: string
}

export const allCategories: CategoryDef[] = [
  { type: 'weight', icon: 'weight', label: '体重', color: '#a78bfa', addable: true },
  { type: 'blood_pressure', icon: '🩺', label: '血压', color: '#ef4444', addable: true },
  { type: 'fetal_movement', icon: '🦶', label: '胎动', color: '#a78bfa', addable: true },
  { type: 'contraction', icon: 'timer', label: '宫缩', color: '#f43f5e', addable: true },
  { type: 'fetal_heart_rate', icon: 'heart', label: '测胎心', color: '#f472b6', addable: true },
  { type: 'temperature', icon: 'thermometer', label: '体温', color: '#ef4444', addable: true },
  // 三围（胸/腰/臀）：与 RecordView 顶部「＋ 添加记录」菜单保持一致。
  // 【历史问题】腰围当初只加进了那个小菜单，没加到本列表，用户在记录页主入口根本看不到它。
  { type: 'waist', icon: '📏', label: '三围', color: '#14b8a6', addable: true },
  // 产检 / B 超测量（2026-12-22 补全遗漏的记录字段）：宫高 / 腹围 / 胎位 / 宫颈长度 / 羊水指数 / 脐动脉S/D / 胎儿估重。
  // 顺序仍与 RecordView quickTypes / AddRecordDialog recordTypes 保持同一相对顺序（有三处顺序一致性断言守着）。
  { type: 'gestational_sac', icon: '🫧', label: '孕囊', color: '#ec4899', addable: true },
  { type: 'fundal_height', icon: '📐', label: '宫高', color: '#0ea5e9', addable: true },
  { type: 'abdominal_girth', icon: '🎯', label: '腹围', color: '#14b8a6', addable: true },
  { type: 'fetal_position', icon: '👶', label: '胎位', color: '#6366f1', addable: true },
  { type: 'cervical_length', icon: '📏', label: '宫颈长度', color: '#8b5cf6', addable: true },
  { type: 'amniotic_fluid_index', icon: '💧', label: '羊水指数', color: '#06b6d4', addable: true },
  { type: 'umbilical_sd', icon: '🔄', label: '脐动脉S/D', color: '#f97316', addable: true },
  { type: 'fetal_weight_est', icon: '⚖️', label: '胎儿估重', color: '#ec4899', addable: true },
  { type: 'edema', icon: '🦵', label: '水肿', color: '#0ea5e9', addable: true },
  { type: 'symptoms', icon: 'clipboard', label: '症状', color: '#34d399', addable: true },
  { type: 'discharge', icon: '💧', label: '分泌物', color: '#06b6d4', addable: true },
  { type: 'skin', icon: '✨', label: '皮肤状况', color: '#d946ef', addable: true },
  { type: 'urination', icon: '🚻', label: '排尿情况', color: '#22d3ee', addable: true },
  { type: 'stool', icon: '💩', label: '便便', color: '#a3e635', addable: true },
  { type: 'sleep', icon: '😴', label: '睡眠', color: '#818cf8', addable: true },
  { type: 'water', icon: '💧', label: '饮水', color: '#38bdf8', addable: true },
  { type: 'diet', icon: '🍎', label: '饮食备注', color: '#fb923c', addable: true },
  { type: 'exercise', icon: '🏃', label: '运动', color: '#22c55e', addable: true },
  { type: 'supplement', icon: '💊', label: '营养补充', color: '#06b6d4', addable: true },
  // 用药：2026-09-29 补。此前这一类**完全没有入口**（顶部菜单/记录列表/quickAdd 三处都漏了），
  // 而它的数据通路一直是齐的 —— 列表里本就有 hasDataForType/getPreview 的 medication 分支，
  // 只是永远没有类别能命中它，那两段代码等于死代码。
  { type: 'medication', icon: '💊', label: '用药', color: '#9333ea', addable: true },
  { type: 'habit', icon: '✅', label: '好习惯', color: '#6366f1', addable: true },
  { type: 'blood_glucose', icon: '🩸', label: '孕期血糖', color: '#f59e0b', addable: true },
  { type: 'hcg', icon: '🧬', label: 'hCG', color: '#8b5cf6', addable: true },
  // 早孕激素化验（2026-12-22 用户建议新增）：孕酮 / 雌二醇 / 促黄体生成素。
  // 与 hCG 同属「抽血化验单上的数值」，顺序紧跟 hCG、排在尿酸之前；
  // 三处清单（RecordView quickTypes / record-types / AddRecordDialog recordTypes）保持同一相对顺序。
  { type: 'progesterone', icon: '🧪', label: '孕酮', color: '#d946ef', addable: true },
  { type: 'estradiol', icon: '🌸', label: '雌二醇', color: '#ec4899', addable: true },
  { type: 'lh', icon: '🧫', label: '促黄体生成素', color: '#f97316', addable: true },
  // 孕期常见化验（2026-12-22 补全遗漏的记录字段）：血红蛋白 / 促甲状腺激素 / 铁蛋白 / 维生素D / 糖化血红蛋白 / 总胆汁酸
  { type: 'hemoglobin', icon: '🩸', label: '血红蛋白', color: '#ef4444', addable: true },
  { type: 'tsh', icon: '🦋', label: '促甲状腺激素', color: '#d946ef', addable: true },
  { type: 'ferritin', icon: '🧲', label: '铁蛋白', color: '#f59e0b', addable: true },
  { type: 'vitamin_d', icon: '☀️', label: '维生素D', color: '#eab308', addable: true },
  { type: 'hba1c', icon: '🍬', label: '糖化血红蛋白', color: '#f43f5e', addable: true },
  { type: 'bile_acid', icon: '🧪', label: '总胆汁酸', color: '#a855f7', addable: true },
  { type: 'uric_acid', icon: '🧪', label: '尿酸', color: '#ec4899', addable: true },
  { type: 'mood', icon: '😊', label: '心情', color: '#f87171', addable: true },
  { type: 'plan', icon: '📌', label: '计划', color: '#14b8a6', addable: true },
  { type: 'intimacy', icon: '💑', label: '爱爱', color: '#f43f5e', addable: true },
]

export interface RecordTypeGroup {
  key: string
  label: string
  /** 本组包含的类型（组内展示顺序仍以 allCategories 为准，这里只决定「分到哪一组」） */
  types: string[]
}

/**
 * 「管理记录项」弹窗的分组（2026-12-22：记录项 42 个，平铺 42 个开关不好找）。
 *
 * ⚠️ 这是**展示分组**，不改变 allCategories 的全局顺序（记录列表 / 快捷菜单 / 统计仍按 allCategories）。
 *    allCategories 里的每个类型必须**恰好**出现在某一组里 ——
 *    verify_record_entrypoints.js 有断言对账（漏登记 → 弹窗落到「其他」兜底组并判红）。
 */
export const recordTypeGroups: RecordTypeGroup[] = [
  {
    key: 'body',
    label: '基础体征',
    types: ['weight', 'blood_pressure', 'fetal_heart_rate', 'temperature', 'waist', 'fetal_movement', 'contraction', 'edema'],
  },
  {
    key: 'checkup',
    label: '产检 · B超',
    types: ['gestational_sac', 'fundal_height', 'abdominal_girth', 'fetal_position', 'cervical_length', 'amniotic_fluid_index', 'umbilical_sd', 'fetal_weight_est'],
  },
  {
    key: 'lab',
    label: '化验指标',
    types: ['blood_glucose', 'hcg', 'progesterone', 'estradiol', 'lh', 'hemoglobin', 'tsh', 'ferritin', 'vitamin_d', 'hba1c', 'bile_acid', 'uric_acid'],
  },
  {
    key: 'daily',
    label: '日常记录',
    types: ['symptoms', 'discharge', 'skin', 'urination', 'stool', 'sleep', 'water', 'diet', 'exercise', 'supplement', 'medication', 'habit', 'mood', 'plan', 'intimacy'],
  },
]

/** 取某个类型的类目色；未知类型/非字符串返回中性色（别让页面因为一个脏 type 就崩）。 */
export function categoryColor(type: string): string {
  if (typeof type !== 'string' || !type) return '#94a3b8'
  const c = allCategories.find((x) => x.type === type)
  return c ? c.color : '#94a3b8'
}

/** 取某个类型的完整元数据（label/icon 等）；未知类型/非字符串返回 null，由调用方兜底。 */
export function categoryOf(type: string): CategoryDef | null {
  if (typeof type !== 'string' || !type) return null
  return allCategories.find((x) => x.type === type) || null
}
