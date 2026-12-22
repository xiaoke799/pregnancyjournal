<template>
  <div class="diet-view">
    <n-tabs v-model:value="activeTab" type="line" animated>
      <!-- ===== 原有：今日吃什么 ===== -->
      <n-tab-pane name="spin" tab="今日吃什么">
        <div class="spin-section">
          <div class="random-area">
            <div class="random-icon">🍳</div>
            <div class="random-title">不知道吃啥？</div>
            <n-button type="primary" size="large" round @click="doPick">
              🎲 推荐今日三餐
            </n-button>
          </div>

          <div v-if="recipesLoading" class="loading-hint">
            <n-spin size="small" />
            <span>食谱数据加载中...</span>
          </div>
          <div v-else-if="!hasMeals" class="no-meals-hint">
            点击按钮推荐今日三餐
          </div>
          <div v-else class="meals-result">
            <div v-for="m in mealList" :key="m.key" class="meal-card">
              <div class="meal-label">{{ m.label }}</div>
              <div class="meal-combo">
                <template v-for="slot in m.slots" :key="slot.type">
                  <div v-if="slot.recipe" class="combo-item">
                    <span class="combo-tag">{{ slot.icon }}{{ slot.type }}</span>
                    <span class="combo-name">{{ slot.recipe.name }}</span>
                    <span class="combo-desc">{{ slot.recipe.description }}</span>
                  </div>
                </template>
              </div>
            </div>
            <n-button block tertiary round @click="doPick" class="refresh-btn">
              🔄 换一组推荐
            </n-button>
          </div>
        </div>
      </n-tab-pane>

      <!-- ===== 原有：能不能吃 ===== -->
      <n-tab-pane name="safety" tab="能不能吃">
        <div class="safety-section">
          <div v-if="safetyLoading" class="loading-hint-center">
            <n-spin size="large" />
            <p>食物安全数据加载中...</p>
          </div>
          <template v-else>
          <n-input
            v-model:value="searchKeyword"
            placeholder="搜索 1000+ 种食物（如：螃蟹、咖啡、山楂）"
            clearable
            @keyup.enter="doSearch"
            @clear="clearSearch"
          >
            <template #prefix><AppIcon name="search" :size="16" /></template>
            <template #suffix>
              <span v-if="searchKeyword" class="search-hint" @click="doSearch">搜索</span>
            </template>
          </n-input>

          <div class="category-tabs">
            <div
              v-for="cat in categoryList"
              :key="cat.name"
              class="category-tab"
              :class="{ active: activeCategory === cat.name }"
              @click="selectCategory(cat.name)"
            >
              {{ cat.icon }} {{ cat.name }}
            </div>
          </div>

          <div v-if="searchResults.length > 0" class="food-list">
            <div class="food-list-title">搜索结果</div>
            <FoodSafetyCard
              v-for="item in searchResults"
              :key="item.name"
              :item="item"
              :current-stage="currentStage"
            />
          </div>

          <div v-else-if="activeCategoryData" class="food-list">
            <div class="food-list-title">{{ activeCategoryData.icon }} {{ activeCategoryData.name }}</div>
            <FoodSafetyCard
              v-for="item in activeCategoryData.items"
              :key="item.name"
              :item="item"
              :current-stage="currentStage"
            />
          </div>

          <div v-else class="empty-state">
            <div class="empty-text">请选择分类或搜索食物</div>
          </div>
          </template>
        </div>
      </n-tab-pane>

      <!-- ===== 新增：孕期食谱 ===== -->
      <n-tab-pane name="pregnancy-diet" tab="孕期食谱">
        <div class="guide-body">

          <!-- 智能推荐卡片 -->
          <div class="stage-banner" :class="'stage-' + dietStageKey">
            <h3>{{ currentDietStage.name }}</h3>
            <p>{{ currentDietStage.desc }}</p>
            <div class="stage-tags">
              <n-tag v-for="t in currentDietStage.nutrients" :key="t" size="small" round>{{ t }}</n-tag>
            </div>
          </div>

          <n-collapse :default-expanded-names="[dietStageKey]" accordion>
            <!-- 备孕期 -->
            <n-collapse-item name="preconception" title="备孕期·为宝宝准备最好的土壤">
              <div class="dg-tip dg-tip-pink">
                <span><strong>重点：</strong>孕前 3 个月开始调整饮食、每天补充叶酸 0.4mg（遵医嘱）；菠菜等天然食物中的叶酸吸收有限，不能替代补充剂。</span>
              </div>

              <div class="nutrient-grid">
                <div class="nut-item"><strong>叶酸</strong><small>每天 0.4mg（遵医嘱），预防神经管缺陷</small></div>
                <div class="nut-item"><strong>铁</strong><small>每天 20mg：红肉、动物血；动物肝每周≤50g</small></div>
                <div class="nut-item"><strong>蛋白质</strong><small>鱼蛋奶瘦肉豆制品</small></div>
                <div class="nut-item"><strong>黑豆</strong><small>优质植物蛋白，可替代部分红肉</small></div>
                <div class="nut-item"><strong>酸奶</strong><small>调节肠道菌群</small></div>
                <div class="nut-item"><strong>维生素C</strong><small>鲜枣猕猴桃，助铁吸收</small></div>
              </div>

              <h4 class="sec-title">女性推荐食物</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>类别</span><span>推荐</span><span>作用</span></div>
                <div class="ft-row"><span>叶酸来源</span><span>绿叶菜、芦笋、豆类、柑橘；每天再服 0.4mg 补充剂</span><span>天然叶酸不能替代补充剂</span></div>
                <div class="ft-row"><span>补铁</span><span>瘦红肉、动物血、动物肝（每周≤50g）</span><span>血红素铁吸收好</span></div>
                <div class="ft-row"><span>蛋白质</span><span>鱼、蛋、奶、瘦肉、豆腐</span><span>调节激素</span></div>
                <div class="ft-row"><span>豆制品</span><span>黑豆、黄豆、豆腐</span><span>优质植物蛋白，正常吃即可</span></div>
              </div>

              <div class="dg-tip dg-tip-yellow">
                <span>备孕男性同样要戒烟戒酒、控制体重、避免熬夜；均衡饮食即可，不必额外大剂量补叶酸。</span>
              </div>
            </n-collapse-item>

            <!-- 孕早期 -->
            <n-collapse-item name="early" title="孕早期（1-12周）·少食多餐稳起步">
              <div class="dg-tip dg-tip-pink">
                <span><strong>核心原则：</strong>不需要过度进补，正常均衡饮食即可。少食多餐应对孕吐。</span>
              </div>

              <div class="nutrient-grid">
                <div class="nut-item"><strong>叶酸</strong><small>孕前3个月起至孕满3个月，每天0.4mg</small></div>
                <div class="nut-item"><strong>DHA</strong><small>"脑黄金"，深海鱼核桃</small></div>
                <div class="nut-item"><strong>碘</strong><small>海带紫菜促脑发育</small></div>
                <div class="nut-item"><strong>碳水</strong><small>基础能量，缓解疲劳</small></div>
              </div>

              <h4 class="sec-title">推荐食谱</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in earlyRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" :type="r.tagType || 'default'" round>{{ r.tag }}</n-tag>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>

              <h4 class="sec-title">一日参考</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>时间</span><span>内容</span><span>说明</span></div>
                <div class="ft-row"><span>早餐</span><span>小米粥/面条 + 蛋 + 菜</span><span>易消化主食</span></div>
                <div class="ft-row"><span>加餐</span><span>酸奶/水果/坚果</span><span>少量补充能量</span></div>
                <div class="ft-row"><span>午餐</span><span>米饭 + 瘦肉/鱼 + 2种蔬菜</span><span>均衡营养</span></div>
                <div class="ft-row"><span>晚餐</span><span>粥/汤面 + 豆腐 + 菜</span><span>清淡易消化</span></div>
                <div class="ft-row"><span>睡前</span><span>温牛奶一杯</span><span>帮助睡眠</span></div>
              </div>
            </n-collapse-item>

            <!-- 孕中期 -->
            <n-collapse-item name="mid" title="孕中期（13-28周）·快速增长期">
              <div class="dg-tip dg-tip-green">
                <span>胎儿骨骼肌肉大脑快速发育期。重点：补铁防贫血、补钙强骨骼、优质蛋白+DHA。</span>
              </div>

              <div class="nutrient-grid">
                <div class="nut-item"><strong>铁</strong><small>猪血肝脏红肉</small></div>
                <div class="nut-item"><strong>钙</strong><small>牛奶豆制品虾皮</small></div>
                <div class="nut-item"><strong>DHA</strong><small>深海鱼核桃蛋黄</small></div>
                <div class="nut-item"><strong>膳食纤维</strong><small>红薯油菜土豆</small></div>
                <div class="nut-item"><strong>B族维生素</strong><small>全谷物瘦肉</small></div>
                <div class="nut-item"><strong>卵磷脂</strong><small>蛋黄大豆</small></div>
              </div>

              <h4 class="sec-title">推荐食谱</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in midRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" :type="r.tagType || 'default'" round>{{ r.tag }}</n-tag>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>

              <h4 class="sec-title">一日参考</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>时间</span><span>内容</span><span>说明</span></div>
                <div class="ft-row"><span>早餐</span><span>牛奶小米粥 + 全麦面包 + 蛋 + 水果</span><span>补钙蛋白</span></div>
                <div class="ft-row"><span>加餐</span><span>核桃/红枣 + 酸奶</span><span>健脑零食</span></div>
                <div class="ft-row"><span>午餐</span><span>米饭 + 猪血炖豆腐 + 菜 + 鲜奶玉米汤</span><span>补铁补钙</span></div>
                <div class="ft-row"><span>晚餐</span><span>杂粮饭 + 清蒸鱼/虾仁 + 菜</span><span>补DHA</span></div>
                <div class="ft-row"><span>睡前</span><span>红枣山药粥/温牛奶</span><span>安神助眠</span></div>
              </div>
            </n-collapse-item>

            <!-- 孕晚期 -->
            <n-collapse-item name="late" title="孕晚期（29-40周）·冲刺待产">
              <div class="dg-tip dg-tip-yellow">
                <span>胎儿迅速增重，为分娩储备能量。清淡少盐防水肿，主食粗细搭配，保证优质蛋白和蔬果；没有哪种食物能「助自然分娩」。</span>
              </div>

              <div class="nutrient-grid">
                <div class="nut-item"><strong>钙</strong><small>牛奶最佳来源</small></div>
                <div class="nut-item"><strong>铁</strong><small>红肉、动物血；动物肝每周≤50g</small></div>
                <div class="nut-item"><strong>锌</strong><small>瘦肉、坚果、海产品，正常吃即可</small></div>
                <div class="nut-item"><strong>碘</strong><small>碘盐、海带紫菜；甲状腺疾病遵医嘱</small></div>
                <div class="nut-item"><strong>纤维</strong><small>防便秘</small></div>
                <div class="nut-item"><strong>DHA</strong><small>每周2~3次低汞深海鱼（三文鱼、鳕鱼）</small></div>
              </div>

              <h4 class="sec-title">推荐食谱</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in lateRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" :type="r.tagType || 'default'" round>{{ r.tag }}</n-tag>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>

              <div class="dg-tip dg-tip-warn">
                <span><strong>少吃/避免：</strong>高盐腌制食品（每天食盐不超过 5g，防水肿和高血压）、含咖啡因饮料（每天咖啡因不超过 200mg）、烟酒、暴饮暴食。</span>
              </div>
            </n-collapse-item>

            <!-- 月子餐 -->
            <n-collapse-item name="postpartum" title="月子餐·42天饮食安排（参考）">
              <div class="dg-tip dg-tip-blue">
                <span>传统月子餐分四段安排：<strong>产后1-7天</strong> → 8-14天 → 15-30天 → 30-42天。没有「排毒」食谱，核心是均衡、足量蛋白、蔬果和水分；哺乳期不用米酒、黄酒烹调。</span>
              </div>

              <n-collapse>
                <n-collapse-item name="s1" title="第一阶段：产后1-7天 清淡易消化">
                  <div class="food-table">
                    <div class="ft-row ft-head"><span>时间</span><span>内容</span><span>说明</span></div>
                    <div class="ft-row"><span>加餐</span><span>小米粥 / 烂面条 / 蒸蛋</span><span>清淡、易消化、少油</span></div>
                    <div class="ft-row"><span>早餐</span><span>红豆汤 + 海带粥/芝麻小米粥</span><span>利尿消肿养胃</span></div>
                    <div class="ft-row"><span>午餐/晚餐</span><span>杂粮粥/软饭 + 瘦肉/鱼/蛋 + 焯水青菜</span><span>循序渐进，保证蛋白和蔬果</span></div>
                    <div class="ft-row"><span>点心</span><span>温热水果 / 牛奶 / 小份汤</span><span>补水、少量多餐</span></div>
                  </div>
                  <div class="dg-tip dg-tip-yellow">
                    <span>产后 1 周内饮食清淡、少量多餐；剖宫产排气后再从流食过渡到半流食。<strong>不要用米酒水/黄酒代替水</strong>——酒精会进入乳汁，哺乳期应避免。</span>
                  </div>
                </n-collapse-item>

                <n-collapse-item name="s2" title="第二阶段：产后8-14天 增加蛋白">
                  <div class="food-table">
                    <div class="ft-row ft-head"><span>时间</span><span>内容</span><span>说明</span></div>
                    <div class="ft-row"><span>早餐</span><span>杂粮粥 + 鸡蛋 + 少量动物肝（每周≤50g）</span><span>补铁补蛋白</span></div>
                    <div class="ft-row"><span>午餐</span><span>海带汤/乌鸡汤 + 素菜 + 杂粮饭</span><span>加入高蛋白食材</span></div>
                    <div class="ft-row"><span>晚餐</span><span>腐竹山药百合瘦肉汤 + 素菜 + 杂粮饭</span><span>增加滋补汤品</span></div>
                    <div class="ft-row"><span>晚上</span><span>水果 + 热鲜牛奶</span><span>补充维C钙质</span></div>
                  </div>
                  <div class="dg-tip dg-tip-pink">
                    <span>生化汤、杜仲等属中药方剂/药材，是否吃、吃多久要由中医师根据恶露、出血和哺乳情况决定，不要自行长期服用。</span>
                  </div>
                </n-collapse-item>

                <n-collapse-item name="s3" title="第三阶段：15-30天 基础进补">
                  <div class="food-table">
                    <div class="ft-row ft-head"><span>时间</span><span>内容</span></div>
                    <div class="ft-row"><span>早餐</span><span>杂粮粥 + 鱼汤/猪肚汤/鸡汤（任选）</span></div>
                    <div class="ft-row"><span>午餐</span><span>麻油杜仲猪腰/排骨汤 + 荤素搭配 + 五谷饭</span></div>
                    <div class="ft-row"><span>晚餐</span><span>清蒸鲈鱼/莲藕汤 + 荤素搭配 + 杂粮饭</span></div>
                    <div class="ft-row"><span>点心</span><span>红豆汤 + 姜丝麻油煎蛋 + 红枣燕窝</span></div>
                  </div>
                  <div class="dg-tip dg-tip-green">
                    <span>水果每天 200~350g 都可以吃。黄芪、当归、党参等药材入膳前请咨询中医师，恶露未净或感冒发热时不要自行加药材。</span>
                  </div>
                </n-collapse-item>

                <n-collapse-item name="s4" title="第四阶段：30-42天 强化进补">
                  <p style="color:#888;font-size:13px;margin-bottom:10px;">与第三阶段基本相同，保持高营养高蛋白摄入，逐步过渡到正常饮食。</p>
                  <div class="dg-tip dg-tip-blue">
                    <span><strong>月子餐总体原则：</strong>不必忌盐，每天食盐约 5g 即可；蔬菜水果、肉蛋奶豆都要吃，没有必须忌口的「寒性食物」。收腹带不推荐常规使用——不能瘦身、不能促恶露排出，剖宫产可遵医嘱短期固定伤口。</span>
                  </div>
                </n-collapse-item>
              </n-collapse>

              <h4 class="sec-title">核心月子食谱做法</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in postpartumRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" :type="r.tagType || 'default'" round>{{ r.tag }}</n-tag>
                  <p class="rcp-ingr">{{ r.ingredients }}</p>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>
            </n-collapse-item>
          </n-collapse>
        </div>
      </n-tab-pane>

      <!-- ===== 新增：婴儿喂养 ===== -->
      <n-tab-pane name="baby-feed" tab="婴儿喂养">
        <div class="guide-body baby-theme">

          <n-collapse :default-expanded-names="['b-newborn']" accordion>
            <!-- 新生儿 -->
            <n-collapse-item name="b-newborn" title="新生儿（0-1月）·初乳与开奶">
              <div class="dg-tip dg-tip-blue">
                <span><strong>初乳</strong> — 产后最初几天的乳汁量少、偏黄，富含免疫球蛋白和抗体，是宝宝的第一针「天然疫苗」，尽量让宝宝吃到。</span>
              </div>

              <h4 class="sec-title">开奶要点</h4>
              <ul class="plain-list">
                <li><strong>产后 1 小时内</strong>尽早开奶，让新生儿吸吮</li>
                <li>母婴同室、<strong>不同床</strong>（宝宝睡自己的婴儿床更安全），<strong>按需喂养</strong></li>
                <li>健康足月儿一般<strong>2-3小时喂一次</strong>，每天约<strong>8-12次</strong>，不必严格掐表</li>
                <li>即使乳房不胀也要及早让宝宝吸吮</li>
              </ul>

              <h4 class="sec-title">三种哺乳姿势</h4>
              <div class="pos-grid">
                <div class="pos-card"><strong>摇篮式</strong><p>坐直抱宝宝，后背靠前臂手掌托头颈，U形手托乳房。公开场合最理想。</p></div>
                <div class="pos-card"><strong>侧卧式</strong><p>侧卧床上，宝宝面对乳房。适合疲倦时、剖宫产妈妈。</p></div>
                <div class="pos-card"><strong>足球式</strong><p>宝宝抱在身体一侧面对乳房。适合剖宫产、乳房较大妈妈。</p></div>
              </div>

              <h4 class="sec-title">判断母乳充足（五点法）</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>#</span><span>判断标准</span></div>
                <div class="ft-row"><span>1</span><span>吃奶表现 —— 能听到吞咽声，吃完安静满足；不靠「涨奶感」判断，供需平衡后不涨奶也正常</span></div>
                <div class="ft-row"><span>2</span><span>吞咽声 —— 听到咕咚咕咚吞咽声</span></div>
                <div class="ft-row"><span>3</span><span>精神状态 —— 吃奶有力、醒时精神好</span></div>
                <div class="ft-row"><span>4</span><span>尿量 —— 出生 5 天后每天 ≥6 次小便，尿色清亮</span></div>
                <div class="ft-row"><span>5</span><span>体重增长 —— 出生 3-4 天有生理性下降，7-10 天恢复出生体重；之后每周约增 150-200g</span></div>
              </div>

              <div class="dg-tip dg-tip-info">
                <span>喂完奶后将宝宝趴在肩上轻拍后背打嗝，避免吐奶溢奶。</span>
              </div>
            </n-collapse-item>

            <!-- 1-3月 -->
            <n-collapse-item name="b-early" title="1-3月·哺乳进阶">
              <h4 class="sec-title">各月龄喂养频率</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>月龄</span><span>次数</span><span>间隔</span><span>每次时长</span></div>
                <div class="ft-row"><span>新生儿</span><span>10-12次</span><span>2-3h</span><span>5-15min</span></div>
                <div class="ft-row"><span>1-2月</span><span>8-10次</span><span>2.5-3h</span><span>10-20min</span></div>
                <div class="ft-row"><span>2-3月</span><span>6-8次</span><span>3-4h</span><span>15-20min</span></div>
                <div class="ft-row"><span>6月+</span><span>约5次</span><span>4-5h</span><span>20-30min</span></div>
              </div>

              <h4 class="sec-title">优质母乳怎么来</h4>
              <div class="two-col-box">
                <div class="col-box col-pink">
                  <strong>吃出来</strong>
                  <ul><li>充足碳水：米面杂粮土豆番薯</li><li>优质蛋白：鱼禽肉蛋奶豆</li><li>足够矿物质：瘦肉补铁、牛奶补钙</li><li>深色蔬果补维A，晒太阳补维D</li></ul>
                </div>
                <div class="col-box col-blue">
                  <strong>笑出来</strong>
                  <ul><li>压力和焦虑会影响泌乳反射，放松心情有助泌乳</li><li>家人多分担，妈妈尽量补觉</li><li>适量运动有助恢复，不会让乳汁变少或「变酸」</li></ul>
                </div>
              </div>

              <div class="dg-tip dg-tip-warn">
                <span><strong>最可靠的判断：</strong>尿量（出生 5 天后每天 ≥6 次）和体重增长（满月增重不足 600g 要就医评估）。<strong>追奶：</strong>勤吸吮（每天 8-12 次）、含乳姿势正确、妈妈多休息；有疑问尽早找哺乳指导或儿科医生，别只靠喝汤。</span>
              </div>
            </n-collapse-item>

            <!-- 辅食初添 4-6月 -->
            <n-collapse-item name="b-transition" title="满6月龄·辅食初添">
              <div class="dg-tip dg-tip-blue">
                <span><strong>添加时机：</strong>满 6 月龄（出生满 180 天）开始添加辅食，早产儿按矫正月龄；不要早于 4 月龄。常见信号：能靠坐、对大人吃饭感兴趣、推舌反射消失。</span>
              </div>

              <h4 class="sec-title">辅食添加时间表</h4>
              <div class="food-table">
                <div class="ft-row ft-head"><span>月龄</span><span>奶量</span><span>辅食</span></div>
                <div class="ft-row"><span>6月</span><span>700-900ml / 4-5次</span><span>1-2次/天 泥糊状</span></div>
                <div class="ft-row"><span>7月</span><span>600-800ml / 4次</span><span>2次/天 泥糊→碎末</span></div>
                <div class="ft-row"><span>6月</span><span>700-900ml / 4-5次</span><span>1-2次/天 泥糊状，首选强化铁米粉</span></div>
              </div>

              <h4 class="sec-title">推荐辅食</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in transitionRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" round>{{ r.tag }}</n-tag>
                  <p class="rcp-ingr">{{ r.ingredients }}</p>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>

              <div class="dg-tip dg-tip-green">
                <span>每次只添加一种新食物，观察3-5天无过敏再换下一种。第一口辅食用米粉糊。</span>
              </div>
            </n-collapse-item>

            <!-- 7-8月 -->
            <n-collapse-item name="b-growing" title="7-8月·辅食丰富">
              <div class="food-table">
                <div class="ft-row ft-head"><span>月龄</span><span>奶量</span><span>辅食</span></div>
                <div class="ft-row"><span>7月</span><span>600-800ml / 4次</span><span>2次/天 泥糊→碎末</span></div>
                <div class="ft-row"><span>8月</span><span>600-700ml / 3-4次</span><span>2-3次/天 碎末状</span></div>
              </div>
              <div class="dg-tip dg-tip-info">
                <span>满 6 月龄起就要<strong>优先补铁</strong>：强化铁米粉、红肉泥、肝泥（每周 1~2 次）都可以吃；7-8 月龄加蛋黄、鱼泥，质地从泥糊向碎末过渡。</span>
              </div>

              <h4 class="sec-title">推荐食谱</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in growingRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" round>{{ r.tag }}</n-tag>
                  <p class="rcp-ingr">{{ r.ingredients }}</p>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>
            </n-collapse-item>

            <!-- 9-12月 -->
            <n-collapse-item name="b-advanced" title="9-12月·辅食升级">
              <div class="food-table">
                <div class="ft-row ft-head"><span>月龄</span><span>奶量</span><span>辅食</span></div>
                <div class="ft-row"><span>9-10月</span><span>500-600ml / 3次</span><span>3次/天 碎丁状</span></div>
                <div class="ft-row"><span>11-12月</span><span>400-500ml / 2-3次</span><span>3餐+点心 小块状</span></div>
              </div>
              <div class="dg-tip dg-tip-blue">
                <span>辅食逐渐成为主食。可尝试<strong>手指食物</strong>（蒸软的胡萝卜条、西兰花等），锻炼自主进食。</span>
              </div>

              <h4 class="sec-title">推荐食谱</h4>
              <div class="recipe-grid">
                <div class="rcp-card" v-for="r in advancedRecipes" :key="r.name">
                  <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                  <n-tag size="tiny" round>{{ r.tag }}</n-tag>
                  <p class="rcp-ingr">{{ r.ingredients }}</p>
                  <p class="rcp-desc">{{ r.desc }}</p>
                </div>
              </div>
            </n-collapse-item>

            <!-- 催奶食谱 -->
            <n-collapse-item name="b-boost" title="催奶食谱大全">
              <div class="boost-cats">
                <n-radio-group v-model:value="boostCat" size="small">
                  <n-radio-button value="pig">猪蹄系列</n-radio-button>
                  <n-radio-button value="fish">鱼类系列</n-radio-button>
                  <n-radio-button value="chicken">禽肉类</n-radio-button>
                  <n-radio-button value="veg">素食谷物</n-radio-button>
                  <n-radio-button value="tips">宜忌速查</n-radio-button>
                </n-radio-group>
              </div>

              <!-- 猪蹄 -->
              <template v-if="boostCat === 'pig'">
                <div class="recipe-grid">
                  <div class="rcp-card" v-for="r in pigRecipes" :key="r.name">
                    <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                    <n-tag size="tiny" type="warning" round>{{ r.tag }}</n-tag>
                    <p class="rcp-ingr">{{ r.ingredients }}</p>
                    <p class="rcp-desc">{{ r.desc }}</p>
                  </div>
                </div>
              </template>

              <!-- 鱼类 -->
              <template v-if="boostCat === 'fish'">
                <div class="recipe-grid">
                  <div class="rcp-card" v-for="r in fishRecipes" :key="r.name">
                    <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                    <n-tag size="tiny" type="info" round>{{ r.tag }}</n-tag>
                    <p class="rcp-ingr">{{ r.ingredients }}</p>
                    <p class="rcp-desc">{{ r.desc }}</p>
                  </div>
                </div>
              </template>

              <!-- 禽肉 -->
              <template v-if="boostCat === 'chicken'">
                <div class="recipe-grid">
                  <div class="rcp-card" v-for="r in chickenRecipes" :key="r.name">
                    <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                    <n-tag size="tiny" type="success" round>{{ r.tag }}</n-tag>
                    <p class="rcp-ingr">{{ r.ingredients }}</p>
                    <p class="rcp-desc">{{ r.desc }}</p>
                  </div>
                </div>
              </template>

              <!-- 素食 -->
              <template v-if="boostCat === 'veg'">
                <div class="recipe-grid">
                  <div class="rcp-card" v-for="r in vegRecipes" :key="r.name">
                    <div class="rcp-name">{{ r.emoji }} {{ r.name }}</div>
                    <n-tag size="tiny" type="default" round>{{ r.tag }}</n-tag>
                    <p class="rcp-ingr">{{ r.ingredients }}</p>
                    <p class="rcp-desc">{{ r.desc }}</p>
                  </div>
                </div>
              </template>

              <!-- 宜忌 -->
              <template v-if="boostCat === 'tips'">
                <div class="two-col-box">
                  <div class="col-box col-green">
                    <strong>宜食物品</strong>
                    <ul><li>真正的「催奶」是宝宝勤吸吮 + 正确含乳 + 妈妈多休息、多喝水</li><li>每天保证鱼禽肉蛋奶豆等优质蛋白</li><li>蔬菜水果、全谷物都要吃，不必忌口</li><li>黄芪、当归、党参、通草等药材需中医师指导，不自行添加</li><li>喝汤记得吃肉、撇去浮油</li></ul>
                  </div>
                  <div class="col-box col-red">
                    <strong>忌食物品</strong>
                    <ul><li><strong>酒精</strong>：米酒、黄酒、酒酿都含酒精，哺乳期应避免</li><li><strong>咖啡因</strong>：每天不超过 200mg（约 1~2 杯咖啡），喝完隔 2 小时再喂</li><li>高汞鱼：鲨鱼、旗鱼、方头鱼等尽量不吃</li><li>大麦芽有回乳作用，想追奶时少吃</li><li>生冷蔬果、辣椒等无需刻意忌口，看宝宝和自己是否耐受</li></ul>
                  </div>
                </div>
              </template>
            </n-collapse-item>
          </n-collapse>
        </div>
      </n-tab-pane>
    </n-tabs>
  </div>
</template>

<script setup lang="ts">
import { ref, computed } from 'vue'
import {
  NTabs, NTabPane, NButton, NInput, NSpin, NCollapse, NCollapseItem,
  NTag, NRadioGroup, NRadioButton, useMessage,
} from 'naive-ui'
import { usePregnancyStore } from '@/stores/pregnancy'
import { getAllRecipes, getFoodSafety, searchFood } from '@/api/diet'
import AppIcon from '@/components/common/AppIcon.vue'
import FoodSafetyCard from '@/components/FoodSafetyCard.vue'

const pregnancyStore = usePregnancyStore()
const message = useMessage()

const activeTab = ref('spin')

// ─── 原有逻辑 ───
interface Recipe {
  id: string; name: string; category: string; suitable_weeks: number[]
  suitable_stage: string[]; ingredients: string[]; nutrition: string
  image: string | null; description: string; meals?: string[]
}
interface ComboSlot { type: string; icon: string; recipe: Recipe | null }
interface MealCombo { staple: Recipe|null; meat: Recipe|null; veggie: Recipe|null;
  soup: Recipe|null; drink: Recipe|null; dessert: Recipe|null }

const allRecipes = ref<Recipe[]>([])
const recipesLoading = ref(false)
const meals = ref<{breakfast:MealCombo;lunch:MealCombo;dinner:MealCombo}>({
  breakfast:{staple:null,meat:null,veggie:null,soup:null,drink:null,dessert:null},
  lunch:{staple:null,meat:null,veggie:null,soup:null,drink:null,dessert:null},
  dinner:{staple:null,meat:null,veggie:null,soup:null,drink:null,dessert:null},
})
const recentUsedIds = ref<Set<string>>(new Set())
const MAX_RECENT = 12

function clearRecentUsed() { recentUsedIds.value.clear() }
const hasMeals = computed(() => {
  const b=meals.value.breakfast,l=meals.value.lunch,d=meals.value.dinner
  return !!(b.staple||b.drink||l.staple||l.meat||d.staple||d.soup)
})
function buildSlots(combo:MealCombo):ComboSlot[] {
  const s:ComboSlot[]=[]
  if(combo.staple) s.push({type:'主食',icon:'🍚',recipe:combo.staple})
  if(combo.meat) s.push({type:'荤菜',icon:'🥩',recipe:combo.meat})
  if(combo.veggie) s.push({type:'素菜',icon:'🥬',recipe:combo.veggie})
  if(combo.soup) s.push({type:'汤品',icon:'🍲',recipe:combo.soup})
  if(combo.drink) s.push({type:'饮品',icon:'🥤',recipe:combo.drink})
  if(combo.dessert) s.push({type:'甜品',icon:'🍮',recipe:combo.dessert})
  return s
}
const mealList = computed(() => [
  { key:'breakfast',label:'🌅 早餐',combo:meals.value.breakfast,slots:buildSlots(meals.value.breakfast) },
  { key:'lunch',label:'☀️ 午餐',combo:meals.value.lunch,slots:buildSlots(meals.value.lunch) },
  { key:'dinner',label:'🌙 晚餐',combo:meals.value.dinner,slots:buildSlots(meals.value.dinner) },
].filter(m=>m.slots.length>0))

const currentWeek = computed(() => pregnancyStore.gestationalAge?.weeks ?? 20)
const currentStage = computed(() => {
  const w=currentWeek.value
  if(w<=0)return 'preparing';if(w<=13)return 'early';if(w<=27)return 'mid';if(w<=42)return 'late';return'nursing'
})

function filterByStage(recipes:Recipe[],stage:string):Recipe[]{return recipes.filter(r=>(r.suitable_stage||[]).includes(stage))}
function shuffle<T>(arr:T[]):T[]{return[...arr].sort(()=>Math.random()-0.5)}
function pickOneFromPool(pool:Recipe[],usedIds:Set<string>):Recipe|null{
  const a=pool.filter(r=>!usedIds.has(r.id));return a.length? a[Math.floor(Math.random()*a.length)] : null
}

function doPick(){
  if(!pregnancyStore.currentPregnancy){message.warning('请先在设置中完善孕期信息');return}
  if(allRecipes.value.length===0){message.error('食谱数据加载中，请稍后重试');return}
  let pool=filterByStage(allRecipes.value,currentStage.value)
  if(pool.length<15){
    const stages=['preparing','early','mid','late','nursing']
    const idx=stages.indexOf(currentStage.value);const extra:string[]=[]
    if(idx>0)extra.push(stages[idx-1]);if(idx<stages.length-1)extra.push(stages[idx+1])
    const expanded=allRecipes.value.filter(r=>(r.suitable_stage||[]).includes(currentStage.value)||(r.suitable_stage||[]).includes(extra[0])||(r.suitable_stage||[]).includes(extra[1]))
    if(expanded.length>pool.length)pool=expanded
  }
  if(pool.length<10)pool=[...allRecipes.value]
  const finalPool=pool.filter(r=>!recentUsedIds.value.has(r.id)).length>=10 ? pool.filter(r=>!recentUsedIds.value.has(r.id)) : pool
  const shuffled=shuffle(finalPool);const used=new Set<string>()
  const byCat=(cat:string)=>shuffled.filter(r=>r.category===cat)
  const pick=(...lists:Recipe[][])=>{
    for(const list of lists){const avail=list.filter(r=>r&&!used.has(r.id))
      if(avail.length>0){const r=avail[Math.floor(Math.random()*avail.length)];used.add(r.id);return r}}
    return null
  }
  // 餐别归属：以 recipes.json 的 meals 字段为准；缺字段时按分类兜底（兼容旧数据/兜底菜谱）
  const mealSet=(r:Recipe):string[]=>{
    if(Array.isArray(r.meals)&&r.meals.length) return r.meals
    const cat=r.category,n=r.name||''
    if(cat==='早餐') return ['早餐']
    if(cat==='主食') return (n.includes('粥')||n.includes('糊'))?['早餐','晚餐']:['早餐','午餐','晚餐']
    if(cat==='荤菜'||cat==='素菜'||cat==='汤品') return ['午餐','晚餐']
    return ['早餐','午餐','晚餐']
  }
  const byMeal=(m:string)=>shuffled.filter(r=>mealSet(r).includes(m))
  const isCat=(r:Recipe,cat:string)=>r.category===cat

  meals.value={
    breakfast:{
      staple:pick(byMeal('早餐')),
      meat:null,veggie:null,soup:null,
      drink:pick(byCat('饮品')),
      dessert:pick(byCat('甜品').filter(r=>/羹|汤圆|奶|糕|炖|沙|杯|泥/.test(r.name)),byCat('甜品'))
    },
    lunch:{
      staple:pick(byMeal('午餐').filter(r=>isCat(r,'主食')),byMeal('午餐')),
      meat:pick(byMeal('午餐').filter(r=>isCat(r,'荤菜'))),
      veggie:pick(byMeal('午餐').filter(r=>isCat(r,'素菜'))),
      soup:pick(byMeal('午餐').filter(r=>isCat(r,'汤品'))),
      drink:null,dessert:null
    },
    dinner:{
      staple:pick(byMeal('晚餐').filter(r=>isCat(r,'主食')),byMeal('晚餐')),
      meat:pick(byMeal('晚餐').filter(r=>isCat(r,'荤菜')&&r.id!==meals.value.lunch.meat?.id),byMeal('晚餐').filter(r=>isCat(r,'荤菜'))),
      veggie:pick(byMeal('晚餐').filter(r=>isCat(r,'素菜')&&r.id!==meals.value.lunch.veggie?.id),byMeal('晚餐').filter(r=>isCat(r,'素菜'))),
      soup:pick(byMeal('晚餐').filter(r=>isCat(r,'汤品')&&r.id!==meals.value.lunch.soup?.id),byMeal('晚餐').filter(r=>isCat(r,'汤品'))),
      drink:null,dessert:null
    }
  }
  ;[meals.value.breakfast.staple,meals.value.breakfast.drink,meals.value.breakfast.dessert,
    meals.value.lunch.staple,meals.value.lunch.meat,meals.value.lunch.veggie,meals.value.lunch.soup,
    meals.value.dinner.staple,meals.value.dinner.meat,meals.value.dinner.veggie,meals.value.dinner.soup]
    .filter(Boolean).forEach(r=>{recentUsedIds.value.add(r!.id)})
  if(recentUsedIds.value.size>MAX_RECENT){const arr=Array.from(recentUsedIds.value);recentUsedIds.value=new Set(arr.slice(arr.length-MAX_RECENT))}
}

interface FoodSafetyItem{name:string;safety_by_stage:Record<string,string>;note:string;image:string|null}
interface FoodSafetyCategory{name:string;icon:string;items:FoodSafetyItem[]}
const categoryList=ref<FoodSafetyCategory[]>([])
const safetyLoading=ref(false);const activeCategory=ref('')
const searchKeyword=ref('');const searchResults=ref<FoodSafetyItem[]>([])
const activeCategoryData=computed(()=>activeCategory.value?categoryList.value.find(c=>c.name===activeCategory.value)||null:null)
function selectCategory(n:string){activeCategory.value=n;searchResults.value=[];searchKeyword.value=''}
async function doSearch(){if(!searchKeyword.value.trim())return;try{const res:any=await searchFood(searchKeyword.value.trim());searchResults.value=res?.data||[];activeCategory.value=''}catch{message.error('搜索失败')}}
function clearSearch(){searchResults.value=[];searchKeyword.value=''}

async function loadAllRecipes(){recipesLoading.value=true;try{const res:any=await getAllRecipes();allRecipes.value=res?.data||[]}catch(e){console.error(e)}finally{recipesLoading.value=false}}
async function loadFoodSafety(){safetyLoading.value=true;try{const res:any=await getFoodSafety();categoryList.value=res?.data||[];if(categoryList.value.length>0)activeCategory.value=categoryList.value[0].name}catch(e){console.error(e);message.error('失败')}finally{safetyLoading.value=false}}

import { onMounted } from 'vue'
onMounted(()=>{loadAllRecipes();loadFoodSafety()})

// ─── 新增：孕期食谱 & 婴儿喂养 数据 ───

const rawStageKey = (() => {
  // 复用 useGestationalAge 的逻辑
  try {
    const w = pregnancyStore.gestationalAge?.weeks ?? 20
    if (w <= 0) return 'preconception'
    if (w <= 13) return 'early'
    if (w <= 27) return 'mid'
    if (w <= 42) return 'late'
    return 'postpartum'
  } catch { return 'mid' }
})()
const dietStageKey = ref(rawStageKey)

const currentDietStage = computed(() => {
  const map:Record<string,{name:string;desc:string;nutrients:string[]}> = {
    preconception: { name:'备孕期', desc:'为受孕和胎儿早期发育打下坚实基础', nutrients:['叶酸','铁','蛋白质','碘'] },
    early: { name:'孕早期（1-12周）', desc:'器官分化关键期，重点叶酸/DHA/碘', nutrients:['叶酸','DHA','碘','碳水'] },
    mid: { name:'孕中期（13-28周）', desc:'快速增长期，重点铁/钙/DHA/蛋白质', nutrients:['铁','钙','DHA','蛋白质','纤维'] },
    late: { name:'孕晚期（29-40周）', desc:'冲刺待产，重点钙/铁/碘/DHA', nutrients:['钙','铁','碘','DHA','纤维'] },
    postpartum: { name:'月子期', desc:'四阶段饮食参考，均衡恢复', nutrients:['蛋白质','钙','铁','纤维'] },
  }
  return map[dietStageKey.value] || map.mid
})

// ─── 孕期食谱数据 ───
interface SimpleRcp { emoji:string; name:string; tag:string; tagType?:'info'|'success'|'warning'|'error'|'default'; desc:string; ingredients?:string }

const earlyRecipes:SimpleRcp[]=[
  { emoji:'🥣', name:'猪肚大米粥', tag:'养胃易消化', desc:'清淡易消化，适合食欲不振时吃' },
  { emoji:'🥬', name:'香菇油菜', tag:'增强免疫', desc:'清淡爽口，增强抵抗力' },
  { emoji:'🍜', name:'番茄鸡蛋打卤面', tag:'缓解疲劳', desc:'番茄VC+卵磷脂，面条易消化' },
  { emoji:'🥬', name:'韭菜炒绿豆芽', tag:'开胃助消', desc:'清淡爽口，缓解孕早期食欲不振' },
  { emoji:'🌰', name:'板栗烧白菜', tag:'补充能量', desc:'板栗提供碳水和少量不饱和脂肪酸，配白菜清爽不腻' },
  { emoji:'🧈', name:'海带结烧豆腐', tag:'促进脑发育', desc:'海带补碘+豆腐植物蛋白' },
  { emoji:'🐟', name:'鳕鱼豆腐羹', tag:'低脂高蛋白', desc:'鳕鱼低脂高蛋白、豆腐补钙，易消化吸收' },
  { emoji:'🍋', name:'柠檬蜂蜜水', tag:'缓解孕吐', tagType:'success', desc:'温水泡柠檬片加少量蜂蜜，晨起恶心时小口喝' },
  { emoji:'🥣', name:'小米南瓜粥', tag:'养胃止吐', desc:'小米养胃、南瓜温和，孕吐期最容易被接受的一碗粥' },
  { emoji:'🥚', name:'虾皮蒸蛋羹', tag:'补钙易消化', desc:'蛋液加1.5倍温水过筛蒸10分钟，撒虾皮补钙' },
  { emoji:'🍪', name:'苏打饼干', tag:'随身备着', desc:'起床前先吃两片再起身，能明显减轻晨吐' },
  { emoji:'🥛', name:'姜汁撞奶', tag:'温中止呕', ingredients:'牛奶250ml 姜汁15ml 糖少许', desc:'牛奶加热到70℃左右冲入姜汁静置凝固，暖胃又缓解恶心' },
  { emoji:'🍜', name:'番茄牛腩面', tag:'开胃补铁', desc:'番茄酸甜开胃+牛腩补铁，煮至软烂更易入口' },
  { emoji:'🐟', name:'清蒸鲈鱼', tag:'少刺优质蛋白', desc:'鲈鱼刺少肉嫩，孕早期补充优质蛋白很合适' },
  { emoji:'🫐', name:'酸奶水果杯', tag:'补钙加餐', desc:'无糖酸奶加蓝莓草莓，补钙又能缓解便秘' },
]

const midRecipes:SimpleRcp[]=[
  { emoji:'🩸', name:'猪血炖豆腐', tag:'补铁补蛋白', tagType:'error', desc:'猪血含铁量高且吸收率好' },
  { emoji:'🦐', name:'水晶虾仁', tag:'优质蛋白', tagType:'info', desc:'虾仁低脂高蛋白，含少量 DHA；务必彻底煮熟再吃' },
  { emoji:'🌽', name:'鲜奶玉米汤', tag:'补钙', tagType:'success', desc:'牛奶补钙+玉米膳食纤维' },
  { emoji:'🐔', name:'竹笋炒鸡丝', tag:'低脂高蛋白', desc:'鸡肉优质蛋白+竹笋清爽' },
  { emoji:'🫘', name:'芸豆卷+红烧冬瓜', tag:'利水消肿', desc:'芸豆健脾+冬瓜消肿' },
  { emoji:'🥣', name:'牛奶小米粥', tag:'安神助眠', desc:'小米养胃+牛奶助眠' },
  { emoji:'🫒', name:'琥珀核桃', tag:'健脑益智', desc:'核桃富含卵磷脂和不饱和脂肪酸' },
  { emoji:'🍅', name:'番茄炒鸡蛋', tag:'健脑益智', desc:'经典搭配双重营养' },
  { emoji:'🥬', name:'油菜土豆粥', tag:'缓解便秘', desc:'富含膳食纤维促进肠道蠕动' },
  { emoji:'🍠', name:'红薯牛奶汁', tag:'润肠通便', desc:'红薯纤维+牛奶补钙' },
  { emoji:'🥣', name:'小米花生粥', tag:'补脑解压', desc:'小米安神+花生有益脂肪酸' },
  { emoji:'🐟', name:'清炒鳝鱼', tag:'优质蛋白', desc:'鳝鱼提供优质蛋白；务必炒熟炒透，DHA 主要靠低汞深海鱼' },
  { emoji:'🥩', name:'芦笋炒牛肉', tag:'补铁补叶酸', tagType:'error', ingredients:'牛里脊150g 芦笋200g', desc:'牛肉切薄片上浆快炒，芦笋焯水后同炒，铁+叶酸双补' },
  { emoji:'🥬', name:'芝麻酱拌菠菜', tag:'补钙', tagType:'success', desc:'菠菜焯水去草酸后拌芝麻酱补钙；菠菜铁吸收率低，补铁还得靠红肉、动物血' },
  { emoji:'🍗', name:'香菇滑鸡', tag:'增强免疫', desc:'鸡腿肉嫩滑，香菇提鲜，蛋白质与多糖兼顾' },
  { emoji:'🐟', name:'豆腐鲫鱼汤', tag:'优质蛋白', desc:'鲫鱼煎后加开水煮至奶白，配豆腐，汤鲜不腻' },
  { emoji:'🎃', name:'南瓜蒸排骨', tag:'补钙补锌', desc:'排骨腌入味后与南瓜块同蒸40分钟，清淡不油腻' },
  { emoji:'🥑', name:'三文鱼牛油果饭', tag:'补DHA', tagType:'info', ingredients:'三文鱼100g 牛油果半个 米饭1碗', desc:'三文鱼务必煎至全熟后与牛油果搭配，DHA与健康脂肪同补' },
  { emoji:'🍵', name:'红枣银耳莲子羹', tag:'润燥养颜', desc:'银耳泡发撕小朵，与莲子红枣炖至胶质浓稠；当天吃完不隔夜' },
  { emoji:'🥒', name:'虾皮炒西葫芦', tag:'补钙消肿', desc:'西葫芦水分足，虾皮补钙，孕期水肿者可常吃' },
]

const lateRecipes:SimpleRcp[]=[
  { emoji:'🫘', name:'小米黄豆粥', tag:'缓解便秘', desc:'黄豆植物蛋白+纤维' },
  { emoji:'🥐', name:'葱香花卷', tag:'储备热量', desc:'为分娩储备能量' },
  { emoji:'🧅', name:'洋葱炒鸡蛋', tag:'家常蛋白', desc:'鸡蛋提供优质蛋白；洋葱提味，但不能替代降压治疗，血压高请遵医嘱' },
  { emoji:'🥣', name:'海带黄豆粥', tag:'补碘', desc:'海带补碘、黄豆补植物蛋白；甲亢或需限碘者遵医嘱' },
  { emoji:'🐟', name:'清炖鲫鱼', tag:'优质蛋白', desc:'低脂高蛋白，炖烂后细心挑刺' },
  { emoji:'🧈', name:'滑炒豆腐', tag:'补钙', desc:'嫩滑易消化，豆腐含钙和植物蛋白' },
  { emoji:'🎃', name:'南瓜牛奶大米粥', tag:'补钙', desc:'南瓜甜糯+牛奶温润' },
  { emoji:'🥩', name:'金针肥牛', tag:'补蛋白', desc:'肥牛铁蛋白+金针菇纤维' },
  { emoji:'🥬', name:'蒜蓉空心菜', tag:'调肠胃', desc:'清热通便+蒜蓉杀菌' },
  { emoji:'🍊', name:'金橘菠菜豆浆', tag:'补VC', desc:'金橘菠菜VC+豆浆植物蛋白' },
  { emoji:'🍤', name:'青菜虾仁粥', tag:'增免疫', desc:'清淡鲜美储备体力' },
  { emoji:'🥣', name:'莲子大米粥', tag:'静心安神', desc:'缓解产前焦虑帮助安眠' },
  { emoji:'🫒', name:'冬瓜海带汤', tag:'清淡补碘', tagType:'info', ingredients:'冬瓜300g 海带结100g', desc:'少放盐清淡喝，海带补碘；下肢水肿突然加重或伴头痛、眼花要尽快就医' },
  { emoji:'🥬', name:'芹菜炒香干', tag:'补钙高纤', tagType:'success', desc:'芹菜含钾和膳食纤维，香干补钙；血压偏高仍要按医嘱监测，不能靠吃菜降压' },
  { emoji:'🐟', name:'红豆鲫鱼汤', tag:'优质蛋白', desc:'赤小豆提前泡2小时，与鲫鱼同炖至豆烂；孕晚期、产后都可作为普通汤品' },
  { emoji:'🍠', name:'蒸南瓜山药', tag:'适量当主食', tagType:'success', desc:'南瓜升糖较快，控糖时少吃几口并搭配蛋白质；山药可替代部分米饭，都不能替代控糖治疗' },
  { emoji:'🥗', name:'鸡胸肉沙拉', tag:'控体重', desc:'鸡胸肉煎熟切片配生菜番茄，油醋汁调味，控糖控重都合适' },
  { emoji:'🥣', name:'燕麦紫薯粥', tag:'通便', desc:'燕麦纤维+紫薯花青素，缓解孕晚期常见便秘' },
  { emoji:'🍐', name:'莲子百合甜汤', tag:'润肺助眠', desc:'莲子去芯与百合炖软，睡前一小时少量食用' },
  { emoji:'🍚', name:'糙米红豆饭', tag:'稳定血糖', desc:'糙米红豆按2:1混煮，咀嚼感强、升糖慢，正餐主食优选' },
]

const postpartumRecipes:SimpleRcp[]=[
  { emoji:'🍵', name:'生化汤', tag:'中药方剂·遵医嘱', tagType:'warning', ingredients:'当归 川芎 桃仁 炮姜 甘草（具体配伍遵医嘱）', desc:'属中药方剂，不是人人适用：恶露多、出血多、剖宫产或哺乳期用药前必须先咨询中医师，不要自行照方连服 7 天。' },
  { emoji:'🍵', name:'红枣汤', tag:'家常饮品', tagType:'warning', ingredients:'红枣5颗 清水300ml', desc:'红枣划口加水煮软即可，不替代白水；不要用米酒水。' },
  { emoji:'🍚', name:'四神粥', tag:'月子基础', tagType:'success', ingredients:'薏仁100g 通心莲50g 茨实10g 山药50g', desc:'所有材料熬成粥，健脾养胃是月子餐的基础粥品。' },
  { emoji:'🍡', name:'甜糯米粥', tag:'少量吃', tagType:'default', ingredients:'糯米50g 水适量 桂圆5粒 红糖10g', desc:'煮软后少量吃；糯米难消化、红糖糖分高，血糖偏高者少吃。' },
  { emoji:'🫘', name:'红豆汤', tag:'加餐', tagType:'error', ingredients:'红豆70g 带皮老姜10g 清水适量 红糖少许', desc:'泡8小时后高压锅25-35分钟至开花，当加餐喝，少放糖。' },
  { emoji:'🍖', name:'麻油猪肝', tag:'每周1~2次', tagType:'success', ingredients:'猪肝30g 老姜5片 麻油1勺', desc:'猪肝焯去血水后快炒至全熟。维生素A含量高，每次 20~50g、每周 1~2 次即可，不要天天吃。' },
  { emoji:'🌰', name:'麻油腰花', tag:'产后第1-2周', tagType:'default', ingredients:'猪腰1副 老姜5片 麻油2勺', desc:'猪腰切花刀去筋膜，用姜片清水焯去腥后快炒；腰子要全熟但不要久炒。' },
  { emoji:'🦴', name:'杜仲腰花汤', tag:'药膳·遵医嘱', tagType:'info', ingredients:'猪腰1副 杜仲10g 红枣5颗', desc:'杜仲先煮20分钟取汁，再下腰花煮至全熟；属药膳，建议先咨询中医师。' },
  { emoji:'🐔', name:'麻油鸡', tag:'产后第2周起', tagType:'success', ingredients:'土鸡半只 老姜10片 麻油3勺', desc:'姜片爆香后下鸡块炒至微黄，加开水焖煮40分钟；哺乳期不加米酒，用高汤或清水即可。' },
  { emoji:'🍜', name:'麻油面线', tag:'主食', tagType:'default', ingredients:'面线1把 麻油1勺 老姜2片 鸡蛋1个', desc:'面线煮软捞出，麻油煎蛋加姜丝拌入，是月子里的经典主食。' },
  { emoji:'🥣', name:'十全大补汤', tag:'气血双补', tagType:'warning', ingredients:'十全大补药包1份 鸡肉或排骨500g', desc:'药材与肉同炖1.5小时，恶露未净或感冒发热时暂不食用，服用前建议咨询医生。' },
  { emoji:'🧄', name:'姜醋猪脚蛋', tag:'高蛋白高脂 · 适量', tagType:'success', ingredients:'猪脚1只 甜醋500ml 老姜200g 鸡蛋4个', desc:'猪脚焯水后与姜、甜醋同煲2小时，鸡蛋煮熟去壳同泡；甜醋含糖高、猪脚脂肪多，少量吃，胃酸多、血糖偏高者少吃。' },
  { emoji:'🍲', name:'木瓜排骨汤', tag:'蛋白汤品', tagType:'success', ingredients:'青木瓜半个 排骨400g 花生30g', desc:'排骨焯水后与花生先炖1小时，再下木瓜块煮20分钟，撇去浮油喝；没有「通乳」证据，奶量靠勤吸吮。' },
  { emoji:'🥕', name:'山药排骨汤', tag:'健脾养胃', tagType:'default', ingredients:'山药200g 排骨400g 枸杞10g', desc:'排骨炖40分钟后加山药再煮20分钟，产后脾胃虚弱者很适合。' },
  { emoji:'🐟', name:'通草鲫鱼汤', tag:'含通草 · 遵医嘱', tagType:'success', ingredients:'鲫鱼1条 通草6g 姜3片', desc:'通草属中药材，哺乳期用前请咨询中医师；喝汤主要补水分和蛋白，记得吃鱼肉。' },
  { emoji:'🌿', name:'八珍汤', tag:'气血双补', tagType:'warning', ingredients:'八珍药包1份 乌鸡半只', desc:'药材与乌鸡炖1.5小时，属药膳，恶露异常或发热时停用并咨询医生。' },
  { emoji:'🍚', name:'黄豆糙米粥', tag:'每日主食', tagType:'default', ingredients:'黄豆30g 糙米60g 红枣3颗', desc:'黄豆提前泡4小时与糙米同煮至软烂，纤维丰富有助产后排便。' },
  { emoji:'🥬', name:'菠菜猪肝汤', tag:'补铁 · 适量', tagType:'error', ingredients:'菠菜150g 猪肝30g 姜2片', desc:'猪肝先焯水，菠菜焯水去草酸后同煮；猪肝每次 20~50g、每周 1~2 次即可。' },
  { emoji:'🍵', name:'红枣桂圆小米粥', tag:'加餐', tagType:'default', ingredients:'小米60g 红枣5颗 桂圆肉10g', desc:'小米先煮20分钟再加红枣桂圆煮10分钟；桂圆含糖高，血糖偏高者少放；恶露突然增多请及时就医。' },
  { emoji:'🥛', name:'花生牛奶炖蛋', tag:'加餐', tagType:'info', ingredients:'牛奶250ml 鸡蛋2个 花生碎20g', desc:'蛋液与温牛奶按1:1.5调匀过筛，小火蒸10分钟，撒花生碎，补钙又补蛋白。' },
]

// ─── 婴儿辅食数据 ───
const transitionRecipes:SimpleRcp[]=[
  { emoji:'🍚', name:'米粉糊', tag:'第一口辅食', ingredients:'婴儿米粉1勺 温水适量', desc:'温水调成稀糊状，初次从1勺开始逐渐加量' },
  { emoji:'🥕', name:'胡萝卜泥', tag:'6M+', ingredients:'胡萝卜1根', desc:'去皮切块蒸熟压成细泥，加少量温水或母乳调稀' },
  { emoji:'🍎', name:'苹果泥', tag:'6M+', ingredients:'新鲜苹果半个', desc:'去皮去核蒸软或直接刮成泥；1 岁内不喝果汁' },
  { emoji:'🥬', name:'油菜泥', tag:'6M+', ingredients:'嫩油菜叶20g', desc:'焯水后切碎压泥，拌入米粉糊；菜水营养少，不推荐' },
  { emoji:'🥔', name:'土豆泥', tag:'6M+', ingredients:'土豆半个', desc:'去皮切块蒸熟压成细腻泥状，加少量温水或母乳' },
  { emoji:'🥚', name:'蛋黄泥', tag:'6M+ 注意过敏', ingredients:'鸡蛋1个', desc:'煮熟取蛋黄碾碎调糊，初次只喂1/8个观察3天' },
  { emoji:'🎃', name:'南瓜泥', tag:'6M+', ingredients:'南瓜100g', desc:'蒸熟压成细腻泥状，天然甜味最容易接受' },
  { emoji:'🥦', name:'西兰花泥', tag:'6M+', ingredients:'西兰花嫩花球50g', desc:'蒸熟后压泥过筛，含叶酸与维生素C' },
  { emoji:'🍐', name:'梨泥', tag:'6M+ 润燥', ingredients:'雪梨半个', desc:'蒸熟后压泥，比生梨温和，适合刚开始加辅食的宝宝' },
  { emoji:'🍌', name:'香蕉泥', tag:'6M+', ingredients:'熟香蕉半根', desc:'用勺直接压泥即可，无需加热，注意选熟透的' },
  { emoji:'🥩', name:'猪肉泥', tag:'补铁优先', ingredients:'瘦猪肉20g', desc:'煮熟后剁成细泥拌入米粉糊；满 6 月龄起就可以吃红肉补铁' },
]

const growingRecipes:SimpleRcp[]=[
  { emoji:'🐟', name:'鲜鱼泥', tag:'优质蛋白', ingredients:'鳕鱼/鲈鱼肉30g', desc:'隔水蒸熟压成泥，可加入少量米汤调稀' },
  { emoji:'🥩', name:'肝泥', tag:'补铁', ingredients:'新鲜猪肝/鸡肝20g', desc:'去筋膜煮熟压碎过筛拌入米粉或粥，每周≤2次' },
  { emoji:'🥬', name:'蔬菜粥', tag:'', ingredients:'大米30g 青菜叶20g', desc:'大米煮烂粥，青菜焯水切碎末拌入再煮2分钟' },
  { emoji:'🥚', name:'蛋黄羹', tag:'8M+', ingredients:'鸡蛋1个 温水适量', desc:'蛋黄打散加1.5倍温水搅匀过筛，小火蒸8-10分钟' },
  { emoji:'🍗', name:'鸡肉泥', tag:'8M+', ingredients:'鸡胸肉30g', desc:'姜片煮熟剁成肉末加少量汤调成泥状' },
  { emoji:'🥣', name:'山药红枣粥', tag:'8M+', ingredients:'山药30g 红枣3颗 大米30g', desc:'山药切丁红枣去核切碎同煮至软烂约40分钟' },
  { emoji:'🥬', name:'猪肝菠菜泥', tag:'8M+ 补铁', ingredients:'猪肝20g 菠菜20g', desc:'猪肝煮熟去筋膜压碎，菠菜焯水切末，拌入米糊，每周1-2次' },
  { emoji:'🧈', name:'豆腐鸡蛋羹', tag:'8M+', ingredients:'嫩豆腐30g 蛋黄1个', desc:'豆腐压碎与蛋黄加温水调匀，蒸10分钟至完全凝固' },
  { emoji:'🐟', name:'三文鱼土豆泥', tag:'8M+ 补DHA', ingredients:'三文鱼30g 土豆半个', desc:'三文鱼蒸熟仔细挑刺压碎，与土豆泥拌匀' },
  { emoji:'🍅', name:'番茄鳕鱼粥', tag:'8M+', ingredients:'鳕鱼30g 番茄半个 大米30g', desc:'番茄去皮切碎与米同煮，鳕鱼蒸熟挑刺后拌入' },
  { emoji:'🎃', name:'南瓜小米粥', tag:'8M+', ingredients:'南瓜50g 小米30g', desc:'小米先煮20分钟再加南瓜丁煮至软烂，好消化不胀气' },
]

const advancedRecipes:SimpleRcp[]=[
  { emoji:'🍜', name:'疙瘩汤', tag:'9M+ 主食', ingredients:'面粉50g 鸡蛋1个 青菜20g', desc:'面粉搅小面疙瘩水开下锅煮3-5分钟打入蛋花加青菜' },
  { emoji:'🥬', name:'碧菠浓汤', tag:'9M+', ingredients:'菠菜50g 土豆半个', desc:'菠菜焯水去草酸切碎，土豆蒸熟压泥加水煮浓汤' },
  { emoji:'🍠', name:'红薯粥', tag:'9M+', ingredients:'红薯半个 大米30g', desc:'红薯切丁与大米同煮至软烂约40分钟' },
  { emoji:'🐟', name:'鱼丝烩粟米', tag:'10M+', ingredients:'鱼肉50g 嫩玉米30g 鸡蛋半个', desc:'鱼肉撕丝玉米煮熟，煮沸淋入蛋液搅成蛋花' },
  { emoji:'🥩', name:'豌豆牛肉粥', tag:'10M+', ingredients:'牛肉末20g 豌豌豆20g 大米30g', desc:'豌豆煮烂压泥，八成熟加牛肉末搅匀煮熟' },
  { emoji:'🐟', name:'清蒸鱼饼', tag:'11M+', ingredients:'鱼肉80g 鸡蛋半个 面粉少许', desc:'鱼肉剁泥加蛋液面粉搅拌上劲做成小饼蒸12-15分钟' },
  { emoji:'🍝', name:'番茄肉末面', tag:'11M+', ingredients:'婴儿面条30g 番茄半个 猪肉末20g', desc:'番茄去皮切碎炒散肉末加番茄汁煮开下面条' },
  { emoji:'🍚', name:'胡萝卜肉末软饭', tag:'10M+', ingredients:'软饭1小碗 胡萝卜30g 猪肉末20g', desc:'肉末炒散加胡萝卜碎炒软，拌入偏软的米饭' },
  { emoji:'🍄', name:'香菇鸡肉粥', tag:'10M+', ingredients:'香菇1朵 鸡胸肉20g 大米30g', desc:'香菇切极碎与米同煮，鸡肉煮熟撕成细丝拌入' },
  { emoji:'🐟', name:'三文鱼蔬菜饼', tag:'11M+ 手指食物', ingredients:'三文鱼50g 土豆半个 西兰花20g', desc:'全部蒸熟压泥拌匀捏成小饼，平底锅少油两面煎定型' },
  { emoji:'🎃', name:'蛋黄南瓜面', tag:'10M+', ingredients:'南瓜50g 蛋黄1个 婴儿面条20g', desc:'南瓜蒸熟压泥加水煮开，下面条与蛋黄液煮至浓稠' },
  { emoji:'🥩', name:'牛肉蔬菜粥', tag:'11M+ 补铁', ingredients:'牛肉末20g 青菜20g 大米30g', desc:'牛肉末用少量水打散后下锅，加青菜碎煮至软烂' },
]

// ─── 催奶食谱 ───
const boostCat = ref('pig')

const pigRecipes:SimpleRcp[]=[
  { emoji:'🍖', name:'猪蹄黄豆汤', tag:'蛋白汤品 · 撇油', ingredients:'猪蹄1只 黄豆60g 黄花菜30g', desc:'炖至软烂后少盐调味、撇去浮油；喝汤也吃肉，不必连续多日只喝这一道' },
  { emoji:'🥜', name:'花生猪蹄汤', tag:'蛋白汤品 · 撇油', ingredients:'花生50g 猪蹄1只', desc:'猪蹄净毛斩块加足水与花生小火炖2小时至酥烂，撇油后喝' },
  { emoji:'🌿', name:'猪蹄通草汤', tag:'含通草 · 遵医嘱', ingredients:'猪蹄1只 通草6g 水1500ml', desc:'通草属中药材，哺乳期使用前咨询中医师；喝汤撇去浮油，每天一次即可' },
  { emoji:'🥬', name:'酸菜猪手煲', tag:'开胃 · 少盐', ingredients:'猪手1只 川酸菜 花生', desc:'酸菜含盐高，少放并泡去部分盐分；猪手焯水后大火30分钟转小火炖1小时，撇油喝' },
  { emoji:'🍄', name:'猪蹄香菇汤', tag:'蛋白汤品', ingredients:'猪蹄1只 干香菇8朵 姜3片', desc:'香菇泡发后与猪蹄同炖2小时，汤浓味鲜，撇去浮油后喝' },
  { emoji:'🦴', name:'蹄筋花生汤', tag:'蛋白汤品', ingredients:'猪蹄筋200g 花生60g 姜3片', desc:'蹄筋焯水后与花生小火炖2小时至软糯；吃胶原蛋白不会直接变成乳汁' },
  { emoji:'🥜', name:'猪骨通草汤', tag:'含通草 · 遵医嘱', ingredients:'猪骨500g 通草6g 姜3片', desc:'通草属中药材，使用前请咨询中医师；猪骨焯水后加通草炖1.5小时，少盐喝汤吃骨边肉' },
  { emoji:'🍈', name:'猪蹄木瓜汤', tag:'蛋白汤品', ingredients:'猪蹄1只 青木瓜半个', desc:'猪蹄炖1.5小时后加木瓜块再煮20分钟，撇油喝汤' },
]

const fishRecipes:SimpleRcp[]=[
  { emoji:'🐟', name:'鲫鱼炖木瓜', tag:'蛋白汤品', ingredients:'鲫鱼1条 木瓜半颗 红枣10颗', desc:'鲫鱼略煎后加木瓜红枣和开水小火煲1小时，不加料酒；没有哪一种汤能替代哺乳指导' },
  { emoji:'🥒', name:'丝瓜鲫鱼汤', tag:'蛋白汤品', ingredients:'活鲫鱼500g 丝瓜200g', desc:'鲫鱼略煎两面加姜葱和开水小火炖20分钟，加丝瓜煮至乳白；哺乳期不加黄酒' },
  { emoji:'🔴', name:'赤豆鲫鱼汤', tag:'蛋白汤品', ingredients:'鲫鱼1条 赤小豆50g', desc:'赤豆浸泡2小时煮至七成熟加鲫鱼文火煮至烂熟，喝汤吃鱼' },
  { emoji:'🐙', name:'乌鱼通草汤', tag:'含通草 · 遵医嘱', ingredients:'乌鱼1条 通草3g', desc:'通草属中药材，使用前咨询中医师；吃鱼喝汤，每日一次即可' },
  { emoji:'🥒', name:'冬瓜鲫鱼汤', tag:'蛋白汤品', ingredients:'鲫鱼1-2尾 冬瓜', desc:'大火烧开改小火慢炖至汤汁奶白，下冬瓜片煮熟少盐调味' },
  { emoji:'🐠', name:'鲈鱼通草汤', tag:'含通草 · 遵医嘱', ingredients:'鲈鱼1条 通草6g 姜3片', desc:'鲈鱼刺少肉嫩；通草属中药材，使用前请咨询中医师' },
  { emoji:'🧈', name:'鲫鱼豆腐汤', tag:'补钙蛋白', ingredients:'鲫鱼1条 嫩豆腐200g 姜3片', desc:'鲫鱼煎至微黄加开水煮白，下豆腐块再煮10分钟，少盐调味' },
  { emoji:'🐟', name:'带鱼木瓜汤', tag:'蛋白汤品', ingredients:'带鱼1条 青木瓜半个 姜3片', desc:'带鱼煎定型后加开水与木瓜同炖30分钟，少盐调味' },
  { emoji:'🔴', name:'鲤鱼赤豆汤', tag:'蛋白汤品', ingredients:'鲤鱼1条 赤小豆80g', desc:'赤小豆泡2小时先煮至七成熟，再下鲤鱼文火炖烂，喝汤吃鱼' },
]

const chickenRecipes:SimpleRcp[]=[
  { emoji:'🐔', name:'黄芪炖鸡汤', tag:'药膳 · 遵医嘱', ingredients:'黄芪15g 枸杞10g 红枣5颗 母鸡半只', desc:'药材放滤袋与鸡同炖1小时，加盐调味、不加米酒；黄芪等药材请先咨询中医师，恶露未净或发热时不吃' },
  { emoji:'🐓', name:'母鸡炖山药', tag:'药膳 · 遵医嘱', ingredients:'母鸡1只 黄芪15g 党参10g 山药100g', desc:'药材需中医师指导；不加黄酒，隔水炖熟后 1-2 天内吃完' },
  { emoji:'🖤', name:'清炖乌骨鸡汤', tag:'产后蛋白', ingredients:'乌骨鸡肉500g 党参10g 黄芪15g 枸杞10g', desc:'鸡肉切块加葱姜、少量盐和药材隔水炖熟；不加酒，药材请先咨询中医师' },
  { emoji:'🐓', name:'公鸡汤', tag:'蛋白汤品', ingredients:'公鸡半只 姜3片', desc:'去皮炖2小时撇油喝汤吃肉；公母鸡催乳效果没有可靠证据' },
  { emoji:'🍄', name:'香菇鸡汤', tag:'蛋白汤品', ingredients:'土鸡半只 干香菇8朵 红枣5颗', desc:'香菇泡发后同炖1.5小时，撇油少盐，喝汤也要吃肉' },
  { emoji:'🌿', name:'党参鸡汤', tag:'药膳 · 遵医嘱', ingredients:'母鸡半只 党参15g 红枣5颗', desc:'药材与鸡同炖1.5小时，属药膳，请先咨询中医师；感冒发热时停用' },
  { emoji:'🥔', name:'山药乌鸡汤', tag:'蛋白汤品', ingredients:'乌鸡半只 山药200g 枸杞10g', desc:'乌鸡炖1小时后加山药再煮20分钟，撇油少盐' },
]

const vegRecipes:SimpleRcp[]=[
  { emoji:'🥭', name:'木瓜花生大枣汤', tag:'加餐 · 少糖', ingredients:'木瓜500g 花生50g 大枣5粒', desc:'木瓜去皮切块加清水煲1小时即可，少放或不放糖；「木瓜催奶」没有可靠证据' },
  { emoji:'⚫', name:'黑芝麻粥', tag:'家常加餐', ingredients:'黑芝麻10g 大米50g', desc:'黑芝麻捻碎与大米同煮成粥；黑芝麻热量高，每天一小把即可' },
  { emoji:'🧈', name:'红糖豆腐汤', tag:'加餐', ingredients:'豆腐120g 红糖少许 清水适量', desc:'豆腐加水煮开、放少许红糖调味即可；不加黄酒，也没有「催奶」功效' },
  { emoji:'🍶', name:'酒酿蛋花汤', tag:'哺乳期不建议', ingredients:'酒酿1块 鸡蛋1个', desc:'⚠️ 酒酿含酒精，煮沸后仍可能有残留，酒精会进入乳汁，哺乳期不建议吃；想吃蛋花汤用清水或高汤煮即可。' },
  { emoji:'🌼', name:'黄花菜瘦肉汤', tag:'蛋白汤品', ingredients:'干黄花菜30g 瘦肉150g 姜2片', desc:'黄花菜泡发洗净（务必泡透煮熟）与瘦肉同煮40分钟，少盐调味' },
  { emoji:'🫛', name:'豌豆猪蹄汤', tag:'蛋白汤品 · 撇油', ingredients:'猪蹄1只 豌豆100g 姜3片', desc:'豌豆泡2小时后与猪蹄小火炖2小时至酥烂，撇去浮油后喝' },
  { emoji:'🌾', name:'茭白通草汤', tag:'含通草 · 遵医嘱', ingredients:'茭白2根 通草6g 瘦肉100g', desc:'通草属中药材，使用前请咨询中医师；茭白与瘦肉同煮清淡不腻' },
  { emoji:'🥜', name:'花生红枣豆浆', tag:'加餐', ingredients:'黄豆50g 花生20g 红枣5颗', desc:'全部泡发后打浆煮沸，早晚各一杯，补充植物蛋白' },
]
</script>

<style scoped>
/* ─── 原有样式 ─── */
.diet-view { max-width: 800px; margin: 0 auto; padding: 16px; }
.spin-section { display: flex; flex-direction: column; align-items: center; padding: 20px 0; }
.random-area { text-align: center; padding: 48px 20px; background: linear-gradient(135deg,var(--bg-tint-cream, #fef3c7),var(--bg-tint-pink, #fce7f3)); border-radius: 16px; margin-bottom: 24px; width: 100%; max-width: 400px; }
.random-icon { font-size: 64px; margin-bottom: 12px; }
.random-title { font-size: 18px; font-weight: 600; color: var(--text-secondary, #64748b); margin-bottom: 20px; }
.meals-result { width: 100%; max-width: 480px; display: flex; flex-direction: column; gap: 12px; }
.meal-card { background: var(--bg-card, #ffffff); border-radius: 12px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,.05); border-left: 4px solid var(--primary-color,#c44680); }
.meal-label { font-size: 15px; font-weight: 700; color: var(--primary-color,#c44680); margin-bottom: 10px; padding-bottom: 6px; border-bottom: 1px dashed var(--border-color, #f3e8f0); }
.meal-combo { display: flex; flex-direction: column; gap: 8px; }
.combo-item { display: flex; align-items: center; gap: 8px; min-width: 0; }
.combo-tag { flex-shrink: 0; font-size: 12px; font-weight: 600; color: white; background: #f8a4c8; padding: 2px 8px; border-radius: 10px; min-width: 52px; text-align: center; }
.combo-name { font-size: 15px; font-weight: 700; color: var(--text-color, #1e293b); }
.combo-desc { font-size: 11px; color: #94a3b8; margin-left: 8px; flex-shrink: 1; min-width: 0; max-width: 180px; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.refresh-btn { margin-top: 12px; }
.safety-section { padding-top: 8px; }
.category-tabs { display: flex; gap: 8px; flex-wrap: wrap; margin: 16px 0; }
.category-tab { padding: 6px 14px; border-radius: 20px; font-size: 13px; cursor: pointer; background: var(--bg-color,#f8fafc); border: 1px solid var(--border-color,#e2e8f0); color: var(--text-secondary,#64748b); transition: all .2s; white-space: nowrap; }
.category-tab:hover { border-color: var(--stage-mid-color,#4FC3F7); color: var(--stage-mid-color,#4FC3F7); }
.category-tab.active { background: var(--stage-mid-color,#4FC3F7); border-color: var(--stage-mid-color,#4FC3F7); color: white; }
.food-list { margin-top: 8px; }
.food-list-title { font-size: 16px; font-weight: 700; margin-bottom: 12px; color: var(--text-color,#1e293b); }
.empty-state { padding: 40px 20px; text-align: center; }
.empty-text { font-size: 14px; color: var(--text-hint,#94a3b8); }
.loading-hint { display: flex; align-items: center; gap: 8px; justify-content: center; padding: 20px; color: var(--text-hint,#94a3b8); font-size: 14px; }
.loading-hint-center { padding: 60px 20px; text-align: center; display: flex; flex-direction: column; align-items: center; gap: 12px; color: var(--text-hint,#94a3b8); }
.loading-hint-center p { margin: 0; font-size: 14px; }
.no-meals-hint { text-align: center; padding: 24px; color: var(--text-hint,#94a3b8); font-size: 14px; background: var(--bg-card, #ffffff); border-radius: 12px; margin-top: 16px; }
.search-hint { cursor: pointer; color: var(--primary-color,#c44680); font-size: 12px; }

/* ─── 新增：饮食指南样式 ─── */
.guide-body { padding: 4px 0 24px; }

/* 阶段横幅 */
.stage-banner {
  border-radius: 12px; padding: 18px 20px; margin-bottom: 16px; color: #fff; text-align: center;
}
.stage-preconception { background: linear-gradient(135deg,#a78bfa,#8b5cf6); }
.stage-early { background: linear-gradient(135deg,#f472b6,#ec4899); }
.stage-mid { background: linear-gradient(135deg,#34d399,#10b981); }
.stage-late { background: linear-gradient(135deg,#fb923c,#ea580c); }
.stage-postpartum { background: linear-gradient(135deg,#f59e0b,#d97706); }
.stage-banner h3 { font-size: 17px; font-weight: 700; margin: 0 0 4px; }
.stage-banner p { font-size: 13px; opacity: 0.88; margin: 0 0 10px; }
.stage-tags { display: flex; justify-content: center; flex-wrap: wrap; gap: 6px; }

/* 提示框 */
.dg-tip { border-radius: 8px; padding: 10px 14px; display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; line-height: 1.55; margin: 10px 0; }
.dg-tip .tip-icon { font-size: 17px; flex-shrink: 0; }
.dg-tip strong { font-size: 12.5px; }
.dg-tip-pink   { background:var(--bg-tint-cream, #fef3f0);border-left:3px solid #ec4899;color:var(--rose-ink, #9d174d); }
.dg-tip-green  { background:var(--bg-tint-mint, #f0fdf4);border-left:3px solid #22c55e;color:var(--success-ink, #166534); }
.dg-tip-yellow { background:var(--bg-tint-cream, #fffbeb);border-left:3px solid #eab308;color:var(--warning-ink, #854d0e); }
.dg-tip-blue   { background:var(--bg-tint-blue, #eff6ff);border-left:3px solid #3b82f6;color:var(--info-ink, #1e40af); }
.dg-tip-warn   { background:var(--bg-tint-cream, #fff7ed);border-left:3px solid #f97316;color:var(--warning-ink, #9a3412); }
.dg-tip-red    { background:var(--bg-tint-danger, #fef2f2);border-left:3px solid #ef4444;color:var(--error-ink, #991b1b); }
.dg-tip-info   { background:var(--bg-color-2, #f8fafc);border-left:3px solid #64748b;color:var(--text-color, #334155); }

/* 营养网格 */
.nutrient-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(150px,1fr)); gap: 8px; margin: 12px 0; }
.nut-item { background: var(--bg-color-2, #f8fafc); border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; padding: 10px 12px; text-align: center; }
.nut-item strong { display: block; font-size: 14px; color: var(--text-color, #334155); margin-bottom: 2px; }
.nut-item small { font-size: 11.5px; color: #94a3b8; }

/* 小标题 */
.sec-title { font-size: 15px; font-weight: 700; margin: 18px 0 10px; color: var(--text-color, #334155); }

/* 食物表格 */
.food-table { width: 100%; border-collapse: collapse; margin: 8px 0 14px; font-size: 13px; }
.ft-row { display: grid; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--bg-color-2, #f1f5f9); }
.ft-head { background: var(--bg-color-2, #f1f5f9); border-radius: 6px 6px 0 0; font-weight: 600; font-size: 12.5px; color: var(--text-secondary, #475569); }
.ft-row span:nth-child(1) { font-weight: 600; color: var(--text-color, #334155); min-width: 56px; }
.ft-row span:nth-child(3) { color: var(--text-secondary, #64748b); font-size: 12px; }

/* 食谱网格 */
.recipe-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(240px,1fr)); gap: 10px; margin: 8px 0 14px; }
.rcp-card { background: var(--bg-color-2, #fafafa); border: 1px solid var(--border-color, #eee); border-radius: 10px; padding: 14px 16px; transition: transform .15s; }
.rcp-card:hover { transform: translateY(-1px); box-shadow: 0 2px 8px rgba(0,0,0,.06); }
.rcp-name { font-size: 14.5px; font-weight: 700; color: var(--text-color, #1e293b); margin-bottom: 4px; }
.rcp-desc { font-size: 12.5px; color: var(--text-secondary, #64748b); line-height: 1.55; margin: 4px 0 0; }
.rcp-ingr { font-size: 11.5px; color: #94a3b8; margin: 2px 0; }

/* 哺乳姿势 */
.pos-grid { display: grid; grid-template-columns: repeat(auto-fill,minmax(180px,1fr)); gap: 10px; margin: 10px 0; }
.pos-card { background: var(--bg-tint-blue, #eff6ff); border: 1px solid var(--border-color, #bfdbfe); border-radius: 10px; padding: 14px; text-align: center; }
.pos-icon { font-size: 28px; display: block; margin-bottom: 6px; }
.pos-card strong { font-size: 13.5px; color: var(--info-ink, #1d4ed8); display: block; margin-bottom: 4px; }
.pos-card p { font-size: 12px; color: var(--text-secondary, #64748b); line-height: 1.5; margin: 0; }

/* 两列布局 */
.two-col-box { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin: 10px 0; }
.col-box { border-radius: 8px; padding: 12px 14px; font-size: 13px; line-height: 1.65; }
.col-box strong { display: block; font-size: 14px; margin-bottom: 6px; }
.col-box ul { margin: 0; padding-left: 18px; }
.col-box li { margin-bottom: 2px; }
.col-pink { background:var(--bg-tint-cream, #fef3f0);border-left:3px solid #ec4899;color:var(--rose-ink, #9d174d); }
.col-blue { background:var(--bg-tint-blue, #eff6ff);border-left:3px solid #3b82f6;color:var(--info-ink, #1e40af); }
.col-green { background:var(--bg-tint-mint, #f0fdf4);border-left:3px solid #22c55e;color:var(--success-ink, #166534); }
.col-red { background:var(--bg-tint-danger, #fef2f2);border-left:3px solid #ef4444;color:var(--error-ink, #991b1b); }

/* 简单列表 */
.plain-list { list-style: none; padding: 0; margin: 8px 0; }
.plain-list li { padding: 6px 0 6px 22px; position: relative; border-bottom: 1px solid var(--bg-color-2, #f1f5f9); font-size: 13.5px; color: var(--text-secondary, #475569); line-height: 1.55; }
.plain-list li::before { content:'•';position:absolute;left:6px;color:#3b82f6;font-weight:700; }
.plain-list li:last-child { border-bottom: none; }
.plain-list li strong { color: var(--text-color, #1e293b); }

/* 催奶分类 */
.boost-cats { margin: 14px 0 10px; }

/* Collapse 微调 */
:deep(.n-collapse-item__header) { font-size: 15px !important; font-weight: 700 !important; padding: 12px 4px !important; }
:deep(.n-collapse-item__content-inner) { padding: 4px 0 16px !important; }

/* Baby theme tweaks */
.baby-theme .stage-banner { background: linear-gradient(135deg,#67e8f9,#22d3ee); }
.baby-theme .stage-banner h3,.baby-theme .stage-banner p { color: var(--info-ink, #0e7490); }

@media (max-width: 600px) {
  .diet-view { padding: 12px; }
  .random-area { padding: 32px 16px; }
  .random-icon { font-size: 48px; }
  .category-tabs { gap: 6px; }
  .category-tab { padding: 4px 10px; font-size: 12px; }
  .combo-desc { display: none; }
  .recipe-grid { grid-template-columns: 1fr; }
  .nutrient-grid { grid-template-columns: repeat(2,1fr); }
  .two-col-box { grid-template-columns: 1fr; }
  .pos-grid { grid-template-columns: 1fr; }
  .food-table .ft-row span:nth-child(3) { display: none; }
}
</style>
