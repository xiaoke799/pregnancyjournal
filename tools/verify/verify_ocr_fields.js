/**
 * 验证：记录单 OCR 文本 → 结构化字段（services/ocr-fields.js 纯函数，2026-12-25）
 *
 * 真实图片走完整 HTTP 的验证在 verify_report_ocr.js（O18/O19 真 OCR 后断言同样形状）；
 * 本套只测纯函数，用来锁住 OCR 错字/换行/参考区间/同名指标等容易误命中的边界：
 *   F1 文本归一化、数字混淆、日期识别（检查日期优先、报告日期兜底、非法日期拒绝）
 *   F2 孕囊：三径/两径/cm→mm/孕囊在尺寸前/跨行/妊囊/孕襄/平均直径/卵黄囊不误命中/超上限拒绝
 *   F3 产检测量：内置产检记录单全文 7 项；体重不误抓胎儿体重；血压/胎心/宫高/腹围/胎位/宫颈/羊水/S/D/估重
 *   F4 化验：血红蛋白/糖化/平均红细胞血红蛋白、RDW-SD 不误成 S/D、铁蛋白/转铁蛋白、TSH、维D/孕酮/雌二醇单位换算、血糖分型、尿酸/尿酸碱度、参考区间与超量程忽略、CJK 空格
 *   F5 输出契约：顺序固定、key 唯一、字段形状完整、空输入不崩
 *
 * 用法：node tools/verify/verify_ocr_fields.js
 */
const path = require('path');
const ENV = require('./_env');
const fields = require(path.join(ENV.SERVER_DIR, 'services', 'ocr-fields.js'));

let pass = 0; let fail = 0;
function assert(name, ok, detail) {
  if (ok) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail !== undefined ? '  → ' + String(detail) : '')); }
}
const byKey = (out) => Object.fromEntries(out.items.map((x) => [x.key, x]));
const keys = (out) => out.items.map((x) => x.key).join(',');
const one = (text, key) => byKey(fields.extractFields(text))[key];

console.log('\n【F1】文本归一化、数字混淆、日期');
{
  assert('全角数字/乘号归一：１４×１３×１Ｏmm → 14×13×10',
    one('孕囊大小约１４×１３×１Ｏmm', 'gestational_sac_size')?.value === '14×13×10',
    JSON.stringify(one('孕囊大小约１４×１３×１Ｏmm', 'gestational_sac_size')));
  assert('parseNum：1O8.5 → 108.5；I24 → 124；非数字返回 NaN',
    fields.parseNum('1O8.5') === 108.5 && fields.parseNum('I24') === 124 && Number.isNaN(fields.parseNum('abc')),
    `${fields.parseNum('1O8.5')} / ${fields.parseNum('I24')} / ${fields.parseNum('abc')}`);

  const d1 = fields.extractFields('某医院产检记录单\n检查日期：2026-12-20\n报告日期：2026-12-21');
  assert('检查日期优先于报告日期（同单两个日期取检查日期）', d1.record_date === '2026-12-20', d1.record_date);
  const d2 = fields.extractFields('血常规检验报告\n报告时间: 2026/11/3 09:20');
  assert('没有检查日期时回退报告时间，斜杠/月日格式归一', d2.record_date === '2026-11-03', d2.record_date);
  const d3 = fields.extractFields('超声日期：2026年1月6日\n检查日期：2026-02-30');
  assert('非法日期 2026-02-30 被跳过，继续用同一个「超声日期」或合法日期', d3.record_date === '2026-01-06', d3.record_date);
  const d4 = fields.extractFields('检查时间: 2O26-1l-l9');
  assert('日期里的 O/l 混淆可还原（2O26-1l-l9 → 2026-11-19）', d4.record_date === '2026-11-19', d4.record_date);
  const d5 = fields.extractFields('产检记录单\n血压：118/76 mmHg\n胎心：148 次/分');
  assert('单子上没有任何日期时 record_date 为 null（由前端默认今天/用户改）', d5.record_date === null, d5.record_date);
  const d6 = fields.extractFields('末次月经 2026-05-01\n预产期 2027-02-05');
  assert('只有末次月经/预产期等无关日期不当作报告日期', d6.record_date === null, d6.record_date);
}

console.log('\n【F2】孕囊三径与平均直径');
{
  const a = one('宫腔内见一孕囊回声，大小14×13×10mm，卵黄囊可见', 'gestational_sac_size');
  assert('真实 B 超句式「孕囊回声，大小14×13×10mm」→ 14×13×10，均值 12.3，kind=sac',
    a && a.value === '14×13×10' && a.mean === 12.3 && a.kind === 'sac' && a.unit === 'mm', JSON.stringify(a));
  const aOut = fields.extractFields('宫腔内见一孕囊回声，大小14×13×10mm，卵黄囊可见');
  assert('有孕囊三径时不同时多出一个「孕囊平均直径」字段', keys(aOut) === 'gestational_sac_size', keys(aOut));

  const b = one('宫内见一大小约2.5*1.3cm孕囊回声', 'gestational_sac_size');
  assert('尺寸在关键词前面 + cm→mm 换算：2.5*1.3cm孕囊 → 25×13，mean 19',
    b && b.value === '25×13' && b.mean === 19, JSON.stringify(b));

  const c = one('孕囊：1.4x1.3x1.0cm', 'gestational_sac_size');
  assert('孕囊：1.4x1.3x1.0cm → 14×13×10（小数 cm 逐项换算）', c && c.value === '14×13×10' && c.mean === 12.3, JSON.stringify(c));

  const d = one('妊囊大小约 20x18x16mm', 'gestational_sac_size');
  assert('别字「妊囊」也能识别：20x18x16mm mean 18', d && d.value === '20×18×16' && d.mean === 18, JSON.stringify(d));

  const e = one('孕襄大小约 12 × 10 mm', 'gestational_sac_size');
  assert('别字「孕襄」+ 两径 + 乘号两侧空格：12×10 mean 11', e && e.value === '12×10' && e.mean === 11, JSON.stringify(e));

  const f = one('超声提示：孕囊\n大小约\n14×13×10mm', 'gestational_sac_size');
  assert('关键词与尺寸被 OCR 折到不同行（去空白后拼接）仍识别 14×13×10', f && f.value === '14×13×10', JSON.stringify(f));

  const g = one('孕囊平均直径约12mm，未见明显胎芽', 'gestational_sac');
  assert('只有「孕囊平均直径约12mm」→ gestational_sac=12，不伪造三径',
    g && g.value === 12 && g.kind === 'number' && !one('孕囊平均直径约12mm，未见明显胎芽', 'gestational_sac_size'), JSON.stringify(g));

  const hOut = fields.extractFields('左侧卵巢卵黄囊大小约3×2mm，右侧附件未见异常');
  assert('「卵黄囊大小约3×2mm」不会当成孕囊三径', keys(hOut) === '', keys(hOut));

  const iOut = fields.extractFields('孕囊回声，形态规则，边界清，未见明显异常');
  assert('只写「孕囊回声」没有尺寸/平均直径 → 不产出孕囊字段', keys(iOut) === '', keys(iOut));

  const jOut = fields.extractFields('孕囊大小 999×999×999mm');
  assert('孕囊尺寸超上限（>120mm/径）被拒绝，不会写进记录', keys(jOut) === '', keys(jOut));

  const kOut = fields.extractFields('宫腔内见一孕囊回声，大小14×13×10mm；双侧卵巢未见异常');
  assert('有孕囊三径时不误抓相邻的「卵巢」等其它结构', keys(kOut) === 'gestational_sac_size', keys(kOut));
  const ySakOut = fields.extractFields('孕囊内见卵黄囊，直径约3mm\n孕囊内见胚芽，直径约5mm');
  assert('「卵黄囊/胚芽直径」绝不误当孕囊平均直径', keys(ySakOut) === '', keys(ySakOut));
  const sacNext = byKey(fields.extractFields('孕囊内见卵黄囊直径约3mm，另一个孕囊平均直径12mm'));
  assert('同一句里卵黄囊直径被跳过，后一个真正「孕囊平均直径 12mm」仍命中',
    sacNext.gestational_sac?.value === 12 && !sacNext.gestational_sac_size, JSON.stringify(sacNext));
}

console.log('\n【F3】产检测量与内置产检记录单全文');
{
  const checkup = [
    '产检记录单',
    '检查日期：2026-12-20',
    '血压：118/76 mmHg',
    '胎心率：148 次/分',
    '体重：58.6 kg',
    '宫高：26cm 腹围：92cm',
    '血红蛋白：112 g/L',
  ].join('\n');
  const out = fields.extractFields(checkup);
  const m = byKey(out);
  assert('内置产检记录单全文抽出 7 项，顺序/数值/单位/日期都与单据一致',
    keys(out) === 'fetal_heart_rate,weight,blood_pressure_systolic,blood_pressure_diastolic,fundal_height,abdominal_girth,hemoglobin'
    && m.fetal_heart_rate.value === 148 && m.fetal_heart_rate.unit === 'bpm'
    && m.weight.value === 58.6 && m.blood_pressure_systolic.value === 118 && m.blood_pressure_diastolic.value === 76
    && m.fundal_height.value === 26 && m.abdominal_girth.value === 92 && m.hemoglobin.value === 112
    && out.record_date === '2026-12-20',
    `${keys(out)} | ${JSON.stringify(m)} | date=${out.record_date}`);

  const w = fields.extractFields('胎儿估重 3200g\n孕前体重 52kg\n当前体重 65.5kg');
  const wm = byKey(w);
  assert('体重只抓当前体重 65.5kg：不抓胎儿估重、不抓孕前体重；同时抽出胎儿估重 3200g',
    wm.weight && wm.weight.value === 65.5 && wm.fetal_weight_est && wm.fetal_weight_est.value === 3200
    && keys(w) === 'weight,fetal_weight_est', JSON.stringify(wm));

  const bp = byKey(fields.extractFields('收缩压 132 mmHg\n舒张压 84 mmHg'));
  assert('单独收缩压/舒张压分两行也能抽（132 / 84）',
    bp.blood_pressure_systolic?.value === 132 && bp.blood_pressure_diastolic?.value === 84, JSON.stringify(bp));

  const bpBad = fields.extractFields('血压 76/118 mmHg');
  assert('血压反常（收缩压≤舒张压）不写入，避免识别顺序颠倒污染记录', keys(bpBad) === '', keys(bpBad));

  const pos = byKey(fields.extractFields('宫高 28cm\n腹围 95cm\n胎位：头位\n胎心率 142bpm'));
  assert('宫高/腹围/胎位头位/胎心 142bpm 全部命中', pos.fundal_height?.value === 28 && pos.abdominal_girth?.value === 95
    && pos.fetal_position?.value === '头位' && pos.fetal_position?.kind === 'text' && pos.fetal_heart_rate?.value === 142, JSON.stringify(pos));

  const posBad = fields.extractFields('胎位：LOA（左枕前位）');
  assert('胎位只接受日常记录支持的四种（头位/臀位/横位/斜位），LOA 不硬塞', keys(posBad) === '', keys(posBad));

  const cl = byKey(fields.extractFields('宫颈管长度约 3.5cm\n羊水指数 120mm'));
  assert('宫颈长度 3.5cm → 35mm；羊水指数 120mm → 12cm（单位换算）',
    cl.cervical_length?.value === 35 && cl.amniotic_fluid_index?.value === 12, JSON.stringify(cl));
  const cl2 = byKey(fields.extractFields('宫颈长 32mm\n羊水指数：14cm'));
  assert('宫颈长度 32mm 不误乘 10；羊水指数 14cm 保持 14', cl2.cervical_length?.value === 32 && cl2.amniotic_fluid_index?.value === 14, JSON.stringify(cl2));

  const sd = byKey(fields.extractFields('脐动脉 S/D 3.2\nEFW 1850g'));
  assert('脐动脉 S/D 3.2 + EFW 1850g 命中', sd.umbilical_sd?.value === 3.2 && sd.umbilical_sd?.unit === '' && sd.fetal_weight_est?.value === 1850, JSON.stringify(sd));
  const sd2 = byKey(fields.extractFields('脐血流比值 3.1\n胎儿估重 3.2kg'));
  assert('「脐血流比值 3.1」命中；胎儿估重 3.2kg → 3200g', sd2.umbilical_sd?.value === 3.1 && sd2.fetal_weight_est?.value === 3200, JSON.stringify(sd2));
  const sd3 = fields.extractFields('S/D比值：2.5');
  assert('无「脐动脉」前缀但显式带斜杠的 S/D比值 2.5 命中', byKey(sd3).umbilical_sd?.value === 2.5, JSON.stringify(sd3));
  const sdNo = fields.extractFields('RDW-SD 44.3 fL\n血小板分布宽度 12.5');
  assert('RDW-SD 44.3 绝不误判成脐动脉 S/D（2026-12-25 修正回归）', keys(sdNo) === '', keys(sdNo));

  // 2026-12-25 加测：B 超「胎儿腹围」≠ 孕妇腹围；OCR 拆字空格；标准/理想体重不抓
  const fetalAc = fields.extractFields('胎儿腹围 18cm\n胎儿腹围 280mm');
  assert('B 超「胎儿腹围 18cm / 280mm」绝不写成孕妇腹围', keys(fetalAc) === '', keys(fetalAc));
  const spacedVitals = fields.extractFields('血 压 118/76\n胎 心 率 148 次/分\n宫 高 26cm\n腹 围 92cm');
  assert('OCR 拆字空格（血 压 / 胎 心 率 / 宫 高 / 腹 围）收紧后仍能全部命中',
    keys(spacedVitals) === 'fetal_heart_rate,blood_pressure_systolic,blood_pressure_diastolic,fundal_height,abdominal_girth'
    && byKey(spacedVitals).fetal_heart_rate.value === 148 && byKey(spacedVitals).blood_pressure_systolic.value === 118
    && byKey(spacedVitals).abdominal_girth.value === 92, `${keys(spacedVitals)} ${JSON.stringify(byKey(spacedVitals))}`);
  const idealWt = fields.extractFields('标准体重 60kg\n理想体重 58kg\n目标体重 55kg');
  assert('标准/理想/目标体重不当作当前体重', keys(idealWt) === '', keys(idealWt));
  const alias = byKey(fields.extractFields('宫颈管长 35mm\n胎儿估测体重 3200g\n胎儿体重估测 3.2kg\n胎心搏动 148次/分'));
  assert('常见报告别名：宫颈管长 / 胎儿估测体重 / 胎儿体重估测 / 胎心搏动 均命中',
    alias.cervical_length?.value === 35 && alias.fetal_weight_est?.value === 3200
    && alias.fetal_heart_rate?.value === 148, JSON.stringify(alias));
  const spGlucose = fields.extractFields('空腹 血糖 5.1 mmol/L\n餐后 1 小时 血糖 7.8 mmol/L\n餐后 2 小时 血糖 6.6 mmol/L');
  assert('血糖标签里有空格（空腹 血糖 / 餐后 1 小时 血糖）仍能分型命中',
    keys(spGlucose) === 'blood_glucose_fasting,blood_glucose_1h,blood_glucose_2h'
    && byKey(spGlucose).blood_glucose_fasting.value === 5.1 && byKey(spGlucose).blood_glucose_1h.value === 7.8
    && byKey(spGlucose).blood_glucose_2h.value === 6.6, `${keys(spGlucose)} ${JSON.stringify(byKey(spGlucose))}`);
}

console.log('\n【F4】化验：防误命中、单位换算、血糖分型');
{
  const cbc = fields.extractFields('血常规\n13HGB 血红蛋白 153 110-160 g/L\nRDW-SD 44.3 fL');
  assert('血常规含 RDW-SD 时只抽血红蛋白 153，不再冒出脐动脉 S/D', keys(cbc) === 'hemoglobin' && byKey(cbc).hemoglobin.value === 153, `${keys(cbc)} ${JSON.stringify(byKey(cbc))}`);

  const gly = fields.extractFields('糖化血红蛋白 5.4 4.0-6.0 %\n平均红细胞血红蛋白浓度 325 g/L');
  assert('糖化血红蛋白→hba1c 5.4；平均红细胞血红蛋白浓度不误当血红蛋白', keys(gly) === 'hba1c' && byKey(gly).hba1c.value === 5.4, `${keys(gly)} ${JSON.stringify(byKey(gly))}`);

  const gly2 = fields.extractFields('HbA1c 5.6%\nHb 112 g/L');
  assert('同一报告里的 HbA1c 与 Hb 各自命中，不串值（hba1c 5.6 / hemoglobin 112）',
    keys(gly2) === 'hemoglobin,hba1c' && byKey(gly2).hba1c.value === 5.6 && byKey(gly2).hemoglobin.value === 112, JSON.stringify(byKey(gly2)));

  const cjk = fields.extractFields('血 红 蛋 白 112 g/L');
  assert('OCR 把中文拆成空格「血 红 蛋 白 112 g/L」→ 收紧后命中 hemoglobin 112', byKey(cjk).hemoglobin?.value === 112, JSON.stringify(cjk));

  const ocrNum = fields.extractFields('HGB 1O8 g/L');
  assert('化验数值中的 O→0：HGB 1O8 → 108', byKey(ocrNum).hemoglobin?.value === 108, JSON.stringify(byKey(ocrNum)));
  const stuckUnit = byKey(fields.extractFields('LH 5.6IU/L\nHCG 5000IU/L\nLH 5.6 mIU/L'));
  assert('单位紧贴数字不被 OCR 混淆吞掉：LH 5.6IU/L→5.6、HCG 5000IU/L→5000（不是 5.61 / 50001）',
    stuckUnit.lh?.value === 5.6 && stuckUnit.hcg_value?.value === 5000, JSON.stringify(stuckUnit));
  const stuckUnit2 = byKey(fields.extractFields('LH 5.6IU/mL\nHCG 5000mIU/mL'));
  assert('单位 IU/mL / mIU/mL 同样按真实数字解析（5.6 / 5000）',
    stuckUnit2.lh?.value === 5.6 && stuckUnit2.hcg_value?.value === 5000, JSON.stringify(stuckUnit2));

  const labs = fields.extractFields([
    '孕早期体检',
    '血红蛋白 112 115-150 g/L',
    '糖化血红蛋白 5.4 4.0-6.0 %',
    '空腹血糖 5.1 3.9-6.1 mmol/L',
    '促甲状腺激素 2.35 0.27-4.20 mIU/L',
    '铁蛋白 38.5 13-150 ng/mL',
    '25-羟维生素D 31.2 30-100 ng/mL',
    '总胆汁酸 3.2 0-10 umol/L',
    '尿酸 268 155-357 umol/L',
    'RDW-SD 42.1 fL',
    '平均红细胞血红蛋白浓度 325 g/L',
  ].join('\n'));
  const lm = byKey(labs);
  assert('多指标检验单抽出 8 项且数值正确（参考区间/其它红细胞指标不干扰）',
    keys(labs) === 'hemoglobin,hba1c,blood_glucose_fasting,tsh,ferritin,vitamin_d,bile_acid,uric_acid'
    && lm.hemoglobin.value === 112 && lm.hba1c.value === 5.4 && lm.blood_glucose_fasting.value === 5.1
    && lm.tsh.value === 2.35 && lm.tsh.unit === 'mIU/L' && lm.ferritin.value === 38.5
    && lm.vitamin_d.value === 31.2 && lm.bile_acid.value === 3.2 && lm.uric_acid.value === 268,
    `${keys(labs)} | ${JSON.stringify(lm)}`);

  const fer = fields.extractFields('转铁蛋白 2.5 g/L');
  assert('转铁蛋白 2.5 不误当铁蛋白', keys(fer) === '', keys(fer));
  const fer2 = fields.extractFields('血清铁蛋白 22.5 ng/mL');
  assert('血清铁蛋白 22.5 命中 ferritin', byKey(fer2).ferritin?.value === 22.5, JSON.stringify(fer2));

  const vd = fields.extractFields('25-羟维生素D 75 nmol/L\n孕酮 95.4 nmol/L\n雌二醇 1101 pmol/L\nHCG 5000 mIU/mL\nLH 5.6 mIU/mL');
  const vm = byKey(vd);
  assert('单位换算：维D 75nmol/L→30；孕酮 95.4nmol/L→30；雌二醇 1101pmol/L→300；HCG 5000；LH 5.6',
    vm.vitamin_d?.value === 30 && vm.progesterone?.value === 30 && vm.estradiol?.value === 300
    && vm.hcg_value?.value === 5000 && vm.lh?.value === 5.6, JSON.stringify(vm));

  const gl = fields.extractFields('空腹血糖 5.1 mmol/L\n餐后1小时血糖 7.8 mmol/L\n餐后2小时血糖 6.6 mmol/L\n随机血糖 9.9 mmol/L');
  const gm = byKey(gl);
  assert('血糖分型：空腹 5.1 / 餐后1h 7.8 / 餐后2h 6.6；随机血糖不冒充空腹',
    gm.blood_glucose_fasting?.value === 5.1 && gm.blood_glucose_1h?.value === 7.8 && gm.blood_glucose_2h?.value === 6.6
    && !Object.keys(gm).some((k) => k.startsWith('blood_glucose') && k !== 'blood_glucose_fasting' && k !== 'blood_glucose_1h' && k !== 'blood_glucose_2h')
    && keys(gl) === 'blood_glucose_fasting,blood_glucose_1h,blood_glucose_2h', JSON.stringify(gm));

  const onlyRandom = fields.extractFields('随机血糖 9.9 mmol/L');
  assert('只有随机血糖时不写入空腹血糖', keys(onlyRandom) === '', keys(onlyRandom));

  const ua = fields.extractFields('血尿酸 268 μmol/L\n尿酸碱度 6.0');
  assert('「血尿酸」可命中 268；「尿酸碱度」不误当尿酸', keys(ua) === 'uric_acid' && byKey(ua).uric_acid.value === 268, JSON.stringify(byKey(ua)));

  const range = fields.extractFields('血红蛋白 999 g/L\n促甲状腺激素 0.001 mIU/L\n铁蛋白 0.2 ng/mL');
  assert('超量程的化验值（Hb 999 / TSH 0.001 / 铁蛋白 0.2）全部拒绝', keys(range) === '', keys(range));

  const refOnly = fields.extractFields('血红蛋白 参考范围 115-150 g/L\n尿酸 参考值 155-357 μmol/L');
  assert('只有参考区间没有结果时不抓参考值（血红蛋白/尿酸都不命中）', keys(refOnly) === '', keys(refOnly));
}

console.log('\n【F5】输出契约与空输入');
{
  const out = fields.extractFields('检查日期：2026-12-20\n脐动脉 S/D 3.2\n血红蛋白 112 g/L\n血压 118/76\n孕囊大小 14×13×10mm');
  assert('多个来源混合时按固定 FIELD_ORDER 输出（孕囊→血压→S/D→血红蛋白）',
    keys(out) === 'gestational_sac_size,blood_pressure_systolic,blood_pressure_diastolic,umbilical_sd,hemoglobin', keys(out));
  assert('key 不重复、每项带 label/value/unit/kind/display/raw',
    new Set(out.items.map((x) => x.key)).size === out.items.length
    && out.items.every((x) => typeof x.key === 'string' && typeof x.label === 'string'
      && typeof x.kind === 'string' && 'value' in x && 'unit' in x && 'display' in x && 'raw' in x),
    JSON.stringify(out.items.map((x) => x.key)));
  const empty = fields.extractFields('');
  const nil = fields.extractFields(null);
  assert('空字符串/null 输入返回 {record_date:null, items:[]}，不抛异常',
    empty.record_date === null && empty.items.length === 0 && nil.record_date === null && nil.items.length === 0,
    JSON.stringify({ empty, nil }));
}

console.log('\n【F6】PDF 表格 / 真实报告 OCR 缺口回归（2026-12-25 扩充）');
{
  // 数字 PDF 产检报告（PDFium 文字层）：括号缩写 HGB/HbA1c/TSH + 括号单位 + 全套产检测量
  const pdfDigital = fields.extractFields([
    '产前检查报告单',
    '检查日期：2026-12-20',
    '姓名：李某某  孕周：28+2周',
    '血压：118/76 mmHg',
    '体重：58.6 kg',
    '宫高：26 cm 腹围：92 cm',
    '胎心率：148 次/分 胎位：头位',
    '血红蛋白(HGB)：112 g/L 参考范围 115-150',
    '糖化血红蛋白(HbA1c)：5.2 %',
    '空腹血糖：4.6 mmol/L',
    '促甲状腺激素(TSH)：2.15 mIU/L',
    '铁蛋白：38.5 ng/mL',
    'B超：孕囊回声，大小约14×13×10mm',
  ].join('\n'));
  const pd = byKey(pdfDigital);
  assert('PDF 文本抽 13 项：括号缩写(HGB/HbA1c/TSH)与孕囊/血压/胎心/体重/宫高/腹围/胎位全部命中',
    pdfDigital.items.length === 13 && pdfDigital.record_date === '2026-12-20'
    && pd.hemoglobin?.value === 112 && pd.hba1c?.value === 5.2 && pd.tsh?.value === 2.15
    && pd.blood_glucose_fasting?.value === 4.6 && pd.ferritin?.value === 38.5
    && pd.gestational_sac_size?.value === '14×13×10' && pd.fetal_heart_rate?.value === 148
    && pd.weight?.value === 58.6 && pd.blood_pressure_systolic?.value === 118 && pd.blood_pressure_diastolic?.value === 76
    && pd.fundal_height?.value === 26 && pd.abdominal_girth?.value === 92 && pd.fetal_position?.value === '头位',
    `${pdfDigital.items.length} ${pdfDigital.items.map((x) => x.key + '=' + x.value).join(',')}`);

  const header = fields.extractFields([
    '血红蛋白(HGB)(g/L) 112',
    '糖化血红蛋白(%) 5.2',
    'TSH 促甲状腺素 2.15 mIU/L',
    'TSH 促甲状腺素 3.34 mIU/L',
    '25-羟基维生素D3(ng/mL) 31.2',
    '血压(mmHg) 118/76',
    '体重(kg) 58.6',
    '宫高(cm) 26',
    '腹围(cm) 92',
    '宫颈长度(mm) 35',
    '羊水指数(mm) 120',
    '胎儿估重(g) 1250',
    '胎心率(bpm) 148',
    '胎位(LOA) 头位',
  ].join('\n'));
  const hm = byKey(header);
  assert('括号里写单位/缩写：Hb/HbA1c/TSH(促甲状腺素)/维D3/血压/体重/宫高/腹围/宫颈/羊水/估重/胎心/胎位 全部按对应单位换算',
    hm.hemoglobin?.value === 112 && hm.hba1c?.value === 5.2 && hm.tsh?.value === 2.15
    && hm.vitamin_d?.value === 31.2 && hm.blood_pressure_systolic?.value === 118 && hm.blood_pressure_diastolic?.value === 76
    && hm.weight?.value === 58.6 && hm.fundal_height?.value === 26 && hm.abdominal_girth?.value === 92
    && hm.cervical_length?.value === 35 && hm.amniotic_fluid_index?.value === 12 && hm.fetal_weight_est?.value === 1250
    && hm.fetal_heart_rate?.value === 148 && hm.fetal_position?.value === '头位',
    JSON.stringify(Object.fromEntries(Object.entries(hm).map(([k, v]) => [k, v.value]))));
  const amnio45 = byKey(fields.extractFields('羊水指数(mm) 45\n胎儿估重(kg) 3.25'));
  assert('前置括号单位按真实单位换算：羊水指数(mm)45 → 4.5cm；胎儿估重(kg)3.25 → 3250g',
    amnio45.amniotic_fluid_index?.value === 4.5 && amnio45.fetal_weight_est?.value === 3250, JSON.stringify(amnio45));
  const noUnitWt = fields.extractFields('体重 58.6');
  assert('体重没有 kg/公斤 单位时不猜（防把胎儿估重/其它数字当体重）', keys(noUnitWt) === '', keys(noUnitWt));
  const vd3 = byKey(fields.extractFields('25-羟基维生素D3(ng/mL) 31.2\n25-羟维生素D3 75 nmol/L'));
  assert('维生素D3 长别名优先：25-羟基维生素D3→31.2（不是 3）；nmol/L 版本仍换算 75→30',
    vd3.vitamin_d?.value === 31.2, JSON.stringify(vd3));

  // 真实 OGTT / 糖耐报告
  const ogtt1 = fields.extractFields([
    '妇幼保健院检验报告单  标本号：21',
    '检验日期：2020/09/05',
    '代号 项目 结果 参考值 代号 项目 结果 参考值',
    'GLU 葡萄糖 5.32 3.33-6.2mmol',
    '孕妇：3.89-5.1',
    '%HbAC 糖化血红蛋白比值5.3 4.5--6.5%',
    'GLU1 一小时葡萄糖 6.54↓ 6.7-10.3mmol/L',
    '孕妇：<10.0mmol/',
    'GLU2 二小时葡萄糖 6.92 3.6--7.8mmol/L',
    '孕妇：<8.5mmol/',
  ].join('\n'));
  const om1 = byKey(ogtt1);
  assert('真实 OGTT 报告：GLU 葡萄糖→空腹 5.32、一小时 6.54、二小时 6.92、HbA1c比值 5.3，日期 2020-09-05',
    ogtt1.record_date === '2020-09-05' && om1.blood_glucose_fasting?.value === 5.32
    && om1.blood_glucose_1h?.value === 6.54 && om1.blood_glucose_2h?.value === 6.92 && om1.hba1c?.value === 5.3
    && ogtt1.items.length === 4, `${ogtt1.record_date} ${ogtt1.items.map((x) => x.key + '=' + x.value).join(',')}`);

  const ogtt3 = fields.extractFields([
    '序号 项目名称 结果 单位 参考值',
    '1 葡萄糖（空腹） 4.46 mmolL <5.1',
    '2 60′ 葡萄糖（口服后 9.40 mmolL <10.0',
    '3 葡萄糖（口服后 8.58 ↑ mmolL <8.5',
    '120)',
    '4 —以下为空白一',
  ].join('\n'));
  const om3 = byKey(ogtt3);
  assert('OGTT 表格截图文本：葡萄糖（空腹）4.46 / 60′ 9.40 / 折行 120) 归到二小时 8.58',
    om3.blood_glucose_fasting?.value === 4.46 && om3.blood_glucose_1h?.value === 9.4
    && om3.blood_glucose_2h?.value === 8.58 && ogtt3.items.length === 3,
    ogtt3.items.map((x) => x.key + '=' + x.value).join(','));

  const ogtt2 = fields.extractFields([
    'Giuo 前萄[0小时） 42 mmol/L 3.9-6.1',
    '2（G 萄糖（1小时） mmol/L',
    'G2 葡萄[2小时] 9.2 mmol/L 3.9-6.1',
  ].join('\n'));
  assert('OGTT OCR 残缺文本：葡萄[2小时] 9.2 命中二小时；缺值/超量程的 1 小时与空腹不编造',
    keys(ogtt2) === 'blood_glucose_2h' && byKey(ogtt2).blood_glucose_2h.value === 9.2, keys(ogtt2));

  // 2026-12-25 全面审查补：OGTT 报告常只写时间点不写「葡萄糖」，以及紧贴单位 IU/L 的数字解析
  const ogttBare = byKey(fields.extractFields('OGTT\n空腹 5.1 mmol/L\n1小时 10.2 mmol/L\n2小时 8.1 mmol/L'));
  assert('OGTT 语境下无「葡萄糖」字样的行首时间点：空腹 5.1 / 1小时 10.2 / 2小时 8.1 全部命中',
    ogttBare.blood_glucose_fasting?.value === 5.1 && ogttBare.blood_glucose_1h?.value === 10.2
    && ogttBare.blood_glucose_2h?.value === 8.1, JSON.stringify(ogttBare));
  const ogttBareLine = byKey(fields.extractFields('OGTT：空腹 5.1 / 1小时 10.2 / 2小时 8.1'));
  assert('同一行的 OGTT 简写三项也各自命中（不是只取第一项）',
    ogttBareLine.blood_glucose_fasting?.value === 5.1 && ogttBareLine.blood_glucose_1h?.value === 10.2
    && ogttBareLine.blood_glucose_2h?.value === 8.1, JSON.stringify(ogttBareLine));
  const ogttNoCtx = fields.extractFields('空腹 5.1\n1小时 10.2\n2小时 8.1');
  assert('没有 OGTT/糖耐语境时，裸时间点数字不猜测为血糖', keys(ogttNoCtx) === '', keys(ogttNoCtx));
  const ogttRefOnly = fields.extractFields('OGTT\n空腹 3.9-6.1\n1小时 3.9-10.0\n2小时 3.9-8.5');
  assert('OGTT 语境下参考区间行不误当结果', keys(ogttRefOnly) === '', keys(ogttRefOnly));
  const ogttOtherMetric = fields.extractFields('OGTT\n空腹 12周\n2小时 3次');
  assert('OGTT 语境下无单位数字后紧跟 周/次 等其它量纲时不误抽', keys(ogttOtherMetric) === '', keys(ogttOtherMetric));

  // 真实超声/血常规报告 OCR 缺口
  const sac2 = fields.extractFields('宫内可见妊娠囊，大小29X36X16mm，形态及位置正常，妊娠囊内可见卵黄囊及胎芽。');
  assert('三字「妊娠囊」三径：29×36×16mm 命中（卵黄囊不干扰）',
    byKey(sac2).gestational_sac_size?.value === '29×36×16', keys(sac2));
  const sac3 = fields.extractFields('超声所见\n子宫内探及一个妊娠囊，大小约38x25mm头臀径长约25.4mm\n2:0BST-TU DUA:20% 2:08ST-TU DUA:702');
  assert('「妊娠囊」两径 38×25mm 命中；机打参数 DUA:702 不再误抽成尿酸 702',
    byKey(sac3).gestational_sac_size?.value === '38×25' && !byKey(sac3).uric_acid && sac3.items.length === 1, keys(sac3));

  const hbTypo = fields.extractFields('RBC 红细胞 3.92 1012/L 3.5--5.5\nHCB 血红张白 120 g/L 110-160');
  assert('血常规 OCR 别字「血红张白」→ 血红蛋白 120（HCB 不当成血红蛋白缩写）',
    keys(hbTypo) === 'hemoglobin' && byKey(hbTypo).hemoglobin.value === 120, JSON.stringify(byKey(hbTypo)));
  const hbRangeFirst = fields.extractFields('血红蛋白 115-150 g/L\n血红蛋白 112 g/L\n复查 血红蛋白 999 g/L');
  assert('参考区间行在前不误抓（115-150 跳过，取结果 112）；重复行首次命中优先，999 不覆盖',
    keys(hbRangeFirst) === 'hemoglobin' && byKey(hbRangeFirst).hemoglobin.value === 112, keys(hbRangeFirst));

  // 日期：2 位年份、标签换行、非法日期回退报告日期
  assert('2 位年份 23-11-25 → 2023-11-25', fields.extractFields('13血红蛋白浓度 124.0 g/L\n检验时间：23-11-25 19:38').record_date === '2023-11-25', '日期');
  assert('标签独占一行、日期在下一行（表格版 PDF）→ 2026-12-21',
    fields.extractFields('检验日期：\n2026-12-21\n项目 结果').record_date === '2026-12-21', '日期');
  assert('非法日期 2026-02-31 跳过，回退报告日期 2026-12-24',
    fields.extractFields('检查日期：2026-02-31\n报告日期：2026-12-24').record_date === '2026-12-24', '日期');
  assert('采集日期（报告常见别名）可当检查日期', fields.extractFields('采集日期：2026-12-23').record_date === '2026-12-23', '日期');
  assert('表格里第一条相同标签行下没日期时，第二条标签行下的日期仍能取到',
    fields.extractFields('检验日期：\n项目 结果\n检验日期：\n2026-12-22').record_date === '2026-12-22', '日期');

  // hasTargetMention（供 PDF 判断是否值得栅格回退）
  assert('hasTargetMention：提到血红蛋白/妊娠囊 → true；纯肝功能无关指标 → false',
    fields.hasTargetMention('血红蛋白 112 g/L') === true && fields.hasTargetMention('宫内见妊娠囊') === true
    && fields.hasTargetMention('肝功能 总胆红素 12.5 umol/L ALT 23') === false,
    'targetMention');
}

console.log(`\n==== 结果：${pass} 通过 / ${fail} 失败 ====`);
process.exit(fail ? 1 : 0);