#!/usr/bin/env node
/**
 * 端到端验证：/api/v1/export/stats-csv（统计汇总 + 每日记录清单 CSV）。
 * 真起 server.js + 真 SQLite + 真 HTTP：
 *   1. check=1 只回可导出天数，不生成文件；
 *   2. 真实下载带 BOM / text-csv / attachment + RFC5987 中文文件名；
 *   3. CSV 内容含统计汇总（含最近记录日期）、每日清单、当天产检/日记、自定义记录、参考区间提醒，隐藏项不出现；
 *   4. date_from / date_to 过滤生效，空日期范围 check=0。
 *
 * 跑法：node tools/verify/e2e_stats_export.js
 */
const { spawn } = require('child_process');
const http = require('http');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = require('./_env').REPO;
const NODE_DIR = path.join(ROOT, 'app/server/node');
const SHIM = path.join(require('./_env').VERIFY_DIR, 'tcp_shim.js');
const PORT = Number(process.env.PJ_TCP_PORT || 38497);
const T = path.join(os.tmpdir(), 'pj-stats-export-e2e');

let pass = 0, fail = 0;
function check(name, ok, detail) {
  if (ok) { pass++; console.log(`  ✓ ${name}`); }
  else { fail++; console.log(`  ✗ ${name}${detail ? ' —— ' + detail : ''}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const ENV = {
  ...process.env,
  APP_MODE: 'dev',
  FNOS_SOCKET_PATH: path.join(T, 'a.sock'),
  PJ_TCP_PORT: String(PORT),
  STORAGE_DIR: T,
  DATABASE_PATH: path.join(T, 'pj.db'),
  PHOTOS_DIR: path.join(T, 'photos'),
  MEDIA_DIR: path.join(T, 'media'),
  BACKUPS_DIR: path.join(T, 'backups'),
  DATA_DIR: T,
  LOG_DIR: path.join(T, 'logs'),
  STATIC_DIR: path.join(ROOT, 'app/ui'),
};

function req(method, urlPath, body = null) {
  return new Promise((resolve, reject) => {
    const headers = {};
    let payload = null;
    if (body !== null) {
      payload = Buffer.from(JSON.stringify(body), 'utf8');
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = String(payload.length);
    }
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

(async () => {
  const logFile = fs.openSync(path.join(T, 'server.log'), 'w');
  const child = spawn(process.execPath, ['-r', SHIM, 'server.js'], { cwd: NODE_DIR, env: ENV, stdio: ['ignore', logFile, logFile] });
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await req('GET', '/api/health')).status === 200; } catch (e) { /* wait */ }
      if (!ready) await sleep(300);
    }
    if (!ready) { console.error('服务未启动'); process.exit(1); }
    console.log('服务已启动\n');

    const preg = await req('POST', '/api/v1/pregnancies', { last_period_date: '2026-11-10', baby_name: 'e2e统计' });
    const pid = preg.json?.data?.id;
    check('创建孕期档案（按末次月经）', !!pid, JSON.stringify(preg.json).slice(0, 160));

    const ctype = await req('POST', '/api/v1/custom-record-types', { name: '喝水', kind: 'number', unit: '杯' });
    const cid = ctype.json?.data?.id;
    check('创建自定义记录条目', !!cid && /^cr_/.test(cid), JSON.stringify(ctype.json).slice(0, 160));

    const r1 = await req('POST', '/api/v1/daily-records', {
      pregnancy_id: pid,
      record_date: '2026-12-20',
      weight: 60.5,
      blood_pressure_systolic: 120,
      blood_pressure_diastolic: 80,
      symptoms: JSON.stringify(['孕吐', '腰酸']),
      sleep_hours: 7.5,
      sleep_quality: 'good',
      sleep_start: '22:30',
      sleep_end: '06:40',
      custom_records: JSON.stringify({ [cid]: 8 }),
      record_notes: JSON.stringify({ weight: '早上空腹' }),
    });
    const r2 = await req('POST', '/api/v1/daily-records', {
      pregnancy_id: pid,
      record_date: '2026-12-22',
      weight: 61.2,
      blood_pressure_systolic: 126,
      blood_pressure_diastolic: 82,
      hcg_value: 1200,
      hcg_weeks: 6.5,
      symptoms: JSON.stringify(['孕吐']),
      custom_records: JSON.stringify({ [cid]: 9 }),
      exercise_type: '散步',
      exercise_duration: 30,
      plan_text: '补铁',
      plan_date: '2026-12-24',
      is_plan_done: 1,
    });
    const r3 = await req('POST', '/api/v1/daily-records', {
      pregnancy_id: pid,
      record_date: '2026-12-25',
      blood_glucose_fasting: 5.6,
      fetal_heart_rate: 165,
    });
    check('创建两天每日记录', r1.json?.code === 0 && r2.json?.code === 0, `${JSON.stringify(r1.json).slice(0, 120)} / ${JSON.stringify(r2.json).slice(0, 120)}`);
    check('创建含越界指标的第三天记录', r3.json?.code === 0, JSON.stringify(r3.json).slice(0, 160));

    const diary = await req('POST', '/api/v1/diaries', {
      pregnancy_id: pid, entry_date: '2026-12-22', title: '第一次产检', content: '<p>今天很有精神</p>', mood: '5',
    });
    check('创建日记', diary.json?.code === 0, JSON.stringify(diary.json).slice(0, 160));

    const checkup = await req('POST', '/api/v1/checkups', {
      pregnancy_id: pid, checkup_date: '2026-12-22', gestational_week: 6, gestational_day: 0, checkup_type: 'standard', hospital: '市妇幼',
      weight: 61.5, blood_pressure: '118/76', fetal_heart_rate: 150, fundal_height: 18, abdominal_circumference: 85, notes: '胎心正常，注意补铁',
    });
    check('创建产检记录', checkup.json?.code === 0, JSON.stringify(checkup.json).slice(0, 160));

    // 1) check=1 预检
    const pre = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&check=1`);
    check('check=1 返回 JSON 且可导出天数为 3', pre.status === 200 && pre.json?.code === 0 && Number(pre.json?.data?.count) === 3, JSON.stringify(pre.json).slice(0, 160));

    // 2) 真实下载（隐藏体重 + lh）
    const dl = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&hidden_types=weight,lh`);
    const csv = dl.buf.toString('utf8');
    check('下载响应为 200 text/csv + UTF-8 BOM', dl.status === 200 && /text\/csv/i.test(String(dl.headers['content-type'])) && csv.charCodeAt(0) === 0xFEFF, `status=${dl.status} ct=${dl.headers['content-type']}`);
    check('响应头带 attachment 与 RFC5987 中文文件名', /attachment/i.test(String(dl.headers['content-disposition'])) && String(dl.headers['content-disposition']).includes("filename*=UTF-8''") && decodeURIComponent(String(dl.headers['content-disposition'])).includes('孕程记_统计与每日清单'), String(dl.headers['content-disposition']).slice(0, 200));
    check('CSV 含统计汇总、每日记录清单、产检记录与参考区间提醒四段', csv.includes('【一、统计汇总】') && csv.includes('【二、每日记录清单】') && csv.includes('【三、产检记录】') && csv.includes('【四、参考区间提醒】') && csv.includes('孕期,e2e统计,末次月经,2026-11-10'));
    check('统计汇总带最近记录日期列', csv.includes('统计项,统计结果,记录天数,最近记录') && /症状,记录 2 天；孕吐 2 次、腰酸 1 次,2,2026-12-22/.test(csv.replace(/\r/g, '')), csv.split('\n').find((l) => l.startsWith('症状,')));
    check('参考区间提醒段列出越界指标与提示', csv.includes('2026-12-25,孕6周+3天,空腹血糖,5.6 mmol/L，偏高（≥5.3）') && csv.includes('2026-12-25,孕6周+3天,胎心率,165 bpm，偏快（>160）'), csv.split('【四、参考区间提醒】')[1]?.slice(0, 300));
    check('隐藏项体重（含产检里的体重字段）与 lh 不在导出中', !csv.includes('体重') && !csv.includes('61.5') && !csv.includes('首次 60.5'), csv.split('\n').filter((l) => l.includes('体重') || l.includes('61.5')).slice(0, 3).join(' | '));
    check('血压/症状/自定义条目进入汇总', csv.includes('血压,最近 126/82 mmHg；平均 123/81 mmHg') && csv.includes('症状,记录 2 天；孕吐 2 次、腰酸 1 次') && csv.includes('喝水,最新 9 杯；平均 8.5 杯；范围 8~9 杯'));
    check('每日清单含孕周、按项备注、睡眠、计划、产检、日记', csv.includes('2026-12-20,孕5周+5天,') && csv.includes('症状 孕吐、腰酸') && csv.includes('喝水 8 杯') && csv.includes('睡眠 22:30~06:40，7.5 小时（好）') && csv.includes('计划 补铁（计划日期 2026-12-24，已完成）') && csv.includes('产检（常规产检 · 市妇幼）') && csv.includes('日记《第一次产检》'));
    check('产检记录段含孕周、检查数值与备注', csv.includes('2026-12-22,孕6周+0天,常规产检 · 市妇幼,血压 118/76；胎心 150 bpm；宫高 18 cm；腹围 85 cm；备注 胎心正常，注意补铁'), csv.split('\n').filter((l) => l.startsWith('2026-12-22,孕6周')).join(' | '));

    // 3) 日期过滤
    const pre2 = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&check=1&date_from=2026-12-21&date_to=2026-12-22`);
    check('date_from/date_to 过滤 check 计为 1 天', pre2.json?.code === 0 && Number(pre2.json?.data?.count) === 1, JSON.stringify(pre2.json).slice(0, 160));
    const dl2 = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&date_from=2026-12-21&date_to=2026-12-22`);
    const csv2 = dl2.buf.toString('utf8');
    check('过滤后的下载只含 12-22', csv2.includes('2026-12-22') && !csv2.includes('2026-12-20') && csv2.includes('统计范围,2026-12-21 ~ 2026-12-22'));
    check('按范围导出时体重仍带全孕期首条基准', csv2.includes('体重,首次 61.2 kg；最新 61.2 kg；变化 +0 kg；平均 61.2 kg；范围 61.2 kg；较孕期首条 +0.7 kg'), csv2.split('\n').find((l) => l.startsWith('体重,')));
    check('过滤后的产检记录段含完整检查数值', csv2.includes('2026-12-22,孕6周+0天,常规产检 · 市妇幼,体重 61.5 kg；血压 118/76；胎心 150 bpm；宫高 18 cm；腹围 85 cm；备注 胎心正常，注意补铁'));
    check('过滤后的参考区间提醒不含范围外日期', !(csv2.split('【四、参考区间提醒】')[1] || '').includes('2026-12-25'));

    // 3a) 隐藏记录项同时收起对应参考区间提醒
    const dlHidden = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&hidden_types=fetal_heart_rate`);
    const csvHidden = dlHidden.buf.toString('utf8');
    const hiddenAlert = csvHidden.split('【四、参考区间提醒】')[1] || '';
    check('隐藏胎心后提醒段不再出现胎心率，仍保留血糖提醒', hiddenAlert.includes('空腹血糖,5.6 mmol/L') && !hiddenAlert.includes('胎心率') && !hiddenAlert.includes('165 bpm'), hiddenAlert.slice(0, 260));

    // 3b) 非法日期参数 fail-closed
    const badDate = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&date_from=2026-13-99&check=1`);
    check('非法日期格式返回 1001 提示而不是导出', badDate.json?.code === 1001 && String(badDate.json?.message || '').includes('日期格式不正确'), JSON.stringify(badDate.json).slice(0, 160));
    const reverseDate = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&date_from=2026-12-22&date_to=2026-12-21&check=1`);
    check('开始日期晚于结束日期返回 1001 提示', reverseDate.json?.code === 1001 && String(reverseDate.json?.message || '').includes('开始日期不能晚于结束日期'), JSON.stringify(reverseDate.json).slice(0, 160));

    // 4) 空范围预检 count=0
    const pre3 = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&check=1&date_from=2026-01-01&date_to=2026-01-02`);
    check('空日期范围 check 返回 count=0（不报错）', pre3.json?.code === 0 && Number(pre3.json?.data?.count) === 0, JSON.stringify(pre3.json).slice(0, 160));
    const emptyDl = await req('GET', `/api/v1/export/stats-csv?pregnancy_id=${encodeURIComponent(pid)}&date_from=2026-01-01&date_to=2026-01-02`);
    check('空范围直链下载返回 1001 JSON（不产生坏文件）', emptyDl.json?.code === 1001 && String(emptyDl.json?.message || '').includes('没有可导出的记录'), JSON.stringify(emptyDl.json).slice(0, 160));

    // 5) 旧 /export/csv 不受影响
    const oldCsv = await req('GET', `/api/v1/export/csv?pregnancy_id=${encodeURIComponent(pid)}`);
    check('原 /export/csv 仍正常输出', oldCsv.status === 200 && oldCsv.buf.toString('utf8').includes('日期,体重(kg)'));
  } finally {
    try { child.kill('SIGTERM'); } catch (e) { /* ignore */ }
    try { fs.closeSync(logFile); } catch (e) { /* ignore */ }
  }
  console.log(`\n${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('e2e 异常：', e);
  process.exit(2);
});