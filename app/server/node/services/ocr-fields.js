'use strict';

/**
 * 检查单 OCR 文本 → 可写入「日常记录」的结构化字段（2026-12-25）。
 *
 * 设计口径：
 *   · 纯函数、无 IO，输入是 ocr-engine / ocr-pdf 产出的文字（行间 \n），输出 { record_date, items }；
 *   · 只做「报告单上明确写出的数值/文本」的抽取，不做医学判断，也不补全没写的项目；
 *   · 所有字段都必须通过量程校验（防止把参考区间、序号、孕周当成结果）；
 *   · 每个字段带 label / unit / kind / raw（原文片段），前端确认弹窗可逐项勾选、改值后再保存；
 *   · 孕囊三径复用 services/gestational-sac.js 的规范化口径，均值交给后端写入；
 *   · 支持常见 OCR 混淆（O→0、l/I→1、小数中间夹空格）、全角数字、孕囊/妊囊/妊娠囊、
 *     跨行折断的「孕囊」；
 *   · 兼容数字 PDF / 表格版检验单：`血红蛋白(HGB)(g/L) 112`、`TSH 促甲状腺素 2.35`、
 *     `体重(kg) 58.6` 这类「标签 + 括号缩写/单位 + 结果」的排法；
 *   · 兼容糖耐（OGTT）报告：`葡萄糖（空腹） / 一小时葡萄糖 / 葡萄糖[2小时] / 60′ / 120)`。
 */

const sac = require('./gestational-sac');

// OCR 数字 token：至少以数字开头；允许 O/o 的常见误识别（如 1O8、1O、5.1O），
// 以及 I/l/| 的误识别（如 1|2）——但 I/l/| 后面紧跟字母或 `/` 时属于单位（IU/L、mIU/mL 等），
// 不能吞进数字里：`LH 5.6IU/L` 曾因此被解析成 5.61、`HCG 5000IU/L` 被解析成 50001。
// 交给 parseNum 修正。'1O8' 不会被普通 \d+ 截成 '1'。
const NUM_CORE = '[0-9](?:[0-9Oo]|[Il|](?![A-Za-z/]))*(?:\\.[0-9Oo](?:[0-9Oo]|[Il|](?![A-Za-z/]))*)?';
const NUM = `(${NUM_CORE})`;

// 标签和结果之间允许出现的「括号注释」：单位 (g/L)/(ng/mL)/% 或缩写 (HGB)/(HbA1c)/(TSH)。
// 必须至少含一个拉丁字母或 %，所以 (118/76)、(2026) 这类纯数字括号不会被吞掉。
const BRACKET_ANN = String.raw`(?:\(\s*(?=[^()\n]*[A-Za-z%μµ])[A-Za-z0-9%‰/\-\.·μµ°\s\^]{1,24}\)|\[\s*(?=[^\[\]\n]*[A-Za-z%μµ])[A-Za-z0-9%‰/\-\.·μµ°\s\^]{1,24}\])`;

function escapeRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 标签之后、结果数值之前的通用间隔：
 *   `(HGB)：112` / `(g/L) 112` / `比值 5.2` / `：约 112` / `↑ 0.38` / `TSH 促甲状腺素 2.35`。
 * 只放行已知的同义标签与单位/缩写括号，**不会**跳过「参考范围」去抓参考区间的数字。
 */
function valueGap(aliases) {
  const alts = Array.from(new Set((aliases || []).filter(Boolean)))
    .sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const aliasOpt = alts ? `(?:${alts})?` : '';
  return String.raw`\s*[\)\]】]?\s*(?:${BRACKET_ANN}\s*)*${aliasOpt}\s*(?:${BRACKET_ANN}\s*)*[:=]?\s*(?:[↑↓]|(?<![A-Za-z])[HL](?![A-Za-z]))?\s*(?:约)?\s*(?:测定结果|检验结果|结果|比值|测定|含量|浓度|值)?\s*(?:${BRACKET_ANN}\s*)?`;
}

const META = {
  gestational_sac_size: { label: '孕囊大小', unit: 'mm', kind: 'sac' },
  gestational_sac: { label: '孕囊平均直径', unit: 'mm', kind: 'number' },
  fetal_heart_rate: { label: '胎心率', unit: 'bpm', kind: 'number' },
  weight: { label: '体重', unit: 'kg', kind: 'number' },
  blood_pressure_systolic: { label: '收缩压', unit: 'mmHg', kind: 'number' },
  blood_pressure_diastolic: { label: '舒张压', unit: 'mmHg', kind: 'number' },
  fundal_height: { label: '宫高', unit: 'cm', kind: 'number' },
  abdominal_girth: { label: '腹围', unit: 'cm', kind: 'number' },
  fetal_position: { label: '胎位', unit: '', kind: 'text' },
  cervical_length: { label: '宫颈长度', unit: 'mm', kind: 'number' },
  amniotic_fluid_index: { label: '羊水指数', unit: 'cm', kind: 'number' },
  umbilical_sd: { label: '脐动脉 S/D', unit: '', kind: 'number' },
  fetal_weight_est: { label: '胎儿估重', unit: 'g', kind: 'number' },
  hemoglobin: { label: '血红蛋白', unit: 'g/L', kind: 'number' },
  hba1c: { label: '糖化血红蛋白', unit: '%', kind: 'number' },
  blood_glucose_fasting: { label: '空腹血糖', unit: 'mmol/L', kind: 'number' },
  blood_glucose_1h: { label: '餐后1小时血糖', unit: 'mmol/L', kind: 'number' },
  blood_glucose_2h: { label: '餐后2小时血糖', unit: 'mmol/L', kind: 'number' },
  tsh: { label: '促甲状腺激素 (TSH)', unit: 'mIU/L', kind: 'number' },
  ferritin: { label: '铁蛋白', unit: 'ng/mL', kind: 'number' },
  vitamin_d: { label: '25-羟维生素D', unit: 'ng/mL', kind: 'number' },
  bile_acid: { label: '总胆汁酸', unit: 'μmol/L', kind: 'number' },
  uric_acid: { label: '尿酸', unit: 'μmol/L', kind: 'number' },
  hcg_value: { label: 'HCG', unit: 'mIU/mL', kind: 'number' },
  progesterone: { label: '孕酮', unit: 'ng/mL', kind: 'number' },
  estradiol: { label: '雌二醇', unit: 'pg/mL', kind: 'number' },
  lh: { label: '促黄体生成素 (LH)', unit: 'mIU/mL', kind: 'number' },
};

const FIELD_ORDER = Object.keys(META);

function normalizeText(raw) {
  return String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/[\u3000\t\u00a0]/g, ' ')
    .replace(/㎜/g, 'mm')
    .replace(/㎝/g, 'cm')
    .replace(/[−–—]/g, '-')
    // OCR 有时把小数点后的数字拆开（「5. 4」「5 .4」），在数字之间收紧成 5.4
    .replace(/(\d)\s*\.\s+(?=\d)/g, '$1.');
}

function parseNum(token) {
  if (token == null) return NaN;
  const s = String(token).trim().replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  if (!/^\d+(?:\.\d+)?$/.test(s)) return NaN;
  return Number(s);
}

function round(v, digits = 2) {
  const p = 10 ** digits;
  return Math.round(v * p) / p;
}

function inRange(v, min, max) {
  return Number.isFinite(v) && v >= min && v <= max;
}

function makeItem(key, value, raw) {
  const meta = META[key];
  if (!meta) return null;
  if (key === 'gestational_sac_size') {
    const r = sac.normalizeSacSize(value);
    if (!r.ok || r.empty) return null;
    return {
      key, label: meta.label, value: r.value, unit: meta.unit, kind: meta.kind,
      display: `${r.value} mm`, mean: r.mean, raw: String(raw || '').slice(0, 120),
    };
  }
  if (meta.kind === 'number') {
    const n = typeof value === 'number' ? value : parseNum(value);
    if (!Number.isFinite(n)) return null;
    const v = round(n, 2);
    return {
      key, label: meta.label, value: v, unit: meta.unit, kind: meta.kind,
      display: meta.unit ? `${v} ${meta.unit}` : String(v), raw: String(raw || '').slice(0, 120),
    };
  }
  const text = String(value == null ? '' : value).trim();
  if (!text) return null;
  return {
    key, label: meta.label, value: text, unit: meta.unit, kind: meta.kind,
    display: text, raw: String(raw || '').slice(0, 120),
  };
}

/** 把中文之间的空格去掉（OCR 有时会把「血 红 蛋 白」拆开），但保留数字/英文两侧的空格 */
function tightCjk(line) {
  return String(line || '').replace(/(?<=[\u4e00-\u9fff])\s+(?=[\u4e00-\u9fff])/g, '');
}

function validIsoDate(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (!Number.isInteger(y) || y < 2000 || y > 2100) return null;
  if (!Number.isInteger(m) || m < 1 || m > 12) return null;
  if (!Number.isInteger(d) || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// 4 位年份或 2 位年份（检验单常见 23-11-25 → 2023-11-25）；日期里 O/o/I/l/| 常被误认
const DATE_SRC = String.raw`(20\d{2}|\d{2})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?`;
const DATE_AT_START_RE = new RegExp(`^\\s*[:：]?\\s*${DATE_SRC}`);

function normalizeDateMatch(m) {
  let y = m[1];
  if (y.length === 2) y = String(2000 + Number(y));
  return validIsoDate(y, m[2], m[3]);
}

function extractDate(lines) {
  const list = Array.isArray(lines) ? lines : [];
  const pat = new RegExp(`\\b${DATE_SRC}`);
  // 日期里的 0/1 也常被 OCR 认成 O/o/I/l；中文标签与其它英文不受影响，只做字符替换再匹配
  const fixDigits = (s) => String(s).replace(/[Oo]/g, '0').replace(/[Il|]/g, '1');
  // 检查/采样日期优先；报告日期只作为没有检查日期时的候选（同一张单子可能出现多个日期）
  const groups = [
    ['检查日期', '检验日期', '超声日期', '就诊日期', '检查时间', '检验时间', '采集时间', '采集日期', '采样时间', '采样日期', '送检时间', '送检日期', '检测日期', '试验日期'],
    ['报告日期', '报告时间', '审核时间', '审核日期', '出具日期', '打印时间'],
  ];
  for (const labels of groups) {
    // 用显式下标而不是 list.indexOf(rawLine)：表格里出现两条相同标签行时，
    // indexOf 永远指向第一条，会把前一页的日期串到后一页。
    for (let li = 0; li < list.length; li++) {
      const rawLine = list[li];
      const line = fixDigits(rawLine);
      for (const label of labels) {
        const idx = line.indexOf(label);
        if (idx < 0) continue;
        const tail = line.slice(idx + label.length);
        const m = tail.match(pat);
        if (m) {
          const iso = normalizeDateMatch(m);
          if (iso) return iso;
        }
        // 表格版 PDF：标签与数值分属两个单元格（「检验日期：」下一行才是 2026-12-21）
        if (!/\d/.test(tail.replace(/[OoIl|]/g, ''))) {
          for (let k = 1; k <= 2 && li + k < list.length; k++) {
            const next = fixDigits(list[li + k] || '');
            const nm = next.match(DATE_AT_START_RE);
            if (nm) {
              const iso = normalizeDateMatch(nm);
              if (iso) return iso;
            }
            if (next.trim()) break; // 只允许紧邻的下一行，避免串到别的字段
          }
        }
      }
    }
  }
  return null;
}

/** 在行里按正则找第一组有效候选；validate(m) 返回非空值才算命中（同一行可连续匹配多个候选） */
function findInLines(lines, regex, validate, prefixReject) {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);
  for (const line of lines) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line)) !== null) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      if (prefixReject) {
        const before = line.slice(Math.max(0, m.index - 10), m.index);
        if (prefixReject.test(before)) continue;
      }
      const val = validate(m, line);
      if (val !== undefined && val !== null) return { value: val, raw: line };
    }
  }
  return null;
}

/** 括号写在数值前还是数值后都能取到单位：`体重(kg) 58.6` / `体重 58.6 kg` */
function bracketUnit(matchText) {
  const m = String(matchText || '').match(/[\(\[]\s*(mm|毫米|cm|厘米|kg|公斤|千克|g|克|bpm|mmHg)\s*[\)\]]/i);
  return m ? m[1].toLowerCase() : '';
}

function extractGestationalSac(compact) {
  // 关键词可能是 孕囊 / 妊囊 / 妊娠囊（B 超报告非常常见，「妊」也常被 OCR 认成「振」）；不能匹配到「卵黄囊」
  const kwRe = /[孕妊][娠振]?[囊襄]/g;
  const dimRe = new RegExp(
    `(${NUM_CORE})\\s*[×xX*＊✕]\\s*(${NUM_CORE})(?:\\s*[×xX*＊✕]\\s*(${NUM_CORE}))?\\s*(mm|毫米|cm|厘米|m)?`,
    'i'
  );
  const beforeRe = new RegExp(
    `(${NUM_CORE})\\s*[×xX*＊✕]\\s*(${NUM_CORE})(?:\\s*[×xX*＊✕]\\s*(${NUM_CORE}))?\\s*(mm|毫米|cm|厘米|m)?$`,
    'i'
  );
  const meanRe = new RegExp(
    `(?:平均直径|平均径|直径)\\s*[:=]?\\s*约?\\s*${NUM}\\s*(mm|毫米|cm|厘米)?`,
    'i'
  );
  let m;
  while ((m = kwRe.exec(compact)) !== null) {
    const idx = m.index;
    const kwLen = m[0].length;
    const after = compact.slice(idx + kwLen, idx + kwLen + 40);
    const before = compact.slice(Math.max(0, idx - 36), idx);

    // 1) 「孕囊回声，大小14×13×10mm」或「妊娠囊，大小29X36X16mm」
    const am = after.match(dimRe);
    if (am && am.index <= 12) {
      const between = after.slice(0, am.index);
      if (/^(?:回声)?[\s,，、:：;；.]*(?:大小|测值|测量|大约|约|为|平均)*$/i.test(between)) {
        const item = sacFromMatch(am, compact.slice(idx, idx + kwLen + am.index + am[0].length));
        if (item) return { size: item, mean: null };
      }
    }
    // 2) 「宫内见一大小约2.5*1.3cm孕囊」：尺寸在关键词前面
    const bm = before.match(beforeRe);
    if (bm) {
      const item = sacFromMatch(bm, compact.slice(idx - 36, idx + kwLen).slice(-60));
      if (item) return { size: item, mean: null };
    }
    // 3) 只有平均直径（如「孕囊平均直径约12mm」）
    // 关键词与「直径」之间只允许紧邻的过渡词：真机报告常见「孕囊内见卵黄囊，直径约3mm」
    // 「孕囊内见胚芽，直径约5mm」——这里的直径属于卵黄囊/胚芽，不能当作孕囊平均直径写进记录。
    const mm = after.match(meanRe);
    if (mm && mm.index <= 12) {
      const gap = after.slice(0, mm.index);
      const gapOk = /^(?:回声)?[\s,，、:：;；.]*(?:大小|测值|测量|测定|大约|约|为|平均)*[\s,，、:：;；.]*$/i.test(gap);
      let val = parseNum(mm[1]);
      if (mm[2] && /^(cm|厘米)$/i.test(mm[2])) val *= 10;
      if (gapOk && inRange(val, 1, 120)) {
        const item = makeItem('gestational_sac', round(val, 1), compact.slice(idx, idx + kwLen + mm.index + mm[0].length));
        if (item) return { size: null, mean: item };
      }
    }
  }
  return { size: null, mean: null };
}

function sacFromMatch(m, raw) {
  const unit = m[4] || (m[0].match(/(mm|毫米|cm|厘米|m)\s*$/i) || [])[1] || '';
  const nums = [parseNum(m[1]), parseNum(m[2])];
  if (m[3] !== undefined) nums.push(parseNum(m[3]));
  if (nums.some((n) => !Number.isFinite(n) || n <= 0)) return null;
  const cm = /^(cm|厘米)$/i.test(unit);
  const converted = nums.map((n) => round(cm ? n * 10 : n, 2));
  if (converted.some((n) => n <= 0 || n > sac.SAC_SIZE_MAX_MM)) return null;
  return makeItem('gestational_sac_size', converted.join('×'), raw);
}

// 化验明细：一行一个项目（或双栏表格里被拼到同一行，只要 label 后面紧跟结果即可）
// 2026-12-25 扩充：真实检验单（PDF 表格 / 拍照）常见「标签(HGB)」「标签(g/L)」、
// 「TSH 促甲状腺素」双语列、「25-羟基维生素D3」「糖化血红蛋白比值」等写法，均在 aliases / valueGap 消化。
const LAB_SPECS = [
  {
    key: 'hemoglobin',
    aliases: ['血红蛋白浓度', '血红蛋白测定', '血红蛋白', '血红张白', '血红蛋自', 'HGB', 'Hb'],
    excludePrefix: ['平均红细胞', '红细胞', '糖化'],
    min: 30, max: 250,
  },
  {
    key: 'hba1c',
    aliases: ['糖化血红蛋白', '糖化Hb', 'HbA1c', 'HBA1C', 'GHb'],
    min: 2, max: 20,
  },
  {
    key: 'tsh',
    aliases: ['超敏促甲状腺激素', '促甲状腺激素', '促甲状腺素', 'TSH'],
    min: 0.005, max: 100,
  },
  {
    key: 'ferritin',
    aliases: ['血清铁蛋白', '铁蛋白', 'Ferritin', 'SF'],
    excludePrefix: ['转'],
    min: 1, max: 2000,
  },
  {
    key: 'vitamin_d',
    aliases: [
      '25-羟维生素D3', '25-羟维生素D2', '25-羟维生素D', '25-羟基维生素D3', '25-羟基维生素D2', '25-羟基维生素D',
      '25-羟维生素D3', '25羟基维生素D3', '25羟基维生素D', '25(OH)D3', '25(OH)D2', '25(OH)D',
      '25-OH-VitD3', '25-OH-VitD2', '25-OH-VitD', '25-OH-D3', '25-OH-D2', '25-OH-D', '25OHD',
      '维生素D3', '维生素D2', '维生素D', 'VitD3', 'VitD2', 'VitD',
    ],
    min: 1, max: 150,
    convert: (v, tail) => (isNmolPerL(tail) ? v / 2.5 : v),
  },
  {
    key: 'bile_acid',
    aliases: ['总胆汁酸', '胆汁酸', 'TBA'],
    min: 0, max: 200,
  },
  {
    key: 'uric_acid',
    aliases: ['血尿酸', '尿酸', 'URIC', 'UA'],
    min: 30, max: 1500,
  },
  {
    key: 'hcg_value',
    aliases: ['人绒毛膜促性腺激素', '人绒毛膜促性腺激素β亚基', '总β-HCG', '总βHCG', 'β-HCG', 'βHCG', 'HCG-Beta', 'HCG-β', 'HCG'],
    min: 0.1, max: 1000000,
  },
  {
    key: 'progesterone',
    aliases: ['孕酮', 'PROG', 'Progesterone'],
    min: 0.1, max: 300,
    convert: (v, tail) => (isNmolPerL(tail) ? v / 3.18 : v),
  },
  {
    key: 'estradiol',
    aliases: ['雌二醇', 'Estradiol', 'E2'],
    min: 1, max: 20000,
    convert: (v, tail) => (isPmolPerL(tail) ? v / 3.67 : v),
  },
  {
    key: 'lh',
    aliases: ['促黄体生成素', '黄体生成素', 'LH'],
    min: 0.01, max: 200,
  },
];

// 单位里 OCR 常把 l/I 认成 1、o 认成 0（nmo1/L、pmo1/1），换算判断必须容忍，否则 nmol/L 会被当 ng/mL 直接写库
function isNmolPerL(text) {
  return /n\s*m[o0][l1I]\s*\/\s*[l1I]/i.test(String(text || '')) || /nmol\s*\/\s*l/i.test(String(text || ''));
}
function isPmolPerL(text) {
  return /p\s*m[o0][l1I]\s*\/\s*[l1I]/i.test(String(text || '')) || /pmol\s*\/\s*l/i.test(String(text || ''));
}

for (const spec of LAB_SPECS) {
  spec._aliasRe = new RegExp(`^${valueGap(spec.aliases)}${NUM}`, 'i');
}

function extractLabs(lines) {
  const out = new Map();
  const aliasSpecs = [];
  for (const spec of LAB_SPECS) {
    for (const alias of spec.aliases) aliasSpecs.push({ spec, alias, lower: alias.toLowerCase() });
  }
  // 长别名优先，避免「血红蛋白」抢在「糖化血红蛋白」前面、「维生素D」抢在「维生素D3」前面
  aliasSpecs.sort((a, b) => b.alias.length - a.alias.length);

  for (const rawLine of lines) {
    const line = tightCjk(rawLine);
    const lower = line.toLowerCase();
    for (const { spec, alias, lower: aLow } of aliasSpecs) {
      // 首次命中优先：参考行/页脚重复出现的同名标签不覆盖真实结果
      if (out.has(spec.key)) continue;
      let from = 0;
      while (true) {
        const idx = lower.indexOf(aLow, from);
        if (idx < 0) break;
        from = idx + aLow.length;
        const prefix = line.slice(Math.max(0, idx - 12), idx);
        if (spec.excludePrefix && spec.excludePrefix.some((p) => prefix.endsWith(p) || prefix.includes(p))) continue;
        // 英文缩写必须整词匹配：DUA:702 里的 UA、HELLO 里的 LH、HGBX 都不算
        if (/^[A-Za-z]/.test(alias) && /[A-Za-z]/.test(line[idx - 1] || '')) continue;
        if (/^[A-Za-z]/.test(alias) && /[A-Za-z]/.test(line[idx + alias.length] || '')) continue;
        if (spec.key === 'uric_acid') {
          if (/碱度/.test(line.slice(idx + alias.length, idx + alias.length + 2))) continue;
          if (line[idx - 1] === '尿') continue; // 尿尿酸不是血尿酸
        }
        const tail = line.slice(idx + alias.length);
        const rm = tail.match(spec._aliasRe);
        if (!rm) continue;
        const afterNum = tail.slice(rm[0].length);
        // 「115-150」「115~150」是参考区间，不是结果（结果行是「112 115-150」）
        if (/^\s*[-~～]\s*\d/.test(afterNum)) continue;
        let v = parseNum(rm[1]);
        if (!Number.isFinite(v)) continue;
        const unitTail = afterNum.slice(0, 18);
        const unitCtx = `${rm[0]} ${unitTail}`;
        if (spec.convert) v = spec.convert(v, unitCtx);
        if (!inRange(v, spec.min, spec.max)) continue;
        const item = makeItem(spec.key, round(v, 2), line);
        if (item) {
          out.set(spec.key, item);
          break;
        }
      }
    }
  }

  // 血糖：标签特殊（空腹/1h/2h），单独处理，避免把「随机血糖」当空腹
  const glucoseSpecs = [
    { key: 'blood_glucose_fasting', re: new RegExp(`(?:空腹\\s*(?:血糖|葡萄糖)|FPG)\\s*[:=]?\\s*(?:约)?\\s*${NUM}\\s*(mmol\\s*/\\s*L)?`, 'i'), min: 2, max: 30 },
    { key: 'blood_glucose_1h', re: new RegExp(`(?:餐后\\s*1\\s*(?:小时|h)\\s*(?:血糖)?|服糖后\\s*1\\s*(?:小时|h)\\s*(?:血糖)?|1\\s*(?:小时|h)\\s*血糖)\\s*[:=]?\\s*(?:约)?\\s*${NUM}\\s*(mmol\\s*/\\s*L)?`, 'i'), min: 2, max: 30 },
    { key: 'blood_glucose_2h', re: new RegExp(`(?:餐后\\s*2\\s*(?:小时|h)\\s*(?:血糖)?|服糖后\\s*2\\s*(?:小时|h)\\s*(?:血糖)?|2\\s*(?:小时|h)\\s*血糖)\\s*[:=]?\\s*(?:约)?\\s*${NUM}\\s*(mmol\\s*/\\s*L)?`, 'i'), min: 2, max: 30 },
  ];
  for (const g of glucoseSpecs) {
    if (out.has(g.key)) continue;
    const hit = findInLines(lines, g.re, (m) => {
      const v = parseNum(m[1]);
      if (!inRange(v, g.min, g.max)) return null;
      return round(v, 2);
    });
    if (hit) {
      const item = makeItem(g.key, hit.value, hit.raw);
      if (item) out.set(g.key, item);
    }
  }
  extractOgttGlucose(lines, out);
  return out;
}

/**
 * 糖耐（OGTT）/ 检验单葡萄糖行：真实报告写法五花八门——
 *   `GLU 葡萄糖 5.32`、`一小时葡萄糖 6.54↓`、`葡萄糖（口服后 60′） 9.40`、
 *   `葡萄糖[2小时] 9.2`、`葡萄糖（空腹） 4.46`、`葡萄糖（口服后 8.58 … 120)`。
 * 先按带时间点的标签抽；没带时间点的行（如单独「葡萄糖」）收入 pending，再看相邻行/上下文归属。
 * 只在原有三种标准标签没抽到对应 key 时才补，不改变既有结果。
 */
function extractOgttGlucose(lines, out) {
  const G = String.raw`(?:[葡前]萄(?:糖)?|萄糖)`;
  const CTX = String.raw`(?:口服葡萄糖后|口服后|服糖后|餐后)?`;
  const timeSrc = (kind) => {
    if (kind === 'fast') return String.raw`(?:空腹|0\s*(?:小时|h))`;
    if (kind === '1h') return String.raw`(?:一小时|1\s*(?:小时|h)|60\s*(?:分钟|min|′|'|’))`;
    return String.raw`(?:二小时|两小时|2\s*(?:小时|h)|120\s*(?:分钟|min|′|'|’))`;
  };
  const gap = String.raw`\s*[\)\]）】]?\s*(?:${BRACKET_ANN}\s*)*[:=]?\s*(?:[↑↓]|(?<![A-Za-z])[HL](?![A-Za-z]))?\s*(?:约)?\s*(?:结果|测定结果|检验结果|测定|值)?\s*(?:[\(\[（【]?\s*(?:口服葡萄糖后|口服后|服糖后|餐后)?\s*[\)\]）】]?\s*)?(?:${BRACKET_ANN}\s*)?`;
  const after = (kind) => `${G}\\s*[\\(\\[（【]\\s*${CTX}\\s*${timeSrc(kind)}\\s*[\\)\\]）】]?`;
  const before = (kind) => `${CTX}\\s*${timeSrc(kind)}\\s*(?:血糖|${G})`;
  const standard = (kind) => (kind === 'fast'
    ? `(?:空腹\\s*(?:血糖|${G})|(?:血糖|${G})\\s*空腹|FPG)`
    : `${CTX}\\s*${timeSrc(kind)}\\s*血糖`);
  const specs = [
    { key: 'blood_glucose_fasting', kind: 'fast', re: [standard('fast'), after('fast'), before('fast')] },
    { key: 'blood_glucose_1h', kind: '1h', re: [after('1h'), before('1h'), standard('1h')] },
    { key: 'blood_glucose_2h', kind: '2h', re: [after('2h'), before('2h'), standard('2h')] },
  ];
  const matchedLines = new Set();
  for (const sp of specs) {
    if (out.has(sp.key)) continue;
    for (const src of sp.re) {
      const re = new RegExp(`${src}${gap}${NUM}`, 'i');
      for (let i = 0; i < lines.length; i++) {
        const line = tightCjk(lines[i]);
        const m = line.match(re);
        if (!m) continue;
        const afterNum = line.slice(m.index + m[0].length);
        if (/^\s*[-~～]\s*\d/.test(afterNum)) continue;
        const v = parseNum(m[1]);
        if (!inRange(v, 2, 30)) continue;
        const item = makeItem(sp.key, round(v, 2), line);
        if (item) {
          out.set(sp.key, item);
          matchedLines.add(i);
          break;
        }
      }
      if (out.has(sp.key)) break;
    }
  }

  // 未带时间点的葡萄糖行（例如 OGTT 第一行就写「GLU 葡萄糖 5.32」或换行折断的「口服后」）
  const docText = lines.join('\n');
  const ogttContext = /OGTT|糖耐|葡萄糖耐量|口服葡萄糖/i.test(docText)
    || out.has('blood_glucose_1h') || out.has('blood_glucose_2h');
  if (!ogttContext) return;

  // OGTT 报告常把时间点单独写在行首、不重复「葡萄糖」三个字（「空腹 5.1」「1小时 10.2」「2小时 8.1」）。
  // 只有整份文档已确认是糖耐/OGTT 语境才走这条兜底，避免把普通报告里的「空腹 5.1」等其它指标误当血糖。
  const bareGap = String.raw`\s*(?:血糖|葡萄糖)?\s*[:=]?\s*(?:约)?\s*`;
  const bareSpecs = [
    { key: 'blood_glucose_fasting', kind: 'fast' },
    { key: 'blood_glucose_1h', kind: '1h' },
    { key: 'blood_glucose_2h', kind: '2h' },
  ];
  for (const sp of bareSpecs) {
    if (out.has(sp.key)) continue;
    const re = new RegExp(`(?<!\\d)${timeSrc(sp.kind)}${bareGap}${NUM}`, 'i');
    for (let i = 0; i < lines.length; i++) {
      const line = tightCjk(lines[i]);
      const m = line.match(re);
      if (!m) continue;
      const afterNum = line.slice(m.index + m[0].length);
      if (/^\s*[-~～]\s*\d/.test(afterNum)) continue; // 参考区间（3.9-6.1）不是结果
      if (/^\s*(?:周|天|次|岁|月|年|日|点|人)/.test(afterNum)) continue; // 「空腹 12 周」这类其它指标
      const v = parseNum(m[1]);
      if (!inRange(v, 2, 30)) continue;
      const item = makeItem(sp.key, round(v, 2), line);
      if (item) {
        out.set(sp.key, item);
        matchedLines.add(i);
        break;
      }
    }
  }

  const pending = [];
  const plainRe = new RegExp(`${G}[^0-9\\n]{0,18}?${NUM}`, 'i');
  for (let i = 0; i < lines.length; i++) {
    if (matchedLines.has(i)) continue;
    const line = tightCjk(lines[i]);
    if (!/葡萄糖|萄糖|葡萄|血糖|GLU/i.test(line)) continue;
    const m = line.match(plainRe);
    if (!m) continue;
    const afterNum = line.slice(m.index + m[0].length);
    if (/^\s*[-~～]\s*\d/.test(afterNum)) continue; // 无标签的参考区间行不当作结果
    const v = parseNum(m[1]);
    if (!inRange(v, 2, 30)) continue;
    pending.push({ li: i, value: round(v, 2), raw: line });
  }
  for (const p of pending) {
    let key = null;
    if (/空腹/.test(p.raw)) key = 'blood_glucose_fasting';
    else if (/60\s*(?:分钟|min|′|'|’)|一小时|1\s*小时/.test(p.raw)) key = 'blood_glucose_1h';
    else if (/120\s*(?:分钟|min|′|'|’)|二小时|两小时|2\s*小时/.test(p.raw)) key = 'blood_glucose_2h';
    if (!key) {
      const next = tightCjk(lines[p.li + 1] || '');
      const nm = next.match(/^\s*[\)\]）】]?\s*(60|120)\s*(?:分钟|min|′|'|’)?\s*[\)\]）】]?/);
      if (nm) key = nm[1] === '60' ? 'blood_glucose_1h' : 'blood_glucose_2h';
    }
    if (!key) {
      // 上下文兜底：同一份报告已有其它时间点，按缺哪个时间点补哪个（常见「葡萄糖 5.32」就是空腹）
      if (!out.has('blood_glucose_fasting') && (out.has('blood_glucose_1h') || out.has('blood_glucose_2h'))) key = 'blood_glucose_fasting';
      else if (!out.has('blood_glucose_1h') && out.has('blood_glucose_2h')) key = 'blood_glucose_1h';
      else if (!out.has('blood_glucose_2h') && out.has('blood_glucose_1h')) key = 'blood_glucose_2h';
    }
    if (!key || out.has(key)) continue;
    const item = makeItem(key, p.value, p.raw);
    if (item) out.set(key, item);
  }
}

function extractVitals(lines) {
  const out = new Map();
  const add = (key, value, raw) => { if (!out.has(key)) { const it = makeItem(key, value, raw); if (it) out.set(key, it); } };

  // 体重：必须带 kg/公斤（数值前括号里或数值后均可）；排除胎儿体重、孕前体重、体重指数
  {
    const re = new RegExp(`(?:当前体重|体重)${valueGap()}${NUM}\\s*(?:kg|公斤|千克)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      if (!/(?:kg|公斤|千克)/i.test(m[0])) return null;
      const v = parseNum(m[1]);
      return inRange(v, 25, 250) ? round(v, 1) : null;
    }, /(?:胎儿|估计胎儿|估算胎儿|孕前|标准|理想|目标)\s*$/);
    if (hit) add('weight', hit.value, hit.raw);
  }
  // 血压：优先 118/76 这种双值，其次单独收缩压/舒张压
  {
    const re = new RegExp(`(?:血压|BP)${valueGap()}${NUM}\\s*[\\/／]\\s*${NUM}\\s*(?:mm\\s*Hg|毫米汞柱)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      const s = parseNum(m[1]), d = parseNum(m[2]);
      if (!inRange(s, 60, 250) || !inRange(d, 30, 160) || s <= d) return null;
      return { s: round(s, 0), d: round(d, 0) };
    }, /平均动脉\s*$/);
    if (hit) {
      add('blood_pressure_systolic', hit.value.s, hit.raw);
      add('blood_pressure_diastolic', hit.value.d, hit.raw);
    }
    if (!out.has('blood_pressure_systolic')) {
      const h = findInLines(lines, new RegExp(`(?:收缩压|SBP)${valueGap()}${NUM}\\s*(?:mm\\s*Hg|毫米汞柱)?`, 'i'),
        (m) => { const v = parseNum(m[1]); return inRange(v, 60, 250) ? round(v, 0) : null; });
      if (h) add('blood_pressure_systolic', h.value, h.raw);
    }
    if (!out.has('blood_pressure_diastolic')) {
      const h = findInLines(lines, new RegExp(`(?:舒张压|DBP)${valueGap()}${NUM}\\s*(?:mm\\s*Hg|毫米汞柱)?`, 'i'),
        (m) => { const v = parseNum(m[1]); return inRange(v, 30, 160) ? round(v, 0) : null; });
      if (h) add('blood_pressure_diastolic', h.value, h.raw);
    }
  }
  // 胎心率
  {
    const re = new RegExp(`(?:胎心率|胎心音|胎心搏动|胎心|FHR)${valueGap()}${NUM}\\s*(?:次\\s*\\/?\\s*分|bpm|次\\/min)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      const v = parseNum(m[1]);
      return inRange(v, 60, 220) ? round(v, 0) : null;
    });
    if (hit) add('fetal_heart_rate', hit.value, hit.raw);
  }
  // 宫高
  {
    const re = new RegExp(`(?:宫底高度|子宫底高度|宫高)${valueGap()}${NUM}\\s*(mm|毫米|cm|厘米)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      let v = parseNum(m[1]);
      const unit = (m[2] || bracketUnit(m[0]) || '').toLowerCase();
      if (unit === 'mm' || unit === '毫米') v /= 10;
      return inRange(v, 5, 60) ? round(v, 1) : null;
    });
    if (hit) add('fundal_height', hit.value, hit.raw);
  }
  // 腹围
  {
    const re = new RegExp(`腹围${valueGap()}${NUM}\\s*(mm|毫米|cm|厘米)?`, 'i');
    // B 超里的「胎儿腹围（AC）」是胎儿指标，绝不是孕妇本人的腹围；只取母体测量
    const hit = findInLines(lines, re, (m) => {
      let v = parseNum(m[1]);
      const unit = (m[2] || bracketUnit(m[0]) || '').toLowerCase();
      if (unit === 'mm' || unit === '毫米') v /= 10;
      return inRange(v, 40, 200) ? round(v, 1) : null;
    }, /(?:胎儿|胎儿腹部)\s*$/);
    if (hit) add('abdominal_girth', hit.value, hit.raw);
  }
  // 胎位（记录项只支持四种）
  {
    const re = new RegExp(`(?:胎位|胎方位)${valueGap()}(头位|臀位|横位|斜位)`);
    const hit = findInLines(lines, re, (m) => m[1]);
    if (hit) add('fetal_position', hit.value, hit.raw);
  }
  // 宫颈长度（cm → mm；括号单位优先，未带单位的 3.5 这类按 cm 处理；10~80 按 mm）
  {
    // 真机 B 超报告常写「宫颈管长 35mm」；「宫颈管有效长度」也要能命中
    const re = new RegExp(`(?:宫颈管(?:有效)?长(?:度)?|宫颈长(?:度)?|宫颈测量)${valueGap()}${NUM}\\s*(mm|毫米|cm|厘米)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      let v = parseNum(m[1]);
      const unit = (m[2] || bracketUnit(m[0]) || '').toLowerCase();
      if (unit === 'cm' || unit === '厘米') v *= 10;
      else if (!unit && v > 0 && v < 10) v *= 10;
      if (!inRange(v, 5, 80)) return null;
      return round(v, 1);
    });
    if (hit) add('cervical_length', hit.value, hit.raw);
  }
  // 羊水指数（mm → cm；括号单位优先；无单位且 >50 按 mm）
  {
    const re = new RegExp(`(?:羊水指数|AFI)${valueGap()}${NUM}\\s*(mm|毫米|cm|厘米)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      let v = parseNum(m[1]);
      const unit = (m[2] || bracketUnit(m[0]) || '').toLowerCase();
      if (unit === 'mm' || unit === '毫米') v /= 10;
      else if (!unit && v > 50 && v <= 500) v /= 10;
      if (!inRange(v, 1, 50)) return null;
      return round(v, 1);
    });
    if (hit) add('amniotic_fluid_index', hit.value, hit.raw);
  }
  // 脐动脉 S/D（必须带「脐动脉/脐血流」或显式斜杠 S/D，避免把 RDW-SD 这类指数当脐血流）
  {
    const re = new RegExp(
      `(?:(?:脐动脉|脐血流)[^\\n]{0,12}?(?:S\\s*[\\/\\-]?\\s*D|比值)|S\\s*\\/\\s*D)\\s*(?:比值)?\\s*[:=]?\\s*约?\\s*${NUM}`,
      'i'
    );
    const hit = findInLines(lines, re, (m) => {
      const v = parseNum(m[1]);
      return inRange(v, 0.5, 10) ? round(v, 2) : null;
    });
    if (hit) add('umbilical_sd', hit.value, hit.raw);
  }
  // 胎儿估重（kg → g；括号单位优先；无单位 <20 按 kg，其余按 g）
  {
    // 真机常见写法：胎儿估测体重 / 胎儿体重估测 / 估测胎儿体重（旧正则只覆盖 胎儿估计体重/估计胎儿体重）
    const re = new RegExp(`(?:胎儿(?:估计|估算|估测)?体重|胎儿体重(?:估计|估算|估测)?|(?:估计|估算|估测)胎儿体重|胎儿估重|EFW)${valueGap()}${NUM}\\s*(kg|公斤|千克|g|克)?`, 'i');
    const hit = findInLines(lines, re, (m) => {
      let v = parseNum(m[1]);
      const unit = (m[2] || bracketUnit(m[0]) || '').toLowerCase();
      if (unit === 'kg' || unit === '公斤' || unit === '千克') v *= 1000;
      else if (!unit && v < 20) v *= 1000;
      if (!inRange(v, 50, 6000)) return null;
      return round(v, 0);
    });
    if (hit) add('fetal_weight_est', hit.value, hit.raw);
  }
  return out;
}


/** 文档里是否提到任何可写入日常记录的指标（PDF 「文字层有字但抽不出字段」时判断是否值得回退 OCR） */
function hasTargetMention(text) {
  const norm = normalizeText(text);
  const compact = norm.replace(/\s+/g, '');
  if (/[孕妊][娠振]?[囊襄]/.test(compact)) return true;
  const lines = norm.split('\n').map((l) => tightCjk(l));
  const lower = lines.join('\n').toLowerCase();
  for (const spec of LAB_SPECS) {
    for (const a of spec.aliases) {
      if (lower.includes(a.toLowerCase())) return true;
    }
  }
  for (const a of ['空腹', '血糖', '葡萄糖', 'OGTT', 'FPG', '血压', 'BP', '体重', '胎心', '宫高', '宫底', '腹围', '胎位', '宫颈', '羊水', 'AFI', 'S/D', '脐动脉', '脐血流', '胎儿估重', 'EFW']) {
    if (lower.includes(a.toLowerCase())) return true;
  }
  return false;
}

/**
 * @param {string} text OCR / PDF 输出文本（行间 \n）
 * @returns {{record_date: string|null, items: Array<object>}}
 */
function extractFields(text) {
  const norm = normalizeText(text);
  // 逐行收紧中文之间的空格（OCR 常把「血 压」「胎 心 率」「检 查 日 期」拆开），数字/英文两侧保留；
  // 收紧后再匹配，产检测量、化验、日期、孕囊（去空白）都受益。
  const rawLines = norm.split('\n').map((l) => tightCjk(l.replace(/[ ]+/g, ' ')).trim()).filter(Boolean);
  const compact = norm.replace(/\s+/g, '');
  const found = new Map();
  const gs = extractGestationalSac(compact);
  if (gs.size) found.set('gestational_sac_size', gs.size);
  if (gs.mean && !gs.size) found.set('gestational_sac', gs.mean);
  for (const [k, v] of extractVitals(rawLines)) found.set(k, v);
  for (const [k, v] of extractLabs(rawLines)) found.set(k, v);
  const items = [];
  for (const key of FIELD_ORDER) {
    if (found.has(key)) items.push(found.get(key));
  }
  return { record_date: extractDate(rawLines), items };
}

module.exports = {
  extractFields,
  normalizeText,
  parseNum,
  extractDate,
  extractGestationalSac,
  extractVitals,
  extractLabs,
  hasTargetMention,
  FIELD_ORDER,
  META,
};
