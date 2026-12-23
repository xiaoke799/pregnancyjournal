const express = require('express');
const router = express.Router();
const db = require('../db');
const config = require('../config');
const fs = require('fs');
const path = require('path');
const logger = require('../logger');
// 推荐食谱「孕周 × 阶段」筛选口径（阶段换算 + 周窗/阶段双过滤）收在 services/diet-filter.js 一处：
// 2026-12-22（P3-67）week>42 的 nursing（产后）此前被周窗 week<=42 全部剔掉，服务端永远空池。
const { parseWeekValue, pickSpinWeek, weekToStage, matchesWeekStage } = require('../services/diet-filter');

let _recipesCache = null;
let _foodSafetyCache = null;

function _convertSafetyToByStage(safety) {
  const mapping = {
    safe:     { preparing: 'safe', early: 'safe', mid: 'safe', late: 'safe', nursing: 'safe' },
    caution:  { preparing: 'safe', early: 'caution', mid: 'caution', late: 'caution', nursing: 'safe' },
    avoid:    { preparing: 'caution', early: 'unsafe', mid: 'caution', late: 'caution', nursing: 'caution' },
    limit:    { preparing: 'limit', early: 'limit', mid: 'limit', late: 'limit', nursing: 'limit' },
  };
  return mapping[safety] || mapping.caution;
}

// 餐别归属（缺 meals 字段时的兜底推导）：保证三餐推荐只从对应餐别的菜里选
function deriveMeals(r) {
  const cat = r.category, name = r.name || '';
  if (cat === '早餐') return ['早餐'];
  if (cat === '主食') return (name.includes('粥') || name.includes('糊')) ? ['早餐', '晚餐'] : ['早餐', '午餐', '晚餐'];
  if (cat === '荤菜' || cat === '素菜' || cat === '汤品') return ['午餐', '晚餐'];
  return ['早餐', '午餐', '晚餐']; // 饮品 / 甜品
}

// 孕妇禁用食材集合（来自 food_safety_v3.json 的 avoid 项），用于服务端过滤，保证“推荐出去的菜孕妇都能吃”
let _avoidIngredientsCache = null;
function loadAvoidIngredients() {
  if (_avoidIngredientsCache) return _avoidIngredientsCache;
  const s = new Set();
  const p = path.join(config.ASSETS_DIR, 'food_safety_v3.json');
  if (fs.existsSync(p)) {
    try {
      const raw = JSON.parse(fs.readFileSync(p, 'utf-8'));
      for (const c of (raw.categories || [])) {
        for (const it of (c.items || [])) {
          if (it.safety === 'avoid') s.add(it.name);
        }
      }
    } catch (e) { logger.warn('diet', `loadAvoidIngredients - ${e.message}`); }
  }
  _avoidIngredientsCache = s;
  return s;
}

function loadRecipes() {
  if (_recipesCache) return _recipesCache;
  const filePath = path.join(config.ASSETS_DIR, 'recipes.json');
  logger.info('diet', `loadRecipes - loading from ${filePath}`);
  if (fs.existsSync(filePath)) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (e) {
      // 食谱知识库损坏：给空列表，别让整个饮食页 500
      logger.warn('diet', `loadRecipes - 解析失败，按空处理: ${e.message}`);
      _recipesCache = [];
      return _recipesCache;
    }
    _recipesCache = Array.isArray(raw) ? raw : (raw.recipes || []);
    logger.info('diet', `loadRecipes - loaded ${_recipesCache.length} recipes`);
  } else {
    logger.warn('diet', `loadRecipes - file not found at ${filePath}`);
    _recipesCache = [];
  }

  // 内置补充菜谱：按【名称】去重追加，而不是旧写法的「少于 30 条才整体补」。
  // 旧写法的坑：一旦数据文件超过 30 条，这 38 道经典家常菜会【静默消失】，
  // 随机池反而比原来更小（而且没有任何提示）。现在只要文件里没有同名菜谱就补上，
  // 文件里有同名（通常更详细）的则以文件为准。
  // 2026-12-22（P3-71）：这 38 道兜底菜的 分类 / 周窗 / 阶段 / 配料 / 文案 / 餐别 / 注意事项 与 data/recipes.json
  //   同名菜逐字段对齐（修前：玉米排骨汤分类写成主食、清蒸鲈鱼全五阶段、干煸四季豆没写炒熟、清炒菠菜没写焯水、
  //   10 道带「低GI，稳定血糖 / 补钙佳品 / 健脑益智 / 预防贫血 / 利尿消肿 / 补血养颜 / 润肺养颜」等旧文案（共 13 处），也没有 meals / special_notes）。
  //   兜底是主库的镜像，由 tools/verify/verify_recipes_data.js 的 G 段守（改主库同名菜时这里要跟着改）。
  const defaultRecipes = [
      // 主食
      { id: 'def_01', name: '小米粥', category: '主食', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['小米','水'], nutrition: '富含B族维生素，温和易消化', description: '养胃健脾的经典主食，孕吐期最容易入口', meals: ['早餐','晚餐'], special_notes: '血糖偏高者注意控制分量' },
      { id: 'def_02', name: '杂粮饭', category: '主食', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['大米','糙米','燕麦','红豆'], nutrition: '膳食纤维与B族维生素丰富', description: '粗细搭配，比白米饭更耐饿也更稳血糖', meals: ['早餐','午餐','晚餐'], special_notes: '妊娠糖尿病孕妈的优选主食' },
      { id: 'def_03', name: '南瓜馒头', category: '主食', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['南瓜','面粉','酵母'], nutrition: 'β-胡萝卜素与碳水', description: '颜色好看、甜味天然的松软主食', meals: ['早餐','午餐','晚餐'], special_notes: '自己蒸可控制糖量' },
      { id: 'def_04', name: '红薯粥', category: '主食', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['红薯','大米'], nutrition: '膳食纤维与β-胡萝卜素丰富', description: '通便效果温和，孕晚期尤其适合', meals: ['早餐','晚餐'], special_notes: '胃酸多者不宜空腹大量食用' },
      { id: 'def_05', name: '青菜面条', category: '主食', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['面条','青菜','鸡蛋'], nutrition: '清淡易消化的主食', description: '胃口差的时候，一碗就够了', meals: ['早餐','午餐','晚餐'], special_notes: '蛋要煮全熟，汤底少盐' },
      // 早餐
      { id: 'def_07', name: '燕麦牛奶粥', category: '早餐', suitable_weeks: [4,42], suitable_stage: ['early','mid','late','nursing'], ingredients: ['燕麦','牛奶','蜂蜜','坚果碎'], nutrition: '富含膳食纤维、钙质和B族维生素', description: '营养丰富的孕期早餐，预防便秘，补钙健骨', meals: ['早餐'], special_notes: '乳糖不耐受可用豆奶代替牛奶' },
      { id: 'def_08', name: '蔬菜鸡蛋饼', category: '早餐', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['鸡蛋','面粉','青菜','胡萝卜'], nutrition: '优质蛋白配蔬菜，营养均衡', description: '把蔬菜藏进饼里，适合不爱吃菜的孕妈', meals: ['早餐'], special_notes: '蛋液务必煎至完全凝固' },
      { id: 'def_09', name: '豆浆蒸饺', category: '早餐', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['豆浆','饺子','葱花'], nutrition: '植物蛋白、碳水', description: '豆浆配蒸饺，植物蛋白加碳水的经典早餐', meals: ['早餐'], special_notes: '豆浆要彻底煮沸；饺子选瘦肉蔬菜馅并蒸至熟透' },
      { id: 'def_10', name: '全麦面包', category: '早餐', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['全麦面粉','酵母','牛奶'], nutrition: '纤维与B族维生素优于白面包', description: '办公室抽屉里可以常备的主食', meals: ['早餐'], special_notes: '看配料表，全麦粉排第一位才是真全麦' },
      // 荤菜
      { id: 'def_11', name: '清蒸鲈鱼', category: '荤菜', suitable_weeks: [8,40], suitable_stage: ['mid','late','nursing'], ingredients: ['鲈鱼','姜片','葱段','蒸鱼豉油'], nutrition: '高蛋白低脂，富含DHA、EPA和不饱和脂肪酸', description: 'DHA含量丰富，促进胎儿大脑发育，适合孕中晚期', meals: ['午餐','晚餐'], special_notes: '建议每周食用2-3次，避免过度烹饪' },
      { id: 'def_12', name: '白切鸡', category: '荤菜', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['三黄鸡','姜','葱'], nutrition: '低脂优质蛋白', description: '清淡鲜美，去皮吃更低脂', meals: ['午餐','晚餐'], special_notes: '骨头带血是传统标准，孕期请煮到完全熟透' },
      { id: 'def_13', name: '番茄牛腩', category: '荤菜', suitable_weeks: [12,40], suitable_stage: ['mid','late'], ingredients: ['牛腩','番茄','洋葱','胡萝卜'], nutrition: '富含优质蛋白、铁和番茄红素', description: '补铁补蛋白，口感酸甜开胃，适合孕中晚期', meals: ['午餐','晚餐'], special_notes: '牛腩选择肥瘦相间的部位，炖煮至软烂' },
      { id: 'def_14', name: '虾仁蒸蛋', category: '荤菜', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['虾仁','鸡蛋','温水'], nutrition: '蛋白质与卵磷脂丰富', description: '口感嫩滑，孕吐期也能吃下', meals: ['午餐','晚餐'], special_notes: '蛋液要蒸至完全凝固，虾仁须熟透' },
      { id: 'def_15', name: '红烧排骨', category: '荤菜', suitable_weeks: [13,42], suitable_stage: ['mid','late'], ingredients: ['排骨','冰糖','姜','生抽'], nutrition: '钙磷与胶原蛋白', description: '补钙强骨的家常硬菜', meals: ['午餐','晚餐'], special_notes: '糖分与油脂偏高，每周 1-2 次' },
      // 素菜
      { id: 'def_17', name: '蒜蓉西兰花', category: '素菜', suitable_weeks: [4,42], suitable_stage: ['early','mid','late','nursing'], ingredients: ['西兰花','蒜末','盐','橄榄油'], nutrition: '富含叶酸、维生素C和膳食纤维', description: '叶酸补充好帮手，全孕期推荐素菜', meals: ['午餐','晚餐'], special_notes: '焯水30秒，保留更多营养' },
      { id: 'def_18', name: '清炒菠菜', category: '素菜', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['菠菜','蒜','盐'], nutrition: '铁与叶酸丰富', description: '补铁明星菜，记得先焯水', meals: ['午餐','晚餐'], special_notes: '先焯水去掉草酸，避免影响钙吸收' },
      { id: 'def_19', name: '麻婆豆腐', category: '素菜', suitable_weeks: [13,42], suitable_stage: ['mid','late'], ingredients: ['嫩豆腐','肉末','豆瓣酱','花椒'], nutrition: '植物蛋白与钙', description: '下饭神器，孕期记得点微辣', meals: ['午餐','晚餐'], special_notes: '孕期做微辣版，少放豆瓣酱与花椒' },
      { id: 'def_20', name: '蚝油生菜', category: '素菜', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['生菜','蚝油','蒜'], nutrition: '维生素与纤维，清爽解腻', description: '几分钟出锅的清爽小炒', meals: ['午餐','晚餐'], special_notes: '蚝油含钠，控制用量' },
      { id: 'def_21', name: '干煸四季豆', category: '素菜', suitable_weeks: [13,42], suitable_stage: ['mid','late'], ingredients: ['四季豆','肉末','蒜'], nutrition: '膳食纤维与植物蛋白', description: '一定要炒到完全熟透再吃', meals: ['午餐','晚餐'], special_notes: '四季豆必须彻底炒熟（半生含皂苷会中毒），家庭做法建议先焯水再炒' },
      { id: 'def_22', name: '醋溜白菜', category: '素菜', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['白菜','醋','干辣椒'], nutrition: '维生素C与水分充足', description: '酸香开胃，配肉菜解腻', meals: ['午餐','晚餐'], special_notes: '胃酸多者减少醋量' },
      // 汤品
      { id: 'def_06', name: '玉米排骨汤', category: '汤品', suitable_weeks: [8,40], suitable_stage: ['early','mid','late'], ingredients: ['玉米','排骨','胡萝卜','姜片'], nutrition: '富含蛋白质、钙和膳食纤维', description: '清甜滋补汤品，全孕期适用，开胃营养', meals: ['午餐','晚餐'], special_notes: '排骨焯水去血沫，汤更清澈' },
      { id: 'def_16', name: '清炖鸽子汤', category: '汤品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late'], ingredients: ['鸽子','枸杞','红枣','姜'], nutrition: '高蛋白低脂，滋补不燥', description: '比老母鸡汤更清爽的滋补汤', meals: ['午餐','晚餐'], special_notes: '撇去浮油；感冒发热时暂不食用' },
      { id: 'def_23', name: '冬瓜排骨汤', category: '汤品', suitable_weeks: [13,42], suitable_stage: ['mid','late'], ingredients: ['冬瓜','排骨','姜'], nutrition: '低脂利尿，蛋白质尚可', description: '孕晚期水肿的经典汤品', meals: ['午餐','晚餐'], special_notes: '少放盐更利于消肿' },
      { id: 'def_24', name: '紫菜蛋花汤', category: '汤品', suitable_weeks: [4,42], suitable_stage: ['early','mid','late','nursing'], ingredients: ['紫菜','鸡蛋','虾皮','葱花'], nutrition: '富含碘、钙和优质蛋白', description: '补钙补碘快手汤，适合全孕期日常饮用', meals: ['午餐','晚餐'], special_notes: '紫菜含碘较高，甲状腺疾病患者遵医嘱' },
      { id: 'def_25', name: '玉米胡萝卜汤', category: '汤品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['玉米','胡萝卜','瘦肉'], nutrition: '胡萝卜素与纤维', description: '天然甜味，孩子和孕妈都喜欢', meals: ['午餐','晚餐'], special_notes: '胡萝卜素为脂溶性，配少量油脂吸收更好' },
      { id: 'def_26', name: '山药鸡汤', category: '汤品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['山药','鸡腿','枸杞'], nutrition: '健脾益胃，温和滋补', description: '胃口差的时候喝它最舒服', meals: ['午餐','晚餐'], special_notes: '去皮鸡肉更清爽' },
      { id: 'def_27', name: '海带豆腐汤', category: '汤品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['海带','嫩豆腐','姜'], nutrition: '碘与钙同补', description: '清淡鲜甜，补碘补钙一步到位', meals: ['午餐','晚餐'], special_notes: '海带碘含量高，每周 2-3 次即可' },
      { id: 'def_28', name: '莲藕花生汤', category: '汤品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['莲藕','花生','排骨'], nutrition: '膳食纤维与不饱和脂肪', description: '清甜滋补，秋冬尤其合适', meals: ['午餐','晚餐'], special_notes: '花生过敏者禁用' },
      // 饮品
      { id: 'def_29', name: '鲜榨橙汁', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['橙子'], nutrition: '维生素C丰富', description: '维C补给，但别用它代替喝水', meals: ['早餐','午餐','晚餐'], special_notes: '果汁糖分吸收快，优先直接吃水果' },
      { id: 'def_30', name: '红豆水', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['红豆'], nutrition: '钾、膳食纤维', description: '红豆利水消肿，温和去水肿的饮品', meals: ['早餐','午餐','晚餐'], special_notes: '红豆提前浸泡 2 小时更易煮开花；煮豆水含少量淀粉，血糖偏高者适量' },
      { id: 'def_31', name: '柠檬蜂蜜水', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['柠檬','蜂蜜','温水'], nutrition: '缓解孕吐，补充维C', description: '晨起恶心的救急饮品', meals: ['早餐','午餐','晚餐'], special_notes: '蜂蜜含糖，血糖高者改用代糖或不加' },
      { id: 'def_32', name: '红枣枸杞茶', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['红枣','枸杞'], nutrition: '温润补气，日常代茶饮', description: '取代浓茶咖啡的日常热饮', meals: ['早餐','午餐','晚餐'], special_notes: '红枣含糖，糖尿病人少放；枸杞不宜过量' },
      { id: 'def_33', name: '牛奶', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['牛奶'], nutrition: '钙与优质蛋白的基础来源', description: '孕期每天两杯，钙基本就够了', meals: ['早餐','午餐','晚餐'], special_notes: '每日 300-500ml；乳糖不耐受可选舒化奶或酸奶' },
      { id: 'def_34', name: '酸奶', category: '饮品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['酸奶'], nutrition: '钙与益生菌', description: '比牛奶更友好的补钙选择', meals: ['早餐','午餐','晚餐'], special_notes: '选无糖或低糖款，看配料表避开"风味发酵乳"高糖产品' },
      // 甜品
      { id: 'def_35', name: '银耳莲子羹', category: '甜品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['银耳','莲子','红枣','冰糖'], nutrition: '胶质润燥，低脂甜品', description: '想吃甜的时候，它是更稳妥的选择', meals: ['早餐','午餐','晚餐'], special_notes: '银耳泡发不超过 4 小时，当天吃完' },
      { id: 'def_36', name: '水果沙拉', category: '甜品', suitable_weeks: [4,42], suitable_stage: ['early','mid','late','nursing'], ingredients: ['苹果','香蕉','草莓','酸奶'], nutrition: '富含维生素C、膳食纤维和益生菌', description: '清爽健康甜品，全孕期可作为加餐食用', meals: ['早餐','午餐','晚餐'], special_notes: '水果新鲜现切，避免久放' },
      { id: 'def_37', name: '红豆沙', category: '甜品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['红豆','冰糖'], nutrition: '铁与膳食纤维', description: '传统甜品，自己煮能控制糖量', meals: ['早餐','午餐','晚餐'], special_notes: '加糖适量，血糖高者减半' },
      { id: 'def_38', name: '蒸蛋羹', category: '甜品', suitable_weeks: [0,42], suitable_stage: ['preparing','early','mid','late','nursing'], ingredients: ['鸡蛋','温水','香油'], nutrition: '优质蛋白，嫩滑易消化', description: '最温和的一碗蛋白质', meals: ['早餐','午餐','晚餐'], special_notes: '加 1.5 倍温水过筛，蒸出来才嫩' },
    ];
  const existingNames = new Set(_recipesCache.map(r => r.name));
  const topUp = defaultRecipes.filter(r => !existingNames.has(r.name));
  if (topUp.length > 0) {
    logger.info('diet', `菜谱补齐: 数据文件 ${_recipesCache.length} 条，追加内置 ${topUp.length} 条`);
    _recipesCache = [..._recipesCache, ...topUp];
  }
  // 兜底：确保所有菜谱都有 meals 字段（兼容旧数据/内置兜底），避免三餐推荐逻辑因缺字段而取到 null
  _recipesCache = _recipesCache.map(r => r.meals ? r : ({ ...r, meals: deriveMeals(r) }));
  // 孕妇安全过滤：剔除含禁用食材的菜，保证推荐出去的菜孕妇都能吃
  const avoid = loadAvoidIngredients();
  if (avoid.size > 0) {
    const before = _recipesCache.length;
    _recipesCache = _recipesCache.filter(r => !(r.ingredients || []).some(i => avoid.has(i)));
    if (_recipesCache.length < before) logger.info('diet', `孕妇安全过滤：剔除 ${before - _recipesCache.length} 道含禁用食材的菜`);
  }
  logger.info('diet', `食谱池共 ${_recipesCache.length} 条`);
  return _recipesCache;
}

function loadFoodSafety() {
  if (_foodSafetyCache) return _foodSafetyCache;
  const filePath = path.join(config.ASSETS_DIR, 'food_safety_v3.json');
  logger.info('diet', `loadFoodSafety - loading from ${filePath}`);
  if (fs.existsSync(filePath)) {
    // 🔴 解析失败必须降级，不能让它冒到路由层：
    //    这一份 food_safety_v3.json 损坏（升级写坏 / 手工改错一个逗号）会让
    //    /diet/food-safety 与 /food-safety/search **每次都 500**，整个饮食页打不开；
    //    而同一个文件在 loadRecipes 与 dashboard.loadJsonFile 里都已经是「损坏→空」的降级口径，
    //    只有这里漏了 —— 三个读法不一致，坏一次就是一个模块永久不可用。
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    } catch (e) {
      logger.warn('diet', `loadFoodSafety - 解析失败，按空处理（饮食页仍可打开）: ${e.message}`);
      return { categories: [] };
    }
    // Normalize malformed categories data: some categories have {name, icon, items: [...]}
    // while others are flattened as {name, safety, note, safety_by_stage} directly in the array
    const rawCategories = raw.categories || [];
    logger.info('diet', `loadFoodSafety - raw categories count: ${rawCategories.length}`);
    const normalized = [];
    let currentCategory = null;

    for (const entry of rawCategories) {
      // If it has "items" array or has "icon", it's a proper category header
      if (entry.icon || (entry.items && Array.isArray(entry.items))) {
        if (currentCategory) normalized.push(currentCategory);
        currentCategory = {
          name: entry.name,
          icon: entry.icon || '🍽️',
          items: entry.items || [],
        };
      } else if (entry.name) {
        // Flattened item - belongs to current category
        if (!currentCategory) {
          currentCategory = { name: '其他', icon: '🍽️', items: [] };
        }
        currentCategory.items.push({
          name: entry.name,
          safety: entry.safety || 'caution',
          note: entry.note || '',
          safety_by_stage: entry.safety_by_stage || null,
        });
      }
    }
    if (currentCategory) normalized.push(currentCategory);

    // Also ensure each item has safety_by_stage
    for (const cat of normalized) {
      for (const item of cat.items) {
        if (!item.safety_by_stage && item.safety) {
          item.safety_by_stage = _convertSafetyToByStage(item.safety);
        }
      }
    }

    const totalItems = normalized.reduce((sum, cat) => sum + cat.items.length, 0);
    logger.info('diet', `loadFoodSafety - normalized: ${normalized.length} categories, ${totalItems} total items`);
    _foodSafetyCache = { categories: normalized };
  } else {
    logger.warn('diet', `loadFoodSafety - file not found at ${filePath}`);
    _foodSafetyCache = { categories: [] };
  }
  return _foodSafetyCache;
}

router.get('/diet/recipes', (req, res) => {
  try {
    const recipesData = loadRecipes();
    const allParam = req.query.all === 'true' || req.query.all === '1';

    if (allParam) {
      logger.info('diet', `GET /recipes - returning all ${recipesData.length} recipes`);
      return res.json({ code: 0, data: recipesData, message: 'success' });
    }

    const week = parseWeekValue(req.query.week);
    const stage = weekToStage(week);
    logger.info('diet', `GET /recipes - week=${week}, stage=${stage}, total recipes=${recipesData.length}`);

    const filteredRecipes = recipesData.filter(recipe => matchesWeekStage(recipe, week));

    logger.info('diet', `GET /recipes - filtered to ${filteredRecipes.length} recipes for stage=${stage}`);
    res.json({ code: 0, data: filteredRecipes, message: 'success' });
  } catch (error) {
    logger.error('diet', `GET /recipes error: ${error.message}`);
    res.json({ code: 1001, data: null, message: '获取食谱失败，请稍后重试' });
  }
});

router.post('/diet/spin', (req, res) => {
  try {
    const body = req.body || {};
    const week = pickSpinWeek(req.query.week, body.week);
    const stage = weekToStage(week);
    const recipesData = loadRecipes();
    logger.info('diet', `POST /spin - week=${week}, stage=${stage}`);

    const candidates = recipesData.filter(recipe => matchesWeekStage(recipe, week));

    if (candidates.length === 0) {
      logger.warn('diet', `POST /spin - no matching recipes for week=${week}, stage=${stage}`);
      return res.json({ code: 1001, data: null, message: '没有匹配的食谱' });
    }

    const randomIndex = Math.floor(Math.random() * candidates.length);
    logger.info('diet', `POST /spin - selected recipe "${candidates[randomIndex].name}" from ${candidates.length} candidates`);
    res.json({ code: 0, data: candidates[randomIndex], message: 'success' });
  } catch (error) {
    logger.error('diet', `POST /spin error: ${error.message}`);
    res.json({ code: 1001, data: null, message: '获取推荐食谱失败，请稍后重试' });
  }
});

router.get('/diet/food-safety', (req, res) => {
  try {
    const categoryRaw = req.query.category;
    const hasCategory = categoryRaw !== undefined && categoryRaw !== null;
    if (hasCategory && (typeof categoryRaw !== 'string' || !categoryRaw.trim())) {
      logger.warn('diet', 'GET /food-safety - invalid category query');
      return res.json({ code: 1001, data: null, message: '未找到该分类' });
    }
    const category = hasCategory ? categoryRaw.trim() : '';
    logger.info('diet', `GET /food-safety - category=${category || 'all'}`);
    const foodSafetyData = loadFoodSafety();
    const allCategories = foodSafetyData.categories || [];

    if (category) {
      const cat = allCategories.find(c => c.name === category);
      if (!cat) {
        logger.warn('diet', `GET /food-safety - category "${category}" not found`);
        return res.json({ code: 1001, data: null, message: '未找到该分类' });
      }
      const itemsWithStage = (cat.items || []).map(item => ({
        name: item.name,
        safety_by_stage: item.safety_by_stage || _convertSafetyToByStage(item.safety),
        note: item.note || '',
        image: item.image || null,
      }));
      logger.info('diet', `GET /food-safety - returned category "${cat.name}" with ${itemsWithStage.length} items`);
      return res.json({
        code: 0,
        data: [{ name: cat.name, icon: cat.icon, items: itemsWithStage }],
        message: 'success'
      });
    }

    const result = allCategories.map(cat => ({
      name: cat.name,
      icon: cat.icon,
      items: (cat.items || []).map(item => ({
        name: item.name,
        safety_by_stage: item.safety_by_stage || _convertSafetyToByStage(item.safety),
        note: item.note || '',
        image: item.image || null,
      })),
    }));

    logger.info('diet', `GET /food-safety - returned all ${result.length} categories`);
    res.json({ code: 0, data: result, message: 'success' });
  } catch (error) {
    logger.error('diet', `GET /food-safety error: ${error.message}`);
    res.json({ code: 1001, data: null, message: '获取食材安全信息失败，请稍后重试' });
  }
});

router.get('/diet/food-safety/search', (req, res) => {
  try {
    const keywordRaw = req.query.keyword;
    const keyword = typeof keywordRaw === 'string' ? keywordRaw.trim() : '';
    logger.info('diet', `GET /food-safety/search - keyword="${keyword}"`);
    if (!keyword) {
      logger.warn('diet', 'GET /food-safety/search - empty keyword');
      return res.json({ code: 1001, data: null, message: '请输入搜索关键词' });
    }
    const kw = keyword.toLowerCase();

    const foodSafetyData = loadFoodSafety();
    const scored = [];

    (foodSafetyData.categories || []).forEach(cat => {
      (cat.items || []).forEach(item => {
        const name = item.name || '';
        const aliases = Array.isArray(item.aliases) ? item.aliases : [];
        const note = item.note || '';
        const nameLower = String(name).toLowerCase();
        const aliasesLower = aliases.map(a => String(a || '').toLowerCase());
        const noteLower = String(note).toLowerCase();

        // 相关度打分：同名 > 别名同名 > 名称前缀 > 名称包含 > 别名包含 > 备注包含。
        // 「别名同名」必须排在「名称包含」之上 —— 用户搜「木耳」时要先看到「黑木耳」，
        // 而不是碰巧含这两个字的「木耳菜」。以前不排序、按分类顺序原样返回，就是这个毛病。
        // 英文/拼音别名按忽略大小写比较（DHA / dha 都能命中）。
        let score = 0;
        if (nameLower === kw) score = 100;
        else if (aliasesLower.some(a => a === kw)) score = 90;
        else if (nameLower.startsWith(kw)) score = 80;
        else if (nameLower.includes(kw)) score = 60;
        else if (aliasesLower.some(a => a.includes(kw))) score = 40;
        else if (noteLower.includes(kw)) score = 20;
        if (!score) return;

        scored.push({
          score,
          len: name.length, // 同分时名称短的优先（更接近用户要找的那个）
          item: {
            name,
            aliases,
            category: cat.name,
            safety_by_stage: item.safety_by_stage || _convertSafetyToByStage(item.safety),
            note,
            image: item.image || null,
          },
        });
      });
    });

    scored.sort((a, b) => (b.score - a.score) || (a.len - b.len));
    const results = scored.map(s => s.item);

    logger.info('diet', `GET /food-safety/search - found ${results.length} results for keyword="${keyword}"`);
    res.json({ code: 0, data: results, message: 'success' });
  } catch (error) {
    logger.error('diet', `GET /food-safety/search error: ${error.message}`);
    res.json({ code: 1001, data: null, message: '搜索食材失败，请稍后重试' });
  }
});

module.exports = router;
