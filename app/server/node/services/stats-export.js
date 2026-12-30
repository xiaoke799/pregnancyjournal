/**
 * 统计汇总 + 每日记录清单 CSV（2026-12-29 用户需求：「导出可以增加统计里的导出，和哪天记录了哪些」）。
 *
 * 设计口径：
 *   · 纯函数模块：入参是已查好的 daily_record 行 / 自定义记录定义 / 孕期档案 / 产检 / 日记，
 *     不在里面碰数据库，方便单测（tools/verify/verify_stats_export.js）；
 *   · 「统计汇总」与 App「统计」页同口径：数值项给 最新/平均/范围（体重另给首次与变化），
 *     选项/多选项给记录天数 + 频次分布；隐藏的记录项（hiddenTypes）整项跳过，每日清单也不列；
 *   · 「每日记录清单」按日期升序，一条日期一行：日期、孕周、记录项数、当天记录了哪些（中文可读）；
 *     除 daily_record 的各类记录项外，当天的产检与日记也作为独立条目列出（对应记录页日历的红/绿点）；
 *   · 「产检记录」单独一段：每次产检的日期、孕周、类型/医院与体重/血压/胎心/宫高/腹围/备注；
 *   · 选定日期范围导出时，统计汇总只算范围内记录，体重额外给出「较孕期首条」（以全孕期第一条体重为基准，
 *     与 App 统计页「孕期增重不受所选时段影响」同口径）；
 *   · 输出统一 4 列（用不到的行补空列），Excel 打开列对齐；所有单元格走 services/csv.js 的 escapeCsv
 *     （含公式注入防护）。
 */
const { escapeCsv } = require('./csv.js');
const { calculateGestationalAge, calculateLmpFromDueDate } = require('./gestational-calculator.js');

const ENUM_LABELS = {
  edema_level: { none: '无', mild: '轻度', moderate: '中度', severe: '重度' },
  vaginal_discharge: { normal: '正常', more: '偏多', abnormal: '异常' },
  skin_condition: { normal: '正常', stretch_marks: '妊娠纹', itchy: '瘙痒', melasma: '色素沉着' },
  urination_frequency: { normal: '正常', frequent: '尿频', painful: '尿痛' },
};

const SLEEP_QUALITY = { good: '好', fair: '一般', poor: '差', 好: '好', 一般: '一般', 差: '差' };
const STOOL_CONSISTENCY = {
  hard: '干硬', normal: '正常', soft: '偏软', diarrhea: '腹泻',
  干硬: '干硬', 正常: '正常', 偏软: '偏软', 腹泻: '腹泻',
};
const STOOL_COLOR = {
  brown: '棕色', dark: '深色', green: '绿色', yellow: '黄色',
  棕色: '棕色', 深色: '深色', 绿色: '绿色', 黄色: '黄色',
};
const MOOD_LABELS = { 1: '很差', 2: '不好', 3: '一般', 4: '不错', 5: '很好' };
// 产检接口默认写入的 checkup_type='standard'，导出时翻成中文（历史行可能直接存中文，原样输出）
const CHECKUP_TYPE_LABELS = { standard: '常规产检' };

/**
 * 参考区间提醒（与前端 utils/metric-ranges.ts 同一口径：
 * 血压 ≥140/90、血糖按妊娠期日常管理目标 空腹 ≥5.3 / 餐后1h ≥7.8 / 餐后2h ≥6.7（压线即报）、
 * 胎心 110~160 为闭区间）。只登记有公认界值的指标；体重/三围等不设普适参考值。
 * type 用于跟随记录项隐藏设置（隐藏的记录项不参与提醒）。
 */
const REF_ALERT_DEFS = [
  { type: 'blood_pressure', field: 'blood_pressure_systolic', label: '收缩压', unit: 'mmHg', min: 90, max: 140, minInclusive: true, maxInclusive: false, highText: '偏高（≥140）', lowText: '偏低（<90）' },
  { type: 'blood_pressure', field: 'blood_pressure_diastolic', label: '舒张压', unit: 'mmHg', min: 60, max: 90, minInclusive: true, maxInclusive: false, highText: '偏高（≥90）', lowText: '偏低（<60）' },
  { type: 'blood_glucose', field: 'blood_glucose_fasting', label: '空腹血糖', unit: 'mmol/L', min: 3.3, max: 5.3, minInclusive: true, maxInclusive: false, highText: '偏高（≥5.3）', lowText: '偏低（<3.3）' },
  { type: 'blood_glucose', field: 'blood_glucose_1h', label: '餐后1h', unit: 'mmol/L', max: 7.8, maxInclusive: false, highText: '偏高（≥7.8）' },
  { type: 'blood_glucose', field: 'blood_glucose_2h', label: '餐后2h', unit: 'mmol/L', max: 6.7, maxInclusive: false, highText: '偏高（≥6.7）' },
  { type: 'fetal_heart_rate', field: 'fetal_heart_rate', label: '胎心率', unit: 'bpm', min: 110, max: 160, minInclusive: true, maxInclusive: true, highText: '偏快（>160）', lowText: '偏慢（<110）' },
];

/** 与前端 judgeValue 同口径：空值/非数字不算异常；压线按 maxInclusive/minInclusive 判 */
function judgeRefValue(def, raw) {
  const n = numOf(raw);
  if (n === null) return 'ok';
  if (def.max != null) {
    const over = def.maxInclusive === false ? n >= def.max : n > def.max;
    if (over) return 'high';
  }
  if (def.min != null) {
    const under = def.minInclusive === false ? n <= def.min : n < def.min;
    if (under) return 'low';
  }
  return 'ok';
}

/**
 * 每日记录项目的展示配置（顺序与记录页 / 统计页一致；新增记录类型时在这里补一行）。
 * fields 用于判「当天这项有没有记录」与取值；kind 决定汇总与单日文本的格式。
 */
const ITEMS = [
  { type: 'weight', label: '体重', kind: 'weight', fields: ['weight'], unit: 'kg' },
  { type: 'blood_pressure', label: '血压', kind: 'bp', fields: ['blood_pressure_systolic', 'blood_pressure_diastolic'] },
  { type: 'blood_glucose', label: '孕期血糖', kind: 'glucose', fields: ['blood_glucose_fasting', 'blood_glucose_1h', 'blood_glucose_2h'] },
  { type: 'hcg', label: 'hCG', kind: 'hcg', fields: ['hcg_value', 'hcg_weeks'], unit: 'mIU/mL' },
  { type: 'progesterone', label: '孕酮', kind: 'numeric', fields: ['progesterone'], unit: 'ng/mL' },
  { type: 'estradiol', label: '雌二醇', kind: 'numeric', fields: ['estradiol'], unit: 'pg/mL' },
  { type: 'lh', label: '促黄体生成素', kind: 'numeric', fields: ['lh'], unit: 'mIU/mL' },
  { type: 'hemoglobin', label: '血红蛋白', kind: 'numeric', fields: ['hemoglobin'], unit: 'g/L' },
  { type: 'tsh', label: '促甲状腺激素', kind: 'numeric', fields: ['tsh'], unit: 'mIU/L' },
  { type: 'ferritin', label: '铁蛋白', kind: 'numeric', fields: ['ferritin'], unit: 'ng/mL' },
  { type: 'vitamin_d', label: '维生素D', kind: 'numeric', fields: ['vitamin_d'], unit: 'ng/mL' },
  { type: 'hba1c', label: '糖化血红蛋白', kind: 'numeric', fields: ['hba1c'], unit: '%' },
  { type: 'bile_acid', label: '总胆汁酸', kind: 'numeric', fields: ['bile_acid'], unit: 'μmol/L' },
  { type: 'uric_acid', label: '尿酸', kind: 'uric_acid', fields: ['uric_acid', 'uric_acid_period'], unit: 'μmol/L' },
  { type: 'temperature', label: '体温', kind: 'numeric', fields: ['body_temperature'], unit: '℃' },
  { type: 'waist', label: '三围', kind: 'girth', fields: ['bust', 'waist', 'hip'], unit: 'cm' },
  { type: 'gestational_sac', label: '孕囊', kind: 'sac', fields: ['gestational_sac', 'gestational_sac_size'] },
  { type: 'fundal_height', label: '宫高', kind: 'numeric', fields: ['fundal_height'], unit: 'cm' },
  { type: 'abdominal_girth', label: '腹围', kind: 'numeric', fields: ['abdominal_girth'], unit: 'cm' },
  { type: 'fetal_position', label: '胎位', kind: 'plain_text', fields: ['fetal_position'] },
  { type: 'cervical_length', label: '宫颈长度', kind: 'numeric', fields: ['cervical_length'], unit: 'mm' },
  { type: 'amniotic_fluid_index', label: '羊水指数', kind: 'numeric', fields: ['amniotic_fluid_index'], unit: 'cm' },
  { type: 'umbilical_sd', label: '脐动脉S/D', kind: 'numeric', fields: ['umbilical_sd'], unit: '' },
  { type: 'fetal_weight_est', label: '胎儿估重', kind: 'numeric', fields: ['fetal_weight_est'], unit: 'g' },
  { type: 'fetal_heart_rate', label: '测胎心', kind: 'numeric', fields: ['fetal_heart_rate'], unit: 'bpm' },
  { type: 'fetal_movement', label: '胎动', kind: 'fm', fields: ['fetal_movement_count', 'fetal_movement_duration'] },
  { type: 'contraction', label: '宫缩', kind: 'contraction', fields: ['contraction_count', 'contraction_duration', 'contraction_interval', 'contraction_pain'] },
  { type: 'sleep', label: '睡眠', kind: 'sleep', fields: ['sleep_hours', 'sleep_quality', 'sleep_start', 'sleep_end'] },
  { type: 'water', label: '饮水', kind: 'numeric', fields: ['water_intake'], unit: 'ml' },
  { type: 'exercise', label: '运动', kind: 'exercise', fields: ['exercise_type', 'exercise_duration', 'exercise_intensity'] },
  { type: 'edema', label: '水肿', kind: 'enum', fields: ['edema_level'], map: ENUM_LABELS.edema_level },
  { type: 'symptoms', label: '症状', kind: 'symptoms', fields: ['symptoms'] },
  { type: 'discharge', label: '分泌物', kind: 'enum', fields: ['vaginal_discharge'], map: ENUM_LABELS.vaginal_discharge },
  { type: 'skin', label: '皮肤状况', kind: 'enum', fields: ['skin_condition'], map: ENUM_LABELS.skin_condition },
  { type: 'urination', label: '排尿情况', kind: 'enum', fields: ['urination_frequency'], map: ENUM_LABELS.urination_frequency },
  { type: 'stool', label: '便便', kind: 'stool', fields: ['stool', 'stool_record'] },
  { type: 'diet', label: '饮食备注', kind: 'plain_text', fields: ['diet_note'] },
  { type: 'supplement', label: '营养补充', kind: 'supplement', fields: ['supplement_record'] },
  { type: 'medication', label: '用药', kind: 'plain_text', fields: ['medication'] },
  { type: 'habit', label: '好习惯', kind: 'plain_text', fields: ['habit_text'] },
  { type: 'mood', label: '心情', kind: 'mood', fields: ['mood', 'mood_note'] },
  { type: 'plan', label: '计划', kind: 'plan', fields: ['plan_text', 'plan_date', 'is_plan_done'] },
  { type: 'intimacy', label: '爱爱', kind: 'intimacy', fields: ['intimacy_record', 'intimacy_note'] },
  // diary_html 是记录页日记正文独立列（2026-12-29 从 note 拆出）；旧数据回退读 note
  { type: 'note', label: '日记/备注', kind: 'note', fields: ['diary_html', 'note'] },
];

function hasValue(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === 'string') {
    const s = v.trim();
    return s !== '' && s !== '[]' && s !== '{}' && s !== 'null' && s !== 'undefined';
  }
  if (typeof v === 'number') return Number.isFinite(v);
  return true;
}

function numOf(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function fmtNum(n) {
  if (!Number.isFinite(n)) return '';
  const r = Math.round(n * 100) / 100;
  return String(r);
}

function withUnit(n, unit) {
  const s = fmtNum(n);
  return unit ? `${s} ${unit}` : s;
}

function plainText(v, max = 70) {
  let s = String(v ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*br\s*\/?\s*>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
  if (max > 0 && Array.from(s).length > max) {
    s = Array.from(s).slice(0, max).join('') + '…';
  }
  return s;
}

function parseJson(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch (e) { return null; }
}

function parseList(raw) {
  const parsed = parseJson(raw);
  if (Array.isArray(parsed)) {
    return parsed.map((x) => (x && typeof x === 'object' ? String(x.name || x.label || '').trim() : String(x || '').trim()))
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s || s === '[]') return [];
    return s.split(/[,，、]/).map((x) => x.trim()).filter(Boolean);
  }
  return [];
}

function recordNotesOf(row) {
  const parsed = parseJson(row && row.record_notes);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

function customMapOf(row) {
  const parsed = parseJson(row && row.custom_records);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  return parsed;
}

function customValueOf(row, id) {
  const map = customMapOf(row);
  const v = map[id];
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string' && !v.trim()) return undefined;
  return v;
}

/** 旧版睡眠时段写在 note 的 "22:00~07:00" 里（与 RecordList 的历史兼容口径一致） */
function legacySleepRange(raw) {
  if (!hasValue(raw)) return '';
  const m = String(raw).match(/(\d{1,2}:\d{2})\s*[~\-～]\s*(\d{1,2}:\d{2})/);
  return m ? `${m[1]}~${m[2]}` : '';
}

/** 睡眠起止时段：优先独立列 sleep_start / sleep_end，旧数据回退解析 note */
function sleepRangeOf(row) {
  const r = row || {};
  const start = hasValue(r.sleep_start) ? String(r.sleep_start).trim() : '';
  const end = hasValue(r.sleep_end) ? String(r.sleep_end).trim() : '';
  if (start && end) return `${start}~${end}`;
  if (start) return `入睡 ${start}`;
  if (end) return `起床 ${end}`;
  return legacySleepRange(r.note);
}

function isDoneFlag(v) {
  return v === 1 || v === '1' || v === true || v === 'true';
}

function itemHasData(item, row, notes) {
  if (item.kind === 'custom') {
    return customValueOf(row, item.type) !== undefined || !!(notes && notes[item.type]);
  }
  if (item.kind === 'stool') {
    if (hasValue(row.stool_record)) return true;
    return hasValue(row.stool);
  }
  // 计划：is_plan_done 默认值是 0，不能按「有值」算记录；至少要有内容/计划日期/已完成标记
  if (item.kind === 'plan') {
    if (hasValue(row.plan_text) || hasValue(row.plan_date) || isDoneFlag(row.is_plan_done)) return true;
    return !!(notes && notes[item.type]);
  }
  // 旧版睡眠只写了 note 里的 "22:00~07:00"，也算有睡眠记录
  if (item.kind === 'sleep' && legacySleepRange(row.note)) return true;
  for (const f of item.fields) {
    if (hasValue(row[f])) return true;
  }
  if (notes && notes[item.type]) return true;
  return false;
}

/** 单日一项的可读文本；没有内容返回 ''。 */
function formatDailyItem(item, row, notes) {
  const r = row || {};
  const note = notes && notes[item.type] ? plainText(notes[item.type], 40) : '';
  const suffix = note ? `（备注：${note}）` : '';
  const unit = item.unit || '';
  let text = '';
  switch (item.kind) {
    case 'weight':
    case 'numeric': {
      const n = numOf(r[item.fields[0]]);
      if (n === null) return '';
      text = `${item.label} ${withUnit(n, unit)}`;
      break;
    }
    case 'bp': {
      const sys = numOf(r.blood_pressure_systolic);
      const dia = numOf(r.blood_pressure_diastolic);
      if (sys === null && dia === null) return '';
      if (sys !== null && dia !== null) text = `血压 ${fmtNum(sys)}/${fmtNum(dia)} mmHg`;
      else if (sys !== null) text = `收缩压 ${fmtNum(sys)} mmHg`;
      else text = `舒张压 ${fmtNum(dia)} mmHg`;
      break;
    }
    case 'girth': {
      const parts = [];
      if (numOf(r.bust) !== null) parts.push(`胸 ${fmtNum(numOf(r.bust))} cm`);
      if (numOf(r.waist) !== null) parts.push(`腰 ${fmtNum(numOf(r.waist))} cm`);
      if (numOf(r.hip) !== null) parts.push(`臀 ${fmtNum(numOf(r.hip))} cm`);
      if (!parts.length) return '';
      text = `三围 ${parts.join(' / ')}`;
      break;
    }
    case 'glucose': {
      const parts = [];
      if (numOf(r.blood_glucose_fasting) !== null) parts.push(`空腹 ${fmtNum(numOf(r.blood_glucose_fasting))}`);
      if (numOf(r.blood_glucose_1h) !== null) parts.push(`餐后1h ${fmtNum(numOf(r.blood_glucose_1h))}`);
      if (numOf(r.blood_glucose_2h) !== null) parts.push(`餐后2h ${fmtNum(numOf(r.blood_glucose_2h))}`);
      if (!parts.length) return '';
      text = `孕期血糖 ${parts.join('、')} mmol/L`;
      break;
    }
    case 'hcg': {
      const v = numOf(r.hcg_value);
      const w = numOf(r.hcg_weeks);
      if (v === null && w === null) return '';
      if (v !== null && w !== null) text = `hCG ${fmtNum(v)} ${unit}（孕 ${fmtNum(w)} 周）`;
      else if (v !== null) text = `hCG ${fmtNum(v)} ${unit}`;
      else text = `hCG 孕 ${fmtNum(w)} 周`;
      break;
    }
    case 'uric_acid': {
      const v = numOf(r.uric_acid);
      if (v === null) return '';
      text = `尿酸 ${withUnit(v, unit)}`;
      if (hasValue(r.uric_acid_period)) text += `（${String(r.uric_acid_period).trim()}）`;
      break;
    }
    case 'sac': {
      const d = numOf(r.gestational_sac);
      const size = hasValue(r.gestational_sac_size) ? plainText(r.gestational_sac_size, 30) : '';
      const parts = [];
      if (d !== null) parts.push(`平均直径 ${fmtNum(d)} mm`);
      if (size) parts.push(`大小 ${size} mm`);
      if (!parts.length) return '';
      text = `孕囊 ${parts.join('，')}`;
      break;
    }
    case 'fm': {
      const count = numOf(r.fetal_movement_count);
      const dur = numOf(r.fetal_movement_duration);
      const parts = [];
      if (count !== null) parts.push(`${fmtNum(count)} 次`);
      if (dur !== null) parts.push(`${fmtNum(dur)} 分钟`);
      if (!parts.length) return '';
      text = `胎动 ${parts.join(' / ')}`;
      break;
    }
    case 'contraction': {
      const count = numOf(r.contraction_count);
      const dur = numOf(r.contraction_duration);
      const gap = numOf(r.contraction_interval);
      const parts = [];
      if (count !== null) parts.push(`${fmtNum(count)} 次`);
      if (dur !== null) parts.push(`持续 ${fmtNum(dur)} 秒`);
      if (gap !== null) parts.push(`间隔 ${fmtNum(gap)} 分钟`);
      if (!parts.length) return '';
      text = `宫缩 ${parts.join(' / ')}`;
      if (hasValue(r.contraction_pain)) text += `（${plainText(r.contraction_pain, 10)}）`;
      break;
    }
    case 'enum': {
      const raw = String(r[item.fields[0]] ?? '').trim();
      if (!raw) return '';
      text = `${item.label} ${(item.map && item.map[raw]) || raw}`;
      break;
    }
    case 'symptoms': {
      const list = parseList(r.symptoms);
      if (!list.length) return '';
      text = `症状 ${list.join('、')}`;
      break;
    }
    case 'supplement': {
      const list = parseList(r.supplement_record);
      if (!list.length) return '';
      text = `营养补充 ${list.join('、')}`;
      break;
    }
    case 'stool': {
      const parsed = parseJson(r.stool_record);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const parts = [];
        if (hasValue(parsed.count)) parts.push(`${fmtNum(Number(parsed.count))} 次`);
        if (parsed.consistency) parts.push(STOOL_CONSISTENCY[parsed.consistency] || String(parsed.consistency));
        if (parsed.color) parts.push(STOOL_COLOR[parsed.color] || String(parsed.color));
        if (!parts.length) return '';
        text = `便便 ${parts.join('，')}`;
      } else if (hasValue(r.stool)) {
        text = `便便 ${plainText(r.stool, 40)}`;
      } else if (hasValue(r.stool_record)) {
        text = `便便 ${plainText(r.stool_record, 40)}`;
      } else {
        return '';
      }
      break;
    }
    case 'sleep': {
      const hours = numOf(r.sleep_hours);
      const q = hasValue(r.sleep_quality) ? (SLEEP_QUALITY[String(r.sleep_quality).trim()] || String(r.sleep_quality).trim()) : '';
      const range = sleepRangeOf(r);
      if (hours === null && !q && !range) return '';
      const parts = [];
      if (range) parts.push(range);
      if (hours !== null) parts.push(`${fmtNum(hours)} 小时`);
      text = `睡眠 ${parts.join('，') || q}`;
      if (q && parts.length) text += `（${q}）`;
      break;
    }
    case 'exercise': {
      const type = hasValue(r.exercise_type) ? plainText(r.exercise_type, 20) : '';
      const dur = numOf(r.exercise_duration);
      const intensity = hasValue(r.exercise_intensity) ? plainText(r.exercise_intensity, 10) : '';
      const parts = [];
      if (type) parts.push(type);
      if (dur !== null) parts.push(`${fmtNum(dur)} 分钟`);
      if (!parts.length && !intensity) return '';
      let s = `运动 ${parts.join(' ') || '已记录'}`;
      if (intensity) s += `（${intensity}）`;
      text = s;
      break;
    }
    case 'mood': {
      const m = numOf(r.mood);
      const label = m !== null ? (MOOD_LABELS[String(Math.round(m))] || String(m)) : '';
      const moodNote = hasValue(r.mood_note) ? plainText(r.mood_note, 30) : '';
      if (!label && !moodNote) return '';
      if (label && moodNote) text = `心情 ${label}（${moodNote}）`;
      else if (label) text = `心情 ${label}`;
      else text = `心情备注 ${moodNote}`;
      break;
    }
    case 'intimacy': {
      const rec = hasValue(r.intimacy_record) ? plainText(r.intimacy_record, 30) : '';
      const oldNote = hasValue(r.intimacy_note) ? plainText(r.intimacy_note, 30) : '';
      if (!rec && !oldNote && !note) return '';
      const extra = oldNote || (rec && rec !== '已记录' ? rec : '');
      text = extra ? `爱爱（${extra}）` : '爱爱';
      break;
    }
    case 'plan': {
      const content = hasValue(r.plan_text) ? plainText(r.plan_text, 40) : '';
      const planDate = hasValue(r.plan_date) ? String(r.plan_date).slice(0, 10) : '';
      const done = isDoneFlag(r.is_plan_done);
      if (!content && !planDate && !done) return '';
      let s = `计划 ${content || '已记录'}`;
      const meta = [];
      if (planDate) meta.push(`计划日期 ${planDate}`);
      if (done) meta.push('已完成');
      if (meta.length) s += `（${meta.join('，')}）`;
      text = s;
      break;
    }
    case 'plain_text': {
      const raw = r[item.fields[0]];
      if (!hasValue(raw)) return '';
      text = `${item.label} ${plainText(raw, 50)}`;
      break;
    }
    case 'note': {
      const diary = hasValue(r.diary_html) ? r.diary_html : r.note;
      if (!hasValue(diary)) return '';
      text = `日记/备注 ${plainText(diary, 50)}`;
      break;
    }
    default:
      return '';
  }
  return text ? text + suffix : '';
}

function countMapToText(counts, unitWord = '天', max = 12) {
  const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const shown = entries.slice(0, max).map(([k, n]) => `${k} ${n} ${unitWord}`);
  return shown.join('、') + (entries.length > max ? ` 等 ${entries.length} 项` : '');
}

function rangeText(min, max, unit = '') {
  const us = unit ? ' ' + unit : '';
  return min === max ? `${fmtNum(min)}${us}` : `${fmtNum(min)}~${fmtNum(max)}${us}`;
}

function numericSummary(vals, unit) {
  if (!vals.length) return '';
  const nums = vals.map((v) => v.n);
  const last = vals[vals.length - 1].n;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
  return `最新 ${withUnit(last, unit)}；平均 ${withUnit(avg, unit)}；范围 ${rangeText(min, max, unit)}`;
}

/** 数值项汇总行（纯文本 + 记录天数）；无数据返回 null。 */
function buildSummaryForItem(item, rows, customType, ctx = {}) {
  if (item.kind === 'note') return null;
  const relevant = rows.filter((r) => itemHasData(item, r, recordNotesOf(r)));
  if (!relevant.length) return null;
  const latestDate = String(relevant[relevant.length - 1].record_date || '').slice(0, 10);
  const unit = item.unit || '';
  let result = '';
  let days = relevant.length;

  switch (item.kind) {
    case 'weight': {
      const vals = relevant.map((r) => ({ n: numOf(r.weight) })).filter((x) => x.n !== null);
      if (!vals.length) return null;
      days = vals.length;
      const first = vals[0].n;
      const last = vals[vals.length - 1].n;
      const diff = last - first;
      const avg = vals.reduce((a, b) => a + b.n, 0) / vals.length;
      const min = Math.min(...vals.map((x) => x.n));
      const max = Math.max(...vals.map((x) => x.n));
      result = `首次 ${withUnit(first, unit)}；最新 ${withUnit(last, unit)}；变化 ${diff >= 0 ? '+' : ''}${fmtNum(diff)} ${unit}；平均 ${withUnit(avg, unit)}；范围 ${rangeText(min, max, unit)}`;
      // 体重基准与 App 统计页「孕期增重」一致：取全孕期第一条体重，不受所选导出时段影响
      const baselineKg = ctx && ctx.weightBaseline ? Number(ctx.weightBaseline.kg) : NaN;
      if (Number.isFinite(baselineKg)) {
        const gain = last - baselineKg;
        result += `；较孕期首条 ${gain >= 0 ? '+' : ''}${withUnit(gain, unit)}`;
      }
      break;
    }
    case 'numeric': {
      const vals = relevant.map((r) => ({ n: numOf(r[item.fields[0]]) })).filter((x) => x.n !== null);
      if (!vals.length) return null;
      days = vals.length;
      result = numericSummary(vals, unit);
      break;
    }
    case 'bp': {
      const sys = relevant.map((r) => numOf(r.blood_pressure_systolic)).filter((n) => n !== null);
      const dia = relevant.map((r) => numOf(r.blood_pressure_diastolic)).filter((n) => n !== null);
      if (!sys.length && !dia.length) return null;
      const lastRow = [...relevant].reverse().find((r) => numOf(r.blood_pressure_systolic) !== null || numOf(r.blood_pressure_diastolic) !== null);
      const lastSys = numOf(lastRow.blood_pressure_systolic);
      const lastDia = numOf(lastRow.blood_pressure_diastolic);
      const parts = [`最近 ${lastSys !== null ? fmtNum(lastSys) : '—'}/${lastDia !== null ? fmtNum(lastDia) : '—'} mmHg`];
      if (sys.length && dia.length) {
        const avg = (arr) => arr.reduce((a, b) => a + b, 0) / arr.length;
        parts.push(`平均 ${fmtNum(avg(sys))}/${fmtNum(avg(dia))} mmHg`);
        parts.push(`范围 收缩 ${rangeText(Math.min(...sys), Math.max(...sys))}、舒张 ${rangeText(Math.min(...dia), Math.max(...dia))} mmHg`);
      } else if (sys.length) {
        const avg = sys.reduce((a, b) => a + b, 0) / sys.length;
        parts.push(`平均 ${fmtNum(avg)} mmHg`, `范围 ${rangeText(Math.min(...sys), Math.max(...sys))} mmHg`);
      } else {
        const avg = dia.reduce((a, b) => a + b, 0) / dia.length;
        parts.push(`平均 ${fmtNum(avg)} mmHg`, `范围 ${rangeText(Math.min(...dia), Math.max(...dia))} mmHg`);
      }
      result = parts.join('；');
      break;
    }
    case 'girth': {
      const parts = [];
      for (const [f, label] of [['bust', '胸围'], ['waist', '腰围'], ['hip', '臀围']]) {
        const nums = relevant.map((r) => numOf(r[f])).filter((n) => n !== null);
        if (!nums.length) continue;
        const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
        const last = nums[nums.length - 1];
        parts.push(`${label} 最新 ${withUnit(last, unit)}（平均 ${fmtNum(avg)}，范围 ${rangeText(Math.min(...nums), Math.max(...nums))}）`);
      }
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'glucose': {
      const parts = [];
      const defs = [['blood_glucose_fasting', '空腹'], ['blood_glucose_1h', '餐后1h'], ['blood_glucose_2h', '餐后2h']];
      for (const [f, label] of defs) {
        const nums = relevant.map((r) => numOf(r[f])).filter((n) => n !== null);
        if (!nums.length) continue;
        const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
        parts.push(`${label} 最新 ${fmtNum(nums[nums.length - 1])}、平均 ${fmtNum(avg)}`);
      }
      if (!parts.length) return null;
      result = `${parts.join('；')} mmol/L`;
      break;
    }
    case 'hcg': {
      const vals = relevant.map((r) => ({ n: numOf(r.hcg_value) })).filter((x) => x.n !== null);
      const latestWeeksRow = [...relevant].reverse().find((r) => numOf(r.hcg_weeks) !== null);
      const parts = [];
      if (vals.length) parts.push(numericSummary(vals, unit));
      if (latestWeeksRow) parts.push(`最近记录孕周 ${fmtNum(numOf(latestWeeksRow.hcg_weeks))} 周`);
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'uric_acid': {
      const vals = relevant.map((r) => ({ n: numOf(r.uric_acid) })).filter((x) => x.n !== null);
      if (!vals.length) return null;
      result = numericSummary(vals, unit);
      const lastRow = [...relevant].reverse().find((r) => hasValue(r.uric_acid_period));
      if (lastRow) result += `；最近时段 ${plainText(lastRow.uric_acid_period, 10)}`;
      break;
    }
    case 'sac': {
      const vals = relevant.map((r) => ({ n: numOf(r.gestational_sac) })).filter((x) => x.n !== null);
      const parts = [];
      if (vals.length) {
        const nums = vals.map((x) => x.n);
        const avg = nums.reduce((a, b) => a + b, 0) / nums.length;
        parts.push(`平均直径 最新 ${fmtNum(nums[nums.length - 1])} mm（平均 ${fmtNum(avg)}，范围 ${rangeText(Math.min(...nums), Math.max(...nums))} mm）`);
      }
      const lastSizeRow = [...relevant].reverse().find((r) => hasValue(r.gestational_sac_size));
      if (lastSizeRow) parts.push(`最近孕囊大小 ${plainText(lastSizeRow.gestational_sac_size, 30)} mm`);
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'fm': {
      const counts = relevant.map((r) => numOf(r.fetal_movement_count)).filter((n) => n !== null);
      const durs = relevant.map((r) => numOf(r.fetal_movement_duration)).filter((n) => n !== null);
      const parts = [];
      if (counts.length) parts.push(`最新 ${fmtNum(counts[counts.length - 1])} 次`, `最高 ${fmtNum(Math.max(...counts))} 次`);
      if (durs.length) parts.push(`最新时长 ${fmtNum(durs[durs.length - 1])} 分钟`);
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'contraction': {
      const counts = relevant.map((r) => numOf(r.contraction_count)).filter((n) => n !== null);
      const durs = relevant.map((r) => numOf(r.contraction_duration)).filter((n) => n !== null);
      const gaps = relevant.map((r) => numOf(r.contraction_interval)).filter((n) => n !== null);
      const parts = [];
      if (counts.length) parts.push(`最新 ${fmtNum(counts[counts.length - 1])} 次`, `单次最多 ${fmtNum(Math.max(...counts))} 次`);
      if (durs.length) parts.push(`平均持续 ${fmtNum(durs.reduce((a, b) => a + b, 0) / durs.length)} 秒`);
      if (gaps.length) parts.push(`平均间隔 ${fmtNum(gaps.reduce((a, b) => a + b, 0) / gaps.length)} 分钟`);
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'enum': {
      const counts = {};
      for (const r of relevant) {
        const raw = String(r[item.fields[0]] ?? '').trim();
        if (!raw) continue;
        const label = (item.map && item.map[raw]) || raw;
        counts[label] = (counts[label] || 0) + 1;
      }
      if (!Object.keys(counts).length) return null;
      result = `记录 ${days} 天；${countMapToText(counts)}`;
      break;
    }
    case 'symptoms': {
      const counts = {};
      for (const r of relevant) {
        for (const s of parseList(r.symptoms)) counts[s] = (counts[s] || 0) + 1;
      }
      if (!Object.keys(counts).length) return null;
      result = `记录 ${days} 天；${countMapToText(counts, '次', 20)}`;
      break;
    }
    case 'supplement': {
      const counts = {};
      for (const r of relevant) {
        for (const s of parseList(r.supplement_record)) counts[s] = (counts[s] || 0) + 1;
      }
      if (!Object.keys(counts).length) return null;
      result = `记录 ${days} 天；${countMapToText(counts, '次', 20)}`;
      break;
    }
    case 'stool': {
      let total = 0;
      let hasCount = false;
      const consist = {};
      const colors = {};
      const legacy = {};
      for (const r of relevant) {
        const parsed = parseJson(r.stool_record);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          const c = Number(parsed.count);
          if (Number.isFinite(c)) { total += c; hasCount = true; }
          if (parsed.consistency) {
            const k = STOOL_CONSISTENCY[parsed.consistency] || String(parsed.consistency);
            consist[k] = (consist[k] || 0) + 1;
          }
          if (parsed.color) {
            const k = STOOL_COLOR[parsed.color] || String(parsed.color);
            colors[k] = (colors[k] || 0) + 1;
          }
        } else if (hasValue(r.stool)) {
          const k = plainText(r.stool, 20);
          legacy[k] = (legacy[k] || 0) + 1;
        }
      }
      const parts = [`记录 ${days} 天`];
      if (hasCount) parts.push(`共 ${fmtNum(total)} 次`);
      if (Object.keys(consist).length) parts.push(`便质：${countMapToText(consist)}`);
      if (Object.keys(colors).length) parts.push(`颜色：${countMapToText(colors)}`);
      if (Object.keys(legacy).length) parts.push(`记录：${countMapToText(legacy, '天', 8)}`);
      result = parts.join('；');
      break;
    }
    case 'sleep': {
      const vals = relevant.map((r) => ({ n: numOf(r.sleep_hours) })).filter((x) => x.n !== null);
      const qCounts = {};
      for (const r of relevant) {
        if (!hasValue(r.sleep_quality)) continue;
        const raw = String(r.sleep_quality).trim();
        const k = SLEEP_QUALITY[raw] || raw;
        qCounts[k] = (qCounts[k] || 0) + 1;
      }
      const parts = [];
      if (vals.length) parts.push(numericSummary(vals, '小时'));
      if (Object.keys(qCounts).length) parts.push(`质量：${countMapToText(qCounts)}`);
      const lastRangeRow = [...relevant].reverse().find((r) => sleepRangeOf(r));
      if (lastRangeRow) parts.push(`最近时段 ${sleepRangeOf(lastRangeRow)}`);
      if (!parts.length) return null;
      result = parts.join('；');
      break;
    }
    case 'exercise': {
      const typeCounts = {};
      const durs = relevant.map((r) => numOf(r.exercise_duration)).filter((n) => n !== null);
      const intensityCounts = {};
      for (const r of relevant) {
        if (hasValue(r.exercise_type)) {
          const k = plainText(r.exercise_type, 20);
          typeCounts[k] = (typeCounts[k] || 0) + 1;
        }
        if (hasValue(r.exercise_intensity)) {
          const k = plainText(r.exercise_intensity, 10);
          intensityCounts[k] = (intensityCounts[k] || 0) + 1;
        }
      }
      const parts = [`记录 ${days} 天`];
      if (durs.length) {
        const total = durs.reduce((a, b) => a + b, 0);
        parts.push(`累计 ${fmtNum(total)} 分钟`, `平均 ${fmtNum(total / durs.length)} 分钟/次`);
      }
      if (Object.keys(typeCounts).length) parts.push(`类型：${countMapToText(typeCounts)}`);
      if (Object.keys(intensityCounts).length) parts.push(`强度：${countMapToText(intensityCounts)}`);
      result = parts.join('；');
      break;
    }
    case 'mood': {
      const counts = {};
      for (const r of relevant) {
        const m = numOf(r.mood);
        if (m === null) continue;
        const k = MOOD_LABELS[String(Math.round(m))] || String(m);
        counts[k] = (counts[k] || 0) + 1;
      }
      if (!Object.keys(counts).length) {
        result = `记录 ${days} 天（仅备注）`;
      } else {
        result = `记录 ${days} 天；${countMapToText(counts)}`;
      }
      break;
    }
    case 'plan': {
      const latestRow = [...relevant].reverse().find((r) => hasValue(r.plan_text) || hasValue(r.plan_date));
      let latest = '';
      if (latestRow) {
        if (hasValue(latestRow.plan_text)) latest = plainText(latestRow.plan_text, 30);
        else if (hasValue(latestRow.plan_date)) latest = `计划日期 ${String(latestRow.plan_date).slice(0, 10)}`;
      }
      const doneDays = relevant.filter((r) => isDoneFlag(r.is_plan_done)).length;
      result = `记录 ${days} 天${latest ? `；最近：${latest}` : ''}${doneDays ? `；已完成 ${doneDays} 天` : ''}`;
      break;
    }
    case 'plain_text':
    case 'intimacy': {
      const latest = [...relevant].reverse().map((r) => {
        if (item.kind === 'intimacy') return formatDailyItem(item, r, recordNotesOf(r));
        const raw = r[item.fields[0]];
        return hasValue(raw) ? plainText(raw, 30) : '';
      }).find(Boolean) || '';
      result = latest ? `记录 ${days} 天；最近：${latest}` : `记录 ${days} 天`;
      break;
    }
    default: {
      if (!customType) return null;
      if (customType.kind === 'number') {
        const vals = relevant.map((r) => ({ n: numOf(customValueOf(r, customType.id)) })).filter((x) => x.n !== null);
        if (!vals.length) return null;
        days = vals.length;
        result = numericSummary(vals, customType.unit || '');
      } else {
        const counts = {};
        for (const r of relevant) {
          const v = customValueOf(r, customType.id);
          if (v === undefined) continue;
          const k = plainText(v, 30);
          if (!k) continue;
          counts[k] = (counts[k] || 0) + 1;
        }
        if (!Object.keys(counts).length) return null;
        result = `记录 ${days} 天；${countMapToText(counts, '次', 12)}`;
      }
      break;
    }
  }

  if (!result) return null;
  return { label: item.label, result, days, latestDate };
}

function formatCustomDaily(customType, value) {
  if (value === undefined) return '';
  const raw = typeof value === 'string' ? value.trim() : value;
  if (raw === '' || raw === null || raw === undefined) return '';
  if (customType.kind === 'number') {
    const n = numOf(raw);
    if (n === null) return '';
    return `${customType.name} ${withUnit(n, customType.unit || '')}`;
  }
  return `${customType.name} ${plainText(raw, 40)}`;
}

function gestationalText(pregnancy, date) {
  if (!pregnancy) return '—';
  let lmp = pregnancy.last_period_date;
  if (!lmp && pregnancy.due_date) lmp = calculateLmpFromDueDate(pregnancy.due_date);
  if (!lmp) return '—';
  // calculateGestationalAge 对「早于末次月经」返回 totalDays=0（安全值，不暴露负数），
  // 这里先按日期字符串挡掉，避免把孕前记录写成「孕0周+0天」。
  if (date && String(date) < String(lmp).slice(0, 10)) return '未孕';
  const age = calculateGestationalAge(lmp, date);
  if (!age || !age.valid) return '—';
  return `孕${age.weeks}周+${age.days}天`;
}

/** 产检孕周：优先按末次月经/预产期重算，算不出来（或日期早于 LMP）时回退产检行自带的周/天 */
function checkupGestationalText(pregnancy, checkup) {
  const d = String((checkup && checkup.checkup_date) || '').slice(0, 10);
  const calc = gestationalText(pregnancy, d);
  if (calc && calc !== '—' && calc !== '未孕') return calc;
  const w = numOf(checkup && checkup.gestational_week);
  // 日期早于末次月经且产检行没填有效孕周（0/空）时保持「未孕」，不冒充孕0周
  if (calc === '未孕' && (w === null || w <= 0)) return '未孕';
  if (w !== null && w >= 0) {
    const day = numOf(checkup && checkup.gestational_day);
    return `孕${fmtNum(w)}周${day !== null && day > 0 ? `+${fmtNum(day)}天` : '+0天'}`;
  }
  return calc || '—';
}

/** 「三、产检记录」的检查记录与备注列：把产检表的可读字段拼成一段，没填任何项返回占位。
 *  hidden 为当前设备隐藏的记录项：产检里同名字段（体重/血压/胎心/宫高/腹围）也一并不导出。 */
function formatCheckupDetails(c, hidden) {
  const row = c || {};
  const h = hidden instanceof Set ? hidden : new Set(Array.isArray(hidden) ? hidden : []);
  const parts = [];
  if (!h.has('weight') && numOf(row.weight) !== null) parts.push(`体重 ${withUnit(numOf(row.weight), 'kg')}`);
  if (!h.has('blood_pressure') && hasValue(row.blood_pressure)) parts.push(`血压 ${plainText(row.blood_pressure, 24)}`);
  if (!h.has('fetal_heart_rate') && numOf(row.fetal_heart_rate) !== null) parts.push(`胎心 ${withUnit(numOf(row.fetal_heart_rate), 'bpm')}`);
  if (!h.has('fundal_height') && numOf(row.fundal_height) !== null) parts.push(`宫高 ${withUnit(numOf(row.fundal_height), 'cm')}`);
  if (!h.has('abdominal_girth') && numOf(row.abdominal_circumference) !== null) parts.push(`腹围 ${withUnit(numOf(row.abdominal_circumference), 'cm')}`);
  if (hasValue(row.notes)) parts.push(`备注 ${plainText(row.notes, 120)}`);
  return parts.join('；') || '—';
}

function rowLine(cells) {
  const arr = Array.isArray(cells) ? cells.slice(0, 4) : [cells];
  while (arr.length < 4) arr.push('');
  return arr.map((c) => escapeCsv(c == null ? '' : c)).join(',');
}

/**
 * 生成统计与每日清单 CSV。
 *
 * @param {object} input
 * @param {Array<object>} input.rows daily_record 行（record_date 升序或任意序均可，内部按日期分组）
 * @param {object|null} input.pregnancy pregnancy 行（last_period_date / due_date / baby_name）
 * @param {Array<object>} input.customTypes 自定义记录定义（{id,name,kind,unit}）
 * @param {Array<string>} input.hiddenTypes 当前设备隐藏的记录项 type / 自定义 id
 * @param {Array<object>} input.checkups 产检行（checkup_date / checkup_type / hospital）
 * @param {Array<object>} input.diaries 日记行（entry_date / title）
 * @param {string} input.today YYYY-MM-DD
 * @param {string} [input.dateFrom]
 * @param {string} [input.dateTo]
 * @returns {{ lines: string[], dayCount: number, summaryCount: number, dailyOnlyDays: number, checkupCount: number, diaryCount: number }}
 */
function buildStatsExport(input = {}) {
  const rowsAll = Array.isArray(input.rows) ? input.rows : [];
  const hidden = new Set((Array.isArray(input.hiddenTypes) ? input.hiddenTypes : []).map((x) => String(x).trim()).filter(Boolean));
  const dateFrom = input.dateFrom || '';
  const dateTo = input.dateTo || '';
  const inRange = (d) => {
    if (!d) return false;
    if (dateFrom && d < dateFrom) return false;
    if (dateTo && d > dateTo) return false;
    return true;
  };
  // 全孕期行：先排序但不按日期过滤，用于计算「较孕期首条」体重基准与跨时段统计；
  // 统计汇总与每日清单再只取所选日期范围内的记录。
  const allRows = rowsAll
    .filter((r) => r && String(r.record_date || '').slice(0, 10))
    .slice()
    .sort((a, b) => String(a.record_date).localeCompare(String(b.record_date)));
  const rows = allRows.filter((r) => inRange(String(r.record_date || '').slice(0, 10)));
  const firstWeightRow = allRows.find((r) => numOf(r.weight) !== null);
  const weightBaseline = firstWeightRow
    ? { kg: numOf(firstWeightRow.weight), date: String(firstWeightRow.record_date || '').slice(0, 10) }
    : null;

  const visibleItems = ITEMS.filter((it) => !hidden.has(it.type));
  const customTypes = (Array.isArray(input.customTypes) ? input.customTypes : [])
    .filter((t) => t && t.id && t.name && !hidden.has(t.id));
  const customItems = customTypes.map((t) => ({
    type: t.id,
    label: String(t.name),
    kind: 'custom',
    fields: [],
    customType: t,
  }));

  // ── 一、统计汇总 ──────────────────────────────────────────────
  const summaryRows = [];
  for (const item of visibleItems) {
    const s = buildSummaryForItem(item, rows, null, { weightBaseline });
    if (s) summaryRows.push(s);
  }
  for (const item of customItems) {
    const s = buildSummaryForItem(item, rows, item.customType);
    if (s) summaryRows.push(s);
  }

  // ── 二、每日记录清单 ──────────────────────────────────────────
  /** @type {Map<string, Array<{label:string,text:string}>>} */
  const dayMap = new Map();
  const addDayItem = (date, text) => {
    if (!text) return;
    const d = String(date || '').slice(0, 10);
    if (!inRange(d)) return;
    if (!dayMap.has(d)) dayMap.set(d, []);
    dayMap.get(d).push(text);
  };

  let dailyOnlyDays = 0;
  for (const row of rows) {
    const d = String(row.record_date || '').slice(0, 10);
    if (!d) continue;
    const notes = recordNotesOf(row);
    const before = (dayMap.get(d) || []).length;
    for (const item of visibleItems) {
      if (!itemHasData(item, row, notes)) continue;
      const text = formatDailyItem(item, row, notes)
        || (notes[item.type] ? `${item.label}（备注：${plainText(notes[item.type], 40)}）` : '');
      if (text) addDayItem(d, text);
    }
    for (const ct of customTypes) {
      const text = formatCustomDaily(ct, customValueOf(row, ct.id));
      if (!text) continue;
      const note = notes[ct.id] ? plainText(notes[ct.id], 40) : '';
      addDayItem(d, note ? `${text}（备注：${note}）` : text);
    }
    if ((dayMap.get(d) || []).length > before) dailyOnlyDays++;
  }

  const checkups = (Array.isArray(input.checkups) ? input.checkups : [])
    .filter((c) => c && inRange(String(c.checkup_date || '').slice(0, 10)));
  let checkupCount = 0;
  for (const c of checkups) {
    const d = String(c.checkup_date || '').slice(0, 10);
    const rawType = hasValue(c.checkup_type) ? plainText(c.checkup_type, 30) : '常规产检';
    const type = CHECKUP_TYPE_LABELS[rawType] || rawType;
    const hospital = hasValue(c.hospital) ? plainText(c.hospital, 30) : '';
    addDayItem(d, `产检（${type}${hospital ? ' · ' + hospital : ''}）`);
    checkupCount++;
  }

  // 参考区间提醒：只覆盖有公认参考区间的血压 / 血糖 / 胎心，按天逐条列；隐藏的记录项不参与
  const refAlerts = [];
  const measuredTypes = new Set();
  for (const row of rows) {
    const d = String(row.record_date || '').slice(0, 10);
    for (const def of REF_ALERT_DEFS) {
      if (hidden.has(def.type)) continue;
      const n = numOf(row[def.field]);
      if (n === null) continue;
      measuredTypes.add(def.type);
      const verdict = judgeRefValue(def, n);
      if (verdict === 'ok') continue;
      refAlerts.push({
        date: d,
        label: def.label,
        value: n,
        unit: def.unit,
        text: verdict === 'high' ? def.highText : def.lowText,
      });
    }
  }
  // 同一天多项越界按 REF_ALERT_DEFS 顺序排（血压→血糖→胎心），日期按升序
  refAlerts.sort((a, b) => a.date.localeCompare(b.date));

  const diaries = (Array.isArray(input.diaries) ? input.diaries : [])
    .filter((e) => e && inRange(String(e.entry_date || '').slice(0, 10)));
  let diaryCount = 0;
  for (const e of diaries) {
    const d = String(e.entry_date || '').slice(0, 10);
    const title = hasValue(e.title) ? plainText(e.title, 40) : '无标题';
    addDayItem(d, `日记《${title}》`);
    diaryCount++;
  }

  const dates = Array.from(dayMap.keys()).sort();
  const dayCount = dates.length;
  const pregnancy = input.pregnancy || null;
  const today = input.today || '';

  const lines = [];
  lines.push(rowLine([`孕程记 · 统计汇总与每日记录清单`, '', '', '']));
  lines.push(rowLine([
    '孕期',
    pregnancy && hasValue(pregnancy.baby_name) ? plainText(pregnancy.baby_name, 30) : '未命名',
    '末次月经',
    pregnancy && hasValue(pregnancy.last_period_date) ? String(pregnancy.last_period_date).slice(0, 10) : '—',
  ]));
  lines.push(rowLine([
    '预产期',
    pregnancy && hasValue(pregnancy.due_date) ? String(pregnancy.due_date).slice(0, 10) : '—',
    '导出日期',
    today,
  ]));
  lines.push(rowLine([
    '统计范围',
    (dateFrom || dateTo) ? `${dateFrom || '最早'} ~ ${dateTo || '至今'}` : '孕期全部记录',
    '涉及天数',
    String(dayCount),
  ]));
  lines.push(rowLine(['产检记录', `${checkupCount} 次`, '日记', `${diaryCount} 篇`]));
  lines.push(rowLine(['', '', '', '']));

  lines.push(rowLine(['【一、统计汇总】', '', '', '']));
  lines.push(rowLine(['统计项', '统计结果', '记录天数', '最近记录']));
  if (summaryRows.length) {
    for (const s of summaryRows) lines.push(rowLine([s.label, s.result, String(s.days), s.latestDate || '']));
  } else {
    lines.push(rowLine(['（暂无统计项）', '', '', '']));
  }
  lines.push(rowLine(['', '', '', '']));

  lines.push(rowLine(['【二、每日记录清单】', '', '', '']));
  lines.push(rowLine(['日期', '孕周', '记录项数', '记录了哪些']));
  if (dates.length) {
    for (const d of dates) {
      const items = dayMap.get(d) || [];
      lines.push(rowLine([d, gestationalText(pregnancy, d), String(items.length), items.join('；')]));
    }
  } else {
    lines.push(rowLine(['（暂无记录）', '', '', '']));
  }
  lines.push(rowLine(['', '', '', '']));

  lines.push(rowLine(['【三、产检记录】', '', '', '']));
  lines.push(rowLine(['日期', '孕周', '产检类型 / 医院', '检查记录与备注']));
  if (checkups.length) {
    for (const c of checkups) {
      const d = String(c.checkup_date || '').slice(0, 10);
      const rawType = hasValue(c.checkup_type) ? plainText(c.checkup_type, 30) : '常规产检';
      const type = CHECKUP_TYPE_LABELS[rawType] || rawType;
      const hospital = hasValue(c.hospital) ? plainText(c.hospital, 30) : '';
      lines.push(rowLine([
        d,
        checkupGestationalText(pregnancy, c),
        `${type}${hospital ? ' · ' + hospital : ''}`,
        formatCheckupDetails(c, hidden),
      ]));
    }
  } else {
    lines.push(rowLine(['（暂无产检记录）', '', '', '']));
  }
  lines.push(rowLine(['', '', '', '']));

  lines.push(rowLine(['【四、参考区间提醒】', '', '', '']));
  lines.push(rowLine(['日期', '孕周', '指标', '数值与提示']));
  if (refAlerts.length) {
    for (const a of refAlerts) {
      lines.push(rowLine([
        a.date,
        gestationalText(pregnancy, a.date),
        a.label,
        `${withUnit(a.value, a.unit)}，${a.text}`,
      ]));
    }
  } else {
    lines.push(rowLine([
      measuredTypes.size > 0
        ? '（已记录的可判读指标均在参考区间内）'
        : '（本次没有可列出的参考区间提醒；未测项目不代表正常）',
      '', '', '',
    ]));
  }
  lines.push(rowLine(['', '', '', '']));

  const hiddenCount = hidden.size;
  const note = hiddenCount > 0
    ? '按当前设备的记录项显示设置导出：已隐藏的记录项不包含在统计汇总、每日记录清单与参考区间提醒中；如需导出请先在记录页重新显示。统计口径与 App「统计」页一致；每日清单含当天有记录的全部项目（每日记录、自定义条目、产检、日记）；产检记录单独一段列出当次产检的检查数值与备注；数值汇总里的「较孕期首条」以全孕期第一条记录为基准，不受所选时段影响；参考区间提醒为日常参考提示（压线即报），仅作记录整理，不替代医生判断。'
    : '统计口径与 App「统计」页一致；每日清单含当天有记录的全部项目（每日记录、自定义条目、产检、日记）；产检记录单独一段列出当次产检的检查数值与备注；数值汇总里的「较孕期首条」以全孕期第一条记录为基准，不受所选时段影响；参考区间提醒为日常参考提示（压线即报），仅作记录整理，不替代医生判断。';
  lines.push(rowLine(['说明', note, '', '']));

  return {
    lines,
    dayCount,
    summaryCount: summaryRows.length,
    dailyOnlyDays,
    checkupCount,
    diaryCount,
    alertCount: refAlerts.length,
  };
}

module.exports = {
  buildStatsExport,
  // 以下导出供单测直接验证纯函数
  _internal: {
    ITEMS,
    parseList,
    formatDailyItem,
    buildSummaryForItem,
    gestationalText,
    recordNotesOf,
    sleepRangeOf,
    checkupGestationalText,
    formatCheckupDetails,
    judgeRefValue,
    REF_ALERT_DEFS,
  },
};