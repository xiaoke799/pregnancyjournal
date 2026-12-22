/**
 * 验证产检列表排序：抽出 .vue 里的真实比较器源码，在 node 里跑（不是重新实现一遍）。
 *
 * 目标口径：
 *   - 已完成 → 按【实际完成日期】排位（用户手填优先，其次后端推导的 completed_at）
 *   - 未完成 → 按【计划日期】排位（标准 = LMP 推算的预计日期；自定义 = 约定检查日期）
 *   - 未设置孕期（拿不到计划日期）→ 退回原有按孕周的顺序，行为不变
 *
 * 2026-12-23 追加 E 段（P3-103）：「预设检查项目清单」与报告自动分类 autoCategory。
 *   同一份 CheckupScheduleView.vue 里，自定义产检的「从常用项目中选择」清单与子项报告的
 *   自动分类规则也在本轮被纠偏 —— 清单错名/归错类/重复、分类规则写漏，都会让用户
 *   只能在弹窗里找不到项目，或把血检/超声报告传进「其他」页签。
 */
const fs = require('fs');
const path = require('path');
const { buildFunctions } = require('./_vue_extract');

const ROOT = require('./_env').REPO;
const VUE = path.join(ROOT, 'frontend/src/views/CheckupScheduleView.vue');

const results = [];
const check = (name, pass, detail) => results.push({ name, pass, detail });

const built = buildFunctions(VUE, ['completionDateOf', 'sortDateOf', 'compareCheckupItems'], {
  scheduleDates: { value: {} },   // 测试里始终显式传 manualDates；这里只是防 ReferenceError
});
check('能从 .vue 抽出排序相关函数并可执行', built.ok,
  built.ok ? 'ok' : `缺失=[${built.missing}] err=${built.error && built.error.message}`);
if (!built.ok) {
  if (built.generated) console.log('--- 生成代码 ---\n' + built.generated + '\n---------------');
  console.log('\n通过 0 / ' + results.length + '，失败 ' + results.length);
  process.exit(1);
}
const { sortDateOf, compareCheckupItems } = built.api;

// ---- 造数据 ----
const S = (id, name, ws, expected, extra = {}) => ({
  _key: 'std_' + id, _type: 'standard', id, name, week_start: ws,
  expected_date: expected, is_completed: false, ...extra,
});
const C = (id, name, date, extra = {}) => ({
  _key: 'cst_' + id, _type: 'custom', id, name, checkup_date: date,
  week_start: extra.week_start, is_completed: false, ...extra,
});

const sortNew = (items, hasLmp = true, manual = {}) =>
  [...items].sort((a, b) => compareCheckupItems(a, b, hasLmp, manual)).map(i => i.name);
// 旧口径（仅按计划孕周），用于证明这次改动确实改变了结果
const sortOld = (items) => [...items].sort((a, b) => {
  const aw = a.week_start ?? 999, bw = b.week_start ?? 999;
  if (aw !== bw) return aw - bw;
  if (a._type !== b._type) return a._type === 'standard' ? -1 : 1;
  return (a.checkup_date || '').localeCompare(b.checkup_date || '');
}).map(i => i.name);

// ---------- T1 用户抱怨的场景：自定义条目按真实日期落位 ----------
{
  const items = [
    C('c1', '4月10日 专项检查', '2026-04-10', { week_start: 10 }),
    C('c2', '建档立卡', '2026-05-01', { week_start: 11 }),
    C('c3', '4月28日 复查', '2026-04-28', { week_start: 12 }),
  ];
  const got = sortNew(items);
  const want = ['4月10日 专项检查', '4月28日 复查', '建档立卡'];
  check('T1 自定义条目改按真实日期排（建档立卡不再夹在两条4月条目中间）',
    JSON.stringify(got) === JSON.stringify(want), `期望=${JSON.stringify(want)} 实际=${JSON.stringify(got)}`);
  check('T1b 对照：旧口径确实会把「建档立卡」插到中间（证明修补有意义）',
    JSON.stringify(sortOld(items)) !== JSON.stringify(want), `旧口径=${JSON.stringify(sortOld(items))}`);
}

// ---------- T2 已完成按【实际完成日期】排 ----------
{
  const items = [
    S('cs_002', 'NT检查（早期唐筛）', 11, '2026-03-25', { is_completed: true, completed_at: '2026-04-10' }),
    S('cs_004', '大排畸（系统超声）', 20, '2026-05-20', { is_completed: true, completed_at: '2026-03-28' }),
  ];
  const got = sortNew(items);
  const want = ['大排畸（系统超声）', 'NT检查（早期唐筛）'];
  check('T2 两项都已完成时，按各自实际完成日期先后排（大排畸3/28 先于 NT4/10）',
    JSON.stringify(got) === JSON.stringify(want), `期望=${JSON.stringify(want)} 实际=${JSON.stringify(got)}`);
  check('T2b 对照：旧口径是按孕周排（NT 11周 先于 大排畸 20周）',
    JSON.stringify(sortOld(items)) !== JSON.stringify(want), `旧口径=${JSON.stringify(sortOld(items))}`);
}

// ---------- T3 用户手填的完成日期优先于后端推导值 ----------
{
  const a = S('cs_004', '大排畸', 20, '2026-05-20', { is_completed: true, completed_at: '2026-03-28' });
  check('T3 无手填时用后端推导的 completed_at', sortDateOf(a, {}) === '2026-03-28', `key=${sortDateOf(a, {})}`);
  check('T3b 有手填时手填值覆盖后端推导值',
    sortDateOf(a, { cs_004: '2026-05-05' }) === '2026-05-05', `key=${sortDateOf(a, { cs_004: '2026-05-05' })}`);
}

// ---------- T4 已完成/未完成混排：各自用自己的日期，同处一条时间线 ----------
{
  const items = [
    S('cs_010', '足周初检', 37, '2026-09-10', { is_completed: false }),
    S('cs_004', '大排畸', 20, '2026-05-20', { is_completed: true, completed_at: '2026-04-02' }),
    S('cs_002', 'NT检查', 11, '2026-03-25', { is_completed: false }),
  ];
  const got = sortNew(items);
  const want = ['NT检查', '大排畸', '足周初检'];
  check('T4 已完成项按实际完成日期、未完成项按计划日期，混排成一条时间线',
    JSON.stringify(got) === JSON.stringify(want), `期望=${JSON.stringify(want)} 实际=${JSON.stringify(got)}`);
}

// ---------- T5 推不出日期的条目沉底 ----------
{
  const items = [
    S('cs_015', '过期妊娠处理', 42, undefined),
    S('cs_001', '早孕检查', 6, '2026-02-01'),
  ];
  const got = sortNew(items);
  check('T5 没有可用日期的条目排到最后',
    JSON.stringify(got) === JSON.stringify(['早孕检查', '过期妊娠处理']), `实际=${JSON.stringify(got)}`);
}

// ---------- T6 未设置孕期：退回原有按孕周顺序（行为不变） ----------
{
  const items = [
    C('c2', '建档立卡', '2026-05-01', { week_start: 11 }),
    S('cs_002', 'NT检查', 11, undefined),
  ];
  const got = sortNew(items, false);
  check('T6 未设置孕期时退回按孕周排（同日标准条目优先）',
    JSON.stringify(got) === JSON.stringify(['NT检查', '建档立卡']), `实际=${JSON.stringify(got)}`);
  check('T6b 未设置孕期时与旧口径结果一致',
    JSON.stringify(got) === JSON.stringify(sortOld(items)), `旧口径=${JSON.stringify(sortOld(items))}`);
}

// ---------- T7 同一日期：退回原有次序链（孕周 → 类型 → 约定日期），与旧版完全一致 ----------
{
  const items = [
    C('c1', '自定义同日', '2026-04-10', { week_start: 10 }),
    S('cs_003', '标准同日', 15, '2026-04-10'),
  ];
  const got = sortNew(items);
  check('T7 同一日期时不引入新行为，与旧口径结果一致（保持稳定/可预期）',
    JSON.stringify(got) === JSON.stringify(sortOld(items)), `新=${JSON.stringify(got)} 旧=${JSON.stringify(sortOld(items))}`);
}

// ---------- E. 预设检查项目清单与报告自动分类（P3-103） ----------
{
  const src = fs.readFileSync(VUE, 'utf-8');
  const m = src.match(/const presetCategories: Record<string, string\[\]> = (\{[\s\S]*?\n\})/);
  let cats = null;
  try { cats = m ? new Function('return (' + m[1] + ')')() : null; } catch (e) { cats = null; }
  check('E1 能从 .vue 解析出 presetCategories（预设项目清单）',
    !!cats && typeof cats === 'object' && Object.keys(cats).length >= 8,
    cats ? Object.keys(cats).length + ' 组' : '未匹配/解析失败');

  const items = cats ? Object.values(cats).flat() : [];
  const where = (name) => (cats ? Object.keys(cats).find((k) => cats[k].includes(name)) || '' : '');
  check('E2 预设清单为非空字符串、无首尾空格、括号成对',
    items.length >= 100 && items.every((s) => typeof s === 'string' && s.trim() === s && s.length > 0
      && (s.match(/\(/g) || []).length === (s.match(/\)/g) || []).length),
    `共 ${items.length} 项`);
  const dupItems = items.filter((x, i) => items.indexOf(x) !== i);
  check('E3 全清单无重复项（多普勒听胎心 / 24小时尿蛋白 不再各出现两次）',
    dupItems.length === 0, dupItems.join(' | '));

  // 旧错名 / 重复项 / 不规范名逐条钉死：存在即失败（防回潮）
  const GONE_EXACT = [
    '尼氏症(地中海贫血)叶酸检测', '地贫筛查(α+β)', '肝功能筛查',
    '宫颈检查( Bishop评分)', '霉菌性阴道炎检查', '多普勒听胎心(常规)',
    '尿蛋白定量(24h)', '24小时尿蛋白总量', 'TPOAb/TgAb抗体',
    '维生素D(25-OH-D)', '胆汁酸(TBA)', '绒毛膜活检(CVS)(11-14周)',
    'OGTT糖耐量筛查(50g)',
  ];
  const leftovers = GONE_EXACT.filter((x) => items.includes(x));
  check('E4 旧错名/重复项/不规范名已从预设清单清除', leftovers.length === 0, leftovers.join(' | '));
  check('E4b 全文不再出现「尼氏」（错名只此一处来源，已清死代码与活清单）', !/尼氏/.test(src));
  check('E4c 未被引用的 presetItems 影子清单已删除（两表漂移源头）', !/const presetItems\b/.test(src));

  // 归类 / 名称对齐指南与排期（哨兵）
  const SENTINEL = [
    ['🔬 筛查类', '早期唐筛(血清学)'], ['🔬 筛查类', '中期唐筛(二联/三联)'], ['🔬 筛查类', '无创DNA(NIPT)'],
    ['🔬 筛查类', '地中海贫血筛查(血常规/血红蛋白电泳)'], ['🔬 筛查类', '地中海贫血基因检测(α/β)'],
    ['📊 超声类', '大排畸超声(系统B超)'], ['📊 超声类', '胎儿心脏彩超(胎儿超声心动图)'],
    ['🩺 阴道/妇科', '白带常规(阴道分泌物)'], ['🩺 阴道/妇科', '支原体培养+药敏'], ['🩺 阴道/妇科', '衣原体抗原检测'],
    ['🩺 阴道/妇科', '外阴阴道假丝酵母菌病(VVC)检查'],
    ['🩺 阴道/妇科', '绒毛穿刺取样术(CVS)(10-13周+6)'],
    ['🩺 阴道/妇科', '羊膜腔穿刺术(羊水穿刺)(16-22周)'],
    ['❤️ 胎心监护', '多普勒听胎心'], ['❤️ 胎心监护', '缩宫素激惹试验(OCT/CST)'],
    ['🩸 血液检验', '总胆汁酸(TBA)'], ['🩸 血液检验', '抗甲状腺过氧化物酶抗体(TPOAb)'],
    ['🩸 血液检验', '抗甲状腺球蛋白抗体(TgAb)'],
    ['🩸 血液检验', '铁代谢(铁蛋白/血清铁/总铁结合力/转铁蛋白饱和度)'],
    ['🩸 血液检验', '25-羟基维生素D(25-OH-VitD)'],
    ['💧 尿液检验', '24小时尿蛋白定量'],
  ];
  const miss = SENTINEL.filter(([cat, name]) => where(name) !== cat)
    .map(([cat, name]) => `${name} 应在 ${cat} 实际 ${where(name) || '缺'}`);
  check('E5 哨兵项都在预期分类（妇科 3 项归位 / 大排畸与唐筛 NIPT 补回 / 规范名到位）',
    miss.length === 0, miss.slice(0, 6).join(' | '));
  const wrongCat = ['白带常规(阴道分泌物)', '支原体培养+药敏', '衣原体抗原检测', '多普勒听胎心']
    .filter((n) => where(n) === '📊 超声类');
  check('E5b 超声类不再混入妇科分泌物检查与胎心多普勒', wrongCat.length === 0, wrongCat.join(' | '));
  check('E6 预设选择器确实渲染 presetCategories（不是别的影子表）',
    /Object\.entries\(presetCategories\)/.test(src) && /filteredPresetCategories/.test(src));

  // ---- 报告自动分类：跑 .vue 真函数 ----
  const autoBuilt = buildFunctions(VUE, ['autoCategory']);
  check('E7 能从 .vue 抽出 autoCategory 并可执行', autoBuilt.ok,
    autoBuilt.ok ? 'ok' : `err=${autoBuilt.error && autoBuilt.error.message}`);
  if (autoBuilt.ok) {
    const auto = autoBuilt.api.autoCategory;
    const schedule = JSON.parse(fs.readFileSync(path.join(ROOT, 'app/server/node/data/checkup_schedule.json'), 'utf-8'));
    const scheduleNames = new Set();
    for (const c of schedule) for (const it of (c.items || [])) scheduleNames.add(typeof it === 'string' ? it : it.name);

    // 旧分类器（P3-103 修前原文）—— 只用于对照：证明修补真的改变了结果
    const oldAuto = (n) => {
      if (/B超|超声|NT|排畸|系统超声/i.test(n)) return 'b超';
      if (/血常规|血型|肝肾|乙肝|梅毒|HIV|唐氏|唐筛|DNA|糖耐|OGTT|凝血|GBS|链球菌|甲状腺/i.test(n)) return '血检';
      if (/尿常规/i.test(n)) return '尿检';
      if (/血压|体重|宫高|腹围/i.test(n)) return '血压';
      if (/血糖/i.test(n)) return '血糖';
      if (/胎心|胎监/i.test(n)) return '胎心';
      return '其他';
    };
    const FIXED_REAL = [
      ['肝功能(全套)', '血检'], ['肾功能(肌酐/尿素氮/尿酸)', '血检'], ['血HCG+孕酮', '血检'],
      ['丙肝抗体(HCV筛查)', '血检'], ['地中海贫血筛查(广东/广西/海南/湖南/湖北/四川/重庆等地区)', '血检'],
      ['子痫前期联合筛查(可选)', '血检'], ['肝功能+血清胆汁酸(妊娠期肝内胆汁淤积症高发地区)', '血检'],
      ['胎儿心脏彩超(如有指征)', 'b超'], ['OCT催产素激惹试验', '胎心'],
      ['羊水指数(AFI)测量', 'b超'], ['羊水最大深度测量', 'b超'], ['胎盘位置及成熟度评估', 'b超'],
      ['脐动脉血流S/D比值监测', 'b超'], ['脐带绕颈评估', 'b超'], ['胎儿生物物理评分(BPP)', 'b超'],
      ['宫颈长度测量(经阴道)', 'b超'], ['多普勒听胎心', '胎心'], ['缩宫素激惹试验(OCT/CST)', '胎心'],
      ['尿蛋白定性', '尿检'], ['24小时尿蛋白定量', '尿检'], ['尿沉渣镜检', '尿检'], ['尿培养+药敏', '尿检'],
      ['尿酮体', '尿检'], ['尿糖', '尿检'],
      ['糖化血红蛋白(HbA1c)', '血糖'], ['胰岛素释放试验', '血糖'], ['C肽释放试验', '血糖'],
      ['铁代谢(铁蛋白/血清铁/总铁结合力/转铁蛋白饱和度)', '血检'], ['25-羟基维生素D(25-OH-VitD)', '血检'],
      ['叶酸水平', '血检'], ['总胆汁酸(TBA)', '血检'], ['ABO溶血筛查', '血检'],
      ['TORCH筛查(弓形虫/风疹/巨细胞/单纯疱疹)', '血检'],
      ['甲状腺功能(甲功5项)', '血检'], ['凝血功能4项(PT/APTT/TT/FIB)', '血检'], ['乙肝五项(两对半)', '血检'],
      ['HIV抗体', '血检'], ['梅毒螺旋体(TPPA/RPR)', '血检'], ['血型鉴定(ABO+Rh)', '血检'],
      ['血压测量(收缩压/舒张压)', '血压'], ['体重测量', '血压'], ['胎心监护(NST,20分钟)', '胎心'],
      ['NT超声(颈项透明层)', 'b超'], ['大排畸超声(系统B超)', 'b超'],
    ];
    const bad = FIXED_REAL.filter(([n, want]) => auto(n) !== want).map(([n, want]) => `${n} 期望 ${want} 实际 ${auto(n)}`);
    check(`E8 修复后的 autoCategory：${FIXED_REAL.length} 条真名分类正确（血液/超声/尿液/胎心/血糖/血压）`,
      bad.length === 0, bad.slice(0, 6).join(' | '));

    // 对照：旧分类器确实把其中一批判成「其他」
    const oldWrong = ['肝功能(全套)', '血HCG+孕酮', '胎儿心脏彩超(如有指征)', 'OCT催产素激惹试验',
      '羊水指数(AFI)测量', '糖化血红蛋白(HbA1c)', '尿蛋白定性', '铁代谢(铁蛋白/血清铁/总铁结合力/转铁蛋白饱和度)']
      .filter((n) => oldAuto(n) === '其他');
    check('E9 对照：旧分类器确实把这批真名判成「其他」（证明修补有意义，不是恒真）',
      oldWrong.length === 8, `旧分类器判成其他 ${oldWrong.length}/8`);

    // 排期 55 个子项：除白名单（建档/心电图/骨盆测量/宫颈检查/胎位检查/分娩征兆/胎盘功能/羊水穿刺）
    // 之外，一律不得落「其他」
    const OK_OTHER = /^(建档|心电图|羊水穿刺|胎位检查|骨盆测量|宫颈检查\(Bishop|分娩征兆|胎盘功能评估)/;
    const unexpectedOther = [...scheduleNames].filter((n) => auto(n) === '其他' && !OK_OTHER.test(n));
    check('E10 排期表 55 个真实子项中不再有血液/超声/尿液/胎心项被误归「其他」',
      scheduleNames.size >= 50 && unexpectedOther.length === 0,
      `共 ${scheduleNames.size} 个子项；误归：${unexpectedOther.join(' | ') || '无'}`);
  }
}

const pass = results.filter(r => r.pass).length;
const fail = results.length - pass;
console.log('\n================ 结果 ================');
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}  || ${r.detail}`);
console.log(`\n通过 ${pass} / ${results.length}，失败 ${fail}`);
process.exit(fail === 0 ? 0 : 1);
