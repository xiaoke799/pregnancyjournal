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

const full = buildStatsExport({
  rows,
  pregnancy,
  customTypes,
  hiddenTypes: ['lh', 'cr_hidden'],
  checkups: [{ checkup_date: '2026-12-22', checkup_type: 'standard', hospital: '市妇幼' }],
  diaries: [{ entry_date: '2026-12-22', title: '第一次产检' }],
  today: '2026-12-29',
});
const text = full.lines.join('\n');
const summaryText = text.split('【二、每日记录清单】')[0];
const dailyText = text.split('【二、每日记录清单】')[1] || '';

console.log('\n[1] 汇总口径与隐藏项');
check('生成了完整 CSV（含标题/孕期信息/导出日期）', text.includes('孕程记 · 统计汇总与每日记录清单') && text.includes('孕期,小豆,末次月经,2026-11-10') && text.includes('预产期,2027-08-17,导出日期,2026-12-29'), text.slice(0, 200));
check('体重汇总给首次/最新/变化/平均/范围', summaryText.includes('体重,首次 60.5 kg；最新 61.2 kg；变化 +0.7 kg；平均 60.85 kg；范围 60.5~61.2 kg,2'));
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
check('睡眠汇总含质量分布', summaryText.includes('睡眠,最新 7.5 小时；平均 7.5 小时；范围 7.5 小时；质量：好 1 天'));
check('症状频次跨天累加', summaryText.includes('症状,记录 2 天；孕吐 2 次、腰酸 1 次,2'));
check('水肿归类中文标签', summaryText.includes('水肿,记录 1 天；轻度 1 天,1'));
check('便便解析 JSON 汇总', summaryText.includes('便便,记录 1 天；共 1 次；便质：正常 1 天；颜色：棕色 1 天'));
check('运动累计与类型分布', summaryText.includes('运动,记录 1 天；累计 30 分钟；平均 30 分钟/次；类型：散步 1 天；强度：轻松 1 天'));
check('心情分值转中文', summaryText.includes('心情,记录 1 天；不错 1 天'));
check('计划带最近内容', summaryText.includes('计划,记录 1 天；最近：补铁'));
check('自定义数值项汇总（平均值/范围）', summaryText.includes('喝水,最新 2.5 杯；平均 2.25 杯；范围 2~2.5 杯,2'));
check('CSV 公式注入不被当公式（带中文前缀且引号按 CSV 规则转义）', !/(^|,)=HYPERLINK/m.test(text) && text.includes('饮食备注 =HYPERLINK(""http://evil.example/x"",""点我"")'));

console.log('\n[2] 每日记录清单');
check('涉及天数按日期去重（含产检/日记同日合并）', full.dayCount === 2 && text.includes('涉及天数,2'));
check('每日行含孕周（2026-12-20 = 孕5周+5天）', dailyText.includes('2026-12-20,孕5周+5天,'));
check('单日清单包含各项可读文本与按项备注', dailyText.includes('体重 60.5 kg（备注：早上空腹）') && dailyText.includes('症状 孕吐、腰酸') && dailyText.includes('便便 1 次，正常，棕色'));
check('自定义条目在每日清单中带名称与单位', dailyText.includes('喝水 2 杯') && dailyText.includes('喝水 2.5 杯'));
check('当天产检与日记进入每日清单且码值翻中文', dailyText.includes('产检（常规产检 · 市妇幼）') && dailyText.includes('日记《第一次产检》'));
check('记录页日记/备注字段去 HTML 并截断', dailyText.includes('日记/备注 今天状态不错'));
check('每日清单按日期升序', dailyText.indexOf('2026-12-20') < dailyText.indexOf('2026-12-22'));
check('记录项数按当天实际项目计数', /2026-12-22,孕6周\+0天,\d+,/.test(dailyText) && Number((dailyText.match(/2026-12-22,孕6周\+0天,(\d+),/) || [])[1]) >= 5);

console.log('\n[3] 隐藏说明与筛选边界');
check('有隐藏项时写入说明', text.includes('按当前设备的记录项显示设置导出') && text.includes('已隐藏的记录项不包含'));
const filtered = buildStatsExport({ rows, pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29', dateFrom: '2026-12-21', dateTo: '2026-12-22' });
const ftext = filtered.lines.join('\n');
check('date_from/date_to 过滤生效', filtered.dayCount === 1 && ftext.includes('2026-12-22') && !ftext.includes('2026-12-20') && ftext.includes('统计范围,2026-12-21 ~ 2026-12-22'));
check('无隐藏项时说明不提隐藏', ftext.includes('统计口径与 App「统计」页一致') && !ftext.includes('按当前设备的记录项显示设置导出'));
const empty = buildStatsExport({ rows: [], pregnancy, customTypes: [], hiddenTypes: [], checkups: [], diaries: [], today: '2026-12-29' });
check('空数据 dayCount=0 且给出占位行', empty.dayCount === 0 && empty.lines.join('\n').includes('（暂无记录）'));
const allHidden = buildStatsExport({ rows, pregnancy, customTypes: [], hiddenTypes: _internal.ITEMS.map((i) => i.type), checkups: [], diaries: [], today: '2026-12-29' });
check('全部内置项隐藏且无产检日记时 dayCount=0', allHidden.dayCount === 0);
const beforeLmp = _internal.gestationalText(pregnancy, '2026-11-01');
check('早于末次月经的日期不写成孕0周', beforeLmp === '未孕', beforeLmp);

console.log('\n[4] 接线静态核查');
const statsView = read('frontend/src/views/StatsView.vue');
const settingsView = read('frontend/src/views/SettingsView.vue');
const btn = read('frontend/src/views/StatsView/StatsExportButton.vue');
const exportRoute = read('app/server/node/routes/export.js');
check('统计页引入并挂载 StatsExportButton', /import StatsExportButton from '\.\/StatsView\/StatsExportButton\.vue'/.test(statsView) && /<StatsExportButton\s*\/>/.test(statsView));
check('设置页数据导出区挂载 inline 按钮', /import StatsExportButton from '@\/views\/StatsView\/StatsExportButton\.vue'/.test(settingsView) && /<StatsExportButton variant="inline" \/>/.test(settingsView));
check('按钮组件走 /export/stats-csv + check=1 预检', btn.includes("'/export/stats-csv'") && btn.includes('check: 1') && btn.includes("check.data?.count"));
check('按钮组件带上 pregnancy_id 与 hidden_types', btn.includes('pregnancy_id: pregnancyId') && btn.includes('hidden_types: hiddenRecordTypes.value.join'));
check('按钮组件用隐藏 <a> 直链下载（非 blob）', btn.includes("document.createElement('a')") && !btn.includes('URL.createObjectURL'));
check('后端注册 /export/stats-csv 路由并调用 buildStatsExport', exportRoute.includes("router.get('/export/stats-csv', verifyAuth") && exportRoute.includes('buildStatsExport({') && exportRoute.includes("require('../services/stats-export.js')"));
check('后端 check=1 返回 count、空数据返回 1001', exportRoute.includes("req.query.check === '1'") && exportRoute.includes('count: out.dayCount') && exportRoute.includes('没有可导出的记录'));
check('后端响应带 RFC5987 中文文件名与 BOM', exportRoute.includes('孕程记_统计与每日清单_') && exportRoute.includes("filename*=UTF-8''") && exportRoute.includes("'\\uFEFF'"));

console.log(`\n${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);