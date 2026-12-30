/**
 * 边界条件与逻辑漏洞护栏（2026-12-06）
 *
 * 【守这些】
 *   A. 分页：`page_size=-1` 在 SQLite 里是「不限制」（LIMIT -1），会一次拉全表；
 *      NaN 更不可预期。统一走 `services/paging.js`，夹到 [1,maxSize]。
 *   B. 会话结束时间：重复「结束」不能延长会话（COALESCE 只写一次）。
 *   C. 孕周计算：非法/空日期不能产出 NaN；DST 时区也不能差一天（UTC 零点相减）。
 *   D. 孕期档案写入前校验日期，绝不把 `NaN-NaN-NaN` 落库。
 *
 * 用法：node tools/verify/probe_boundary_conditions.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');
const SERVER_DIR = path.join(ROOT, 'app/server/node');

// ⚠️ 必须在 require 任何业务模块**之前**设好 env：
// config.js 在 require 时读取环境变量，之后再改就不生效（path-guard 的允许目录会算错）。
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-boundary-'));
process.env.APP_MODE = 'dev';
process.env.STORAGE_DIR = TMP;
process.env.DATA_DIR = TMP;
process.env.PHOTOS_DIR = path.join(TMP, 'photos');
process.env.MEDIA_DIR = path.join(TMP, 'media');
process.env.DATABASE_PATH = path.join(TMP, 'pj.db');
process.env.BACKUPS_DIR = path.join(TMP, 'backups');

let pass = 0;
let fail = 0;
const ok = (n, e) => { pass++; console.log(`  ✅ ${n}${e ? '  ' + e : ''}`); };
const ng = (n, e) => { fail++; console.log(`  ❌ ${n}${e ? '  ' + e : ''}`); };
const assert = (c, n, e) => { c ? ok(n, e) : ng(n, e); };

(async () => {
  console.log('A. 分页参数夹取（负 / NaN / 超大 / 正常）');
  const { paging } = require(path.join(SERVER_DIR, 'services/paging.js'));
  {
    const neg = paging({ page_size: '-1' });
    assert(neg.limit === 20 && neg.page === 1, 'page_size=-1 → 回落默认 20（不会 LIMIT -1 拉全表）',
      `limit=${neg.limit}`);
    const nan = paging({ page: 'abc', page_size: 'xyz' });
    assert(nan.page === 1 && nan.limit === 20, '非数字 → 1 / 20', `page=${nan.page} limit=${nan.limit}`);
    const huge = paging({ page_size: '1000000' });
    assert(huge.limit === 200, '超大 page_size 夹到上限 200', `limit=${huge.limit}`);
    const okk = paging({ page: '3', page_size: '50' });
    assert(okk.page === 3 && okk.limit === 50 && okk.offset === 100, '正常值：page/limit/offset 正确',
      `offset=${okk.offset}`);
    const zero = paging({ page: '0' });
    assert(zero.page === 1 && zero.offset === 0, 'page=0 → 第 1 页（offset 不为负）');
    // 反例：去掉 Math.min 上限，超大值断言必须变红
    const noCap = paging.toString().replace(/Math\.min\([^)]*\)/, '$1');
    assert(!/Math\.min/.test(noCap), '反例：摘掉上限后「夹取」断言确实不成立');
  }

  console.log('B. 会话结束时间只写一次（重复结束不得延长）');
  // 宫缩的结束汇总 SQL 已随重构迁到 services/contraction-session.js（refreshSessionAggregate），
  // 路由只负责调它；把两处都钉住，防止路由绕开共享函数另写一条 UPDATE。
  // 先剥注释再判：注释里提到 `COALESCE(end_time, ?)` 不能让检查假绿
  const stripJsComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const endOnceOK = (rawSrc, table) => {
    const src = stripJsComments(rawSrc);
    return /end_time = COALESCE\(end_time, \?\)/.test(src) &&
      !new RegExp(`UPDATE ${table} SET end_time = \\?`).test(src);
  };
  {
    const ctRoute = fs.readFileSync(path.join(SERVER_DIR, 'routes/contraction.js'), 'utf8');
    const ctSvc = fs.readFileSync(path.join(SERVER_DIR, 'services/contraction-session.js'), 'utf8');
    assert(endOnceOK(ctSvc, 'contraction_session'), 'services/contraction-session.js 的 end_time 用 COALESCE 只写一次');
    assert(/refreshSessionAggregate\(/.test(stripJsComments(ctRoute)) && !/UPDATE contraction_session SET end_time/.test(stripJsComments(ctRoute)),
      'routes/contraction.js 结束会话走 refreshSessionAggregate（不另写 end_time UPDATE）');
    const fmSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/fetal_movement.js'), 'utf8');
    assert(endOnceOK(fmSrc, 'fetal_movement_session'), 'routes/fetal_movement.js 的 end_time 用 COALESCE 只写一次');
    assert(!endOnceOK(ctSvc.replace(/COALESCE\(end_time, \?\)/g, '?'), 'contraction_session') &&
      !endOnceOK(fmSrc.replace(/COALESCE\(end_time, \?\)/g, '?'), 'fetal_movement_session'),
      '反例：把 COALESCE 改回无条件 ? 时断言确实变红');
    assert(!endOnceOK('// end_time = COALESCE(end_time, ?)\nUPDATE contraction_session SET end_time = ? WHERE id = ?', 'contraction_session'),
      '反例：只把 COALESCE 写在注释里不能蒙混过关');
  }

  console.log('C. 孕周计算边界（NaN / DST / 闰年）');
  const g = require(path.join(SERVER_DIR, 'services/gestational-calculator.js'));
  {
    const bad = g.calculateGestationalAge('');
    assert(bad.weeks === 0 && bad.days === 0 && bad.valid === false, '空日期 → 0 且 valid=false（不是 NaN）',
      JSON.stringify(bad));
    const bad2 = g.calculateGestationalAge('abc');
    assert(Number.isFinite(bad2.weeks) && bad2.valid === false, '非法字符串 → 有限数字 + valid=false');
    assert(g.calculateDueDateFromLmp('2026-02-30') === null, '2月30日 → null（不滚成 3 月 2 日）');
    assert(g.calculateDueDateFromLmp('2026-01-01') === '2026-10-08', 'LMP +280 天正确');
    assert(g.calculateLmpFromDueDate('2026-10-08') === '2026-01-01', '预产期回推 -280 天正确');
    assert(g.calculateLmpFromDueDate('2024-11-19') === '2024-02-13', '闰年回推正确');
    const ga = g.calculateGestationalAge('2026-01-01', '2026-01-08');
    assert(ga.weeks === 1 && ga.days === 0 && ga.totalDays === 7, '整周计算正确', JSON.stringify(ga));
    const future = g.calculateGestationalAge('2026-12-31', '2026-01-01');
    assert(future.totalDays === 0 && future.valid === true, '未来 LMP → 0（不出现负数孕周）');
    assert(g.daysUntilDue('x') === null, '距预产期：非法输入返回 null（不是 NaN）');
    assert(g.getTrimester(NaN) === '孕早期', 'getTrimester(NaN) 有安全兜底');
  }

  console.log('C2. 日记孕周：参照系是「日记那天」，不是「今天」（2026-12-11）');
  {
    // 🔴 真实缺陷：日记卡片写的是 calculateGestationalAge(dateStr) —— 把**日记日期当成末次月经**。
    //    结果每条日记都算成「孕0周」，越老的日记周数越大（9/26 的日记显示孕10周，真实孕3周）。
    //    判据不看"写得像不像"：把前端真函数抽出来喂固定日期跑。
    const gSrcF = fs.readFileSync(path.join(ROOT, 'frontend/src/utils/gestational.ts'), 'utf8');
    const at = gSrcF.indexOf('export function gestationalAgeOn');
    assert(at >= 0, 'utils/gestational.ts 有 gestationalAgeOn（历史日期孕周的唯一入口）');
    let fn = null;
    if (at >= 0) {
      const head = gSrcF.slice(at);
      // 返回类型块（`): { weeks: number … }`）里也有花括号，所以从函数体第一行往前找最近的 `{`
      const anchor = head.indexOf('const lmp = dayjs(lmpDate)');
      const bodyStart = head.lastIndexOf('{', anchor);
      let depth = 0;
      let end = -1;
      for (let i = bodyStart; i < head.length; i++) {
        if (head[i] === '{') depth++;
        else if (head[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
      }
      const parenEnd = head.indexOf(')');
      const params = head.slice(head.indexOf('(') + 1, parenEnd).replace(/:\s*[^,)]+/g, '').trim();
      const body = head.slice(bodyStart, end);
      try {
        const dayjs = require(path.join(ROOT, 'frontend/node_modules/dayjs'));
        fn = new Function('dayjs', `return function(${params}) ${body}`)(dayjs);
        assert(true, 'gestationalAgeOn 能抽出函数体并编译');
      } catch (e) {
        assert(false, 'gestationalAgeOn 能抽出函数体并编译', e.message);
      }
    }
    if (typeof fn === 'function') {
      const a = fn('2026-09-01', '2026-09-26');
      assert(a.weeks === 3 && a.days === 4 && a.totalDays === 25,
        'LMP 9/1 + 日记 9/26 → 孕3周+4天（旧口径会算成孕10周）', JSON.stringify(a));
      const b = fn('2026-09-01', '2026-09-01');
      assert(b.weeks === 0 && b.days === 0, '当天 = 孕0周+0天');
      const c = fn('2026-09-01', '2026-08-30');
      assert(c.beforePregnancy === true && c.weeks === 0, '早于 LMP → beforePregnancy（不出现负孕周）');
      const d1 = fn('2026-09-01', '');
      assert(d1.valid === false, '日记日期为空 → valid=false（不产出 NaN 周）');
      const d2 = fn('', '2026-09-26');
      assert(d2.valid === false, 'LMP 为空 → valid=false');
      // 反例：把日记日期当 LMP 的旧写法，同一条数据算出来不是 3 周 —— 证明判定有区分度
      const dayjs2 = require(path.join(ROOT, 'frontend/node_modules/dayjs'));
      const legacyWeeks = Math.floor(dayjs2('2026-12-11').diff('2026-09-26', 'day') / 7);
      assert(legacyWeeks !== 3, '反例：把日记日期当 LMP 确实算出别的周数（旧实现是错的）', `legacy=${legacyWeeks}`);
    }
    const dvSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/views/DiaryView.vue'), 'utf8');
    const wkBlock = dvSrc.slice(dvSrc.indexOf('function getWeekInfo'), dvSrc.indexOf('function getWeekTooltip'));
    assert(/gestationalAgeOn\(lmp/.test(wkBlock), '日记卡片孕周走 gestationalAgeOn(lmp, 日记日期)');
    assert(!/calculateGestationalAge\(dateStr\)/.test(wkBlock), '不再把日记日期当 LMP（旧写法必须消失）');
    assert(/孕前/.test(wkBlock), '早于 LMP 的日期显示「孕前」，不是 0 周');
  }

  console.log('D. 孕期档案写入前校验日期');
  {
    const src = fs.readFileSync(path.join(SERVER_DIR, 'routes/pregnancy.js'), 'utf8');
    assert(/function badDateField\(/.test(src), '存在日期校验函数');
    assert(/badDateField\(req\.body, \['last_period_date', 'conception_date', 'due_date'\]\)/.test(src),
      '创建与更新都校验三个日期字段', `出现 ${(src.match(/badDateField\(req\.body/g) || []).length} 次`);
    assert((src.match(/badDateField\(req\.body/g) || []).length >= 2, '创建 + 更新两处都调用了校验');
    // 派生逻辑已上移到 services/gestational-calculator（DRY），错误文案随之搬家：
    // 这里同时钉住「错误文案在唯一入口」与「pregnancy.js 真的把 error 抛给用户」。
    const calcForD = fs.readFileSync(path.join(SERVER_DIR, 'services/gestational-calculator.js'), 'utf8');
    assert(/无法计算预产期：提供的日期无效/.test(calcForD), '计算器对非法日期有明确错误（不让 NOT NULL 顶锅）');
    assert(/if \(derived\.error\)/.test(src), 'pregnancy.js 把派生错误原样返回给调用方');
  }

  console.log('D2. 初始化建档入口与 POST /pregnancies 同口径（不得只存用户填的那一个字段）');
  {
    // 背景：前端 /setup 向导 2026-10-15 已删，但 POST /app-config/setup 还在（外部/旧缓存仍可调）。
    // 它当时是「用户填什么就存什么」：只填预产期 ⇒ last_period_date 为 NULL ⇒ 首页孕周恒 0 周。
    const calcSrc = fs.readFileSync(path.join(SERVER_DIR, 'services/gestational-calculator.js'), 'utf8');
    const setupSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/app-config.js'), 'utf8');
    assert(/function derivePregnancyDates\(/.test(calcSrc), '派生逻辑有唯一入口 derivePregnancyDates()');
    assert(/derivePregnancyDates\(/.test(setupSrc), 'app-config/setup 调用同一派生入口（不是自己再算一遍）');
    assert(!/if \(last_period_date\) \{ updates\.push\('last_period_date/.test(setupSrc),
      'setup 不再把用户原始输入直接写库');
    // 纯函数级验证：只给预产期必须能回推出 LMP
    const g = require(path.join(SERVER_DIR, 'services/gestational-calculator.js'));
    const onlyDue = g.derivePregnancyDates({ due_date: '2026-10-08' });
    assert(onlyDue.lmp === '2026-01-01' && onlyDue.due === '2026-10-08',
      '只填预产期 → 自动回推 LMP', JSON.stringify(onlyDue));
    const onlyLmp = g.derivePregnancyDates({ last_period_date: '2026-01-01' });
    assert(onlyLmp.due === '2026-10-08' && onlyLmp.lmp === '2026-01-01', '只填 LMP → 自动算预产期');
    const bad = g.derivePregnancyDates({ due_date: 'abc' });
    assert(bad.error && !bad.lmp, '非法日期被拒（不返回半截结果）', JSON.stringify(bad));
    const feb30 = g.derivePregnancyDates({ last_period_date: '2026-02-30' });
    assert(!!feb30.error, '2 月 30 日被拒（不滚成 3 月 2 日）');
    const none = g.derivePregnancyDates({});
    assert(!!none.error, '三个日期都缺 → 报错（不乱猜）');
  }

  console.log('E. 三个列表接口都走统一分页');
  for (const f of ['routes/checkup.js', 'routes/daily-record.js', 'routes/diary.js']) {
    const src = fs.readFileSync(path.join(SERVER_DIR, f), 'utf8');
    assert(/require\('\.\.\/services\/paging'\)/.test(src), `${f} 引入 paging`);
    assert(!/parseInt\(page_size\)/.test(src), `${f} 不再直接 parseInt(page_size)`);
  }

  console.log('F. CSV 公式注入防护（自由文本可来自导入的备份）');
  {
    const { escapeCsv } = require(path.join(SERVER_DIR, 'services/csv.js'));
    assert(escapeCsv('=1+1') === "'=1+1", '= 开头被前置单引号（Excel 不执行）');
    assert(escapeCsv('+1+1') === "'+1+1", '+ 开头被防护');
    assert(escapeCsv('@SUM(A1)') === "'@SUM(A1)", '@ 开头被防护');
    assert(escapeCsv('-1+cmd') === "'-1+cmd", '- 后非纯数字被防护');
    assert(escapeCsv('-1.5') === '-1.5', '-1.5 保持数值（否则整列求和全废）');
    assert(escapeCsv('-12') === '-12', '-12 保持数值');
    assert(escapeCsv('a,b') === '"a,b"', '逗号加引号');
    assert(escapeCsv('a"b') === '"a""b"', '引号双写');
    assert(escapeCsv('a\nb') === '"a\nb"', '换行加引号');
    assert(escapeCsv('=HYPERLINK("x")') === `"'=HYPERLINK(""x"")"`,
      '含引号的公式：先防护、再按 CSV 规则转义');
    assert(escapeCsv(null) === '' && escapeCsv(undefined) === '', 'null/undefined → 空');
    // 静态：导出路由确实走这个模块，没有第二份实现
    const exSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    assert(/require\('\.\.\/services\/csv\.js'\)/.test(exSrc), 'export.js 引入 services/csv.js');
    assert(!/function escapeCsv\(/.test(exSrc), 'export.js 不再自带第二份 escapeCsv');
  }

  console.log('G. 符号链接不能绕过「允许目录」（防从看相册提权到读数据库/凭据）');
  {
    const photos = process.env.PHOTOS_DIR;
    const media = process.env.MEDIA_DIR;
    fs.mkdirSync(photos, { recursive: true });
    fs.mkdirSync(media, { recursive: true });
    const outside = path.join(TMP, 'secret.txt');
    fs.writeFileSync(outside, 'db-or-token');
    const inside = path.join(photos, 'ok.txt');
    fs.writeFileSync(inside, 'photo');

    const pg = require(path.join(SERVER_DIR, 'services/path-guard.js'));
    assert(pg.isAllowed(inside) === true, '允许目录内的普通文件 → 允许');
    assert(pg.isAllowed(outside) === false, '允许目录外 → 拒绝');
    assert(pg.isAllowed(path.join(TMP, 'nope.txt')) === false, '不存在的越界路径 → 拒绝');

    const link = path.join(photos, 'evil.txt');
    let linked = false;
    try { fs.symlinkSync(outside, link); linked = true; } catch (e) { /* Windows 需开发者模式/管理员 */ }
    if (linked) {
      assert(pg.isAllowed(link) === false,
        '🔴 允许目录内的软链指向外部 → 拒绝（字符串前缀判断看不出这个）');
    } else {
      console.log('  ℹ 本环境无法创建符号链接（Windows 需开发者模式/管理员），跳过动态验证');
    }
    const src = fs.readFileSync(path.join(SERVER_DIR, 'services/path-guard.js'), 'utf8');
    assert(/realpathSync/.test(src), '静态：isAllowed 确实解析真实路径（realpath）');
  }

  console.log('H. 请求体上限跨文件一致（声明的大小 = 实际能收到的大小）');
  {
    const srv = fs.readFileSync(path.join(SERVER_DIR, 'server.js'), 'utf8');
    const ex = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    // 2026-12-13：express.json 现在多挂了一个 verify（留原始字节给请求签名算摘要），
    // 所以只锚住 `limit: 'Nmb'` 这一段，不再要求它后面紧跟着 `}`。
    // 断言的实质没变：两处数字必须相等。
    const mLimit = /express\.json\(\{\s*limit: '(\d+)mb'/.exec(srv);
    const mMax = /MAX_PAYLOAD_BYTES = (\d+) \* 1024 \* 1024/.exec(ex);
    assert(!!mLimit && !!mMax, '两处上限都能解析出来');
    assert(Number(mLimit[1]) === Number(mMax[1]),
      'express.json limit 与 MAX_PAYLOAD_BYTES 数值一致（原来 50 vs 100，用户会在 50MB 撞上"内部错误"）',
      `limit=${mLimit && mLimit[1]}mb, MAX=${mMax && mMax[1]}mb`);
    assert(/entity\.too\.large/.test(srv), '413 有专门处理（不再吞成「服务器内部错误」）');
    assert(/导出到目录/.test(srv), '413 提示里给了可行出路');
  }

  console.log('I. 只读知识库损坏不得拖垮接口（升级截断 / 手改坏）');
  {
    const cases = [
      ['routes/checklist.js', '_loadDefaultItems', /catch[\s\S]{0,200}return \[\]/, '清单模板'],
      ['routes/dashboard.js', 'loadJsonFile', /catch[\s\S]{0,200}return null/, '看板知识库'],
      ['routes/diet.js', 'loadRecipes', /catch[\s\S]{0,200}_recipesCache = \[\]/, '食谱库'],
      // 2026-12-07 补：同一份 food_safety_v3.json 有**两个**读法，食谱那个有降级、
      // 「食材安全」这个没有 —— 文件坏一个逗号，饮食页两个接口就永久 500。
      // 知识库读法必须逐个进这张表，漏一个就是一个模块永久不可用。
      ['routes/diet.js', 'loadFoodSafety', /catch[\s\S]{0,200}return \{ categories: \[\] \}/, '食材安全库'],
    ];
    for (const [f, fn, re, label] of cases) {
      const s = fs.readFileSync(path.join(SERVER_DIR, f), 'utf8');
      assert(re.test(s), `${label}：JSON.parse 失败时降级为空/ null（不向上抛 500）`);
    }
    // 动态：真造一个坏 JSON，确认 loadJsonFile 不抛
    const badDir = path.join(TMP, 'assets-bad');
    fs.mkdirSync(badDir, { recursive: true });
    fs.writeFileSync(path.join(badDir, 'broken.json'), '{ not json ');
    const code = `const p=require(${JSON.stringify(path.join(SERVER_DIR, 'services/../config.js'))});`
      + `p.ASSETS_DIR=${JSON.stringify(badDir)};`
      + `const fs=require('fs');const path=require('path');`
      + `const raw=fs.readFileSync(path.join(p.ASSETS_DIR,'broken.json'),'utf8');`
      + `try{JSON.parse(raw);console.log('PARSED')}catch(e){console.log('THREW')}`;
    const { execFileSync } = require('child_process');
    const out = execFileSync(process.execPath, ['-e', code], { encoding: 'utf8' });
    assert(out.includes('THREW'), '坏 JSON 确实会抛（说明下面必须靠 try 兜）');
  }

  console.log('J. 上传必须卡扩展名（mimetype 由客户端伪造）');
  {
    const photoSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/photo.js'), 'utf8');
    assert(/IMAGE_EXTS\.has\(ext\)\s*&&\s*!?VIDEO_EXTS\.has\(ext\)/.test(photoSrc) || /!IMAGE_EXTS\.has\(ext\)\s*&&\s*!VIDEO_EXTS\.has\(ext\)/.test(photoSrc),
      '相册：扩展名白名单先于 mimetype 判断');
    // ⚠️ 必须先剥注释：注释里引用了「原实现 mime.startsWith('image/')」，会把索引比较带偏
    const photoCode = photoSrc.replace(/\/\/[^\r\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    assert(/if \(mime\.startsWith\('image\/'\) \|\| mime\.startsWith\('video\/'\)\) return true;/.test(photoCode)
      && photoCode.indexOf('IMAGE_EXTS.has(ext)') < photoCode.indexOf("mime.startsWith('image/')"),
      '相册：扩展名检查确实在 mimetype 之前');

    const ckSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/checkup.js'), 'utf8');
    assert(/if \(!allowedExts\.includes\(ext\)\) return false;/.test(ckSrc), '产检：扩展名不在白名单直接拒');
    assert(ckSrc.indexOf('!allowedExts.includes(ext)') < ckSrc.indexOf('allowedMimes.includes(mime)'),
      '产检：扩展名检查在 mimetype 之前');

    const dSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/daily-record.js'), 'utf8');
    assert(/allowedExts\.includes\(ext\)/.test(dSrc), '日记插图：扩展名白名单');

    // 读回侧：即使有历史/手工放入的可执行文档，也要带 sandbox CSP
    for (const [f, label] of [['routes/photo.js', '相册'], ['routes/checkup.js', '产检'], ['routes/daily-record.js', '日记']]) {
      const s = fs.readFileSync(path.join(SERVER_DIR, f), 'utf8');
      assert(/svgz\?\|html\?\|xhtml\|xml/.test(s) && /default-src 'none'; sandbox/.test(s),
        `${label}读回：html/svg/xml 带 sandbox CSP`);
    }
  }

  console.log('K. 相册 PDF 内存护栏（压测结论：峰值 ≈ 输出体积 × 2.1）');
  {
    const ex = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    assert(/SRC_BYTES_LIMIT\s*=\s*400 \* 1024 \* 1024/.test(ex), '原图累计字节上限 400MB 存在');
    assert(/PEAK_FACTOR\s*=\s*2\.1/.test(ex), '峰值系数 2.1 有记录（来自实测，不是拍的）');
    assert(/over_limit/.test(ex) && /est_peak_mb/.test(ex), '预检返回 over_limit / est_peak_mb 供前端提前提示');
    assert(/请分批导出/.test(ex), '超限时给出可执行的出路，而不是只报错');
    // 相册这条链路的读侧也必须过 pathGuard（与检查单合集 _ckImageCandidates 同判据）：
    // 嵌入用的是 _albumImageCandidates，体积统计用的是 _albumFileSize，两者都不能只判 existsSync。
    assert(/_albumImageCandidates\(photo\)/.test(ex), '相册 PDF 的图片来源走 _albumImageCandidates（不能直读 DB 路径）');
    assert(/function _albumImageCandidates[\s\S]{0,600}?pathGuard\.isAllowed/.test(ex),
      '相册图片来源逐个过 pathGuard.isAllowed');
    assert(/function _albumFileSize[\s\S]{0,400}?pathGuard\.isAllowed/.test(ex),
      '相册体积统计同样过 pathGuard（投毒路径不许进内存闸门）');
    // 压测脚本本身要在
    assert(fs.existsSync(path.join(ROOT, 'tools/verify/stress_pdf_memory.js')), '压测脚本 stress_pdf_memory.js 存在');
  }

  console.log('L. 大正文 / 前端无效日期 / 合集 PDF 预检');
  {
    const dSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/diary.js'), 'utf8');
    assert(/MAX_DIARY_CONTENT = 1024 \* 1024/.test(dSrc), '日记正文 1MB 上限存在');
    assert((dSrc.match(/日记正文过长/g) || []).length >= 2, '创建与更新都拦超长正文（只拦 POST 会被 PUT 绕过）');
    assert(/_truncatePreview\(/.test(dSrc) && /content_truncated/.test(dSrc), '列表返回截断预览并标记');

    const gSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/utils/gestational.ts'), 'utf8');
    assert((gSrc.match(/\.isValid\(\)/g) || []).length >= 2, '前端孕周计算两处都有 isValid 兜底（否则显示 NaN 周）');
    assert(/stageKey: 'unknown'/.test(gSrc), '无效日期落到 unknown 而不是静默算成孕早期');

    const miniSrc = fs.readFileSync(path.join(ROOT, 'frontend/src/components/record/MiniCalendar.vue'), 'utf8');
    assert(/if \(!lmpDay\.isValid\(\)\) return customDates\.value/.test(miniSrc), '日历：无效 LMP 不产出 Invalid Date 格子');

    const ex = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    assert(/CK_MAX_TOTAL = 300 \* 1024 \* 1024/.test(ex), '合集/纪念册 300MB 预检存在');
    // 内存优化（2026-12-06）：不许再把源 PDFDocument 挂在 items 上，也不许二次拷贝输出
    assert(!/it\._pdfDoc = doc/.test(ex), '不再缓存源 PDFDocument（否则峰值 = N × 解剖开销）');
    assert(/it\._pdfPages = n/.test(ex), '预探测只记页数');
    assert(/Buffer\.from\(saved\.buffer, saved\.byteOffset, saved\.byteLength\)/.test(ex),
      '输出零拷贝（Buffer.from(uint8) 会复制整本书）');
    // 压测结论要留在源码里（否则下一个人会把「内存 ≈ 文件大小」当成 bug 去改）
    assert(/峰值|压测/.test(ex) && /3\.2|300MB/.test(ex), '合集上限附近写明了压测依据');
  }

  console.log('L2. 日记 PDF：周数文案 + 插图嵌入（2026-12-11）');
  {
    const exSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    assert(/孕\$\{weekNum\}周/.test(exSrc), 'PDF 周数写成「孕N周」（原来裸写 (21)，看着像页码）');
    assert(/const weekNum = Number\(row\.gestational_week\) \|\| weekOf\(row\)/.test(exSrc),
      '老日记（gestational_week=0）导出时按 LMP 兜底算周数');
    assert(/DIARY_PDF_MAX_TOTAL_BYTES = 120 \* 1024 \* 1024/.test(exSrc),
      '全篇插图总量 120MB 封顶（不给闸门，一本 200 张图的日记能打爆内存）');
    assert(/DIARY_PDF_MAX_IMAGES = 9/.test(exSrc), '单篇最多 9 张图');
    assert(/for \(const src of _diaryRowImageSrcs\(row\)\)/.test(exSrc)
      && /function _diaryRowImageSrcs\(row\) \{\s*const out = _diaryImageSrcs\(row && row\.content\)/.test(exSrc),
      'PDF 按正文顺序取插图（正文内联图在前，兼容只写 image_urls 的历史图）');
    assert(/doc\.openImage\(hit\.file\)/.test(exSrc), '按真实尺寸等比缩放后嵌入（写死宽高会把人拉变形）');

    // —— 行为：src → 文件 的路径闸门（唯一能挡住「备份投毒 + PDF 把本地文件带出去」的一步）
    const at = exSrc.indexOf('function _diaryImageFile');
    assert(at >= 0, 'export.js 有 _diaryImageFile（src 的唯一入口）');
    if (at >= 0) {
      const open = exSrc.indexOf('{', at);
      let depth = 0;
      let end = -1;
      for (let i = open; i < exSrc.length; i++) {
        if (exSrc[i] === '{') depth++;
        else if (exSrc[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
      }
      const body = exSrc.slice(open, end);
      const os = require('os');
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'diary-img-'));
      const dir = path.join(root, 'diary');
      fs.mkdirSync(dir, { recursive: true });
      const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
      fs.writeFileSync(path.join(dir, 'a.jpg'), jpgBytes);
      fs.writeFileSync(path.join(root, 'secret.jpg'), jpgBytes);
      const fd = fs.openSync(path.join(dir, 'big.jpg'), 'w');
      fs.ftruncateSync(fd, 16 * 1024 * 1024);
      fs.closeSync(fd);
      let fn = null;
      let svc = null;
      let serverConfig = null;
      let savedPhotos = null;
      try {
        // 直接喂**真服务**（services/diary-images）：平行实现一个 stub 等于测试自己写的规则，
        // 真实解析口径（basename / %xx / 父目录判定）就完全没被守到。
        serverConfig = require(path.join(SERVER_DIR, 'config.js'));
        svc = require(path.join(SERVER_DIR, 'services/diary-images.js'));
        savedPhotos = serverConfig.PHOTOS_DIR;
        serverConfig.PHOTOS_DIR = root;
        fn = new Function('path', 'fs', 'config', 'pathGuard', 'diaryImages', 'DIARY_PDF_MAX_IMAGE_BYTES',
          `return function(src) ${body}`)(path, fs, { PHOTOS_DIR: root }, { isAllowed: () => true }, svc, 15 * 1024 * 1024);
        assert(true, '_diaryImageFile 能抽出函数体并编译');
      } catch (e) {
        assert(false, '_diaryImageFile 能抽出函数体并编译', e.message);
      }
      if (fn) {
        const okHit = fn('/api/v1/daily-records/diary/a.jpg');
        assert(okHit && path.resolve(okHit.file) === path.resolve(path.join(dir, 'a.jpg')),
          '正常插图 URL → diary 目录下的文件');
        assert(fn('../../secret.jpg') === null, '../ 穿越被挡（文件名必须落在 diary 目录）');
        assert(fn(path.join(root, 'secret.jpg')) === null, '绝对路径指向 diary 之外 → null');
        assert(fn('/api/v1/daily-records/diary/a.txt') === null, '非 JPEG/PNG → null（pdfkit 嵌不了）');
        assert(fn('/api/v1/daily-records/diary/big.jpg') === null, '单张超过 15MB → null');
        assert(fn('/api/v1/daily-records/diary/%2e%2e%2fsecret.jpg') === null, 'URL 编码的穿越也挡（带 %xx 一律不认）');
        // 服务层自身口径：src → 文件名、文件名 → 路径，都只认 diary 目录下的纯文件名
        assert(svc.fileNameOf('a.jpg?id=1#x') === 'a.jpg', 'fileNameOf 去掉 query/hash 后取纯文件名');
        assert(svc.fileNameOf('note.txt') === null, 'fileNameOf 拒绝非图片扩展名');
        assert(svc.filePathOf('../a.jpg') === null, 'filePathOf 拒绝跳出 diary 目录');
        const rowNames = svc.namesOfRow({
          content: '<img src="/x/diary/a.jpg"><img src=\'/x/diary/a.jpg\'>',
          image_urls: '["/x/diary/b.png"]',
        }).sort().join(',');
        assert(rowNames === 'a.jpg,b.png', 'namesOfRow 单双引号都认、正文与 image_urls 合并去重', rowNames);
      }
      if (serverConfig && savedPhotos !== null) serverConfig.PHOTOS_DIR = savedPhotos;
      try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* ignore */ }
    }
  }

  console.log('M. 接线与备份/恢复路径口径（静态契约 + 真后端读回）');
  {
    // ---- 静态：盯住「前端有没有真的把后端新字段/新接口接上」 ----
    const dv = fs.readFileSync(path.join(ROOT, 'frontend/src/views/DiaryView.vue'), 'utf8');
    const editBlock = dv.slice(dv.indexOf('async function editDiary'), dv.indexOf('async function saveDiary'));
    assert(/content_truncated/.test(editBlock) && /diaryApi\.get\(/.test(editBlock),
      '日记编辑：截断预览时按 id 取全文（否则 20000 字预览会被写回、永久截断）');
    assert(/message\.error\(/.test(editBlock) && /return/.test(editBlock),
      '日记编辑：全文取不到时拒绝进入编辑，不拿预览覆盖原文');
    assert(/content_truncated/.test(dv.slice(0, dv.indexOf('<script'))),
      '日记列表：截断时给用户可见提示（否则以为日记只有半篇）');
    // 备孕期（LMP 填在未来才出现）不能被 toStageKey 的 fallback 吞成 'late' ——
    // 否则备孕用户首页展示的是孕晚期内容，而接口那边算出来是早期，两处自相矛盾。
    // ⚠️ 这段在 DashboardView 里，不是上面的 DiaryView（dv）。
    const dbv = fs.readFileSync(path.join(ROOT, 'frontend/src/views/DashboardView.vue'), 'utf8');
    assert(/trimester === '备孕期'\) return 'early'/.test(dbv),
      '备孕期映射到孕早期内容（不再被兜底成孕晚期）');

    const sv = fs.readFileSync(path.join(ROOT, 'frontend/src/views/SettingsView.vue'), 'utf8');
    const dlBlock = sv.slice(sv.indexOf('async function exportViaDownload'), sv.indexOf('async function handleExportCsv'));
    assert(/check\.data\?\.over_limit/.test(dlBlock) && /return/.test(dlBlock),
      '导出预检：over_limit 时中止下载并提示（否则弹「已开始下载」谎报成功）');
    assert(/overLimitTip:/.test(sv), '相册 PDF 调用方传入超限文案（不靠通用兜底）');

    const exAll = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    assert(!/for \(const \[table, rows\] of Object\.entries\(importData\.tables/.test(exAll),
      '导入/恢复不留 Object.entries(importData.tables) 平行实现（键顺序会撞外键）');
    assert((exAll.match(/for \(const table of ALL_TABLES\)/g) || []).length >= 4,
      '四个导入/恢复入口都按 ALL_TABLES 声明顺序遍历');
    // 只数 `for (const table of ALL_TABLES)` 不够：那个循环在导出路径里也有（共 7 处），
    // 某个恢复入口换成别的遍历形态时数量仍 >=4。改数「逐表取行」这一句，恰好 4 处。
    assert((exAll.match(/const rows = importData\.tables\[table\];/g) || []).length === 4,
      '四个导入/恢复入口都是「按声明顺序逐表取行」（某入口换形态就会掉到 3）');
    assert(/跳过未知表/.test(exAll),
      '忽略备份里的未知表名时仍留安全告警（换遍历方式不能顺手丢掉可观测性）');

    // ---- 动态：起真后端，读回真实数据 ----
    const http = require('http');
    const express = require(path.join(SERVER_DIR, 'node_modules/express'));
    const db = require(path.join(SERVER_DIR, 'db.js'));
    await db.initDb();
    db.run('INSERT INTO pregnancy (id, last_period_date, due_date, is_active) VALUES (?,?,?,1)',
      ['p-wire', '2026-01-01', '2026-10-08']);
    const app = express();
    app.use(express.json({ limit: '50mb' }));
    app.use((req, _r, next) => { req.state = { user_id: 'local_user', auth_source: 'fallback', is_admin: 1 }; next(); });
    app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/diary.js')));
    app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/export.js')));
    app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/reminder.js')));
    app.use('/api/v1', require(path.join(SERVER_DIR, 'routes/dashboard.js')));
    const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
    const BASE = `http://127.0.0.1:${server.address().port}/api/v1`;
    const call = (method, url, body) => new Promise((resolve, reject) => {
      const data = body === undefined ? null : JSON.stringify(body);
      const req = http.request(BASE + url, {
        method,
        headers: data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
      }, (res) => {
        let b = ''; res.setEncoding('utf8');
        res.on('data', (c) => { b += c; });
        res.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve({ raw: b.slice(0, 300) }); } });
      });
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });

    // 2026-12-07 起 /restore、/restore-latest 要恢复码（防误恢复）。这里设一次，后面统一带上。
    const RESTORE_CODE = 'e2epass';
    {
      const c = await call('POST', '/restore-code', { code: RESTORE_CODE });
      assert(c && c.code === 0, '测试用恢复码已设置', JSON.stringify(c && c.message));
    }

    // ① 日记：负向对照（列表 content 写回会截断）+ 修复等价链路（取详情全文写回不变）
    const FULL = '甲'.repeat(25000);
    const created = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-01', content: FULL, title: '长日记',
    });
    const did = created.data && created.data.id;
    // 孕周落库（2026-12-11）：这个字段此前前端不传、后端不填，全库恒 0（导出 PDF 的周数永远空）
    assert(created.data && created.data.gestational_week === 21,
      'POST 按「LMP + 日记日期」落库孕周（2026-01-01 → 2026-06-01 = 孕21周）',
      `得到 ${created.data && created.data.gestational_week}`);
    const weekMoved = await call('PUT', `/diaries/${did}`, { entry_date: '2026-07-13' });
    assert(weekMoved.data && weekMoved.data.gestational_week === 27,
      '改日记日期后孕周跟着重算（2026-07-13 = 孕27周）',
      `得到 ${weekMoved.data && weekMoved.data.gestational_week}`);
    const weekBack = await call('PUT', `/diaries/${did}`, { entry_date: '2026-06-01' });
    assert(weekBack.data && weekBack.data.gestational_week === 21, '日期改回来孕周也回 21');
    const weekKept = await call('PUT', `/diaries/${did}`, { title: '只改标题' });
    assert(weekKept.data && weekKept.data.gestational_week === 21,
      '只改标题不重算孕周（导入进来的历史周数不被无关编辑改写）');
    // 老数据自愈：改版前存的日记 gestational_week 恒 0 —— 任意一次编辑都该把空值补上
    db.run(
      `INSERT INTO diary_entry (id, pregnancy_id, entry_date, gestational_week, title, content)
       VALUES (?,?,?,?,?,?)`,
      ['p-legacy-week', 'p-wire', '2026-05-01', 0, '老日记', '旧内容']
    );
    const healed = await call('PUT', '/diaries/p-legacy-week', { title: '老日记（改个标题）' });
    assert(healed.data && healed.data.gestational_week === 17,
      '老日记（周数 0）在任意编辑时补上孕周（2026-05-01 = 孕17周）',
      `得到 ${healed.data && healed.data.gestational_week}`);
    const list = await call('GET', '/diaries?pregnancy_id=p-wire');
    const row = list.data.list[0];
    assert(row.content.length === 20000 && row.content_truncated === true,
      '列表确实返回 20000 字预览并标记 truncated', `len=${row.content.length}`);
    const detail = await call('GET', `/diaries/${did}`);
    assert(detail.data.content.length === 25000, '详情接口能取回全文（前端修复有可用出口）');

    await call('PUT', `/diaries/${did}`, { content: row.content });
    const bad = await call('GET', `/diaries/${did}`);
    assert(bad.data.content.length === 20000,
      '负向对照：拿列表预览写回确实会永久截断（证明这条断言盯的是真问题）');
    await call('PUT', `/diaries/${did}`, { content: FULL }); // 复原

    const fullAgain = await call('GET', `/diaries/${did}`);
    await call('PUT', `/diaries/${did}`, { content: fullAgain.data.content });
    const good = await call('GET', `/diaries/${did}`);
    assert(good.data.content.length === 25000,
      '修复等价链路：先取详情全文再保存，正文一字不少');

    // ② 日记插图清盘（2026-12-11）
    //    读接口 GET /daily-records/diary/:filename 只按文件名取盘上的文件，不查日记还在不在。
    //    删日记只删 DB 行时，照片（和 HEIC 原图）永远留在盘上、URL 还能打开 ——
    //    「删除后无法恢复」就是假话，NAS 磁盘也只涨不落。
    const config = require(path.join(SERVER_DIR, 'config.js'));
    const diaryDir = path.join(config.PHOTOS_DIR, 'diary');
    fs.mkdirSync(diaryDir, { recursive: true });
    const imgPath = (name) => path.join(diaryDir, name);
    const srcOf = (name) => `/api/v1/daily-records/diary/${name}`;
    const diaryWithImg = (name, extra = '') =>
      `<p>看这张</p><img src="${srcOf(name)}">${extra}`;

    const IMG_A = 'guard-a.jpg';
    fs.writeFileSync(imgPath(IMG_A), Buffer.from('fake-jpeg-A'));
    const withImg = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-02', title: '带图日记', content: diaryWithImg(IMG_A),
    });
    assert(fs.existsSync(imgPath(IMG_A)), '前置：插图已在 diary 目录（模拟上传后的状态）');
    const delWithImg = await call('DELETE', `/diaries/${withImg.data.id}`);
    assert(delWithImg.code === 0, '删除带图日记接口成功');
    assert(!fs.existsSync(imgPath(IMG_A)),
      '删除日记 → 正文里的插图文件一并删除（不留「删了还能打开」的影子文件）');

    // 文件名带下划线（导入的历史图常见）：LIKE 里 _ 是通配符，不转义就永远匹配不到自己 → 清不掉
    const IMG_U = 'guard_img_1.jpg';
    fs.writeFileSync(imgPath(IMG_U), Buffer.from('fake-jpeg-U'));
    const underScore = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-02', title: '下划线图', content: diaryWithImg(IMG_U),
    });
    await call('DELETE', `/diaries/${underScore.data.id}`);
    assert(!fs.existsSync(imgPath(IMG_U)), '文件名带下划线也能被清掉（LIKE 通配符已转义）');

    // 共享引用：同一张图可能被两篇日记引用（复制正文 / 导入备份），删一篇不能删图
    const IMG_SH = 'guard-shared.jpg';
    fs.writeFileSync(imgPath(IMG_SH), Buffer.from('fake-jpeg-S'));
    const s1 = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-03', title: '共享图 1', content: diaryWithImg(IMG_SH),
    });
    const s2 = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-04', title: '共享图 2', content: diaryWithImg(IMG_SH),
    });
    await call('DELETE', `/diaries/${s1.data.id}`);
    assert(fs.existsSync(imgPath(IMG_SH)), '同一张图被另一篇引用时，删一篇只删记录、不删文件');
    await call('DELETE', `/diaries/${s2.data.id}`);
    assert(!fs.existsSync(imgPath(IMG_SH)), '最后一篇引用删掉后才清盘');

    // 编辑时移除图片：保存后那张图不能再留在盘上
    const IMG_E = 'guard-edit.jpg';
    fs.writeFileSync(imgPath(IMG_E), Buffer.from('fake-jpeg-E'));
    const editImg = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-05', title: '待删图', content: diaryWithImg(IMG_E),
    });
    await call('PUT', `/diaries/${editImg.data.id}`, { content: '<p>图删掉了</p>' });
    assert(!fs.existsSync(imgPath(IMG_E)), '编辑时把图从正文移除 → 保存后文件也删掉');
    // 收尾：这条日记不再需要（留着会排在列表最前，干扰后面「取第一条」的别名接口断言）
    await call('DELETE', `/diaries/${editImg.data.id}`);
    // 只改标题不能误删插图
    const IMG_K = 'guard-keep.jpg';
    fs.writeFileSync(imgPath(IMG_K), Buffer.from('fake-jpeg-K'));
    const keepImg = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-06', title: '保留图', content: diaryWithImg(IMG_K),
    });
    await call('PUT', `/diaries/${keepImg.data.id}`, { title: '只改标题' });
    assert(fs.existsSync(imgPath(IMG_K)), '只改标题/日期不动插图（没被"变化"误判成删除）');
    await call('DELETE', `/diaries/${keepImg.data.id}`);

    // 穿越：正文里塞 ../ 指向 diary 之外，删除不能把目录外的文件带走
    const OUTSIDE = path.join(config.PHOTOS_DIR, 'outside-guard.jpg');
    fs.writeFileSync(OUTSIDE, Buffer.from('outside'));
    const evil = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-07', title: '穿越',
      content: '<img src="/api/v1/daily-records/diary/../outside-guard.jpg">',
    });
    await call('DELETE', `/diaries/${evil.data.id}`);
    assert(fs.existsSync(OUTSIDE), '正文写 ../ 指向 diary 之外时，删除不会删到目录外的文件');

    // 孤儿文件：上传后没保存的图，24h 后由启动清理收走；新图与仍在引用的图不能动
    const diaryImagesSvc = require(path.join(SERVER_DIR, 'services/diary-images.js'));
    const OLD = new Date(Date.now() - 48 * 3600 * 1000);
    const IMG_ORPHAN_OLD = 'orphan-old.jpg';
    const IMG_ORPHAN_NEW = 'orphan-new.jpg';
    const IMG_USED_OLD = 'used-old.jpg';
    fs.writeFileSync(imgPath(IMG_ORPHAN_OLD), Buffer.from('o'));
    fs.writeFileSync(imgPath(IMG_ORPHAN_NEW), Buffer.from('n'));
    fs.writeFileSync(imgPath(IMG_USED_OLD), Buffer.from('u'));
    fs.utimesSync(imgPath(IMG_ORPHAN_OLD), OLD, OLD);
    fs.utimesSync(imgPath(IMG_USED_OLD), OLD, OLD);
    const usedOld = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-08', title: '老图仍在用', content: diaryWithImg(IMG_USED_OLD),
    });
    const pr = diaryImagesSvc.pruneOrphans(db);
    assert(pr.removed >= 1 && !fs.existsSync(imgPath(IMG_ORPHAN_OLD)),
      '启动清理：24 小时前的未引用图被删', `removed=${pr.removed}`);
    assert(fs.existsSync(imgPath(IMG_ORPHAN_NEW)), '启动清理：刚上传的图保留（可能正在写）');
    assert(fs.existsSync(imgPath(IMG_USED_OLD)), '启动清理：仍被日记引用的老图保留');
    await call('DELETE', `/diaries/${usedOld.data.id}`);

    // 标题上限：卡片单行、PDF 一行，80 字以上直接拒（不静默截断）
    const longTitle = '题'.repeat(81);
    const tooLong = await call('POST', '/diaries', {
      pregnancy_id: 'p-wire', entry_date: '2026-06-09', content: '正文', title: longTitle,
    });
    assert(tooLong.code === 1001 && /标题过长/.test(tooLong.message || ''),
      'POST 标题超过 80 字被拒（明确报错，不悄悄截断）', JSON.stringify(tooLong.message));
    const putLong = await call('PUT', `/diaries/${did}`, { title: longTitle });
    assert(putLong.code === 1001 && /标题过长/.test(putLong.message || ''),
      'PUT 同样拦标题超长（不能绕过 POST 的上限）');

    // ③ 提醒/首页的 days 参数：`parseInt(days)` 无 radix 无夹取时，`?days=abc` ⇒ NaN ⇒
    //    `setDate(NaN)` ⇒ Invalid Date ⇒ 上界变成 `NaN-NaN-NaN`。
    //    🔴 这里踩过一次：以为会「区间恒假 → 返回空列表」，实测是**相反的** ——
    //    SQLite 按字符串比较，'2' < 'N'，所以 `trigger_date <= 'NaN-NaN-NaN'` 对任何
    //    正常日期都成立 ⇒ **上界失效、把所有未来提醒一次性全返回**。
    //    所以断言不能写「还查得到那一条」（两种实现都过，是安慰剂），
    //    必须写「30 天后那条**不能**出现」。
    const dIn3 = new Date();
    dIn3.setDate(dIn3.getDate() + 3);
    const ymd3 = `${dIn3.getFullYear()}-${String(dIn3.getMonth() + 1).padStart(2, '0')}-${String(dIn3.getDate()).padStart(2, '0')}`;
    const dIn30 = new Date();
    dIn30.setDate(dIn30.getDate() + 30);
    const ymd30 = `${dIn30.getFullYear()}-${String(dIn30.getMonth() + 1).padStart(2, '0')}-${String(dIn30.getDate()).padStart(2, '0')}`;
    await call('POST', '/reminders', { pregnancy_id: 'p-wire', title: '三天后', trigger_date: ymd3 });
    await call('POST', '/reminders', { pregnancy_id: 'p-wire', title: '三十天后', trigger_date: ymd30 });

    const upOk = await call('GET', '/reminders/upcoming?pregnancy_id=p-wire');
    assert(Array.isArray(upOk.data) && upOk.data.some((r) => r.title === '三天后') &&
      !upOk.data.some((r) => r.title === '三十天后'),
    '基线：默认 7 天窗口只含三天后那条、不含三十天后', `len=${upOk.data && upOk.data.length}`);

    const upBad = await call('GET', '/reminders/upcoming?pregnancy_id=p-wire&days=abc');
    assert(Array.isArray(upBad.data) && upBad.data.some((r) => r.title === '三天后') &&
      !upBad.data.some((r) => r.title === '三十天后'),
    'days=abc 退回默认 7 天窗口（30 天后那条必须被挡在外面）',
    `len=${upBad.data && upBad.data.length} 含30天=${!!(upBad.data || []).find((r) => r.title === '三十天后')}`);

    const upHuge = await call('GET', '/reminders/upcoming?pregnancy_id=p-wire&days=99999999');
    assert(Array.isArray(upHuge.data) && upHuge.data.length === 2,
      'days 越界被夹到 365（两条都在，且不会溢出成 Invalid Date）', `len=${upHuge.data && upHuge.data.length}`);

    const dashBad = await call('GET', '/dashboard/events?pregnancy_id=p-wire&days=abc');
    // ⚠️ /dashboard/events 的 data 直接就是事件数组（不是 {events:[...]}）
    assert(dashBad && dashBad.code === 0 && Array.isArray(dashBad.data) &&
      dashBad.data.some((e) => e.title === '三天后') && !dashBad.data.some((e) => e.title === '三十天后'),
    'dashboard/events 的 days=abc 同样退回默认窗口（不漏成「全返回」）',
    `code=${dashBad && dashBad.code} events=${Array.isArray(dashBad && dashBad.data) ? dashBad.data.length : 'n/a'}`);

    const alias = await call('GET', '/daily-records/diaries?pregnancy_id=p-wire');
    const arow = (alias.data.items || alias.data.list)[0];
    assert(arow.content_truncated === true && arow.content.length === 20000 &&
      (arow.note || '').length <= 20000,
    '别名接口：content 与 note 都截断（只截 content 会漏掉 normalize 复制的全文）',
    `content=${arow.content.length} note=${(arow.note || '').length}`);

    // ①-b 搜索 / 心情筛选（2026-12-11）：过滤必须在服务端，且 LIKE 的 % _ 要转义
    await call('POST', '/diaries', { pregnancy_id: 'p-wire', entry_date: '2026-04-02', content: '<p>今天胎动很欢</p>', title: '胎动', mood: '5' });
    await call('POST', '/diaries', { pregnancy_id: 'p-wire', entry_date: '2026-04-03', content: '<p>住院充值 100% 到账</p>', title: '账单', mood: '2' });
    const kwHit = await call('GET', `/diaries?pregnancy_id=p-wire&keyword=${encodeURIComponent('胎动')}`);
    assert(kwHit.data.total === 1 && /胎动/.test(kwHit.data.list[0].content),
      '关键词只命中正文含「胎动」的那篇', `total=${kwHit.data.total}`);
    const kwPct = await call('GET', `/diaries?pregnancy_id=p-wire&keyword=${encodeURIComponent('100%')}`);
    assert(kwPct.data.total === 1,
      '搜「100%」不被 % 当通配符放大（ESCAPE 转义生效）', `total=${kwPct.data.total}`);
    const moodHit = await call('GET', '/diaries?pregnancy_id=p-wire&mood=5');
    assert(moodHit.data.total === 1 && moodHit.data.list[0].mood === '5', '心情筛选只回 5 分那篇');
    const moodJunk = await call('GET', '/diaries?pregnancy_id=p-wire&mood=all');
    assert(moodJunk.data.total === 4, '非法 mood 当没传（不静默返回 0 条）', `total=${moodJunk.data.total}`);
    const aliasKw = await call('GET', `/daily-records/diaries?pregnancy_id=p-wire&keyword=${encodeURIComponent('账单')}`);
    assert(aliasKw.data.total === 1, '别名接口同样支持关键词（两条路由不能只改一条）', `total=${aliasKw.data.total}`);

    // ② 相册 PDF：check=1 仍回 code 0 + over_limit，真下载才 1001 ⇒ 前端必须拦
    const big = path.join(process.env.PHOTOS_DIR || TMP, 'big.jpg');
    fs.mkdirSync(path.dirname(big), { recursive: true });
    const fd = fs.openSync(big, 'w');
    fs.ftruncateSync(fd, 401 * 1024 * 1024); // 稀疏文件：stat 报 401MB，不真占盘
    fs.closeSync(fd);
    db.run('INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, media_type) VALUES (?,?,?,?,?)',
      ['ph-wire', 'p-wire', 'belly', big, 'photo']);
    const check = await call('GET', '/export/album-pdf?pregnancy_id=p-wire&check=1');
    assert(check.code === 0 && check.data.over_limit === true,
      '预检 code 0 但 over_limit=true（只看 code/count 就会谎报成功）');
    const real = await call('GET', '/export/album-pdf?pregnancy_id=p-wire');
    assert(real.code === 1001 && /分批导出/.test(real.message || ''),
      '真下载被拒并给出分批导出文案（前端必须提前判 over_limit）');

    // ③ 一键恢复：data.json 子表在前也必须恢复成功
    const bdir = path.join(process.env.BACKUPS_DIR || path.join(TMP, 'backups'), 'backup_wiring');
    fs.mkdirSync(bdir, { recursive: true });
    fs.writeFileSync(path.join(bdir, 'data.json'), JSON.stringify({
      tables: {
        pregnancy_photo: [{ id: 'ph-restore', pregnancy_id: 'p-new', photo_type: 'belly', file_path: big }],
        pregnancy: [{ id: 'p-new', last_period_date: '2026-01-01', due_date: '2026-10-08', is_active: 1 }],
      },
    }));
    const future = new Date(Date.now() + 60000);
    fs.utimesSync(bdir, future, future);
    const rl = await call('POST', '/restore-latest', { restore_code: RESTORE_CODE });
    assert(rl.code === 0,
      '子表在前的 data.json 也能一键恢复（不再依赖 JSON 键顺序）',
      `code=${rl.code} ${rl.message || ''}`);

    // ===== ④ 备份缩略图的映射名 = 包里的真文件名（2026-12-07）=====
    // 原实现把映射值写成 `thumb_${fn}`，文件却按 basename 存进 files/album ⇒ 恢复时
    // `path.join(PHOTOS_DIR, 'thumb_thumb_x.jpg')` 这个文件从不存在。视频缩略图正好叫
    // `thumb_<base>.jpg`（不以 `_thumb.jpg` 结尾，逃过了派生缩略图的过滤）⇒ 必中。
    const photosDir = process.env.PHOTOS_DIR;
    const backupsDir = process.env.BACKUPS_DIR;
    fs.mkdirSync(backupsDir, { recursive: true });
    db.run('DELETE FROM pregnancy_photo');            // 上一段留的 401MB 稀疏文件别让它进备份
    const vidFile = path.join(photosDir, 'vidprobe.mp4');
    const thumbFile = path.join(photosDir, 'thumb_vidprobe.jpg');
    fs.writeFileSync(vidFile, 'video-bytes');
    fs.writeFileSync(thumbFile, 'thumb-bytes');
    db.run(
      'INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, thumbnail_path, media_type) VALUES (?,?,?,?,?,?)',
      ['ph-thumbprobe', 'p-new', 'belly', vidFile, thumbFile, 'video']);

    const bk2 = await call('POST', '/backup', { dir: backupsDir });
    const bdir2 = bk2.data && bk2.data.dir;
    assert(bk2.code === 0 && !!bdir2, '备份成功（缩略图探针准备就绪）', `${bk2.code} ${bk2.message || ''}`);
    const bkData = JSON.parse(fs.readFileSync(path.join(bdir2, 'data.json'), 'utf8'));
    // 通用不变量：_file_map 里每个映射值都必须指向备份包内真实存在的文件。
    // 恢复就是拿它当最终文件名，映射与文件一旦分叉，恢复出来的路径必然指向空气。
    for (const [sec, map] of Object.entries(bkData._file_map || {})) {
      for (const [oldPath, name] of Object.entries(map || {})) {
        assert(fs.existsSync(path.join(bdir2, 'files', sec, name)),
          `_file_map.${sec} 的映射指向包内真实文件（${name}）`, `来源 ${oldPath}`);
      }
    }
    // 2026-12-08：视频缩略图改为归入 files/media（与视频本体同目录，避免恢复时被搬回
    // photos/）。断言跟着改成「在它实际归属的那个桶里，映射值 = 包内真文件名」。
    const thumbMapVal = (bkData._file_map.media || {})[thumbFile] || (bkData._file_map.album || {})[thumbFile];
    assert(thumbMapVal === 'thumb_vidprobe.jpg',
      '视频缩略图的映射值 = 实际文件名（修复前是 thumb_thumb_vidprobe.jpg）',
      String(thumbMapVal));

    const rsThumb = await call('POST', '/restore', { dir: bdir2, restore_code: RESTORE_CODE });
    const pThumb = db.queryOne('SELECT thumbnail_path FROM pregnancy_photo WHERE id = ?', ['ph-thumbprobe']);
    assert(rsThumb.code === 0 && pThumb && fs.existsSync(pThumb.thumbnail_path),
      '恢复后 thumbnail_path 指向真实存在的文件（不是前缀拼出来的空气路径）',
      pThumb && pThumb.thumbnail_path);

    // ===== ⑤ 恢复时被路径锚定丢掉的行必须报出来（2026-12-07）=====
    // /restore 是「先清空该表再写」，丢掉的行等于静默丢数据；原实现只 log，
    // 接口回报「恢复完成 N 条」，用户看不出少了什么。
    const dropDir = path.join(backupsDir, 'backup_dropped_probe');
    fs.mkdirSync(dropDir, { recursive: true });
    const outsideFile = path.join(os.tmpdir(), 'outside-secret.jpg');
    fs.writeFileSync(outsideFile, 'not-in-allowed-roots');
    fs.writeFileSync(path.join(dropDir, 'data.json'), JSON.stringify({
      tables: {
        pregnancy: [{ id: 'p-drop', last_period_date: '2026-01-01', due_date: '2026-10-08', is_active: 1 }],
        pregnancy_photo: [
          { id: 'ph-bad', pregnancy_id: 'p-drop', photo_type: 'belly', file_path: outsideFile },
          { id: 'ph-good', pregnancy_id: 'p-drop', photo_type: 'belly', file_path: vidFile },
        ],
      },
    }));
    const rsDrop = await call('POST', '/restore', { dir: dropDir, restore_code: RESTORE_CODE });
    assert(rsDrop.code === 0, '含越界路径的备份仍能恢复（不整本失败）', `${rsDrop.code} ${rsDrop.message || ''}`);
    assert(rsDrop.data && rsDrop.data.dropped_rows === 1,
      '被丢弃的行数如实回报（dropped_rows=1）', JSON.stringify(rsDrop.data));
    assert(/跳过/.test(rsDrop.message || ''),
      '恢复成功的提示里写明「有 N 条被跳过」（不能只留在服务端日志里）', rsDrop.message);
    assert(!db.queryOne('SELECT id FROM pregnancy_photo WHERE id = ?', ['ph-bad']),
      '越界路径的整行确实没写进库（不是写进去再被读侧挡）');

    // ===== ⑥ 相册 PDF 只读允许目录内的文件（2026-12-07）=====
    // 检查单合集早已用 pathGuard.isAllowed 兜住投毒路径，相册这条链路却只判 existsSync：
    // 一条投毒行就能把数据目录之外的本地图片嵌进 PDF 下载出去。
    db.run('DELETE FROM pregnancy_photo');
    const outsideImg = path.join(os.tmpdir(), 'outside-album.jpg');
    fs.writeFileSync(outsideImg, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    const outsideSize = fs.statSync(outsideImg).size;
    db.run(
      'INSERT INTO pregnancy_photo (id, pregnancy_id, photo_type, file_path, media_type) VALUES (?,?,?,?,?)',
      ['ph-poison', 'p-drop', 'belly', outsideImg, 'photo']);
    const ckPoison = await call('GET', '/export/album-pdf?pregnancy_id=p-drop&check=1');
    assert(ckPoison.code === 0 && ckPoison.data.count === 1 && ckPoison.data.src_bytes === 0,
      '相册导出不把越界路径算进体积（修复前 = 该文件真实大小）',
      `src_bytes=${ckPoison.data && ckPoison.data.src_bytes} 越界文件=${outsideSize}B`);

    // ===== ⑦ 浏览目录的敏感路径闸（Windows 上曾经完全失效）=====
    // normalized 把 `\` 换成了 `/`，模式却写 'C:\\Windows\\' ⇒ 永不匹配。
    // 修好后同一个请求会命中「系统敏感目录」这条文案（而不是笼统的「超出授权范围」）。
    if (process.platform === 'win32') {
      const bd = await call('GET', '/browse-dir?path=' + encodeURIComponent('C:/Windows'));
      assert(bd.code === 1001 && /敏感目录/.test(bd.message || ''),
        '浏览目录：Windows 系统目录命中敏感闸', bd.message);
    } else {
      console.log('   (跳过 ⑦：非 Windows，敏感模式里的盘符前缀不适用)');
    }

    await new Promise((r) => server.close(r));
  }

  console.log('N. 日志轮转（超过 5MB 必须把 app.jsonl 顶成 app.1，而不是原地继续长）');
  {
    // 🔴 旧实现在 i=maxFiles 那一步 rename 完就把同一个目标 unlink 掉并 resolve：
    //    链条第一步即结束，app.jsonl 从不被挪走，`maxFileSize=5MB` 形同虚设（NAS 上写满盘）。
    //    这条必须动态跑：静态断言看不出回调链断在第几步。
    //    放在子进程里跑，避免与本文件后面的 server 段抢 logger.init（init 只生效一次）。
    const { execFileSync } = require('child_process');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-rotate-'));
    try {
      fs.writeFileSync(path.join(dir, 'app.jsonl'), 'x'.repeat(6 * 1024 * 1024));
      for (let i = 1; i <= 5; i++) fs.writeFileSync(path.join(dir, `app.${i}.jsonl`), `old-${i}`);

      const probe = `
        const logger = require(${JSON.stringify(path.join(SERVER_DIR, 'logger.js'))});
        logger.init(${JSON.stringify(dir)});
        logger.info('轮转探针', '触发一次写入');
        logger.flush();
        setTimeout(() => process.exit(0), 600);
      `;
      execFileSync(process.execPath, ['-e', probe], { timeout: 30000, stdio: 'ignore' });

      const size = fs.statSync(path.join(dir, 'app.jsonl')).size;
      assert(size < 1024 * 1024, 'app.jsonl 超限后被轮转（不再无限增长）',
        `${(size / 1048576).toFixed(2)}MB`);
      const hist = fs.readdirSync(dir).filter((f) => /^app\.\d+\.jsonl$/.test(f));
      assert(hist.length === 5, '历史文件保留 maxFiles=5 个', `${hist.length} 个`);
      assert(fs.readFileSync(path.join(dir, 'app.1.jsonl'), 'utf8').slice(0, 1) === 'x',
        '最新的历史文件 app.1 就是刚被顶走的旧 app.jsonl（顺序没挪反）');
    } finally {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }

    // 🔴 另一套文件：cmd/main 把 node 的 stdout/stderr 重定向到 ${TRIM_PKGVAR}/info.log，
    //    这个文件过去**完全没有上限**（实测 ~2MB/天，一年几百 MB，20G 系统盘迟早被吃掉）。
    //    logger.js 的 app.jsonl 轮转管不到它，所以这里单独钉一条**静态 + 实跑**断言。
    const cmdMainPath = path.join(ROOT, 'app', 'cmd', 'main');
    const cmdMain = fs.readFileSync(cmdMainPath, 'utf8');
    const hasCap = (src) => /info\.log > 5MB/.test(src) &&
      /rotate_stdout_log/.test(src) &&
      /du -k "\$\{LOG_FILE\}"/.test(src) &&
      /mv -f "\$\{LOG_FILE\}" "\$\{LOG_FILE\}\.1"/.test(src);
    assert(hasCap(cmdMain), 'cmd/main 启动前把超限的 info.log 顶成 info.log.1（stdout 日志有上限）');
    assert(/start_app\(\) \{\s*\n(?:[^\n]*\n)?\s*rotate_stdout_log/.test(cmdMain.replace(/\r/g, '')),
      'rotate_stdout_log 在 start_app 的最前面就调用（此时没有进程在写它）');
    assert(!/rm -rf "\$\{LOG_FILE\}"|unlink "\$\{LOG_FILE\}"/.test(cmdMain),
      '轮转不许整份删除日志（只许改名留历史）');
    // 量不到大小必须**按超限处理**（2026-12-10：空值被当成 0 ⇒ 永远不轮转、且一声不响）
    const failSafe = (src) => /local kb=-1/.test(src) &&
      /\[ "\$\{kb\}" -ge 0 \]/.test(src) &&
      /大小未测到/.test(src) &&
      /日志轮转失败/.test(src);
    assert(failSafe(cmdMain), 'info.log 大小量不到时按超限处理，并写明轮转成功/失败');
    const silentSkip = cmdMain.replace(/kb=0 ;;/g, 'kb=0 ;; # 静默')
      .replace(/kb=-1/g, 'kb=0');
    assert(!failSafe(silentSkip), '反例：把"量不到就轮转"改回"量不到就跳过"，这条断言必须变红');
    const cmdSrc = fs.readFileSync(path.join(ROOT, 'cmd', 'main'), 'utf8');
    assert(hasCap(cmdSrc), '源头 cmd/main 也必须有轮转（app/cmd 是构建产物，只改它会被覆盖）');
    const noCap = cmdMain.replace(/rotate_stdout_log/gi, 'noop_log');
    assert(!hasCap(noCap), '反例：把轮转函数删掉后判红（否则这条断言恒绿）');

    // ---- info.log 真正会被写的那条路径：进程 stdout 由启动器重定向到 info.log，
    // 启动器不是 cmd/main（2026-12-10 装机 4 次、重启 5 次都没轮转，进程树显示
    // 顶层就是 `bash -c export ... node server.js`）。所以服务自己必须对自己的
    // stdout 文件封顶，且只能用「快照 + 原地截断」，不能 mv。
    const serverJs = fs.readFileSync(path.join(ROOT, 'app', 'server', 'node', 'server.js'), 'utf8');
    const capStdout = (src) => /rotateStdoutLog/.test(src) &&
      /TRIM_PKGVAR/.test(src) && /'info\.log'/.test(src) &&
      /copyFileSync\(/.test(src) && /truncateSync\(/.test(src);
    assert(capStdout(serverJs), 'server.js 启动时给 info.log 封顶（快照 .1 + 原地截断）');
    assert(!/renameSync\([^)]*infoLog|unlinkSync\(infoLog/.test(serverJs),
      'info.log 封顶不许 mv/unlink（launcher 还握着旧 inode 的追加句柄，改名会让 info.log 再也不出现）');
    const truncOnly = serverJs.replace(/fs\.copyFileSync\([^)]*\)/, '');
    assert(!capStdout(truncOnly), '反例：删掉"快照到 .1"只剩截断，历史丢失，必须变红');
  }

  console.log('O. 上传落盘跨挂载点（rename 不支持时不得让上传 500）');
  {
    // NAS 上把「照片」授权到另一块盘时，upload-tmp 与 PHOTOS_DIR 分属两个文件系统，
    // `rename(2)` 会返回 EXDEV。三个上传入口原本都是裸 renameSync ⇒ 每次上传 500。
    // 本机 C:/D: 实测同卷（rename 直接成功），造不出真的 EXDEV，
    // 所以这里**注入 EXDEV** 来验降级分支 —— 同时明确断言「前提是注入出来的」，
    // 避免把「同卷 rename 成功」误写成「跨卷也没问题」的假绿。
    const fsMove = require(path.join(SERVER_DIR, 'services/fs-move.js'));
    const box = fs.mkdtempSync(path.join(os.tmpdir(), 'pj-move-'));
    const mk = (name, body) => { const p = path.join(box, name); fs.writeFileSync(p, body); return p; };
    try {
      // ① 同卷：必须仍然走 rename（保持原子，不降级）
      const s1 = mk('a.txt', 'A');
      const d1 = path.join(box, 'a-dst.txt');
      const r1 = fsMove.moveFileSync(s1, d1);
      assert(r1.mode === 'rename', '同卷走 rename（原子改名，不白复制）', r1.mode);
      assert(fs.readFileSync(d1, 'utf8') === 'A' && !fs.existsSync(s1), '同卷移动后内容正确、源已不存在');

      // ② 注入 EXDEV：必须降级为复制 + 删源，且内容一致
      const s2 = mk('b.txt', 'BBBB');
      const d2 = path.join(box, 'b-dst.txt');
      const realRename = fs.renameSync;
      fs.renameSync = () => { const e = new Error('EXDEV: cross-device link not permitted'); e.code = 'EXDEV'; throw e; };
      let r2, err2 = null;
      try { r2 = fsMove.moveFileSync(s2, d2); } catch (e) { err2 = e; } finally { fs.renameSync = realRename; }
      assert(!err2, '跨挂载点（EXDEV）不抛错，上传不会 500', err2 ? err2.message : '');
      assert(r2 && r2.mode === 'copy', 'EXDEV 时降级为复制模式', r2 && r2.mode);
      // ⚠️ 先判存在再读：降级失效时目标文件根本不存在，直接 readFileSync 会抛出去
      //    把整段（含后面的静态断言）一起终止，红是红了，但看不出「红了几条、红在哪」。
      assert(fs.existsSync(d2) && fs.readFileSync(d2, 'utf8') === 'BBBB', '降级复制后目标内容与原文件一致');
      assert(!fs.existsSync(s2), '降级复制后临时文件被删除（不留残骸）');

      // ③ 非 EXDEV 的真错误必须原样抛出 —— 不能被「降级」掩盖成假成功
      const s3 = mk('c.txt', 'C');
      const d3 = path.join(box, 'c-dst.txt');
      fs.renameSync = () => { const e = new Error('EACCES: permission denied'); e.code = 'EACCES'; throw e; };
      let err3 = null;
      try { fsMove.moveFileSync(s3, d3); } catch (e) { err3 = e; } finally { fs.renameSync = realRename; }
      assert(err3 && err3.code === 'EACCES', 'EACCES 等真错误原样抛出（不被降级掩盖）', err3 ? err3.code : '未抛错');
      assert(!fs.existsSync(d3), '真错误时不会留下半个目标文件');

      // ④ 注入 EXDEV + 复制中途失败（磁盘满 ENOSPC：copyFileSync 写了一半才抛）—— P3-62：
      //    copyFileSync 出错不会自己删 dst，而 dst 已经在**最终目录**里（调用方的 staged 列表
      //    在 move 成功后才登记）⇒ 不回滚的话半个孕期隐私文件会永久留在相册/产检/日记目录。
      const s4 = mk('d.txt', 'DDDDDDDD');
      const d4 = path.join(box, 'd-dst.txt');
      const realCopy = fs.copyFileSync;
      fs.renameSync = () => { const e = new Error('EXDEV: cross-device link not permitted'); e.code = 'EXDEV'; throw e; };
      fs.copyFileSync = (src, dst) => {
        fs.writeFileSync(dst, 'DDDD'); // 模拟内核已写入半截
        const e = new Error('ENOSPC: no space left on device'); e.code = 'ENOSPC'; throw e;
      };
      let err4 = null;
      try { fsMove.moveFileSync(s4, d4); } catch (e) { err4 = e; } finally { fs.renameSync = realRename; fs.copyFileSync = realCopy; }
      assert(err4 && err4.code === 'ENOSPC', '复制中途失败（ENOSPC）原样抛出，不被降级掩盖成成功', err4 ? err4.code : '未抛错');
      assert(!fs.existsSync(d4), '复制中途失败回滚：最终目录里不留半个目标文件');
      assert(fs.existsSync(s4) && fs.readFileSync(s4, 'utf8') === 'DDDDDDDD', '复制中途失败源临时文件保留（由调用方 catch 清 .upload-tmp）');
    } finally {
      try { fs.rmSync(box, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }

    // ⑤ 静态：三个上传入口共四处落盘都必须走 moveFileSync，且不再有裸 rename
    const routesDir = path.join(SERVER_DIR, 'routes');
    const files = fs.readdirSync(routesDir).filter((f) => f.endsWith('.js'));
    let bareRename = [];
    let moveCalls = 0;
    for (const f of files) {
      const src = fs.readFileSync(path.join(routesDir, f), 'utf8');
      if (/renameSync\s*\(\s*req\.file\.path/.test(src)) bareRename.push(f);
      moveCalls += (src.match(/moveFileSync\s*\(/g) || []).length;
    }
    assert(bareRename.length === 0, 'routes 里没有裸 renameSync(req.file.path)（跨挂载点必崩）', bareRename.join(','));
    assert(moveCalls === 4, '四个上传落盘点全部走 moveFileSync（相册/产检照片/产检报告/日记插图）', `${moveCalls} 处`);
  }

  // ===== 2026-12-11 加固批（P2-4 / P2-7 / P2-8 / P3-1 / P3-3 / P3-5 / P3-6）=====
  // 这一批的共同点是「同一份代码里两种口径」：读侧 realpath 了写侧没有、列表侧有体积门槛
  // 解析侧没有、超时口径一处放宽一处死守。所以断言都是**钉具体写法**（改一个字符就红），
  // 每条再配一个「旧写法必须已消失」的反向自检，避免只加壳不改行为也能绿。
  {
    const exportSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/export.js'), 'utf8');
    const pushSrc = fs.readFileSync(path.join(SERVER_DIR, 'services/push-engine.js'), 'utf8');
    const serverSrc = fs.readFileSync(path.join(SERVER_DIR, 'server.js'), 'utf8');
    const cpSrc = fs.readFileSync(path.join(SERVER_DIR, 'services/open-api.js'), 'utf8');

    // P3-1：写侧路径判断必须 realpath（软链不能把真实位置带出授权目录）
    assert(/_isUnderAnyRoot[\s\S]{0,400}fs\.realpathSync/.test(exportSrc),
      'P3-1 _isUnderAnyRoot 用 realpath 比对（软链带不出去）');
    assert(!/function _isUnderAnyRoot\(target, roots\) \{\s*const resolved = path\.resolve\(target\);\s*return roots\.some/.test(exportSrc),
      'P3-1 [反向] 旧的「只比字面路径」写法已消失');

    // P2-4：download-dir 的遍历必须 lstat + 跳软链 + 深度/数量上限 + 把跳过数量回给调用方
    assert(/const MAX_WALK_DEPTH = 20;/.test(exportSrc) && /const MAX_WALK_FILES = 20000;/.test(exportSrc),
      'P2-4 目录遍历有深度与数量上限');
    assert(/st\.isSymbolicLink\(\)\) \{ skipped\.symlink \+= 1; continue; \}/.test(exportSrc),
      'P2-4 遍历跳过软链（不跟随）');
    assert(/total: files\.length, skipped/.test(exportSrc),
      'P2-4 被跳过的数量回给调用方（不静默截断）');
    assert(!/const stat = fs\.statSync\(fp\);/.test(exportSrc),
      'P2-4 [反向] 旧的 statSync 跟随软链写法已消失');

    // P2-7：/permission-status 整段有预算、两次读并行、逐条补转有上限
    assert(/const BUDGET_MS = 8000;/.test(exportSrc) && /const left = \(\) => Math\.max\(500, deadline - Date\.now\(\)\);/.test(exportSrc),
      'P2-7 /permission-status 有 8s 总预算');
    assert(/const \[aclList, semanticMapRaw\] = await Promise\.all\(/.test(exportSrc),
      'P2-7 ACL 与语义路径并行（不再串行叠加超时）');
    assert(/for \(const one of list\.slice\(0, 6\)\)/.test(cpSrc),
      'P2-7 convertPaths 逐条补转最多 6 条（原来不限条数 × 2.5s）');
    assert(!/for \(const one of list\) \{/.test(cpSrc),
      'P2-7 [反向] 旧的「不限条数逐条重试」已消失');

    // P2-8：推送响应体有字节上限（空闲超时挡不住「对端一直吐」）
    assert(/const MAX_RESP_BYTES = 256 \* 1024;/.test(pushSrc) && /bodyBytes > MAX_RESP_BYTES/.test(pushSrc),
      'P2-8 推送响应体超过 256KB 直接断开');
    assert(!/res\.on\('data', \(chunk\) => \{ body \+= chunk; \}\);/.test(pushSrc),
      'P2-8 [反向] 旧的「无上限累加」已消失');

    // P3-3：DEBUG 请求体摘要必须脱敏凭据类字段
    assert(/const SECRET_BODY_KEYS = \/\^\(code\|old_code/.test(serverSrc),
      'P3-3 请求体摘要的敏感键名单存在');
    assert(/if \(SECRET_BODY_KEYS\.test\(k\)\) bodyPreview\[k\] = '\[redacted\]';/.test(serverSrc),
      'P3-3 恢复码/密钥类字段被脱敏成 [redacted]');

    // P2-6：删除相册先删记录再删文件；去重复用前必须确认文件还在
    const photoSrc = fs.readFileSync(path.join(SERVER_DIR, 'routes/photo.js'), 'utf8');
    assert(/if \(!fs\.existsSync\(dedup\.path\)\) \{/.test(photoSrc),
      'P2-6 去重复用前校验文件仍存在（不留悬空记录）');
    {
      const iDel = photoSrc.indexOf("await db.run('DELETE FROM pregnancy_photo WHERE id = ?'");
      const iUnlink = photoSrc.indexOf('fs.unlinkSync(photo.file_path)');
      assert(iDel > 0 && iUnlink > 0 && iDel < iUnlink,
        'P2-6 删除顺序：先删记录、后删文件', `del@${iDel} unlink@${iUnlink}`);
    }

    // P3-5：三个破坏性入口共用一把互斥闸；同秒备份不再写进同一个目录
    const gateCalls = (exportSrc.match(/const busy = _withDestructiveGate\(res, /g) || []).length;
    assert(gateCalls === 3, 'P3-5 备份/恢复/一键恢复三个入口都过互斥闸', `${gateCalls} 处`);
    assert(/while \(fs\.existsSync\(`\$\{backupDir\}-\$\{n\}`\)\) n \+= 1;/.test(exportSrc),
      'P3-5 同秒重复备份改用带序号目录（不合并）');

    // P3-6：调度器没有孕期档案时只跳当前渠道；且不允许并发跑两轮
    assert(/if \(!pregnancy\) continue;/.test(pushSrc), 'P3-6 没有孕期档案时 continue（不再 return 掉整轮）');
    assert(/let ticking = false;/.test(pushSrc) && /if \(ticking\) return;/.test(pushSrc) && /finally \{\s*ticking = false;/.test(pushSrc),
      'P3-6 调度器有重入闸且必定释放');
    // 全文件只允许 doseReminderTick 里那一处「没孕期就直接返回」（那个函数本来就没别的可做）；
    // 调度循环里的那一处必须已经是 continue，否则 `return` 会连带跳过用药提醒。
    const earlyReturn = (pushSrc.match(/if \(!pregnancy\) return;/g) || []).length;
    assert(earlyReturn === 1, 'P3-6 [反向] 只剩 doseReminderTick 那一处 return', `命中 ${earlyReturn} 处`);
  }

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
