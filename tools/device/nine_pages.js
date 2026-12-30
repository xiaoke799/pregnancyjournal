/**
 * 真机页面目验（NAS 上的装机实例，不是本地 dev 服务）
 *
 * 【九页 + 扩展五页 = 路由表里的全部 14 页】
 * 2026-12-08 之前的十几轮报告都只写「九页面 9/9」——那只是底部导航那九个。
 * frontend/src/router/index.ts 里另有 5 个页面（运动指南 / 本周变化 / 用药·补充 /
 * 宫缩计时 / 胎动计数）从没被真机目验过。本文件现在一次跑全 14 页，
 * 并由 verify_device_audit 守着「路由表加了页面，这里必须同步加」，不许再靠手抄清单。
 *
 * 【为什么要有这个文件】
 * 之前每轮巡检的「九页面目验」都写在报告里当 Not run，理由是「网点会话失效 / 桥是临时的」。
 * 真正的问题不是没手段，而是手段只活在某一轮的临时脚本里 —— 下一轮的人（或 AI）重建一次，
 * 判据就跟着漂一次。这个文件把「哪些页、每页看什么、真数据从哪来」定死，一轮一条命令。
 *
 * 【和本地套件的分工】
 * tools/verify/shot_all_pages_fuzz.js 管「15 个页面点不崩」（本地产物 + 造的数据）；
 * 它证明不了「装到 NAS 上、接真库、还是这九页」—— 那是这里的事。
 *
 * 【前提】
 * 网关会话会拦直连（整站返 200 + 13 字节 `invalid token`），所以在 NAS 上起一个转发器，
 * 把 X-Trim-* 头补上转发到 app.sock（见 docs/device-audit 里的 pjbridge 说明）：
 *   python3 /vol1/1000/pjbridge21.py   # 监听 0.0.0.0:7799
 * 本工具只连这个转发器，不碰账号密码。
 *
 * 用法：
 *   node tools/device/nine_pages.js [--shots=<目录>] [--base=http://192.168.1.x:7799/]
 * 退出码：0 全过 / 1 有失败 / 2 前置不满足（接口取不到真数据就别硬判，直接说）
 */
const path = require('path');
const fs = require('fs');
const http = require('http');

const { openSession } = require('../verify/_edge_dom');

const ARG = process.argv.slice(2);
const BASE = (ARG.find((a) => a.startsWith('--base=')) || '').slice('--base='.length)
  || process.env.PJ_BASE;
// 站点地址从来不写死：真机目验桥跑在 NAS 上，写死在源码里既暴露内网地址、换台机器又直接跑不通。
// 例外是 --selftest：那条路径只在本机验判据、不联网，因此不要求站点地址（否则护栏套件会假红）。
if (!BASE && !ARG.includes('--selftest')) {
  console.error('缺少站点地址：传 --base=http://<NAS>:7799/ 或设 PJ_BASE（页面目验桥，见 round_check.sh 的 BRIDGE 段）');
  process.exit(2);
}
const SHOTS = (ARG.find((a) => a.startsWith('--shots=')) || '').slice('--shots='.length) || '';

const ERR_MARKS = [
  '加载失败', '请求失败', '出错了', '页面出错了',
  'Cannot read', 'Network Error', 'Not Found', 'HTTP 404',
];

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { timeout: 15000 }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { buf += d; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`HTTP ${res.statusCode} ${url}`));
        try { resolve(JSON.parse(buf)); } catch (e) { reject(new Error(`非 JSON：${buf.slice(0, 80)}`)); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => req.destroy(new Error('超时')));
  });
}

/** 「2027-06-08」的两种中文写法都算数 —— 页面换格式不该判成数据缺失 */
function dateVariants(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  if (!m) return [iso];
  return [iso, `${m[1]}年${Number(m[2])}月${Number(m[3])}日`, `${m[1]}年${m[2]}月${m[3]}日`];
}

/** 列表字段的三种形状（裸数组 / items / list）都认，免得接口换风格就静默归零 */
function asList(d) {
  if (Array.isArray(d)) return d;
  return (d && (d.items || d.list || d.photos || d.diaries || d.records || d.checkups)) || [];
}

/**
 * anyOf 语义：**任一写法命中即算有**（列表为空＝本页没有「真数据」要求，直接算过）。
 * 早先版本把「2027-06-08 / 2027年6月8日 / 2027年06月08日」当成必须全中，
 * 页面明明是对的也被判成缺数据 —— 这是本轮实测踩到的坑，必须有断言守着。
 */
function anyOfHit(text, list) {
  if (!list || !list.length) return true;
  return list.some((d) => (d instanceof RegExp ? d.test(text) : text.includes(d)));
}

/** 孕周 → 阶段文案（运动指南按这个分栏）。边界值单独自测，免得悄悄错一档。 */
function phaseOf(weeks) {
  return weeks > 0 ? (weeks <= 13 ? '早期' : (weeks <= 27 ? '中期' : '晚期')) : '';
}

// ---------------------------------------------------------------------------
// 自测：不联网，只验「判据本身」没写错（真机检查的正确性全押在这几条上）
// ---------------------------------------------------------------------------
if (process.argv.includes('--selftest')) {
  let fails = 0;
  const ok = (name, cond) => {
    console.log(`${cond ? '✅' : '❌'} ${name}`);
    if (!cond) fails++;
  };

  const v = dateVariants('2027-06-08');
  ok('日期三种写法齐全', v.length === 3 && v[0] === '2027-06-08' && v[1] === '2027年6月8日' && v[2] === '2027年06月08日');
  ok('非标准日期原样返回（不编造写法）', JSON.stringify(dateVariants('2027-06')) === JSON.stringify(['2027-06']));

  ok('中文写法命中即算有', anyOfHit('预产期 2027年6月8日', v));
  ok('ISO 写法命中即算有', anyOfHit('2027-06-08 预产期', v));
  ok('一条都不中才算缺', !anyOfHit('这个月还没记', v));
  ok('空要求恒过（本页不要求真数据）', anyOfHit('随便什么', []));
  ok('正则写法可用', anyOfHit('已完成 6/64', [/\d+\s*\/\s*\d+/]));

  ok('裸数组 / items / list / null 都归一成列表',
    asList([1, 2]).length === 2 && asList({ items: [1] }).length === 1
    && asList({ list: [1, 2, 3] }).length === 3 && asList(null).length === 0);

  // 边界值：运动指南按孕周换文案，错一档就会把「孕中期」判成缺数据（或反过来放过错误页）
  ok('孕周→阶段：13 早期 / 14 中期 / 27 中期 / 28 晚期 / 0 无',
    phaseOf(13) === '早期' && phaseOf(14) === '中期'
    && phaseOf(27) === '中期' && phaseOf(28) === '晚期' && phaseOf(0) === '');

  console.log(fails ? `\n结果：${fails} 项失败` : '\n结果：9 项全部通过');
  process.exit(fails ? 1 : 0);
}

(async () => {
  // ---- 1. 先从真接口拿「这一刻的真值」，页面必须对得上 ----
  let active;
  try {
    const r = await getJson(BASE + 'api/v1/pregnancies/active');
    active = (r && r.data && (r.data.pregnancy || r.data)) || null;
    if (!active || !active.id) throw new Error('没拿到活动档案');
  } catch (e) {
    console.log(`⛔ 前置不满足：${e.message}`);
    console.log('   先确认 NAS 上的转发器在跑（0.0.0.0:7799 且能转发 X-Trim-* 头）。');
    process.exit(2);
  }

  const pid = active.id;
  const dueDate = active.due_date || active.dueDate || '';
  const lmp = active.last_period_date || active.last_menstrual_period || active.lmp || '';
  // 分娩日期一旦填了，首页从「距预产期」切成「产后第 N 天」（口径如此，不是页面缺陷）。
  // 判据必须跟着阶段走，否则产后阶段目验会永远误报「首页缺预产期」。
  const deliveryDate = active.delivery_date || '';

  const [photosR, diariesR, checkupsR, recordsR, gaR, doseR] = await Promise.all([
    getJson(BASE + 'api/v1/photos').catch(() => ({})),
    // /diaries 必须带 pregnancy_id，不带会回 code:1001「pregnancy_id 为必填项」——
    // 看上去 200 但 data:null，按老写法解析会得到 0 条，于是「日记页没数据」被误判成页面缺陷。
    getJson(BASE + 'api/v1/diaries?pregnancy_id=' + pid).catch(() => ({})),
    getJson(BASE + 'api/v1/checkups?pregnancy_id=' + pid).catch(() => ({})),
    getJson(BASE + `api/v1/daily-records?pregnancy_id=${pid}`).catch(() => ({})),
    // 二级页的判据要「按孕周」——这个值从接口取，不写死 14
    getJson(BASE + 'api/v1/pregnancies/active/gestational-age').catch(() => ({})),
    getJson(BASE + `api/v1/dose-plans?pregnancy_id=${pid}`).catch(() => ({})),
  ]);

  const gaRaw = (gaR && gaR.data) || {};
  const ga = Number(gaRaw.weeks ?? gaRaw.gestational_weeks ?? gaRaw.week) || 0;
  const gaPhase = phaseOf(ga);
  const doseNames = asList(doseR && doseR.data)
    .map((d) => d && (d.name || d.drug_name))
    .filter(Boolean);

  // photos 的 data 直接是数组（不是 {items:[]}）；三种形状都兜住，免得换接口风格就静默归零
  const photos = asList(photosR.data);
  const diaries = asList(diariesR.data);
  const checkups = asList(checkupsR.data);
  const records = asList(recordsR.data);

  const firstDiary = diaries.length && (diaries[0].record_date || diaries[0].date || diaries[0].created_at || '');
  const firstDiaryDate = typeof firstDiary === 'string' ? firstDiary.slice(0, 10) : '';
  const checkusDate = checkups.length && checkups[0].checkup_date ? String(checkups[0].checkup_date).slice(0, 10) : '';

  // ---- 2. 九页：每页「关键词 + 真数据 + 不许出现的错误词」 ----
  // anyOf 是「任一写法命中即算有」——日期有 2027-06-08 / 2027年6月8日 / 2027年06月08日 三种写法，
  // 早先版本把它们当成「必须全中」，页面明明是对的也被判成缺数据（本轮实测踩过）。
  const PAGES = [
    {
      name: '首页', hash: '#/',
      keys: [deliveryDate ? '产后' : '预产期'],
      // 产后态首页的天数是「产后第 N 天 / 还有 M 天出月子」，日期只以「12-12 分娩」这种月-日写出现身，
      // 所以产后分支除了完整日期，也接受月-日 + 分娩。孕期分支不变，仍按预产期三种写法判。
      // 月-日从接口值里正则取（不直接 slice(5)：万一接口给带时分秒的串，切片会拼出废串）。
      anyOf: deliveryDate
        ? [(deliveryDate.match(/\d{4}-(\d{2}-\d{2})/) || [])[1]
            ? `${(deliveryDate.match(/\d{4}-(\d{2}-\d{2})/) || [])[1]} 分娩` : null,
          ...dateVariants(deliveryDate)].filter(Boolean)
        : (dueDate ? dateVariants(dueDate) : []),
      dataLabel: deliveryDate ? `产后（分娩 ${deliveryDate}）` : `预产期 ${dueDate || '—'}`,
    },
    {
      name: '记录', hash: '#/record',
      keys: ['体重'],
      // 记录页正文是日历，单条记录的具体日期不一定是当前显示月；要求「年+月」表头在，就是在验日历真渲染
      anyOf: [/\d{4}年\d{1,2}月/],
      dataLabel: `日常记录 ${records.length} 条 / 日历`,
    },
    {
      name: '统计', hash: '#/stats',
      keys: ['统计'],
      // 「近 30 天暂无记录」也是合法状态（库里记录都落在窗口外时），
      // 所以这里要的是「图表画出来了 或 明确说了没数据」，不是必须有 canvas。
      anyOf: [/暂无记录/, /孕周/, /体重|宫高|血压/],
      dataLabel: '图表或空态文案',
    },
    {
      name: '日记', hash: '#/diary',
      keys: ['日记'],
      anyOf: firstDiaryDate ? dateVariants(firstDiaryDate) : [],
      dataLabel: firstDiaryDate ? `日记 ${firstDiaryDate}` : '无日记',
    },
    {
      name: '相册', hash: '#/album',
      keys: ['相册'],
      anyOf: [],
      media: photos.length,   // 每个格子至少一张图/视频，数不对说明列表没渲染全
      dataLabel: `照片 ${photos.length} 项`,
    },
    {
      name: '产检', hash: '#/checkup-schedule',
      keys: ['产检'],
      // 页面上第一条是「项目模板名 + 登记日期」，和库里 checkup_type 不一定同名；
      // 用「已完成/共几项」的进度 + 首条登记日期的两种写法判定，比抠名称稳。
      anyOf: [
        /已完成产检/,
        checkusDate ? checkusDate.replace(/-/g, '/') : '',
        ...(checkusDate ? dateVariants(checkusDate) : []),
      ].filter(Boolean),
      dataLabel: `产检 ${checkups.length} 条 / 首条 ${checkusDate || '—'}`,
    },
    {
      name: '饮食', hash: '#/diet',
      keys: ['能不能吃'],
      anyOf: [], dataLabel: '食物安全检索框',
    },
    {
      name: '清单', hash: '#/checklist',
      keys: ['清单'],
      anyOf: [/\d+\s*\/\s*\d+/], dataLabel: '完成进度 x/y',
    },
    {
      name: '设置', hash: '#/settings',
      keys: ['设置'],
      anyOf: dueDate ? dateVariants(dueDate) : [],
      dataLabel: `预产期 ${dueDate || '—'}`,
    },
    {
      name: '组网与 Web 访问', hash: '#/settings/network',
      keys: ['组网与 Web 访问'],
      // 二级页由设置主页入口进入：管理员看到 Web 访问卡，普通成员至少看到手机客户端/数据对账
      anyOf: [/Web 访问/, /手机客户端/],
      dataLabel: '设置二级页',
    },
  ];

  // ---- 二级/全屏页（2026-12-08 补）：路由表里还有 5 页，此前从没被目验过 ----
  // 起因：报告连写十几轮「九页面 9/9」，而 frontend/src/router/index.ts 里实际有 14 个页面。
  // 「九页」只是底部导航栏那九个 —— 运动指南、本周变化、用药/补充、宫缩计时、胎动计数
  // 这 5 页一直没进任何真机检查。判据同样从真接口取真值（孕周、用药方案），不写死。
  const EXTRA_PAGES = [
    {
      name: '运动指南', hash: '#/exercise-guide',
      keys: ['孕期运动指南'],
      // 文案按孕周分阶段（孕早期/孕中期/孕晚期），当前阶段的标题必须和库里孕周一致
      anyOf: ga ? ['孕' + gaPhase] : [],
      dataLabel: ga ? `当前阶段 孕${gaPhase}` : '无孕周数据',
    },
    {
      name: '本周变化', hash: '#/weekly-detail',
      keys: ['本周'],
      anyOf: ga ? [new RegExp('第\\s*' + ga + '\\s*周')] : [],
      dataLabel: ga ? `第 ${ga} 周` : '无孕周数据',
    },
    {
      name: '用药补充', hash: '#/dose-plan',
      keys: ['用药'],
      // 有方案就该看到药名；没有方案时页面必须给空态（两种都算过，但不能白屏）
      anyOf: doseNames.length ? doseNames : [/暂无|添加/],
      dataLabel: `方案 ${doseNames.length} 个`,
    },
    {
      name: '宫缩计时', hash: '#/contraction-timer',
      keys: ['宫缩计时'],
      // 全屏页没有底部导航；要么有「开始」，要么已在计时（有会话时按钮变成结束）
      anyOf: [/开始/, /结束/, /计时中/],
      dataLabel: '计时控件',
    },
    {
      name: '胎动计数', hash: '#/fetal-movement-counter',
      keys: ['胎动计数'],
      anyOf: [/\d+\s*胎动次数/, /开始计数/, /结束/],
      dataLabel: '计数控件',
    },
    // 月子页（2026-12-11 新增路由）：没填分娩日期时页面必须给「先记下宝宝哪天出生」的引导，
    // 填了才有产后第 N 天倒计时。两种都算过，但不能白屏 —— 所以 anyOf 覆盖这两条。
    {
      name: '月子', hash: '#/postpartum',
      keys: ['月子'],
      anyOf: [/先记下宝宝哪天出生/, /产后第\s*\d+\s*天/, /今天的恢复/],
      dataLabel: '月子首页',
    },
  ];

  // 页面里取一段结构化事实：正文、疑似报错组件、媒体瓦片数
  const PROBE = `(() => {
    const t = (document.body.innerText || '').replace(/\\s+/g, ' ');
    const err = (document.querySelector('.app-error-title') || {}).textContent || '';
    const media = document.querySelectorAll('img, .n-image, video, canvas').length;
    return { text: t.slice(0, 6000), len: t.length, err: err.trim(), media };
  })()`;

  let s;
  try {
    s = await openSession({ width: 420, height: 900, settleMs: 2500 });
  } catch (e) {
    console.log(`⛔ 起不了无头浏览器：${e.message}`);
    process.exit(2);
  }

  if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

  let pass = 0, fail = 0;
  const rows = [];
  const groups = [
    { label: '九页（底部导航）', list: PAGES },
    { label: '扩展五页（二级/全屏）', list: EXTRA_PAGES },
  ];
  let shotIndex = 0;
  for (const g of groups) {
    let gp = 0, gf = 0;
    for (const pg of g.list) {
    const url = BASE + pg.hash;
    try {
      const dom = await s.probe(url, PROBE, { waitForTimeoutMs: 20000 });
      const text = (dom && dom.text) || '';
      const errs = ERR_MARKS.filter((m) => text.includes(m)).concat(text.length && dom.err ? [dom.err] : []);
      const missKeys = pg.keys.filter((k) => !text.includes(k));
      const missData = anyOfHit(text, pg.anyOf) ? [] : [String((pg.anyOf || [])[0])];
      const mediaOk = typeof pg.media === 'number' ? dom.media >= pg.media : true;
      const ok = !errs.length && !missKeys.length && !missData.length && text.length > 40 && mediaOk;

      if (ok) { pass++; gp++; } else { fail++; gf++; }
      rows.push(`${ok ? '✅' : '🔴'} ${pg.name.padEnd(4, '　')} ${pg.hash.padEnd(24)} 文本=${String(text.length).padStart(5)} 媒体=${String(dom.media).padStart(2)} 关键词=${missKeys.length ? '缺' + missKeys.join('/') : '齐'} 真数据=${missData.length ? '缺' : '有'}（${pg.dataLabel}） 异常词=${errs.join('/') || '无'}`);
      if (!ok && !mediaOk) rows.push(`        媒体瓦片 ${dom.media} < 期望 ${pg.media}`);
      if (!ok && dom && dom.err) rows.push(`        报错组件内容：${dom.err}`);
    } catch (e) {
      fail++; gf++;
      rows.push(`🔴 ${pg.name} ${pg.hash} 渲染失败：${e.message}`);
    }
    }
    rows.push(`—— ${g.label}：${gp}/${g.list.length} 通过`);
  }

  // 截图：目验的「眼」这一半，失败也照截（现场比结论有用）
  if (SHOTS) {
    for (const g of groups) {
      for (const pg of g.list) {
        shotIndex++;
        const file = path.join(SHOTS, String(shotIndex).padStart(2, '0') + '-' + pg.name + '.png');
        try {
          const shot = await s.capture(BASE + pg.hash, file, { waitForTimeoutMs: 20000 });
          rows.push(`     📷 ${path.basename(file)} ${shot.width}×${shot.height} ${shot.size} B`);
        } catch (e) {
          rows.push(`     📷 ${pg.name} 截图失败：${e.message}`);
        }
      }
    }
  }

  await s.close();

  console.log(`真机页面目验 @ ${BASE}`);
  console.log(`档案 ${pid} / 预产期 ${dueDate} / 末次月经 ${lmp} / 孕 ${ga} 周 / 照片 ${photos.length} / 日记 ${diaries.length} / 产检 ${checkups.length} / 用药方案 ${doseNames.length}`);
  rows.forEach((r) => console.log(r));
  const total = PAGES.length + EXTRA_PAGES.length;
  console.log(`\n合计：${pass} / ${total} 通过 · ${fail} 失败（九页 ${PAGES.length} + 扩展 ${EXTRA_PAGES.length}）`);
  process.exit(fail ? 1 : 0);
})();
