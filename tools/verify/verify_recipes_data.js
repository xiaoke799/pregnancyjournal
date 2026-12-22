// 推荐食谱数据口径（饮食页「孕期食谱」三餐推荐 / GET /diet/recipes / POST /diet/spin）—— 2026-12-22（P3-66 / P3-67 / P3-69）
//
// 数据源：app/server/node/data/recipes.json（110 道：recipe_001..recipe_073 + add_* 37 道）。
// 它驱动三处：
//   ① 饮食页三餐推荐：DietView.vue 用 getAllRecipes()（GET /diet/recipes?all=true）拿全量，再按 suitable_stage 过滤组餐；
//   ② GET /diet/recipes?week=N 与 POST /diet/spin?week=N：routes/diet.js 走 services/diet-filter.js
//      （weekToStage + matchesWeekStage：suitable_weeks 周窗 × suitable_stage 阶段过滤）；
//   ③ routes/diet.js 的 loadRecipes() 再用 food_safety_v3.json 里的 avoid 食材过一遍（verify_food_safety_data 同口径）。
// 此前这份数据没有任何数据口径套件。2026-12-22 发现一批「食材清洗」后没跟着改的残留文案：
//   recipe_009 红豆小米粥（前身「红豆薏米粥」）的 health_benefits 还在讲「薏米」「红糖」，contraindications 写「慎用薏米」；
//   recipe_052 红枣小米粥 special_notes 写「含桂圆，孕期不宜」；recipe_061 红豆水写「薏米孕期不宜…改用赤小豆+茯苓」；
//   recipe_064 牛奶炖雪梨写「木瓜孕期不宜…产后哺乳期食谱」、health_benefits 写「传统催乳方」；
//   recipe_068 豆浆蒸饺 special_notes 写「油条…」——配料表里根本没有这些食材，而菜谱 suitable_stage 还标着全孕期适宜；
//   另有 add_b05 全麦馒头写「全麦低GI，饱腹不升糖」：馒头是精制/半精制主食，升糖不低，「不升糖」是错误承诺。
//
// 2026-12-22（P3-67）：/diet/recipes?week=N 与 /diet/spin?week=N 的 nursing（产后，week>42）阶段
//   在服务端永远不可达 —— weekToStage(week) 在 week>42 返回 'nursing'，而 110 道菜的 suitable_weeks
//   上限全是 42，两条件一叠加 week≥43 全被周窗剔掉（实测 week=43 → count=0，spin → 1001「没有匹配的食谱」）。
//   修法：筛选口径抽到 services/diet-filter.js，nursing 阶段不套孕周窗（周窗只到孕 42 周），只按 suitable_stage 取菜。
//
// 2026-12-22（P3-69）：4 道月子菜（recipe_048 麻油猪肝 / 049 花生猪脚汤 / 050 通草鲫鱼汤 / 051 黄豆糙米粥）
//   原来 suitable_stage 是 ["late","nursing"] + suitable_weeks [38,42]：孕 38–42 周（stage=late）的
//   GET /diet/recipes?week=N 与饮食页孕晚期三餐桌都会把它们当「孕晚期食谱」推出来（实测 week=38/40 的 110 道、
//   week=41/42 的 103 道候选里都有这 4 道；spin?week=40 抽 250 次命中 7 次）—— 可它们自己的文案写的是
//   「产后第一周的经典补铁菜」「月子里的经典催乳汤」「下奶经典方」「产后主食的稳妥选择」，麻油猪肝还自己写着
//   「孕期不宜多吃」（猪肝维生素A极高，见 food_safety_v3.json 的 limit）。修法：suitable_stage 只留 ["nursing"]
//   （产后专用，孕期候选池不再出现）；suitable_weeks 改 [0,42] 占位（周窗只描述孕期 0~42 周，nursing 匹配不套周窗，
//   写 [38,42] 会被读成「孕 38–42 周可吃」）。产后 week≥43 仍是 95 道、含这 4 道；孕 38–42 各周命中数减 4。
//
// 2026-12-22（P3-71）：routes/diet.js 的 defaultRecipes 38 道内置兜底菜（recipes.json 缺失时 topUp 顶上）与主库
//   recipes.json 全部重名（正常不生效），但口径各自为政、从未审过：玉米排骨汤 category 写成「主食」（deriveMeals 会给它
//   派到早餐）、清炖鸽子汤写成「荤菜」；清蒸鲈鱼/冬瓜排骨汤/莲藕花生汤/燕麦牛奶粥等标错阶段与周窗（如「全孕期」却漏
//   preparing/nursing、清蒸鲈鱼全五阶段）；干煸四季豆没写「必须炒熟」（food_safety 四季豆 caution：含皂素须彻底煮熟）、
//   清炒菠菜没写「先焯水」、豆浆蒸饺只写「经典安全早餐」没写豆浆煮沸；10 道带「低GI，稳定血糖 / 补钙佳品 / 健脑益智 /
//   预防贫血 / 利尿消肿 / 补血养颜 / 润肺养颜 / 低糖饱腹 / 经典安全早餐 / 滋补气血」这类功效承诺（共 13 处）；兜底条目
//   也没有 meals / special_notes（真实 server 临时 ASSETS_DIR 无 recipes.json 实测：all=true 38 道、week=0 32 道 /
//   week=13 36 道 / week=40 38 道 / week=43 30 道，与主库同名 38 道的周窗口径对不上）。修法：38 道兜底的 分类 / 周窗 /
//   阶段 / 配料 / 文案 / 餐别 / 注意事项 与主库同名菜逐字段对齐（按主库分类分组重排，id 仍 def_01..def_38），
//   「兜底 = 主库的镜像」由 G 段守。
//
// 2026-12-22（P3-79）：猪肝每周限量口径两套打架 —— food_safety_v3.json 的猪肝 limit 写「每周不超过50g」，
//   recipe_004 菠菜猪肝汤 contraindications 写「每周不宜超过2次」（按一份 100g 算等于每周 200g，差 4 倍）；
//   《中国居民膳食指南（2022）》孕期：每周 1~2 次动物血或肝脏、每次 20~50g（50g 猪肝的维生素A 已接近成人
//   UL 3000μg RAE/天 —— 安陆市政府科普引膳食指南表）。两边统一成同一句「每周 1~2 次、每次 20~50g 即可，不宜多吃」；
//   本套 auditFacts 锚点 + 反例 43 与 verify_food_safety_data 的 F ⑨ 锚点互为对偶。
//
// 本套守九件事：
//   S 结构：合法 JSON 数组、110 道、id 唯一且格式合法、菜名唯一、分类/阶段/餐别枚举合法、
//           suitable_weeks 两个整数且 0 ≤ w0 ≤ w1 ≤ 42、配料/描述/营养/health_benefits 非空、nutrition_details.calories 为数字
//   W 阶段可达：每道菜在 suitable_weeks 周窗内至少能命中一个列出的（孕期）阶段（不出现「怎么过滤都推荐不出来」的死条目）；
//           产后专用菜（只标 nursing）按产后口径（week>42 直接命中、不套周窗）可达，不算死条目
//   P 产后归属（行为级）：文案只讲产后 / 月子 / 下奶（全篇不提孕期）的菜不得标孕期阶段；自述「孕期不宜」的菜不得标孕期阶段；
//           产后专用菜 suitable_weeks 用 [0,42] 占位；4 道月子菜 stage 恰为 ["nursing"]、week 38–42 命不中、week 43/50 仍命中
//   N 产后可达（行为级）：require services/diet-filter.js 真跑 —— weekToStage 边界；nursing 95 道在 week=43/50 全命中、
//           未标 nursing 的 0 命中；孕期 0..42 周与修复前的内联过滤逐格一致（修产后不能把孕期改坏）；旧口径反例必红
//   T 文案自洽：description / nutrition / health_benefits / special_notes / contraindications 不得提到配料表里没有的
//               孕期慎用食材（薏米/桂圆/木瓜/红糖/油条/山楂/螃蟹…），也不得写「不升糖 / 降血糖 / 防癌」这类承诺
//   F 事实锚点：上面 6 道菜的修后文案；猪肝两道菜提示维生素A（且菠菜猪肝汤的限量口径须与食材安全库一致：每周 1~2 次、
//               每次 20~50g，不得写「每周不宜超过2次」）/ 通草鲫鱼汤提示咨询医生 / 三文鱼·白切鸡提示全熟 /
//               四季豆炒熟 / 豆浆煮沸 / 溏心类不做
//   C 读取端耦合：diet.js 读 recipes.json 并从 services/diet-filter 取 weekToStage + matchesWeekStage（两路由各一处、
//                 无内联副本）；diet-filter.js 的 _weekToStage 四档边界、nursing 分支在周窗之前 return true；
//                 avoid 过滤仍在、/diet/recipes 与 /diet/spin 路由、DietView 仍按 suitable_stage 取菜、build.ps1 静态数据清单
//   G 内置兜底：routes/diet.js 源码里的 defaultRecipes 38 道（def_01..def_38，recipes.json 缺失时顶上）必须与主库同名菜
//                逐字段一致（分类/周窗/阶段/配料/文案/餐别/注意事项）、不含旧兜底功效承诺词、孕期硬提示（四季豆炒熟 /
//                菠菜焯水 / 豆浆煮沸 / 白切鸡熟透 / 蛋羹凝固）随主库一起带上；38 道菜名全部与主库重名（正常 topUp=0）
//   R 反例：写回旧文案、写回「不升糖」、重名、重 id、非法分类/阶段、周窗倒序/越界、空配料、阶段不可达、avoid 食材… 都必须判红
const path = require('path');
const fs = require('fs');

const ENV = require('./_env');
const REPO = ENV.REPO;
const APP = path.join(REPO, 'app', 'server', 'node');
const RECIPES = path.join(APP, 'data', 'recipes.json');
const FOOD = path.join(APP, 'data', 'food_safety_v3.json');
const DIET = path.join(APP, 'routes', 'diet.js');
const FILTER = path.join(APP, 'services', 'diet-filter.js');
const DIET_VIEW = path.join(REPO, 'frontend', 'src', 'views', 'DietView.vue');
const BUILD_PS1 = path.join(REPO, 'build.ps1');

let PASS = 0;
let FAIL = 0;

function ok(name, cond, detail) {
  if (cond) { PASS++; console.log('  ✓ ' + name); }
  else { FAIL++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

const STAGES = ['preparing', 'early', 'mid', 'late', 'nursing'];
const CATS = ['荤菜', '主食', '汤品', '早餐', '素菜', '甜品', '饮品'];
const MEALS = ['早餐', '午餐', '晚餐'];

// 文案里不该出现（除非配料表里真的有）的孕期慎用 / 易混淆食材
const SENSITIVE_TERMS = ['薏米', '薏仁', '桂圆', '龙眼', '木瓜', '山楂', '螃蟹', '甲鱼', '油条', '红糖',
  '藏红花', '当归', '桃仁', '马兜铃', '白果', '银杏', '苦杏仁', '木薯', '鱼腥草', '马齿苋', '芦荟',
  '蜂王浆', '胎盘', '雪蛤', '料酒', '白酒', '米酒', '生鱼片', '刺身'];
// 食谱文案不得做的医疗/控糖承诺
const BANNED_CLAIMS = ['不升糖', '降血糖', '降血压', '降血脂', '根治', '防癌', '抗癌', '治疗'];

// 与 diet.js 的 _weekToStage(week) 及 DietView.vue 的 currentStage 同一口径：
//   w<=0 preparing / <=13 early / <=27 mid / <=42 late / 其余 nursing
function stageOfWeek(w) {
  if (w <= 0) return 'preparing';
  if (w <= 13) return 'early';
  if (w <= 27) return 'mid';
  if (w <= 42) return 'late';
  return 'nursing';
}

// 会展示给用户 / 进接口的文案字段（字符串或字符串数组）
function textFieldsOf(r) {
  const out = [];
  const push = (k, v) => { if (typeof v === 'string' && v.trim()) out.push([k, v]); };
  push('description', r.description);
  push('nutrition', r.nutrition);
  (Array.isArray(r.health_benefits) ? r.health_benefits : []).forEach((x, i) => push('health_benefits[' + i + ']', x));
  push('special_notes', r.special_notes);
  push('contraindications', r.contraindications);
  return out;
}

// ===== 审计函数（纯函数，反例直接喂坏数据，不走真实文件）=====
function auditStructure(list) {
  const errs = [];
  if (!Array.isArray(list)) return ['顶层不是数组'];
  if (list.length !== 110) errs.push('食谱数 ' + list.length + ' ≠ 110');
  const idSeen = new Set();
  const nameSeen = new Set();
  for (const r of list) {
    if (!r || typeof r !== 'object') { errs.push('条目不是对象'); continue; }
    const tag = r.id || '?';
    if (typeof r.id !== 'string' || !/^(recipe_\d{3}|add_[bsmvtpd]\d{2})$/.test(r.id)) errs.push(tag + ' id 格式非法');
    else if (idSeen.has(r.id)) errs.push('id 重复: ' + r.id);
    else idSeen.add(r.id);
    if (typeof r.name !== 'string' || !r.name.trim()) errs.push(tag + ' name 为空');
    else if (nameSeen.has(r.name)) errs.push('菜名重复: ' + r.name);
    else nameSeen.add(r.name);
    if (!CATS.includes(r.category)) errs.push(tag + ' category 非法: ' + r.category);
    if (!Array.isArray(r.suitable_weeks) || r.suitable_weeks.length !== 2 || !r.suitable_weeks.every(Number.isInteger)) {
      errs.push(tag + ' suitable_weeks 不是两个整数');
    } else {
      const a = r.suitable_weeks[0], b = r.suitable_weeks[1];
      if (a < 0 || b > 42 || a > b) errs.push(tag + ' suitable_weeks 越界或倒序: ' + JSON.stringify(r.suitable_weeks));
    }
    if (!Array.isArray(r.suitable_stage) || !r.suitable_stage.length) {
      errs.push(tag + ' suitable_stage 为空');
    } else {
      if (new Set(r.suitable_stage).size !== r.suitable_stage.length) errs.push(tag + ' suitable_stage 有重复项');
      for (const s of r.suitable_stage) if (!STAGES.includes(s)) errs.push(tag + ' suitable_stage 非法: ' + s);
    }
    if (!Array.isArray(r.ingredients) || !r.ingredients.length || !r.ingredients.every((x) => typeof x === 'string' && x.trim())) {
      errs.push(tag + ' ingredients 为空或含非字符串');
    }
    if (typeof r.description !== 'string' || !r.description.trim()) errs.push(tag + ' description 为空');
    if (typeof r.nutrition !== 'string' || !r.nutrition.trim()) errs.push(tag + ' nutrition 为空');
    if (!Array.isArray(r.meals) || !r.meals.length || !r.meals.every((m) => MEALS.includes(m))) errs.push(tag + ' meals 非法: ' + JSON.stringify(r.meals));
    if (!Array.isArray(r.health_benefits) || !r.health_benefits.length || !r.health_benefits.every((x) => typeof x === 'string' && x.trim())) {
      errs.push(tag + ' health_benefits 为空或含非字符串');
    }
    if (r.special_notes !== undefined && typeof r.special_notes !== 'string') errs.push(tag + ' special_notes 不是字符串');
    if (r.contraindications !== undefined && typeof r.contraindications !== 'string') errs.push(tag + ' contraindications 不是字符串');
    if (r.image !== undefined && r.image !== null && typeof r.image !== 'string') errs.push(tag + ' image 既不是字符串也不是 null');
    if (r.nutrition_details !== undefined) {
      if (!r.nutrition_details || typeof r.nutrition_details !== 'object' || Array.isArray(r.nutrition_details)) {
        errs.push(tag + ' nutrition_details 不是对象');
      } else if (!Number.isFinite(r.nutrition_details.calories) || r.nutrition_details.calories < 0) {
        errs.push(tag + ' nutrition_details.calories 非数字');
      }
    }
  }
  return errs;
}

// W：周窗 × 阶段必须能对上。孕期餐别筛选是「week ∈ suitable_weeks 且 stageOfWeek(week) ∈ suitable_stage」同时成立；
//    若一道菜在它自己的周窗里一个列出的（孕期）阶段都命中不了，那它永远推荐不出来（死条目）。
//    注：nursing 只在 week>42 命中，而 suitable_weeks 上限是 42 —— 带 nursing 的 95 道里 91 道同时标了孕期阶段
//    （「孕期也能吃、产后也能吃」），另 4 道是产后专用（只标 nursing，P3-69）；产后匹配不套孕周窗（week>42 直接命中，
//    见 services/diet-filter.js），所以只标 nursing 的菜按产后口径可达、不算死条目；产后可达由下面的 N 段真跑守。
function auditReach(list) {
  const errs = [];
  for (const r of list) {
    if (!r || !Array.isArray(r.suitable_weeks) || r.suitable_weeks.length !== 2) continue;
    if (!Array.isArray(r.suitable_stage)) continue;
    const a = r.suitable_weeks[0], b = r.suitable_weeks[1];
    if (!Number.isInteger(a) || !Number.isInteger(b) || a > b) continue;
    const reach = new Set();
    for (let w = a; w <= b; w++) reach.add(stageOfWeek(w));
    const preg = r.suitable_stage.filter((s) => s !== 'nursing');
    if (preg.length === 0) continue; // 产后专用菜：周窗不参与匹配，产后可达由 N 段真跑守
    if (!preg.some((s) => reach.has(s))) {
      errs.push((r.name || r.id) + ' 周窗 ' + JSON.stringify(r.suitable_weeks) + ' 内命不中任何列出阶段 ' + JSON.stringify(r.suitable_stage));
    }
  }
  return errs;
}

// N：产后（nursing）阶段可达（行为级）。匹配函数由调用方注入，便于拿「修复前的旧口径」喂同一审计做反例。
//   · 修复前 routes/diet.js 内联的过滤口径（先卡周窗 week ∈ [w0, w1] 再卡阶段）—— 只作反例对照，不参与生产；
function legacyMatches(recipe, week) {
  const stage = stageOfWeek(week);
  const suitableWeeks = recipe.suitable_weeks || [0, 42];
  if (Array.isArray(suitableWeeks) && suitableWeeks.length >= 2) {
    if (week < suitableWeeks[0] || week > suitableWeeks[1]) return false;
  }
  const suitableStage = recipe.suitable_stage || [];
  if (Array.isArray(suitableStage) && !suitableStage.includes(stage)) return false;
  return true;
}

//   · 每道标 nursing 的菜在 week=43 / 50 必须命中（修复前全被周窗 week>42 剔掉 ⇒ 0 条）；
//   · 未标 nursing 的菜在 week=43 不得命中；
//   · 孕期 week 0..42 必须与原内联口径逐格一致（修产后不能把孕期改坏）。
function auditNursingReach(list, matcher, week) {
  const errs = [];
  const w = week || 43;
  const nursing = list.filter((r) => r && Array.isArray(r.suitable_stage) && r.suitable_stage.includes('nursing'));
  if (!nursing.length) return ['没有一道菜标 nursing（哨兵失效）'];
  for (const r of nursing) {
    if (!matcher(r, w)) errs.push((r.name || r.id) + ' 标了 nursing 却在 week=' + w + ' 命不中');
  }
  for (const r of list) {
    const isNursing = r && Array.isArray(r.suitable_stage) && r.suitable_stage.includes('nursing');
    if (!isNursing && matcher(r, w)) errs.push((r.name || r.id) + ' 未标 nursing 却在 week=' + w + ' 命中');
  }
  for (const r of list) {
    for (let wk = 0; wk <= 42; wk++) {
      if (!!matcher(r, wk) !== !!legacyMatches(r, wk)) { errs.push((r.name || r.id) + ' week=' + wk + ' 孕期口径与原过滤不一致'); break; }
    }
  }
  return errs;
}

// P：产后专用 / 孕期否定文案的阶段归属（P3-69）。三条文案口径：
//   A 整道菜只讲产后（产后 / 月子 / 下奶 / 催乳 / 通乳 / 哺乳）而不见任何孕期词（孕早 / 孕中 / 孕晚 / 孕期 / 孕妇 / 孕妈 / 怀孕）
//     ⇒ 它是产后专用菜，suitable_stage 只能含 nursing，不得混进孕期阶段的候选池（否则孕周过滤会把月子菜推给孕妇）；
//   B 文案自述「孕期不宜 / 孕期慎 / 孕期少吃 / 孕妇不宜…」⇒ 不得标任何孕期阶段（preparing / early / mid / late）——
//     否则就是把一道自称「孕期不宜多吃」的菜（麻油猪肝：维生素A极高）放进了孕晚期三餐桌；
//   C 产后专用菜（suitable_stage 只有 nursing）的 suitable_weeks 统一 [0,42] 占位：周窗只描述孕期 0–42 周，
//     nursing 匹配不套周窗，写 [38,42] 会被读成「孕 38–42 周可吃」。
const POSTPARTUM_WORDS = /产后|月子|下奶|催乳|通乳|哺乳/;
const PRENATAL_WORDS = /孕早|孕中|孕晚|孕期|孕妇|孕妈|怀孕/;
const PREGNANCY_NEGATIVE = /孕期(不宜|慎|少吃|忌|不建议)|孕妇(不宜|慎|忌)/;

function auditPostpartumPlacement(list) {
  const errs = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const tag = r.name || r.id;
    const text = textFieldsOf(r).map((x) => x[1]).join(' ');
    const stages = Array.isArray(r.suitable_stage) ? r.suitable_stage : [];
    const antenatal = stages.filter((s) => s !== 'nursing');
    const nursingOnly = stages.length > 0 && antenatal.length === 0;
    if (POSTPARTUM_WORDS.test(text) && !PRENATAL_WORDS.test(text) && antenatal.length > 0) {
      errs.push(tag + ' 文案只讲产后（产后 / 月子 / 下奶…）却标了孕期阶段 ' + JSON.stringify(antenatal));
    }
    if (PREGNANCY_NEGATIVE.test(text) && antenatal.length > 0) {
      errs.push(tag + ' 文案写着「孕期不宜」却标了孕期阶段 ' + JSON.stringify(antenatal));
    }
    if (nursingOnly && !(Array.isArray(r.suitable_weeks) && r.suitable_weeks[0] === 0 && r.suitable_weeks[1] === 42)) {
      errs.push(tag + ' 产后专用菜 suitable_weeks 应为 [0,42] 占位，实为 ' + JSON.stringify(r.suitable_weeks));
    }
  }
  return errs;
}

// T：文案里提到的孕期慎用食材必须在配料表（或菜名）里真的存在；不得写医疗/控糖承诺
function auditText(list) {
  const errs = [];
  for (const r of list) {
    if (!r || typeof r !== 'object') continue;
    const ing = (Array.isArray(r.ingredients) ? r.ingredients : []).join('');
    const nm = typeof r.name === 'string' ? r.name : '';
    for (const [k, v] of textFieldsOf(r)) {
      for (const t of SENSITIVE_TERMS) {
        if (v.includes(t) && !ing.includes(t) && !nm.includes(t)) {
          errs.push((r.name || r.id) + ' 的 ' + k + ' 提到「' + t + '」但配料表里没有');
        }
      }
      for (const c of BANNED_CLAIMS) {
        if (v.includes(c)) errs.push((r.name || r.id) + ' 的 ' + k + ' 写了承诺词「' + c + '」');
      }
    }
  }
  return errs;
}

// F：修后文案 + 孕期饮食安全的硬提示（保守、有出处：食材安全库 food_safety_v3.json 的 limit/avoid 与「全熟」口径）
function auditFacts(list) {
  const errs = [];
  const by = new Map(list.map((r) => [r && r.id, r]));
  const hbText = (r) => (Array.isArray(r.health_benefits) ? r.health_benefits.join('；') : '');
  const sn = (r) => String((r && r.special_notes) || '');
  const ci = (r) => String((r && r.contraindications) || '');
  const need = (id, cond, why) => {
    const r = by.get(id);
    if (!r) { errs.push('缺锚点 ' + id + '：' + why); return; }
    if (!cond(r)) errs.push(id + ' ' + (r.name || '') + '：' + why);
  };
  need('recipe_009', (r) => { const t = hbText(r) + ' ' + ci(r); return !/薏米|薏仁|红糖/.test(t) && /血糖/.test(ci(r)); },
    'health_benefits / contraindications 不得再提薏米、红糖，且 contraindications 须提示血糖偏高者控量');
  need('recipe_052', (r) => !/桂圆|龙眼/.test(sn(r)) && /红枣|血糖/.test(sn(r)), 'special_notes 不得再提桂圆');
  need('recipe_061', (r) => !/薏米|薏仁|茯苓|赤小豆/.test(sn(r)) && /浸泡/.test(sn(r)), 'special_notes 不得再提薏米 / 赤小豆 / 茯苓');
  need('recipe_064', (r) => !/木瓜/.test(sn(r)) && !/催乳|催奶|通乳/.test(hbText(r)), '不得再提木瓜，health_benefits 不得写催乳');
  need('recipe_068', (r) => !/油条/.test(sn(r)) && /煮沸/.test(sn(r)), 'special_notes 不得再提油条，须提示豆浆煮沸');
  need('add_b05', (r) => !/不升糖/.test([r.description, r.nutrition, hbText(r)].join(' ')) && /控制分量/.test(hbText(r)),
    '全麦馒头不得写「不升糖」，须提示控制分量');
  // 孕期硬提示锚点
  need('recipe_004', (r) => /维生素A/.test(ci(r)), '菠菜猪肝汤（含猪肝）contraindications 须提示维生素A');
  // P3-79：猪肝限量口径必须与 food_safety_v3.json 的猪肝 limit 同一句（每周 1~2 次、每次 20~50g；膳食指南 2022 孕期口径）
  need('recipe_004', (r) => /每周\s*1\s*[~～\-–—]\s*2\s*次/.test(ci(r)) && /20\s*[~～\-–—]\s*50\s*g/.test(ci(r)) && !/每周不宜超过\s*2\s*次/.test(ci(r)),
    '菠菜猪肝汤（含猪肝）contraindications 限量口径须与食材安全库猪肝条目一致（每周 1~2 次、每次 20~50g），不得再写「每周不宜超过2次」');
  need('recipe_048', (r) => /维生素A/.test(sn(r)), '麻油猪肝（含猪肝）special_notes 须提示维生素A');
  need('recipe_050', (r) => /咨询医生/.test(sn(r)), '通草鲫鱼汤（含通草，中药材）special_notes 须提示咨询医生');
  need('recipe_033', (r) => /全熟/.test(sn(r)), '三文鱼炒饭 special_notes 须提示煎至全熟');
  need('recipe_029', (r) => /熟透|全熟/.test(sn(r)), '白切鸡 special_notes 须提示煮到完全熟透');
  need('recipe_071', (r) => /炒熟/.test(sn(r)), '干煸四季豆 special_notes 须提示彻底炒熟');
  need('recipe_059', (r) => /煮沸/.test(sn(r)), '豆浆 special_notes 须提示彻底煮沸');
  // 通用：配料含猪肝的菜必须提示维生素A；含四季豆的必须提示炒熟
  for (const r of list) {
    const ing = Array.isArray(r.ingredients) ? r.ingredients : [];
    const all = textFieldsOf(r).map((x) => x[1]).join(' ');
    if (ing.includes('猪肝') && !/维生素A/.test(all)) errs.push((r.name || r.id) + ' 含猪肝但文案没提示维生素A');
    if (ing.includes('四季豆') && !/熟/.test(all)) errs.push((r.name || r.id) + ' 含四季豆但文案没提示炒熟');
  }
  return errs;
}

// U：配料里不得直接出现食材安全库的 avoid 食材（与 diet.js loadAvoidIngredients 过滤同口径）
function auditAvoid(list, avoidSet) {
  const errs = [];
  if (!avoidSet) return errs;
  for (const r of list) {
    for (const ing of (Array.isArray(r.ingredients) ? r.ingredients : [])) {
      if (avoidSet.has(ing)) errs.push((r.name || r.id) + ' 直接用 avoid 食材: ' + ing);
    }
  }
  return errs;
}

// G：内置兜底菜谱（routes/diet.js 的 defaultRecipes，recipes.json 缺失时 topUp 顶上）必须与主库同名菜同口径（P3-71）。
//   修前这 38 道兜底菜：玉米排骨汤/清炖鸽子汤 分类写错（主食/荤菜）、清蒸鲈鱼全五阶段、冬瓜排骨汤写「全孕期」却漏
//   preparing... 干煸四季豆没写炒熟、清炒菠菜没写焯水、10 道带旧功效承诺词、没有 meals / special_notes。
//   兜底 = 主库的镜像：逐字段一致 + 不含旧功效承诺词 + 孕期硬提示随主库带上。
const FALLBACK_BANNED = ['低GI', '稳定血糖', '补钙佳品', '健脑益智', '预防贫血', '利尿消肿', '补血养颜',
  '低糖饱腹', '经典安全早餐', '滋补气血', '润肺养颜'];

function auditFallback(fb, mainList) {
  const errs = [];
  if (!Array.isArray(fb)) return ['defaultRecipes 解析失败（不是数组）'];
  if (fb.length !== 38) errs.push('兜底菜数 ' + fb.length + ' ≠ 38');
  const idSeen = new Set();
  const nameSeen = new Set();
  const mainByName = new Map((mainList || []).map((r) => [r && r.name, r]));
  for (const r of fb) {
    if (!r || typeof r !== 'object') { errs.push('兜底条目不是对象'); continue; }
    const tag = r.id || '?';
    if (typeof r.id !== 'string' || !/^def_\d{2}$/.test(r.id)) errs.push(tag + ' id 不是 def_NN');
    else if (idSeen.has(r.id)) errs.push('兜底 id 重复: ' + r.id);
    else idSeen.add(r.id);
    if (typeof r.name !== 'string' || !r.name.trim()) errs.push(tag + ' name 为空');
    else if (nameSeen.has(r.name)) errs.push('兜底菜名重复: ' + r.name);
    else nameSeen.add(r.name);
    if (!CATS.includes(r.category)) errs.push(tag + ' category 非法: ' + r.category);
    if (!Array.isArray(r.suitable_weeks) || r.suitable_weeks.length !== 2 || !r.suitable_weeks.every(Number.isInteger) ||
        r.suitable_weeks[0] < 0 || r.suitable_weeks[1] > 42 || r.suitable_weeks[0] > r.suitable_weeks[1]) {
      errs.push(tag + ' suitable_weeks 非法: ' + JSON.stringify(r.suitable_weeks));
    }
    if (!Array.isArray(r.suitable_stage) || !r.suitable_stage.length || !r.suitable_stage.every((s) => STAGES.includes(s))) {
      errs.push(tag + ' suitable_stage 非法: ' + JSON.stringify(r.suitable_stage));
    }
    if (!Array.isArray(r.meals) || !r.meals.length || !r.meals.every((m) => MEALS.includes(m))) {
      errs.push(tag + ' meals 非法: ' + JSON.stringify(r.meals));
    }
    if (!Array.isArray(r.ingredients) || !r.ingredients.length) errs.push(tag + ' ingredients 为空');
    if (typeof r.description !== 'string' || !r.description.trim()) errs.push(tag + ' description 为空');
    if (typeof r.nutrition !== 'string' || !r.nutrition.trim()) errs.push(tag + ' nutrition 为空');
    const text = [r.description, r.nutrition, r.special_notes || ''].join(' ');
    for (const c of FALLBACK_BANNED) {
      if (text.includes(c)) errs.push(tag + ' ' + (r.name || '') + ' 文案含旧兜底功效承诺词「' + c + '」');
    }
    const m = mainByName.get(r.name);
    if (!m) { errs.push(tag + ' ' + r.name + ' 在主库 recipes.json 里没有同名菜（无法核对口径）'); continue; }
    for (const f of ['category', 'suitable_weeks', 'suitable_stage', 'ingredients', 'description', 'nutrition', 'meals', 'special_notes']) {
      if (JSON.stringify(r[f]) !== JSON.stringify(m[f])) {
        errs.push(tag + ' ' + r.name + ' 的 ' + f + ' 与主库不一致：兜底=' + JSON.stringify(r[f]) + ' 主库=' + JSON.stringify(m[f]));
      }
    }
  }
  return errs;
}

// ===== S. 真实数据文件结构 ====
console.log('=== S. 真实数据文件结构 ===');
ok('data/recipes.json 存在', fs.existsSync(RECIPES), RECIPES);
const raw = fs.existsSync(RECIPES) ? fs.readFileSync(RECIPES, 'utf8') : '';
ok('数据文件换行统一（CRLF，无裸 LF）', raw.length > 0 && !/(^|[^\r])\n/.test(raw),
  'CRLF 数=' + (raw.match(/\r\n/g) || []).length + '，裸 LF=' + ((raw.match(/(^|[^\r])\n/g) || []).length));
let real = { data: null, parseErr: '' };
try { real.data = JSON.parse(raw); } catch (e) { real.parseErr = e.message; }
ok('是合法 JSON 数组（110 道）', Array.isArray(real.data) && real.data.length === 110 && !real.parseErr,
  real.parseErr || ('length=' + (real.data ? real.data.length : 'null')));

const sErrs = real.data ? auditStructure(real.data) : ['无数据'];
ok('S 结构全部合规（110 道 / id 与菜名唯一 / 分类·阶段·餐别枚举合法 / 周窗 0≤w0≤w1≤42 / 配料·文案非空）',
  sErrs.length === 0, sErrs.slice(0, 5).join(' | '));

(function () {
  if (!real.data) return;
  const cnt = {};
  const sc = {};
  let recipeN = 0, addN = 0;
  for (const r of real.data) {
    cnt[r.category] = (cnt[r.category] || 0) + 1;
    for (const s of (r.suitable_stage || [])) sc[s] = (sc[s] || 0) + 1;
    if (/^recipe_/.test(r.id || '')) recipeN++;
    if (/^add_/.test(r.id || '')) addN++;
  }
  ok('哨兵：id 前缀分布 recipe_ 73 道 / add_ 37 道', recipeN === 73 && addN === 37, recipeN + ' / ' + addN);
  ok('哨兵：7 个分类（荤菜 20 / 主食 18 / 汤品 20 / 早餐 12 / 素菜 16 / 甜品 12 / 饮品 12）',
    Object.keys(cnt).length === 7 && cnt['荤菜'] === 20 && cnt['主食'] === 18 && cnt['汤品'] === 20 &&
    cnt['早餐'] === 12 && cnt['素菜'] === 16 && cnt['甜品'] === 12 && cnt['饮品'] === 12, JSON.stringify(cnt));
  ok('哨兵：阶段覆盖（late 106 道 = 110 − 4 道产后专用月子菜 / mid 106 / nursing 95 / early 88 / preparing 76）',
    sc.late === 106 && sc.mid === 106 && sc.nursing === 95 && sc.early === 88 && sc.preparing === 76, JSON.stringify(sc));
})();

// ===== W. 阶段可达 ====
console.log('=== W. 阶段可达（周窗 × 阶段能对上）===');
const wErrs = real.data ? auditReach(real.data) : ['无数据'];
ok('W 阶段可达（非产后专用的菜在自己的 suitable_weeks 周窗内至少命中一个列出的孕期阶段，无死条目；只标 nursing 的产后专用菜按产后口径可达）', wErrs.length === 0, wErrs.slice(0, 5).join(' | '));
ok('stageOfWeek 口径与本文件头注一致（0→preparing / 13→early / 14→mid / 27→mid / 28→late / 42→late / 43→nursing）',
  stageOfWeek(0) === 'preparing' && stageOfWeek(13) === 'early' && stageOfWeek(14) === 'mid' &&
  stageOfWeek(27) === 'mid' && stageOfWeek(28) === 'late' && stageOfWeek(42) === 'late' && stageOfWeek(43) === 'nursing');

// ===== T. 文案自洽 ====
console.log('=== T. 文案自洽（文案不得提到配料表里没有的孕期慎用食材 / 不得做承诺）===');
const tErrs = real.data ? auditText(real.data) : ['无数据'];
ok('T 文案自洽（description / nutrition / health_benefits / special_notes / contraindications 无「配料外食材」残留、无承诺词）',
  tErrs.length === 0, tErrs.slice(0, 5).join(' | '));

// ===== F. 事实锚点 ====
console.log('=== F. 事实锚点 ===');
const fErrs = real.data ? auditFacts(real.data) : ['无数据'];
ok('F 事实锚点全部成立（6 道修后文案 + 猪肝·通草·三文鱼·白切鸡·四季豆·豆浆硬提示）', fErrs.length === 0, fErrs.slice(0, 6).join(' | '));

// ===== U. 食材安全库交叉 ====
console.log('=== U. 食材安全库交叉 ===');
(function () {
  let fj = null;
  try { fj = JSON.parse(fs.readFileSync(FOOD, 'utf8')); } catch (e) { fj = null; }
  const avoidSet = new Set();
  if (fj) for (const c of (fj.categories || [])) for (const it of (c.items || [])) if (it && it.safety === 'avoid') avoidSet.add(it.name);
  ok('food_safety_v3.json 可读且能建出 avoid 集合', avoidSet.size > 0, 'avoid=' + avoidSet.size);
  const aErrs = real.data ? auditAvoid(real.data, avoidSet) : ['无数据'];
  ok('U 没有菜谱直接用 avoid 食材（与 diet.js loadAvoidIngredients 同口径）', aErrs.length === 0, aErrs.slice(0, 5).join(' | '));
})();

// ===== C. 读取端耦合 ====
console.log('=== C. 读取端耦合 ===');
const dietSrc = fs.existsSync(DIET) ? fs.readFileSync(DIET, 'utf8') : '';
const filterSrc = fs.existsSync(FILTER) ? fs.readFileSync(FILTER, 'utf8') : '';
const viewSrc = fs.existsSync(DIET_VIEW) ? fs.readFileSync(DIET_VIEW, 'utf8') : '';
const buildSrc = fs.existsSync(BUILD_PS1) ? fs.readFileSync(BUILD_PS1, 'utf8') : '';
ok('diet.js 读取 recipes.json（loadRecipes）', /recipes\.json/.test(dietSrc) && /function loadRecipes\s*\(/.test(dietSrc));
ok('diet.js 从 services/diet-filter 取 weekToStage + matchesWeekStage（/diet/recipes 与 /diet/spin 各调一次，不再内联周窗/阶段副本）',
  /require\('\.\.\/services\/diet-filter'\)/.test(dietSrc) &&
  (dietSrc.match(/matchesWeekStage\(recipe, week\)/g) || []).length === 2 &&
  (dietSrc.match(/weekToStage\(week\)/g) || []).length === 2 &&
  !/_weekToStage/.test(dietSrc) && !/recipe\.suitable_weeks/.test(dietSrc) && !/recipe\.suitable_stage/.test(dietSrc),
  'matchesWeekStage=' + (dietSrc.match(/matchesWeekStage\(recipe, week\)/g) || []).length +
  ' weekToStage=' + (dietSrc.match(/weekToStage\(week\)/g) || []).length + ' _weekToStage=' + (dietSrc.match(/_weekToStage/g) || []).length);
ok('services/diet-filter.js 的 weekToStage 四档边界不变（≤0 preparing / ≤13 early / ≤27 mid / ≤42 late / 其余 nursing）',
  /if \(week <= 0\) return 'preparing'/.test(filterSrc) && /if \(week <= 13\) return 'early'/.test(filterSrc) &&
  /if \(week <= 27\) return 'mid'/.test(filterSrc) && /if \(week <= 42\) return 'late'/.test(filterSrc) &&
  /return 'nursing'/.test(filterSrc));
ok('services/diet-filter.js 仍是 suitable_weeks 周窗 + suitable_stage 阶段双过滤，且 nursing 分支在周窗判断之前 return true（week>42 不套孕周窗）',
  /const suitableWeeks = recipe\.suitable_weeks \|\| \[0, 42\];/.test(filterSrc) &&
  /const suitableStage = recipe\.suitable_stage \|\| \[\];/.test(filterSrc) &&
  /if \(stage === 'nursing'\) return true;/.test(filterSrc) &&
  filterSrc.indexOf("if (stage === 'nursing') return true;") < filterSrc.indexOf('const suitableWeeks = recipe.suitable_weeks'));
ok('diet.js 仍有 /diet/recipes 与 /diet/spin 两个路由', dietSrc.includes("'/diet/recipes'") && dietSrc.includes("'/diet/spin'"));
ok('diet.js loadRecipes 仍有 avoid 食材过滤（.some(i => avoid.has(i))）', /\.some\(i => avoid\.has\(i\)\)/.test(dietSrc));
ok('DietView.vue 仍用 getAllRecipes 全量取菜并按 suitable_stage 过滤、阶段口径同 weekToStage',
  /getAllRecipes/.test(viewSrc) && /suitable_stage/.test(viewSrc) && /if\(w<=13\)return 'early'/.test(viewSrc) && /if\(w<=42\)return 'late'/.test(viewSrc));
ok('build.ps1 静态数据清单仍含 recipes.json', buildSrc.includes('recipes.json'));

// ===== G. 内置兜底菜谱（routes/diet.js 的 defaultRecipes：recipes.json 缺失时 topUp 顶上）与主库同口径（P3-71）=====
console.log('=== G. 内置兜底菜谱（defaultRecipes）与主库同口径 ===');
let fallbackList = null;
(function () {
  const fm = dietSrc.match(/const defaultRecipes = (\[[\s\S]*?\r?\n\s*\]);/);
  try { fallbackList = fm ? new Function('return ' + fm[1])() : null; } catch (e) { fallbackList = null; }
  ok('diet.js 的 defaultRecipes 数组可解析且是 38 道（def_01..def_38，id 唯一）',
    Array.isArray(fallbackList) && fallbackList.length === 38 && fallbackList[0] && fallbackList[0].id === 'def_01' &&
    fallbackList[37] && fallbackList[37].id === 'def_38' && new Set(fallbackList.map((r) => r.id)).size === 38,
    Array.isArray(fallbackList) ? ('length=' + fallbackList.length + ' first=' + (fallbackList[0] && fallbackList[0].id) + ' last=' + (fallbackList[37] && fallbackList[37].id)) : '解析失败');
  if (!Array.isArray(fallbackList)) return;
  const fbErrs = real.data ? auditFallback(fallbackList, real.data) : ['无数据'];
  ok('G 兜底菜与主库同口径（分类 / 周窗 / 阶段 / 配料 / 文案 / 餐别 / 注意事项 逐字段一致；无旧功效承诺词；38 道在主库都有同名菜）',
    fbErrs.length === 0, fbErrs.slice(0, 6).join(' | '));
  const mainNames = new Set((real.data || []).map((r) => r.name));
  ok('哨兵：38 道兜底菜名全部与主库 recipes.json 重名（正常 topUp=0，只在数据文件缺失时兜底）',
    fallbackList.every((r) => r && mainNames.has(r.name)));
  const fbByName = new Map(fallbackList.map((r) => [r.name, r]));
  const fbText = (name) => { const r = fbByName.get(name); return r ? [r.description, r.nutrition, r.special_notes || ''].join(' ') : ''; };
  ok('兜底锚点：干煸四季豆提示炒熟 / 清炒菠菜提示焯水 / 豆浆蒸饺提示豆浆煮沸 / 白切鸡提示熟透 / 虾仁蒸蛋提示凝固',
    /熟/.test(fbText('干煸四季豆')) && /焯水/.test(fbText('清炒菠菜')) && /煮沸/.test(fbText('豆浆蒸饺')) &&
    /熟透|全熟/.test(fbText('白切鸡')) && /凝固/.test(fbText('虾仁蒸蛋')),
    ['干煸四季豆', '清炒菠菜', '豆浆蒸饺', '白切鸡', '虾仁蒸蛋'].map((n) => n + '=' + fbText(n)).join(' | '));
  ok('兜底哨兵：玉米排骨汤 · 清炖鸽子汤 分类均为「汤品」（修前为主食 / 荤菜）；38 道分类分布 主食5·早餐4·荤菜5·素菜6·汤品8·饮品6·甜品4',
    !!fbByName.get('玉米排骨汤') && fbByName.get('玉米排骨汤').category === '汤品' &&
    !!fbByName.get('清炖鸽子汤') && fbByName.get('清炖鸽子汤').category === '汤品' &&
    ['主食', '早餐', '荤菜', '素菜', '汤品', '饮品', '甜品'].map((c) => fallbackList.filter((r) => r.category === c).length).join(',') === '5,4,5,6,8,6,4',
    ['主食', '早餐', '荤菜', '素菜', '汤品', '饮品', '甜品'].map((c) => c + '=' + fallbackList.filter((r) => r.category === c).length).join(' '));
  // 行为级：兜底池喂 services/diet-filter.js 的匹配函数（修前真 server 实测：week=0→32 / 13→36 / 40→38 / 43→30）
  let mod = null;
  try { mod = require(FILTER); } catch (e) { mod = null; }
  if (mod) {
    const cnt = (w) => fallbackList.filter((r) => mod.matchesWeekStage(r, w)).length;
    ok('G 行为（require services/diet-filter.js）：兜底池按周命中 week=0→27 / 4→31 / 13→32 / 40→38 / 41→35 / 43→31（修前实测 week=0→32 / 13→36 / 40→38 / 43→30）',
      cnt(0) === 27 && cnt(4) === 31 && cnt(13) === 32 && cnt(40) === 38 && cnt(41) === 35 && cnt(43) === 31,
      'w0=' + cnt(0) + ' w4=' + cnt(4) + ' w13=' + cnt(13) + ' w40=' + cnt(40) + ' w41=' + cnt(41) + ' w43=' + cnt(43));
  }
})();

// ===== N. 产后（nursing）阶段可达 —— 行为级：require services/diet-filter.js 真跑 =====
console.log('=== N. 产后阶段可达（行为级：require services/diet-filter.js）===');
(function () {
  let mod = null;
  try { mod = require(FILTER); } catch (e) { mod = null; }
  ok('services/diet-filter.js 可 require 且导出 weekToStage / matchesWeekStage 两个函数',
    !!mod && typeof mod.weekToStage === 'function' && typeof mod.matchesWeekStage === 'function');
  if (!mod || !real.data) return;
  const m = mod.matchesWeekStage;
  const wk = mod.weekToStage;
  ok('weekToStage 边界（0→preparing / 13→early / 14→mid / 27→mid / 28→late / 42→late / 43→nursing / 50→nursing）',
    wk(0) === 'preparing' && wk(13) === 'early' && wk(14) === 'mid' && wk(27) === 'mid' &&
    wk(28) === 'late' && wk(42) === 'late' && wk(43) === 'nursing' && wk(50) === 'nursing');
  const n43 = real.data.filter((r) => m(r, 43)).length;
  const n50 = real.data.filter((r) => m(r, 50)).length;
  ok('哨兵：week=43 命中 95 道、week=50 同为 95 道（= suitable_stage 含 nursing 的道数）', n43 === 95 && n50 === 95, 'w43=' + n43 + ' w50=' + n50);
  const n42 = real.data.filter((r) => m(r, 42)).length;
  ok('哨兵：week=42 命中 99 道（103 − 4 道月子菜）、week=40 命中 106 道（110 − 4）、week=0 仍 76 道（P3-69 只动了这 4 道）',
    n42 === 99 && real.data.filter((r) => m(r, 40)).length === 106 && real.data.filter((r) => m(r, 0)).length === 76,
    'w42=' + n42 + ' w40=' + real.data.filter((r) => m(r, 40)).length + ' w0=' + real.data.filter((r) => m(r, 0)).length);
  const nErrs = auditNursingReach(real.data, m, 43);
  ok('N 产后阶段可达（nursing 95 道 week=43 全命中 / 未标 nursing 0 命中 / week 0..42 与原内联口径逐格一致）',
    nErrs.length === 0, nErrs.slice(0, 6).join(' | '));
  // 反例：拿修复前的内联口径喂同一个审计函数 → 必须判红（证明 N 审计不是恒绿）
  const legacyErrs = auditNursingReach(real.data, legacyMatches, 43);
  ok('反例·修复前内联口径（nursing 仍被周窗 week≤42 卡掉）喂 N 审计必须判红（95 道命不中）', legacyErrs.length === 95, 'errs=' + legacyErrs.length);
  ok('反例·旧口径 week=43 候选 0 道（与修复前实测 GET /diet/recipes?week=43 → count=0 一致）',
    real.data.filter((r) => legacyMatches(r, 43)).length === 0);
})();

// ===== P. 产后专用菜归属（月子菜不得标 late、不得出现在孕 38–42 周 late 候选池）—— 行为级：require services/diet-filter.js =====
console.log('=== P. 产后专用菜归属（月子菜不标孕期阶段 / 孕 38–42 周不出现 / 产后仍可达）===');
(function () {
  if (!real.data) return;
  const pErrs = auditPostpartumPlacement(real.data);
  ok('P 产后归属（文案只讲产后的菜不标孕期阶段 / 自述「孕期不宜」的菜不标孕期阶段 / 产后专用菜 suitable_weeks 用 [0,42] 占位）',
    pErrs.length === 0, pErrs.slice(0, 5).join(' | '));
  const FOUR = ['recipe_048', 'recipe_049', 'recipe_050', 'recipe_051'];
  const pick = (id) => real.data.find((r) => r.id === id);
  const bad = FOUR.filter((id) => {
    const r = pick(id);
    return !r || JSON.stringify(r.suitable_stage) !== '["nursing"]' || JSON.stringify(r.suitable_weeks) !== '[0,42]';
  });
  ok('P 锚点：4 道月子菜（麻油猪肝 / 花生猪脚汤 / 通草鲫鱼汤 / 黄豆糙米粥）suitable_stage 恰为 ["nursing"]、suitable_weeks 为 [0,42] 占位',
    bad.length === 0, bad.join(', '));
  let mod = null;
  try { mod = require(FILTER); } catch (e) { mod = null; }
  if (!mod) return;
  const m = mod.matchesWeekStage;
  const leak = [];
  for (const w of [38, 39, 40, 41, 42]) for (const id of FOUR) { const r = pick(id); if (r && m(r, w)) leak.push(id + '@week' + w); }
  ok('P 行为：week=38..42（late，孕晚期）候选里不再有这 4 道月子菜（孕周接口不再把月子菜推给孕妇）', leak.length === 0, leak.join(', '));
  const hit43 = FOUR.filter((id) => { const r = pick(id); return r && m(r, 43) && m(r, 50); }).length;
  ok('P 行为：week=43 / week=50（产后 nursing）这 4 道月子菜仍全命中（产后仍可达，P3-67 修复不回退）', hit43 === 4, 'hit=' + hit43);
  const c38 = real.data.filter((r) => m(r, 38)).length;
  const c40 = real.data.filter((r) => m(r, 40)).length;
  const c41 = real.data.filter((r) => m(r, 41)).length;
  const c42 = real.data.filter((r) => m(r, 42)).length;
  const c43 = real.data.filter((r) => m(r, 43)).length;
  ok('P 哨兵：week=38 / 40 命中 106 道、week=41 / 42 命中 99 道、week=43 仍 95 道（与修前实测 110 / 110 / 103 / 103 / 95 只差这 4 道）',
    c38 === 106 && c40 === 106 && c41 === 99 && c42 === 99 && c43 === 95, 'w38=' + c38 + ' w40=' + c40 + ' w41=' + c41 + ' w42=' + c42 + ' w43=' + c43);
  // 不误报对照：混合菜（孕期也能吃、产后也能吃）文案里带「产后 / 哺乳 / 催奶 / 月子里」仍可保留孕期阶段
  const mixed = ['recipe_011', 'recipe_016', 'recipe_053'].map(pick).filter(Boolean);
  const mixedOk = mixed.length === 3 && mixed.every((r) => Array.isArray(r.suitable_stage) && r.suitable_stage.includes('mid') && r.suitable_stage.includes('late') && r.suitable_stage.includes('nursing'));
  ok('P 不误报：同时写了孕期阶段与产后的混合菜（recipe_011 鸡汤 / recipe_016 鲫鱼豆腐汤 / recipe_053 山药排骨汤）仍保留 mid+late+nursing 且 P 审计 0 问题',
    mixedOk && auditPostpartumPlacement(mixed).length === 0, mixed.map((r) => r.id + '=' + JSON.stringify(r.suitable_stage)).join(' '));
})();

// ===== R. 反例（每条都必须判红）=====
console.log('=== R. 反例（每种坏数据都必须判红）===');
(function () {
  let avoidSet = null;
  try {
    const fj = JSON.parse(fs.readFileSync(FOOD, 'utf8'));
    avoidSet = new Set();
    for (const c of (fj.categories || [])) for (const it of (c.items || [])) if (it && it.safety === 'avoid') avoidSet.add(it.name);
  } catch (e) { avoidSet = null; }
  const clone = () => JSON.parse(JSON.stringify(real.data));
  const byId = (d, id) => d.find((r) => r.id === id);
  const anyErr = (d) => auditStructure(d).length + auditReach(d).length + auditText(d).length + auditFacts(d).length + auditAvoid(d, avoidSet).length + auditPostpartumPlacement(d).length;

  // 0. 干净克隆必须全绿（证明审计函数不是恒红/恒绿）
  ok('R0 干净克隆六项审计合计 0 问题（不是恒红）', anyErr(clone()) === 0);

  // 1. recipe_009 health_benefits 写回「薏米健脾祛湿」
  { const d = clone(); byId(d, 'recipe_009').health_benefits[1] = '薏米健脾祛湿';
    ok('反例·红豆小米粥 hb 写回「薏米健脾祛湿」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 2. recipe_009 health_benefits 写回「红糖补充铁质，温补气血」
  { const d = clone(); byId(d, 'recipe_009').health_benefits[3] = '红糖补充铁质，温补气血';
    ok('反例·红豆小米粥 hb 写回「红糖…」应判红', auditText(d).length > 0, '审计漏报'); }

  // 3. recipe_009 contraindications 写回「孕早期和体质虚寒者慎用薏米」
  { const d = clone(); byId(d, 'recipe_009').contraindications = '孕早期和体质虚寒者慎用薏米';
    ok('反例·红豆小米粥 contraindications 写回「慎用薏米」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 4. recipe_052 special_notes 写回「含桂圆，孕期不宜…」
  { const d = clone(); byId(d, 'recipe_052').special_notes = '含桂圆，孕期不宜；恶露多或上火时去掉桂圆';
    ok('反例·红枣小米粥 special_notes 写回「含桂圆」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 5. recipe_061 special_notes 写回「薏米孕期不宜…」
  { const d = clone(); byId(d, 'recipe_061').special_notes = '薏米孕期不宜，本款仅供备孕与产后；孕期请改用赤小豆+茯苓';
    ok('反例·红豆水 special_notes 写回「薏米孕期不宜」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 6. recipe_064 special_notes 写回「木瓜孕期不宜…」
  { const d = clone(); byId(d, 'recipe_064').special_notes = '木瓜孕期不宜，本款为产后哺乳期食谱';
    ok('反例·牛奶炖雪梨 special_notes 写回「木瓜孕期不宜」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 7. recipe_064 health_benefits 写回「传统催乳方」
  { const d = clone(); byId(d, 'recipe_064').health_benefits[0] = '传统催乳方';
    ok('反例·牛奶炖雪梨 hb 写回「传统催乳方」应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 8. recipe_068 special_notes 写回「油条…」
  { const d = clone(); byId(d, 'recipe_068').special_notes = '油条为高温油炸且可能含铝添加剂，孕期建议少吃；可把油条换成全麦馒头或鸡蛋饼';
    ok('反例·豆浆蒸饺 special_notes 写回「油条…」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 9. add_b05 写回「全麦低GI，饱腹不升糖」
  { const d = clone(); const r = byId(d, 'add_b05'); r.description = '全麦低GI，饱腹不升糖'; r.nutrition = '全麦低GI，饱腹不升糖'; r.health_benefits = ['全麦低GI，饱腹不升糖'];
    ok('反例·全麦馒头写回「饱腹不升糖」应判红', auditText(d).length > 0 && auditFacts(d).length > 0, '审计漏报'); }

  // 10. 文案写「降血糖」承诺
  { const d = clone(); byId(d, 'recipe_022').special_notes = '能降血糖，妊娠糖尿病孕妈多吃';
    ok('反例·文案写「降血糖」承诺应判红', auditText(d).length > 0, '审计漏报'); }

  // 11. id 重复
  { const d = clone(); byId(d, 'recipe_002').id = 'recipe_001';
    ok('反例·id 重复应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 12. 菜名重复
  { const d = clone(); byId(d, 'recipe_002').name = '西兰花炒虾仁';
    ok('反例·菜名重复应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 13. category 非法
  { const d = clone(); byId(d, 'recipe_002').category = '夜宵';
    ok('反例·category 写成非法值应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 14. suitable_stage 非法值
  { const d = clone(); byId(d, 'recipe_002').suitable_stage = ['early', 'mid', 'late', 'nursing', 'postpartum'];
    ok('反例·suitable_stage 写成非法阶段应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 15. suitable_weeks 倒序
  { const d = clone(); byId(d, 'recipe_002').suitable_weeks = [40, 4];
    ok('反例·suitable_weeks 倒序 [40,4] 应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 16. suitable_weeks 越界
  { const d = clone(); byId(d, 'recipe_002').suitable_weeks = [0, 50];
    ok('反例·suitable_weeks 越界 [0,50] 应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 17. ingredients 为空
  { const d = clone(); byId(d, 'recipe_002').ingredients = [];
    ok('反例·ingredients 为空应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 18. meals 为空
  { const d = clone(); byId(d, 'recipe_002').meals = [];
    ok('反例·meals 为空应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 19. health_benefits 不是数组
  { const d = clone(); byId(d, 'recipe_002').health_benefits = '补气养血';
    ok('反例·health_benefits 写成字符串应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 20. 删掉一道菜（109 ≠ 110）
  { const d = clone(); d.splice(1, 1);
    ok('反例·删掉一道菜（109 道）应判红', auditStructure(d).length > 0, '审计漏报'); }

  // 21. 阶段在周窗内完全不可达（清蒸鲈鱼 [8,40] 只标 preparing + nursing）
  { const d = clone(); byId(d, 'recipe_003').suitable_stage = ['preparing', 'nursing'];
    ok('反例·阶段在周窗内完全不可达应判红', auditReach(d).length > 0, '审计漏报'); }

  // 22. 配料里直接放 avoid 食材（螃蟹）
  { const d = clone(); byId(d, 'recipe_002').ingredients.push('螃蟹');
    ok('反例·配料里放 avoid 食材「螃蟹」应判红', auditAvoid(d, avoidSet).length > 0, '审计漏报'); }

  // 23. 通草鲫鱼汤 special_notes 去掉「咨询医生」
  { const d = clone(); byId(d, 'recipe_050').special_notes = '下奶经典方，少盐即可';
    ok('反例·通草鲫鱼汤提示去掉「咨询医生」应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 24. 三文鱼炒饭 special_notes 去掉「全熟」
  { const d = clone(); byId(d, 'recipe_033').special_notes = '三文鱼煎香即可，注意火候';
    ok('反例·三文鱼炒饭提示去掉「全熟」应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 25. 麻油猪肝 special_notes 去掉「维生素A」
  { const d = clone(); byId(d, 'recipe_048').special_notes = '产后每周 2-3 次即可，孕期不宜多吃';
    ok('反例·麻油猪肝提示去掉「维生素A」应判红', auditFacts(d).length > 0, '审计漏报'); }

  // 26. 配料里加猪肝但文案不提维生素A（通用规则）
  { const d = clone(); byId(d, 'recipe_002').ingredients.push('猪肝');
    ok('反例·配料加猪肝而文案不提维生素A应判红', auditFacts(d).length > 0, '审计漏报'); }

  // ===== P3-69 产后专用菜归属 =====
  // 27. 麻油猪肝 stage 写回 ["late","nursing"]（P3-69 修前口径）
  { const d = clone(); byId(d, 'recipe_048').suitable_stage = ['late', 'nursing'];
    ok('反例·麻油猪肝 stage 写回 ["late","nursing"] 应判红（自述「孕期不宜」还标 late）', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 28. 花生猪脚汤 stage 写回 ["late","nursing"]
  { const d = clone(); byId(d, 'recipe_049').suitable_stage = ['late', 'nursing'];
    ok('反例·花生猪脚汤 stage 写回 ["late","nursing"] 应判红（文案只讲月子 / 催乳）', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 29. 通草鲫鱼汤 stage 写回 ["late","nursing"]
  { const d = clone(); byId(d, 'recipe_050').suitable_stage = ['late', 'nursing'];
    ok('反例·通草鲫鱼汤 stage 写回 ["late","nursing"] 应判红（文案只讲下奶 / 通乳）', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 30. 黄豆糙米粥 stage 写回 ["late","nursing"]
  { const d = clone(); byId(d, 'recipe_051').suitable_stage = ['late', 'nursing'];
    ok('反例·黄豆糙米粥 stage 写回 ["late","nursing"] 应判红（文案只讲产后主食）', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 31. 普通孕期菜（红烧排骨 mid+late）文案写成「产后第一周…」（整道菜不提孕期）
  { const d = clone(); byId(d, 'recipe_028').description = '产后第一周的经典补铁菜';
    ok('反例·普通孕期菜（红烧排骨）文案写成「产后第一周…」却仍标 mid+late 应判红', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 32. 普通孕期菜（红烧排骨）文案自述「孕期不宜多吃」
  { const d = clone(); byId(d, 'recipe_028').special_notes = '孕期不宜多吃';
    ok('反例·普通孕期菜（红烧排骨）文案写「孕期不宜多吃」却仍标 mid+late 应判红', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 33. 产后专用菜 suitable_weeks 写回 [38,42]（不再是 [0,42] 占位）
  { const d = clone(); byId(d, 'recipe_048').suitable_weeks = [38, 42];
    ok('反例·产后专用菜 suitable_weeks 写回 [38,42] 应判红（应为 [0,42] 占位）', auditPostpartumPlacement(d).length > 0, '审计漏报'); }

  // 34. 对照（不误报）：混合菜 鸡汤（文案「适合孕中晚期和产后恢复」）保留 mid+late+nursing 时 P 审计不报
  { const d = clone();
    ok('对照·混合菜 recipe_011 鸡汤（孕中晚期 + 产后）保留 mid+late+nursing 时 P 审计 0 问题', auditPostpartumPlacement([byId(d, 'recipe_011')]).length === 0, '误报'); }

  // ===== P3-71 内置兜底 defaultRecipes（routes/diet.js）=====
  const cloneFb = () => JSON.parse(JSON.stringify(fallbackList));
  const fbByNameOf = (d, name) => d.find((r) => r.name === name);
  // 35. 兜底 玉米排骨汤 category 写回「主食」（修前口径）
  { const d = cloneFb(); fbByNameOf(d, '玉米排骨汤').category = '主食';
    ok('反例·兜底 玉米排骨汤 分类写回「主食」应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 36. 兜底 清炒菠菜 文案写回「补铁明星食材」（丢焯水提示）
  { const d = cloneFb(); fbByNameOf(d, '清炒菠菜').description = '补铁明星食材';
    ok('反例·兜底 清炒菠菜 文案写回「补铁明星食材」（丢焯水）应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 37. 兜底 干煸四季豆 文案写回「口感独特，下饭」（丢炒熟提示）
  { const d = cloneFb(); fbByNameOf(d, '干煸四季豆').description = '口感独特，下饭'; fbByNameOf(d, '干煸四季豆').special_notes = '';
    ok('反例·兜底 干煸四季豆 文案写回「口感独特，下饭」（丢炒熟）应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 38. 兜底 杂粮饭 文案写回「低GI，稳定血糖」
  { const d = cloneFb(); fbByNameOf(d, '杂粮饭').description = '低GI，稳定血糖';
    ok('反例·兜底 杂粮饭 文案写回「低GI，稳定血糖」应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 39. 兜底 清蒸鲈鱼 suitable_stage 写回全五阶段（修前口径）
  { const d = cloneFb(); fbByNameOf(d, '清蒸鲈鱼').suitable_stage = ['preparing', 'early', 'mid', 'late', 'nursing'];
    ok('反例·兜底 清蒸鲈鱼 suitable_stage 写回全五阶段应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 40. 兜底 玉米排骨汤 meals 写回 ['早餐','午餐','晚餐']（修前主食分类 deriveMeals 的推导结果）
  { const d = cloneFb(); fbByNameOf(d, '玉米排骨汤').meals = ['早餐', '午餐', '晚餐'];
    ok('反例·兜底 玉米排骨汤 meals 写回三餐（修前主食推导的餐别）应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 41. 兜底删掉一道（37 道）
  { const d = cloneFb(); d.pop();
    ok('反例·兜底删掉一道（37 道）应判红', auditFallback(d, real.data).length > 0, '审计漏报'); }
  // 42. 对照：干净兜底克隆 auditFallback 0 问题（不是恒红）
  { ok('对照·干净兜底克隆 auditFallback 0 问题（不是恒红）', auditFallback(cloneFb(), real.data).length === 0, '误报'); }

  // ===== P3-79 猪肝限量口径（与 verify_food_safety_data 的 F ⑨ 锚点对偶）=====
  // 43. recipe_004 contraindications 写回「猪肝维生素A含量高，每周不宜超过2次」（修前口径，与食材安全库「每次 20~50g」打架）
  { const d = clone(); byId(d, 'recipe_004').contraindications = '猪肝维生素A含量高，每周不宜超过2次';
    ok('反例·菠菜猪肝汤 contraindications 写回「每周不宜超过2次」应判红', auditFacts(d).length > 0, '审计漏报'); }
})();

// ===== P3-95 饮食指南页（DietView.vue）文案医学口径 =====
// 背景：DietView.vue 内嵌的「孕期食谱 / 月子餐 / 婴儿喂养 / 催奶食谱」四段硬编码文案长期没有套件守：
//   备孕宣称黑豆植物雌激素「提高受孕率」、把菠菜/胡萝卜/南瓜当补铁来源；孕晚期宣称「高锌食物助自然分娩」、
//   绿叶菜维K「防产后出血」、铜「动物肝脏防早产」；月子餐要求「忌盐」「绑缚带 24 小时」「米酒水代替水」；
//   婴儿喂养把「涨奶感」当奶量充足标准、辅食从 4 月龄开始并推荐果汁/菜水/米油；催奶食谱大量承诺「催乳圣品」
//   「显著增加乳汁」「下奶」并含酒酿/黄酒/通草配方。
// 依据：《中国居民膳食指南（2022）》备孕/孕期/哺乳期妇女膳食指南与婴幼儿喂养指南（满 6 月龄起加辅食、
//   首选强化铁米粉/肉泥、1 岁内不喝果汁）、WHO 婴幼儿喂养建议（生后 1 小时内开奶）、
//   美国儿科学会（AAP）安全睡眠建议（母婴同室、不同床）、产后收腹带临床共识（不推荐常规使用）、
//   哺乳期酒精/咖啡因/高汞鱼建议（酒精避免、咖啡因每天 <200mg、高汞鱼不吃）；猪肝限量沿用 P3-79 口径
//   （每次 20~50g、每周 1~2 次）。
// 本段只守文案口径（禁止功效承诺、保留遵医嘱/就医提示），不改数据、不改交互（boostCat 分类与折叠项 name 不变）。
const DIET_FORBIDDEN = [
  '孕前3-6个月开始调整饮食', '叶酸是第一优先级', '植物雌激素', '提高受孕率', '提高精子浓度和活力',
  '持续至孕3月', "tag:'安胎养胃'", "name:'板栗烧白菜', tag:'补DHA'", "tag:'新陈代谢'",
  "name:'水晶虾仁', tag:'补DHA'", '鳝鱼富含DHA', '钙含量翻倍', '多吃高锌食物助自然分娩',
  '绿叶蔬菜防产后出血', '动物肝脏防早产', '植物油坚果促脑发育', '高盐饮食（防水肿和高血压）',
  '前列腺素A', "tag:'抑血压'", '补虚+铜元素', '清洁肠胃', "tag:'利水催乳'", '少盐饮用对下肢水肿有缓解',
  "tag:'控血压'", '两者都属低GI根茎类', 'title="月子餐·42天科学调理"', '排毒修复', '净化(8-14天)',
  '养肝解毒', '忌放盐酱油醋', '绑缚带产后4-7天24小时绑', '米酒水1050ml', '米酒水1220ml', '（产后改米酒水）',
  '用米酒水焯去腥', '替代米酒水', '顺产连服7天', '每周2-3次', '每周2次补铁效果好', '猪肝100g',
  '催乳圣品', '显著增加乳汁', '经典催乳', '补血下奶', '补钙下奶', '开胃催乳', '通经下乳', '产前安胎产后通乳',
  '利水通乳', '补钙通乳', '通乳安神', '催乳补胶原', '加餐下奶', '奶水不足信号', '涨奶感 —— 妈妈要有涨奶的感觉',
  '一天5-6次纸尿裤，约300ml', '一周增150-250克', '坚持3天见效', '产后30分钟内', '同室同床', '4-6月·辅食初添',
  '最早不早于4月，最晚不晚于6月', "name:'胡萝卜汁'", "name:'苹果汁'", "name:'油菜水'", "name:'米油'",
  "name:'土豆泥', tag:'5M+'", '<span>4月</span>', '<span>5月</span>', '酒酿加水煮开', '连服3剂',
  '黄芪50g', '黄芪30g', '党参15g 山药15g', '乌骨鸡肉1000g', '葱姜盐酒', '浇黄酒', '加盐米酒',
  '黄酒一小杯', '通草10g 水1500ml', '木瓜750g 花生150g', '每日2-3次', '柿子、螃蟹、田螺等寒性食物',
];
const DIET_REQUIRED = [
  '每天补充叶酸 0.4mg', '不能替代补充剂', '瘦红肉、动物血、动物肝（每周≤50g）', '孕前3个月起至孕满3个月',
  '务必彻底煮熟再吃', '不能靠吃菜降压', '每天食盐不超过 5g', '每天咖啡因不超过 200mg',
  '每周2~3次低汞深海鱼', '产后1-7天', '没有「排毒」食谱', '不必忌盐', '收腹带不推荐常规使用',
  '不要用米酒水/黄酒代替水', '中药方剂·遵医嘱', '每次 20~50g、每周 1~2 次', '产后 1 小时内',
  '母婴同室、<strong>不同床</strong>', '不靠「涨奶感」判断', '出生 5 天后每天 ≥6 次小便', '生理性下降',
  '满月增重不足 600g 要就医评估', '满 6 月龄（出生满 180 天）', 'title="满6月龄·辅食初添"', '首选强化铁米粉',
  '1 岁内不喝果汁', "name:'胡萝卜泥'", "name:'苹果泥'", "name:'油菜泥'", "name:'猪肉泥'",
  '每天不超过 200mg（约 1~2 杯咖啡）', '高汞鱼：鲨鱼、旗鱼、方头鱼等尽量不吃', '哺乳期不建议吃',
  '药膳 · 遵医嘱', '不加黄酒', '不加米酒', '没有必须忌口的「寒性食物」',
];
function auditDietGuide(src) {
  const out = [];
  for (const s of DIET_FORBIDDEN) if (src.includes(s)) out.push('仍含旧文案: ' + s);
  for (const s of DIET_REQUIRED) if (!src.includes(s)) out.push('缺少锚点: ' + s);
  const lines = src.split('\n');
  for (const ln of lines) {
    const m = /ingredients:'([^']*)'/.exec(ln);
    if (!m) continue;
    if (/米酒|黄酒|料酒/.test(m[1])) out.push('配方食材仍含酒: ' + ln.trim().slice(0, 48));
    if (m[1].includes('通草') && !ln.includes('遵医嘱')) out.push('通草配方未标遵医嘱: ' + ln.trim().slice(0, 48));
  }
  const a = src.indexOf('const rawStageKey');
  const b = src.indexOf('const dietStageKey');
  const raw = a >= 0 && b > a ? src.slice(a, b) : '';
  if (raw.includes("'preparing'")) out.push('rawStageKey 仍返回 preparing（与折叠项 preconception 错位）');
  if (!raw.includes("'preconception'")) out.push('rawStageKey 未返回 preconception');
  return out;
}

(function p395() {
  const src = fs.readFileSync(DIET_VIEW, 'utf8');
  const has = (s) => src.includes(s);

  // 1. 备孕叶酸：补充剂 0.4mg、天然食物不能替代
  ok('P3-95① 备孕叶酸含「每天补充叶酸 0.4mg / 不能替代补充剂」，不再写「叶酸是第一优先级」',
    has('每天补充叶酸 0.4mg') && has('不能替代补充剂') && !has('叶酸是第一优先级'));
  // 2. 备孕铁来源：红肉/动物血/肝限量，不再把菠菜/胡萝卜/南瓜当补铁来源
  ok('P3-95② 备孕铁来源改「瘦红肉、动物血、动物肝（每周≤50g）」，删「猪肝、菠菜、胡萝卜、南瓜」补铁行',
    has('瘦红肉、动物血、动物肝（每周≤50g）') && !has('猪肝、菠菜、胡萝卜、南瓜') && !has('补铁</span><span>猪肝、菠菜'));
  // 3. 备孕豆制品：删「植物雌激素」「提高受孕率」
  ok('P3-95③ 备孕豆制品删「植物雌激素」「提高受孕率」宣称', !has('植物雌激素') && !has('提高受孕率'));
  // 4. 备孕男性：删「提高精子浓度和活力」
  ok('P3-95④ 备孕男性提示改戒烟戒酒/均衡饮食，删「提高精子浓度和活力」',
    !has('提高精子浓度和活力') && has('备孕男性同样要戒烟戒酒'));
  // 5. 孕早期叶酸时长
  ok('P3-95⑤ 孕早期叶酸时长写明「孕前3个月起至孕满3个月，每天0.4mg」',
    has('孕前3个月起至孕满3个月，每天0.4mg') && !has('持续至孕3月'));
  // 6. 孕早期：去「安胎」与板栗「补DHA」、鳕鱼豆腐羹「新陈代谢」
  ok('P3-95⑥ 孕早期删「安胎」「板栗补DHA」「新陈代谢」，标题改「少食多餐稳起步」',
    !has('安胎') && !has("name:'板栗烧白菜', tag:'补DHA'") && !has("tag:'新陈代谢'") &&
    has('孕早期（1-12周）·少食多餐稳起步'));
  // 7. 孕中期：鳝鱼/虾仁不吹「富含DHA」，芝麻酱拌菠菜不写「钙含量翻倍」
  ok('P3-95⑦ 孕中期删「鳝鱼富含DHA」「钙含量翻倍」，保留「务必彻底煮熟再吃」',
    !has('鳝鱼富含DHA') && !has('钙含量翻倍') && has('务必彻底煮熟再吃') && has('菠菜铁吸收率低'));
  // 8. 孕晚期营养素：去「高锌助自然分娩/维K防产后出血/铜防早产/亚油酸促脑发育」
  ok('P3-95⑧ 孕晚期营养素改铁/碘/DHA（每周2~3次低汞深海鱼），删高锌/维K/铜/亚油酸功效格',
    has('每周2~3次低汞深海鱼') && !has('多吃高锌食物助自然分娩') && !has('绿叶蔬菜防产后出血') &&
    !has('动物肝脏防早产') && !has('植物油坚果促脑发育') && !has('高锌食物'));
  // 9. 孕晚期禁忌病句
  ok('P3-95⑨ 孕晚期禁忌改「每天食盐不超过 5g / 每天咖啡因不超过 200mg」',
    has('每天食盐不超过 5g') && has('每天咖啡因不超过 200mg') && !has('高盐饮食（防水肿和高血压）'));
  // 10. 孕晚期功能宣称
  ok('P3-95⑩ 孕晚期删洋葱降压/海带抑血压/鲫鱼防早产/豆腐清洁肠胃/汤品催乳/芹菜控血压/南瓜低GI',
    !has('前列腺素A') && !has("tag:'抑血压'") && !has('补虚+铜元素') && !has('清洁肠胃') &&
    !has("tag:'利水催乳'") && !has("tag:'控血压'") && !has('两者都属低GI根茎类') &&
    has('不能靠吃菜降压') && has('下肢水肿突然加重或伴头痛、眼花要尽快就医'));
  // 11. 月子餐去「排毒/净化」
  ok('P3-95⑪ 月子餐删「42天科学调理 / 排毒修复 / 净化 / 养肝解毒 / 忌放盐酱油醋 / 绑缚带24小时」',
    !has('title="月子餐·42天科学调理"') && !has('排毒修复') && !has('净化(8-14天)') && !has('养肝解毒') &&
    !has('忌放盐酱油醋') && !has('绑缚带产后4-7天24小时绑') && has('title="月子餐·42天饮食安排（参考）"'));
  // 12. 月子餐总体原则
  ok('P3-95⑫ 月子餐原则改「不必忌盐 / 蔬果都吃 / 收腹带不推荐常规使用 / 不用米酒水黄酒」',
    has('没有「排毒」食谱') && has('不必忌盐') && has('收腹带不推荐常规使用') && has('不要用米酒水/黄酒代替水'));
  // 13. 米酒水配方清零
  ok('P3-95⑬ 月子餐配方清零米酒水（1050ml/1220ml/产后改米酒水/焯去腥/替代米酒水）',
    !has('米酒水1050ml') && !has('米酒水1220ml') && !has('（产后改米酒水）') && !has('用米酒水焯去腥') && !has('替代米酒水'));
  // 14. 生化汤改中药方剂·遵医嘱
  ok('P3-95⑭ 生化汤改「中药方剂·遵医嘱」，删「顺产连服7天」固定配方与剂量',
    has('中药方剂·遵医嘱') && !has('顺产连服7天') && !has('当归40g 川芎30g 桃仁25g'));
  // 15. 猪肝限量与 P3-79 一致
  ok('P3-95⑮ 月子餐猪肝限量统一为「每次 20~50g、每周 1~2 次」，删 100g / 每周2-3次 / 每周2次',
    has('每次 20~50g、每周 1~2 次') && !has('猪肝100g') && !has('每周2-3次') && !has('每周2次补铁效果好'));
  // 16. 通草与药材配方行级检查
  { const tcLines = src.split('\n').filter((l) => l.includes('ingredients:') && l.includes('通草'));
    const bad = tcLines.filter((l) => !l.includes('遵医嘱'));
    ok('P3-95⑯ 含通草的 ' + tcLines.length + ' 道配方逐行标「遵医嘱」，药材方（黄芪/党参/杜仲）标「药膳 · 遵医嘱」',
      tcLines.length >= 4 && bad.length === 0 && has('药膳 · 遵医嘱') && !has('黄芪50g') && !has('黄芪30g')); }
  // 17. 配方食材不含酒；酒酿蛋花汤明确哺乳期不建议
  { const alLines = src.split('\n').filter((l) => { const m = /ingredients:'([^']*)'/.exec(l); return m && /米酒|黄酒|料酒/.test(m[1]); });
    ok('P3-95⑰ 全部 ingredients 行不含米酒/黄酒/料酒；酒酿蛋花汤标「哺乳期不建议」',
      alLines.length === 0 && has('哺乳期不建议吃') && !has('黄酒一小杯')); }
  // 18. 催奶食谱去功效承诺
  { const oldTags = ['催乳圣品', '显著增加乳汁', '经典催乳', '补血下奶', '补钙下奶', '开胃催乳', '通经下乳',
      '产前安胎产后通乳', '利水通乳', '补钙通乳', '通乳安神', '催乳补胶原', '加餐下奶', '催乳'];
    // 「催乳」仅允许作为分类后缀「催奶食谱大全」「催奶」表述之外的旧 tag：这里检查旧 tag 串不残留
    const hit = ['催乳圣品', '显著增加乳汁', '经典催乳', '补血下奶', '补钙下奶', '开胃催乳', '通经下乳',
      '产前安胎产后通乳', '利水通乳', '补钙通乳', '通乳安神', '催乳补胶原', '加餐下奶'].filter((t) => has(t));
    ok('P3-95⑱ 催奶食谱 13 个旧功效 tag 清零（催乳圣品/显著增加乳汁/下奶/通乳…），改为「蛋白汤品」等中性表述',
      hit.length === 0 && has("tag:'蛋白汤品") && oldTags.length > 0); }
  // 19. 婴儿喂养：初乳 & 开奶 & 同室不同床
  ok('P3-95⑲ 初乳软化措辞、开奶改「产后 1 小时内」、哺乳改「母婴同室、不同床」',
    has('产后 1 小时内') && has('母婴同室、<strong>不同床</strong>') && !has('产后30分钟内') && !has('同室同床') &&
    !has('液体黄金') && has('第一针「天然疫苗」'));
  // 20. 五点法
  ok('P3-95⑳ 五点法删「涨奶感 / 睡约2小时 / 5-6次纸尿裤约300ml / 一周增150-250克」，改吞咽声/精神状态/≥6次/生理性下降',
    has('不靠「涨奶感」判断') && has('出生 5 天后每天 ≥6 次小便') && has('生理性下降') &&
    !has('涨奶感 —— 妈妈要有涨奶的感觉') && !has('一天5-6次纸尿裤，约300ml') && !has('一周增150-250克'));
  // 21. 奶水不足判断
  ok('P3-95㉑ 删「奶水不足信号 / 坚持3天见效」，改尿量+满月增重 600g + 找哺乳指导/儿科医生',
    has('满月增重不足 600g 要就医评估') && !has('奶水不足信号') && !has('坚持3天见效'));
  // 22. 辅食时机
  ok('P3-95㉒ 辅食时机改「满 6 月龄（出生满 180 天）」，删 4-6月/4月行/5月行/5M+，表内「首选强化铁米粉」',
    has('满 6 月龄（出生满 180 天）') && has('title="满6月龄·辅食初添"') && has('首选强化铁米粉') &&
    !has('4-6月·辅食初添') && !has('最早不早于4月，最晚不晚于6月') && !has('<span>4月</span>') &&
    !has('<span>5月</span>') && !has("tag:'5M+'"));
  // 23. 辅食形态与第一口
  ok('P3-95㉓ 辅食删果汁/菜水/米油，改胡萝卜泥/苹果泥/油菜泥/猪肉泥（1 岁内不喝果汁）',
    !has("name:'胡萝卜汁'") && !has("name:'苹果汁'") && !has("name:'油菜水'") && !has("name:'米油'") &&
    has("name:'胡萝卜泥'") && has("name:'苹果泥'") && has("name:'油菜泥'") && has("name:'猪肉泥'") && has('1 岁内不喝果汁'));
  // 24. 催奶宜忌
  ok('P3-95㉔ 催奶宜忌改「酒精 / 咖啡因每天不超过 200mg / 高汞鱼」，删「寒性食物」清单与药材堆砌',
    has('每天不超过 200mg（约 1~2 杯咖啡）') && has('高汞鱼：鲨鱼、旗鱼、方头鱼等尽量不吃') &&
    !has('柿子、螃蟹、田螺等寒性食物') && has('生冷蔬果、辣椒等无需刻意忌口'));
  // 25. 阶段键 bug：备孕横幅/折叠项错位
  ok('P3-95㉕ 阶段键修复：rawStageKey 备孕期返回 preconception（原 preparing 与折叠项/横幅键错位→回退孕中期）',
    /if \(w <= 0\) return 'preconception'/.test(src) && !/rawStageKey[\s\S]{0,400}'preparing'/.test(src) &&
    has('preconception: { name:\'备孕期\'') && has('<n-collapse-item name="preconception"'));
  // 26. 汇总审计：零命中
  ok('P3-95㉖ auditDietGuide(DietView.vue) 零问题（83 条禁用串 + 37 条必需锚点 + 行级规则）',
    auditDietGuide(src).length === 0, auditDietGuide(src).slice(0, 3).join(' ; '));
  // 27. 反例：写回旧文案必须判红
  ok('反例·P3-95 写回「叶酸是第一优先级」应判红', auditDietGuide(src.replace('每天补充叶酸 0.4mg', '叶酸是第一优先级')).length > 0);
  ok('反例·P3-95 写回「涨奶感 —— 妈妈要有涨奶的感觉」应判红', auditDietGuide(src + '\n涨奶感 —— 妈妈要有涨奶的感觉').length > 0);
  ok('反例·P3-95 写回「米酒水1220ml」配方应判红', auditDietGuide(src.replace('清水适量 红糖少许', '米酒水1220ml 红糖30g')).length > 0);
  ok('反例·P3-95 写回「4-6月·辅食初添」应判红', auditDietGuide(src.replace('满6月龄·辅食初添', '4-6月·辅食初添')).length > 0);
  ok('反例·P3-95 写回「催乳圣品」应判红', auditDietGuide(src.replace("tag:'蛋白汤品', ingredients:'鲫鱼1条 木瓜半颗", "tag:'催乳圣品', ingredients:'鲫鱼1条 木瓜半颗")).length > 0);
  ok('反例·P3-95 rawStageKey 写回 preparing 应判红', auditDietGuide(src.replace("if (w <= 0) return 'preconception'", "if (w <= 0) return 'preparing'")).length > 0);
})();

console.log('\n==== 结果：' + PASS + ' 通过 / ' + FAIL + ' 失败 ====');
process.exitCode = FAIL ? 1 : 0;
