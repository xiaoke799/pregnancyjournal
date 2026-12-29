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
  { type: 'sleep', label: '睡眠', kind: 'sleep', fields: ['sleep_hours', 'sleep_quality'] },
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
  { type: 'plan', label: '计划', kind: 'plain_text', fields: ['plan_text'] },
  { type: 'intimacy', label: '爱爱', kind: 'intimacy', fields: ['intimacy_record', 'intimacy_note'] },
  // daily_record.note 是记录页的「日记/备注」；与日记页的 diary_entry 不是同一张表
  { type: 'note', label: '日记/备注', kind: 'note', fields: ['note'] },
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

function itemHasData(item, row, notes) {
  if (item.kind === 'custom') {
    return customValueOf(row, item.type) !== undefined || !!(notes && notes[item.type]);
  }
  if (item.kind === 'stool') {
    if (hasValue(row.stool_record)) return true;
    return hasValue(row.stool);
  }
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
      if (hours === null && !q) return '';
      if (hours !== null && q) text = `睡眠 ${fmtNum(hours)} 小时（${q}）`;
      else if (hours !== null) text = `睡眠 ${fmtNum(hours)} 小时`;
      else text = `睡眠 ${q}`;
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
    case 'plain_text': {
      const raw = r[item.fields[0]];
      if (!hasValue(raw)) return '';
      text = `${item.label} ${plainText(raw, 50)}`;
      break;
    }
    case 'note': {
      if (!hasValue(r.note)) return '';
      text = `日记/备注 ${plainText(r.note, 50)}`;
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
function buildSummaryForItem(item, rows, customType) {
  if (item.kind === 'note') return null;
  const relevant = rows.filter((r) => itemHasData(item, r, recordNotesOf(r)));
  if (!relevant.length) return null;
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
  return { label: item.label, result, days };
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
  const rows = rowsAll
    .filter((r) => r && inRange(String(r.record_date || '').slice(0, 10)))
    .slice()
    .sort((a, b) => String(a.record_date).localeCompare(String(b.record_date)));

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
    const s = buildSummaryForItem(item, rows, null);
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
  lines.push(rowLine(['统计项', '统计结果', '记录天数', '']));
  if (summaryRows.length) {
    for (const s of summaryRows) lines.push(rowLine([s.label, s.result, String(s.days), '']));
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

  const hiddenCount = hidden.size;
  const note = hiddenCount > 0
    ? '按当前设备的记录项显示设置导出：已隐藏的记录项不包含在统计汇总与每日记录清单中；如需导出请先在记录页重新显示。统计口径与 App「统计」页一致；每日清单含当天有记录的全部项目（每日记录、自定义条目、产检、日记）。本文件仅作记录整理，不替代医生判断。'
    : '统计口径与 App「统计」页一致；每日清单含当天有记录的全部项目（每日记录、自定义条目、产检、日记）。本文件仅作记录整理，不替代医生判断。';
  lines.push(rowLine(['说明', note, '', '']));

  return {
    lines,
    dayCount,
    summaryCount: summaryRows.length,
    dailyOnlyDays,
    checkupCount,
    diaryCount,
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
  },
};