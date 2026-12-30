// Web 跨页回归：提取实际 SFC 函数，手动控制请求完成顺序。无网络、无真实用户数据。
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const fromUI = require('module').createRequire(path.resolve(__dirname, '../../frontend/package.json'));
const { ref, computed } = fromUI('vue');
const ts = fromUI('typescript');
const dayjs = fromUI('dayjs');
const src = name => fs.readFileSync(path.resolve(__dirname, '../../frontend/src', name + '.vue'), 'utf8');
const record = src('views/RecordView');
const calendar = src('components/record/MiniCalendar');
const quick = src('components/record/QuickLogDialog');
const settings = src('views/SettingsView');
const stats = src('views/StatsView/StatsPanel');
const statsPage = src('views/StatsView');
const checkup = src('views/CheckupScheduleView');
const home = src('views/DashboardView');
const quiet = { error() {}, success() {}, warning() {}, info() {} };
const validate = s => typeof s === 'string' && dayjs(s).isValid() && dayjs(s).format('YYYY-MM-DD') === s;
function extract(source, names, mocks = {}) {
  const script = fromUI('@vue/compiler-sfc').parse(source).descriptor.scriptSetup.content;
  const tree = ts.createSourceFile('view.ts', script, ts.ScriptTarget.Latest, true);
  const code = tree.statements.filter(s => ts.isFunctionDeclaration(s) && names.includes(s.name.text))
    .map(s => s.getText(tree)).join('\n');
  const env = { dayjs, ref, computed, isValidDateStr: validate, message: quiet, ...mocks };
  const js = fromUI('esbuild').transformSync(code, { loader: 'ts', target: 'es2020' }).code;
  return new Function(...Object.keys(env), js + '\nreturn {' + names.join(',') + '}')(...Object.values(env));
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const profile = () => ({ currentPregnancy: { id: 'sample', baby_name: '原昵称', last_period_date: '2026-06-01', due_date: '2027-03-08' }, fetchActivePregnancy: async () => {} });
const cases = [];
function test(name, run) { cases.push({ name, run }); }

for (const oldFails of [false, true]) test('换日后忽略迟到的' + (oldFails ? '错误' : '数值'), async () => {
  const older = deferred(), newer = deferred();
  const state = { recordRequest: 0, pregnancyStore: profile(), selectedDate: ref('2026-12-01'), recordsLoading: ref(false), recordsError: ref(''), currentRecords: ref([]),
    dailyRecordApi: { getByDate: (_, date) => date === '2026-12-01' ? older.promise : newer.promise } };
  const api = extract(record, ['fetchRecords'], state);
  const a = api.fetchRecords();
  state.selectedDate.value = '2026-12-02';
  const b = api.fetchRecords();
  newer.resolve({ code: 0, data: { record_date: '2026-12-02', weight: 62 } });
  await b;
  if (oldFails) older.reject(new Error('old')); else older.resolve({ code: 0, data: { record_date: '2026-12-01', weight: 60 } });
  await a;
  assert.equal(state.currentRecords.value[0].weight, 62);
  assert.equal(state.recordsError.value, '');
  assert.equal(state.recordsLoading.value, false);
});
test('空日期不能写到今天', async () => {
  const writes = [];
  const api = extract(record, ['doUpsert'], { pregnancyStore: profile(), saving: ref(false), quickReadPending: ref(false), quickReadError: ref(''), quickReadOwner: 'sample',
    dailyRecordApi: { upsert: async p => { writes.push(p); return { code: 0 }; } }, onRecordSaved() {} });
  assert.equal(await api.doUpsert({ record_date: '' }), false);
  assert.equal(writes.length, 0);
  assert.equal(await api.doUpsert({ record_date: '2026-12-02' }), true);
  assert.equal(writes[0].record_date, '2026-12-02');
});
test('日历跟随路由，日期标记随写入刷新', () => {
  assert(record.includes(':date="selectedDate" @select="onDateSelect"'));
  assert(calendar.includes('watch(() => props.date') && calendar.includes("startOf('month')"));
  assert(calendar.includes("addEventListener('record-added'") && calendar.includes("removeEventListener('record-added'"));
});
test('统计换日同步返回链接，重试不重置日期', () => {
  assert(stats.includes("emit('date-change'") && statsPage.includes('@date-change="syncRecordDate"'));
  assert(statsPage.includes('router.replace(') && statsPage.includes('recordDate: date'));
  assert(stats.includes('if (seq === 1)') && stats.includes('if (!isValidDateStr(date)) return'));
});
test('计数补记：读取失败拦截写入，并拒绝过期回包', async () => {
  const older = deferred(), newer = deferred();
  const state = { dayReadSeq: 0, dayExistLoading: ref(false), dayReadError: ref(''), dayRecord: ref(null),
    props: { pregnancyId: 'sample', type: 'contraction', show: true }, defaultDate: ref('2026-12-01'), form: ref({ date: '2026-12-02' }),
    dailyRecordApi: { getByDate: (_, date) => date === '2026-12-02' ? older.promise : newer.promise }, fillNote() {}, noteForType: () => '' };
  const api = extract(quick, ['readQuickDay'], state);
  const a = api.readQuickDay();
  state.form.value.date = '2026-12-03';
  const b = api.readQuickDay();
  newer.resolve({ code: 0, data: { contraction_count: 11 } }); await b;
  older.reject(new Error('stale')); await a;
  assert.equal(state.dayRecord.value.contraction_count, 11);
  assert.equal(state.dayReadError.value, '');
  state.dailyRecordApi.getByDate = async () => { throw new Error('offline'); };
  await api.readQuickDay();
  assert(state.dayReadError.value && !state.dayExistLoading.value);
  assert(quick.slice(quick.indexOf('async function save()')).includes('dayExistLoading.value || dayReadError.value'));
});
test('档案清空昵称会提交空值，修改昵称不改日期', async () => {
  const writes = [];
  const api = extract(settings, ['savePregnancy'], { pregnancyStore: profile(), dueDateMode: ref('lmp'), primaryDate: ref('2026-06-01'), babyName: ref(''), savingPregnancy: ref(false), switchingProfile: ref(false),
    pregnancyApi: { update: async (_, p) => { writes.push(p); return { code: 0 }; } }, loadDateForMode() {}, loadAllPregnancies: async () => {} });
  await api.savePregnancy();
  assert.deepEqual(writes, [{ baby_name: '' }]);
});
test('切换孕期用共享激活流程，回读目标 ID 后才提示成功', () => {
  assert(settings.includes('pregnancyStore.activatePregnancy(id)') && settings.includes('pregnancyStore.currentPregnancy?.id !== id'));
});
test('备份计划读取失败及未保存变更不允许立即执行', () => {
  assert(settings.includes('schedLoadError') && settings.includes('scheduleDirty.value'));
  assert(settings.includes('Number.isInteger(Number(schedForm.keep))') && settings.includes('Number.isInteger(Number(schedForm.every_days))'));
});
test('推送记录切筛选后，旧结果不能覆盖新结果', async () => {
  const prev = deferred(), next = deferred();
  const state = { pushLogRequest: 0, pushLogFilter: ref('today'), pushLogChannel: ref(''), PUSH_LOG_LIMIT: 300,
    pushLogError: ref(''), pushLogLoading: ref(false), pushLogs: ref([]), pushApi: { getLogs: k => k === 'today' ? prev.promise : next.promise } };
  const api = extract(settings, ['loadPushLogs'], state);
  const a = api.loadPushLogs(); state.pushLogFilter.value = 'all'; const b = api.loadPushLogs();
  next.resolve({ code: 0, data: [{ id: 2 }] }); await b;
  prev.resolve({ code: 0, data: [{ id: 1 }] }); await a;
  assert.equal(state.pushLogs.value[0].id, 2);
});
test('删除自定义产检需确认，日期失败恢复原值，报告错误可重试', () => {
  assert(checkup.includes('@click="confirmDeleteCustom(item)"') && checkup.includes('onPositiveClick:') && checkup.includes('deleteCustom(item.id)'));
  assert(checkup.includes('input.value = previous') && checkup.includes('reportErrors[item._key]') && checkup.includes('@click="loadReportsForItem(item)"'));
});
test('跨日刷新、卸载清理和过期汇总禁写', () => {
  assert(home.includes("addEventListener('visibilitychange', refreshDay)") && home.includes("removeEventListener('visibilitychange', refreshDay)"));
  assert(home.includes('clearInterval(') && home.includes('if (dashboardError.value || loading.value)'));
});
test('计数补记明确空记录后允许追加，加载时不能写入', async () => {
  const pending = deferred();
  const state = { dayReadSeq: 0, dayExistLoading: ref(false), dayReadError: ref(''), dayRecord: ref({ count: 12 }),
    props: { pregnancyId: 'sample', type: 'contraction', show: true }, defaultDate: ref('2026-12-01'), form: ref({ date: '2026-12-02' }),
    saving: ref(false), dailyRecordApi: { getByDate: () => pending.promise }, fillNote() {}, noteForType: () => '' };
  const api = extract(quick, ['readQuickDay', 'save'], state);
  const reading = api.readQuickDay();
  assert.equal(state.dayExistLoading.value, true);
  await api.save();
  pending.resolve({ code: 0, data: null }); await reading;
  assert.equal(state.dayExistLoading.value, false);
  assert.equal(state.dayRecord.value, null);
  assert.equal(state.dayReadError.value, '');
});
test('产检日期保存失败，输入值与已保存计划一致', async () => {
  const item = { id: 'a', _key: 'std_a' }, input = { value: '2026-12-03' };
  const state = { pregnancyStore: profile(), pendingDates: ref({}), scheduleDates: ref({ a: '2026-11-26' }), planDateRevision: 0,
    checkupApi: { setScheduleDate: async () => { throw new Error('offline'); } } };
  const api = extract(checkup, ['onDateChange'], state);
  await api.onDateChange(item, input);
  assert.equal(input.value, '2026-11-26');
  assert.deepEqual(state.pendingDates.value, {});
  input.value = '2026-12-04';
  state.checkupApi.setScheduleDate = async () => ({ code: 0 });
  await api.onDateChange(item, input);
  assert.equal(state.scheduleDates.value.a, '2026-12-04');
});
test('报告请求乱序与失败保留最近成功内容，显示重试', async () => {
  const old = deferred(), current = deferred(), item = { _key: 'visit', id: 'a' };
  const state = { reportSeq: 0, reportRequests: new Map(), reportErrors: ref({}), reportMap: ref({}), getCheckupTypeKey: () => 'standard',
    checkupApi: { listReports: () => old.promise } };
  const api = extract(checkup, ['loadReportsForItem'], state);
  const a = api.loadReportsForItem(item);
  state.checkupApi.listReports = () => current.promise;
  const b = api.loadReportsForItem(item);
  current.resolve({ code: 0, data: [{ id: 'new' }] }); await b;
  old.resolve({ code: 0, data: [] }); await a;
  state.checkupApi.listReports = async () => { throw new Error('offline'); };
  await api.loadReportsForItem(item);
  assert.equal(state.reportMap.value.visit[0].id, 'new');
  assert.equal(state.reportErrors.value.visit, true);
});
test('定时备份配置读取失败时，保存和执行都不发出', async () => {
  let writes = 0;
  const count = async () => { writes++; };
  const state = { scheduleRequest: 0, schedLoading: ref(false), schedLoadError: ref(false), savedSchedule: ref(''),
    schedSaving: ref(false), schedRunning: ref(false), schedCheckingDir: ref(false), scheduleDirty: ref(false),
    exportApi: { getBackupSchedule: async () => { throw new Error('offline'); }, saveBackupSchedule: count, runBackupScheduleNow: count } };
  const api = extract(settings, ['loadSchedule', 'saveSchedule', 'runScheduleNow'], state);
  await api.loadSchedule(); assert(state.schedLoadError.value && !state.schedLoading.value);
  await api.saveSchedule(); await api.runScheduleNow(); assert.equal(writes, 0);
});
test('首页跨日刷新，已打开的快捷表单不迁移', () => {
  let count = 0;
  const state = { todayStr: ref('2020-01-01'), newTodoDate: ref('2020-01-01'), newTodoTitle: ref(''), reminderOpen: ref(false),
    showFmQuickLog: ref(true), showContrQuickLog: ref(false), dashboardData: ref({}), dashboardError: ref(''), loadDashboard: () => count++ };
  const api = extract(home, ['refreshDay'], state);
  api.refreshDay(); assert.equal(state.todayStr.value, '2020-01-01');
  state.showFmQuickLog.value = false; api.refreshDay(); api.refreshDay();
  assert.equal(count, 1); assert.equal(state.todayStr.value, dayjs().format('YYYY-MM-DD'));
  assert.equal(state.newTodoDate.value, state.todayStr.value); assert.equal(state.dashboardData.value, null);
});
test('单项设置保存失败不显示为成功，也不覆盖未提交的其他输入', async () => {
  const st = { configured: true, enabled: true, saving: false, types: ['push_daily'], time: '08:00' };
  const env = { channelState: { demo: st }, pushApi: { saveChannelConfig: async () => { throw new Error('offline'); } } };
  const api = extract(settings, ['saveChannelPrefs'], env);
  await api.saveChannelPrefs('demo', { enabled: false });
  assert.equal(st.enabled, true); assert.equal(st.saving, false);
  env.pushApi.saveChannelConfig = async () => ({ code: 0 });
  await api.saveChannelPrefs('demo', { time: '09:30' });
  assert.equal(st.time, '09:30');
});
test('计划日无效、切档或读取中，不能提交补记', async () => {
  let writes = 0;
  const state = { pregnancyStore: profile(), saving: ref(false), quickReadPending: ref(true), quickReadError: ref(''), quickReadOwner: 'sample',
    dailyRecordApi: { upsert: async () => { writes++; return { code: 0 }; } }, onRecordSaved() {} };
  const api = extract(record, ['doUpsert'], state);
  await api.doUpsert({ record_date: '2026-12-02' });
  state.quickReadPending.value = false;
  await api.doUpsert({ record_date: '2026-02-30' });
  state.quickReadError.value = 'offline'; await api.doUpsert({ record_date: '2026-12-02' });
  state.quickReadError.value = ''; state.pregnancyStore.currentPregnancy.id = 'other';
  await api.doUpsert({ record_date: '2026-12-02' });
  assert.equal(writes, 0);
});
test('反例：去掉记录请求过期保护后旧数据确实覆盖新值', async () => {
  const broken = record.replace('if (stale()) return', '');
  assert.notEqual(broken, record);
  const old = deferred();
  const state = { recordRequest: 0, pregnancyStore: profile(), selectedDate: ref('2026-12-01'), recordsLoading: ref(false), recordsError: ref(''), currentRecords: ref([]),
    dailyRecordApi: { getByDate: (_, d) => d === '2026-12-01' ? old.promise : Promise.resolve({ code: 0, data: { weight: 62 } }) } };
  const api = extract(broken, ['fetchRecords'], state);
  const a = api.fetchRecords(); state.selectedDate.value = '2026-12-02'; await api.fetchRecords();
  old.resolve({ code: 0, data: { weight: 60 } }); await a;
  assert.equal(state.currentRecords.value[0].weight, 60);
});
(async () => {
  let failed = 0;
  for (const c of cases) {
    try { await c.run(); console.log('PASS', c.name); }
    catch (err) { failed++; console.error('FAIL', c.name, err.message.slice(0, 150)); }
  }
  console.log(`通过 ${cases.length - failed}/${cases.length}，失败 ${failed}`);
  if (failed) process.exitCode = 1;
})();
