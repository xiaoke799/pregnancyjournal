// 食材安全库数据口径（饮食页「能不能吃」卡片 + 食材搜索）—— 2026-12-22（P3-63）
//
// 数据源：app/server/node/data/food_safety_v3.json（13 个分类 / 1128 条）。
// 它直接驱动三处：
//   ① 饮食页「能不能吃」—— FoodSafetyCard.vue 取 safety_by_stage[当前阶段] 显示「可以吃 / 适量吃 / 不建议 / 少吃」；
//   ② GET /diet/food-safety 与 /diet/food-safety/search 食材搜索（含 aliases 口语别名）；
//   ③ routes/diet.js 的 loadAvoidIngredients() 按 safety === 'avoid' 过滤推荐食谱（「推荐出去的菜孕妇都能吃」）。
// 此前这份数据没有任何数据口径套件（checkup_schedule.json / fetal_development.json / default_checklist_*.json 都有）：
// 改坏一条、元数据少定义一个等级、重名一条、计数漂移，都不会有任何东西变红。
//
// 本套守六件事：
//   S 结构：文件存在且纯 LF、合法 JSON、13 个分类、每类有 name/icon/items、
//           每条目 name/safety/note/safety_by_stage 齐全、五阶段齐全、等级枚举合法、别名非空不与正名相同
//   M 元数据：safety_level_definitions 覆盖数据里实际用到的每个等级（含只在 safety_by_stage 出现的 unsafe）；
//             metadata.note 的「N 条 / M 个分类 / K 个食材带口语别名」必须与文件实际一致；disclaimer 带「遵医嘱」
//   U 自洽：全库无重名；顶层 avoid 不得在孕期三阶段（early/mid/late）写 safe；
//           顶层 safe 不得在孕期三阶段写 unsafe/avoid；顶层 limit 五阶段都得是 limit；
//           note 明确写某阶段「慎用 / 不宜 / 避免 / 禁食 / 少吃」等强警示时，该阶段不得是 safe（P3-78）；
//           别名撞另一独立条目的正名（如 梨 的别名「雪梨」），两套 safety / 五阶段分级必须一致（同物双条目不得给出两套阶段建议，P3-81）；
//           recipes.json 里不得有菜谱直接用 avoid 食材（与 loadAvoidIngredients 过滤同口径）
//   F 事实锚点：酒精（含料酒不标 safe）/ 生食（含三文鱼须煮熟）/ 高汞鱼 / 咖啡因 200mg / 巴氏奶与蓝纹奶酪 / 活血类药食同源 / 木瓜山楂桂圆薏米 early=unsafe / 猪肝限量口径（每周 1~2 次、每次 20~50g，P3-79）/ 别名撞正名同物一致（雪梨·鸭梨 early caution、凤梨·蚬子·珍珠奶茶 五阶段 caution、料酒 别名无「黄酒」，P3-81）
//   C 读取端耦合：diet.js 仍读该文件、avoid 过滤仍按 safety === 'avoid'、映射表 avoid→unsafe 分支、
//                 /diet/food-safety 与 /search 路由、export.js 内置清单、build.ps1 静态数据清单、FoodSafetyCard 处理 unsafe
//   R 反例：坏条目 / 坏元数据 / 重名 / 缺阶段 / 非法等级 / 锚点被改 / 计数漂移 / 顶层 safe 写 unsafe —— 每条都必须判红
//   D 卡片文案口径（P3-99）：FoodSafetyCard.vue 的 stageAdvice / eatingTips / safetyVerdict 不得按阶段编造功效、
//             自造食用频率或后果；avoid 等级必须独立处理（不得落进 limit 分支）、缺阶段键回退 unknown（不得默认 caution）；
//             阶段标签与产科分期 / 饮食页 currentStage 一致；展开区带免责声明；并配反例
const path = require('path');
const fs = require('fs');

const ENV = require('./_env');
const REPO = ENV.REPO;
const APP = path.join(REPO, 'app', 'server', 'node');
const DATA = path.join(APP, 'data', 'food_safety_v3.json');
const RECIPES = path.join(APP, 'data', 'recipes.json');
const DIET = path.join(APP, 'routes', 'diet.js');
const EXPORT_JS = path.join(APP, 'routes', 'export.js');
const CARD = path.join(REPO, 'frontend', 'src', 'components', 'FoodSafetyCard.vue');
const BUILD_PS1 = path.join(REPO, 'build.ps1');

let PASS = 0;
let FAIL = 0;

function ok(name, cond, detail) {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else { FAIL++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const STAGES = ['preparing', 'early', 'mid', 'late', 'nursing'];
const PREG_STAGES = ['early', 'mid', 'late'];
const BASE_LEVELS = ['safe', 'caution', 'avoid', 'limit'];
const STAGE_LEVELS = ['safe', 'caution', 'avoid', 'limit', 'unsafe'];
// P3-78：note 文字里出现某阶段词、且其后 12 字内带强警示词 ⇒ 该阶段不得是 safe（温和建议如「适量」不算）
const NOTE_STAGE_RE = [['early', /孕早期|早孕期/], ['mid', /孕中期/], ['late', /孕晚期|孕后期/], ['preparing', /备孕/], ['nursing', /哺乳期|哺乳|产后/]];
const NOTE_WARN_RE = /慎用|慎食|慎吃|不宜|避免|禁食|忌食|禁吃|忌吃|不可食用|不建议|少吃|少食/;

function flatten(d) {
  const out = [];
  for (const c of ((d && d.categories) || [])) {
    for (const it of ((c && c.items) || [])) out.push({ cat: c && c.name, it });
  }
  return out;
}

// ===== 审计函数（纯函数，反例直接喂坏数据，不走真实文件）=====
function auditStructure(d) {
  const errs = [];
  if (!d || typeof d !== 'object') return ['顶层不是对象'];
  if (!Array.isArray(d.categories)) return ['categories 不是数组'];
  if (d.categories.length !== 13) errs.push('分类数 ' + d.categories.length + ' ≠ 13');
  const catSeen = new Set();
  for (const c of d.categories) {
    if (!c || typeof c !== 'object') { errs.push('分类不是对象'); continue; }
    if (typeof c.name !== 'string' || !c.name.trim()) errs.push('分类缺 name');
    else if (catSeen.has(c.name)) errs.push('分类重名: ' + c.name);
    else catSeen.add(c.name);
    if (typeof c.icon !== 'string' || !c.icon.trim()) errs.push((c.name || '?') + ' 缺 icon');
    if (!Array.isArray(c.items) || !c.items.length) { errs.push((c.name || '?') + ' 的 items 为空'); continue; }
    for (const it of c.items) {
      const tag = (c.name || '?') + '/' + ((it && it.name) || '?');
      if (!it || typeof it !== 'object') { errs.push(tag + ' 条目不是对象'); continue; }
      if (typeof it.name !== 'string' || !it.name.trim()) { errs.push(tag + ' 缺 name'); continue; }
      if (!BASE_LEVELS.includes(it.safety)) errs.push(tag + ' safety 非法: ' + it.safety);
      if (typeof it.note !== 'string' || !it.note.trim()) errs.push(tag + ' note 为空');
      const sbs = it.safety_by_stage;
      if (!sbs || typeof sbs !== 'object' || Array.isArray(sbs)) { errs.push(tag + ' 缺 safety_by_stage'); continue; }
      for (const s of STAGES) {
        if (!(s in sbs)) errs.push(tag + ' safety_by_stage 缺阶段 ' + s);
        else if (!STAGE_LEVELS.includes(sbs[s])) errs.push(tag + ' 阶段 ' + s + ' 等级非法: ' + sbs[s]);
      }
      for (const k of Object.keys(sbs)) if (!STAGES.includes(k)) errs.push(tag + ' safety_by_stage 多出未知阶段 ' + k);
      if (it.aliases !== undefined) {
        if (!Array.isArray(it.aliases)) errs.push(tag + ' aliases 不是数组');
        else for (const a of it.aliases) {
          if (typeof a !== 'string' || !a.trim()) errs.push(tag + ' aliases 含空值');
          else if (a === it.name) errs.push(tag + ' 别名与正名相同: ' + a);
        }
      }
    }
  }
  return errs;
}

function auditMeta(d) {
  const errs = [];
  const m = (d && d.metadata) || {};
  const defs = m.safety_level_definitions;
  if (!defs || typeof defs !== 'object') return ['metadata.safety_level_definitions 缺失'];
  for (const lv of BASE_LEVELS) {
    if (typeof defs[lv] !== 'string' || !defs[lv].trim()) errs.push('safety_level_definitions 缺 ' + lv + ' 定义');
  }
  const used = new Set();
  for (const { it } of flatten(d)) {
    for (const s of STAGES) {
      const v = it && it.safety_by_stage && it.safety_by_stage[s];
      if (v) used.add(v);
    }
  }
  for (const lv of used) {
    if (typeof defs[lv] !== 'string' || !defs[lv].trim()) errs.push('数据实际用到等级「' + lv + '」但 safety_level_definitions 未定义');
  }
  if (typeof m.version !== 'string' || !m.version.trim()) errs.push('metadata.version 为空');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(m.last_updated || ''))) errs.push('metadata.last_updated 不是 YYYY-MM-DD: ' + m.last_updated);
  if (!/遵医嘱/.test(String(m.disclaimer || ''))) errs.push('metadata.disclaimer 缺「遵医嘱」口径');
  const note = String(m.note || '');
  const items = flatten(d);
  const aliasN = items.filter(({ it }) => it && Array.isArray(it.aliases) && it.aliases.length).length;
  const nItems = /共\s*(\d+)\s*条/.exec(note);
  if (!nItems) errs.push('metadata.note 缺「共 N 条」');
  else if (Number(nItems[1]) !== items.length) errs.push('metadata.note 写共 ' + nItems[1] + ' 条，实际 ' + items.length + ' 条');
  const nCat = /(\d+)\s*个分类/.exec(note);
  if (!nCat) errs.push('metadata.note 缺「N 个分类」');
  else if (Number(nCat[1]) !== (d.categories || []).length) errs.push('metadata.note 写 ' + nCat[1] + ' 个分类，实际 ' + (d.categories || []).length + ' 个');
  const nAlias = /(\d+)\s*个食材带口语别名/.exec(note);
  if (!nAlias) errs.push('metadata.note 缺「N 个食材带口语别名」');
  else if (Number(nAlias[1]) !== aliasN) errs.push('metadata.note 写 ' + nAlias[1] + ' 个食材带口语别名，实际 ' + aliasN + ' 个');
  return errs;
}

function auditConsistency(d) {
  const errs = [];
  const seen = new Map();
  const byName = new Map();
  for (const { it } of flatten(d)) if (it && it.name && !byName.has(it.name)) byName.set(it.name, it);
  for (const { cat, it } of flatten(d)) {
    if (!it || !it.name) continue;
    if (seen.has(it.name)) errs.push('重名: 「' + it.name + '」在 ' + seen.get(it.name) + ' 与 ' + cat + ' 各有一条');
    else seen.set(it.name, cat);
    const s = it.safety_by_stage || {};
    if (it.safety === 'avoid') {
      for (const k of PREG_STAGES) if (s[k] === 'safe') errs.push(it.name + ' 顶层 avoid 但 ' + k + ' 写 safe');
    }
    if (it.safety === 'safe') {
      for (const k of PREG_STAGES) if (s[k] === 'unsafe' || s[k] === 'avoid') errs.push(it.name + ' 顶层 safe 但 ' + k + ' 写 ' + s[k]);
    }
    if (it.safety === 'limit') {
      for (const k of STAGES) if (s[k] !== 'limit') errs.push(it.name + ' 顶层 limit 但 ' + k + ' 写 ' + s[k]);
    }
    // P3-78：note 里的阶段强警示不得与 safe 并存（马齿苋「孕早期慎用」/ 辣椒叶「孕晚期应避免辛辣刺激」）
    const note = String(it.note || '');
    for (const [st, re] of NOTE_STAGE_RE) {
      const m = re.exec(note);
      if (!m) continue;
      const win = note.slice(m.index, m.index + 12);
      if (NOTE_WARN_RE.test(win) && s[st] === 'safe') errs.push(it.name + ' 的 note 写「' + win + '」但 ' + st + ' 写 safe');
    }
    // P3-81：别名撞另一独立条目的正名（梨 的别名「雪梨」/ 菠萝 的别名「凤梨」/ 料酒 的别名「黄酒」……）
    //   搜这个词时两条都会冒出来（正名 100 分 + 别名 90 分）—— 同一种食材不许给出两套分级：
    //   safety 与五阶段必须逐项一致；做不到一致（如 料酒 caution vs 黄酒 avoid）就不能挂这个别名。
    if (Array.isArray(it.aliases)) {
      for (const a of it.aliases) {
        const other = byName.get(a);
        if (!other || other === it) continue;
        const os = other.safety_by_stage || {};
        const diff = [];
        if (other.safety !== it.safety) diff.push('顶层 ' + it.safety + '≠' + other.safety);
        for (const k of STAGES) if ((s[k] || '') !== (os[k] || '')) diff.push(k + ' ' + (s[k] || '∅') + '≠' + (os[k] || '∅'));
        if (diff.length) errs.push('「' + it.name + '」的别名「' + a + '」是另一独立条目，两套分级不一致（' + diff.join('，') + '）');
      }
    }
  }
  return errs;
}

// 事实锚点：孕期饮食安全的硬口径（保守、有出处）。出处见 docs/open-findings.md 的 P3-63 行。
function auditFacts(d) {
  const errs = [];
  const by = new Map();
  for (const { it } of flatten(d)) if (it && it.name && !by.has(it.name)) by.set(it.name, it);
  const need = (n, cond, why) => {
    const it = by.get(n);
    if (!it) { errs.push('缺锚点「' + n + '」：' + why); return; }
    if (!cond(it)) {
      const s = it.safety_by_stage || {};
      errs.push('「' + n + '」' + why + '（当前 safety=' + it.safety + '，阶段=' + STAGES.map((k) => s[k]).join('/') + '）');
    }
  };
  const pregAre = (it, lv) => PREG_STAGES.every((k) => (it.safety_by_stage || {})[k] === lv);
  const pregNursingAre = (it, lv) => ['early', 'mid', 'late', 'nursing'].every((k) => (it.safety_by_stage || {})[k] === lv);

  // ① 酒精：孕期禁酒、哺乳期也应避免 —— 白酒 / 啤酒 / 红酒 / 黄酒 / 鸡尾酒 孕期三阶段 + 哺乳期必须 unsafe
  //   （备孕期 preparing 数据给的是 caution，不强制 unsafe；但顶层必须 avoid）
  for (const n of ['白酒', '啤酒', '红酒', '黄酒', '鸡尾酒']) {
    need(n, (it) => it.safety === 'avoid' && pregNursingAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 / 哺乳期均为 unsafe（酒精致畸，孕期及哺乳期严禁）');
  }
  for (const n of ['米酒', '酒酿']) {
    need(n, (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe（含酒精）');
  }
  // ② 生食：李斯特菌 / 沙门氏菌 / 寄生虫
  for (const n of ['生鱼片', '刺身', '生鸡蛋', '生牛奶']) {
    need(n, (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe（生食 / 未灭菌）');
  }
  need('温泉蛋', (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe（蛋黄半生）');
  need('溏心蛋', (it) => it.safety !== 'safe' && /全熟/.test(String(it.note || '')), '不得标 safe 且提示须写明「全熟」');
  // ②-补 烹饪用酒与鱼类的「必须做熟」口径（P3-76）：
  //   料酒是含酒精调味品（约 10%~15%），酒精加热不会完全挥发（USDA 营养素保留表：炖煮 15 分钟仍留约 40%、
  //   1 小时约 25%、2.5 小时仍约 5%），而孕期禁酒、无安全剂量 ⇒ 不得标 safe，须 caution + 写明不会完全挥发；
  //   三文鱼等低汞鱼是孕期推荐蛋白来源，但必须彻底煮熟（FDA / Mayo Clinic：不吃生鱼片、刺身、未熟海鲜）⇒
  //   safe 的 note 必须写明务必彻底煮熟、不吃生食。
  need('料酒', (it) => it.safety === 'caution' && /不会完全挥发/.test(String(it.note || '')), '必须 caution 且提示写明酒精不会完全挥发');
  need('三文鱼', (it) => it.safety === 'safe' && /彻底煮熟/.test(String(it.note || '')), '必须 safe（熟食）且提示写明务必彻底煮熟、不吃生鱼片或刺身');
  // ③ 高汞鱼：鲨鱼 / 方头鱼 / 剑鱼 / 马林鱼 avoid；金枪鱼 limit（不得 safe）
  for (const n of ['鲨鱼', '方头鱼', '剑鱼', '马林鱼']) {
    need(n, (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe（汞含量高）');
  }
  need('金枪鱼', (it) => it.safety === 'limit' && /汞/.test(String(it.note || '')), '必须 limit（不得 safe）且提示写明汞');
  // ④ 咖啡因：孕期每日咖啡因 ≤200mg
  need('咖啡', (it) => it.safety === 'caution' && /200\s*mg/i.test(String(it.note || '')), '必须 caution 且提示写明每日咖啡因 200mg 上限');
  need('浓咖啡', (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe');
  // ⑤ 奶与奶酪：巴氏奶 safe；蓝纹奶酪（霉菌成熟软奶酪）avoid
  need('巴氏奶', (it) => it.safety === 'safe', '巴氏杀菌奶应 safe');
  need('蓝纹奶酪', (it) => it.safety === 'avoid' && pregAre(it, 'unsafe'), '必须 avoid 且孕期三阶段 unsafe（软质霉菌奶酪李斯特菌风险）');
  // ⑥ 活血 / 泻下 / 有明确孕期禁忌的药食同源：必须 avoid
  for (const n of ['藏红花', '益母草', '红花', '三七', '丹参', '番泻叶', '决明子', '阿胶', '人参', '当归', '鹿茸', '冰片', '麝香', '何首乌', '大黄', '桃仁', '白果']) {
    need(n, (it) => it.safety === 'avoid', '必须 avoid（孕期不建议自行服用，见备注）');
  }
  // ⑦ 四项传统「滑胎」说法食材已被数据列为 avoid，孕早期必须 unsafe
  for (const n of ['木瓜', '山楂', '桂圆', '薏米']) {
    need(n, (it) => it.safety === 'avoid' && (it.safety_by_stage || {}).early === 'unsafe', '必须 avoid 且 early 为 unsafe');
  }
  // ⑧ note 文字与阶段分级自洽（P3-78）：马齿苋 note 写「孕早期慎用」⇒ early 必须 caution；
  //   辣椒叶 note 写「孕晚期应避免辛辣刺激」⇒ late 必须 caution（此前两处 note 与阶段相反，阶段写的是 safe）
  need('马齿苋', (it) => it.safety === 'caution' && (it.safety_by_stage || {}).early === 'caution', 'note 写「孕早期慎用」⇒ early 必须 caution（不得 safe）');
  need('辣椒叶', (it) => (it.safety_by_stage || {}).late === 'caution', 'note 写「孕晚期应避免辛辣刺激」⇒ late 必须 caution（不得 safe）');
  // ⑨ 猪肝限量口径（P3-79）：维生素A 极高（约 50g 猪肝即接近成人维生素A 可耐受最高摄入量 3000μg RAE/天），
  //   《中国居民膳食指南（2022）》孕期：每周 1~2 次动物血或肝脏、每次 20~50g ⇒ note 必须与食谱 recipe_004 同口径，
  //   不得再写「每周不超过50g」这种与「每周 1~2 次、每次 20~50g」打架的旧文案（recipes.json 那边有对偶锚点）
  need('猪肝', (it) => it.safety === 'limit' && /每周\s*1\s*[~～\-–—]\s*2\s*次/.test(String(it.note || '')) &&
    /20\s*[~～\-–—]\s*50\s*g/.test(String(it.note || '')) && !/每周不超过\s*50\s*g/.test(String(it.note || '')),
    '必须 limit 且 note 写「每周 1~2 次、每次 20~50g」限量口径（与 recipes.json 菠菜猪肝汤一致）');
  // ⑩ 别名撞正名 · 同物双条目分级一致（P3-81）：同一种食材的「正名条目」与「别名条目」不得给出两套阶段建议 ——
  //   统一取两者中更严的一档（只收紧、不放松）：梨 early caution ⇒ 雪梨 / 鸭梨 early 也 caution；
  //   菠萝 五阶段 caution ⇒ 凤梨 五阶段 caution；蛤蜊 ⇒ 蚬子；奶茶 ⇒ 珍珠奶茶 同理。
  //   料酒 的别名「黄酒」必须去掉：黄酒是独立 avoid 条目（孕期三阶段 + 哺乳期 unsafe），
  //   挂成料酒别名会让搜「黄酒」同时出现「适量吃」的料酒卡片（score 90），与黄酒自身「不建议」相反。
  need('雪梨', (it) => (it.safety_by_stage || {}).early === 'caution', '别名撞正名：与「梨」保持一致，early 必须 caution');
  need('鸭梨', (it) => (it.safety_by_stage || {}).early === 'caution', '别名撞正名：与「梨」保持一致，early 必须 caution');
  for (const n of ['凤梨', '蚬子', '珍珠奶茶']) {
    need(n, (it) => STAGES.every((k) => (it.safety_by_stage || {})[k] === 'caution'), '别名撞正名：与主条目保持一致，五阶段必须都是 caution');
  }
  need('料酒', (it) => Array.isArray(it.aliases) && it.aliases.includes('烹饪酒') && !it.aliases.includes('黄酒'),
    '别名不得含「黄酒」（黄酒是独立 avoid 条目，分级无法与料酒一致）');
  return errs;
}

// ===== S. 真实数据文件 ====
console.log('=== S. 真实数据文件结构 ===');
ok('data/food_safety_v3.json 存在', fs.existsSync(DATA), DATA);
const raw = fs.existsSync(DATA) ? fs.readFileSync(DATA, 'utf8') : '';
ok('数据文件纯 LF（无 CRLF、以 LF 结尾）', raw.length > 0 && !/\r\n/.test(raw) && raw.endsWith('\n'),
  'CRLF 数=' + (raw.match(/\r\n/g) || []).length + '，末字符=' + JSON.stringify(raw.slice(-1)));
let real = { data: null, parseErr: '' };
try { real.data = JSON.parse(raw); } catch (e) { real.parseErr = e.message; }
ok('是合法 JSON', !!real.data && !real.parseErr, real.parseErr);

const sErrs = real.data ? auditStructure(real.data) : ['无数据'];
ok('S 结构全部合规（13 分类 / 条目字段齐全 / 五阶段齐全 / 等级枚举合法 / 别名合法）', sErrs.length === 0, sErrs.slice(0, 5).join(' | '));

(function () {
  const items = flatten(real.data).map((x) => x.it);
  const cnt = { safe: 0, caution: 0, avoid: 0, limit: 0 };
  let alias = 0, unsafeCells = 0;
  for (const it of items) {
    if (cnt[it.safety] !== undefined) cnt[it.safety]++;
    if (Array.isArray(it.aliases) && it.aliases.length) alias++;
    for (const k of STAGES) if ((it.safety_by_stage || {})[k] === 'unsafe') unsafeCells++;
  }
  ok('总条数 1128 / 13 个分类（哨兵：去重「罐头肉」后的数量）', items.length === 1128 && real.data.categories.length === 13,
    items.length + ' 条 / ' + real.data.categories.length + ' 分类');
  ok('等级分布哨兵：safe 682 / caution 240 / avoid 80 / limit 126',
    cnt.safe === 682 && cnt.caution === 240 && cnt.avoid === 80 && cnt.limit === 126, JSON.stringify(cnt));
  ok('带口语别名的食材 119 个（与 metadata.note 一致）', alias === 119, String(alias));
  ok('safety_by_stage 里 unsafe 单元格 206 个（阶段分级是数据里真正在用的等级）', unsafeCells === 206, String(unsafeCells));
  const canned = [];
  for (const c of real.data.categories) for (const it of c.items) if (it.name === '罐头肉') canned.push(c.name);
  ok('「罐头肉」全库只 1 条且在加工食品（肉禽类重名已去重）', canned.length === 1 && canned[0] === '加工食品', canned.join(','));
})();

// ===== M. 元数据口径 ====
console.log('=== M. 元数据口径 ===');
const mErrs = real.data ? auditMeta(real.data) : ['无数据'];
ok('M 元数据全部合规（等级定义覆盖实际用到的等级 / note 计数与实际一致 / version / 日期 / 遵医嘱）', mErrs.length === 0, mErrs.slice(0, 5).join(' | '));
(function () {
  const defs = (real.data && real.data.metadata && real.data.metadata.safety_level_definitions) || {};
  ok('safety_level_definitions 定义了 unsafe（UI 的「不建议」等级，此前只在 safety_by_stage 里在用）',
    typeof defs.unsafe === 'string' && /阶段/.test(defs.unsafe), defs.unsafe || '（缺）');
  ok('metadata.note 写「共 1128 条」且写明 119 个别名',
    /共\s*1128\s*条/.test(String((real.data || {}).metadata ? real.data.metadata.note : '')) && /119\s*个食材带口语别名/.test(String((real.data || {}).metadata ? real.data.metadata.note : '')));
})();

// ===== U. 口径自洽 + 食谱侧交叉 ====
console.log('=== U. 口径自洽 ===');
const cErrs = real.data ? auditConsistency(real.data) : ['无数据'];
ok('U 自洽全部成立（无重名 / avoid 孕期三阶段不写 safe / safe 不写 unsafe·avoid / limit 五阶段 limit / 别名撞正名分级一致）', cErrs.length === 0, cErrs.slice(0, 5).join(' | '));
(function () {
  let rj = null;
  try { rj = JSON.parse(fs.readFileSync(RECIPES, 'utf8')); } catch (e) { rj = null; }
  const recipes = Array.isArray(rj) ? rj : ((rj && rj.recipes) || []);
  const avoidSet = new Set(flatten(real.data).filter((x) => x.it.safety === 'avoid').map((x) => x.it.name));
  const hits = [];
  for (const r of recipes) for (const ing of (r.ingredients || [])) if (avoidSet.has(ing)) hits.push((r.name || '?') + ':' + ing);
  ok('recipes.json 没有菜谱直接用 avoid 食材（与 diet.js loadAvoidIngredients 过滤同口径；食谱 ' + recipes.length + ' 道）',
    recipes.length > 0 && hits.length === 0, hits.slice(0, 5).join(' | '));
})();

// ===== F. 事实锚点 ====
console.log('=== F. 事实锚点（酒精 / 生食 / 高汞鱼 / 咖啡因 / 药材 / 滑胎四项）===');
const fErrs = real.data ? auditFacts(real.data) : ['无数据'];
ok('F 事实锚点全部成立', fErrs.length === 0, fErrs.slice(0, 6).join(' | '));
(function () {
  const by = new Map();
  for (const { it } of flatten(real.data)) if (!by.has(it.name)) by.set(it.name, it);
  const it = (n) => by.get(n) || {};
  ok('正向锚点·白酒 avoid 且孕期三阶段 + 哺乳期 unsafe', it('白酒').safety === 'avoid' && ['early', 'mid', 'late', 'nursing'].every((k) => (it('白酒').safety_by_stage || {})[k] === 'unsafe'));
  ok('正向锚点·生鱼片 avoid 且孕期三阶段 unsafe', it('生鱼片').safety === 'avoid' && PREG_STAGES.every((k) => (it('生鱼片').safety_by_stage || {})[k] === 'unsafe'));
  ok('正向锚点·鲨鱼 avoid；金枪鱼 limit', it('鲨鱼').safety === 'avoid' && it('金枪鱼').safety === 'limit');
  ok('正向锚点·咖啡 caution 且提示写明 200mg', it('咖啡').safety === 'caution' && /200\s*mg/i.test(String(it('咖啡').note || '')));
  ok('正向锚点·蓝纹奶酪 avoid；巴氏奶 safe', it('蓝纹奶酪').safety === 'avoid' && it('巴氏奶').safety === 'safe');
  ok('正向锚点·料酒 caution 且提示写明不会完全挥发；三文鱼 safe 且提示写明彻底煮熟',
    it('料酒').safety === 'caution' && /不会完全挥发/.test(String(it('料酒').note || '')) &&
    it('三文鱼').safety === 'safe' && /彻底煮熟/.test(String(it('三文鱼').note || '')));
  ok('正向锚点·马齿苋 early caution（note 孕早期慎用）；辣椒叶 late caution（note 孕晚期应避免辛辣刺激）',
    (it('马齿苋').safety_by_stage || {}).early === 'caution' && (it('辣椒叶').safety_by_stage || {}).late === 'caution');
  ok('正向锚点·猪肝 limit 且 note 写「每周 1~2 次、每次 20~50g」限量口径',
    it('猪肝').safety === 'limit' && /每周\s*1\s*[~～\-–—]\s*2\s*次/.test(String(it('猪肝').note || '')) && /20\s*[~～\-–—]\s*50\s*g/.test(String(it('猪肝').note || '')));
  ok('正向锚点·别名撞正名同物一致：雪梨 / 鸭梨 early caution；凤梨 / 蚬子 / 珍珠奶茶 五阶段 caution；料酒 别名无「黄酒」有「烹饪酒」',
    (it('雪梨').safety_by_stage || {}).early === 'caution' && (it('鸭梨').safety_by_stage || {}).early === 'caution' &&
    ['凤梨', '蚬子', '珍珠奶茶'].every((n) => STAGES.every((k) => (it(n).safety_by_stage || {})[k] === 'caution')) &&
    Array.isArray(it('料酒').aliases) && it('料酒').aliases.includes('烹饪酒') && !it('料酒').aliases.includes('黄酒'));
})();

// ===== C. 读取端耦合 ====
console.log('=== C. 读取端耦合 ===');
const dietSrc = fs.existsSync(DIET) ? fs.readFileSync(DIET, 'utf8') : '';
const exportSrc = fs.existsSync(EXPORT_JS) ? fs.readFileSync(EXPORT_JS, 'utf8') : '';
const cardSrc = fs.existsSync(CARD) ? fs.readFileSync(CARD, 'utf8') : '';
const buildSrc = fs.existsSync(BUILD_PS1) ? fs.readFileSync(BUILD_PS1, 'utf8') : '';
ok('diet.js 读取 food_safety_v3.json（≥2 处：avoid 过滤 + 安全库加载）',
  (dietSrc.match(/food_safety_v3\.json/g) || []).length >= 2, '命中 ' + (dietSrc.match(/food_safety_v3\.json/g) || []).length + ' 处');
ok('diet.js 仍按 safety === avoid 构建食谱过滤集合（loadAvoidIngredients）',
  /it\.safety === 'avoid'/.test(dietSrc) && /function loadAvoidIngredients\s*\(/.test(dietSrc));
ok('diet.js 的 _convertSafetyToByStage 仍有 avoid→early unsafe 的兜底映射',
  /avoid:\s*\{\s*preparing:\s*'caution',\s*early:\s*'unsafe'/.test(dietSrc));
ok('diet.js 仍有 /diet/food-safety 与 /diet/food-safety/search 两个路由',
  dietSrc.includes("'/diet/food-safety'") && dietSrc.includes("'/diet/food-safety/search'"));
ok('export.js 内置资源清单含 food_safety_v3.json', exportSrc.includes("'food_safety_v3.json'"));
ok('build.ps1 静态数据清单仍含 food_safety_v3.json', buildSrc.includes('"food_safety_v3.json"'));
ok('FoodSafetyCard.vue 仍按 safety_by_stage[当前阶段] 取等级并处理 unsafe（≥4 处 case）',
  /safety_by_stage\?\.\[stage\]/.test(cardSrc) && (cardSrc.match(/case 'unsafe'/g) || []).length >= 4,
  'case unsafe 命中 ' + (cardSrc.match(/case 'unsafe'/g) || []).length + ' 处');

// ===== R. 反例（每条都必须判红）=====
console.log('=== R. 反例（每种坏数据都必须判红）===');
(function () {
  const clone = () => JSON.parse(JSON.stringify(real.data));
  const item = (d, name) => {
    for (const c of d.categories) for (const it of c.items) if (it.name === name) return it;
    return null;
  };
  const anyErr = (d) => auditStructure(d).length + auditMeta(d).length + auditConsistency(d).length + auditFacts(d).length;

  // 0. 干净克隆必须全绿（证明审计函数不是恒红/恒绿）
  ok('R0 干净克隆四项审计合计 0 问题（不是恒红）', anyErr(clone()) === 0);

  // 1. 白酒 safety 标回 safe（三阶段也改 safe）
  { const d = clone(); const it = item(d, '白酒'); it.safety = 'safe'; for (const k of STAGES) it.safety_by_stage[k] = 'safe';
    ok('反例·白酒由 avoid 改成 safe 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 2. 白酒 early 阶段写成 safe（顶层仍 avoid）
  { const d = clone(); item(d, '白酒').safety_by_stage.early = 'safe';
    ok('反例·avoid 项 early 写 safe 应判红', auditConsistency(d).length > 0, '审计漏报'); }

  // 3. 元数据删掉 unsafe 定义（数据里阶段值仍是 unsafe）
  { const d = clone(); delete d.metadata.safety_level_definitions.unsafe;
    ok('反例·删掉 safety_level_definitions.unsafe 应判红', auditMeta(d).length > 0, '审计漏报'); }

  // 4. 肉禽类里把重名的「罐头肉」放回去
  { const d = clone(); const meat = d.categories.find((c) => c.name === '肉禽类');
    meat.items.push({ name: '罐头肉', safety: 'caution', note: '添加剂多，新鲜肉更佳',
      safety_by_stage: { preparing: 'caution', early: 'caution', mid: 'caution', late: 'caution', nursing: 'caution' } });
    ok('反例·重名「罐头肉」放回肉禽类应判红', auditConsistency(d).length > 0, '审计漏报'); }

  // 5. 条目 safety 写成非法枚举
  { const d = clone(); item(d, '苹果').safety = 'maybe';
    ok('反例·safety 写成非法值 maybe 应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 6. 条目缺 nursing 阶段
  { const d = clone(); delete item(d, '苹果').safety_by_stage.nursing;
    ok('反例·safety_by_stage 缺 nursing 阶段应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 7. 条目 note 为空
  { const d = clone(); item(d, '苹果').note = '';
    ok('反例·note 为空应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 8. 山楂 early 由 unsafe 改 caution（避开 safe，只验锚点要求 early unsafe）
  { const d = clone(); item(d, '山楂').safety_by_stage.early = 'caution';
    ok('反例·山楂 early 由 unsafe 改 caution 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 9. 咖啡 note 去掉 200mg 上限
  { const d = clone(); item(d, '咖啡').note = '每日适量饮用';
    ok('反例·咖啡 note 去掉 200mg 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 10. 删掉益母草（锚点缺失）
  { const d = clone(); for (const c of d.categories) c.items = c.items.filter((x) => x.name !== '益母草');
    ok('反例·删掉益母草锚点应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 11. 顶层 safe 的苹果 early 写 unsafe
  { const d = clone(); item(d, '苹果').safety_by_stage.early = 'unsafe';
    ok('反例·顶层 safe 但 early 写 unsafe 应判红', auditConsistency(d).length > 0, '审计漏报'); }

  // 12. 金枪鱼由 limit 改 safe
  { const d = clone(); const it = item(d, '金枪鱼'); it.safety = 'safe'; for (const k of STAGES) it.safety_by_stage[k] = 'safe';
    ok('反例·金枪鱼由 limit 改 safe 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 13. metadata.note 条数漂移（1128 → 1129）
  { const d = clone(); d.metadata.note = d.metadata.note.replace('1128', '1129');
    ok('反例·metadata.note 条数写回 1129 应判红', auditMeta(d).length > 0, '审计漏报'); }

  // 14. metadata.note 别名数漂移（119 → 118）
  { const d = clone(); d.metadata.note = d.metadata.note.replace('119', '118');
    ok('反例·metadata.note 别名数写回 118 应判红', auditMeta(d).length > 0, '审计漏报'); }

  // 15. 顶层 safety 写成 unsafe（unsafe 只允许出现在 safety_by_stage）
  { const d = clone(); item(d, '苹果').safety = 'unsafe';
    ok('反例·顶层 safety 写成 unsafe 应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 16. 溏心蛋标成 safe
  { const d = clone(); const it = item(d, '溏心蛋'); it.safety = 'safe'; for (const k of STAGES) it.safety_by_stage[k] = 'safe';
    ok('反例·溏心蛋由 caution 改 safe 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 17. 顶层 limit 的巧克力某阶段写 safe
  { const d = clone(); item(d, '巧克力').safety_by_stage.mid = 'safe';
    ok('反例·顶层 limit 但 mid 写 safe 应判红', auditConsistency(d).length > 0, '审计漏报'); }

  // 18. 料酒标回 safe（原「烹饪用酒精挥发后无害」口径）
  { const d = clone(); const it = item(d, '料酒'); it.safety = 'safe'; it.note = '烹饪用酒精挥发后无害'; for (const k of STAGES) it.safety_by_stage[k] = 'safe';
    ok('反例·料酒改回 safe 应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 19. 三文鱼 note 去掉「彻底煮熟」
  { const d = clone(); item(d, '三文鱼').note = '富含DHA和Omega-3，每周2次';
    ok('反例·三文鱼 note 去掉彻底煮熟应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 20. 马齿苋 early 改回 safe（note 仍写「孕早期慎用」）
  { const d = clone(); item(d, '马齿苋').safety_by_stage.early = 'safe';
    ok('反例·马齿苋 early 改回 safe（note 写孕早期慎用）应判红', auditConsistency(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 21. 辣椒叶 late 改回 safe（note 仍写「孕晚期应避免辛辣刺激」）
  { const d = clone(); item(d, '辣椒叶').safety_by_stage.late = 'safe';
    ok('反例·辣椒叶 late 改回 safe（note 写孕晚期应避免辛辣刺激）应判红', auditConsistency(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 22. 猪肝 note 写回「每周不超过50g」（与食谱 recipe_004「每周 1~2 次、每次 20~50g」打架的修前文案）
  { const d = clone(); item(d, '猪肝').note = '富铁富叶酸但维生素A极高，每周不超过50g';
    ok('反例·猪肝 note 写回「每周不超过50g」应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 23. 凤梨 preparing 改回 safe（与「菠萝」五阶段 caution 打架：别名撞正名两套分级）
  { const d = clone(); item(d, '凤梨').safety_by_stage.preparing = 'safe';
    ok('反例·凤梨 preparing 改回 safe（别名撞正名分级不一致）应判红', auditConsistency(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 24. 料酒 aliases 加回「黄酒」（黄酒是独立 avoid 条目，分级相反）
  { const d = clone(); item(d, '料酒').aliases = ['黄酒', '烹饪酒'];
    ok('反例·料酒 别名加回「黄酒」应判红', auditConsistency(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 25. 雪梨 early 改回 safe（与「梨」early caution 打架：别名撞正名两套分级）
  { const d = clone(); item(d, '雪梨').safety_by_stage.early = 'safe';
    ok('反例·雪梨 early 改回 safe（别名撞正名分级不一致）应判红', auditConsistency(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }
})();

// ===== D. FoodSafetyCard 文案口径（P3-99）=====
console.log('=== D. FoodSafetyCard 文案口径 ===');

// 修前「按阶段编造的功效 / 频率 / 后果」与等级错位文案：一律禁止回流
const CARD_FORBIDDEN = [
  '是很好的营养来源，有助于补充叶酸和维生素',
  '能提供优质营养，建议每周食用2-3次',
  '有助于胎儿发育和母体健康，可放心食用',
  '富含营养，对产后恢复和母乳质量都有帮助',
  '营养丰富，备孕期间可正常食用',
  '每周1-2次为宜',
  '避免影响分娩',
  '基本无碍，但要注意观察宝宝反应',
  '可能影响胚胎发育，强烈建议避免',
  '可能引发宫缩或其他问题',
  '可能通过母乳影响宝宝',
  '每月不超过1-2次',
  '每周最多1次',
  '每两周最多一次',
  '可以用以下替代：',
  '烹饪时充分加热，避免生食',
  '可以放心食用',
  '偶尔少量即可',
];

// 中性口径与数据驱动锚点：缺一即判红
const CARD_REQUIRED = [
  "case 'avoid':",
  "case 'unsafe':",
  "|| 'unknown'",
  '可按日常习惯适量食用，注意食材多样与卫生。',
  '可以少量吃，具体注意点见下方备注。',
  '需要限制食用量，具体限量与频次以备注为准。',
  '此阶段建议避免食用，具体原因见备注。',
  '此阶段不建议食用，具体风险见备注。',
  '资料未给出该阶段的明确结论，请咨询医生。',
  '先看备注里这条的具体提醒',
  '不能替代产科医生或营养师的个体化建议',
  '孕早期(0-13+6周)',
  '孕中期(14-27+6周)',
  '孕晚期(28周起)',
  '.level-avoid',
  '.badge-avoid',
  '.bg-avoid',
  '.status-avoid',
];

function auditFoodCard(src) {
  const problems = [];
  if (!src) return ['FoodSafetyCard.vue 缺失或为空'];
  for (const s of CARD_FORBIDDEN) if (src.includes(s)) problems.push('修前文案仍在：' + s);
  for (const s of CARD_REQUIRED) if (!src.includes(s)) problems.push('缺少中性锚点：' + s);
  if ((src.match(/case 'avoid'/g) || []).length < 5) problems.push("case 'avoid' 分支不足 5 处（safetyText/verdict/miniIcon/mainIcon/stageAdvice）");
  if ((src.match(/case 'unsafe'/g) || []).length < 4) problems.push("case 'unsafe' 分支不足 4 处");
  // 自造频率 / 功效正则兜底（防止换个说法把限量数字写回来）
  const fab = [
    [/每周\s*(?:最多\s*)?[0-9]+\s*[-~～至]\s*[0-9]+\s*次/, '每周 N 次式自造频率'],
    [/每月不超过\s*[0-9]/, '每月不超过 N 次式自造频率'],
    [/每两周最多一次/, '每两周最多一次式自造频率'],
    [/对产后恢复和母乳质量/, '母乳质量功效承诺'],
  ];
  for (const [re, label] of fab) if (re.test(src)) problems.push('自造文案回流：' + label);
  if (!/case 'avoid': return '🚫 建议避免食用'/.test(src)) problems.push('avoid 未给出「建议避免食用」结论');
  return problems;
}

const cardProblems = auditFoodCard(cardSrc);
ok('D1 FoodSafetyCard 文案审计 0 问题（无修前功效/频率/后果文案，avoid/unknown 分支齐全）', cardProblems.length === 0, cardProblems.slice(0, 6).join(' | '));
ok('D2 数据里确有 avoid 阶段值（蕨菜/黄花菜/金针菜），卡片必须处理 avoid', real.data.categories.some((c) => (c.items || []).some((it) => Object.values(it.safety_by_stage || {}).includes('avoid'))));
ok("D3 卡片 getSafety 缺阶段键时返回 'unknown'（不再默认 caution 放行）", /safety_by_stage\?\.\[stage\]\s*\|\|\s*'unknown'/.test(cardSrc));
ok('D4 safe 结论不再写「可以放心食用」', !cardSrc.includes('可以放心食用') && cardSrc.includes('可以吃，注意适量与卫生'));
ok('D5 阶段标签与饮食页 currentStage / 产科分期一致：0-13+6 / 14-27+6 / 28周起', /孕早期\(0-13\+6周\)/.test(cardSrc) && /孕中期\(14-27\+6周\)/.test(cardSrc) && /孕晚期\(28周起\)/.test(cardSrc) && !/0-12周|13-27周|28-40周/.test(cardSrc));
ok('D6 展开区有免责声明（一般参考，不替代个体化医嘱）', /detail-disclaimer/.test(cardSrc) && cardSrc.includes('不能替代产科医生或营养师的个体化建议'));
ok('D7 avoid 等级有完整样式（level-/badge-/mini-/bg-/status- 五组）', ['.level-avoid', '.badge-avoid', '.mini-avoid', '.bg-avoid', '.status-avoid'].every((s) => cardSrc.includes(s)));
ok('D8 unknown 等级有兜底样式（level-/badge-/mini-/bg-/status- 五组）', ['.level-unknown', '.badge-unknown', '.mini-unknown', '.bg-unknown', '.status-unknown'].every((s) => cardSrc.includes(s)));

// 反例：把修前文案写回副本 / 删掉 avoid 分支，审计必须判红
(function () {
  const pre = cardSrc.replace('可按日常习惯适量食用，注意食材多样与卫生。', '孕早期${name}是很好的营养来源，有助于补充叶酸和维生素。');
  ok('反例·把「有助于补充叶酸和维生素」写回应判红', auditFoodCard(pre).length > 0);
  const noAvoid = cardSrc.replace(/case 'avoid':/g, "case 'avoid_x':");
  ok('反例·删掉 avoid 分支应判红（≥2 条）', auditFoodCard(noAvoid).length >= 2, '命中 ' + auditFoodCard(noAvoid).length + ' 条');
  const freq = cardSrc.replace('可按日常习惯适量食用，注意食材多样与卫生。', '孕中期能提供优质营养，建议每周食用2-3次。');
  ok('反例·自造「每周食用2-3次」应判红', auditFoodCard(freq).length > 0);
  const caut = cardSrc.replace('先看备注里这条的具体提醒', '烹饪时充分加热，避免生食');
  ok('反例·caution 食用建议写回「烹饪时充分加热，避免生食」应判红', auditFoodCard(caut).length > 0);
  const unknown = cardSrc.replace("|| 'unknown'", "|| 'caution'");
  ok('反例·缺阶段键回退改回 caution 应判红', auditFoodCard(unknown).length > 0);
})();

console.log('\n==== 结果：' + PASS + ' 通过 / ' + FAIL + ' 失败 ====');
process.exitCode = FAIL ? 1 : 0;
