#!/usr/bin/env node
/**
 * 统计汇总 + 每日记录清单导出：纯函数 + 接线静态核查。
 *
 * 跑法：node tools/verify/verify_stats_export.js
 * 反例自检：PJ_STATS_EXPORT_MODULE=<改坏的服务副本> node tools/verify/verify_stats_export.js
 *           （副本返回空 lines 时必须判红，证明确实在验 buildStatsExport 的输出）
 */
const fs = require('fs');
const path = require('path');
const ROOT = require('./_env').REPO;

const SVC_PATH = process.env.PJ_STATS_EXPORT_MODULE
  || path.join(ROOT, 'app/server/node/services/stats-export.js');
const { buildStatsExport, _internal } = require(SVC_PATH);

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

const rows = [
  {
    record_date: '2026-12-20',
    weight: '60.5',
    blood_pressure_systolic: '120',
    blood_pressure_diastolic: '80',
    blood_glucose_fasting: '5.1',
    symptoms: JSON.stringify(['孕吐', '腰酸']),
    edema_level: 'mild',
    stool_record: JSON.stringify({ count: 1, consistency: 'normal', color: 'brown' }),
    sleep_hours: '7.5',
    sleep_quality: 'good',
    sleep_start: '22:30',
    sleep_end: '06:40',
    mood: '4',
    custom_records: JSON.stringify({ cr_abc: '2', cr_hidden: '99' }),
    record_notes: JSON.stringify({ weight: '早上空腹' }),
    diet_note: '=HYPERLINK("http://evil.example/x","点我")',
  },
  {
    record_date: '2026-12-22',
    weight: '61.2',
    blood_pressure_systolic: '126',
    blood_pressure_diastolic: '82',
    hcg_value: '1200',
    hcg_weeks: '6.5',
    symptoms: JSON.stringify(['孕吐']),
    exercise_type: '散步',
    exercise_duration: '30',
    exercise_intensity: '轻松',
    plan_text: '补铁',
    plan_date: '2026-12-24',
    is_plan_done: 1,
    custom_records: JSON.stringify({ cr_abc: '2.5' }),
    note: '<p>今天状态不错</p>',
  },
];
const customTypes = [
  { id: 'cr_abc', name: '喝水', kind: 'number', unit: '杯' },
  { id: 'cr_hidden', name: '隐藏项', kind: 'number', unit: '次' },
  { id: 'cr_text', name: '枕边话', kind: 'text' },
];
const pregnancy = { baby_name: '小豆', last_period_date: '2026-11-10', due_date: '2027-08-17' };
const checkups = [{
  checkup_date: '2026-12-22',
  checkup_type: 'standard',
  hospital: '市妇幼',
  gestational_week: 6,
  gestational_day: 0,
  weight: '61.5',
  blood_pressure: '118/76',
  fetal_heart_rate: '150',
  fundal_height: '18',
  abdominal_circumference: '85',
  notes: '<p>胎心正常，注意补铁</p>',
}];

const full = buildStatsExport({
  rows,
  pregnancy,
  customTypes,
  hiddenTypes: ['lh', 'cr_hidden'],
  checkups,
  diaries: [{ entry_date: '2026-12-22', title: '第一次产检' }],
  today: '2026-12-29',
});
const text = full.lines.join('\n');
const summaryText = text.split('【二、每日记录清单】')[0];
const dailyText = (text.split('【二、每日记录清单】')[1] || '').split('【三、产检记录】')[0];
const checkupText = text.split('【三、产检记录】')[1] || '';

console.log('\n[1] 汇总口径与隐藏项');
check('生成了完整 CSV（含标题/孕期信息/导出日期）', text.includes('孕程记 · 统计汇总与每日记录清单') && text.includes('孕期,小豆,末次月经,2026-11-10') && text.includes('预产期,2027-08-17,导出日期,2026-12-29'), text.slice(0, 200));
check('体重汇总给首次/最新/变化/平均/范围/较孕期首条', summaryText.includes('体重,首次 60.5 kg；最新 61.2 kg；变化 +0.7 kg；平均 60.85 kg；范围 60.5~61.2 kg；较孕期首条 +0.7 kg,2,2026-12-22'), summaryText.split('\n').find((l) => l.startsWith('体重,')));
check('统计汇总带「最近记录」日期列', summaryText.includes('统计项,统计结果,记录天数,最近记录')
  && /\n?计划,记录 1 天；最近：补铁；已完成 1 天,1,2026-12-22/.test(summaryText.replace(/\r/g, '')), summaryText.split('\n').find((l) => l.startsWith('计划,')));
check('隐藏项不进入每日清单', (() => {
  const hiddenWeight = buildStatsExport({ rows, pregnancy, customTypes, hiddenTypes: ['weight', 'cr_hidden'], checkups: [], diaries: [], today: '2026-12-29' });
  const ht = hiddenWeight.lines.join('\n');
  const hd = ht.split('【二、每日记录清单】')[1] || '';
  return !ht.includes('体重') && !hd.includes('体重 60.5') && !hd.includes('体重 61.2') && ht.includes('按当前设备的记录项显示设置导出');
})());
check('隐藏项 cr_hidden 不进入统计与每日清单', !text.includes('隐藏项') && !text.includes('99'));
check('可见项血压给出最近/平均/范围', summaryText.includes('血压,最近 126/82 mmHg；平均 123/81 mmHg；范围 收缩 120~126、舒张 80~82 mmHg'));
check('血糖按空腹/餐后子项汇总', summaryText.includes('孕期血糖,空腹 最新 5.1、平均 5.1 mmol/L'));
check('hCG 汇总含最新孕周', summaryText.includes('hCG,最新 1200 mIU/mL；平均 1200 mIU/mL；范围 1200 mIU/mL；最近记录孕周 6.5 周'));
check('睡眠汇总含质量分布与最近时段', summaryText.includes('睡眠,最新 7.5 小时；平均 7.5 小时；范围 7.5 小时；质量：好 1 天；最近时段 22:30~06:40'));
check('症状频次跨天累加', summaryText.includes('症状,记录 2 天；孕吐 2 次、腰酸 1 次,2'));
check('水肿归类中文标签', summaryText.includes('水肿,记录 1 天；轻度 1 天,1'));
check('便便解析 JSON 汇总', summaryText.includes('便便,记录 1 天；共 1 次；便质：正常 1 天；颜色：棕色 1 天'));
check('运动累计与类型分布', summaryText.includes('运动,记录 1 天；累计 30 分钟；平均 30 分钟/次；类型：散步 1 天；强度：轻松 1 天'));
check('心情分值转中文', summaryText.includes('心情,记录 1 天；不错 1 天'));
check('计划带最近内容与完成天数', summaryText.includes('计划,记录 1 天；最近：补铁；已完成 1 天'), summaryText.split('\n').find((l) => l.startsWith('计划,')));
check('自定义数值项汇总（平均值/范围）', summaryText.includes('喝水,最新 2.5 杯；平均 2.25 杯；范围 2~2.5 杯,2'));
check('CSV 公式注入不被当公式（带中文前缀且引号按 CSV 规则转义）', !/(^|,)=HYPERLINK/m.test(text) && text.includes('饮食备注 =HYPERLINK(""http://evil.example/x"",""点我"")'));

console.log('\n[2] 每日记录清单');
check('涉及天数按日期去重（含产检/日记同日合并）', full.dayCount === 2 && text.includes('涉及天数,2'));
check('每日行含孕周（2026-12-20 = 孕5周+5天）', dailyText.includes('2026-12-20,孕5周+5天,'));
check('单日清单包含各项可读文本与按项备注', dailyText.includes('体重 60.5 kg（备注：早上空腹）') && dailyText.includes('症状 孕吐、腰酸') && dailyText.includes('便便 1 次，正常，棕色'));
check('睡眠起止时间进入每日清单', dailyText.includes('睡眠 22:30~06:40，7.5 小时（好）'), dailyText.split('\n').find((l) => l.includes('2026-12-20')));
check('计划日期与完成状态进入每日清单', dailyText.includes('计划 补铁（计划日期 2026-12-24，已完成）'), dailyText.split('\n').find((l) => l.includes('2026-12-22')));
check('自定义条目在每日清单中带名称与单位', dailyText.includes('喝水 2 杯') && dailyText.includes('喝水 2.5 杯'));
check('当天产检与日记进入每日清单且码值翻中文', dailyText.includes('产检（常规产检 · 市妇幼）') && dailyText.includes('日记《第一次产检》'));
check('记录页日记/备注字段去 HTML 并截断', dailyText.includes('日记/备注 今天状态不错'));
check('每日清单按日期升序', dailyText.indexOf('2026-12-20') < dailyText.indexOf('2026-12-22'));
check('记录项数按当天实际项目计数', /2026-12-22,孕6周\+0天,\d+,/.test(dailyText) && Number((dailyText.match(/2026-12-22,孕6周\+0天,(\d+),/) || [])[1]) >= 5);

console.log('\n[3] 产检记录与日期范围');
check('产检记录单独成段并带检查数值与备注', checkupText.includes('日期,孕周,产检类型 / 医院,检查记录与备注')
  && checkupText.includes('2026-12-22,孕6周+0天,常规产检 · 市妇幼,体重 61.5 kg；血压 118/76；胎心 150 bpm；宫高 18 cm；腹围 85 cm；备注 胎心正常，注意补铁'),
  checkupText.slice(0, 400));
check('没有产检时给占位行', (() => {
  const noCheckup = buildStatsExport({ rows: [], pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29' });
  return noCheckup.lines.join('\n').includes('（暂无产检记录）');
})());
check('隐藏体重/血压时产检记录里的同名字段也不导出', (() => {
  const hc = buildStatsExport({ rows: [], pregnancy, customTypes: [], hiddenTypes: ['weight', 'blood_pressure'], checkups, diaries: [], today: '2026-12-29' });
  const ht = hc.lines.join('\n');
  return !ht.includes('体重 61.5') && !ht.includes('血压 118/76') && ht.includes('胎心 150 bpm') && ht.includes('备注 胎心正常，注意补铁');
})());
const cgFallback = typeof _internal.checkupGestationalText === 'function'
  ? _internal.checkupGestationalText(null, { checkup_date: '2026-12-22', gestational_week: 6, gestational_day: 3 })
  : '(旧版无此函数)';
check('产检孕周算不出时回退产检自带的孕周/天', cgFallback === '孕6周+3天', cgFallback);
const cgBeforeLmp = typeof _internal.checkupGestationalText === 'function'
  ? _internal.checkupGestationalText(pregnancy, { checkup_date: '2026-11-01', gestational_week: 0, gestational_day: 0 })
  : '(旧版无此函数)';
check('产检日期早于末次月经且孕周为 0 时写未孕', cgBeforeLmp === '未孕', cgBeforeLmp);
check('有隐藏项时写入说明', text.includes('按当前设备的记录项显示设置导出') && text.includes('已隐藏的记录项不包含'));
const filtered = buildStatsExport({ rows, pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29', dateFrom: '2026-12-21', dateTo: '2026-12-22' });
const ftext = filtered.lines.join('\n');
check('date_from/date_to 过滤生效', filtered.dayCount === 1 && ftext.includes('2026-12-22') && !ftext.includes('2026-12-20') && ftext.includes('统计范围,2026-12-21 ~ 2026-12-22'));
check('按范围导出时体重仍以全孕期第一条为基准（较孕期首条）', /\n?体重,首次 61.2 kg；最新 61.2 kg；变化 \+0 kg；平均 61.2 kg；范围 61.2 kg；较孕期首条 \+0.7 kg,1,2026-12-22/.test(ftext.replace(/\r/g, '')), ftext.split('\n').find((l) => l.startsWith('体重,')));
check('无隐藏项时说明不提隐藏', ftext.includes('统计口径与 App「统计」页一致') && !ftext.includes('按当前设备的记录项显示设置导出'));
const empty = buildStatsExport({ rows: [], pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29' });
check('空数据 dayCount=0 且给出占位行', empty.dayCount === 0 && empty.lines.join('\n').includes('（暂无记录）'));
const allHidden = buildStatsExport({ rows, pregnancy, customTypes: [], hiddenTypes: _internal.ITEMS.map((i) => i.type), checkups: [], diaries: [], today: '2026-12-29' });
check('全部内置项隐藏且无产检日记时 dayCount=0', allHidden.dayCount === 0);
const beforeLmp = _internal.gestationalText(pregnancy, '2026-11-01');
check('早于末次月经的日期不写成孕0周', beforeLmp === '未孕', beforeLmp);

console.log('\n[4] 新增字段与旧数据兼容');
const sleepOnly = buildStatsExport({
  rows: [{ record_date: '2026-12-25', sleep_start: '23:00', sleep_end: '07:00' }],
  pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29',
});
const sleepOnlyText = sleepOnly.lines.join('\n');
check('只填睡眠起止（未填时长/质量）也进入统计与每日清单', sleepOnlyText.includes('睡眠,') && sleepOnlyText.includes('最近时段 23:00~07:00') && sleepOnlyText.includes('睡眠 23:00~07:00'));
const legacySleep = buildStatsExport({
  rows: [{ record_date: '2026-12-25', note: '22:00~07:00', sleep_hours: '8' }],
  pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29',
});
const legacyRangeVal = typeof _internal.sleepRangeOf === 'function'
  ? _internal.sleepRangeOf({ note: '22:00~07:00' })
  : '(旧版无此函数)';
check('旧数据 note 里的睡眠时段可回退识别', legacySleep.lines.join('\n').includes('睡眠 22:00~07:00，8 小时'), legacyRangeVal);
const planZero = buildStatsExport({
  rows: [{ record_date: '2026-12-25', weight: '60', is_plan_done: 0 }],
  pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29',
});
check('计划完成标记默认 0 不会被当成有记录', !planZero.lines.join('\n').includes('计划,'), planZero.lines.join('\n').split('\n').find((l) => l.startsWith('计划,')));

const alertRows = [
  // 压线：血压/血糖等于界值即报，胎心 160 仍属正常
  { record_date: '2026-12-23', blood_pressure_systolic: '140', blood_pressure_diastolic: '90', blood_glucose_fasting: '5.3', blood_glucose_1h: '7.8', blood_glucose_2h: '6.7', fetal_heart_rate: '160' },
  // 全部在参考区间内（含下界 3.3 与胎心 110）
  { record_date: '2026-12-24', blood_pressure_systolic: '139', blood_pressure_diastolic: '89', blood_glucose_fasting: '3.3', blood_glucose_1h: '7.7', blood_glucose_2h: '6.6', fetal_heart_rate: '110' },
  // 低于下界 + 胎心偏快
  { record_date: '2026-12-25', blood_pressure_systolic: '89', blood_pressure_diastolic: '59', blood_glucose_fasting: '3.29', fetal_heart_rate: '161' },
  // 胎心偏慢
  { record_date: '2026-12-26', fetal_heart_rate: '109' },
];
const alertExport = buildStatsExport({
  rows: alertRows, pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29',
});
const alertText = alertExport.lines.join('\n');
const alertSection = alertText.split('【四、参考区间提醒】')[1] || '';
const measuredNormal = buildStatsExport({
  rows: [{ record_date: '2026-12-23', blood_pressure_systolic: '120', blood_pressure_diastolic: '80' }],
  pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29',
});

console.log('\n[5] 参考区间提醒（与统计页同口径）');
check('越界明细单独成段（含表头）', alertSection.includes('日期,孕周,指标,数值与提示'), alertSection.slice(0, 200));
check('压线即报：140/90、5.3、7.8、6.7 都计为越界', alertSection.includes('收缩压,140 mmHg，偏高（≥140）')
  && alertSection.includes('舒张压,90 mmHg，偏高（≥90）')
  && alertSection.includes('空腹血糖,5.3 mmol/L，偏高（≥5.3）')
  && alertSection.includes('餐后1h,7.8 mmol/L，偏高（≥7.8）')
  && alertSection.includes('餐后2h,6.7 mmol/L，偏高（≥6.7）'), alertSection);
check('胎心 110~160 为闭区间（160/110 不报，161 报偏快，109 报偏慢）', !alertSection.includes('160 bpm')
  && !alertSection.includes('110 bpm') && alertSection.includes('胎心率,161 bpm，偏快（>160）')
  && alertSection.includes('胎心率,109 bpm，偏慢（<110）'), alertSection);
check('低于下界给出偏低提示（<90 / <60 / <3.3）', alertSection.includes('收缩压,89 mmHg，偏低（<90）')
  && alertSection.includes('舒张压,59 mmHg，偏低（<60）')
  && alertSection.includes('空腹血糖,3.29 mmol/L，偏低（<3.3）'), alertSection);
check('alertCount 与逐条提醒数量一致且按日期升序', alertExport.alertCount === 10
  && alertSection.indexOf('2026-12-23') < alertSection.indexOf('2026-12-25')
  && alertSection.indexOf('2026-12-25') < alertSection.indexOf('2026-12-26'), `alertCount=${alertExport.alertCount}`);
check('越界行带孕周且正常日不出现', alertSection.includes('2026-12-23,孕6周+1天,收缩压') && !alertSection.includes('2026-12-24'), alertSection);
check('隐藏血压/血糖后只保留可见项的提醒', (() => {
  const h = buildStatsExport({ rows: alertRows, pregnancy, customTypes: [], hiddenTypes: ['blood_pressure', 'blood_glucose'], checkups: [], diaries: [], today: '2026-12-29' });
  const hs = (h.lines.join('\n').split('【四、参考区间提醒】')[1] || '');
  return h.alertCount === 2 && !hs.includes('收缩压') && !hs.includes('空腹血糖') && hs.includes('胎心率,161 bpm');
})());
check('没有越界但测过时写「均在参考区间内」', (() => {
  const s = measuredNormal.lines.join('\n').split('【四、参考区间提醒】')[1] || '';
  return measuredNormal.alertCount === 0 && s.includes('（已记录的可判读指标均在参考区间内）');
})());
check('完全没测过时不写「均在区间内」', (empty.lines.join('\n').split('【四、参考区间提醒】')[1] || '').includes('未测项目不代表正常'));
const judge = _internal.judgeRefValue;
const defs = _internal.REF_ALERT_DEFS || [];
const sysDef = defs.find((d) => d.label === '收缩压');
const fhrDef = defs.find((d) => d.label === '胎心率');
check('judgeRefValue 边界与前端 judgeValue 一致', typeof judge === 'function' && !!sysDef && !!fhrDef
  && judge(sysDef, '139') === 'ok' && judge(sysDef, '140') === 'high' && judge(sysDef, '90') === 'ok'
  && judge(sysDef, '89') === 'low' && judge(sysDef, '') === 'ok' && judge(sysDef, 'abc') === 'ok'
  && judge(fhrDef, '110') === 'ok' && judge(fhrDef, '160') === 'ok'
  && judge(fhrDef, '161') === 'high' && judge(fhrDef, '109') === 'low');

console.log('\n[6] 接线静态核查');
const statsView = read('frontend/src/views/StatsView.vue');
const settingsView = read('frontend/src/views/SettingsView.vue');
const btn = read('frontend/src/views/StatsView/StatsExportButton.vue');
const exportRoute = read('app/server/node/routes/export.js');
const statsBlock = exportRoute.slice(exportRoute.indexOf("router.get('/export/stats-csv'"), exportRoute.indexOf('function _htmlToPlainText'));
check('统计页引入并挂载 StatsExportButton', /import StatsExportButton from '\.\/StatsView\/StatsExportButton\.vue'/.test(statsView) && /<StatsExportButton\s*\/>/.test(statsView));
check('设置页数据导出区挂载 inline 按钮', /import StatsExportButton from '@\/views\/StatsView\/StatsExportButton\.vue'/.test(settingsView) && /<StatsExportButton variant="inline" \/>/.test(settingsView));
check('按钮组件走 /export/stats-csv + check=1 预检', btn.includes("'/export/stats-csv'") && btn.includes('check: 1') && btn.includes("check.data?.count"));
check('按钮组件带上 pregnancy_id 与 hidden_types', btn.includes('pregnancy_id: pregnancyId') && btn.includes('hidden_types: hiddenRecordTypes.value.join'));
check('统计页导出面板提供范围切换并传 date_from/date_to', btn.includes("'7d'") && btn.includes("'30d'") && btn.includes("'90d'") && btn.includes("'custom'") && btn.includes('date_from') && btn.includes('date_to') && btn.includes('stats-export-ranges') && btn.includes("props.variant === 'panel' ? rangeQuery(range.value) : {}"));
check('面板支持自定义起止日期（原生 date 输入 + 必填/先后校验 + 默认近30天）', btn.includes('type="date"') && btn.includes('v-model="customFrom"') && btn.includes('v-model="customTo"') && btn.includes(':max="todayKey"')
  && btn.includes("r === 'custom'") && btn.includes('请选择自定义导出的开始和结束日期') && btn.includes('开始日期不能晚于结束日期')
  && btn.includes("rangeQuery('30d')") && btn.includes('请选择起止日期') && btn.includes('stats-export-custom'));
check('提醒与汇总接线：前端文案/路由日志带上参考区间提醒', btn.includes('产检记录与参考区间提醒') && exportRoute.includes('alerts: out.alertCount') && read('app/server/node/services/stats-export.js').includes('alertCount: refAlerts.length'));
check('范围按本地时区计算（不用 toISOString 避免跨日）', !btn.includes('toISOString(') && btn.includes('formatLocalDate'));
check('按钮组件用隐藏 <a> 直链下载（非 blob）', btn.includes("document.createElement('a')") && !btn.includes('URL.createObjectURL'));
check('后端注册 /export/stats-csv 路由并调用 buildStatsExport', exportRoute.includes("router.get('/export/stats-csv', verifyAuth") && exportRoute.includes('buildStatsExport({') && exportRoute.includes("require('../services/stats-export.js')"));
check('后端校验日期格式与先后顺序', statsBlock.includes('config.isValidDate(dateFrom)') && statsBlock.includes('config.isValidDate(dateTo)') && statsBlock.includes('开始日期不能晚于结束日期'));
check('后端一次取全孕期记录、范围过滤交给服务层（保住体重基准）', statsBlock.includes('SELECT * FROM daily_record WHERE 1=1') && !statsBlock.includes('AND record_date >= ?') && !statsBlock.includes('AND record_date <= ?') && statsBlock.includes('ORDER BY record_date ASC'));
check('产检查询取全字段供产检记录段使用', statsBlock.includes('SELECT * FROM prenatal_checkup WHERE 1=1') && statsBlock.includes('ORDER BY checkup_date ASC'));
check('后端 check=1 返回 count、空数据返回 1001', exportRoute.includes("req.query.check === '1'") && exportRoute.includes('count: out.dayCount') && exportRoute.includes('没有可导出的记录'));
check('后端响应带 RFC5987 中文文件名与 BOM', exportRoute.includes('孕程记_统计与每日清单_') && exportRoute.includes("filename*=UTF-8''") && exportRoute.includes("'\\uFEFF'"));

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);