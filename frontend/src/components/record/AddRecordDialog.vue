<template>
  <n-modal v-model:show="visible" preset="card" :title="editRecord ? '编辑记录' : '添加记录'" style="max-width: 620px; width: 90vw;">
    <div class="add-record-form">
      <!-- 记录类型选择 -->
      <div v-if="!editRecord" class="type-selector">
        <div
          v-for="t in visibleRecordTypes"
          :key="t.value"
          class="type-tag"
          :class="{ selected: selectedType === t.value }"
          @click="selectedType = t.value"
        >
          <span class="type-icon"><AppIcon :name="t.icon" :size="18" /></span>
          <span class="type-label">{{ t.label }}</span>
        </div>
      </div>

      <!-- 动态表单 -->
      <div class="form-area">
        <!-- 体重（2026-12-23：单位可切换 kg / 斤，库里仍统一存 kg） -->
        <template v-if="selectedType === 'weight'">
          <div class="form-group">
            <div class="weight-unit-head">
              <label>体重 ({{ weightUnitLabel }})</label>
              <div class="weight-unit-switch" role="group" aria-label="体重单位">
                <button
                  v-for="u in WEIGHT_UNIT_OPTIONS"
                  :key="u.value"
                  type="button"
                  class="weight-unit-btn"
                  :class="{ active: weightUnit === u.value }"
                  :aria-pressed="weightUnit === u.value"
                  @click="changeWeightUnit(u.value)"
                >{{ u.label }}</button>
              </div>
            </div>
            <n-input-number
              v-model:value="formData.weight"
              :min="weightInputBounds().min"
              :max="weightInputBounds().max"
              :step="weightInputStep()"
              :placeholder="`请输入体重（${weightUnitLabel}）`"
              style="width: 100%"
            />
            <div class="weight-unit-hint">按 kg 统一保存{{ weightUnit === 'jin' ? '；填「斤」会自动换算（1 kg = 2 斤）' : '；可切到「斤」直接填' }}</div>
          </div>
          <div class="form-hint">孕早期体重变化通常不大，整个孕期增重范围因孕前 BMI 而异（可参考统计页增重参考）；短期明显增重或下降请咨询医生</div>
        </template>

        <!-- 三围（胸围 / 腰围 / 臀围）—— 类型键仍是 waist，老数据不受影响 -->
        <template v-if="selectedType === 'waist'">
          <div class="form-group">
            <label>胸围 (cm)</label>
            <n-input-number v-model:value="formData.bust" :min="50" :max="220" :step="0.1" placeholder="如：92" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>腰围 (cm)</label>
            <n-input-number v-model:value="formData.waist" :min="40" :max="200" :step="0.1" placeholder="如：85" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>臀围 (cm)</label>
            <n-input-number v-model:value="formData.hip" :min="60" :max="230" :step="0.1" placeholder="如：95" style="width: 100%" />
          </div>
          <div class="form-hint">只填其中一两项也可以；建议固定时间（如晨起空腹）测量，便于前后对比</div>
        </template>

        <!-- 水肿 -->
        <template v-if="selectedType === 'edema'">
          <div class="form-group">
            <label>水肿程度</label>
            <n-radio-group v-model:value="formData.edemaLevel" size="small">
              <n-radio-button value="none">无</n-radio-button>
              <n-radio-button value="mild">轻度</n-radio-button>
              <n-radio-button value="moderate">中度</n-radio-button>
              <n-radio-button value="severe">重度</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">孕晚期轻微水肿较常见，可抬高下肢、少盐饮食；若短期内明显加重，或伴头痛、视物模糊、血压升高，请立即就医；若出现单侧下肢肿胀、疼痛，需警惕静脉血栓，请及时就诊</div>
        </template>

        <!-- 阴道分泌物 -->
        <template v-if="selectedType === 'discharge'">
          <div class="form-group">
            <label>分泌物情况</label>
            <n-radio-group v-model:value="formData.vaginalDischarge" size="small">
              <n-radio-button value="normal">正常</n-radio-button>
              <n-radio-button value="more">偏多</n-radio-button>
              <n-radio-button value="abnormal">异常</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">孕期分泌物增多多为正常；若出现异味、颜色异常、豆腐渣样，或伴瘙痒灼痛，请就医检查；若阴道持续流出清亮液体、像流水一样止不住，需警惕胎膜早破，请立即就医</div>
        </template>

        <!-- 皮肤状况 -->
        <template v-if="selectedType === 'skin'">
          <div class="form-group">
            <label>皮肤状况</label>
            <n-radio-group v-model:value="formData.skinCondition" size="small">
              <n-radio-button value="normal">正常</n-radio-button>
              <n-radio-button value="stretch_marks">妊娠纹</n-radio-button>
              <n-radio-button value="itchy">瘙痒</n-radio-button>
              <n-radio-button value="melasma">色素沉着</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">妊娠纹多出现在腹部与大腿，控制体重增速有帮助；若出现无皮疹的全身瘙痒（尤其手心脚心），请尽快就医排查胆汁淤积</div>
        </template>

        <!-- 排尿情况 -->
        <template v-if="selectedType === 'urination'">
          <div class="form-group">
            <label>排尿情况</label>
            <n-radio-group v-model:value="formData.urinationFrequency" size="small">
              <n-radio-button value="normal">正常</n-radio-button>
              <n-radio-button value="frequent">尿频</n-radio-button>
              <n-radio-button value="painful">尿痛</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">孕早期与孕晚期尿频多为正常（子宫压迫膀胱）；若伴尿痛、尿急或发热，可能是尿路感染，需尽早就医，不要自行用药</div>
        </template>

        <!-- 血压 -->
        <template v-if="selectedType === 'blood_pressure'">
          <div class="form-row">
            <div class="form-group flex-1">
              <label>收缩压 (mmHg)</label>
              <n-input-number v-model:value="formData.bpSystolic" :min="60" :max="200" placeholder="收缩压" style="width: 100%" />
            </div>
            <div class="form-group flex-1">
              <label>舒张压 (mmHg)</label>
              <n-input-number v-model:value="formData.bpDiastolic" :min="40" :max="140" placeholder="舒张压" style="width: 100%" />
            </div>
          </div>
          <div class="form-hint">孕期血压 ≥140/90 mmHg 提示偏高，需警惕妊娠期高血压；≥160/110 mmHg 或伴头痛、视物模糊、上腹不适，请立即就医</div>
        </template>

        <!-- 血糖 -->
        <template v-if="selectedType === 'blood_glucose'">
          <div class="form-group">
            <label>测量时间</label>
            <n-radio-group v-model:value="formData.glucoseTime" size="small">
              <n-radio-button value="fasting">空腹</n-radio-button>
              <n-radio-button value="1h">餐后1h</n-radio-button>
              <n-radio-button value="2h">餐后2h</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-group">
            <label>血糖值 (mmol/L)</label>
            <n-input-number v-model:value="formData.glucoseValue" :min="0" :max="30" :step="0.1" placeholder="血糖值" style="width: 100%" />
          </div>
          <div class="form-hint">妊娠期血糖管理目标通常为：空腹 ＜5.3、餐后1小时 ＜7.8、餐后2小时 ＜6.7 mmol/L（日常自测口径）；具体目标请遵医嘱</div>
        </template>

        <!-- 胎动 -->
        <template v-if="selectedType === 'fetal_movement'">
          <div class="form-row">
            <div class="form-group flex-1">
              <label>胎动次数</label>
              <n-input-number v-model:value="formData.fetalMovementCount" :min="0" :max="200" placeholder="次数" style="width: 100%" />
            </div>
            <div class="form-group flex-1">
              <label>时长 (分钟)</label>
              <n-input-number v-model:value="formData.fetalMovementDuration" :min="0" :max="120" placeholder="分钟" style="width: 100%" />
            </div>
          </div>
          <div class="form-hint">孕 28 周起可每天自数胎动：取左侧卧位（不要仰卧），专心连续数 2 小时，≥10 次为满意；不足 10 次或胎动明显减少，请及时就医做胎心监护（NST）或超声评估</div>
        </template>

        <!-- 宫缩 -->
        <template v-if="selectedType === 'contraction'">
          <div class="form-row">
            <div class="form-group flex-1">
              <label>开始时间</label>
              <n-time-picker v-model:formatted-value="formData.contractionStart" format="HH:mm" placeholder="开始" style="width: 100%" />
            </div>
            <div class="form-group flex-1">
              <label>结束时间</label>
              <n-time-picker v-model:formatted-value="formData.contractionEnd" format="HH:mm" placeholder="结束" style="width: 100%" />
            </div>
          </div>
          <div class="form-row">
            <div class="form-group flex-1">
              <label>间隔 (分钟)</label>
              <n-input-number v-model:value="formData.contractionInterval" :min="0" :max="60" placeholder="间隔" style="width: 100%" />
            </div>
            <div class="form-group flex-1">
              <label>疼痛程度</label>
              <n-select v-model:value="formData.contractionPain" :options="[
                { label: '无感', value: '无感' },
                { label: '轻微', value: '轻微' },
                { label: '明显', value: '明显' },
                { label: '剧烈', value: '剧烈' },
              ]" placeholder="选择疼痛程度" style="width: 100%" />
            </div>
          </div>
          <div class="form-hint">孕晚期偶发、不规律、无痛的发紧多为假性宫缩；若宫缩规律（如每 5~6 分钟一次、每次持续 30 秒以上），或伴腹痛加重、见红、阴道流液，请立即就医</div>
        </template>

        <!-- 症状 -->
        <template v-if="selectedType === 'symptoms'">
          <SymptomPicker v-model="formData.symptoms" :active="show && selectedType === 'symptoms'" />
          <div class="form-hint">如出现剧烈腹痛、阴道出血、持续头痛或视物模糊、胎动明显减少等情况，请立即就医；记录可带给产检医生参考</div>
        </template>

        <!-- 用药（临时补记：长期按医嘱吃的请去 /dose-plan 建计划，会到点提醒 + 打卡） -->
        <template v-if="selectedType === 'medication'">
          <div class="dose-hint">
            长期按医嘱吃的（如优甲乐）请到<router-link to="/dose-plan">「用药/补充」</router-link>建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。
          </div>
          <div class="form-group">
            <label>药品名称</label>
            <n-input v-model:value="formData.medName" placeholder="请输入药品名称" />
          </div>
          <div class="form-row">
            <div class="form-group flex-1">
              <label>剂量</label>
              <n-input v-model:value="formData.medDosage" placeholder="如 500mg" />
            </div>
            <div class="form-group flex-1">
              <label>频率</label>
              <n-input v-model:value="formData.medFrequency" placeholder="如 一日三次" />
            </div>
          </div>
          <div class="form-hint">孕期用药前请先咨询医生或药师；已确诊疾病需长期服药的，不要自行停药或减量</div>
        </template>

        <!-- 饮食（三餐+加餐列表） -->
        <template v-if="selectedType === 'diet'">
          <div class="diet-meals-list">
            <!-- ⚠️ key 用稳定 id，不能用下标 idx：
                 这个列表**会在中间删除**（removeDietMeal），用下标当 key 时 Vue 会
                 复用被删项的 DOM，n-input / n-select 的内部状态（焦点、光标、
                 下拉是否展开）会串到隔壁那一餐 —— 表现是"删了一餐，另一餐的内容跳过来"。
                 addDietMeal/removeDietMeal 里与 mealKeys 成对增删。 -->
            <div v-for="(meal, idx) in formData.dietMeals" :key="mealKeys.keyList[idx]" class="diet-meal-item">
              <div class="diet-meal-row">
                <n-select v-model:value="meal.type" :options="dietMealOptions" size="small" style="width: 90px" />
                <n-input v-model:value="meal.content" type="textarea" placeholder="记录吃了什么..." :rows="2" style="flex: 1" />
                <n-button v-if="formData.dietMeals.length > 1" quaternary circle type="error" size="small" @click="removeDietMeal(idx)" :aria-label="`删除${meal.type || '这一餐'}`" style="margin-left: 4px; flex-shrink: 0">×</n-button>
              </div>
            </div>
            <n-button dashed block @click="addDietMeal" style="margin-top: 8px">+ 添加一餐</n-button>
          </div>
          <div class="form-hint">孕期饮食注意生熟分开、肉蛋奶煮熟，避免饮酒和未巴氏消毒的奶制品；记录大致吃了什么即可</div>
        </template>

        <!-- 好习惯 -->
        <template v-if="selectedType === 'habit'">
          <div class="form-group">
            <label>好习惯内容</label>
            <n-input v-model:value="formData.habitText" type="textarea" placeholder="记录今天坚持的好习惯..." :rows="3" />
          </div>
        </template>

        <!-- 运动 -->
        <template v-if="selectedType === 'exercise'">
          <div class="form-group">
            <label>运动类型</label>
            <n-input v-model:value="formData.exerciseType" placeholder="如 散步、瑜伽、游泳" />
          </div>
          <div class="form-group">
            <label>运动时长 (分钟)</label>
            <n-input-number v-model:value="formData.exerciseDuration" :min="0" :max="300" placeholder="分钟" style="width: 100%" />
          </div>
          <!-- 强度感受：记录页小弹窗早就有这一项，这里一直没有 —— 补上以保持两个录入入口一致 -->
          <div class="form-group">
            <label>强度感受（可选）</label>
            <n-radio-group v-model:value="formData.exerciseIntensity">
              <n-radio-button v-for="o in exerciseIntensityOptions" :key="o.value" :value="o.value">{{ o.label }}</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">无禁忌时孕期一般建议每周至少 150 分钟中等强度运动（如快走、游泳、孕期瑜伽）；如出现出血、腹痛、阴道流液或明显不适，请停止运动并及时就医</div>
        </template>

        <!-- 睡眠 -->
        <template v-if="selectedType === 'sleep'">
          <div class="form-row">
            <div class="form-group flex-1">
              <label>入睡时间</label>
              <n-select v-model:value="formData.sleepBedtime" :options="timeOptions" placeholder="选择" filterable style="width: 100%" />
            </div>
            <div class="form-group flex-1">
              <label>起床时间</label>
              <n-select v-model:value="formData.sleepWaketime" :options="timeOptions" placeholder="选择" filterable style="width: 100%" />
            </div>
          </div>
          <div class="form-group">
            <label>睡眠质量</label>
            <div class="sleep-quality-group">
              <button
                v-for="sq in sleepQualityOptions"
                :key="sq.value"
                class="sleep-quality-btn"
                :class="{ active: formData.sleepQuality === sq.value }"
                @click="formData.sleepQuality = sq.value as 'good' | 'fair' | 'poor'"
              >{{ sq.label }}</button>
            </div>
          </div>
          <div class="form-hint">孕晚期建议侧卧（左右均可），避免长时间仰卧</div>
        </template>

        <!-- 饮水 -->
        <template v-if="selectedType === 'water'">
          <div class="form-group">
            <label>饮水量 ({{ waterUnitLabel }})</label>
            <n-input-number v-model:value="waterDisplayValue" :min="waterBounds.min" :max="waterBounds.max" :step="waterBounds.step" :placeholder="waterBounds.placeholder" :title="waterAdviceText" style="width: 100%" />
          </div>
          <div class="form-hint">孕期每日饮水建议：孕早期约 1500~1700 ml，孕中晚期约 1700 ml（《中国居民膳食指南（2022）》）；出汗多或天热可适当增加（按 ml 统一保存{{ unitPrefs.water === 'l' ? '；当前按 L 输入：约 1.5~1.7 L / 1.7 L' : '；可切到「L」直接填' }}）</div>
        </template>

        <!-- 排便 -->
        <template v-if="selectedType === 'stool'">
          <div class="form-group">
            <label>排便次数</label>
            <n-input-number v-model:value="formData.stoolCount" :min="0" :max="10" placeholder="次数" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>便质</label>
            <n-radio-group v-model:value="formData.stoolConsistency" size="small">
              <n-radio-button value="hard">干硬</n-radio-button>
              <n-radio-button value="normal">正常</n-radio-button>
              <n-radio-button value="soft">偏软</n-radio-button>
              <n-radio-button value="diarrhea">腹泻</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-group">
            <label>颜色</label>
            <n-radio-group v-model:value="formData.stoolColor" size="small">
              <n-radio-button value="brown">棕色</n-radio-button>
              <n-radio-button value="dark">深色</n-radio-button>
              <n-radio-button value="green">绿色</n-radio-button>
              <n-radio-button value="yellow">黄色</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">孕期便秘较常见：多喝水、增加膳食纤维、适量活动有帮助；若便血、黑便或持续腹泻，请就医</div>
        </template>

        <!-- 体温 -->
        <template v-if="selectedType === 'temperature'">
          <div class="form-group">
            <label>体温 ({{ tempUnitLabel }})</label>
            <n-input-number v-model:value="tempDisplayValue" :min="tempBounds.min" :max="tempBounds.max" :step="tempBounds.step" :placeholder="tempBounds.placeholder" :title="tempAdviceText" style="width: 100%" />
          </div>
          <div class="form-hint">孕期基础体温可较平时略高（约 0.3~0.5℃）；腋温 ≥37.3℃ 建议复测，≥38℃ 或伴寒战、咽痛等不适请及时就医（按 ℃ 统一保存{{ unitPrefs.temp === 'f' ? '；填「℉」会自动换算' : '；可切到「℉」直接填' }}）</div>
        </template>

        <!-- HCG -->
        <template v-if="selectedType === 'hcg'">
          <div class="form-group">
            <label>HCG 值 (mIU/mL)</label>
            <n-input-number v-model:value="formData.hcgValue" :min="0" :step="1" placeholder="如：50000" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>孕周（按记录日期自动计算，可手动改）</label>
            <n-input-number :value="formData.hcgWeeks" @update:value="onHcgWeeksInput" :min="0" :max="42" :step="0.1" placeholder="如：6.5" style="width: 100%" />
            <div v-if="autoHcgAge.valid" class="auto-week-hint">
              按末次月经/预产期自动算：孕 {{ autoHcgAge.weeks }} 周 {{ autoHcgAge.days }} 天（{{ hcgWeeksTouched ? '当前为手动填写' : `已自动填入 ${autoHcgAge.decimal} 周` }}）
              <button v-if="hcgWeeksTouched" type="button" class="auto-week-redo" @click="reAutoFillHcgWeeks">按日期重算</button>
            </div>
            <div v-else-if="hcgAutoNote" class="auto-week-hint">{{ hcgAutoNote }}</div>
          </div>
          <div class="form-hint">孕早期约 8~10 周达到峰值，之后逐渐下降；参考范围因孕周和检测方法不同而异，请以检验报告单为准</div>
        </template>

        <!-- 孕酮 -->
        <template v-if="selectedType === 'progesterone'">
          <div class="form-group">
            <label>孕酮 (ng/mL)</label>
            <n-input-number v-model:value="formData.progesterone" :min="0" :max="1000" :step="0.1" placeholder="如：25.6" style="width: 100%" />
          </div>
          <div class="form-hint">参考范围因孕周和检测方法不同而异，请以检验报告单为准；数值异常请咨询医生</div>
        </template>

        <!-- 雌二醇 -->
        <template v-if="selectedType === 'estradiol'">
          <div class="form-group">
            <label>雌二醇 (pg/mL)</label>
            <n-input-number v-model:value="formData.estradiol" :min="0" :max="100000" :step="1" placeholder="如：300" style="width: 100%" />
          </div>
          <div class="form-hint">参考范围因孕周和检测方法不同而异，请以检验报告单为准；数值异常请咨询医生</div>
        </template>

        <!-- 促黄体生成素 -->
        <template v-if="selectedType === 'lh'">
          <div class="form-group">
            <label>促黄体生成素 (mIU/mL)</label>
            <n-input-number v-model:value="formData.lh" :min="0" :max="1000" :step="0.1" placeholder="如：1.2" style="width: 100%" />
          </div>
          <div class="form-hint">孕期检测多用于辅助判断，请以检验报告单和医生解读为准</div>
        </template>

        <!-- B超孕囊 -->
        <template v-if="selectedType === 'gestational_sac'">
          <div class="form-group">
            <label>孕囊大小（长 × 宽 × 高，mm，可选）</label>
            <div style="display: flex; gap: 6px; align-items: center">
              <n-input-number v-model:value="formData.sacLength" :min="0" :max="120" :step="0.1" placeholder="长 如 14" style="flex: 1" />
              <span>×</span>
              <n-input-number v-model:value="formData.sacWidth" :min="0" :max="120" :step="0.1" placeholder="宽 如 13" style="flex: 1" />
              <span>×</span>
              <n-input-number v-model:value="formData.sacHeight" :min="0" :max="120" :step="0.1" placeholder="高 如 10" style="flex: 1" />
            </div>
            <div v-if="sacDimsFilled === 1" class="form-hint">孕囊大小至少要填长、宽、高里的 2 项；只有 1 个数值时请直接填平均直径</div>
          </div>
          <div class="form-group">
            <label>孕囊平均直径 (mm)</label>
            <n-input-number v-model:value="formData.gestational_sac" :min="0" :max="120" :step="0.1" :disabled="sacAutoMean != null" placeholder="如：18（或填上方大小自动计算）" style="width: 100%" />
          </div>
          <div class="form-hint">按 B超报告单填写：报告写「孕囊大小 14×13×10mm」就把长、宽、高填到上方（至少填 2 项），平均直径自动按三径均值算（14、13、10 → 12.3mm）；只给一个平均直径的值时可直接填下方。孕 5~6 周约 5~15mm，不同医院测量口径不同，以 B超报告单和医生解读为准</div>
        </template>

        <!-- 宫高 -->
        <template v-if="selectedType === 'fundal_height'">
          <div class="form-group">
            <label>宫高 (cm)</label>
            <n-input-number v-model:value="formData.fundal_height" :min="0" :max="60" :step="0.1" placeholder="如：26.5" style="width: 100%" />
          </div>
          <div class="form-hint">产检测量：耻骨联合上缘到子宫底的距离（cm），孕中晚期每次产检记录，以医生测量为准</div>
        </template>

        <!-- 腹围 -->
        <template v-if="selectedType === 'abdominal_girth'">
          <div class="form-group">
            <label>腹围 (cm)</label>
            <n-input-number v-model:value="formData.abdominal_girth" :min="40" :max="200" :step="0.1" placeholder="如：92" style="width: 100%" />
          </div>
          <div class="form-hint">产检测量：经肚脐绕腹一周的长度（cm），与三围里的「腰围」不是同一项</div>
        </template>

        <!-- 胎位 -->
        <template v-if="selectedType === 'fetal_position'">
          <div class="form-group">
            <label>胎位</label>
            <n-radio-group v-model:value="formData.fetal_position" size="small">
              <n-radio-button value="头位">头位</n-radio-button>
              <n-radio-button value="臀位">臀位</n-radio-button>
              <n-radio-button value="横位">横位</n-radio-button>
              <n-radio-button value="斜位">斜位</n-radio-button>
            </n-radio-group>
          </div>
          <div class="form-hint">产检四步触诊或 B 超所见，孕 28 周后每次产检记录；孕 30 周前臀位多可自行转为头位，30 周后仍为臀位是否矫正请遵医嘱；是否入盆等医生说明可写进备注</div>
        </template>

        <!-- 宫颈长度 -->
        <template v-if="selectedType === 'cervical_length'">
          <div class="form-group">
            <label>宫颈长度 (mm)</label>
            <n-input-number v-model:value="formData.cervical_length" :min="0" :max="100" :step="0.1" placeholder="如：35" style="width: 100%" />
          </div>
          <div class="form-hint">经阴道超声测量（mm）；孕中期（尤其 16~24 周）一般 ≥25mm，偏短提示早产风险，请遵医嘱随访</div>
        </template>

        <!-- 羊水指数 -->
        <template v-if="selectedType === 'amniotic_fluid_index'">
          <div class="form-group">
            <label>羊水指数 (cm)</label>
            <n-input-number v-model:value="formData.amniotic_fluid_index" :min="0" :max="50" :step="0.1" placeholder="如：12.5" style="width: 100%" />
          </div>
          <div class="form-hint">B 超四项羊水暗区之和（AFI，cm），孕中晚期一般 8~24cm；≤5cm 或 ≥25cm 需医生评估，以 B 超报告和医生解读为准</div>
        </template>

        <!-- 脐动脉S/D -->
        <template v-if="selectedType === 'umbilical_sd'">
          <div class="form-group">
            <label>脐动脉S/D 比值</label>
            <n-input-number v-model:value="formData.umbilical_sd" :min="0" :max="10" :step="0.01" placeholder="如：2.5" style="width: 100%" />
          </div>
          <div class="form-hint">B 超脐动脉血流 S/D 比值，孕 30 周后一般 ＜3.0（随孕周下降）；孕周较小或数值偏高，请以 B 超报告和医生解读为准</div>
        </template>

        <!-- 胎儿估重 -->
        <template v-if="selectedType === 'fetal_weight_est'">
          <div class="form-group">
            <label>胎儿估重 (g)</label>
            <n-input-number v-model:value="formData.fetal_weight_est" :min="0" :max="6000" :step="10" placeholder="如：2500" style="width: 100%" />
          </div>
          <div class="form-hint">B 超估算胎儿体重（g），存在约 ±10%~15% 的估算误差，看趋势即可，以 B 超报告和医生评估为准</div>
        </template>

        <!-- 血红蛋白 -->
        <template v-if="selectedType === 'hemoglobin'">
          <div class="form-group">
            <label>血红蛋白 (g/L)</label>
            <n-input-number v-model:value="formData.hemoglobin" :min="0" :max="250" :step="1" placeholder="如：118" style="width: 100%" />
          </div>
          <div class="form-hint">血常规里的血红蛋白（Hb，g/L）；孕期低于 110 g/L 提示妊娠期贫血（缺铁性贫血最常见），请遵医嘱进一步评估</div>
        </template>

        <!-- 促甲状腺激素 -->
        <template v-if="selectedType === 'tsh'">
          <div class="form-group">
            <label>促甲状腺激素 (mIU/L)</label>
            <n-input-number v-model:value="formData.tsh" :min="0" :max="100" :step="0.01" placeholder="如：1.8" style="width: 100%" />
          </div>
          <div class="form-hint">甲功（TSH，mIU/L）；孕期参考范围随孕周和医院检测方法不同，请以检验报告单为准</div>
        </template>

        <!-- 铁蛋白 -->
        <template v-if="selectedType === 'ferritin'">
          <div class="form-group">
            <label>铁蛋白 (ng/mL)</label>
            <n-input-number v-model:value="formData.ferritin" :min="0" :max="1000" :step="1" placeholder="如：45" style="width: 100%" />
          </div>
          <div class="form-hint">血清铁蛋白（ng/mL），反映体内铁储备；低于 20 ng/mL 提示铁缺乏，是否补铁及剂量请遵医嘱</div>
        </template>

        <!-- 维生素D -->
        <template v-if="selectedType === 'vitamin_d'">
          <div class="form-group">
            <label>维生素D (ng/mL)</label>
            <n-input-number v-model:value="formData.vitamin_d" :min="0" :max="200" :step="0.1" placeholder="如：28" style="width: 100%" />
          </div>
          <div class="form-hint">25-羟维生素D（ng/mL）；低于 20 ng/mL 常视为缺乏，是否需要补充及剂量请遵医嘱</div>
        </template>

        <!-- 糖化血红蛋白 -->
        <template v-if="selectedType === 'hba1c'">
          <div class="form-group">
            <label>糖化血红蛋白 (%)</label>
            <n-input-number v-model:value="formData.hba1c" :min="0" :max="20" :step="0.1" placeholder="如：5.2" style="width: 100%" />
          </div>
          <div class="form-hint">糖化血红蛋白（HbA1c，%），反映近 2~3 个月平均血糖；孕期不能替代 OGTT 糖耐检查，控制目标请遵医嘱</div>
        </template>

        <!-- 总胆汁酸 -->
        <template v-if="selectedType === 'bile_acid'">
          <div class="form-group">
            <label>总胆汁酸 (μmol/L)</label>
            <n-input-number v-model:value="formData.bile_acid" :min="0" :max="500" :step="0.1" placeholder="如：3.5" style="width: 100%" />
          </div>
          <div class="form-hint">总胆汁酸（TBA，μmol/L），孕中晚期筛查妊娠期肝内胆汁淤积症（ICP）；升高或伴皮肤瘙痒（尤其手足心）请及时就医</div>
        </template>

        <!-- 尿酸 -->
        <template v-if="selectedType === 'uric_acid'">
          <div class="form-group">
            <label>尿酸 (μmol/L)</label>
            <n-input-number v-model:value="formData.uricAcid" :min="0" :max="1000" :step="1" placeholder="如：280" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>时段</label>
            <n-select v-model:value="formData.uricAcidPeriod" :options="[
              { label: '空腹', value: '空腹' },
              { label: '餐后2小时', value: '餐后2小时' },
              { label: '随机', value: '随机' },
            ]" placeholder="选择时段" style="width: 100%" />
          </div>
          <div class="form-hint">非孕期女性约 150~360 μmol/L；孕期血尿酸随孕周变化（孕早期偏低、孕晚期逐渐回升），参考范围以检验报告单为准，明显升高请咨询医生</div>
        </template>

        <!-- 营养补充（临时补记：同上） -->
        <template v-if="selectedType === 'supplement'">
          <div class="dose-hint">
            长期按医嘱吃的（如叶酸、钙片）请到<router-link to="/dose-plan">「用药/补充」</router-link>建计划 —— 到点自动提醒、吃完打卡。这里只做临时补记。
          </div>
          <div class="form-group">
            <label>今日补充</label>
            <div class="tag-grid">
              <span v-for="s in supplementOptions" :key="s"
                class="supp-tag" :class="{ selected: formData.supplementItems.includes(s) }"
                @click="toggleSupplement(s)">{{ s }}</span>
            </div>
          </div>
          <div class="form-hint">补充剂种类和剂量请遵医嘱；燕窝、鱼胶等滋补品并无明确的孕期功效证据，均衡饮食优先</div>
        </template>

        <!-- 爱爱 -->
        <template v-if="selectedType === 'intimacy'">
          <div class="form-group">
            <label>是否发生</label>
            <div class="intimacy-toggle">
              <button
                class="intimacy-btn"
                :class="{ active: formData.intimacyHappened === true }"
                @click="formData.intimacyHappened = true"
              >是</button>
              <button
                class="intimacy-btn"
                :class="{ active: formData.intimacyHappened === false }"
                @click="formData.intimacyHappened = false"
              >否</button>
            </div>
          </div>
          <div class="form-group" v-if="formData.intimacyHappened === true || formData.intimacyHappened === null">
            <label>备注（可选）</label>
            <n-input v-model:value="formData.intimacyNote" type="textarea" :rows="2" placeholder="如：正常、有轻微不适等" />
          </div>
          <div class="form-hint">无产科高危因素（如前置胎盘、胎膜早破、先兆早产、不明原因出血等）时，孕期可适当同房；如有出血、腹痛或医生建议避免，请遵医嘱</div>
        </template>

        <!-- 心情 -->
        <template v-if="selectedType === 'mood'">
          <div class="form-group">
            <label>今天心情如何？</label>
            <div class="mood-selector">
              <button
                v-for="m in moodOptions" :key="m.value"
                class="mood-btn" :class="{ active: formData.moodValue === m.value }"
                @click="formData.moodValue = m.value"
              >{{ m.emoji }} {{ m.label }}</button>
            </div>
          </div>
          <div class="form-group">
            <label>心情备注（可选）</label>
            <n-input v-model:value="formData.moodNote" type="textarea" :rows="2" placeholder="记录一下今天的心情..." />
          </div>
          <div class="form-hint">孕期情绪波动较常见；若持续情绪低落、焦虑明显或影响睡眠和生活，请及时向家人或产科医生求助</div>
        </template>

        <!-- 测胎心 -->
        <template v-if="selectedType === 'fetal_heart_rate'">
          <div class="form-group">
            <label>胎心率（bpm）</label>
            <n-input-number v-model:value="formData.fetalHeartRate" :min="60" :max="200" placeholder="110-160" style="width: 100%" />
          </div>
          <div class="form-hint">正常胎心基线 110~160 bpm；单次听诊短暂偏离可休息后复测，持续低于 110 或高于 160 请及时就医</div>
        </template>

        <!-- 计划 -->
        <template v-if="selectedType === 'plan'">
          <div class="form-group">
            <label>计划内容</label>
            <n-input v-model:value="formData.planText" placeholder="如：预约四维彩超" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>计划日期（可选）</label>
            <n-date-picker v-model:formatted-value="formData.planDate" type="date" value-format="yyyy-MM-dd" style="width: 100%" />
          </div>
          <div class="form-group">
            <label>几点执行（可选）</label>
            <n-time-picker v-model:formatted-value="formData.planTime" format="HH:mm" placeholder="不填则只按日期提醒" style="width: 100%" />
          </div>
          <div class="form-hint">计划会加到「今日计划 / 孕期计划」里，到点按你配置的渠道推送提醒</div>
        </template>

        <!-- 日记 - Tiptap 富文本编辑器 -->
        <template v-if="selectedType === 'diary'">
          <div class="form-group">
            <label>今日日记</label>
            <!-- 工具栏 -->
            <div v-if="editor" class="diary-toolbar">
              <n-button-group size="tiny">
                <n-button
                  :type="editor.isActive('bold') ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleBold().run()"
                  title="加粗"
                >
                  <strong>B</strong>
                </n-button>
                <n-button
                  :type="editor.isActive('italic') ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleItalic().run()"
                  title="斜体"
                >
                  <em>I</em>
                </n-button>
                <n-button
                  :type="editor.isActive('heading', { level: 2 }) ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleHeading({ level: 2 }).run()"
                  title="标题2"
                >
                  H2
                </n-button>
                <n-button
                  :type="editor.isActive('heading', { level: 3 }) ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleHeading({ level: 3 }).run()"
                  title="标题3"
                >
                  H3
                </n-button>
                <n-button
                  :type="editor.isActive('bulletList') ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleBulletList().run()"
                  title="无序列表"
                >
                  • 列表
                </n-button>
                <n-button
                  :type="editor.isActive('orderedList') ? 'primary' : 'default'"
                  @click="editor.chain().focus().toggleOrderedList().run()"
                  title="有序列表"
                >
                  1. 列表
                </n-button>
                <n-button
                  :loading="imageUploading"
                  :disabled="imageUploading"
                  @click="handleInsertImage"
                  title="插入图片"
                >
                  <AppIcon name="image" :size="15" /> {{ imageUploading ? '上传中…' : '图片' }}
                </n-button>
              </n-button-group>
            </div>
            <!-- 编辑器区域 -->
            <div class="diary-editor-wrapper">
              <EditorContent :editor="editor" class="diary-editor" />
            </div>
            <!-- 隐藏的文件选择器 -->
            <input
              ref="imageInputRef"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
              style="display: none"
              @change="onImageSelected"
            />
          </div>
        </template>

        <!-- 当前记录项自己的备注：按记录项隔离存 record_notes[type]，不再和别的记录项共用「当天备注」 -->
        <div v-if="showGenericNote" class="form-group">
          <label>备注（可选）</label>
          <n-input
            v-model:value="formData.recordNote"
            placeholder="只记在这一项里，不会带到其它记录项"
            clearable
          />
        </div>

        <!-- 日期 -->
        <div class="form-group">
          <label>记录日期</label>
          <n-date-picker v-model:formatted-value="formData.recordDate" :disabled="!!editRecord?.id" :clearable="false" type="date" value-format="yyyy-MM-dd" style="width: 100%" />
          <span v-if="editRecord?.id" class="form-hint-text">正在编辑这一天的记录。要补记其他日期，请返回日历选择日期。</span>
        </div>
      </div>
    </div>

    <template #action>
      <div class="dialog-actions">
        <n-button
          v-if="editRecord"
          type="error"
          secondary
          :disabled="saving || imageUploading || deleting"
          :loading="deleting"
          @click="handleDelete"
        >删除此项</n-button>
        <span v-else />
        <div class="dialog-actions-right">
          <n-button :disabled="imageUploading" @click="handleCancel">取消</n-button>
          <n-button type="primary" :loading="saving" :disabled="imageUploading || deleting" @click="saveRecord">
            {{ imageUploading ? '图片上传中…' : '保存' }}
          </n-button>
        </div>
      </div>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import { ref, computed, watch, onBeforeUnmount, nextTick } from 'vue'
import { useStableKeys } from '@/composables/useStableKeys'
import {
  NModal, NButton, NButtonGroup, NInput, NInputNumber, NDatePicker, NTimePicker,
  NRadioGroup, NRadioButton, NSelect, useMessage, useDialog,
} from 'naive-ui'
import { useEditor, EditorContent } from '@tiptap/vue-3'
import StarterKit from '@tiptap/starter-kit'
import Image from '@tiptap/extension-image'
import Placeholder from '@tiptap/extension-placeholder'
import { dailyRecordApi } from '@/api/daily-record'
import { reminderApi } from '@/api/reminder'
import client from '@/api/client'
import { getApiBase } from '@/utils/api-base'
import { sanitizeDiaryHtml } from '@/utils/diary-html'
import { prepareDiaryImage } from '@/utils/image-compress'
import { isRecordTypeVisible } from '@/utils/record-visibility'
import { MOOD_OPTIONS as moodOptions, SLEEP_QUALITY_OPTIONS as sleepQualityOptions, normalizeSleepQuality, EXERCISE_INTENSITY_OPTIONS as exerciseIntensityOptions, type SleepQuality, type ExerciseIntensity, isValidDateStr, normalizeContractionPain } from '@/utils/format'
import dayjs from 'dayjs'
import AppIcon from '@/components/common/AppIcon.vue'
import SymptomPicker from '@/components/record/SymptomPicker.vue'
import { usePregnancyStore } from '@/stores/pregnancy'
import { gestationalAgeForPregnancyOn } from '@/utils/gestational'
import {
  weightUnit, weightUnitLabel, setWeightUnit, weightInputDisplay, weightToKg,
  weightInputBounds, weightInputStep, WEIGHT_UNIT_OPTIONS, type WeightUnit,
} from '@/utils/weight-unit'
import {
  loadUnitPrefs, toInputWater, fromDisplayWater, toInputTemp, fromDisplayTemp,
  unitLabel as unitLabelOf, waterInputBounds, tempInputBounds, waterAdvice, tempAdvice,
} from '@/utils/units'
import { sacMeanFromDims, sacSizeFromDims, parseSacSize, sacDimsCount } from '@/utils/gestational-sac'
import { noteForType, makeRecordNotePatch } from '@/utils/record-notes'
import { deleteRecordItem } from '@/utils/record-item-clear'

const props = defineProps<{
  show: boolean
  date: string
  pregnancyId?: string
  defaultType?: string
  editRecord?: any
}>()

const emit = defineEmits<{
  'update:show': [val: boolean]
  'saved': []
}>()

const message = useMessage()
const dialog = useDialog()
const pregnancyStore = usePregnancyStore()
const saving = ref(false)
const deleting = ref(false)
const selectedType = ref('weight')
const imageInputRef = ref<HTMLInputElement | null>(null)
/** 插图上传中（防连点并发解码多张大图把手机内存打爆；也防止图片还没插完就点保存） */
const imageUploading = ref(false)

const visible = computed({
  get: () => props.show,
  set: (val) => emit('update:show', val),
})

const recordTypes = [
  { value: 'weight', icon: 'weight', label: '体重' },
  { value: 'blood_pressure', icon: '🩺', label: '血压' },
  { value: 'fetal_movement', icon: '🦶', label: '胎动' },
  { value: 'contraction', icon: 'timer', label: '宫缩' },
  { value: 'fetal_heart_rate', icon: 'heart', label: '测胎心' },
  { value: 'temperature', icon: 'thermometer', label: '体温' },
  // 三围（胸/腰/臀）：类型键仍是 waist，RecordList 点击该条目会以 type='waist' 打开本弹窗，
  // 缺了这一项会导致「编辑三围」打开的是空白表单且保存失败。
  { value: 'waist', icon: '📏', label: '三围' },
  // 产检 / B 超测量（2026-12-22 补全遗漏的记录字段）
  { value: 'gestational_sac', icon: '🫧', label: '孕囊' },
  { value: 'fundal_height', icon: '📐', label: '宫高' },
  { value: 'abdominal_girth', icon: '🎯', label: '腹围' },
  { value: 'fetal_position', icon: '👶', label: '胎位' },
  { value: 'cervical_length', icon: '📏', label: '宫颈长度' },
  { value: 'amniotic_fluid_index', icon: '💧', label: '羊水指数' },
  { value: 'umbilical_sd', icon: '🔄', label: '脐动脉S/D' },
  { value: 'fetal_weight_est', icon: '⚖️', label: '胎儿估重' },
  { value: 'edema', icon: '🦵', label: '水肿' },
  { value: 'symptoms', icon: 'clipboard', label: '症状' },
  { value: 'discharge', icon: '💧', label: '分泌物' },
  { value: 'skin', icon: '✨', label: '皮肤状况' },
  { value: 'urination', icon: '🚻', label: '排尿情况' },
  { value: 'stool', icon: '🚽', label: '便便' },
  { value: 'sleep', icon: '😴', label: '睡眠' },
  { value: 'water', icon: '💧', label: '饮水' },
  { value: 'diet', icon: '🍎', label: '饮食' },
  { value: 'exercise', icon: '🏃', label: '运动' },
  { value: 'supplement', icon: '💊', label: '营养补充' },
  { value: 'medication', icon: '💊', label: '用药' },
  { value: 'habit', icon: '✅', label: '好习惯' },
  { value: 'blood_glucose', icon: '🩸', label: '血糖' },
  { value: 'hcg', icon: '🧬', label: 'HCG' },
  { value: 'progesterone', icon: '🧪', label: '孕酮' },
  { value: 'estradiol', icon: '🌸', label: '雌二醇' },
  { value: 'lh', icon: '🧫', label: '促黄体生成素' },
  // 孕期常见化验（2026-12-22 补全遗漏的记录字段）
  { value: 'hemoglobin', icon: '🩸', label: '血红蛋白' },
  { value: 'tsh', icon: '🦋', label: '促甲状腺激素' },
  { value: 'ferritin', icon: '🧲', label: '铁蛋白' },
  { value: 'vitamin_d', icon: '☀️', label: '维生素D' },
  { value: 'hba1c', icon: '🍬', label: '糖化血红蛋白' },
  { value: 'bile_acid', icon: '🧪', label: '总胆汁酸' },
  { value: 'uric_acid', icon: '🧪', label: '尿酸' },
  { value: 'mood', icon: '😊', label: '心情' },
  { value: 'plan', icon: '📌', label: '计划' },
  { value: 'intimacy', icon: '💑', label: '爱爱' },
  { value: 'diary', icon: '📝', label: '日记' },
]

// 只展示用户勾选保留的记录项（「管理记录项」里关掉的在类型选择器里不出现）。
// 未登记的 'diary' 不在隐藏清单里 ⇒ 照常显示；编辑已有记录时走 editRecord，不经过这个清单。
const visibleRecordTypes = computed(() => recordTypes.filter(t => isRecordTypeVisible(t.value)))

// 大弹窗里显示通用「备注（可选）」的类型：与记录页快捷小弹窗里带备注的记录项保持一致。
// 心情 / 爱爱有自己的专属备注框（mood_note / record_notes.intimacy）；日记正文本身是富文本，
// 不再重复显示第二个备注框。计划的通用备注会写入 reminder.notes（新计划）或 record_notes.plan（历史计划）。
const GENERIC_NOTE_EXCLUDED = new Set(['mood', 'intimacy', 'diary'])
const showGenericNote = computed(() => !GENERIC_NOTE_EXCLUDED.has(selectedType.value))

// 心情选项统一取自 utils/format 的共享常量（此前记录弹窗/记录页/日记页各抄了一份）

const supplementOptions = [
  '叶酸', '铁剂', '钙片', 'DHA', '复合维生素',
  '维生素D', '维生素B6', '维生素B12', '锌', '镁',
  '益生菌', '蛋白粉', '燕窝', '鱼胶',
]

// 睡眠质量选项统一取自 utils/format 的唯一真源（值用规范英文 good/fair/poor，
// 与小弹窗写入的是同一套取值 —— 以前两边各写一份，导致同一个字段两套取值域）。
const dietMealOptions = [
  { value: '早餐', label: '早餐' },
  { value: '午餐', label: '午餐' },
  { value: '晚餐', label: '晚餐' },
  { value: '加餐', label: '加餐' },
]

// 时间选项（每30分钟一个，00:00 ~ 23:30）
const timeOptions = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2)
  const m = (i % 2) * 30
  const v = String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0')
  return { value: v, label: v }
})

function addDietMeal() {
  const used = formData.value.dietMeals.map(m => m.type)
  // 默认选第一个未使用的餐次，否则默认加餐
  let next = '加餐'
  for (const opt of dietMealOptions) {
    if (!used.includes(opt.value)) { next = opt.value; break }
  }
  formData.value.dietMeals.push({ type: next, content: '' })
  mealKeys.push()
}

function removeDietMeal(idx: number) {
  formData.value.dietMeals.splice(idx, 1)
  mealKeys.removeAt(idx)
}

function toggleSupplement(s: string) {
  const idx = formData.value.supplementItems.indexOf(s)
  if (idx >= 0) formData.value.supplementItems.splice(idx, 1)
  else formData.value.supplementItems.push(s)
}

/**
 * 三餐列表的稳定 key。
 * 这个列表会在**中间删除**（removeDietMeal），用下标当 :key 时 Vue 会复用
 * 被删项的 DOM，n-input / n-select 的内部状态（焦点、光标、下拉展开态）会串行。
 */
const mealKeys = useStableKeys(0)

const formData = ref({
  // 同为 n-date-picker 的 formatted-value，无值必须 null（打开时 watch 一定会赋上有效日期）
  recordDate: null as string | null,
  // 当前记录项自己的备注（record_notes[type]）
  recordNote: '',
  // 体重
  weight: null as number | null,
  // 三围
  bust: null as number | null,
  waist: null as number | null,
  hip: null as number | null,
  // 水肿 / 分泌物 / 皮肤 / 排尿
  edemaLevel: 'none' as string,
  vaginalDischarge: 'normal' as string,
  skinCondition: 'normal' as string,
  urinationFrequency: 'normal' as string,
  // 血压
  bpSystolic: null as number | null,
  bpDiastolic: null as number | null,
  // 血糖
  glucoseTime: 'fasting' as 'fasting' | '1h' | '2h',
  glucoseValue: null as number | null,
  // 胎动
  fetalMovementCount: null as number | null,
  fetalMovementDuration: null as number | null,
  // 宫缩
  // 🔴 必须是 null，**不能是空字符串**：下面两个 n-time-picker 绑的是 formatted-value，
  //    收到 '' 时 naive-ui 会把它当日期解析，抛 `RangeError: Invalid time value`，
  //    被 App.vue 的错误边界接住 ⇒ 整页变成「这个页面出错了」。
  //    触发条件很隐蔽：**备注里没有 `HH:mm~HH:mm` 格式的时间**时，回填不会给这两个字段赋值，
  //    于是它们保持默认值 —— 用记录页小弹窗记的宫缩（备注常为空）一点「查看」就必崩。
  contractionStart: null as string | null,
  contractionEnd: null as string | null,
  contractionInterval: null as number | null,
  contractionPain: null as string | null,
  // 症状
  symptoms: [] as string[],
  // 用药
  medName: '',
  medDosage: '',
  medFrequency: '',
  // 饮食（三餐+加餐列表）
  dietMeals: [] as { type: string; content: string }[],
  // 运动
  exerciseType: '',
  exerciseDuration: null as number | null,
  exerciseIntensity: '' as '' | ExerciseIntensity,
  // 睡眠
  // 睡眠（入/起床时间）
    sleepBedtime: '' as string,
    sleepWaketime: '' as string,
    sleepQuality: 'fair' as SleepQuality,
  // 饮水
  waterIntake: null as number | null,
  // 排便
  stoolCount: null as number | null,
  stoolConsistency: 'normal' as 'hard' | 'normal' | 'soft' | 'diarrhea',
  stoolColor: 'brown' as 'brown' | 'dark' | 'green' | 'yellow',
  // 体温
  bodyTemperature: null as number | null,
  // HCG
  hcgValue: null as number | null,
  hcgWeeks: null as number | null,
  // 孕酮 / 雌二醇 / 促黄体生成素
  progesterone: null as number | null,
  estradiol: null as number | null,
  lh: null as number | null,
  // 产检 / B超测量 + 孕期常见化验（2026-12-22 补全遗漏的记录字段）
  gestational_sac: null as number | null,
  sacLength: null as number | null,
  sacWidth: null as number | null,
  sacHeight: null as number | null,
  fundal_height: null as number | null,
  abdominal_girth: null as number | null,
  fetal_position: '' as string,
  cervical_length: null as number | null,
  amniotic_fluid_index: null as number | null,
  umbilical_sd: null as number | null,
  fetal_weight_est: null as number | null,
  hemoglobin: null as number | null,
  tsh: null as number | null,
  ferritin: null as number | null,
  vitamin_d: null as number | null,
  hba1c: null as number | null,
  bile_acid: null as number | null,
  // 尿酸
  uricAcid: null as number | null,
  uricAcidPeriod: null as string | null,
  // 营养补充
  supplementItems: [] as string[],
  // 爱爱
  intimacyNote: '',
  intimacyHappened: null as boolean | null,
  // 心情
  moodValue: 3 as number,
  moodNote: '',
  // 测胎心
  fetalHeartRate: null as number | null,
  // 计划
  planText: '',
  // 🔴 同上：n-date-picker 的 formatted-value 收到 '' 会在内部解析时抛
  //    `Cannot read properties of undefined (reading 'peers')`，同样被错误边界接住。
  //    无值一律用 null。
  planDate: null as string | null,
  planTime: null as string | null, // 同 planDate：空字符串会让 n-time-picker 崩，必须用 null
  // 好习惯
  habitText: '',
  // 日记（富文本 HTML）
  diaryContent: '',
})

// ====== P3-74 三项记录单位（体重 / 饮水 / 体温）：库内仍存规范单位 kg / ml / ℃ ======
const unitPrefs = ref(loadUnitPrefs())
const waterUnitLabel = computed(() => unitLabelOf('water', unitPrefs.value))
const tempUnitLabel = computed(() => unitLabelOf('temp', unitPrefs.value))
const waterBounds = computed(() => waterInputBounds(unitPrefs.value.water))
const tempBounds = computed(() => tempInputBounds(unitPrefs.value.temp))
const waterAdviceText = computed(() => waterAdvice(unitPrefs.value.water))
const tempAdviceText = computed(() => tempAdvice())
// 饮水 / 体温：formData 里存规范单位（ml / ℃），界面按当前单位展示与录入
// 输入框回显只做单位换算（toInput*），不按展示小数位偏好取舍，避免编辑时把 36.55℃ 显示成 36.6 后被顺手写回
const waterDisplayValue = computed<number | null>({
  get: () => toInputWater(formData.value.waterIntake, unitPrefs.value.water),
  set: (v) => { formData.value.waterIntake = fromDisplayWater(v, unitPrefs.value.water) },
})
const tempDisplayValue = computed<number | null>({
  get: () => toInputTemp(formData.value.bodyTemperature, unitPrefs.value.temp),
  set: (v) => { formData.value.bodyTemperature = fromDisplayTemp(v, unitPrefs.value.temp) },
})
// 孕囊大小三径 → 平均直径自动计算（2026-12-25，v0.0.40）；只填 1 个径线不触发
const sacAutoMean = computed<number | null>(() => sacMeanFromDims(
  formData.value.sacLength, formData.value.sacWidth, formData.value.sacHeight,
))
const sacDimsFilled = computed<number>(() => sacDimsCount(
  formData.value.sacLength, formData.value.sacWidth, formData.value.sacHeight,
))
watch(sacAutoMean, (v) => {
  if (v != null) formData.value.gestational_sac = v
})

/** Tiptap 编辑器实例 */
const editor = useEditor({
  content: '',
  extensions: [
    StarterKit,
    Image.configure({
      HTMLAttributes: { class: 'diary-image' },
    }),
    Placeholder.configure({
      placeholder: '记录今天的感受...',
    }),
  ],
  onUpdate: ({ editor: e }) => {
    formData.value.diaryContent = e.getHTML()
  },
})

// 孕周自动计算（2026-12-23）：按记录日期 + 当前档案末次月经/预产期算，用户手动改过就不再覆盖
const hcgWeeksTouched = ref(false)
const autoHcgAge = computed(() => gestationalAgeForPregnancyOn(pregnancyStore.currentPregnancy, formData.value.recordDate || dayjs().format('YYYY-MM-DD')))
function applyAutoHcgWeeks(force = false) {
  if (!force && hcgWeeksTouched.value) return
  const a = autoHcgAge.value
  if (!a.valid || a.beforePregnancy) {
    // 日期落到孕期外：上一条日期自动填的孕周不能留着（会张冠李戴），清空让用户决定
    formData.value.hcgWeeks = null
    return
  }
  formData.value.hcgWeeks = a.decimal
}
const hcgAutoNote = computed(() => {
  if (autoHcgAge.value.valid) return ''
  const p = pregnancyStore.currentPregnancy
  if (!p || (!p.due_date && !p.last_period_date)) return '档案里还没填末次月经/预产期，孕周需要手动填写'
  if (autoHcgAge.value.beforePregnancy) return '记录日期早于末次月经，无法自动计算孕周，请手动填写'
  return '记录日期超出 42 周范围，无法自动计算孕周，请手动填写'
})
function onHcgWeeksInput(v: number | null) {
  formData.value.hcgWeeks = v
  hcgWeeksTouched.value = true
}
function reAutoFillHcgWeeks() {
  hcgWeeksTouched.value = false
  applyAutoHcgWeeks(true)
}
function changeWeightUnit(next: WeightUnit) {
  if (weightUnit.value === next) return
  const prev = weightUnit.value
  const kg = weightToKg(formData.value.weight, prev)
  setWeightUnit(next)
  // 切换单位只换算、不按展示小数位舍入（61.26 kg ↔ 122.52 斤，来回切不丢 0.01 kg）
  formData.value.weight = weightInputDisplay(kg, next)
}
watch(() => formData.value.recordDate, () => {
  if (props.show && selectedType.value === 'hcg' && !hcgWeeksTouched.value) applyAutoHcgWeeks()
})

// 当对话框打开时初始化编辑器内容和日期
watch(() => props.show, (val) => {
  if (val) {
    unitPrefs.value = loadUnitPrefs()
    hcgWeeksTouched.value = false
    formData.value.recordDate = props.date || dayjs().format('YYYY-MM-DD')

    if (props.editRecord) {
      const r = props.editRecord
      // 优先使用记录中的 record_type，否则回退到父组件传入的 defaultType
      if (r.record_type) {
        selectedType.value = r.record_type
      } else if (props.defaultType) {
        selectedType.value = props.defaultType
      }
      if (r.record_date) {
        formData.value.recordDate = r.record_date
      }
      switch (selectedType.value) {
        case 'weight':
          // 编辑回填保留原值精度（61.255 kg 不会被按 1 位小数显示成 61.3 后直接保存改写）
          formData.value.weight = weightInputDisplay(r.weight, weightUnit.value)
          break
        case 'waist':
          formData.value.bust = r.bust ?? null
          formData.value.waist = r.waist ?? null
          formData.value.hip = r.hip ?? null
          break
        case 'edema':
          formData.value.edemaLevel = r.edema_level || 'none'
          break
        case 'discharge':
          formData.value.vaginalDischarge = r.vaginal_discharge || 'normal'
          break
        case 'skin':
          formData.value.skinCondition = r.skin_condition || 'normal'
          break
        case 'urination':
          formData.value.urinationFrequency = r.urination_frequency || 'normal'
          break
        case 'blood_pressure':
          formData.value.bpSystolic = r.blood_pressure_systolic != null ? Number(r.blood_pressure_systolic) : null
          formData.value.bpDiastolic = r.blood_pressure_diastolic != null ? Number(r.blood_pressure_diastolic) : null
          break
        case 'blood_glucose':
          if (r.blood_glucose_fasting != null) {
            formData.value.glucoseTime = 'fasting'
            formData.value.glucoseValue = r.blood_glucose_fasting
          } else if (r.blood_glucose_1h != null) {
            formData.value.glucoseTime = '1h'
            formData.value.glucoseValue = r.blood_glucose_1h
          } else if (r.blood_glucose_2h != null) {
            formData.value.glucoseTime = '2h'
            formData.value.glucoseValue = r.blood_glucose_2h
          }
          break
        case 'fetal_movement':
          formData.value.fetalMovementCount = r.fetal_movement_count ?? null
          formData.value.fetalMovementDuration = r.fetal_movement_duration ?? null
          break
        case 'contraction':
          formData.value.contractionInterval = r.contraction_interval ?? null
          // 历史取值「中度」已被移出选项（取值域 2026-09-29 与小弹窗统一），
          // 不归一的话老记录回填进下拉框会显示成一串裸文本
          formData.value.contractionPain = normalizeContractionPain(r.contraction_pain) || null
          // 🔴 先显式清成 null（不是 ''）再尝试回填：留空字符串会让 n-time-picker 抛
          //    `Invalid time value` ⇒ 整页被错误边界接住（详见 formData 定义处说明）
          formData.value.contractionStart = null
          formData.value.contractionEnd = null
          if (r.note) {
            const m = r.note.match(/(\d{2}:\d{2})~(\d{2}:\d{2})/)
            if (m) {
              formData.value.contractionStart = m[1]
              formData.value.contractionEnd = m[2]
            }
          }
          break
        case 'symptoms':
          try {
            formData.value.symptoms = r.symptoms ? JSON.parse(r.symptoms) : []
          } catch { formData.value.symptoms = [] }
          break
        case 'medication':
          try {
            const meds = r.medication ? JSON.parse(r.medication) : []
            if (meds.length > 0) {
              formData.value.medName = meds[0].name || ''
              formData.value.medDosage = meds[0].dosage || ''
              formData.value.medFrequency = meds[0].frequency || ''
            }
          } catch { /* ignore */ }
          break
        case 'diet':
          // 从旧格式 diet_note 回填：尝试解析 JSON 数组，否则作为单条"其他"
          if (r.diet_note) {
            try {
              const parsed = JSON.parse(r.diet_note)
              if (Array.isArray(parsed)) {
                formData.value.dietMeals = parsed
                mealKeys.reset(parsed.length)
              } else {
                formData.value.dietMeals = [{ type: '早餐', content: String(r.diet_note) }]
                mealKeys.reset(1)
              }
            } catch {
              formData.value.dietMeals = [{ type: '早餐', content: r.diet_note }]
              mealKeys.reset(1)
            }
          } else if (!formData.value.dietMeals.length) {
            addDietMeal()
          }
          break
        case 'exercise':
          formData.value.exerciseType = r.exercise_type || ''
          formData.value.exerciseDuration = r.exercise_duration ?? null
          formData.value.exerciseIntensity = (r.exercise_intensity || '') as '' | ExerciseIntensity
          break
        case 'sleep': {
          // 历史中文值（好/一般/差）由 normalizeSleepQuality 统一归一，不用在这里再抄一份映射
          formData.value.sleepQuality = (normalizeSleepQuality(r.sleep_quality) || 'fair') as SleepQuality
          // 优先读独立列 sleep_start/sleep_end；旧数据兼容解析 note 里的 "22:00~07:00"
          let start = String(r.sleep_start || '').trim()
          let end = String(r.sleep_end || '').trim()
          if ((!start || !end) && r.note) {
            const m = String(r.note).match(/(\d{1,2}:\d{2})[~\-～](\d{1,2}:\d{2})/)
            if (m) { start = m[1]; end = m[2] }
          }
          formData.value.sleepBedtime = start
          formData.value.sleepWaketime = end
          break
        }
        case 'water':
          formData.value.waterIntake = r.water_intake ?? null
          break
        case 'stool':
          try {
            const stool = r.stool_record ? JSON.parse(r.stool_record) : null
            if (stool) {
              formData.value.stoolCount = stool.count ?? null
              formData.value.stoolConsistency = stool.consistency || 'normal'
              formData.value.stoolColor = stool.color || 'brown'
            }
          } catch { /* ignore */ }
          break
        case 'temperature':
          formData.value.bodyTemperature = r.body_temperature ?? null
          break
        case 'hcg':
          formData.value.hcgValue = r.hcg_value ?? null
          formData.value.hcgWeeks = r.hcg_weeks ?? null
          break
        case 'progesterone':
          formData.value.progesterone = r.progesterone ?? null
          break
        case 'estradiol':
          formData.value.estradiol = r.estradiol ?? null
          break
        case 'lh':
          formData.value.lh = r.lh ?? null
          break
        case 'gestational_sac': {
          formData.value.gestational_sac = r.gestational_sac ?? null
          const sacDims = parseSacSize(r.gestational_sac_size)
          formData.value.sacLength = sacDims[0]
          formData.value.sacWidth = sacDims[1]
          formData.value.sacHeight = sacDims[2]
          break
        }
        case 'fundal_height':
          formData.value.fundal_height = r.fundal_height ?? null
          break
        case 'abdominal_girth':
          formData.value.abdominal_girth = r.abdominal_girth ?? null
          break
        case 'fetal_position':
          formData.value.fetal_position = r.fetal_position || ''
          break
        case 'cervical_length':
          formData.value.cervical_length = r.cervical_length ?? null
          break
        case 'amniotic_fluid_index':
          formData.value.amniotic_fluid_index = r.amniotic_fluid_index ?? null
          break
        case 'umbilical_sd':
          formData.value.umbilical_sd = r.umbilical_sd ?? null
          break
        case 'fetal_weight_est':
          formData.value.fetal_weight_est = r.fetal_weight_est ?? null
          break
        case 'hemoglobin':
          formData.value.hemoglobin = r.hemoglobin ?? null
          break
        case 'tsh':
          formData.value.tsh = r.tsh ?? null
          break
        case 'ferritin':
          formData.value.ferritin = r.ferritin ?? null
          break
        case 'vitamin_d':
          formData.value.vitamin_d = r.vitamin_d ?? null
          break
        case 'hba1c':
          formData.value.hba1c = r.hba1c ?? null
          break
        case 'bile_acid':
          formData.value.bile_acid = r.bile_acid ?? null
          break
        case 'uric_acid':
          formData.value.uricAcid = r.uric_acid ?? null
          formData.value.uricAcidPeriod = r.uric_acid_period ?? null
          break
        case 'supplement':
          try {
            const supps = r.supplement_record ? JSON.parse(r.supplement_record) : []
            formData.value.supplementItems = Array.isArray(supps) ? supps.map((s: any) => s.name || s) : []
          } catch { formData.value.supplementItems = [] }
          break
        case 'intimacy': {
          // 备注按记录项存 record_notes.intimacy；旧数据可能在 intimacy_note / note。
          // 只有确认 intimacy_record 存在、且 note 不是睡眠时段或日记 HTML 时才回退旧 note，
          // 避免把别的记录项内容误当成本项备注显示。
          const legacy = String(r.note || '').trim()
          const legacyLooksOther = /^\d{1,2}:\d{2}\s*~\s*\d{1,2}:\d{2}$/.test(legacy) || legacy.startsWith('<')
          const legacyNote = r.intimacy_record && legacy && !legacyLooksOther ? legacy : ''
          formData.value.intimacyNote = noteForType(r, 'intimacy') || r.intimacy_note || legacyNote
          formData.value.intimacyHappened = !!(r.intimacy_record || r.intimacy_note || noteForType(r, 'intimacy'))
          break
        }
        case 'habit':
          formData.value.habitText = r.habit_text || ''
          break
        case 'mood':
          formData.value.moodValue = r.mood ? Number(r.mood) : 3
          formData.value.moodNote = r.mood_note || ''
          break
        case 'fetal_heart_rate':
          formData.value.fetalHeartRate = r.fetal_heart_rate ?? null
          break
        case 'plan':
          formData.value.planText = r.plan_text || ''
          // 🔴 不能 `|| ''`：空字符串会让 n-date-picker 崩（见 formData 定义处说明），无值用 null
          formData.value.planDate = r.plan_date || null
          break
        case 'diary': {
          // 新数据存独立列 diary_html；旧数据在 note 里（仅当看起来是 HTML 时采用，避免串入睡眠时段）
          const legacyDiary = String(r.note || '')
          const html = r.diary_html || (/^\s*</.test(legacyDiary) ? legacyDiary : '')
          formData.value.diaryContent = html
          // 🔴 2026-12-11 P3-4：这里原来是一段**黑名单正则**（删 <script>、删带引号的 on*、
          //    删带引号的 javascript:），和日记页的 DOMPurify 白名单两套口径。黑名单必然被
          //    绕过（`<img src=x onerror=…>` 无引号就漏过），而日记内容可以来自导入的备份
          //    JSON ⇒ 打开编辑器就执行脚本。现在统一走 utils/diary-html 的同一份白名单。
          const safeHtml = sanitizeDiaryHtml(html)
          nextTick(() => {
            editor.value?.commands.setContent(safeHtml)
          })
          break
        }
      }
      // 当前记录项自己的备注（按类型隔离，旧共享 note 不再带入其它记录项）
      formData.value.recordNote = showGenericNote.value ? noteForType(r, selectedType.value) : ''
    } else {
      if (props.defaultType) {
        const validTypes = recordTypes.map(t => t.value)
        if (validTypes.includes(props.defaultType)) {
          selectedType.value = props.defaultType
        }
      }
      formData.value.recordNote = ''
      if (editor.value) {
        editor.value.commands.setContent('')
      }
    }
    // 新建 / 编辑时孕周为空 → 按记录日期自动算一个填进去；已有孕周（编辑老记录）保留并标成手动，
    // 否则记录日期 watcher 会在打开时把老记录里手填的孕周覆盖成自动值
    if (props.editRecord && selectedType.value === 'hcg' && formData.value.hcgWeeks != null) hcgWeeksTouched.value = true
    if (selectedType.value === 'hcg' && formData.value.hcgWeeks == null) applyAutoHcgWeeks(true)
  }
})

// 当切换到日记类型时确保编辑器可用
watch(selectedType, (newType) => {
  // 新建时切换记录类型：备注框属于上一个记录项，必须清空，否则会把 A 项的备注存到 B 项
  if (!props.editRecord) formData.value.recordNote = ''
  if (newType === 'diary' && editor.value) {
    nextTick(() => {
      editor.value?.commands.focus()
    })
  }
  if (newType === 'hcg' && props.show && formData.value.hcgWeeks == null) {
    hcgWeeksTouched.value = false
    applyAutoHcgWeeks(true)
  }
})

/** 点击插入图片按钮 */
function handleInsertImage() {
  imageInputRef.value?.click()
}

/** 图片文件选择后的处理 */
async function onImageSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  // 上一次插图还在压缩/上传：忽略这次选择（input 已禁用时正常点不到，这里兜底粘贴/程序触发）
  if (imageUploading.value) {
    input.value = ''
    return
  }
  imageUploading.value = true

  // 大于 5MB 的手机实拍原图先在本地自动压缩再传；<= 5MB 原样上传，不重编码不损画质
  const loadingMsg = message.loading('正在上传图片...', { duration: 0 })
  try {
    const prepared = await prepareDiaryImage(file)
    const formPayload = new FormData()
    formPayload.append('file', prepared.file, prepared.file.name)

    const res: any = await client.post('/daily-records/diary-image', formPayload, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: 60000,
    })

    if (res.code === 0 && res.data?.url) {
      // 上传期间弹窗被关闭：编辑器已卸载，别再往看不见的编辑器里插图
      if (!props.show) {
        message.warning('记录窗口已关闭，这张图没有插入')
        return
      }
      // 用网关前缀拼完整地址（开发/生产环境都能加载），避免插入的地址缺 /app/pregnancyjournal 前缀
      const fullUrl = getApiBase() + res.data.url.replace(/^\/api\/v1/, '')
      // 在编辑器中插入图片
      editor.value?.chain().focus().setImage({ src: fullUrl }).run()
      message.success(prepared.compressed ? '图片已自动压缩并插入' : '图片已插入')
    } else {
      message.error(res.message || '图片上传失败')
    }
  } catch (err: any) {
    message.error(err?.message || '图片上传失败')
  } finally {
    // 只关自己的 loading：destroyAll 会把「图片已插入 / 失败原因」这类刚弹的提示一起灭掉
    loadingMsg.destroy()
    imageUploading.value = false
    input.value = ''
  }
}

async function saveRecord() {
  if (saving.value || deleting.value || imageUploading.value) return
  if (!props.pregnancyId || (props.editRecord?.pregnancy_id && props.editRecord.pregnancy_id !== props.pregnancyId)) {
    message.error('缺少孕期信息')
    return
  }
  if (imageUploading.value) {
    message.warning('图片还在上传，请稍候再保存')
    return
  }

  saving.value = true
  try {
    // record_date 必须是有效日期；为空才落到今天。
    // ⚠️ 以前是「非法也默默改成今天」—— 选错日期时数据会悄悄落到今天，用户看不出来。
    // 🔴 校验必须用共享的 `isValidDateStr()`：全项目没有 `dayjs.extend(customParseFormat)`，
    //    `dayjs(x,'YYYY-MM-DD',true)` 的严格模式**不生效**（会溢出进位成另一个日期）。见 utils/format。
    const rawDate = formData.value.recordDate
    if (!isValidDateStr(rawDate) || (props.editRecord?.id && props.editRecord.record_date !== rawDate)) {
      message.error('日期无效，请重新选择日期')
      saving.value = false
      return
    }
    // 已通过校验 ⇒ 字符串本身就是标准的 YYYY-MM-DD，无需再交给 dayjs 格式化一遍
    const recordDate = String(rawDate)
    const data: any = {
      pregnancy_id: props.pregnancyId,
      record_date: recordDate,
    }

    switch (selectedType.value) {
      case 'weight': {
        const kg = weightToKg(formData.value.weight)
        if (kg == null) { message.warning('请输入体重'); saving.value = false; return }
        if (kg < 20 || kg > 400) { message.warning('体重数值看起来不太对，请检查单位是否选对'); saving.value = false; return }
        data.weight = kg
        break
      }
      case 'waist':
        // 三围：允许只填其中一两项（有的人只量腰围），但一项都不填就没意义
        if (formData.value.bust == null && formData.value.waist == null && formData.value.hip == null) {
          message.warning('请至少填写胸围 / 腰围 / 臀围中的一项'); saving.value = false; return
        }
        if (formData.value.bust != null) data.bust = formData.value.bust
        if (formData.value.waist != null) data.waist = formData.value.waist
        if (formData.value.hip != null) data.hip = formData.value.hip
        break
      case 'edema':
        data.edema_level = formData.value.edemaLevel || 'none'
        break
      case 'discharge':
        data.vaginal_discharge = formData.value.vaginalDischarge || 'normal'
        break
      case 'skin':
        data.skin_condition = formData.value.skinCondition || 'normal'
        break
      case 'urination':
        data.urination_frequency = formData.value.urinationFrequency || 'normal'
        break
      case 'blood_pressure':
        if (!formData.value.bpSystolic || !formData.value.bpDiastolic) { message.warning('请输入血压值'); saving.value = false; return }
        data.blood_pressure_systolic = String(formData.value.bpSystolic)
        data.blood_pressure_diastolic = String(formData.value.bpDiastolic)
        break
      case 'blood_glucose':
        if (!formData.value.glucoseValue) { message.warning('请输入血糖值'); saving.value = false; return }
        if (formData.value.glucoseTime === 'fasting') data.blood_glucose_fasting = formData.value.glucoseValue
        else if (formData.value.glucoseTime === '1h') data.blood_glucose_1h = formData.value.glucoseValue
        else data.blood_glucose_2h = formData.value.glucoseValue
        break
      case 'fetal_movement':
        data.fetal_movement_count = formData.value.fetalMovementCount || 0
        data.fetal_movement_duration = formData.value.fetalMovementDuration || null
        break
      case 'contraction':
        data.contraction_count = formData.value.contractionStart ? 1 : 0
        data.contraction_interval = formData.value.contractionInterval || null
        // 从开始/结束时间计算持续时间(分钟)
        if (formData.value.contractionStart && formData.value.contractionEnd) {
          const [sh, sm] = formData.value.contractionStart.split(':').map(Number)
          const [eh, em] = formData.value.contractionEnd.split(':').map(Number)
          let diffMin = (eh * 60 + em) - (sh * 60 + sm)
          if (diffMin < 0) diffMin += 60 // 跨小时（不太可能但防御性处理）
          if (diffMin < 0) return // 仍然为负则不保存
          data.contraction_duration = diffMin
        }
        if (formData.value.contractionPain) data.contraction_pain = formData.value.contractionPain
        break
      case 'symptoms':
        if (formData.value.symptoms.length === 0) { message.warning('请选择症状'); saving.value = false; return }
        data.symptoms = JSON.stringify(formData.value.symptoms)
        break
      case 'medication':
        if (!formData.value.medName) { message.warning('请输入药品名称'); saving.value = false; return }
        data.medication = JSON.stringify([{
          name: formData.value.medName,
          dosage: formData.value.medDosage,
          frequency: formData.value.medFrequency,
        }])
        break
      case 'diet':
        const validMeals = formData.value.dietMeals.filter(m => m.content && m.content.trim())
        if (!validMeals.length) { message.warning('请至少填写一餐饮食'); saving.value = false; return }
        data.diet_note = JSON.stringify(validMeals)
        break
      case 'exercise':
        if (!formData.value.exerciseType) { message.warning('请输入运动类型'); saving.value = false; return }
        data.exercise_type = formData.value.exerciseType
        data.exercise_duration = formData.value.exerciseDuration
        // 可选字段：没选就不提交（后端按 `!== undefined` 判更新 ⇒ 不提交即保持原值，不会被清掉）
        data.exercise_intensity = formData.value.exerciseIntensity || undefined
        break
      case 'sleep':
        // 从入/起床时间计算睡眠时长
        let calcHours: number | undefined = undefined
        if (formData.value.sleepBedtime && formData.value.sleepWaketime) {
          const [bh, bm] = formData.value.sleepBedtime.split(':').map(Number)
          const [wh, wm] = formData.value.sleepWaketime.split(':').map(Number)
          let diff = (wh * 60 + wm) - (bh * 60 + bm)
          if (diff < 0) diff += 24 * 60 // 跨天
          calcHours = Math.round((diff / 60) * 10) / 10
        }
        data.sleep_hours = calcHours
        data.sleep_quality = formData.value.sleepQuality
        // 入睡/起床时间存独立列，和独立备注 record_notes.sleep 互不影响。
        data.sleep_start = formData.value.sleepBedtime || null
        data.sleep_end = formData.value.sleepWaketime || null
        // 旧版睡眠时段存在共享 note 里：编辑保存时顺手迁走并清掉旧值（只清时段格式，绝不碰旧日记 HTML）
        const prevNote = String((props.editRecord && props.editRecord.note) || '').trim()
        const prevIsRange = /^\d{1,2}:\d{2}\s*[~\-～]\s*\d{1,2}:\d{2}$/.test(prevNote)
        if (prevIsRange) data.note = null
        break
      case 'temperature':
        if (!formData.value.bodyTemperature) { message.warning('请输入体温'); saving.value = false; return }
        data.body_temperature = formData.value.bodyTemperature
        break
      case 'hcg':
        if (!formData.value.hcgValue) { message.warning('请输入HCG值'); saving.value = false; return }
        // 孕周没手动填 / 还没自动填上时，再按记录日期算一次（避免用户直接点保存时是空的）
        if (formData.value.hcgWeeks == null && !hcgWeeksTouched.value) applyAutoHcgWeeks(true)
        data.hcg_value = formData.value.hcgValue
        if (formData.value.hcgWeeks != null) data.hcg_weeks = formData.value.hcgWeeks
        break
      case 'progesterone':
        if (!formData.value.progesterone) { message.warning('请输入孕酮值'); saving.value = false; return }
        data.progesterone = formData.value.progesterone
        break
      case 'estradiol':
        if (!formData.value.estradiol) { message.warning('请输入雌二醇值'); saving.value = false; return }
        data.estradiol = formData.value.estradiol
        break
      case 'lh':
        if (!formData.value.lh) { message.warning('请输入促黄体生成素值'); saving.value = false; return }
        data.lh = formData.value.lh
        break
      case 'gestational_sac': {
        const dimsCount = sacDimsCount(formData.value.sacLength, formData.value.sacWidth, formData.value.sacHeight)
        if (dimsCount === 1) { message.warning('孕囊大小请填写 2～3 个数值（长、宽、高）'); saving.value = false; return }
        const autoMean = sacMeanFromDims(formData.value.sacLength, formData.value.sacWidth, formData.value.sacHeight)
        if (autoMean != null) formData.value.gestational_sac = autoMean
        if (!formData.value.gestational_sac) { message.warning('请输入孕囊大小或平均直径'); saving.value = false; return }
        data.gestational_sac = formData.value.gestational_sac
        const sacSize = sacSizeFromDims(formData.value.sacLength, formData.value.sacWidth, formData.value.sacHeight)
        data.gestational_sac_size = sacSize
        break
      }
      case 'fundal_height':
        if (!formData.value.fundal_height) { message.warning('请输入宫高值'); saving.value = false; return }
        data.fundal_height = formData.value.fundal_height
        break
      case 'abdominal_girth':
        if (!formData.value.abdominal_girth) { message.warning('请输入腹围值'); saving.value = false; return }
        data.abdominal_girth = formData.value.abdominal_girth
        break
      case 'fetal_position':
        if (!formData.value.fetal_position) { message.warning('请选择胎位'); saving.value = false; return }
        data.fetal_position = formData.value.fetal_position
        break
      case 'cervical_length':
        if (!formData.value.cervical_length) { message.warning('请输入宫颈长度值'); saving.value = false; return }
        data.cervical_length = formData.value.cervical_length
        break
      case 'amniotic_fluid_index':
        if (!formData.value.amniotic_fluid_index) { message.warning('请输入羊水指数值'); saving.value = false; return }
        data.amniotic_fluid_index = formData.value.amniotic_fluid_index
        break
      case 'umbilical_sd':
        if (!formData.value.umbilical_sd) { message.warning('请输入脐动脉S/D值'); saving.value = false; return }
        data.umbilical_sd = formData.value.umbilical_sd
        break
      case 'fetal_weight_est':
        if (!formData.value.fetal_weight_est) { message.warning('请输入胎儿估重值'); saving.value = false; return }
        data.fetal_weight_est = formData.value.fetal_weight_est
        break
      case 'hemoglobin':
        if (!formData.value.hemoglobin) { message.warning('请输入血红蛋白值'); saving.value = false; return }
        data.hemoglobin = formData.value.hemoglobin
        break
      case 'tsh':
        if (!formData.value.tsh) { message.warning('请输入促甲状腺激素值'); saving.value = false; return }
        data.tsh = formData.value.tsh
        break
      case 'ferritin':
        if (!formData.value.ferritin) { message.warning('请输入铁蛋白值'); saving.value = false; return }
        data.ferritin = formData.value.ferritin
        break
      case 'vitamin_d':
        if (!formData.value.vitamin_d) { message.warning('请输入维生素D值'); saving.value = false; return }
        data.vitamin_d = formData.value.vitamin_d
        break
      case 'hba1c':
        if (!formData.value.hba1c) { message.warning('请输入糖化血红蛋白值'); saving.value = false; return }
        data.hba1c = formData.value.hba1c
        break
      case 'bile_acid':
        if (!formData.value.bile_acid) { message.warning('请输入总胆汁酸值'); saving.value = false; return }
        data.bile_acid = formData.value.bile_acid
        break
      case 'uric_acid':
        if (!formData.value.uricAcid) { message.warning('请输入尿酸值'); saving.value = false; return }
        data.uric_acid = formData.value.uricAcid
        if (formData.value.uricAcidPeriod) data.uric_acid_period = formData.value.uricAcidPeriod
        break
      case 'supplement':
        if (formData.value.supplementItems.length === 0) { message.warning('请选择至少一项补充'); saving.value = false; return }
        data.supplement_record = JSON.stringify(formData.value.supplementItems.map(s => ({ name: s })))
        break
      case 'intimacy': {
        // 保留小弹窗写入的结构化数据（次数 / 是否避孕）——「是否发生 + 备注」两个输入
        // 表达不了这些信息，以前编辑一次就被 "已记录" 或备注文本覆盖掉了。
        const prevIntimacy = props.editRecord && props.editRecord.intimacy_record
        data.intimacy_record = formData.value.intimacyHappened ? (prevIntimacy || '已记录') : ''
        // 备注按记录项隔离存 record_notes.intimacy（不再盲写共享 note）；旧数据读侧仍兼容 intimacy_note/note
        data.record_notes = makeRecordNotePatch('intimacy', formData.value.intimacyNote)
        // 旧列 intimacy_note 统一迁移到 record_notes.intimacy：保存时清掉旧列，
        // 否则用户清空/改写备注后旧列还在，列表按回退链又把旧备注显示出来。
        data.intimacy_note = null
        break
      }
      case 'mood':
        data.mood = String(formData.value.moodValue ?? 3)
        // 显式写入（空串=清空）。moodNote 已在上面的回填逻辑里从 r.mood_note 预填，
        // 所以不会因为"只想改个心情"就把之前写的心情备注抹掉。
        data.mood_note = formData.value.moodNote || ''
        break
      case 'fetal_heart_rate':
        if (!formData.value.fetalHeartRate) { message.warning('请输入胎心率'); saving.value = false; return }
        data.fetal_heart_rate = formData.value.fetalHeartRate
        break
      case 'plan': {
        if (!formData.value.planText) { message.warning('请输入计划内容'); saving.value = false; return }

        // 编辑历史计划（老记录里的 plan_text）⇒ 保持写回**当天记录**：
        // 老数据原地改。否则保存会冒出一条新待办、老计划还在 ⇒ 「改了像没改」。
        if (props.editRecord?.id) {
          data.plan_text = formData.value.planText
          if (formData.value.planDate) data.plan_date = formData.value.planDate
          break
        }

        if (!props.pregnancyId) { message.error('缺少孕期信息'); saving.value = false; return }
        // 🔴 新增计划写进「待办」（reminder），不再写进当天记录：
        //    记录是**一天一条**，同一天多个时间点的安排放不下；待办一条一记录、
        //    支持任意多条且**已在推送链路里**（push-engine 扫 reminder 表），
        //    存进去就自动有「到点提醒」。详见 RecordView.savePlan 的说明。
        const pres: any = await reminderApi.create({
          pregnancy_id: props.pregnancyId,
          title: formData.value.planText,
          trigger_date: formData.value.planDate || formData.value.recordDate,
          trigger_time: formData.value.planTime || null,
          reminder_type: 'plan',
          priority: 'medium',
          notes: formData.value.recordNote.trim() || null,
          is_enabled: 1,
        })
        if (pres.code !== 0) {
          message.error(pres.message || '保存失败，请重试')
          saving.value = false
          return
        }
        visible.value = false
        resetForm()
        emit('saved')
        message.success('已添加计划')
        saving.value = false
        return   // 不走下面的 daily_record 写入
      }
      case 'habit':
        if (!formData.value.habitText) { message.warning('请输入好习惯内容'); saving.value = false; return }
        data.habit_text = formData.value.habitText
        break
      case 'water':
        if (!formData.value.waterIntake) { message.warning('请输入饮水量'); saving.value = false; return }
        data.water_intake = formData.value.waterIntake
        break
      case 'stool': {
        if (!formData.value.stoolCount && formData.value.stoolCount !== 0) { message.warning('请输入排便次数'); saving.value = false; return }
        data.stool_record = JSON.stringify({
          count: formData.value.stoolCount,
          consistency: formData.value.stoolConsistency,
          color: formData.value.stoolColor,
        })
        break
      }
      case 'diary': {
        const htmlContent = formData.value.diaryContent
        const textContent = editor.value?.getText()?.trim() || ''
        if (!textContent) { message.warning('请输入日记内容'); saving.value = false; return }
        // 日记正文存独立列 diary_html（2026-12-29 从共享 note 拆出，不再和睡眠/其它备注互相覆盖）
        data.diary_html = htmlContent
        // 兼容迁移旧数据：旧日记 HTML 存在 note 时，保存后清掉旧值；只认 HTML，避免误删睡眠时段
        if (!props.editRecord?.diary_html && String(props.editRecord?.note || '').trim().startsWith('<')) {
          data.note = null
        }
        break
      }
      default:
        message.warning('未知的记录类型'); saving.value = false; return
    }

    // 通用备注：只提交当前记录项的补丁（空串=清除该项备注），不影响同一天其它记录项
    if (showGenericNote.value) {
      data.record_notes = makeRecordNotePatch(selectedType.value, formData.value.recordNote)
    }

    const isEdit = !!props.editRecord?.id

    const apiCall = isEdit
      ? dailyRecordApi.update(props.editRecord.id, data)
      : dailyRecordApi.upsert(data)

    try {
      await apiCall
      visible.value = false
      resetForm()
      emit('saved')
      message.success(isEdit ? '更新成功' : '保存成功')
    } catch (error: any) {
      message.error('保存失败: ' + (error.message || '请重试'))
      // 不关闭弹窗，不重置表单，让用户可以重试
    } finally {
      saving.value = false
    }
  } catch (err: any) {
    message.error(err?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

const handleCancel = () => {
  visible.value = false
  resetForm()
}

/** 编辑已有记录时删除当前这一项：只清空该类型字段与备注，不影响同一天其它记录。 */
function handleDelete() {
  const r = props.editRecord
  if (!r || !r.id) { message.warning('没有可删除的记录'); return }
  const label = (recordTypes.find(t => t.value === selectedType.value) || {}).label || '这项记录'
  dialog.warning({
    title: '删除这项记录？',
    content: `将删除「${label}」这一项，当天其他记录不受影响。`,
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      deleting.value = true
      try {
        const res = await deleteRecordItem(r, selectedType.value)
        if (res.ok) {
          message.success('已删除')
          visible.value = false
          resetForm()
          emit('saved')
        } else {
          message.error(res.message || '删除失败')
        }
      } finally {
        deleting.value = false
      }
    },
  })
}

function resetForm() {
  hcgWeeksTouched.value = false
  formData.value = {
    recordDate: dayjs().format('YYYY-MM-DD'),
    recordNote: '',
    weight: null,
    bust: null,
    waist: null,
    hip: null,
    edemaLevel: 'none',
    vaginalDischarge: 'normal',
    skinCondition: 'normal',
    urinationFrequency: 'normal',
    bpSystolic: null,
    bpDiastolic: null,
    glucoseTime: 'fasting',
    glucoseValue: null,
    fetalMovementCount: null,
    fetalMovementDuration: null,
    contractionStart: null,
    contractionEnd: null,
    contractionInterval: null,
    contractionPain: null as string | null,
    symptoms: [],
    medName: '',
    medDosage: '',
    medFrequency: '',
    // 饮食（三餐+加餐列表）
    dietMeals: [] as { type: string; content: string }[],
    exerciseType: '',
    exerciseDuration: null,
    exerciseIntensity: '',
    // 睡眠（入/起床时间）
    sleepBedtime: '',
    sleepWaketime: '',
    sleepQuality: 'fair' as SleepQuality,
    bodyTemperature: null,
    hcgValue: null,
    hcgWeeks: null as number | null,
    progesterone: null,
    estradiol: null,
    lh: null,
    gestational_sac: null,
    sacLength: null,
    sacWidth: null,
    sacHeight: null,
    fundal_height: null,
    abdominal_girth: null,
    fetal_position: '',
    cervical_length: null,
    amniotic_fluid_index: null,
    umbilical_sd: null,
    fetal_weight_est: null,
    hemoglobin: null,
    tsh: null,
    ferritin: null,
    vitamin_d: null,
    hba1c: null,
    bile_acid: null,
    uricAcid: null,
    uricAcidPeriod: null as string | null,
    supplementItems: [],
    intimacyNote: '',
    intimacyHappened: null as boolean | null,
    moodValue: 3,
    moodNote: '',
    fetalHeartRate: null,
    planText: '',
    planDate: null as string | null, // 无值必须 null，不能是 ''（见 formData 定义处说明）
    planTime: null as string | null, // 同 planDate：空字符串会让 n-time-picker 崩，必须用 null
    habitText: '',
    waterIntake: null,
    stoolCount: null,
    stoolConsistency: 'normal' as 'hard' | 'normal' | 'soft' | 'diarrhea',
    stoolColor: 'brown' as 'brown' | 'dark' | 'green' | 'yellow',
    diaryContent: '',
  }
  // 重置编辑器内容
  if (editor.value) {
    editor.value.commands.setContent('')
  }
}

// 组件卸载时销毁编辑器
onBeforeUnmount(() => {
  editor.value?.destroy()
})
</script>

<style scoped>
/* 底部操作栏：编辑时左侧「删除此项」、右侧取消/保存，窄屏也能一行排开 */
.dialog-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
}
.dialog-actions-right {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-left: auto;
}
.add-record-form {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.type-selector {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.type-tag {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 20px;
  cursor: pointer;
  font-size: 13px;
  transition: background-color 0.2s, border-color 0.2s, color 0.2s;
  user-select: none;
}

.type-tag:hover {
  border-color: var(--primary-color, #c44680);
}

.type-tag.selected {
  background: var(--primary-color, #c44680);
  color: white;
  border-color: var(--primary-color, #c44680);
}

.type-icon {
  font-size: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.type-label {
  font-size: 12px;
}

.form-area {
  min-height: 120px;
}

/* 「临时补记」提示条：把长期按医嘱吃的引导到 /dose-plan 计划页。
   ⚠️ 文字用 ink（≥4.5:1），不用 --info-color 那种填充色写字（只够 3:1）。 */
.dose-hint {
  background: var(--bg-tint-blue, #f4f8ff);
  border-left: 3px solid var(--info-color, #4fb6e8);
  border-radius: var(--radius-sm, 8px);
  padding: 8px 10px;
  margin-bottom: 12px;
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--info-ink, #17709b);
}
.dose-hint a {
  color: var(--primary-color, #c44680);
  font-weight: 600;
  text-decoration: none;
}

.form-group {
  margin-bottom: 14px;
}

/* 只命中字段标题（直接子 label / 体重单位行内 label）；不能写成后代 `.form-group label`，
   因为 naive-ui 的 n-radio-button 根节点就是 <label class="n-radio-button">，
   会被 display:block 命中导致单选按钮竖排、边框错乱（2026-12-29 用户反馈的编辑记录弹窗）。 */
.form-group > label,
.weight-unit-head > label {
  display: block;
  margin-bottom: 6px;
  font-size: 13px;
  color: var(--text-secondary, #64748b);
}

.form-row {
  display: flex;
  gap: 12px;
}

.flex-1 {
  flex: 1;
  min-width: 0;
}

.symptom-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.symptom-tag {
  padding: 5px 12px;
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 16px;
  font-size: 13px;
  cursor: pointer;
  transition: all 0.15s;
  user-select: none;
}

.symptom-tag:hover {
  border-color: var(--stage-late-color, #F06292);
}

.symptom-tag.selected {
  background: var(--stage-late-color, #F06292);
  color: white;
  border-color: var(--stage-late-color, #F06292);
}

/* ====== 日记富文本编辑器样式 ====== */
.diary-toolbar {
  margin-bottom: 8px;
}

.diary-toolbar :deep(.n-button-group) {
  flex-wrap: wrap;
  gap: 2px;
}

.diary-toolbar :deep(.n-button) {
  font-size: 12px;
  padding: 0 8px;
  min-width: 32px;
}

.diary-editor-wrapper {
  border: 1px solid var(--border-color, #e2e8f0);
  border-radius: 6px;
  overflow: hidden;
}

.diary-editor {
  min-height: 200px;
  max-height: 400px;
  overflow-y: auto;
  padding: 12px;
  font-size: 14px;
  line-height: 1.7;
  color: var(--text-color, #1e293b);
  outline: none;
}

/* Tiptap 占位符样式 */
.diary-editor :deep(.tiptap p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  color: var(--text-hint, #94a3b8);
  pointer-events: none;
  height: 0;
}

/* Tiptap 内容样式 */
.diary-editor :deep(.tiptap) {
  outline: none;
}

.diary-editor :deep(.tiptap h2) {
  font-size: 18px;
  font-weight: 600;
  margin: 16px 0 8px;
}

.diary-editor :deep(.tiptap h3) {
  font-size: 16px;
  font-weight: 600;
  margin: 12px 0 6px;
}

.diary-editor :deep(.tiptap p) {
  margin: 4px 0;
}

.diary-editor :deep(.tiptap ul) {
  list-style: disc;
  padding-left: 20px;
  margin: 4px 0;
}

.diary-editor :deep(.tiptap ol) {
  list-style: decimal;
  padding-left: 20px;
  margin: 4px 0;
}

.diary-editor :deep(.tiptap li) {
  margin: 2px 0;
}

/* 日记中插入的图片样式 */
.diary-editor :deep(.tiptap img.diary-image) {
  max-width: 100%;
  height: auto;
  border-radius: 6px;
  margin: 8px 0;
}

.diary-editor :deep(.tiptap img) {
  max-width: 100%;
  height: auto;
  border-radius: 6px;
  margin: 8px 0;
}

.diary-editor :deep(.tiptap strong) {
  font-weight: 600;
}

.diary-editor :deep(.tiptap em) {
  font-style: italic;
}

.tag-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.supp-tag {
  padding: 6px 14px;
  border-radius: 20px;
  font-size: 13px;
  cursor: pointer;
  background: var(--bg-color, #f8fafc);
  border: 1px solid var(--border-color, #e2e8f0);
  transition: all .15s;
}
.supp-tag.selected {
  background: var(--primary-color, #c44680);
  color: white;
  border-color: var(--primary-color, #c44680);
}
.form-hint { font-size: 12px; color: var(--text-hint, #94a3b8); margin-top: 6px; padding: 6px 10px; background: var(--bg-tint-blue, #f0f9ff); border-radius: 6px; }
.weight-unit-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 6px; }
.weight-unit-head > label { margin-bottom: 0; }
.weight-unit-switch { display: inline-flex; border: 1px solid var(--border-color, #e2e8f0); border-radius: 8px; overflow: hidden; flex-shrink: 0; }
.weight-unit-btn { border: none; background: transparent; padding: 3px 10px; font-size: 12px; line-height: 1.5; color: var(--text-secondary, #64748b); cursor: pointer; }
.weight-unit-btn.active { background: var(--primary-color, #c44680); color: #fff; font-weight: 600; }
.weight-unit-hint { margin-top: 4px; font-size: 12px; color: var(--text-hint, #94a3b8); }
.auto-week-hint { margin-top: 6px; font-size: 12px; line-height: 1.6; color: var(--text-hint, #94a3b8); }
.auto-week-redo { border: none; background: transparent; padding: 0 2px; font-size: 12px; color: var(--primary-color, #c44680); text-decoration: underline; cursor: pointer; }

.mood-selector { display: flex; gap: 8px; flex-wrap: wrap; }
.mood-btn {
  display: flex; align-items: center; gap: 4px;
  padding: 10px 16px; border: 2px solid var(--border-color, #e2e8f0);
  border-radius: 12px; background: var(--bg-card, #fff);
  cursor: pointer; font-size: 15px; transition: all 0.15s ease;
}
.mood-btn:hover { border-color: #a78bfa; background: var(--bg-tint-pink, #faf5ff); }
.mood-btn.active {
  border-color: #a78bfa; background: var(--bg-tint-pink, #ede9fe);
  color: var(--lilac-ink, #7c3aed); font-weight: 600;
}

/* 睡眠质量按钮组 */
.sleep-quality-group {
  display: flex;
  gap: 10px;
}
.sleep-quality-btn {
  flex: 1;
  padding: 8px 16px;
  border: 2px solid var(--border-color, #e2e8f0);
  border-radius: 10px;
  background: var(--bg-card, #fff);
  cursor: pointer;
  font-size: 14px;
  transition: all 0.15s ease;
  text-align: center;
}
.sleep-quality-btn:hover {
  border-color: #818cf8;
  background: var(--bg-tint-blue, #eef2ff);
}
.sleep-quality-btn.active {
  border-color: #818cf8;
  background: var(--bg-tint-blue, #e0e7ff);
  color: var(--indigo-ink, #4f46e5);
  font-weight: 600;
}

/* 饮食三餐列表 */
.diet-meals-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.diet-meal-item {
  /* container */
}
.diet-meal-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
}

/* 爱爱切换按钮 */
.intimacy-toggle {
  display: flex;
  gap: 12px;
}
.intimacy-btn {
  flex: 1;
  padding: 10px 20px;
  border: 2px solid var(--border-color, #e2e8f0);
  border-radius: 12px;
  background: var(--bg-card, #fff);
  cursor: pointer;
  font-size: 15px;
  transition: all 0.15s ease;
  text-align: center;
}
.intimacy-btn:hover {
  border-color: #f43f5e;
  background: var(--bg-tint-danger, #fef2f2);
}
.intimacy-btn.active {
  border-color: #f43f5e;
  background: var(--bg-tint-danger, #ffe4e6);
  color: var(--rose-ink, #be123c);
  font-weight: 600;
}

@media (max-width: 600px) {
  .form-row {
    flex-direction: column;
    gap: 0;
  }

  .diary-toolbar :deep(.n-button-group) {
    display: flex;
    flex-wrap: wrap;
  }
}
</style>
