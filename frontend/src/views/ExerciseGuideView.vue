<template>
  <div class="exercise-guide">
    <!-- 顶部介绍 -->
    <div class="eg-header">
      <span class="eg-icon" aria-hidden="true">🤸</span>
      <div class="eg-title">
        <h2 id="eg-title">孕期运动指南</h2>
        <p>科学运动，助力顺产 · 根据孕周自动推荐</p>
      </div>
    </div>

    <!-- 当前阶段推荐卡片 -->
    <section class="eg-current-stage" :class="'stage-' + cardStageKey" aria-labelledby="eg-stage-title">
      <div class="stage-label">当前阶段 · {{ stageContextText }}</div>
      <h3 id="eg-stage-title">{{ currentStage.name }}</h3>
      <p class="stage-desc">{{ currentStage.desc }}</p>
      <p class="stage-goal"><span aria-hidden="true">🎯</span> {{ currentStage.goal }}</p>
      <div v-if="currentStage.exercises.length" class="stage-tags" role="list" aria-label="本阶段推荐运动">
        <n-tag
          v-for="ex in currentStage.exercises"
          :key="ex"
          role="listitem"
          size="small"
          :type="currentStage.tagType"
          round
        >{{ ex }}</n-tag>
      </div>
      <button
        v-if="canJumpToPanel"
        type="button"
        class="eg-jump-btn"
        :aria-expanded="isStagePanelOpen"
        aria-controls="eg-collapse"
        @click="goStagePanel"
      >
        {{ isStagePanelOpen ? '收起本阶段详细建议' : '查看本阶段详细建议' }}
        <span aria-hidden="true">{{ isStagePanelOpen ? '↑' : '↓' }}</span>
      </button>
    </section>

    <!-- 阶段状态提示：未设置 / 备孕 / 档案读取失败时，不把用户晾在默认内容里 -->
    <div v-if="cardStageKey === 'unknown'" class="eg-hint">
      <span>尚未获取到孕周，下面先展示最保守的孕早期内容；补齐档案后会自动按孕周推荐。</span>
      <router-link class="eg-inline-link" to="/settings">去设置孕周</router-link>
    </div>
    <div v-else-if="cardStageKey === 'preparing'" class="eg-hint">
      <span>当前处于备孕期，下面先展示可长期坚持的低强度内容；确认怀孕并设置孕周后会自动切换。</span>
    </div>
    <div v-else-if="cardStageKey === 'profile-error'" class="eg-hint eg-hint-error" role="alert">
      <span>孕期档案没有读取成功，下面暂按孕早期内容显示。</span>
      <button type="button" class="eg-retry-btn" :disabled="store.loading" @click="reloadProfile">
        {{ store.loading ? '读取中…' : '重新读取' }}
      </button>
    </div>

    <!-- 各阶段详情 -->
    <div id="eg-collapse" ref="collapseTop" class="eg-collapse">
      <n-collapse v-model:expanded-names="expandedNames" accordion>
      <!-- 运动量标准 -->
      <n-collapse-item name="basics" title="先看这个：多少算合适？">
        <div class="eg-tip eg-tip-good">
          <span><strong>一句话标准</strong>没有运动禁忌的孕妇，每周累计 <strong>150 分钟中等强度</strong>运动，分摊到 3~5 天完成即可 —— 大约是"每天 30 分钟、每周 5 天"。这是 ACOG（美国妇产科学会 2020 年孕期运动意见）与《妊娠期与产后女性运动专家共识（2025 版）》的共同建议。</span>
        </div>

        <div class="step-grid">
          <div class="step-block">
            <strong>每周</strong>
            <ol>
              <li>累计 <strong>150 分钟</strong>中等强度</li>
              <li>分摊到 3~5 天，不要"平时不动、周末猛练"</li>
              <li>体力好的可加到 300 分钟</li>
            </ol>
          </div>
          <div class="step-block">
            <strong>每次</strong>
            <ol>
              <li>从 <strong>10~15 分钟</strong>起步</li>
              <li>适应后加到 <strong>20~30 分钟</strong>（最易坚持）</li>
              <li>单次中等强度 30~60 分钟即可；超过 45 分钟注意防低血糖（别空腹练）</li>
            </ol>
          </div>
          <div class="step-block">
            <strong>怎么加量</strong>
            <ol>
              <li>孕前不运动的：从每天 5~10 分钟开始</li>
              <li>每周只比上周多 5 分钟，宁慢勿快</li>
              <li>出现不适就退回上一档，别硬撑</li>
            </ol>
          </div>
        </div>

        <div class="eg-tip eg-tip-warn" style="margin-top:12px">
          <span><strong>别把运动当成减肥手段</strong>孕期运动的目标是<strong>维持体能、控制增重速度、改善腰背不适与水肿、为分娩储备体力</strong>，而不是掉秤。体重增长目标是"长在合理区间"，不是越少越好。</span>
        </div>

        <div class="eg-tip eg-tip-info">
          <span><strong>增重参考（中国标准 WS/T 801—2022，单胎自然妊娠）</strong>孕前低体重（BMI 低于 18.5）11.0~16.0 kg ｜ 正常（18.5~23.9）8.0~14.0 kg ｜ 超重（24.0~27.9）7.0~11.0 kg ｜ 肥胖（BMI 28.0 及以上）5.0~9.0 kg。孕早期增重 0~2.0 kg，孕中晚期每周按上列分类约增长 0.22~0.46 kg。这只是参考区间，<strong>以产检医生的具体建议为准</strong>。</span>
        </div>
      </n-collapse-item>

      <!-- 强度自测 -->
      <n-collapse-item name="intensity" title="怎么判断强度？一个动作就够">
        <div class="eg-tip eg-tip-info">
          <span><strong>谈话测试（最实用）</strong>运动时<strong>能正常说话、但不能唱歌</strong>，就是合适的中等强度。不用买设备、不用算心率，随时能自测。</span>
        </div>

        <div class="phase-grid">
          <div class="phase-item green">
            <strong>🟢 偏轻松</strong>
            <p>能边动边流畅聊天、甚至唱歌。强度偏低，可适当加快一点。</p>
          </div>
          <div class="phase-item yellow">
            <strong>🟡 刚刚好（保持）</strong>
            <p>能说完整句子，但唱歌会喘；微微出汗、心跳加快、呼吸略急。这就是目标区间。</p>
          </div>
          <div class="phase-item pink">
            <strong>🔴 过头了（立刻减量）</strong>
            <p>说不出完整一句话、喘不上气、头晕胸闷。马上减速或停下休息。</p>
          </div>
        </div>

        <div class="eg-tip eg-tip-warn" style="margin-top:12px">
          <span><strong>关于"心率不超 140"</strong>这是很多年前的旧说法，现在已经不用单一心率数字来判断了 —— 每个人的基础心率差别很大。用上面的<strong>谈话测试</strong>更准也更省事。如果戴着手表，只要看趋势有没有比平时异常飙高即可，不必死磕某个数值。</span>
        </div>
      </n-collapse-item>

      <!-- 孕早期 -->
      <n-collapse-item name="early" title="孕早期（1~3个月）">
        <div class="eg-tip eg-tip-info">
          <span><strong>原则</strong>孕早期以"缓慢、低强度"为主，避免腹部撞击、憋气和体温升高；没有运动禁忌时，规律的低强度活动（如散步）是安全的。</span>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>散步</strong> <n-tag size="tiny" type="warning">首选</n-tag></div>
          <p>最安全的运动方式。步伐放缓，每次15~30分钟，饭后至少 1 小时再进行。不必追求速度，走到身体微微发热、呼吸略快即可。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>孕妇瑜伽（温和版）</strong> <n-tag size="tiny" type="info">呼吸与放松</n-tag></div>
          <p>以呼吸练习和轻柔伸展为主，帮助身体提前适应，也能缓解早孕的紧张与焦虑。</p>
          <ul class="card-steps">
            <li>从孕期专门的入门动作开始，每次 15~20 分钟</li>
            <li>避开深度扭转、挤压腹部的体式，也不要长时间平躺</li>
            <li>有瑜伽基础的也要降一档强度；孕前没练过的先从教练带课开始</li>
          </ul>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>凯格尔运动（盆底肌）</strong> <n-tag size="tiny" type="success">越早越好</n-tag></div>
          <p>盆底肌锻炼<strong>孕早期就能开始</strong>，是整个孕期投入产出比最高的一项：防漏尿、减轻痔疮、为分娩和产后恢复打底。</p>
          <ol class="card-steps">
            <li>排空小便，全身放松，只收缩盆底肌（不要夹大腿或收腹）</li>
            <li>吸气时提收肛门与阴道，像"憋住尿"的感觉，保持 3~5 秒</li>
            <li>呼气放松，同样休息 3~5 秒</li>
            <li>每次 20~30 下，每天 3 次，坐着站着都能练</li>
          </ol>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>踝泵 + 抬腿</strong> <n-tag size="tiny" type="default">防血栓</n-tag></div>
          <p>孕早期就开始预防下肢水肿和静脉血栓，久坐久站的人尤其需要。</p>
          <div class="step-grid">
            <div class="step-block">
              <strong>踝泵（随时做）</strong>
              <ol>
                <li>坐着或躺着，脚尖用力向上勾，停 2 秒</li>
                <li>再用力向下绷，停 2 秒</li>
                <li>每小时做 20 次，办公时可以在整点提醒自己一轮</li>
              </ol>
            </div>
            <div class="step-block">
              <strong>靠墙抬腿（睡前）</strong>
              <ol>
                <li>臀部贴近墙壁，双腿搭在墙面上</li>
                <li>保持 5~10 分钟，让腿部血液回流</li>
                <li>起来时先侧身慢起，别直接坐起</li>
              </ol>
            </div>
          </div>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>靠墙站立 / 猫式伸展</strong> <n-tag size="tiny" type="default">缓解腰背</n-tag></div>
          <p>早孕就开始腰酸的人可以每天做：靠墙站立 3 分钟（后脑、肩胛、臀部贴墙，收紧小腹）；四肢着地做猫式伸展，吸气塌腰、呼气拱背，各 5~8 次。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>关于"运动胎教"</strong> <n-tag size="tiny" type="default">如实说</n-tag></div>
          <p>孕早期胎儿还很小、感官尚未发育，妈妈轻柔活动主要是帮自己放松和保持体力，不必刻意做"运动胎教"。保持心情愉快、规律作息更重要。</p>
        </div>

        <div class="eg-tip eg-tip-warn">
          <span><strong>注意</strong>避免剧烈跑跳、仰卧起坐、腹部用力；<strong>不要平躺过久</strong>（子宫压迫下腔静脉，容易头晕心慌）；<strong>远离热瑜伽、高温汗蒸</strong>——孕早期核心体温升高有风险。若有出血、腹痛立即停止并就医。</span>
        </div>
        <div class="eg-tip eg-tip-good">
          <span><strong>体重管理</strong>孕早期热量需求几乎不用增加，重点是别因为"一人吃两人补"而提前放量。具体增重区间见本文开头「先看这个」。</span>
        </div>
      </n-collapse-item>

      <!-- 孕中期 -->
      <n-collapse-item name="mid" title="孕中期（4~7个月）">
        <div class="eg-tip eg-tip-good">
          <span><strong>运动黄金期</strong>胎儿状况稳定，可主动参加适度运动——控制体重、提高抵抗力、改善妊娠不适、加强骨盆腰部肌肉。</span>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>游泳</strong> <n-tag size="tiny" type="info">最佳全身运动</n-tag></div>
          <p>水的浮力能减轻关节和腰背负担，适合孕中期；对腰背痛的人尤其友好。注意选水质达标、地面防滑的泳池，强度以能正常说话为准；能不能顺产取决于骨盆、胎位、胎儿大小等多种因素，运动只是保持体能的准备之一。</p>
          <ul class="card-steps">
            <li>下水前先淋浴、做 5 分钟热身，选 28℃ 以上的水温</li>
            <li>从水中行走、扶边抬腿开始，适应后再做水中操</li>
            <li>以能正常说话为度，不憋气、不做跳跃和憋气潜泳</li>
            <li>结束后擦干保暖，拉伸肩背和小腿收尾</li>
          </ul>
          <div class="eg-tip eg-tip-danger" style="margin-top:8px">
            <span><strong>不推荐蝶泳</strong>：腰背需要过度反弓，肩背易拉伤；水中行走、蛙泳、仰泳更合适。</span>
          </div>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>散步</strong> <n-tag size="tiny" type="success">每日推荐</n-tag></div>
          <p>最安全、最容易坚持的中等强度运动，有助于控制体重、缓解腰背不适。白天气温合适的时段都可以，避开正午高温；中后期外出尽量有人陪同。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>有氧操</strong> <n-tag size="tiny" type="warning">改善情绪</n-tag></div>
          <p>释放压力促进血清素分泌，动作以舒展为主，不要大幅度跳跃。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>背肩缓解运动</strong> <n-tag size="tiny" type="default">对症运动</n-tag></div>
          <p>韧带疼痛、背肩不适时通过专项拉伸缓解腰背酸胀，保持身体灵活性。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>普拉提 — 伸展四肢</strong> <n-tag size="tiny" type="info">核心锻炼</n-tag></div>
          <p>孕 20 周以后别长时间平躺（仰卧会压迫下腔静脉，可能头晕心慌），改用侧卧或上背垫高的半卧，配合腹式呼吸，重复 5~10 次：</p>
          <ol class="card-steps">
            <li>侧卧，下侧腿屈膝，上侧腿伸直、上侧手臂向前平伸</li>
            <li>腹式深吸气</li>
            <li>呼气时缓慢向内收拢上侧手臂和腿，再吸气还原</li>
            <li>重复 5~10 次后换另一侧</li>
          </ol>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>孕妇瑜伽 / 太极拳</strong> <n-tag size="tiny" type="success">放松情绪</n-tag></div>
          <p>温和的伸展和呼吸练习有助放松肌肉、缓解紧张情绪、改善睡眠。有妊娠期高血压的孕妇要先请产科医生评估能否运动，血压未控制时不要自行锻炼。</p>
        </div>
      </n-collapse-item>

      <!-- 孕晚期 -->
      <n-collapse-item name="late" title="孕晚期（8~9个月）">
        <div class="eg-tip eg-tip-warn">
          <span><strong>原则</strong>不走太远、不站太久。"不疲劳、不剧烈"为前提，头晕气短立即停止就医。</span>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>普拉提 — 减轻水肿</strong> <n-tag size="tiny" type="default">推荐</n-tag></div>
          <p>呼吸不畅或手脚腕水肿时推荐：</p>
          <div class="step-grid">
            <div class="step-block">
              <strong>靠墙抬腿</strong>
              <ol>
                <li>垫高头部，臀部贴近墙壁</li>
                <li>双腿伸至墙上端，保持5分钟</li>
                <li>双腿分开至有拉伸感，再保持5分钟</li>
              </ol>
            </div>
            <div class="step-block">
              <strong>抬腿拉伸</strong>
              <ol>
                <li>靠墙坐，两腿前伸，右腿下垫枕头</li>
                <li>左脚贴地屈膝，慢慢伸直右腿</li>
                <li>脚趾向上对脚后跟用力，重复10次后换腿</li>
              </ol>
            </div>
            <div class="step-block">
              <strong>骨盆转动</strong>
              <ol>
                <li>呼气时弯曲双膝放松关节</li>
                <li>吸气时髋关节由右向左转动6~10圈</li>
                <li>反方向同样练习</li>
              </ol>
            </div>
          </div>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>凯格尔运动（盆底肌）</strong> <n-tag size="tiny" type="error">改善漏尿</n-tag></div>
          <p>规律盆底肌锻炼，减少痔疮不适、预防漏尿，需长期坚持：</p>
          <ol class="card-steps">
            <li>先排空小便；全身放松，<strong>不要夹臀部和大腿、不要收腹</strong></li>
            <li>吸气时只提收盆底肌（像"憋住尿"的感觉），保持 3~5 秒</li>
            <li>呼气时放松 3~5 秒，一提一松为一次</li>
            <li>每次 20~30 次，每日 3 次，坐着站着都能练</li>
          </ol>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>坐姿 / 侧卧盆底肌收缩</strong> <n-tag size="tiny" type="warning">不必平躺</n-tag></div>
          <p>孕晚期肚子变大后，别再平躺做卷腹或抬上身动作（仰卧会压迫下腔静脉，可能头晕心慌）。同样锻炼盆底肌，改用坐姿或侧卧：</p>
          <ol class="card-steps">
            <li>坐在椅子上或侧卧，背挺直，全身其他部位放松</li>
            <li>吸气时只提收盆底肌，保持 3~5 秒，不要憋气</li>
            <li>呼气时慢慢放松 3~5 秒</li>
            <li>重复 5~10 次，休息后再做一组</li>
          </ol>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>散步 + 瑜伽</strong></div>
          <p>白天适当运动促进血液循环，避免站太久走太多。职场孕妈每工作1小时活动5分钟，双脚抬高缓解疲劳。</p>
        </div>
      </n-collapse-item>

      <!-- 临产前 -->
      <n-collapse-item name="prepartum" title="临产前（孕10月）">
        <div class="eg-tip eg-tip-good">
          <span><strong>入盆早晚因人而异</strong>初产妇多在临产前 2~4 周入盆，经产妇常常临产后才入盆。散步等适度活动能保持体力，但没有证据证明哪种运动能"帮助入盆"；胎位、骨盆情况请听产检医生评估。</span>
        </div>

        <div class="phase-grid">
          <div class="phase-item orange">
            <strong>平地散步</strong>
            <p>最稳妥的助产准备：每天 20~30 分钟，有人陪同，累了就歇</p>
          </div>
          <div class="phase-item green">
            <strong>不建议爬楼梯</strong>
            <p>孕晚期重心不稳易跌倒、伤膝盖，也没有证据能促发动</p>
          </div>
          <div class="phase-item blue">
            <strong>过了预产期别自己"催产"</strong>
            <p>妊娠 41 周仍未分娩，请按医生安排住院评估引产，别靠爬楼、深蹲等偏方</p>
          </div>
          <div class="phase-item purple">
            <strong>腹式呼吸法</strong>
            <p>脊背挺直，鼻吸腹鼓，呼气更慢更用力</p>
          </div>
          <div class="phase-item pink">
            <strong>拉梅兹呼吸法</strong>
            <p>慢胸式呼吸→浅而慢加速呼吸→浅呼吸→哈气，产前和伴侣一起练</p>
          </div>
          <div class="phase-item yellow">
            <strong>分娩球（在指导下）</strong>
            <p>坐在球上轻轻晃髋、画圈，帮助放松；旁边要有人看护</p>
          </div>
        </div>

        <div class="eg-tip eg-tip-warn">
          <span><strong>必须有家人陪同</strong>外出散步或做呼吸练习时确保安全，出现规律宫缩、破水、阴道出血（尤其量多）或胎动明显减少，立即就医。</span>
        </div>
      </n-collapse-item>

      <!-- 运动前后 -->
      <n-collapse-item name="routine" title="运动前后怎么安排">
        <div class="step-grid">
          <div class="step-block">
            <strong>开始前：热身 5~10 分钟</strong>
            <ol>
              <li>原地踏步 / 慢走，让心率缓慢升上来</li>
              <li>肩颈绕环、手臂前后绕圈各 10 次</li>
              <li>踝关节、膝关节各绕环 10 次</li>
              <li>不要一上来就做主要动作</li>
            </ol>
          </div>
          <div class="step-block">
            <strong>结束后：放松 5~10 分钟</strong>
            <ol>
              <li>先慢走 2~3 分钟让心率平复</li>
              <li>小腿、大腿后侧、髋部、肩背依次静态拉伸</li>
              <li>每个动作保持 15~30 秒，<strong>缓慢拉伸不要弹振</strong></li>
              <li>不要突然坐下或躺下</li>
            </ol>
          </div>
        </div>

        <div class="eg-tip eg-tip-info" style="margin-top:12px">
          <span><strong>喝水</strong>运动前 1 杯温水；运动中每 15~20 分钟补几口（别一次灌太多）；运动后再补足。出汗多、天热时可在水里加一点点盐。</span>
        </div>

        <div class="eg-tip eg-tip-warn">
          <span><strong>时间怎么挑</strong>饭后至少 <strong>1 小时</strong>再运动；避开正午高温与刚起床的空腹时段；户外散步选气温合适的时段即可（清早或傍晚），注意补水和防晒。晚上运动别太晚，以免影响睡眠。</span>
        </div>

        <div class="eg-tip eg-tip-danger">
          <span><strong>运动完别马上洗澡</strong>先休息 10~15 分钟，等心率平复、汗落了再用<strong>温水</strong>冲洗。水温过高容易头晕，孕晚期尤其要避免长时间泡热水澡。</span>
        </div>

        <div class="eg-tip eg-tip-good">
          <span><strong>穿什么</strong>合脚防滑的运动鞋（孕期脚会变大，别穿旧的挤脚鞋）；透气吸汗的衣物；孕中晚期可加托腹带减轻腰腹负担；内衣选承托好的运动款。</span>
        </div>
      </n-collapse-item>

      <!-- 常见疑问 -->
      <n-collapse-item name="faq" title="常见疑问">
        <div class="eg-card">
          <div class="card-head"><strong>孕前从不运动，现在开始来得及吗？</strong></div>
          <p>来得及。从每天散步 10 分钟开始，每周只加 5 分钟，慢慢过渡到 30 分钟。孕期开始运动永远不晚，但"从零直接上强度"最容易受伤。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>怀孕前一直跑步，还能继续跑吗？</strong></div>
          <p>如果孕前有规律跑步习惯、且医生没有禁忌，可以继续慢跑，但要把配速降到<strong>能正常说话</strong>的程度，并缩短距离。孕中晚期肚子变大后，建议换成快走或游泳。孕前不跑步的人，孕期不要新开始跑。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>能做力量训练 / 举铁吗？</strong></div>
          <p>可以，但原则不同：用<strong>轻重量、多次数</strong>；<strong>绝对不要憋气发力</strong>（憋气会让血压瞬间升高）；避免仰卧推举和弯腰负重；孕晚期不要尝试大重量和新动作。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>孕妇瑜伽和普通瑜伽一样吗？</strong></div>
          <p>不一样。要避开深度扭转、腹部挤压、倒立体式，以及<strong>热瑜伽</strong>（高温环境全程禁止）。孕中期以后避免长时间平躺。建议找有孕期资质的教练，或跟专门的孕期课程。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>游泳要注意什么？</strong></div>
          <p>孕中期是最合适的阶段，水的浮力能明显减轻关节和腰背负担。但<strong>破水后、有出血或医生诊断宫颈机能不全时禁止</strong>。水温别太低（低于 28℃ 容易抽筋），上下池注意防滑，最好有人陪同。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>做家务算运动吗？</strong></div>
          <p>日常活动量算，但不能替代规律运动。而且拖地、擦窗、搬重物这类<strong>弯腰用力的家务反而容易伤腰</strong>，孕晚期建议交给家人。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>运动完肚子发紧、有点坠胀，正常吗？</strong></div>
          <p>运动后短暂出现、休息就能缓解的肚子发紧，多是<strong>假性宫缩</strong>，可以继续观察。但如果<strong>越来越规律、越来越密、休息也不缓解</strong>，或伴有出血、流水、持续腹痛，<strong>立即停止并就医</strong>。</p>
        </div>

        <div class="eg-card">
          <div class="card-head"><strong>一天里什么时间运动最好？</strong></div>
          <p>没有硬性规定，关键是<strong>固定下来、形成习惯</strong>。避开饭后立刻、正午高温和深夜。上班族可以拆成"午休快走 15 分钟 + 晚饭后散步 15 分钟"，同样算数。</p>
        </div>
      </n-collapse-item>

      <!-- 运动禁忌 -->
      <n-collapse-item name="forbid" title="运动禁忌&停止信号">
        <div class="forbid-heading">出现以下症状，立即停止运动并就医：</div>
        <div class="signal-list" role="list" aria-label="需要立即停止运动并就医的信号">
          <n-tag v-for="s in stopSignals" :key="s" role="listitem" type="error" size="small" round bordered>{{ s }}</n-tag>
        </div>

        <div class="forbid-heading forbid-heading-sub">这些情况不宜运动或需先咨询产科医生：</div>
        <div class="forbid-grid" role="list" aria-label="不宜运动或需先咨询产科医生的情况">
          <div class="forbid-item" v-for="f in forbidItems" :key="f.title" role="listitem">
            <span class="fi-icon" aria-hidden="true">{{ f.icon }}</span>
            <strong>{{ f.title }}</strong>
            <small>{{ f.desc }}</small>
          </div>
        </div>

        <div class="eg-tip eg-tip-info" style="margin-top:12px">
          <span><strong>养胎不必整天卧床</strong>长期卧床会导致抑郁、便秘、下肢血液不畅甚至静脉血栓。除非有明确禁忌，否则都应适量运动。</span>
        </div>
      </n-collapse-item>

      <!-- 特殊场景 -->
      <n-collapse-item name="special" title="特殊场景建议">
        <div class="phase-grid">
          <div class="phase-item blue">
            <strong>住高楼</strong>
            <p>多坐电梯；孕晚期不把爬楼梯当助产手段，走楼梯时扶好扶手、有人陪</p>
          </div>
          <div class="phase-item green">
            <strong>职场孕妈</strong>
            <p>每1小时活动5分钟，双脚抬高，避免交叠双腿</p>
          </div>
          <div class="phase-item orange">
            <strong>妊娠期高血压</strong>
            <p>先由产科医生评估能否运动；轻度可散步等低强度活动，重度子痫前期或血压未控制时不宜运动</p>
          </div>
          <div class="phase-item pink">
            <strong>预防便秘</strong>
            <p>户外运动促进肠道蠕动，配合高纤维饮食</p>
          </div>
        </div>
      </n-collapse-item>
    </n-collapse>
    </div>

    <!-- 底部声明 -->
    <div class="eg-footer">
      <p>内容参考：《协和医院产科专家·备孕怀孕营养胎教全书》马良坤 著</p>
      <p>运动量标准参考 ACOG 2020 孕期运动意见（健康孕妇每周至少 150 分钟中等强度有氧运动）与《妊娠期与产后女性运动专家共识（2025 版）》；增重区间采用《妊娠期妇女体重增长推荐值标准》WS/T 801—2022</p>
      <p>内容仅供参考，不构成诊断或治疗建议；具体运动方案请遵医嘱 · 运动中出现不适请立即停止并就医</p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { NCollapse, NCollapseItem, NTag } from 'naive-ui'
import { useGestationalAge } from '@/composables/useGestationalAge'
import { usePregnancyStore } from '@/stores/pregnancy'

type PanelKey = 'early' | 'mid' | 'late' | 'prepartum'
type CardKey = 'early' | 'mid' | 'late' | 'prepartum' | 'preparing' | 'unknown' | 'overdue' | 'loading' | 'profile-error'

interface StageInfo {
  name: string
  desc: string
  goal: string
  exercises: string[]
  tagType: 'default' | 'primary' | 'info' | 'success' | 'warning' | 'error'
}

const store = usePregnancyStore()
const { stageKey: rawStageKey, age } = useGestationalAge()

/** 折叠面板对应的阶段：备孕 / 未设置 / 档案未就绪时，先看最保守的孕早期内容。 */
const panelStageKey = computed<PanelKey>(() => {
  const key = rawStageKey.value
  if (key === 'mid') return 'mid'
  if (key === 'late') return (age.value?.weeks ?? 0) >= 37 ? 'prepartum' : 'late'
  if (key === 'nursing') return 'prepartum'
  return 'early'
})

/** 阶段卡片状态：备孕 / 未设置 / 过期 / 加载中 / 加载失败都不能冒充「孕早期」。 */
const cardStageKey = computed<CardKey>(() => {
  if (store.loading && !store.currentPregnancy) return 'loading'
  if (store.loadError && !store.currentPregnancy) return 'profile-error'
  const raw = rawStageKey.value
  if (raw === 'preparing') return 'preparing'
  if (!age.value || raw === 'unknown') return 'unknown'
  if (raw === 'nursing' || age.value.isOverdue) return 'overdue'
  return panelStageKey.value
})

/** 卡片上方的具体孕周 / 状态；让用户知道推荐是按哪一天算的。 */
const stageContextText = computed(() => {
  if (store.loading && !store.currentPregnancy) return '正在读取档案'
  if (store.loadError && !store.currentPregnancy) return '档案读取失败'
  if (!age.value) return '未设置孕周'
  if (age.value.isPrePregnancy) return '备孕期'
  if (age.value.isOverdue) return `已过预产期 ${Math.abs(age.value.daysUntilDue)} 天`
  return `孕 ${age.value.weeks} 周 ${age.value.days} 天`
})

const STAGE_INFO: Record<CardKey, StageInfo> = {
  loading: {
    name: '正在读取孕期档案',
    desc: '读取完成后会按实际孕周自动推荐运动阶段',
    goal: '本阶段目标：请稍候，正在同步你的孕期档案与孕周',
    exercises: [],
    tagType: 'default',
  },
  'profile-error': {
    name: '孕期档案没拉到',
    desc: '可能是网络或 NAS 服务暂时不可用，下面先展示最保守的孕早期内容',
    goal: '本阶段目标：点击上方「重新读取」再试；若仍失败，请检查 NAS 服务后再回来',
    exercises: [],
    tagType: 'default',
  },
  unknown: {
    name: '尚未设置孕周',
    desc: '先到「设置」完善孕期档案，这里才能按实际孕周推荐',
    goal: '本阶段目标：设置末次月经或预产期后再按孕周运动；在此之前先参考下方保守的孕早期内容',
    exercises: ['散步', '放松呼吸'],
    tagType: 'default',
  },
  preparing: {
    name: '备孕期',
    desc: '先把规律运动的习惯建立起来，怀孕后会更从容',
    goal: '本阶段目标：每周累计 150 分钟中等强度（如快走、游泳、骑行），或先从每周 3~5 次、每次 20~30 分钟开始',
    exercises: ['快走', '游泳', '骑行', '力量训练', '放松呼吸'],
    tagType: 'info',
  },
  overdue: {
    name: '已过预产期',
    desc: '预产期已过，多数宝宝会在 41 周前出生；到 41 周仍未分娩请按医生安排住院评估引产，不要自行催产',
    goal: '本阶段目标：以产检医生评估为准；安全前提下可平地散步、做呼吸练习，出现规律宫缩、破水、阴道出血或胎动明显减少立即就医',
    exercises: ['平地散步（有人陪同）', '腹式呼吸', '拉梅兹呼吸法'],
    tagType: 'warning',
  },
  early: {
    name: '孕早期（1~3月）',
    desc: '以缓慢为主，打好基础',
    goal: '本阶段目标：每周 3~5 次、每次 15~30 分钟，先把习惯建立起来',
    exercises: ['缓慢散步', '温和孕妇瑜伽', '凯格尔', '踝泵抬腿', '放松呼吸'],
    tagType: 'warning',
  },
  mid: {
    name: '孕中期（4~7月）',
    desc: '胎儿稳定，运动黄金期',
    goal: '本阶段目标：每周累计 150 分钟中等强度，约每天 30 分钟、每周 5 天',
    exercises: ['游泳', '散步', '普拉提', '有氧操', '瑜伽'],
    tagType: 'info',
  },
  late: {
    name: '孕晚期（8~9月+）',
    desc: '减轻水肿，锻炼盆底，备战分娩',
    goal: '本阶段目标：每周 3~5 次、每次 20~30 分钟，以"不疲劳"为上限',
    exercises: ['普拉提', '凯格尔', '散步', '坐姿盆底肌'],
    tagType: 'error',
  },
  prepartum: {
    name: '足月与临产前（37 周起）',
    desc: '保持体力，放松身心，迎接分娩',
    goal: '本阶段目标：在医生允许的范围内坚持散步和呼吸练习，外出全程有人陪同',
    exercises: ['散步', '孕妇瑜伽', '呼吸法练习', '分娩球操'],
    tagType: 'success',
  },
}

const currentStage = computed<StageInfo>(() => STAGE_INFO[cardStageKey.value])

/** 折叠面板受控：孕周异步加载 / 跨天切换阶段时，自动展开对应面板（旧的静态默认展开只认首帧）。 */
const expandedNames = ref<Array<string | number>>([panelStageKey.value])
watch(panelStageKey, (key) => {
  expandedNames.value = [key]
})
const isStagePanelOpen = computed(() => expandedNames.value.includes(panelStageKey.value))
const canJumpToPanel = computed(() => cardStageKey.value !== 'loading' && cardStageKey.value !== 'profile-error')

const collapseTop = ref<HTMLElement | null>(null)

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

async function goStagePanel() {
  const key = panelStageKey.value
  const willOpen = !expandedNames.value.includes(key)
  expandedNames.value = willOpen ? [key] : []
  if (!willOpen) return
  await nextTick()
  collapseTop.value?.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'start',
  })
}

async function reloadProfile() {
  if (store.loading) return
  await store.fetchActivePregnancy()
}

const stopSignals = [
  '阴道出血', '腹部疼痛', '规律宫缩', '胎膜早破（流液）', '胎动明显减少', '呼吸困难', '头晕', '头痛', '胸痛', '肌肉无力影响平衡', '小腿疼痛或肿胀',
]

const forbidItems = [
  { icon: '🩸', title: '孕 28 周后前置胎盘', desc: '属运动绝对禁忌；是否限制活动听医生安排，不必自行绝对卧床' },
  { icon: '💉', title: '重度子痫前期 / 未控制的高血压', desc: '属运动绝对禁忌；轻度高血压能否运动需产科医生评估' },
  { icon: '💧', title: '胎膜早破（破水）', desc: '立即停止活动，平卧垫高臀部并尽快就医' },
  { icon: '🔒', title: '宫颈机能不全', desc: '属运动绝对禁忌；但不需要绝对卧床，活动范围遵医嘱' },
  { icon: '🩺', title: '未控制的慢性病 / 严重贫血', desc: '未控制的糖尿病、甲状腺疾病或严重贫血，需先由产科医生评估能否运动' },
  { icon: '🧖', title: '热瑜伽 / 高温汗蒸 / 温泉', desc: '核心体温升高有风险，避免长时间高温环境' },
  { icon: '🤿', title: '潜水（全程）', desc: '气压变化威胁胎儿，孕期禁止' },
  { icon: '⛷️', title: '有跌倒风险的运动', desc: '滑雪、骑马、滑冰、对抗性球类' },
  { icon: '🫁', title: '憋气用力', desc: '举重搬重物憋气会血压骤升' },
  { icon: '🦋', title: '蝶泳', desc: '腰背过度反弓易拉伤，不推荐' },
  { icon: '🏃', title: '剧烈 / 对抗性运动', desc: '运动不增加流产风险，但剧烈对抗有腹部外伤和跌倒风险' },
  { icon: '🛁', title: '长时间热水浴', desc: '水温过高、泡太久易头晕，孕晚期尤其要避免' },
  { icon: '🤰', title: '仰卧时间过长', desc: '孕中期后压迫下腔静脉，影响回心血量，可能头晕心慌' },
]
</script>

<style scoped>
.exercise-guide {
  padding: 0 0 var(--space-6);
}

/* ── 头部 ── */
.eg-header {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-5) var(--space-4);
  background: linear-gradient(135deg, var(--primary-600, #a83468) 0%, var(--primary-700, #862952) 100%);
  border-radius: var(--radius-lg);
  color: var(--text-inverse);
  margin-bottom: var(--space-4);
  box-shadow: var(--glow-pink);
}
.eg-icon { font-size: 36px; }
.eg-title h2 { font-size: 20px; font-weight: 700; margin: 0 0 2px; }
.eg-title p { font-size: 13px; color: var(--primary-100, #ffe1ee); margin: 0; }

/* ── 当前阶段卡片（浅底 + 阶段色竖条，与 RecordList 阶段标签同源）── */
.eg-current-stage {
  border-radius: var(--radius-md);
  padding: 16px 18px;
  margin-bottom: 16px;
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-left: 4px solid var(--primary-color);
  box-shadow: var(--shadow-sm);
}
.eg-current-stage.stage-early { background: var(--stage-early-bg, #fff5e8); border-left-color: var(--stage-early-color, #f29e51); }
.eg-current-stage.stage-mid { background: var(--stage-mid-bg, #e8f5fc); border-left-color: var(--stage-mid-color, #4fb6e8); }
.eg-current-stage.stage-late { background: var(--stage-late-bg, #fde7ed); border-left-color: var(--stage-late-color, #ec5d8a); }
.eg-current-stage.stage-prepartum { background: var(--stage-nursing-bg, #ebf7ed); border-left-color: var(--stage-nursing-color, #5bbe70); }
.stage-label { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; color: var(--text-hint); }
.eg-current-stage h3 { font-size: 17px; font-weight: 700; margin: 4px 0 6px; color: var(--text-color); }
.stage-desc { font-size: 13px; color: var(--text-secondary); margin: 0 0 8px; }
.stage-goal {
  font-size: 12.5px;
  line-height: 1.5;
  margin: 0 0 10px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--text-color);
}
.stage-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.eg-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  margin-top: 12px;
  padding: 0 16px;
  border: 1px solid var(--primary-color);
  border-radius: var(--radius-full);
  background: var(--bg-card);
  color: var(--primary-700);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.eg-jump-btn:hover { background: var(--primary-50); }
.eg-jump-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

/* ── 阶段状态提示（未设置 / 备孕 / 读取失败）── */
.eg-collapse { scroll-margin-top: 72px; }
.eg-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin: 0 0 16px;
  padding: 10px 14px;
  border-radius: var(--radius-sm);
  background: var(--bg-tint-blue);
  color: var(--info-ink);
  font-size: 13px;
  line-height: 1.55;
}
.eg-hint-error { background: var(--bg-tint-danger); color: var(--error-ink); }
.eg-inline-link {
  color: var(--primary-700);
  font-weight: 600;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.eg-inline-link:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; border-radius: var(--radius-xs); }
.eg-retry-btn {
  min-height: 40px;
  margin-left: auto;
  padding: 0 14px;
  border: 1px solid var(--error-color);
  border-radius: var(--radius-sm);
  background: var(--bg-card);
  color: var(--error-ink);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.eg-retry-btn:disabled { opacity: 0.6; cursor: default; }
.eg-retry-btn:focus-visible { outline: 2px solid var(--primary-color); outline-offset: 2px; }

/* ── 提示框 ── */
.eg-tip {
  border-radius: var(--radius-sm);
  padding: 10px 14px;
  display: flex;
  gap: 8px;
  align-items: flex-start;
  font-size: 13.5px;
  line-height: 1.55;
  margin: 10px 0;
}
.eg-tip strong { font-size: 12.5px; }
.eg-tip-info   { background: var(--bg-tint-blue, #f4f8ff);   border-left: 3px solid var(--info-color, #4fb6e8);    color: var(--info-ink, #17709b); }
.eg-tip-warn   { background: var(--bg-tint-cream, #fff9ec);  border-left: 3px solid var(--warning-color, #f0a020); color: var(--warning-ink, #7d4f0d); }
.eg-tip-good   { background: var(--bg-tint-mint, #f1faf4);   border-left: 3px solid var(--success-color, #4ea750); color: var(--success-ink, #3f7f42); }
.eg-tip-danger { background: var(--bg-tint-danger, #fdf2f2); border-left: 3px solid var(--error-color, #e64646);   color: var(--error-ink, #b32d2d); }

/* ── 运动卡片 ── */
.eg-card {
  background: var(--bg-card);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-md);
  padding: 14px 16px;
  margin: 10px 0;
  box-shadow: var(--shadow-sm);
}
.card-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
}
.eg-card p { font-size: 13.5px; color: var(--text-secondary); line-height: 1.65; margin: 0; }
.card-steps, .card-steps ol {
  margin: 8px 0 0;
  padding-left: 20px;
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.7;
}
.card-steps li, .card-steps ol li { margin-bottom: 3px; }

/* ── 步骤网格 ── */
.step-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 10px;
  margin-top: 10px;
}
.step-block {
  background: var(--bg-tint-blue, #f4f8ff);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  padding: 12px;
}
.step-block strong { font-size: 14px; color: var(--info-ink, #17709b); display: block; margin-bottom: 6px; }
.step-block ol { padding-left: 18px; margin: 0; font-size: 12.5px; line-height: 1.65; }
.step-block li { margin-bottom: 2px; }

/* ── 阶段网格（临产前/特殊场景）── */
.phase-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(155px, 1fr));
  gap: 10px;
  margin-top: 10px;
}
.phase-item {
  background: var(--bg-card);
  border-radius: var(--radius-md);
  padding: 12px 14px;
  border-left: 3px solid var(--border-color);
}
.phase-item strong { font-size: 14px; color: var(--text-color); display: block; margin-bottom: 4px; }
.phase-item p { font-size: 12px; color: var(--text-secondary); margin: 0; line-height: 1.5; }
.phase-item.orange { background: var(--stage-early-bg, #fff5e8);     border-color: var(--stage-early-color, #f29e51); }
.phase-item.yellow { background: var(--bg-tint-cream, #fff9ec);      border-color: var(--warning-color, #f0a020); }
.phase-item.green  { background: var(--bg-tint-mint, #f1faf4);       border-color: var(--success-color, #4ea750); }
.phase-item.blue   { background: var(--bg-tint-blue, #f4f8ff);       border-color: var(--info-color, #4fb6e8); }
.phase-item.purple { background: var(--stage-preparing-bg, #f4f6fa); border-color: var(--accent-lilac, #b08fd6); }
.phase-item.pink   { background: var(--stage-late-bg, #fde7ed);      border-color: var(--primary-color, #c44680); }

/* ── 停止信号 ── */
.forbid-heading {
  margin-bottom: 8px;
  color: var(--error-ink);
  font-size: 14px;
  font-weight: 600;
  line-height: 1.5;
}
.forbid-heading-sub {
  margin: 16px 0 8px;
  color: var(--text-color);
}
.signal-list {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* ── 禁忌网格 ── */
.forbid-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 8px;
}
.forbid-item {
  background: var(--bg-tint-danger, #fdf2f2);
  border: 1px solid var(--border-color);
  border-radius: var(--radius-sm);
  padding: 10px 12px;
  text-align: center;
}
.fi-icon { font-size: 24px; display: block; margin-bottom: 4px; }
.forbid-item strong { font-size: 13px; color: var(--error-ink, #b32d2d); display: block; }
.forbid-item small { font-size: 11.5px; color: var(--text-hint); display: block; margin-top: 2px; }

/* ── 底部声明 ── */
.eg-footer {
  text-align: center;
  padding: 20px 16px;
  margin-top: 20px;
  border-top: 1px solid var(--border-color);
  font-size: 12px;
  color: var(--text-hint);
  line-height: 1.7;
}
.eg-footer p { margin: 2px 0; }

/* ── Collapse 样式微调 ── */
:deep(.n-collapse-item__header) {
  font-size: 15px !important;
  font-weight: 700 !important;
  padding: 14px 4px !important;
}
:deep(.n-collapse-item__content-inner) {
  padding: 4px 0 16px !important;
}
</style>
