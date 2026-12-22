#!/usr/bin/env node
/**
 * 产检排期数据口径自检（app/server/node/data/checkup_schedule.json）
 *
 * 【为什么需要它】
 *   2026-12-21：cs_004（大排畸）的 description 写「最佳时间22-26周」，而同一条目的
 *   week_range 是「20-24周」、week_start=20 / week_end=24 —— 同一条排期里两个互相打架的
 *   时间窗（前端 weekly-development.ts 也写「20~24 周的大排畸」）。用户从接口 / 导出 /
 *   客户端读到 description，就会把常规筛查窗口记成 22 周以后。
 *   现有命中这个文件的规则（push-schedule-source / checkup）拉的套件是
 *   probe_push_schedule_impact（诊断探针）、e2e_checkup_migration（迁移流程）、
 *   verify_checkup_sorting（排序比较器）—— 没有一套读 description / 周区间文案，
 *   改错周窗、删条目、文案与周窗冲突，此前没有任何套件会红。
 *
 * 本套守五件事：
 *   S1 结构：15 条、id cs_001..cs_015 递增且不重复、周窗合法、字段齐全
 *   S2 周窗自洽：week_range 前缀与 week_start/week_end 一致；相邻条目周窗不倒序
 *   S3 文案口径：description 里写到的「X-Y周」必须落在本条 [week_start, week_end] 周窗内
 *      （子集；cs_004「最佳时间22-26周」就是这么被判红的 —— 它与 20-24 有交集但不是子集）；
 *      preparation / items 里写到的「X-Y周」是子项自带的临床窗口（如 GBS 35-37 周），
 *      本条周窗必须落在该窗口内（既不能与它无交集，也不能早于窗口起点开检 / 晚于终点）
 *   S4 关键哨兵：首次产检分级（cs_001）/ 第 3 次产检分级（cs_004）/ 第 5 次产检分级（cs_007）/ 第 6 次产检备查分级（cs_008）/ 第 6 次产检晚段分级（cs_009）/ 第 7 次产检分级（cs_010）/ 第 7 次产检复检分级（cs_011）/ 第 7 次产检预产期前检查分级（cs_012）/ 第 7 次产检预产期检查分级（cs_013）/ 第 7 次产检延期妊娠分级（cs_014，41 周）/ 过期妊娠监护与引产分级（cs_015，42 周）/ NT 11-13 与 NT / 早期唐筛分级（cs_002）/ 大排畸 20-24 / 高龄产前诊断（cs_003）/ OGTT 24-28 / GBS 35-36（含 35-37 窗口）/ 足月 37 / 延期 41 / 过期 42；
 *      另核首次产检必查 / 备查分级口径（《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组，
 *      首次产前检查 妊娠 6~13 周+6：尿常规、HBsAg 筛查、早孕期超声（6~8 周）属必查；甲状腺功能检测、
 *      丙型肝炎（HCV）筛查、心电图检查属备查（且指南「不推荐常规检查」明确尚无足够证据支持对所有孕妇
 *      常规筛查甲功）；地中海贫血筛查（广东、广西、海南、湖南、湖北、四川、重庆等地区）属必查，不得缺项。
 *      2026-12-21：cs_001 原把尿常规标成推荐、甲功标成必检、「乙肝五项+丙肝抗体」合成一条必检、缺地贫筛查）
 *      另核首次产检 NT / 早期唐筛阶段（cs_002，11-13+6 周）分级与常规保健口径：同属《孕前和孕期保健指南（2018）》
 *      首次产前检查（妊娠 6~13 周+6）——备查项目 ⑩ 孕早期（妊娠 10~13 周+6）母体血清学筛查（PAPP-A + 游离 β-hCG；
 *      注意事项：空腹、超声检查确定孕周、确定抽血当天的体重）；备查项目 ⑪ 超声检查：妊娠 11~13 周+6 测量胎儿
 *      颈项透明层（NT）厚度（核定孕周、双胎确定绒毛膜性；高危者可考虑绒毛活检或羊膜腔穿刺）；常规保健 (4)：
 *      测量血压、体重并计算 BMI；胎心率测定（多普勒听诊，妊娠 12 周左右）；高龄孕妇妊娠 11~13 周+6
 *      应行早孕期超声筛查（NT、鼻骨、NTD 等）。
 *      （2026-12-22：cs_002 原把 NT 超声与早期唐筛都标成必检 —— 指南首次产检两项均列备查项目 ⑩⑪；
 *      缺常规保健的血压体重测量与胎心听诊；preparation 没写早期唐筛「空腹、超声核定孕周、抽血当天体重」注意事项）
 *      另核孕中晚期每周增重口径的周窗：WS/T 801—2022 表 1 的「每周体重增长值」只给妊娠中期和妊娠晚期（≥14 周），
 *      妊娠早期（未达 14 周）的推荐是增长值 0~2.0kg —— 孕早期条目（cs_002「抽血当天的体重」）不套每周增重表
 *      （2026-12-22：原规则不分周窗，孕早期条目一提体重就误报缺 BMI 分层增重参考）
 *      另核 OGTT 检查期间口径：preparation 必须写「静坐 / 别走动」，不得建议「可少量活动」
 *      （《妊娠期高血糖诊治指南（2022）》：检查期间静坐、禁烟；前端 w24 tip 也写「别走动」）；
 *      另核引产时点口径：38-40 周条目里提到「引产 / 催产」的句子不得把时点写成早于 41 周
 *      （《妊娠晚期促子宫颈成熟与引产指南》：延期妊娠 = 妊娠已达 41 周仍未临产者，应予引产）；
 *      另核高龄产前诊断口径：提到高龄(≥35 岁)的文案不得把无创筛查写成「首选 / 与羊穿并列」，
 *      必须给出产前诊断（羊水穿刺）建议，且提 NIPT 的文案要点明「属筛查、不能替代诊断」
 *      （《高龄妇女妊娠前、妊娠期及分娩期管理专家共识（2019）》：高龄孕妇首选侵入性产前诊断，
 *      拒绝或禁忌者知情后可考虑 NIPT；中华医学会围产医学分会高龄孕产妇管理共识：推荐所有
 *      高龄孕妇行产前诊断，<40 岁且仅年龄为高危因素者知情同意下可考虑 NIPT）；
 *      另核孕中晚期增重速率口径：preparation 提体重且有「每周增重」的条目必须按孕前 BMI 分 4 档
 *      给参考范围并注明「单胎」、不得用「每周增重不超过 0.5kg」一把尺子
 *      （WS/T 801—2022《妊娠期妇女体重增长推荐值标准》，单胎自然妊娠，孕中晚期每周增重：
 *      低体重 BMI<18.5 为 0.37~0.56kg、正常 18.5≤BMI<24.0 为 0.26~0.48kg、
 *      超重 24.0≤BMI<28.0 为 0.22~0.37kg、肥胖 BMI≥28.0 为 0.15~0.30kg）
 *      另核妊娠时限术语口径：过期妊娠 = 妊娠达到或超过 42 周（≥294 日）尚未分娩，延期妊娠 = 妊娠已达 41 周
 *      仍未临产者；41 周及之前条目不得把本阶段称作「过期妊娠」，41 周之前也不得用「延期妊娠」
 *      （《妇产科学》；《妊娠晚期促子宫颈成熟与引产指南》；《妊娠并发症和合并症终止妊娠时机的专家共识》）
 *      另核第 3 次产检分级口径：妊娠 20~24 周产前检查必查项目 ①胎儿系统超声筛查（妊娠 20~24 周）
 *      ②血常规 ③尿常规；备查项目：经阴道超声测量子宫颈长度，进行早产的预测（早产高危者）
 *      （《孕前和孕期保健指南（2018）》；2026-12-21：cs_004 原把血常规 / 尿常规标成推荐，
 *      且缺备查项「经阴道超声测量宫颈长度」）
 *      另核第 5 次产检必查口径：妊娠 29~32 周产前检查必查项目 ①血常规、尿常规 ②超声检查：胎儿生长发育情况、
 *      羊水量、胎位、胎盘位置等；常规保健：体格检查同前，胎位检查；备查项目：无。
 *      preparation 不得提未列入 items 的「胎心监护」（NST 在 33~36 周才是备查项目：孕 32~34 周以后高危孕妇）
 *      （《孕前和孕期保健指南（2018）》；2026-12-22：cs_007 原 items 只有血常规 / 尿常规 / 血压体重宫高腹围三项、
 *      缺必查的超声检查与常规保健的胎位检查，且 preparation 三条都在讲胎心监护、items 里却没有 NST 子项）
 *      另核第 6 次产检备查 / 常规保健口径：妊娠 33~36 周产前检查必查项目：尿常规；
 *      备查项目：①妊娠 35~37 周 B 族链球菌（GBS）筛查（高危因素孕妇）
 *      ②妊娠 32~34 周肝功能、血清胆汁酸检测（妊娠期肝内胆汁淤积症高发病率地区的孕妇）
 *      ③妊娠 32~34 周后可开始电子胎心监护（NST，高危孕妇）④心电图复查（高危孕妇）；
 *      常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒、饮食、运动、分娩前准备情况；
 *      体格检查同妊娠 29~32 周产前检查（原文写「同妊娠 30~32 周产前检查」，含胎位检查）
 *      （《孕前和孕期保健指南（2018）》；2026-12-22：cs_008（32-34 周「晚孕复查」）preparation 写
 *      「胎心监护前适当进食活动」但 items 里没有 NST 子项，也缺 32~34 周窗口的备查项
 *      （肝功能+血清胆汁酸、心电图复查）、常规保健的胎位检查与「皮肤瘙痒」提示）
 *      另核第 6 次产检（33~36 周窗口）晚段 35-36 周条目（cs_009「分娩前准备检查」）分级口径：
 *      同属指南「妊娠 33~36 周产前检查」窗口 —— 必查项目：尿常规；备查项目 ③ 电子胎心监护（NST，高危孕妇）
 *      ④ 心电图复查（高危孕妇）；常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒等，体格检查同妊娠 30~32 周
 *      产前检查（含胎位检查）；GBS 筛查按《预防围产期B族链球菌病（中国）专家共识》（2021，推荐等级 1B）
 *      「对所有孕 35~37 周的孕妇进行 GBS 筛查」保持必检。
 *      （2026-12-22：cs_009 原 8 项 items 全标必检 —— 胎心监护(NST) 与 心电图(ECG) 标成必检、缺常规保健的
 *      胎位检查，preparation 也没有指南要询问的「皮肤瘙痒」提示；与同窗口 cs_008 的备查分级矛盾）
 *      另核第 7 次产检（37~41 周窗口）足周初检（cs_010，37 周）分级口径：妊娠 37~41 周产前检查必查项目
 *      ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可检测脐动脉收缩期峰值和舒张末期流速之比
 *      （S/D 比值）等] ② NST 检查（每周 1 次）；备查项目：子宫颈检查及 Bishop 评分；
 *      常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
 *      （2026-12-22：cs_010 原 items 6 项缺必查的超声检查，把备查项目的宫颈检查(Bishop评分)标成必检，
 *      也没有常规保健的胎位检查）
 *      另核第 7 次产检（37~41 周窗口）足周复检（cs_011，38 周）分级口径：同属妊娠 37~41 周产前检查窗口 ——
 *      必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位…] ② NST 检查（每周 1 次）；
 *      备查项目：子宫颈检查及 Bishop 评分；常规保健：体格检查同妊娠 30~32 周产前检查（含胎位检查）。
 *      （2026-12-22：cs_011 原 items 6 项 —— 必查的超声写成「如需要」标成推荐，把备查项目的
 *      宫颈评分(Bishop)标成必检，也没有常规保健的胎位检查；超声 / 宫颈子项改名已在别名表登记）
 *      另核第 7 次产检（37~41 周窗口）预产期前检查（cs_012，39 周）分级口径：同属妊娠 37~41 周产前检查窗口 ——
 *      必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位…] ② NST 检查（每周 1 次）；
 *      备查项目：子宫颈检查及 Bishop 评分；常规保健：体格检查同妊娠 30~32 周产前检查（含胎位检查）。
 *      （2026-12-22：cs_012 原 items 6 项 —— 必查的超声写成「B超(羊水和胎盘评估)」标成推荐，
 *      把备查项目的宫颈检查标成必检，也没有常规保健的胎位检查；超声 / 宫颈子项改名已在别名表登记）
 *      另核第 7 次产检（37~41 周窗口）预产期检查（cs_013，40 周）分级口径：同属妊娠 37~41 周产前检查窗口 ——
 *      必查项目 ① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位…] ② NST 检查（每周 1 次）；
 *      备查项目：子宫颈检查及 Bishop 评分；常规保健：体格检查同妊娠 30~32 周产前检查（含胎位检查）。
 *      （2026-12-22：cs_013 原 items 6 项 —— 超声只写「B超(羊水量/胎盘钙化程度)」缺胎儿大小 / 胎盘成熟度 /
 *      胎位要素，把备查项目的宫颈评分(Bishop)标成必检，也没有常规保健的胎位检查；
 *      超声 / 宫颈子项改名已在别名表登记）
 *      另核第 7 次产检（37~41 周窗口）延期妊娠（cs_014，41 周「催产评估」）分级与住院引产口径：
 *      《孕前和孕期保健指南（2018）》妊娠 37~41 周产前检查 —— 必查项目 ① 超声检查[评估胎儿大小、羊水量、
 *      胎盘成熟度、胎位…] ② NST 检查（每周 1 次）；常规保健：体格检查同妊娠 30~32 周产前检查（含胎位检查）；
 *      健康教育 ⑤「妊娠≥41周，住院并引产」。《妊娠晚期促子宫颈成熟与引产指南》—— 引产适应证「延期妊娠
 *      （妊娠已达 41 周仍未临产者）或过期妊娠」；引产前应行胎心监护和超声检查，了解胎儿宫内状况；
 *      宫颈成熟度用 Bishop 评分法评估（≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）。
 *      （2026-12-22：cs_014 原 items 7 项 —— 超声只写「B超评估羊水量」缺胎儿大小 / 胎盘成熟度 / 胎位要素，
 *      缺常规保健的胎位检查，宫颈评分写作「宫颈成熟度评分(Bishop评分)」与 37~40 周的「宫颈检查(Bishop评分)」
 *      不统一；description / preparation 写「讨论引产方式」「通常需住院观察」，把指南「妊娠≥41周，住院并引产」
 *      说成可讨论、可先观察。41 周是引产评估，Bishop 评分是选择促宫颈成熟 / 引产方式的依据，保持必检；
 *      超声 / 宫颈子项改名已在别名表登记）
 *      另核过期妊娠（cs_015，42 周「过期妊娠处理」）监护与终止妊娠口径：
 *      过期妊娠 = 妊娠达到或超过 42 周（≥294 日）尚未分娩（《妇产科学》）；
 *      《妊娠晚期促子宫颈成熟与引产指南》：引产适应证「延期妊娠（妊娠已达 41 周仍未临产者）或过期妊娠」；
 *      引产前应详细检查骨盆大小及形态、胎儿大小、胎位、头盆关系等，并应行胎心监护和超声检查了解胎儿宫内状况；
 *      宫颈成熟度用 Bishop 评分法评估（≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）。
 *      ACOG Practice Bulletin No. 146：妊娠≥41 周可开始胎儿监护，监护方式可选 NST、OCT/CST、胎儿生物物理评分
 *      或改良 BPP（NST + 羊水量评估），指南未规定最优方式 —— NST 是基本方式，OCT 不是所有孕妇必做；
 *      妊娠 42 周后至 42 周+6 应引产；剖宫产仅用于通常的产科指征（胎儿窘迫、引产失败等），单纯过期妊娠不是剖宫产指征。
 *      （2026-12-22：cs_015 原 items 6 项全标必检 —— 超声只写「B超(羊水量与胎盘钙化)」缺胎儿大小 / 胎盘成熟度 /
 *      胎位要素，把「OCT催产素激惹试验」标成必检，缺引产前评估宫颈成熟度的「宫颈检查(Bishop评分)」与
 *      常规保健的「胎位检查」，胎心监护子项名「持续电子胎心监护」与 37~41 周的「胎心监护(NST)」不统一；
 *      description / preparation 写「积极催产或剖宫产终止妊娠」「做好剖宫产准备」，把剖宫产写成过期妊娠的
 *      常规选项之一，preparation 也没有住院后尽快终止妊娠、宫颈成熟度评估的提示。
 *      另核数胎动计数法口径：preparation 提到「数胎动」的条目必须写《胎动管理专家共识（2025）》的计数法 ——
 *      妊娠 28 周后取左侧卧位（非仰卧），专心连续准确计数 2h，胎动次数 10 次或以上即为满意的胎动；
 *      计数 2h 内的胎动未达到 10 次需要进一步评估（推荐意见 2-2：感知胎动异常时及时就医；
 *      推荐意见 3-1：就医后行无应激试验 NST 或超声等检查评估）；任何条目不得写「早中晚各数 1 小时」
 *      「2 小时内 ≥6 次」「少于平时一半」这类旧计数法（中华医学会围产医学分会 / 中华医学会妇产科学分会产科学组，
 *      中华围产医学杂志 2025;28(10):817-822）。
 *      （2026-12-22：cs_006「从28周起每天自数胎动（早中晚各1小时）」、cs_007「继续每天自数胎动（早中晚各1小时）…」、
 *      cs_012「每天认真数胎动（早中晚各1小时）」仍是旧计数法；cs_010「每天认真数胎动（异常立即就医）」未写计数法；
 *      与前轮已对齐共识口径的前端「本周变化」w27 / w29 / w34（P3-85）也不一致）
 *   R  反例： *      胎心监护(NST) / 超声子项改名已在别名表登记；OCT 名称不变，只把分级改为推荐（required:false））
 *   R  反例：把 22-26周 塞回 cs_004、把 cs_009 周窗退回 34-36、把 OGTT 写回「可少量活动」、
 *      把 cs_011 写回「40+1周…催产方案」、把 cs_003 写回「无创DNA-PLUS(≥35岁首选)」/
 *      「高龄孕妇(≥35岁)建议直接选择无创DNA-PLUS或羊水穿刺」、把 cs_006 写回
 *      「每周增重不超过0.5kg为宜」/删掉「单胎」/删掉肥胖档/删掉增重参考整行、
 *      把 cs_014 写回「41周(过期妊娠)」/「过期妊娠风险略增」、
 *      把 cs_001 尿常规标回推荐 / 甲功标回必检 / 丙肝抗体标回必检 / 乙肝丙肝合回一条必检 /
 *      删掉地中海贫血筛查 / 心电图标成必检 / 删掉早孕 B 超 /
 *      把 cs_002 NT / 早期唐筛标回必检 / 删掉胎心听诊 / 删掉血压体重测量 / 删掉早期唐筛空腹提示 / 早期唐筛提示写回旧版、
 *      把 cs_004 血常规 / 尿常规标回推荐 / 宫颈长度测量标成必检 / 删掉宫颈长度测量 / 删掉系统超声、删一条、
 *      把 cs_007 删掉超声 / 超声标回推荐 / 超声名删掉羊水量 / 血常规·尿常规标回推荐 / 删掉胎位检查 / preparation 写回胎心监护、
 *      把 cs_008 删掉胎心监护(NST) / NST 标成必检 / 删掉肝功能+血清胆汁酸 / 胆汁酸标成必检 /
 *      删掉心电图复查 / 心电图标成必检 / 删掉胎位检查 / 尿常规标回推荐 / preparation 删掉皮肤瘙痒提示、
 *      把 cs_009 胎心监护(NST)(高危孕妇) 标成必检 / 删掉胎心监护(NST) / 心电图复查(高危孕妇) 标成必检 /
 *      删掉心电图复查 / 删掉胎位检查 / 尿常规标回推荐 / GBS 标回推荐 / preparation 删掉皮肤瘙痒提示、
 *      把 cs_010 删掉超声 / 超声标回推荐 / 超声名删掉胎盘成熟度 / 宫颈检查(Bishop评分)标成必检 /
 *      删掉宫颈检查 / 删掉胎位检查 / 胎心监护(NST)标回推荐、
 *      把 cs_011 删掉超声 / 超声标回推荐 / 超声名写回「B超(羊水/胎盘/脐带)(如需要)」/
 *      宫颈检查(Bishop评分)标成必检 / 删掉宫颈检查 / 删掉胎位检查 / 胎心监护(NST)标回推荐、
 *      把 cs_012 删掉超声 / 超声标回推荐 / 超声名写回「B超(羊水和胎盘评估)」/
 *      宫颈检查(Bishop评分)标成必检 / 删掉宫颈检查 / 删掉胎位检查 / 胎心监护(NST)标回推荐、
 *      把 cs_013 删掉超声 / 超声标回推荐 / 超声名写回「B超(羊水量/胎盘钙化程度)」/
 *      宫颈检查(Bishop评分)标成必检 / 删掉宫颈检查 / 删掉胎位检查 / 胎心监护(NST)标回推荐、
 *      把 cs_014 删掉超声 / 超声名写回「B超评估羊水量」/ 宫颈检查(Bishop评分)标成推荐 /
 *      宫颈评分名写回「宫颈成熟度评分(Bishop评分)」/ 删掉胎位检查 / 胎心监护(NST)标回推荐 /
 *      description 写回「讨论引产方式」/ preparation 写回「通常需住院观察」、
 *      把 cs_015 删掉超声 / 超声名写回「B超(羊水量与胎盘钙化)」/ 删掉宫颈检查(Bishop评分) /
 *      宫颈检查(Bishop评分)标成推荐 / OCT催产素激惹试验标成必检 / 删掉 OCT 备查项 / 删掉胎位检查 /
 *      胎心监护(NST)标成推荐 / 胎心监护名写回「持续电子胎心监护」/
 *      description 写回「积极催产或剖宫产终止妊娠」/ description 写回「继续待产」/
 *      preparation 写回「做好剖宫产准备」/ preparation 删掉 Bishop 提示 / preparation 删掉胎动提示、
 *      week_range 与 week_start 错位、items 为空、周窗倒序 —— 坏数据都必须判红； *      preparation 写回「做好剖宫产准备」/ preparation 删掉 Bishop 提示 / preparation 删掉胎动提示、
 *      把 cs_006 / cs_007 / cs_012 写回「早中晚各1小时」旧计数法 / cs_006 写回「2 小时内≥6 次」下限 /
 *      cs_006 删掉「左侧卧位」/ cs_007 删掉「2 小时」/ cs_010 删掉「≥10 次」/ cs_010 删掉评估去向 /
 *      cs_012 删掉「左侧卧位 + 2 小时」/ cs_006 删掉「从28周起」、
 *      week_range 与 week_start 错位、items 为空、周窗倒序 —— 坏数据都必须判红；
 *      另有「规则表 / 运行器确实挂了本套件」「cs_003 / cs_001 / cs_009 / cs_011 / cs_012 / cs_013 / cs_014 / cs_015 子项改名已登记别名」的接线断言
 */
const fs = require('fs');
const path = require('path');

const ENV = require('./_env');
const REPO = ENV.REPO;
const DATA = path.join(REPO, 'app', 'server', 'node', 'data', 'checkup_schedule.json');
const RUNNER = path.join(REPO, 'tools', 'verify', 'run_all_suites.js');
const SUITE_NAME = 'verify_checkup_schedule_data';

let pass = 0;
let fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (detail ? '  → ' + detail : '')); }
}

// 周窗文案：20-24周 / 20~24周 / 20至24周 / 20到24周（只认带「周」字的区间，
// 「5-6分钟/次」这类时间间隔不在此列）
const RANGE_RX = /(\d+)\s*[-~～至到]\s*(\d+)\s*周/g;

// 纯函数：审一份排期数据，返回错误清单（空 = 合规）。反例直接喂坏数据，不走真实文件。
function audit(data) {
  const errors = [];
  if (!Array.isArray(data)) return ['顶层不是数组'];
  if (data.length !== 15) errors.push('条数 ' + data.length + ' ≠ 15');
  let prevEnd = -1;
  data.forEach((e, i) => {
    const tag = e && e.id ? e.id : ('#' + (i + 1));
    if (!e || typeof e !== 'object') { errors.push(tag + ' 不是对象'); return; }
    const expectId = 'cs_' + String(i + 1).padStart(3, '0');
    if (e.id !== expectId) errors.push(tag + ' 序号错位（应为 ' + expectId + '）');
    if (!Number.isInteger(e.week_start) || !Number.isInteger(e.week_end)) {
      errors.push(tag + ' week_start/week_end 不是整数');
      return;
    }
    const ws = e.week_start;
    const we = e.week_end;
    if (ws < 1 || we > 42 || ws > we) errors.push(tag + ' 周窗非法 [' + ws + ',' + we + ']');
    if (ws < prevEnd) errors.push(tag + ' 周窗倒序/重叠：start=' + ws + ' < 上一条 end=' + prevEnd);
    prevEnd = Math.max(prevEnd, we);
    // week_range 前缀必须与周窗一致：20-24周… / 11-13+6周… / 37周…
    const wr = typeof e.week_range === 'string' ? e.week_range : '';
    const m = wr.match(/^(\d+)(?:-(\d+)(?:\+(\d+))?)?周/);
    if (!m) errors.push(tag + ' week_range 无法解析: ' + JSON.stringify(e.week_range));
    else {
      const a = +m[1];
      const b = m[2] === undefined ? a : +m[2];
      if (a !== ws || b !== we) errors.push(tag + ' week_range(' + a + '-' + b + ') 与 week_start/week_end(' + ws + '-' + we + ') 不一致');
    }
    if (typeof e.name !== 'string' || !e.name.trim()) errors.push(tag + ' name 为空');
    if (typeof e.is_mandatory !== 'boolean') errors.push(tag + ' is_mandatory 非布尔');
    if (typeof e.description !== 'string' || !e.description.trim()) errors.push(tag + ' description 为空');
    if (!Array.isArray(e.preparation) || !e.preparation.length || e.preparation.some(x => typeof x !== 'string' || !x.trim())) {
      errors.push(tag + ' preparation 为空或含非字符串');
    }
    if (!Array.isArray(e.items) || !e.items.length) errors.push(tag + ' items 为空');
    else {
      e.items.forEach((it, k) => {
        if (!it || typeof it.name !== 'string' || !it.name.trim()) errors.push(tag + ' items[' + k + '].name 为空');
        else if (typeof it.required !== 'boolean') errors.push(tag + ' items[' + k + '].required 非布尔');
      });
    }
    // 文案口径（两条）：
    //   ① description 是条目自述，里面写的时间窗必须【落在】本条周窗内（子集）；
    //      cs_004 的「最佳时间22-26周」与 20-24 周有交集但不是子集（22 周才开始就晚了），所以用子集判据。
    //   ② preparation / items 里提到的「X-Y周」是子项自带的临床窗口（如 GBS 35-37 周）：
    //      本条周窗必须【落在】该临床窗口内 —— 无交集要红（时间窗完全对不上），
    //      起点早于窗口起点 / 终点晚于窗口终点也要红（cs_009 原来 34-36 周把
    //      「GBS筛查(35-37周)」排进了 34 周产检，就是这条判出来的）。
    function scanWindows(text) {
      const out = [];
      RANGE_RX.lastIndex = 0;
      let hit;
      while ((hit = RANGE_RX.exec(text))) out.push({ raw: hit[0], a: +hit[1], b: +hit[2] });
      return out;
    }
    if (typeof e.description === 'string') {
      for (const w of scanWindows(e.description)) {
        if (w.a > w.b) errors.push(tag + ' description 时间窗写反了: ' + w.raw);
        else if (w.a < ws || w.b > we) errors.push(tag + ' description 写「' + w.raw + '」超出本条周窗 ' + ws + '-' + we + ' 周（说明与周窗打架）');
      }
    }
    const texts = [];
    if (Array.isArray(e.preparation)) e.preparation.forEach((t, k) => { if (typeof t === 'string') texts.push(['preparation[' + k + ']', t]); });
    if (Array.isArray(e.items)) e.items.forEach((it, k) => { if (it && typeof it.name === 'string') texts.push(['items[' + k + ']', it.name]); });
    for (const pair of texts) {
      const where = pair[0];
      const text = pair[1];
      for (const w of scanWindows(text)) {
        if (w.a > w.b) { errors.push(tag + ' ' + where + ' 时间窗写反了: ' + w.raw); continue; }
        if (w.b < ws || w.a > we) {
          errors.push(tag + ' ' + where + ' 写「' + w.raw + '」与本条周窗 ' + ws + '-' + we + ' 周无交集');
        } else if (ws < w.a) {
          errors.push(tag + ' ' + where + ' 写「' + w.raw + '」但本条周窗起点 ' + ws + ' 周早于该窗口起点 ' + w.a + ' 周（排期不能早于检查窗口开检）');
        } else if (we > w.b) {
          errors.push(tag + ' ' + where + ' 写「' + w.raw + '」但本条周窗终点 ' + we + ' 周晚于该窗口终点 ' + w.b + ' 周');
        }
      }
    }
    // OGTT 检查期间口径：指南写「检查期间静坐、禁烟」，活动会影响血糖读数
    // （2026-12-21：cs_005 preparation 原写「期间不能进食饮水，可少量活动」，与指南和
    //  前端 weekly-development.ts w24 tip「喝糖水 1 小时抽血期间别走动」都打架）。
    // 条目 items 含 OGTT 时：preparation 不得建议「可少量活动 / 可活动 / 适当活动」，
    // 且必须有一条「静坐 / 别走动」的就检行为提示。
    if (Array.isArray(e.items) && e.items.some(it => it && typeof it.name === 'string' && /OGTT/.test(it.name))) {
      const prep = Array.isArray(e.preparation) ? e.preparation.filter(t => typeof t === 'string') : [];
      const badAct = prep.find(t => /(可|可以|适当|适量).{0,4}活动/.test(t));
      if (badAct) errors.push(tag + ' preparation 写「' + badAct + '」与 OGTT「检查期间静坐」口径冲突（活动会影响血糖读数）');
      if (!prep.some(t => /静坐|别走动|不要走动|避免剧烈运动/.test(t))) errors.push(tag + ' preparation 缺少 OGTT 检查期间「静坐 / 别走动」提示');
    }
    // 引产时点口径：指南把「延期妊娠（妊娠已达 41 周仍未临产者）」列为引产适应证
    // （《妊娠晚期促子宫颈成熟与引产指南》：延期妊娠 41 周应予引产；过期妊娠 ≥42 周）。
    // 2026-12-21：cs_011（38 周）prep 原写「超过预产期(40+1周)未发动需讨论催产方案」，
    // 比同文件 cs_012「41周未分娩通常需住院引产」、cs_013、前端 w40「超过 41 周医生会评估引产」早一周。
    // 38-40 周条目里，提到「引产 / 催产」的句子不得把时点写成早于 41 周。
    if (ws >= 38 && we <= 40) {
      const lines = [];
      if (typeof e.description === 'string') lines.push(['description', e.description]);
      if (Array.isArray(e.preparation)) e.preparation.forEach((t, k) => { if (typeof t === 'string') lines.push(['preparation[' + k + ']', t]); });
      for (const pair of lines) {
        const where = pair[0];
        const text = pair[1];
        // 「超过 41 周」把时点推到 41 周之后；指南口径是「妊娠已达 41 周」即应评估引产（统一写「满 41 周」）
        // （2026-12-21：cs_013 prep 原写「超过41周需住院处理」，改成「满41周仍未分娩需住院引产」）
        if (/超过\s*41\s*周/.test(text)) {
          errors.push(tag + ' ' + where + ' 写「超过41周」把时点推到 41 周之后（指南口径为妊娠已达 41 周应予引产，统一写「满 41 周」）');
          continue;
        }
        if (!/引产|催产/.test(text)) continue;
        const WK_RX = /(\d{1,2})(?:\s*\+\s*(\d+))?\s*周/g;
        let h;
        while ((h = WK_RX.exec(text))) {
          if (+h[1] < 41) {
            errors.push(tag + ' ' + where + ' 写「' + h[0] + '」的引产/催产时点早于 41 周（延期妊娠自 41 周起评估引产）');
            break;
          }
        }
      }
    }
    // 妊娠时限术语口径：过期妊娠 = 妊娠达到或超过 42 周（≥294 日）尚未分娩；
    // 延期妊娠 = 妊娠已达 41 周仍未临产者（《妇产科学》：过期妊娠 ≥42 周；
    // 《妊娠晚期促子宫颈成熟与引产指南》：引产适应证「延期妊娠（妊娠已达 41 周仍未临产者）或过期妊娠」；
    // 《妊娠并发症和合并症终止妊娠时机的专家共识》：过期妊娠（≥42 周），建议 41 周~41 周+6 终止妊娠）。
    // 2026-12-21：cs_014（41 周）week_range 写「41周(过期妊娠)」、preparation 写「过期妊娠风险略增」，
    // 与 cs_015（42 周，过期妊娠处理）同名重复，把 41 周误称为过期妊娠。
    {
      const termLines = [['week_range', wr]];
      if (typeof e.description === 'string') termLines.push(['description', e.description]);
      if (Array.isArray(e.preparation)) e.preparation.forEach((t, k) => { if (typeof t === 'string') termLines.push(['preparation[' + k + ']', t]); });
      for (const pair of termLines) {
        const where = pair[0];
        const text = pair[1];
        if (where === 'week_range' && /过期妊娠/.test(text) && we < 42) {
          errors.push(tag + ' week_range 写「' + text + '」把 41 周标成过期妊娠（过期妊娠 = 妊娠 ≥42 周尚未分娩；41 周为「延期妊娠」）');
          continue;
        }
        if (where !== 'week_range' && /过期妊娠/.test(text) && we < 42 && !/≥\s*42|42\s*周/.test(text)) {
          errors.push(tag + ' ' + where + ' 写「过期妊娠」把本条（≤41 周）称作过期妊娠（41 周为「延期妊娠」，≥42 周才是过期妊娠）');
        }
        if (/延期妊娠/.test(text) && ws < 41) {
          errors.push(tag + ' ' + where + ' 写「延期妊娠」但本条周窗起点 ' + ws + ' 周早于 41 周（延期妊娠 = 妊娠已达 41 周仍未临产者）');
        }
      }
    }
    // 高龄产前诊断口径：预产期年龄 ≥35 岁属于产前诊断指征
    // （《产前诊断技术管理办法》/《高龄妇女妊娠前、妊娠期及分娩期管理专家共识（2019）》：
    //  高龄孕妇首选侵入性产前诊断，拒绝或禁忌者知情后可考虑 NIPT 并告知局限性；
    //  中华医学会围产医学分会高龄孕产妇管理共识：推荐所有高龄孕妇行产前诊断，<40 岁且
    //  仅年龄为高危因素者在知情同意下可考虑孕 12+0~22+6 周 NIPT 并超声随访）。
    // 2026-12-21：cs_003 原写「无创DNA-PLUS(≥35岁首选)」「高龄孕妇(≥35岁)建议直接选择
    // 无创DNA-PLUS或羊水穿刺」「≥35岁或唐筛高风险者选无创DNA或羊穿」—— 把 NIPT 筛查
    // 与介入性产前诊断并列成高龄「首选」，与指南口径冲突。
    const amaLines = [];
    if (typeof e.description === 'string') amaLines.push(['description', e.description]);
    if (Array.isArray(e.preparation)) e.preparation.forEach((t, k) => { if (typeof t === 'string') amaLines.push(['preparation[' + k + ']', t]); });
    const AMA_RX = /高龄|≥\s*35|35\s*岁/;
    const NIPT_RX = /无创|NIPT/;
    for (const pair of amaLines) {
      const where = pair[0];
      const text = pair[1];
      if (!AMA_RX.test(text)) continue;
      if (/(首选|优先选择|建议选择|直接选择|选)[^。；]{0,6}(无创|NIPT)/.test(text) && !/拒绝|不宜|知情/.test(text)) {
        errors.push(tag + ' ' + where + ' 把无创写成高龄(≥35岁)首选/并列选项（高龄应首选介入性产前诊断，NIPT 属筛查）');
      }
      if (!/产前诊断|羊水穿刺|羊穿/.test(text)) {
        errors.push(tag + ' ' + where + ' 提到高龄(≥35岁)却未给出产前诊断（羊水穿刺）建议');
      }
    }
    if (Array.isArray(e.items)) {
      e.items.forEach((it, k) => {
        if (it && typeof it.name === 'string' && NIPT_RX.test(it.name) && /首选|优先/.test(it.name)) {
          errors.push(tag + ' items[' + k + '] 写「' + it.name + '」把无创筛查写成首选（高龄首选介入性产前诊断，NIPT 属筛查）');
        }
      });
    }
    if (amaLines.some(p => AMA_RX.test(p[1])) && amaLines.some(p => NIPT_RX.test(p[1]))) {
      const clarifies = amaLines.some(p => NIPT_RX.test(p[1]) && /筛查/.test(p[1]) && /诊断/.test(p[1]));
      if (!clarifies) errors.push(tag + ' 提及高龄与无创的文案缺少「NIPT 属筛查、不能替代诊断」说明');
    }
    // 孕中晚期增重速率口径：WS/T 801—2022《妊娠期妇女体重增长推荐值标准》（2022-07-28 发布、
    // 2022-10-01 实施；适用于我国妇女单胎自然妊娠）按孕前 BMI 分层给出孕中晚期每周体重增长
    // 推荐值（范围）：
    //   低体重 BMI<18.5          → 0.46（0.37~0.56）kg/周
    //   正常 18.5≤BMI<24.0       → 0.37（0.26~0.48）kg/周
    //   超重 24.0≤BMI<28.0       → 0.30（0.22~0.37）kg/周
    //   肥胖 BMI≥28.0            → 0.22（0.15~0.30）kg/周
    // 2026-12-21：cs_006 preparation[2] 原写「记录近期体重变化（每周增重不超过0.5kg为宜）」——
    // 一把尺子套所有孕妇：超重上限 0.37 / 肥胖上限 0.30 被放水，低体重上限 0.56 被压紧，
    // 且没说明该标准只适用于单胎（双胎另有推荐，不套此表）。
    // 2026-12-22：周窗收口 —— WS/T 801—2022 表 1 的「每周体重增长值」只给「妊娠中期和妊娠晚期（≥14 周）」；
    // 妊娠早期（未达 14 周）的推荐是增长值 0~2.0kg、没有每周增重表。cs_002（11-13+6 周）preparation 的
    // 「记录抽血当天的体重」是孕早期母体血清学筛查的注意事项，不套这张表。
    if (ws >= 14 && Array.isArray(e.preparation)) {
      const prepPairs = [];
      e.preparation.forEach((t, k) => { if (typeof t === 'string') prepPairs.push([k, t]); });
      const weightPreps = prepPairs.filter(p => /体重/.test(p[1]));
      const gainPreps = prepPairs.filter(p => /每周(?:体重)?(?:增重|增长)|增重速率|增重速度/.test(p[1]));
      if (weightPreps.length && !gainPreps.length) {
        errors.push(tag + ' preparation 提到体重却缺少按孕前 BMI 分层的孕中晚期每周增重参考（WS/T 801—2022）');
      }
      if (gainPreps.length) {
        for (const [k, t] of gainPreps) {
          if (/不超过\s*0?\.5\s*(?:kg|公斤|千克)/.test(t) && !/BMI|体质指数/.test(t)) {
            errors.push(tag + ' preparation[' + k + '] 用「每周增重不超过0.5kg」一把尺子套所有孕妇（WS/T 801—2022 按孕前 BMI 分层：低体重上限 0.56、正常 0.48、超重 0.37、肥胖 0.30 kg/周）');
          }
        }
        const joined = weightPreps.concat(gainPreps).map(p => p[1]).join(' ');
        const strata = [
          ['低体重(BMI<18.5) 0.37~0.56kg', /低体重/, /0\.37\s*[~～\-—至到]\s*0\.56/],
          ['正常(18.5≤BMI<24.0) 0.26~0.48kg', /正常/, /0\.26\s*[~～\-—至到]\s*0\.48/],
          ['超重(24.0≤BMI<28.0) 0.22~0.37kg', /超重/, /0\.22\s*[~～\-—至到]\s*0\.37/],
          ['肥胖(BMI≥28.0) 0.15~0.30kg', /肥胖/, /0\.15\s*[~～\-—至到]\s*0\.30/],
        ];
        const missing = strata.filter(s => !(s[1].test(joined) && s[2].test(joined))).map(s => s[0]);
        if (missing.length) errors.push(tag + ' 孕中晚期每周增重参考缺少 WS/T 801—2022 分档：' + missing.join('、'));
        if (!/BMI|体质指数/.test(joined)) errors.push(tag + ' 孕中晚期每周增重参考未按孕前 BMI 分层（WS/T 801—2022 按孕前体质指数分 4 档）');
        if (!/单胎/.test(joined)) errors.push(tag + ' 孕中晚期每周增重参考未注明「单胎」（WS/T 801—2022 只适用于单胎自然妊娠）');
        if (!/18\.5/.test(joined) || !/24(?:\.0)?/.test(joined) || !/28(?:\.0)?/.test(joined)) {
          errors.push(tag + ' 孕中晚期每周增重参考缺少 BMI 切点（18.5 / 24.0 / 28.0）');
        }
      }
    }
    // 首次产检 NT / 早期唐筛阶段（cs_002，11-13+6 周）分级与常规保健口径
    // （《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：同属首次产前检查（妊娠 6~13 周+6）——
    //   备查项目 ⑩ 胎儿染色体非整倍体异常的孕早期（妊娠 10~13 周+6）母体血清学筛查（PAPP-A 和 游离 β-hCG），
    //     注意事项：空腹；超声检查确定孕周；确定抽血当天的体重；
    //   备查项目 ⑪ 超声检查：妊娠 11~13 周+6 测量胎儿颈项透明层（NT）厚度；核定孕周；双胎妊娠还需确定绒毛膜性质；
    //     高危者，可考虑绒毛活检或羊膜腔穿刺检查；
    //   常规保健 (4)：测量血压、体重，计算 BMI；胎心率测定（多普勒听诊，妊娠 12 周左右）；
    //   高龄孕妇妊娠 11~13 周+6 应行早孕期超声筛查：胎儿 NT、有无鼻骨缺如、NTD 等。
    // 2026-12-22：cs_002（11-13+6 周「NT检查（早期唐筛）」）原把 NT 超声与早期唐筛都标成必检
    //   （指南首次产检两项均列备查项目 ⑩⑪），缺常规保健的血压体重测量与胎心听诊，
    //   preparation 也没写早期唐筛「空腹、超声核定孕周、抽血当天体重」的注意事项。
    if (ws >= 11 && we <= 13 && /NT/.test(e.name || '')) {
      const its2 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick2 = (rx) => its2.find(it => rx.test(it.name));
      const nt2 = pick2(/NT.*超声|颈项透明层/);
      if (!nt2) errors.push(tag + ' 缺少「NT超声测量(颈项透明层厚度)」（指南首次产检备查项目 ⑪：妊娠 11~13 周+6 测量胎儿 NT 厚度）');
      else if (nt2.required !== false) errors.push(tag + ' 的「' + nt2.name + '」标成必检（指南首次产检备查项目 ⑪ 妊娠 11~13 周+6 测量 NT，应为推荐）');
      const es2 = pick2(/早期唐氏|早期.*血清学|PAPP-A/i);
      if (!es2) errors.push(tag + ' 缺少「早期唐氏筛查(血清学PAPP-A+游离β-HCG)」（指南首次产检备查项目 ⑩：妊娠 10~13 周+6 母体血清学筛查）');
      else if (es2.required !== false) errors.push(tag + ' 的「' + es2.name + '」标成必检（指南首次产检备查项目 ⑩ 孕早期母体血清学筛查，应为推荐）');
      const bp2 = pick2(/血压.{0,2}体重/);
      if (!bp2 || bp2.required !== true) errors.push(tag + ' 缺少必检的「血压体重测量」（指南首次产检常规保健：测量血压、体重，计算 BMI）');
      const fh2 = pick2(/胎心听诊|胎心率/);
      if (!fh2 || fh2.required !== true) errors.push(tag + ' 缺少必检的「胎心听诊」（指南首次产检常规保健：胎心率测定，多普勒听诊，妊娠 12 周左右）');
      if (Array.isArray(e.preparation)) {
        const prep2 = e.preparation.filter(t => typeof t === 'string');
        const esLine = prep2.find(t => /唐筛|唐氏/.test(t));
        if (!esLine) errors.push(tag + ' preparation 缺少早期唐筛抽血注意事项（空腹；超声核定孕周；记录抽血当天体重）');
        else {
          if (!/空腹/.test(esLine)) errors.push(tag + ' preparation 早期唐筛提示未写「空腹」（指南：孕早期母体血清学筛查注意事项——空腹）');
          if (!/孕周/.test(esLine)) errors.push(tag + ' preparation 早期唐筛提示未写「超声核定孕周」（指南：孕早期母体血清学筛查注意事项——超声检查确定孕周）');
          if (!/体重/.test(esLine)) errors.push(tag + ' preparation 早期唐筛提示未写「抽血当天体重」（指南：孕早期母体血清学筛查注意事项——确定抽血当天的体重）');
        }
      }
    }
    // 首次产检必查 / 备查分级口径（《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：
    //   首次产前检查（妊娠 6~13 周+6）必查项目：①血常规 ②尿常规 ③血型(ABO 和 Rh) ④肝功能 ⑤肾功能
    //     ⑥空腹血糖 ⑦HBsAg 筛查 ⑧梅毒血清抗体筛查 ⑨HIV 筛查 ⑩地中海贫血筛查（广东、广西、海南、湖南、
    //     湖北、四川、重庆等地区）⑪超声检查（孕早期 6~8 周，确定宫内妊娠、孕周、胎儿存活、胎儿数目、子宫附件）；
    //   备查项目：①丙型肝炎（HCV）筛查 ②抗 D 滴度（Rh 阴性）③75g OGTT（高危）④甲状腺功能检测
    //     ⑤血清铁蛋白（Hb<110 g/L）⑥PPD 试验（高危）⑦子宫颈细胞学 ⑧宫颈分泌物淋球菌/衣原体 ⑨BV
    //     ⑩孕早期母体血清学筛查 ⑪NT 超声 ⑫绒毛穿刺 ⑬心电图检查；
    //   孕期不推荐常规检查：甲状腺功能筛查（尚无足够证据支持对所有孕妇常规筛查甲功）。
    // 2026-12-21：cs_001 原把「尿常规」标成推荐、把「甲状腺功能」标成必检、把「乙肝五项+丙肝抗体」
    //   合成一条必检（指南：HBsAg 筛查必查、HCV 筛查备查），且缺指南必查 ⑩ 地中海贫血筛查。
    if (ws <= 8 && /建档|首次产检/.test(e.name || '')) {
      const its = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const findItem = (rx) => its.find(it => rx.test(it.name));
      const urine = findItem(/尿常规/);
      if (urine && urine.required !== true) errors.push(tag + ' 首次产检的「尿常规」标成推荐（指南首次产检必查项目 ②「尿常规」，应为必检）');
      const thy = findItem(/甲状腺功能|甲功/);
      if (thy && thy.required !== false) errors.push(tag + ' 首次产检的「' + thy.name + '」标成必检（指南列备查项目 ④，且明确不推荐对所有孕妇常规筛查甲功，应为推荐）');
      const hcv = findItem(/丙肝|HCV/i);
      if (hcv && hcv.required !== false) errors.push(tag + ' 首次产检的「' + hcv.name + '」标成必检（指南首次产检丙型肝炎 HCV 筛查属备查项目 ①，应为推荐）');
      const hbv = findItem(/乙肝|HBsAg/i);
      if (!hbv || hbv.required !== true) errors.push(tag + ' 首次产检缺少必检的乙肝 HBsAg 筛查（指南首次产检必查项目 ⑦「HBsAg 筛查」）');
      const ecg = findItem(/心电图|ECG/i);
      if (ecg && ecg.required !== false) errors.push(tag + ' 首次产检的「' + ecg.name + '」标成必检（指南首次产检心电图属备查项目 ⑬，应为推荐）');
      const us = findItem(/B超|超声/);
      if (!us || us.required !== true) errors.push(tag + ' 首次产检缺少必检的早孕期超声检查（指南首次产检必查项目 ⑪：妊娠 6~8 周超声确定宫内妊娠及孕周）');
      if (!findItem(/地中海贫血/)) errors.push(tag + ' 首次产检缺少「地中海贫血筛查」（指南首次产检必查项目 ⑩，广东、广西、海南、湖南、湖北、四川、重庆等地区）');
    }
    // 第 3 次产检必查 / 备查分级口径（《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：
    //   妊娠 20~24 周产前检查必查项目：①胎儿系统超声筛查（妊娠 20~24 周），筛查胎儿的严重畸形
    //     ②血常规 ③尿常规；
    //   备查项目：经阴道超声测量子宫颈长度，进行早产的预测（早产高危者）。
    // 2026-12-21：cs_004（20-24 周「大排畸（系统超声）」）原把「血常规」「尿常规」标成推荐，
    //   且没有指南备查项目「经阴道超声测量宫颈长度」。
    if (ws >= 20 && we <= 24 && /大排畸|系统超声/.test(e.name || '')) {
      const its3 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick3 = (rx) => its3.find(it => rx.test(it.name));
      const us3 = pick3(/系统超声|大排畸/);
      if (!us3 || us3.required !== true) errors.push(tag + ' 第 3 次产检缺少必检的胎儿系统超声筛查（指南妊娠 20~24 周必查项目 ①）');
      const cbc3 = pick3(/血常规/);
      if (!cbc3 || cbc3.required !== true) errors.push(tag + ' 第 3 次产检的「' + (cbc3 ? cbc3.name : '血常规') + '」标成推荐或缺失（指南妊娠 20~24 周必查项目 ②「血常规」，应为必检）');
      const ur3 = pick3(/尿常规/);
      if (!ur3 || ur3.required !== true) errors.push(tag + ' 第 3 次产检的「' + (ur3 ? ur3.name : '尿常规') + '」标成推荐或缺失（指南妊娠 20~24 周必查项目 ③「尿常规」，应为必检）');
      const cx3 = pick3(/宫颈长度|宫颈管长度|子宫颈长度/);
      if (!cx3) errors.push(tag + ' 第 3 次产检缺少备查项「经阴道超声测量宫颈长度」（指南妊娠 20~24 周备查项目，早产高危者）');
      else if (cx3.required !== false) errors.push(tag + ' 第 3 次产检的「' + cx3.name + '」标成必检（指南妊娠 20~24 周经阴道超声测量宫颈长度属备查项目，应为推荐）');
    }
    // 第 5 次产检必查口径（《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：
    //   妊娠 29~32 周产前检查必查项目：①血常规、尿常规 ②超声检查：胎儿生长发育情况、羊水量、胎位、胎盘位置等；
    //   常规保健：体格检查同妊娠 14~19 周+6（血压、体质量、宫底高度、胎心率测定）；胎位检查；备查项目：无。
    // 2026-12-22：cs_007（30-32 周「晚孕常规检查」）原 items 只有血常规 / 尿常规 / 血压体重宫高腹围三项，
    //   缺必查的超声检查，也无常规保健的胎位检查；preparation 三条都在说胎心监护，items 里却没有 NST 子项。
    if (ws >= 29 && we <= 32) {
      const its5 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick5 = (rx) => its5.find(it => rx.test(it.name));
      const us5 = pick5(/B超|超声/);
      if (!us5 || us5.required !== true) errors.push(tag + ' 第 5 次产检缺少必检的超声检查（指南妊娠 29~32 周必查项目 ②：胎儿生长发育情况、羊水量、胎位、胎盘位置等）');
      else {
        const miss5 = [];
        if (!/生长|发育|大小/.test(us5.name)) miss5.push('胎儿生长发育');
        if (!/羊水/.test(us5.name)) miss5.push('羊水量');
        if (!/胎位/.test(us5.name)) miss5.push('胎位');
        if (!/胎盘/.test(us5.name)) miss5.push('胎盘位置');
        if (miss5.length) errors.push(tag + ' 第 5 次产检的超声子项「' + us5.name + '」未写明指南 29~32 周必查要素：' + miss5.join('、'));
      }
      const cbc5 = pick5(/血常规/);
      if (!cbc5 || cbc5.required !== true) errors.push(tag + ' 第 5 次产检的「' + (cbc5 ? cbc5.name : '血常规') + '」标成推荐或缺失（指南妊娠 29~32 周必查项目 ①「血常规、尿常规」，应为必检）');
      const ur5 = pick5(/尿常规/);
      if (!ur5 || ur5.required !== true) errors.push(tag + ' 第 5 次产检的「' + (ur5 ? ur5.name : '尿常规') + '」标成推荐或缺失（指南妊娠 29~32 周必查项目 ①「血常规、尿常规」，应为必检）');
      const pos5 = pick5(/胎位检查/);
      if (!pos5 || pos5.required !== true) errors.push(tag + ' 第 5 次产检缺少必检的「胎位检查」（指南妊娠 29~32 周常规保健：体格检查同前；胎位检查）');
      if (Array.isArray(e.preparation) && e.preparation.some(t => typeof t === 'string' && /胎心监护/.test(t)) && !pick5(/胎心监护|NST/)) {
        errors.push(tag + ' preparation 提到「胎心监护」但 items 没有胎心监护 / NST 子项（指南妊娠 29~32 周必查项目无 NST、备查项目为无）');
      }
    }
    // 第 6 次产检备查 / 常规保健口径（《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：
    //   妊娠 33~36 周产前检查必查项目：尿常规；
    //   备查项目：①妊娠 35~37 周 B 族链球菌（GBS）筛查（高危因素孕妇）
    //     ②妊娠 32~34 周肝功能、血清胆汁酸检测（妊娠期肝内胆汁淤积症高发病率地区的孕妇）
    //     ③妊娠 32~34 周后可开始电子胎心监护（NST，高危孕妇）④心电图复查（高危孕妇）；
    //   常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒、饮食、运动、分娩前准备情况；
    //     体格检查同妊娠 29~32 周产前检查（原文写「同妊娠 30~32 周产前检查」，含胎位检查）。
    // 2026-12-22：cs_008（32-34 周「晚孕复查」）preparation 写「胎心监护前适当进食活动」，items 里却没有
    //   NST 子项；也缺 32~34 周窗口的备查项（肝功能+血清胆汁酸、心电图复查）、常规保健的胎位检查，
    //   preparation 也没有指南要询问的「皮肤瘙痒」提示。
    if (ws >= 32 && we <= 34) {
      const its6 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick6 = (rx) => its6.find(it => rx.test(it.name));
      const ur6 = pick6(/尿常规/);
      if (!ur6 || ur6.required !== true) errors.push(tag + ' 第 6 次产检的「' + (ur6 ? ur6.name : '尿常规') + '」标成推荐或缺失（指南妊娠 33~36 周必查项目「尿常规」，应为必检）');
      const pos6 = pick6(/胎位检查/);
      if (!pos6 || pos6.required !== true) errors.push(tag + ' 第 6 次产检缺少必检的「胎位检查」（指南妊娠 33~36 周常规保健：体格检查同妊娠 29~32 周产前检查，含胎位检查）');
      const nst6 = pick6(/胎心监护|NST/);
      if (!nst6) errors.push(tag + ' 缺少备查项「胎心监护(NST)」（指南妊娠 33~36 周备查项目 ③：妊娠 32~34 周后可开始电子胎心监护，高危孕妇）');
      else if (nst6.required !== false) errors.push(tag + ' 的「' + nst6.name + '」标成必检（指南妊娠 33~36 周电子胎心监护属备查项目 ③，仅高危孕妇，应为推荐）');
      const icp6 = pick6(/胆汁酸/);
      if (!icp6) errors.push(tag + ' 缺少备查项「肝功能+血清胆汁酸」（指南妊娠 33~36 周备查项目 ②：妊娠 32~34 周肝功能、血清胆汁酸检测，妊娠期肝内胆汁淤积症高发病率地区的孕妇）');
      else if (icp6.required !== false) errors.push(tag + ' 的「' + icp6.name + '」标成必检（指南妊娠 33~36 周肝功能、血清胆汁酸检测属备查项目 ②，ICP 高发地区孕妇，应为推荐）');
      const ecg6 = pick6(/心电图/);
      if (!ecg6) errors.push(tag + ' 缺少备查项「心电图复查」（指南妊娠 33~36 周备查项目 ④：心电图复查，高危孕妇）');
      else if (ecg6.required !== false) errors.push(tag + ' 的「' + ecg6.name + '」标成必检（指南妊娠 33~36 周心电图复查属备查项目 ④，高危孕妇，应为推荐）');
      if (Array.isArray(e.preparation) && e.preparation.some(t => typeof t === 'string' && /胎心监护/.test(t)) && !nst6) {
        errors.push(tag + ' preparation 提到「胎心监护」但 items 没有胎心监护 / NST 子项（指南妊娠 33~36 周电子胎心监护属备查项目 ③，应列为推荐子项）');
      }
      if (Array.isArray(e.preparation) && !e.preparation.some(t => typeof t === 'string' && /瘙痒/.test(t))) {
        errors.push(tag + ' preparation 缺少「皮肤瘙痒」提示（指南妊娠 33~36 周常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒等；瘙痒是妊娠期肝内胆汁淤积症的重要信号）');
      }
    }
    // 第 6 次产检（33~36 周窗口）晚段 35-36 周条目的备查 / 常规保健口径（《孕前和孕期保健指南（2018）》，
    // 中华医学会妇产科学分会产科学组）：与 32-34 周的 cs_008 同属「妊娠 33~36 周产前检查」窗口 ——
    //   必查项目：尿常规；
    //   备查项目：①妊娠 35~37 周 B 族链球菌（GBS）筛查（具有高危因素的孕妇…；中华医学会围产医学分会
    //     《预防围产期B族链球菌病（中国）专家共识》2021 推荐对所有孕 35~37 周孕妇行 GBS 筛查，推荐等级 1B
    //     ⇒ 本条目 GBS 标必检）②妊娠 32~34 周肝功能、血清胆汁酸（ICP 高发地区，已在 cs_008）
    //     ③妊娠 32~34 周后可开始电子胎心监护（NST，高危孕妇）④心电图复查（高危孕妇）；
    //   常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒、饮食、运动、分娩前准备情况；体格检查同妊娠 30~32 周
    //     产前检查（血压、体质量、宫底高度、胎心率测定 + 胎位检查）。
    // 2026-12-22：cs_009（35-36 周「分娩前准备检查」）items 8 项全标必检 —— 胎心监护(NST) 与 心电图(ECG)
    //   被标成必检（指南 33~36 周两者均为备查项目，仅高危孕妇），缺常规保健的胎位检查，preparation 也没有
    //   指南要询问的「皮肤瘙痒」提示；与同窗口 cs_008 的备查分级前后矛盾。
    if (ws >= 35 && we <= 36) {
      const its9 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick9 = (rx) => its9.find(it => rx.test(it.name));
      const ur9 = pick9(/尿常规/);
      if (!ur9 || ur9.required !== true) errors.push(tag + ' 的「' + (ur9 ? ur9.name : '尿常规') + '」标成推荐或缺失（指南妊娠 33~36 周必查项目「尿常规」，应为必检）');
      const gbs9 = pick9(/GBS/);
      if (!gbs9 || gbs9.required !== true) errors.push(tag + ' 缺少必检的 GBS 筛查（指南妊娠 33~36 周备查 ① 妊娠 35~37 周 GBS 筛查；《预防围产期B族链球菌病（中国）专家共识》2021 推荐对所有孕 35~37 周孕妇行 GBS 筛查，推荐等级 1B）');
      const pos9 = pick9(/胎位检查/);
      if (!pos9 || pos9.required !== true) errors.push(tag + ' 缺少必检的「胎位检查」（指南妊娠 33~36 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const nst9 = pick9(/胎心监护|NST/);
      if (!nst9) errors.push(tag + ' 缺少备查项「胎心监护(NST)」（指南妊娠 33~36 周备查项目 ③：妊娠 32~34 周后可开始电子胎心监护，高危孕妇）');
      else if (nst9.required !== false) errors.push(tag + ' 的「' + nst9.name + '」标成必检（指南妊娠 33~36 周电子胎心监护属备查项目 ③，仅高危孕妇，应为推荐）');
      const ecg9 = pick9(/心电图/);
      if (!ecg9) errors.push(tag + ' 缺少备查项「心电图复查」（指南妊娠 33~36 周备查项目 ④：心电图复查，高危孕妇）');
      else if (ecg9.required !== false) errors.push(tag + ' 的「' + ecg9.name + '」标成必检（指南妊娠 33~36 周心电图复查属备查项目 ④，高危孕妇，应为推荐）');
      if (Array.isArray(e.preparation) && e.preparation.some(t => typeof t === 'string' && /胎心监护/.test(t)) && !nst9) {
        errors.push(tag + ' preparation 提到「胎心监护」但 items 没有胎心监护 / NST 子项（指南妊娠 33~36 周电子胎心监护属备查项目 ③，应列为推荐子项）');
      }
      if (Array.isArray(e.preparation) && !e.preparation.some(t => typeof t === 'string' && /瘙痒/.test(t))) {
        errors.push(tag + ' preparation 缺少「皮肤瘙痒」提示（指南妊娠 33~36 周常规保健：询问胎动、阴道出血、宫缩、皮肤瘙痒等；瘙痒是妊娠期肝内胆汁淤积症的重要信号）');
      }
    }
    // 第 7 次产检（37~41 周窗口）足周初检（cs_010，37 周）分级口径（《孕前和孕期保健指南（2018）》，
    // 中华医学会妇产科学分会产科学组）：妊娠 37~41 周产前检查 ——
    //   必查项目：① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可检测脐动脉收缩期峰值
    //     和舒张末期流速之比（S/D 比值）等] ② NST 检查（每周 1 次）；
    //   备查项目：子宫颈检查及 Bishop 评分；
    //   常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
    // 2026-12-22：cs_010（37 周「足周初检」）原 items 6 项 —— 缺必查的超声检查，把备查项目的
    //   宫颈检查(Bishop评分)标成必检，也没有常规保健的胎位检查；37 周起 NST 由备查转为必查（每周 1 次）。
    if (ws >= 37 && we <= 37) {
      const its10 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick10 = (rx) => its10.find(it => rx.test(it.name));
      const us10 = pick10(/B超|超声/);
      if (!us10 || us10.required !== true) errors.push(tag + ' 第 7 次产检缺少必检的超声检查（指南妊娠 37~41 周必查项目 ①：评估胎儿大小、羊水量、胎盘成熟度、胎位）');
      else {
        const miss10 = [];
        if (!/胎儿大小|胎儿体重/.test(us10.name)) miss10.push('胎儿大小');
        if (!/羊水/.test(us10.name)) miss10.push('羊水量');
        if (!/胎盘/.test(us10.name)) miss10.push('胎盘成熟度');
        if (!/胎位/.test(us10.name)) miss10.push('胎位');
        if (miss10.length) errors.push(tag + ' 第 7 次产检的超声子项「' + us10.name + '」未写明指南 37~41 周必查要素：' + miss10.join('、'));
      }
      const nst10 = pick10(/胎心监护|NST/);
      if (!nst10 || nst10.required !== true) errors.push(tag + ' 第 7 次产检缺少必检的「胎心监护(NST)」（指南妊娠 37~41 周必查项目 ②：NST 检查，每周 1 次；37 周起由备查转为必查）');
      const pos10 = pick10(/胎位检查/);
      if (!pos10 || pos10.required !== true) errors.push(tag + ' 第 7 次产检缺少必检的「胎位检查」（指南妊娠 37~41 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const cx10 = pick10(/宫颈|Bishop/);
      if (!cx10) errors.push(tag + ' 缺少备查项「宫颈检查(Bishop评分)」（指南妊娠 37~41 周备查项目：子宫颈检查及 Bishop 评分）');
      else if (cx10.required !== false) errors.push(tag + ' 的「' + cx10.name + '」标成必检（指南妊娠 37~41 周子宫颈检查及 Bishop 评分属备查项目，应为推荐）');
    }
    // 第 7 次产检（37~41 周窗口）足周复检（cs_011，38 周）分级口径（《孕前和孕期保健指南（2018）》，
    // 中华医学会妇产科学分会产科学组）：与 37 周的 cs_010 同属「妊娠 37~41 周产前检查」窗口 ——
    //   必查项目：① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可检测脐动脉收缩期峰值
    //     和舒张末期流速之比（S/D 比值）等] ② NST 检查（每周 1 次）；
    //   备查项目：子宫颈检查及 Bishop 评分；
    //   常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
    // 2026-12-22：cs_011（38 周「足周复检」）原 items 6 项 —— 必查的超声写成「B超(羊水/胎盘/脐带)(如需要)」
    //   标成推荐，把备查项目的宫颈评分标成必检，也没有常规保健的胎位检查；38 周起仍是每周必查超声 + NST。
    if (ws >= 38 && we <= 38) {
      const its11 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick11 = (rx) => its11.find(it => rx.test(it.name));
      const us11 = pick11(/B超|超声/);
      if (!us11 || us11.required !== true) errors.push(tag + ' 第 7 次产检（38 周）缺少必检的超声检查（指南妊娠 37~41 周必查项目 ①：评估胎儿大小、羊水量、胎盘成熟度、胎位）');
      else {
        const miss11 = [];
        if (!/胎儿大小|胎儿体重/.test(us11.name)) miss11.push('胎儿大小');
        if (!/羊水/.test(us11.name)) miss11.push('羊水量');
        if (!/胎盘/.test(us11.name)) miss11.push('胎盘成熟度');
        if (!/胎位/.test(us11.name)) miss11.push('胎位');
        if (miss11.length) errors.push(tag + ' 第 7 次产检（38 周）的超声子项「' + us11.name + '」未写明指南 37~41 周必查要素：' + miss11.join('、'));
      }
      const nst11 = pick11(/胎心监护|NST/);
      if (!nst11 || nst11.required !== true) errors.push(tag + ' 第 7 次产检（38 周）缺少必检的「胎心监护(NST)」（指南妊娠 37~41 周必查项目 ②：NST 检查，每周 1 次）');
      const pos11 = pick11(/胎位检查/);
      if (!pos11 || pos11.required !== true) errors.push(tag + ' 第 7 次产检（38 周）缺少必检的「胎位检查」（指南妊娠 37~41 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const cx11 = pick11(/宫颈|Bishop/);
      if (!cx11) errors.push(tag + ' 缺少备查项「宫颈检查(Bishop评分)」（指南妊娠 37~41 周备查项目：子宫颈检查及 Bishop 评分）');
      else if (cx11.required !== false) errors.push(tag + ' 的「' + cx11.name + '」标成必检（指南妊娠 37~41 周子宫颈检查及 Bishop 评分属备查项目，应为推荐）');
    }
    // 第 7 次产检（37~41 周窗口）预产期前检查（cs_012，39 周）分级口径（《孕前和孕期保健指南（2018）》，
    // 中华医学会妇产科学分会产科学组）：与 37 周 cs_010、38 周 cs_011 同属「妊娠 37~41 周产前检查」窗口 ——
    //   必查项目：① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可检测脐动脉收缩期峰值
    //     和舒张末期流速之比（S/D 比值）等] ② NST 检查（每周 1 次）；
    //   备查项目：子宫颈检查及 Bishop 评分；
    //   常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
    // 2026-12-22：cs_012（39 周「预产期前检查」）原 items 6 项 —— 必查的超声写成「B超(羊水和胎盘评估)」
    //   标成推荐，把备查项目的宫颈检查标成必检，也没有常规保健的胎位检查；39 周仍是每周必查超声 + NST。
    if (ws >= 39 && we <= 39) {
      const its12 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick12 = (rx) => its12.find(it => rx.test(it.name));
      const us12 = pick12(/B超|超声/);
      if (!us12 || us12.required !== true) errors.push(tag + ' 第 7 次产检（39 周）缺少必检的超声检查（指南妊娠 37~41 周必查项目 ①：评估胎儿大小、羊水量、胎盘成熟度、胎位）');
      else {
        const miss12 = [];
        if (!/胎儿大小|胎儿体重/.test(us12.name)) miss12.push('胎儿大小');
        if (!/羊水/.test(us12.name)) miss12.push('羊水量');
        if (!/胎盘/.test(us12.name)) miss12.push('胎盘成熟度');
        if (!/胎位/.test(us12.name)) miss12.push('胎位');
        if (miss12.length) errors.push(tag + ' 第 7 次产检（39 周）的超声子项「' + us12.name + '」未写明指南 37~41 周必查要素：' + miss12.join('、'));
      }
      const nst12 = pick12(/胎心监护|NST/);
      if (!nst12 || nst12.required !== true) errors.push(tag + ' 第 7 次产检（39 周）缺少必检的「胎心监护(NST)」（指南妊娠 37~41 周必查项目 ②：NST 检查，每周 1 次）');
      const pos12 = pick12(/胎位检查/);
      if (!pos12 || pos12.required !== true) errors.push(tag + ' 第 7 次产检（39 周）缺少必检的「胎位检查」（指南妊娠 37~41 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const cx12 = pick12(/宫颈|Bishop/);
      if (!cx12) errors.push(tag + ' 缺少备查项「宫颈检查(Bishop评分)」（指南妊娠 37~41 周备查项目：子宫颈检查及 Bishop 评分）');
      else if (cx12.required !== false) errors.push(tag + ' 的「' + cx12.name + '」标成必检（指南妊娠 37~41 周子宫颈检查及 Bishop 评分属备查项目，应为推荐）');
    }
    // 第 7 次产检（37~41 周窗口）预产期检查（cs_013，40 周）分级口径（《孕前和孕期保健指南（2018）》，
    // 中华医学会妇产科学分会产科学组）：与 37 周 cs_010、38 周 cs_011、39 周 cs_012 同属「妊娠 37~41 周产前检查」窗口 ——
    //   必查项目：① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位，有条件可检测脐动脉收缩期峰值
    //     和舒张末期流速之比（S/D 比值）等] ② NST 检查（每周 1 次）；
    //   备查项目：子宫颈检查及 Bishop 评分；
    //   常规保健：询问胎动、宫缩、见红等，体格检查同妊娠 30~32 周产前检查（含胎位检查）。
    // 2026-12-22：cs_013（40 周「预产期检查」）原 items 6 项 —— 超声只写「B超(羊水量/胎盘钙化程度)」
    //   缺胎儿大小 / 胎盘成熟度 / 胎位要素，把备查项目的宫颈评分(Bishop)标成必检，也没有常规保健的胎位检查；
    //   40 周仍是每周必查超声 + NST。
    if (ws >= 40 && we <= 40) {
      const its13 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick13 = (rx) => its13.find(it => rx.test(it.name));
      const us13 = pick13(/B超|超声/);
      if (!us13 || us13.required !== true) errors.push(tag + ' 第 7 次产检（40 周）缺少必检的超声检查（指南妊娠 37~41 周必查项目 ①：评估胎儿大小、羊水量、胎盘成熟度、胎位）');
      else {
        const miss13 = [];
        if (!/胎儿大小|胎儿体重/.test(us13.name)) miss13.push('胎儿大小');
        if (!/羊水/.test(us13.name)) miss13.push('羊水量');
        if (!/胎盘/.test(us13.name)) miss13.push('胎盘成熟度');
        if (!/胎位/.test(us13.name)) miss13.push('胎位');
        if (miss13.length) errors.push(tag + ' 第 7 次产检（40 周）的超声子项「' + us13.name + '」未写明指南 37~41 周必查要素：' + miss13.join('、'));
      }
      const nst13 = pick13(/胎心监护|NST/);
      if (!nst13 || nst13.required !== true) errors.push(tag + ' 第 7 次产检（40 周）缺少必检的「胎心监护(NST)」（指南妊娠 37~41 周必查项目 ②：NST 检查，每周 1 次）');
      const pos13 = pick13(/胎位检查/);
      if (!pos13 || pos13.required !== true) errors.push(tag + ' 第 7 次产检（40 周）缺少必检的「胎位检查」（指南妊娠 37~41 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const cx13 = pick13(/宫颈|Bishop/);
      if (!cx13) errors.push(tag + ' 缺少备查项「宫颈检查(Bishop评分)」（指南妊娠 37~41 周备查项目：子宫颈检查及 Bishop 评分）');
      else if (cx13.required !== false) errors.push(tag + ' 的「' + cx13.name + '」标成必检（指南妊娠 37~41 周子宫颈检查及 Bishop 评分属备查项目，应为推荐）');
    }
    // 第 7 次产检（37~41 周窗口）延期妊娠（cs_014，41 周「催产评估」）分级与住院引产口径
    // （《孕前和孕期保健指南（2018）》，中华医学会妇产科学分会产科学组）：妊娠 37~41 周产前检查 ——
    //   必查项目：① 超声检查[评估胎儿大小、羊水量、胎盘成熟度、胎位…] ② NST 检查（每周 1 次）；
    //   常规保健：体格检查同妊娠 30~32 周产前检查（含胎位检查）；
    //   健康教育 ⑤：妊娠≥41周，住院并引产。
    //   《妊娠晚期促子宫颈成熟与引产指南》（中华医学会妇产科学分会产科学组）：引产适应证「延期妊娠
    //   （妊娠已达 41 周仍未临产者）或过期妊娠」；引产前行胎心监护和超声检查了解胎儿宫内状况；
    //   宫颈成熟度用 Bishop 评分法评估（≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）。
    // 2026-12-22：cs_014 原 items 7 项 —— 超声只写「B超评估羊水量」缺胎儿大小 / 胎盘成熟度 / 胎位要素；
    //   缺常规保健的胎位检查；宫颈评分写作「宫颈成熟度评分(Bishop评分)」与 37~40 周的「宫颈检查(Bishop评分)」
    //   不统一；description / preparation 写「讨论引产方式」「通常需住院观察」，把指南「妊娠≥41周，
    //   住院并引产」说成可讨论、可先观察。41 周是引产评估：Bishop 评分是选择促宫颈成熟 / 引产方式的依据，
    //   保持必检（与 37~40 周常规产检的备查分级不同）。
    if (ws >= 41 && we <= 41) {
      const its14 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick14 = (rx) => its14.find(it => rx.test(it.name));
      const us14 = pick14(/B超|超声/);
      if (!us14 || us14.required !== true) errors.push(tag + ' 第 7 次产检（41 周）缺少必检的超声检查（指南妊娠 37~41 周必查项目 ①：评估胎儿大小、羊水量、胎盘成熟度、胎位）');
      else {
        const miss14 = [];
        if (!/胎儿大小|胎儿体重/.test(us14.name)) miss14.push('胎儿大小');
        if (!/羊水/.test(us14.name)) miss14.push('羊水量');
        if (!/胎盘/.test(us14.name)) miss14.push('胎盘成熟度');
        if (!/胎位/.test(us14.name)) miss14.push('胎位');
        if (miss14.length) errors.push(tag + ' 第 7 次产检（41 周）的超声子项「' + us14.name + '」未写明指南 37~41 周必查要素：' + miss14.join('、'));
      }
      const nst14 = pick14(/胎心监护|NST/);
      if (!nst14 || nst14.required !== true) errors.push(tag + ' 第 7 次产检（41 周）缺少必检的「胎心监护(NST)」（指南妊娠 37~41 周必查项目 ②：NST 检查，每周 1 次；引产前也应行胎心监护）');
      const pos14 = pick14(/胎位检查/);
      if (!pos14 || pos14.required !== true) errors.push(tag + ' 第 7 次产检（41 周）缺少必检的「胎位检查」（指南妊娠 37~41 周常规保健：体格检查同妊娠 30~32 周产前检查，含胎位检查）');
      const cx14 = pick14(/宫颈检查\(Bishop评分\)/);
      if (!cx14) errors.push(tag + ' 缺少必检的「宫颈检查(Bishop评分)」（41 周引产评估：引产前应评价宫颈成熟度，Bishop 评分<6 分提示宫颈不成熟、需先促宫颈成熟；子项名与 37~40 周统一为「宫颈检查(Bishop评分)」）');
      else if (cx14.required !== true) errors.push(tag + ' 的「' + cx14.name + '」标成推荐（41 周为引产评估，Bishop 评分是选择促宫颈成熟 / 引产方式的依据，应为必检）');
      const desc14 = typeof e.description === 'string' ? e.description : '';
      if (!/住院[^。；]{0,4}引产/.test(desc14)) errors.push(tag + ' description 未写明「住院并引产」（指南妊娠 37~41 周健康教育 ⑤：妊娠≥41周，住院并引产；延期妊娠属引产适应证）');
      if (/(讨论|评估是否|是否|视情况)[^。；]{0,4}引产/.test(desc14)) errors.push(tag + ' description 把 41 周引产写成可讨论 / 可不引产（指南：妊娠≥41周，住院并引产）');
      if (Array.isArray(e.preparation)) {
        const prep14 = e.preparation.filter(t => typeof t === 'string');
        const obs14 = prep14.find(t => /住院观察/.test(t));
        if (obs14) errors.push(tag + ' preparation 写「' + obs14 + '」把 41 周说成只需住院观察（指南妊娠 37~41 周健康教育 ⑤：妊娠≥41周，住院并引产）');
        if (!prep14.some(t => /住院[^。；]{0,6}引产/.test(t))) errors.push(tag + ' preparation 缺少「住院并引产」提示（指南妊娠 37~41 周健康教育 ⑤：妊娠≥41周，住院并引产）');
        if (!prep14.some(t => /Bishop|宫颈成熟/.test(t))) errors.push(tag + ' preparation 缺少宫颈成熟度（Bishop 评分）提示（引产前评估宫颈成熟度，<6 分需先促宫颈成熟）');
      }
    }
    // 过期妊娠（cs_015，42 周「过期妊娠处理」）监护与终止妊娠口径
    //   《妇产科学》：过期妊娠 = 妊娠达到或超过 42 周（≥294 日）尚未分娩。
    //   《妊娠晚期促子宫颈成熟与引产指南》：引产适应证「延期妊娠（妊娠已达 41 周仍未临产者）或过期妊娠」；
    //   引产前应详细检查骨盆大小及形态、胎儿大小、胎位、头盆关系等，并应行胎心监护和超声检查了解胎儿宫内状况；
    //   宫颈成熟度用 Bishop 评分法评估（≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）。
    //   ACOG Practice Bulletin No. 146：妊娠≥41 周可开始胎儿监护，监护方式可选 NST、OCT/CST、
    //   胎儿生物物理评分或改良 BPP（NST + 羊水量评估），指南未规定最优方式；妊娠 42 周后至 42 周+6 应引产；
    //   剖宫产仅用于通常的产科指征（胎儿窘迫、引产失败等），单纯过期妊娠不是剖宫产指征。
    // 2026-12-22：cs_015 原 items 6 项全标必检 —— 超声只写「B超(羊水量与胎盘钙化)」缺胎儿大小 / 胎盘成熟度 /
    //   胎位要素；把 OCT 标成必检；缺引产前评估宫颈成熟度的「宫颈检查(Bishop评分)」与常规保健的「胎位检查」；
    //   胎心监护子项名「持续电子胎心监护」与 37~41 周的「胎心监护(NST)」不统一；description / preparation
    //   把剖宫产写成过期妊娠的常规选项（「积极催产或剖宫产终止妊娠」「做好剖宫产准备」）。
    if (ws >= 42 && we <= 42) {
      const its15 = Array.isArray(e.items) ? e.items.filter(it => it && typeof it.name === 'string') : [];
      const pick15 = (rx) => its15.find(it => rx.test(it.name));
      const us15 = pick15(/B超|超声/);
      if (!us15 || us15.required !== true) errors.push(tag + ' 过期妊娠（42 周）缺少必检的超声检查（过期妊娠应超声评估胎儿大小、羊水量、胎盘成熟度与胎位）');
      else {
        const miss15 = [];
        if (!/胎儿大小|胎儿体重/.test(us15.name)) miss15.push('胎儿大小');
        if (!/羊水/.test(us15.name)) miss15.push('羊水量');
        if (!/胎盘/.test(us15.name)) miss15.push('胎盘成熟度');
        if (!/胎位/.test(us15.name)) miss15.push('胎位');
        if (miss15.length) errors.push(tag + ' 过期妊娠（42 周）的超声子项「' + us15.name + '」未写明必查要素：' + miss15.join('、'));
      }
      const nst15 = pick15(/^胎心监护\(NST\)$/);
      if (!nst15 || nst15.required !== true) errors.push(tag + ' 过期妊娠（42 周）缺少必检的「胎心监护(NST)」（过期妊娠应行胎儿监护：NST 是电子胎心监护的基本方式，子项名与 37~41 周统一为「胎心监护(NST)」）');
      const pos15 = pick15(/胎位检查/);
      if (!pos15 || pos15.required !== true) errors.push(tag + ' 过期妊娠（42 周）缺少必检的「胎位检查」（引产前应详细检查胎儿大小、胎位、头盆关系等）');
      const cx15 = pick15(/宫颈检查\(Bishop评分\)/);
      if (!cx15) errors.push(tag + ' 缺少必检的「宫颈检查(Bishop评分)」（过期妊娠引产前应评价宫颈成熟度：Bishop 评分≥6 分提示宫颈成熟，<6 分需先促宫颈成熟）');
      else if (cx15.required !== true) errors.push(tag + ' 的「宫颈检查(Bishop评分)」标成推荐（42 周为引产评估，Bishop 评分是选择促宫颈成熟 / 引产方式的依据，应为必检）');
      const oct15 = pick15(/OCT|催产素激惹|宫缩应激/);
      if (!oct15) errors.push(tag + ' 缺少备查项「OCT催产素激惹试验」（过期妊娠胎儿监护可选 NST、OCT/CST、胎儿生物物理评分或改良 BPP，OCT 作为备选监护手段应保留为推荐）');
      else if (oct15.required !== false) errors.push(tag + ' 的「' + oct15.name + '」标成必检（过期妊娠胎儿监护可选 NST、OCT/CST、胎儿生物物理评分或改良 BPP，指南未规定最优方式，OCT 应为推荐而非必检）');
      const desc15 = typeof e.description === 'string' ? e.description : '';
      if (!/过期妊娠/.test(desc15)) errors.push(tag + ' description 未写明「过期妊娠」（42 周为过期妊娠）');
      if (!/住院[^。；]{0,6}终止妊娠/.test(desc15)) errors.push(tag + ' description 未写明「住院…终止妊娠」（过期妊娠属引产适应证，应住院并尽快终止妊娠）');
      if (!/引产/.test(desc15)) errors.push(tag + ' description 未写明引产（过期妊娠属引产适应证）');
      if (/(继续待产|期待治疗|等待自然临产|继续观察)/.test(desc15)) errors.push(tag + ' description 把过期妊娠写成可继续待产 / 期待治疗（过期妊娠应尽快终止妊娠）');
      if (Array.isArray(e.preparation)) {
        const prep15 = e.preparation.filter(t => typeof t === 'string');
        if (!prep15.some(t => /住院/.test(t) && /终止妊娠|引产/.test(t))) errors.push(tag + ' preparation 缺少「住院…终止妊娠 / 引产」提示（过期妊娠应住院并尽快终止妊娠）');
        if (!prep15.some(t => /Bishop|宫颈成熟/.test(t))) errors.push(tag + ' preparation 缺少宫颈成熟度（Bishop 评分）提示（引产前评估宫颈成熟度，<6 分需先促宫颈成熟）');
        if (!prep15.some(t => /胎动/.test(t))) errors.push(tag + ' preparation 缺少胎动监测提示（过期妊娠胎盘功能下降风险升高，应密切观察胎动）');
        const csec15 = prep15.find(t => /剖宫产/.test(t));
        if (csec15 && !/指征|胎儿窘迫|引产失败|必要时|不能|无法/.test(csec15)) errors.push(tag + ' preparation 写「' + csec15 + '」把剖宫产写成过期妊娠的常规准备（剖宫产仅用于胎儿窘迫、引产失败等产科指征，单纯过期妊娠不是剖宫产指征）');
      }
    }
    // 数胎动计数法口径（《胎动管理专家共识（2025）》）
    //   共识（中华医学会围产医学分会 / 中华医学会妇产科学分会产科学组，中华围产医学杂志 2025;28(10):817-822）：
    //   胎动计数的方法为妊娠 28 周后取左侧卧位（非仰卧），专心连续准确计数 2h，胎动次数 10 次或以上即为满意的胎动；
    //   计数 2h 内的胎动未达到 10 次需要进一步评估；推荐意见 2-1：妊娠 28 周开始自我监测胎动；
    //   推荐意见 2-2：感知胎动异常时及时就医；推荐意见 3-1：胎动减少就医后行 NST 或超声等检查评估。
    //   2026-12-22：cs_006「从28周起每天自数胎动（早中晚各1小时）」、cs_007「继续每天自数胎动（早中晚各1小时）…」、
    //   cs_012「每天认真数胎动（早中晚各1小时）」仍是旧计数法；cs_010「每天认真数胎动（异常立即就医）」没写计数法。
    {
      const prepFm = Array.isArray(e.preparation) ? e.preparation.filter(t => typeof t === 'string') : [];
      const descFm = typeof e.description === 'string' ? e.description : '';
      const allFm = [descFm].concat(prepFm).join(' ');
      const oldFm = allFm.match(/(早中晚|早晚)\s*各?\s*数?\s*1\s*小时|各数\s*1\s*小时|2\s*小时内?\s*(≥|>=|大于等于)\s*6\s*次|少于平时一半/);
      if (oldFm) errors.push(tag + ' 写「' + oldFm[0] + '」仍是旧数胎动计数法（《胎动管理专家共识（2025）》：妊娠 28 周后取左侧卧位、专心连续准确计数 2 小时，胎动 ≥10 次为满意；不足 10 次需进一步评估）');
      const countFm = prepFm.filter(t => /数胎动/.test(t));
      if (countFm.length) {
        const joined = countFm.join(' ');
        if (!/左侧卧位/.test(joined)) errors.push(tag + ' 数胎动提示未写「左侧卧位」（共识：妊娠 28 周后取左侧卧位，非仰卧）');
        if (!/连续[^。；]{0,6}2\s*小时/.test(joined)) errors.push(tag + ' 数胎动提示未写「连续数 2 小时」（共识：专心连续准确计数 2 小时）');
        if (!/10\s*次/.test(joined)) errors.push(tag + ' 数胎动提示未写「≥10 次为满意」（共识：2 小时胎动 10 次或以上即为满意的胎动）');
        if (!/胎心监护|NST|就医|医院|超声/.test(joined)) errors.push(tag + ' 数胎动提示未写「不足 10 次 / 胎动异常」的进一步评估去向（共识：计数 2 小时未达 10 次需进一步评估，就医后行 NST 或超声）');
        if (ws <= 28 && !/28\s*周/.test(joined)) errors.push(tag + ' 数胎动提示未写「从 28 周起」（共识推荐意见 2-1：妊娠 28 周开始自我监测胎动）');
      }
    }
  });
  return errors;
}

console.log('=== S. 真实排期数据 ===');
let real = null;
let realErrors = ['文件不存在'];
if (fs.existsSync(DATA)) {
  try {
    real = JSON.parse(fs.readFileSync(DATA, 'utf8'));
    realErrors = audit(real);
  } catch (e) {
    realErrors = ['JSON 解析失败: ' + e.message];
  }
}
ok('data/checkup_schedule.json 存在且是合法 JSON 数组', Array.isArray(real), DATA);
ok('排期结构 / 周窗 / 文案口径全部合规（15 条）', realErrors.length === 0, realErrors.slice(0, 6).join(' | '));

console.log('=== S4. 关键哨兵（周窗不被悄悄改掉）===');
const byId = (id) => (real || []).find(x => x && x.id === id) || null;
const c2 = byId('cs_002');
const c4 = byId('cs_004');
const c5 = byId('cs_005');
const c9 = byId('cs_009');
const c10 = byId('cs_010');
const c11 = byId('cs_011');
const c12 = byId('cs_012');
const c13 = byId('cs_013');
const c15 = byId('cs_015');
const c1 = byId('cs_001');
{
  const it1 = (c1 && Array.isArray(c1.items)) ? c1.items.filter(it => it && typeof it.name === 'string') : [];
  const pick1 = (rx) => it1.find(it => rx.test(it.name));
  const u1 = pick1(/尿常规/);
  const t1 = pick1(/甲状腺功能|甲功/);
  const hcv1 = pick1(/丙肝|HCV/i);
  const hbv1 = pick1(/乙肝|HBsAg/i);
  const e1 = pick1(/心电图|ECG/i);
  const us1 = pick1(/B超|超声/);
  const th1 = pick1(/地中海贫血/);
  ok('cs_001 首次产检分级对齐《孕前和孕期保健指南（2018）》：尿常规必检；甲功 / 丙肝 / 心电图推荐（备查）；乙肝必检与丙肝拆行；含地中海贫血筛查（高发地区）',
    !!c1 && !!u1 && u1.required === true
    && !!t1 && t1.required === false
    && !!hcv1 && hcv1.required === false && !/乙肝/.test(hcv1.name)
    && !!hbv1 && hbv1.required === true && !/丙肝/.test(hbv1.name)
    && !!e1 && e1.required === false
    && !!us1 && us1.required === true
    && !!th1 && th1.required === false && /广东/.test(th1.name) && /重庆/.test(th1.name),
    c1 ? it1.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_001');
}
ok('cs_002 NT：11-13 周', !!c2 && c2.week_start === 11 && c2.week_end === 13 && /NT/.test(c2.name), c2 && c2.week_range);
{
  const it2 = (c2 && Array.isArray(c2.items)) ? c2.items.filter(it => it && typeof it.name === 'string') : [];
  const pick2 = (rx) => it2.find(it => rx.test(it.name));
  const nt2 = pick2(/NT.*超声|颈项透明层/);
  const es2 = pick2(/早期唐氏|PAPP-A/i);
  const bp2 = pick2(/血压.{0,2}体重/);
  const fh2 = pick2(/胎心听诊|胎心率/);
  ok('cs_002 NT / 早期唐筛分级对齐《孕前和孕期保健指南（2018）》：NT 超声 / 早期唐筛为推荐（首次产检备查项目 ⑩⑪）；血压体重测量 / 胎心听诊必检（首次产检常规保健）',
    !!c2 && !!nt2 && nt2.required === false
    && !!es2 && es2.required === false
    && !!bp2 && bp2.required === true
    && !!fh2 && fh2.required === true && /多普勒/.test(fh2.name),
    c2 ? it2.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_002');
}
ok('cs_004 大排畸：20-24 周，description 写 20-24 周（不再写 22-26 周）',
  !!c4 && c4.week_start === 20 && c4.week_end === 24 && /大排畸/.test(c4.name)
  && /20\s*-\s*24\s*周/.test(c4.description) && !/22\s*[-~～至到]\s*26\s*周/.test(c4.description),
  c4 ? c4.description : '缺 cs_004');
{
  const it4 = (c4 && Array.isArray(c4.items)) ? c4.items.filter(it => it && typeof it.name === 'string') : [];
  const pick4 = (rx) => it4.find(it => rx.test(it.name));
  const us4 = pick4(/系统超声|大排畸/);
  const cbc4 = pick4(/血常规/);
  const ur4 = pick4(/尿常规/);
  const cx4 = pick4(/宫颈长度|宫颈管长度|子宫颈长度/);
  ok('cs_004 第 3 次产检分级对齐《孕前和孕期保健指南（2018）》：系统超声 / 血常规 / 尿常规必检；含备查项宫颈长度测量（早产高危者，推荐）',
    !!c4 && !!us4 && us4.required === true
    && !!cbc4 && cbc4.required === true
    && !!ur4 && ur4.required === true
    && !!cx4 && cx4.required === false && /早产/.test(cx4.name),
    c4 ? it4.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_004');
}
{
  const c7 = byId('cs_007');
  const it7 = (c7 && Array.isArray(c7.items)) ? c7.items.filter(it => it && typeof it.name === 'string') : [];
  const pick7 = (rx) => it7.find(it => rx.test(it.name));
  const us7 = pick7(/B超|超声/);
  const cbc7 = pick7(/血常规/);
  const ur7 = pick7(/尿常规/);
  const pos7 = pick7(/胎位检查/);
  ok('cs_007 第 5 次产检对齐《孕前和孕期保健指南（2018）》：血常规 / 尿常规 / 超声（胎儿生长发育、羊水量、胎位、胎盘位置）/ 胎位检查必检；preparation 不再提未列入子项的胎心监护',
    !!c7 && c7.week_start === 30 && c7.week_end === 32
    && !!us7 && us7.required === true && /生长发育/.test(us7.name) && /羊水量/.test(us7.name) && /胎位/.test(us7.name) && /胎盘位置/.test(us7.name)
    && !!cbc7 && cbc7.required === true
    && !!ur7 && ur7.required === true
    && !!pos7 && pos7.required === true
    && Array.isArray(c7.preparation) && !c7.preparation.some(t => typeof t === 'string' && /胎心监护/.test(t)),
    c7 ? (it7.map(it => it.name + ':' + it.required).join(' | ') + ' || ' + (c7.preparation || []).join(' | ')) : '缺 cs_007');
}
{
  const c8 = byId('cs_008');
  const it8 = (c8 && Array.isArray(c8.items)) ? c8.items.filter(it => it && typeof it.name === 'string') : [];
  const pick8 = (rx) => it8.find(it => rx.test(it.name));
  const ur8 = pick8(/尿常规/);
  const pos8 = pick8(/胎位检查/);
  const nst8 = pick8(/胎心监护|NST/);
  const icp8 = pick8(/胆汁酸/);
  const ecg8 = pick8(/心电图/);
  ok('cs_008 第 6 次产检对齐《孕前和孕期保健指南（2018）》：尿常规 / 胎位检查必检；胎心监护(NST) / 肝功能+血清胆汁酸 / 心电图复查为备查（推荐，高危或高发地区）；preparation 含皮肤瘙痒提示',
    !!c8 && c8.week_start === 32 && c8.week_end === 34
    && !!ur8 && ur8.required === true
    && !!pos8 && pos8.required === true
    && !!nst8 && nst8.required === false && /高危/.test(nst8.name)
    && !!icp8 && icp8.required === false && /高发地区/.test(icp8.name)
    && !!ecg8 && ecg8.required === false && /高危/.test(ecg8.name)
    && Array.isArray(c8.preparation) && c8.preparation.some(t => typeof t === 'string' && /瘙痒/.test(t)),
    c8 ? (it8.map(it => it.name + ':' + it.required).join(' | ') + ' || ' + (c8.preparation || []).join(' | ')) : '缺 cs_008');
}
{
  const it9 = (c9 && Array.isArray(c9.items)) ? c9.items.filter(it => it && typeof it.name === 'string') : [];
  const pick9 = (rx) => it9.find(it => rx.test(it.name));
  const ur9 = pick9(/尿常规/);
  const gbs9 = pick9(/GBS/);
  const pos9 = pick9(/胎位检查/);
  const nst9 = pick9(/胎心监护|NST/);
  const ecg9 = pick9(/心电图/);
  ok('cs_009 分娩前准备检查（35-36 周，同属指南 33~36 周窗口）：尿常规 / GBS / 胎位检查必检；胎心监护(NST) / 心电图复查为备查（推荐，高危孕妇）；preparation 含皮肤瘙痒提示',
    !!c9 && c9.week_start === 35 && c9.week_end === 36
    && !!ur9 && ur9.required === true
    && !!gbs9 && gbs9.required === true
    && !!pos9 && pos9.required === true
    && !!nst9 && nst9.required === false && /高危/.test(nst9.name)
    && !!ecg9 && ecg9.required === false && /高危/.test(ecg9.name)
    && Array.isArray(c9.preparation) && c9.preparation.some(t => typeof t === 'string' && /瘙痒/.test(t)),
    c9 ? (it9.map(it => it.name + ':' + it.required).join(' | ') + ' || ' + (c9.preparation || []).join(' | ')) : '缺 cs_009');
}
const c3 = byId('cs_003');
ok('cs_003 高龄产前诊断口径：子项名不写「≥35岁首选」，desc/prep 写「产前诊断（羊水穿刺）」并点明 NIPT 属筛查',
  !!c3 && Array.isArray(c3.items) && Array.isArray(c3.preparation) && typeof c3.description === 'string'
  && !c3.items.some(it => it && /无创|NIPT/.test(it.name) && /首选|优先/.test(it.name))
  && c3.items.some(it => it && /羊水穿刺/.test(it.name))
  && /产前诊断/.test(c3.description) && /筛查/.test(c3.description)
  && c3.preparation.some(t => /高龄/.test(t) && /产前诊断/.test(t) && /筛查/.test(t) && /诊断/.test(t) && /拒绝|不宜/.test(t))
  && !/直接选择无创|首选无创|选无创DNA或羊穿/.test(c3.description),
  c3 ? (c3.description + ' || ' + c3.items.map(it => it.name).join('|')) : '缺 cs_003');
ok('cs_005 OGTT：24-28 周', !!c5 && c5.week_start === 24 && c5.week_end === 28 && /OGTT/.test(c5.name), c5 && c5.week_range);
ok('cs_005 OGTT 检查期间：preparation 写「静坐 / 别走动」，不再写「可少量活动」',
  !!c5 && Array.isArray(c5.preparation)
  && c5.preparation.some(t => typeof t === 'string' && /静坐/.test(t))
  && !c5.preparation.some(t => typeof t === 'string' && /可少量活动|可活动/.test(t)),
  c5 ? c5.preparation.join(' | ') : '缺 cs_005');
ok('cs_009 分娩前准备检查：35-36 周（不早于 GBS 35-37 周筛查窗口），items 仍含 GBS 35-37 周',
  !!c9 && c9.week_start === 35 && c9.week_end === 36 && /^35-36周/.test(c9.week_range || '')
  && (c9.items || []).some(it => it && /GBS筛查\(35-37周\)/.test(it.name) && it.required === true),
  c9 ? (c9.week_range + ' items=' + (c9.items || []).map(it => it.name).join('|')) : '缺 cs_009');
ok('cs_010 足月初检：37 周单点', !!c10 && c10.week_start === 37 && c10.week_end === 37, c10 && c10.week_range);
{
  const it10 = (c10 && Array.isArray(c10.items)) ? c10.items.filter(it => it && typeof it.name === 'string') : [];
  const pick10 = (rx) => it10.find(it => rx.test(it.name));
  const us10 = pick10(/B超|超声/);
  const nst10 = pick10(/胎心监护|NST/);
  const pos10 = pick10(/胎位检查/);
  const cx10 = pick10(/宫颈|Bishop/);
  ok('cs_010 第 7 次产检对齐《孕前和孕期保健指南（2018）》37~41 周窗口：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ NST / 胎位检查必检；宫颈检查(Bishop评分)为备查（推荐）',
    !!c10 && c10.week_start === 37 && c10.week_end === 37
    && !!us10 && us10.required === true && /胎儿大小/.test(us10.name) && /羊水量/.test(us10.name) && /胎盘成熟度/.test(us10.name) && /胎位/.test(us10.name)
    && !!nst10 && nst10.required === true
    && !!pos10 && pos10.required === true
    && !!cx10 && cx10.required === false,
    c10 ? it10.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_010');
}
ok('cs_011 足周复检：38 周单点', !!c11 && c11.week_start === 38 && c11.week_end === 38, c11 && c11.week_range);
{
  const it11 = (c11 && Array.isArray(c11.items)) ? c11.items.filter(it => it && typeof it.name === 'string') : [];
  const pick11 = (rx) => it11.find(it => rx.test(it.name));
  const us11 = pick11(/B超|超声/);
  const nst11 = pick11(/胎心监护|NST/);
  const pos11 = pick11(/胎位检查/);
  const cx11 = pick11(/宫颈|Bishop/);
  ok('cs_011 第 7 次产检（38 周）对齐《孕前和孕期保健指南（2018）》37~41 周窗口：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ NST / 胎位检查必检；宫颈检查(Bishop评分)为备查（推荐）',
    !!c11 && c11.week_start === 38 && c11.week_end === 38
    && !!us11 && us11.required === true && /胎儿大小/.test(us11.name) && /羊水量/.test(us11.name) && /胎盘成熟度/.test(us11.name) && /胎位/.test(us11.name)
    && !!nst11 && nst11.required === true
    && !!pos11 && pos11.required === true
    && !!cx11 && cx11.required === false,
    c11 ? it11.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_011');
}
ok('cs_012 预产期前检查：39 周单点', !!c12 && c12.week_start === 39 && c12.week_end === 39, c12 && c12.week_range);
{
  const it12 = (c12 && Array.isArray(c12.items)) ? c12.items.filter(it => it && typeof it.name === 'string') : [];
  const pick12 = (rx) => it12.find(it => rx.test(it.name));
  const us12 = pick12(/B超|超声/);
  const nst12 = pick12(/胎心监护|NST/);
  const pos12 = pick12(/胎位检查/);
  const cx12 = pick12(/宫颈|Bishop/);
  ok('cs_012 第 7 次产检（39 周）对齐《孕前和孕期保健指南（2018）》37~41 周窗口：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ NST / 胎位检查必检；宫颈检查(Bishop评分)为备查（推荐）',
    !!c12 && c12.week_start === 39 && c12.week_end === 39
    && !!us12 && us12.required === true && /胎儿大小/.test(us12.name) && /羊水量/.test(us12.name) && /胎盘成熟度/.test(us12.name) && /胎位/.test(us12.name)
    && !!nst12 && nst12.required === true
    && !!pos12 && pos12.required === true
    && !!cx12 && cx12.required === false,
    c12 ? it12.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_012');
}
ok('cs_013 预产期检查：40 周单点', !!c13 && c13.week_start === 40 && c13.week_end === 40, c13 && c13.week_range);
{
  const it13 = (c13 && Array.isArray(c13.items)) ? c13.items.filter(it => it && typeof it.name === 'string') : [];
  const pick13 = (rx) => it13.find(it => rx.test(it.name));
  const us13 = pick13(/B超|超声/);
  const nst13 = pick13(/胎心监护|NST/);
  const pos13 = pick13(/胎位检查/);
  const cx13 = pick13(/宫颈|Bishop/);
  ok('cs_013 第 7 次产检（40 周）对齐《孕前和孕期保健指南（2018）》37~41 周窗口：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ NST / 胎位检查必检；宫颈检查(Bishop评分)为备查（推荐）',
    !!c13 && c13.week_start === 40 && c13.week_end === 40
    && !!us13 && us13.required === true && /胎儿大小/.test(us13.name) && /羊水量/.test(us13.name) && /胎盘成熟度/.test(us13.name) && /胎位/.test(us13.name)
    && !!nst13 && nst13.required === true
    && !!pos13 && pos13.required === true
    && !!cx13 && cx13.required === false,
    c13 ? it13.map(it => it.name + ':' + it.required).join(' | ') : '缺 cs_013');
}
ok('cs_011 / cs_012 / cs_013 引产时点统一为「满 41 周」（cs_011 不再写 40+1 周催产）',
  !!c11 && !!c12 && !!c13
  && Array.isArray(c11.preparation) && Array.isArray(c12.preparation) && Array.isArray(c13.preparation)
  && !c11.preparation.some(t => /40\s*\+\s*1|超过预产期/.test(t))
  && c11.preparation.some(t => /41\s*周/.test(t) && /引产/.test(t))
  && c12.preparation.some(t => /41\s*周/.test(t) && /引产/.test(t))
  && c13.preparation.some(t => /满\s*41\s*周/.test(t) && /引产/.test(t))
  && !c13.preparation.some(t => /超过\s*41\s*周/.test(t)),
  [c11, c12, c13].map(x => x ? (x.id + '=' + (x.preparation || []).join('|')) : '缺条目').join(' ; '));
ok('cs_015 过期妊娠处理：42 周单点', !!c15 && c15.week_start === 42 && c15.week_end === 42, c15 && c15.week_range);
const c14 = byId('cs_014');
ok('cs_014 41 周：week_range 标「延期妊娠」，desc/prep 不把 41 周称作「过期妊娠」',
  !!c14 && c14.week_start === 41 && c14.week_end === 41
  && /^41周\(延期妊娠\)/.test(c14.week_range || '')
  && !/过期妊娠/.test(c14.week_range || '')
  && typeof c14.description === 'string' && /延期妊娠/.test(c14.description) && !/过期妊娠/.test(c14.description)
  && Array.isArray(c14.preparation) && c14.preparation.every(t => !/过期妊娠/.test(t)),
  c14 ? (c14.week_range + ' || ' + c14.description + ' || ' + (c14.preparation || []).join(' | ')) : '缺 cs_014');
ok('cs_014 催产评估：41 周单点', !!c14 && c14.week_start === 41 && c14.week_end === 41, c14 && c14.week_range);
{
  const it14 = (c14 && Array.isArray(c14.items)) ? c14.items.filter(it => it && typeof it.name === 'string') : [];
  const pick14 = (rx) => it14.find(it => rx.test(it.name));
  const us14 = pick14(/B超|超声/);
  const nst14 = pick14(/胎心监护|NST/);
  const pos14 = pick14(/胎位检查/);
  const cx14 = pick14(/宫颈检查\(Bishop评分\)/);
  ok('cs_014 第 7 次产检（41 周）对齐《孕前和孕期保健指南（2018）》37~41 周窗口 + 引产指南：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ NST / 胎位检查 / 宫颈检查(Bishop评分)必检（41 周为引产评估）；description / preparation 写「住院并引产」，不再写「住院观察」「讨论引产」',
    !!c14 && c14.week_start === 41 && c14.week_end === 41
    && !!us14 && us14.required === true && /胎儿大小/.test(us14.name) && /羊水量/.test(us14.name) && /胎盘成熟度/.test(us14.name) && /胎位/.test(us14.name)
    && !!nst14 && nst14.required === true
    && !!pos14 && pos14.required === true
    && !!cx14 && cx14.required === true
    && typeof c14.description === 'string' && /住院并引产/.test(c14.description) && !/讨论引产/.test(c14.description)
    && Array.isArray(c14.preparation) && c14.preparation.some(t => typeof t === 'string' && /住院并引产/.test(t))
    && !c14.preparation.some(t => typeof t === 'string' && /住院观察/.test(t))
    && c14.preparation.some(t => typeof t === 'string' && /Bishop/.test(t)),
    c14 ? (it14.map(it => it.name + ':' + it.required).join(' | ') + ' || ' + c14.description + ' || ' + (c14.preparation || []).join(' | ')) : '缺 cs_014');
}
{
  const it15 = (c15 && Array.isArray(c15.items)) ? c15.items.filter(it => it && typeof it.name === 'string') : [];
  const pick15 = (rx) => it15.find(it => rx.test(it.name));
  const us15 = pick15(/B超|超声/);
  const nst15 = pick15(/^胎心监护\(NST\)$/);
  const pos15 = pick15(/胎位检查/);
  const cx15 = pick15(/宫颈检查\(Bishop评分\)/);
  const oct15 = pick15(/OCT|催产素激惹|宫缩应激/);
  ok('cs_015 过期妊娠处理（42 周）对齐过期妊娠监护与引产指南：超声（胎儿大小、羊水量、胎盘成熟度、胎位）/ 胎心监护(NST) / 胎位检查 / 宫颈检查(Bishop评分) 必检，OCT催产素激惹试验改备查；description / preparation 写「住院…终止妊娠」、写明 Bishop 评分与胎动监测，剖宫产只写产科指征',
    !!c15 && c15.week_start === 42 && c15.week_end === 42
    && !!us15 && us15.required === true && /胎儿大小/.test(us15.name) && /羊水量/.test(us15.name) && /胎盘成熟度/.test(us15.name) && /胎位/.test(us15.name)
    && !!nst15 && nst15.required === true
    && !!pos15 && pos15.required === true
    && !!cx15 && cx15.required === true
    && !!oct15 && oct15.required === false
    && typeof c15.description === 'string' && /过期妊娠/.test(c15.description) && /住院[^。；]{0,6}终止妊娠/.test(c15.description) && /引产/.test(c15.description)
    && Array.isArray(c15.preparation) && c15.preparation.some(t => typeof t === 'string' && /住院/.test(t) && /终止妊娠|引产/.test(t))
    && c15.preparation.some(t => typeof t === 'string' && /Bishop/.test(t))
    && c15.preparation.some(t => typeof t === 'string' && /胎动/.test(t))
    && !c15.preparation.some(t => typeof t === 'string' && /剖宫产/.test(t) && !/指征|胎儿窘迫|引产失败|必要时/.test(t)),
    c15 ? (it15.map(it => it.name + ':' + it.required).join(' | ') + ' || ' + c15.description + ' || ' + (c15.preparation || []).join(' | ')) : '缺 cs_015');
}
const c6 = byId('cs_006');
ok('cs_006 孕期增重口径：按孕前 BMI 分 4 档（单胎，WS/T 801—2022），不再写「每周增重不超过0.5kg」一把尺子',
  !!c6 && Array.isArray(c6.preparation)
  && c6.preparation.some(t => typeof t === 'string' && /单胎/.test(t) && /18\.5/.test(t) && /24\.0/.test(t) && /28\.0/.test(t)
    && /0\.37\s*~\s*0\.56/.test(t) && /0\.26\s*~\s*0\.48/.test(t) && /0\.22\s*~\s*0\.37/.test(t) && /0\.15\s*~\s*0\.30/.test(t))
  && !c6.preparation.some(t => typeof t === 'string' && /不超过\s*0?\.5\s*kg|每周增重不超过/.test(t)),
  c6 ? c6.preparation.join(' | ') : '缺 cs_006');

// S4b. 数胎动计数法对齐《胎动管理专家共识（2025）》（2026-12-22）
{
  const fmIds = ['cs_006', 'cs_007', 'cs_010', 'cs_012'];
  const fmText = (x) => (x && Array.isArray(x.preparation))
    ? x.preparation.filter(t => typeof t === 'string' && /数胎动/.test(t)).join(' ')
    : '';
  const fmOk = (x) => {
    const t = fmText(x);
    return /左侧卧位/.test(t) && /连续[^。；]{0,6}2\s*小时/.test(t) && /10\s*次/.test(t) && /胎心监护|NST|就医|医院|超声/.test(t);
  };
  const fmOldList = (real || []).filter(x => x && Array.isArray(x.preparation)
    && x.preparation.some(t => typeof t === 'string' && /(早中晚|早晚)\s*各?\s*数?\s*1\s*小时|各数\s*1\s*小时|2\s*小时内?\s*(≥|>=|大于等于)\s*6\s*次|少于平时一半/.test(t)));
  ok('数胎动计数法对齐《胎动管理专家共识（2025）》：cs_006 / cs_007 / cs_010 / cs_012 的 preparation 写「左侧卧位 + 专心连续数 2 小时 + ≥10 次为满意」并写明不足 10 次 / 胎动异常的评估去向；全部 15 条不再出现「早中晚各1小时」旧计数法',
    fmIds.every(id => fmOk(byId(id))) && fmOldList.length === 0,
    fmIds.map(id => id + ': ' + fmText(byId(id))).join(' ; ') + (fmOldList.length ? (' || 旧计数法残留: ' + fmOldList.map(x => x.id).join(',')) : ''));
  ok('cs_006（28-30 周）数胎动提示写明「从28周起」（共识推荐意见 2-1：妊娠 28 周开始自我监测胎动）',
    !!c6 && Array.isArray(c6.preparation) && c6.preparation.some(t => typeof t === 'string' && /数胎动/.test(t) && /28\s*周/.test(t)),
    c6 ? c6.preparation.join(' | ') : '缺 cs_006');
}

console.log('=== C. 接线（规则表 / 运行器）===');console.log('=== C. 接线（规则表 / 运行器）===');
let picked = null;
try {
  const { pick } = require('./rules');
  picked = pick(['app/server/node/data/checkup_schedule.json']);
} catch (e) { picked = null; }
ok('rules.js：改 checkup_schedule.json 会命中本套件',
  !!picked && picked.suites.includes(SUITE_NAME),
  picked ? ('命中: ' + picked.suites.join(',')) : 'rules.js 无法加载');
const runnerSrc = fs.existsSync(RUNNER) ? fs.readFileSync(RUNNER, 'utf8') : '';
ok('run_all_suites.js：SUITES 已注册本套件',
  new RegExp(SUITE_NAME + "\\.js'").test(runnerSrc) || runnerSrc.includes(SUITE_NAME + '.js\''),
  'SUITES 里找不到 ' + SUITE_NAME);
// 读取端耦合：服务端仍从 ASSETS_DIR 读 checkup_schedule.json（改名/换路径必须同步改这里）
const schedRoute = path.join(REPO, 'app', 'server', 'node', 'routes', 'checkup-schedule.js');
const routeSrc = fs.existsSync(schedRoute) ? fs.readFileSync(schedRoute, 'utf8') : '';
ok('routes/checkup-schedule.js 仍从 ASSETS_DIR 读 checkup_schedule.json',
  /path\.join\(config\.ASSETS_DIR,\s*'checkup_schedule\.json'\)/.test(routeSrc));
// 子项改名必须同步登记别名（历史报告按 sub_item 中文字符串挂行，否则老报告掉进「其他报告」）
const aliasFile = path.join(REPO, 'app', 'server', 'node', 'data', 'checkup_subitem_aliases.json');
let aliasDoc = null;
try { aliasDoc = JSON.parse(fs.readFileSync(aliasFile, 'utf8')); } catch (e) { aliasDoc = null; }
const c3Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_003;
ok('cs_003 子项改名已登记别名（旧名「无创DNA-PLUS(≥35岁首选)」→ 现名「无创DNA-PLUS(扩展性筛查)」）',
  !!c3 && !!c3Alias && typeof c3Alias['无创DNA-PLUS(≥35岁首选)'] === 'string'
  && c3.items.some(it => it && it.name === c3Alias['无创DNA-PLUS(≥35岁首选)']),
  c3Alias ? JSON.stringify(c3Alias) : '别名表缺 cs_003');
const c1Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_001;
ok('cs_001「乙肝五项+丙肝抗体」拆行已登记别名（旧名 →「乙肝五项」必检，丙肝抗体另起推荐行）',
  !!c1 && !!c1Alias && c1Alias['乙肝五项+丙肝抗体'] === '乙肝五项'
  && c1.items.some(it => it && it.name === '乙肝五项' && it.required === true)
  && c1.items.some(it => it && it.name === '丙肝抗体(HCV筛查)' && it.required === false)
  && !c1.items.some(it => it && it.name === '乙肝五项+丙肝抗体'),
  c1Alias ? JSON.stringify(c1Alias) : '别名表缺 cs_001');
const c9Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_009;
ok('cs_009 子项改名已登记别名（「胎心监护(NST)」→「胎心监护(NST)(高危孕妇)」、「心电图(ECG)」→「心电图复查(高危孕妇)」，旧名 GBS 别名仍在）',
  !!c9 && !!c9Alias
  && c9Alias['胎心监护(NST)'] === '胎心监护(NST)(高危孕妇)'
  && c9Alias['心电图(ECG)'] === '心电图复查(高危孕妇)'
  && c9Alias['GBS筛查(如24-28周未做则补做)(阴道拭子)'] === 'GBS筛查(35-37周)(阴道拭子)'
  && c9.items.some(it => it && it.name === '胎心监护(NST)(高危孕妇)')
  && c9.items.some(it => it && it.name === '心电图复查(高危孕妇)')
  && !c9.items.some(it => it && it.name === '胎心监护(NST)')
  && !c9.items.some(it => it && it.name === '心电图(ECG)'),
  c9Alias ? JSON.stringify(c9Alias) : '别名表缺 cs_009');
const c11Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_011;
ok('cs_011 子项改名已登记别名（「B超(羊水/胎盘/脐带)(如需要)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」）',
  !!c11 && !!c11Alias
  && c11Alias['B超(羊水/胎盘/脐带)(如需要)'] === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)'
  && c11Alias['宫颈评分(Bishop)'] === '宫颈检查(Bishop评分)'
  && c11.items.some(it => it && it.name === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)' && it.required === true)
  && c11.items.some(it => it && it.name === '宫颈检查(Bishop评分)' && it.required === false)
  && !c11.items.some(it => it && it.name === 'B超(羊水/胎盘/脐带)(如需要)')
  && !c11.items.some(it => it && it.name === '宫颈评分(Bishop)'),
  c11Alias ? JSON.stringify(c11Alias) : '别名表缺 cs_011');
const c12Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_012;
ok('cs_012 子项改名已登记别名（「B超(羊水和胎盘评估)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈检查」→「宫颈检查(Bishop评分)」）',
  !!c12 && !!c12Alias
  && c12Alias['B超(羊水和胎盘评估)'] === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)'
  && c12Alias['宫颈检查'] === '宫颈检查(Bishop评分)'
  && c12.items.some(it => it && it.name === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)' && it.required === true)
  && c12.items.some(it => it && it.name === '宫颈检查(Bishop评分)' && it.required === false)
  && !c12.items.some(it => it && it.name === 'B超(羊水和胎盘评估)')
  && !c12.items.some(it => it && it.name === '宫颈检查'),
  c12Alias ? JSON.stringify(c12Alias) : '别名表缺 cs_012');
const c13Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_013;
ok('cs_013 子项改名已登记别名（「B超(羊水量/胎盘钙化程度)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈评分(Bishop)」→「宫颈检查(Bishop评分)」）',
  !!c13 && !!c13Alias
  && c13Alias['B超(羊水量/胎盘钙化程度)'] === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)'
  && c13Alias['宫颈评分(Bishop)'] === '宫颈检查(Bishop评分)'
  && c13.items.some(it => it && it.name === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)' && it.required === true)
  && c13.items.some(it => it && it.name === '宫颈检查(Bishop评分)' && it.required === false)
  && !c13.items.some(it => it && it.name === 'B超(羊水量/胎盘钙化程度)')
  && !c13.items.some(it => it && it.name === '宫颈评分(Bishop)'),
  c13Alias ? JSON.stringify(c13Alias) : '别名表缺 cs_013');
const c14Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_014;
ok('cs_014 子项改名已登记别名（「B超评估羊水量」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」、「宫颈成熟度评分(Bishop评分)」→「宫颈检查(Bishop评分)」）',
  !!c14 && !!c14Alias
  && c14Alias['B超评估羊水量'] === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)'
  && c14Alias['宫颈成熟度评分(Bishop评分)'] === '宫颈检查(Bishop评分)'
  && c14.items.some(it => it && it.name === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)' && it.required === true)
  && c14.items.some(it => it && it.name === '宫颈检查(Bishop评分)' && it.required === true)
  && c14.items.some(it => it && it.name === '胎位检查' && it.required === true)
  && !c14.items.some(it => it && it.name === 'B超评估羊水量')
  && !c14.items.some(it => it && it.name === '宫颈成熟度评分(Bishop评分)'),
  c14Alias ? JSON.stringify(c14Alias) : '别名表缺 cs_014');
const c15Alias = aliasDoc && aliasDoc.aliases && aliasDoc.aliases.cs_015;
ok('cs_015 子项改名已登记别名（「持续电子胎心监护」→「胎心监护(NST)」、「B超(羊水量与胎盘钙化)」→「B超(胎儿大小/羊水量/胎盘成熟度/胎位)」）',
  !!c15 && !!c15Alias
  && c15Alias['持续电子胎心监护'] === '胎心监护(NST)'
  && c15Alias['B超(羊水量与胎盘钙化)'] === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)'
  && c15.items.some(it => it && it.name === '胎心监护(NST)' && it.required === true)
  && c15.items.some(it => it && it.name === 'B超(胎儿大小/羊水量/胎盘成熟度/胎位)' && it.required === true)
  && c15.items.some(it => it && it.name === 'OCT催产素激惹试验' && it.required === false)
  && c15.items.some(it => it && it.name === '宫颈检查(Bishop评分)' && it.required === true)
  && c15.items.some(it => it && it.name === '胎位检查' && it.required === true)
  && !c15.items.some(it => it && it.name === '持续电子胎心监护')
  && !c15.items.some(it => it && it.name === 'B超(羊水量与胎盘钙化)'),
  c15Alias ? JSON.stringify(c15Alias) : '别名表缺 cs_015');

console.log('=== R. 反例（坏数据都必须判红）===');
function badCase(name, mutate) {
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  mutate(copy);
  const e = audit(copy);
  ok('反例·' + name + ' 应判红', e.length > 0, '返回 0 条错误（假绿）');
}
badCase('cs_004 写回「最佳时间22-26周」', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.description = '详细检查胎儿各器官结构发育，排查重大畸形。最佳时间22-26周';
});
badCase('cs_009 周窗退回 34-36 周（早于 GBS 35-37 窗口开检）', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) { x.week_range = '34-36周(孕9月)'; x.week_start = 34; x.week_end = 36; }
});
badCase('cs_009 周窗终点拖到 38 周（晚于 GBS 窗口收口）', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) { x.week_range = '35-38周(孕9月)'; x.week_start = 35; x.week_end = 38; }
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) { x.week_range = '35-38周(孕9月)'; x.week_start = 35; x.week_end = 38; }
  ok('反例·cs_009 终点 38 周 ⇒ audit 点名「晚于该窗口终点 37 周」',
    audit(copy).some(s => /cs_009 items\[0\] 写「35-37周」但本条周窗终点 38 周晚于该窗口终点 37 周/.test(s)),
    '未报终点越界');
}
badCase('cs_005 OGTT 检查期间写回「可少量活动」', (d) => {
  const x = d.find(v => v.id === 'cs_005');
  if (x) x.preparation = x.preparation.map(t => /静坐/.test(t) ? '期间不能进食饮水，可少量活动' : t);
});
badCase('cs_005 删掉 OGTT 检查期间的「静坐 / 别走动」提示', (d) => {
  const x = d.find(v => v.id === 'cs_005');
  if (x) x.preparation = x.preparation.filter(t => !/静坐|别走动/.test(t));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_005');
  if (x) x.preparation = x.preparation.map(t => /静坐/.test(t) ? '期间不能进食饮水，可少量活动' : t);
  ok('反例·cs_005 写回「可少量活动」⇒ audit 点名「与 OGTT「检查期间静坐」口径冲突」',
    audit(copy).some(s => /cs_005 preparation 写「期间不能进食饮水，可少量活动」与 OGTT「检查期间静坐」口径冲突/.test(s)),
    '未点名 OGTT 检查期间口径');
}
badCase('cs_011 写回「超过预产期(40+1周)未发动需讨论催产方案」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.preparation = x.preparation.map(t => /41\s*周/.test(t) ? '超过预产期(40+1周)未发动需讨论催产方案' : t);
});
badCase('cs_013 写回「超过41周需住院处理」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.preparation = x.preparation.map(t => /满\s*41\s*周/.test(t) ? '超过41周需住院处理' : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.preparation = x.preparation.map(t => /满\s*41\s*周/.test(t) ? '超过41周需住院处理' : t);
  ok('反例·cs_013 写回「超过41周」⇒ audit 点名「把时点推到 41 周之后」',
    audit(copy).some(s => /cs_013 preparation\[\d+\] 写「超过41周」把时点推到 41 周之后/.test(s)),
    '未点名 cs_013「超过41周」');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.preparation = x.preparation.map(t => /41\s*周/.test(t) ? '超过预产期(40+1周)未发动需讨论催产方案' : t);
  ok('反例·cs_011 写回「40+1周催产」⇒ audit 点名「引产/催产时点早于 41 周」',
    audit(copy).some(s => /cs_011 preparation\[\d+\] 写「40\+1周」的引产\/催产时点早于 41 周/.test(s)),
    '未点名 cs_011 引产时点');
}
badCase('cs_003 写回「高龄孕妇(≥35岁)建议直接选择无创DNA-PLUS或羊水穿刺」', (d) => {
  const x = d.find(v => v.id === 'cs_003');
  if (x) x.preparation = x.preparation.map(t => /高龄/.test(t) ? '高龄孕妇(≥35岁)建议直接选择无创DNA-PLUS或羊水穿刺' : t);
});
badCase('cs_003 子项名写回「无创DNA-PLUS(≥35岁首选)」', (d) => {
  const x = d.find(v => v.id === 'cs_003');
  if (x) x.items = x.items.map(it => it.name === '无创DNA-PLUS(扩展性筛查)' ? Object.assign({}, it, { name: '无创DNA-PLUS(≥35岁首选)' }) : it);
});
badCase('cs_003 description 写回「≥35岁或唐筛高风险者选无创DNA或羊穿」', (d) => {
  const x = d.find(v => v.id === 'cs_003');
  if (x) x.description = '评估21三体、18三体、开放性神经管缺陷风险。≥35岁或唐筛高风险者选无创DNA或羊穿';
});
badCase('cs_003 删掉「NIPT 属筛查、不能替代诊断」说明', (d) => {
  const x = d.find(v => v.id === 'cs_003');
  if (x) {
    x.description = '评估21三体、18三体、开放性神经管缺陷风险。预产期年龄≥35岁建议产前诊断（羊水穿刺）';
    x.preparation = x.preparation.map(t => /高龄/.test(t) ? '高龄孕妇(预产期年龄≥35岁)建议首选羊水穿刺等产前诊断；拒绝或不宜穿刺时，知情选择后可考虑无创DNA' : t);
  }
});
badCase('cs_003 提到高龄但删掉产前诊断建议', (d) => {
  const x = d.find(v => v.id === 'cs_003');
  if (x) x.preparation = x.preparation.map(t => /高龄/.test(t) ? '高龄孕妇(≥35岁)可考虑无创DNA（NIPT 属筛查，不能替代诊断）' : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_003');
  if (x) x.preparation = x.preparation.map(t => /高龄/.test(t) ? '高龄孕妇(≥35岁)建议直接选择无创DNA-PLUS或羊水穿刺' : t);
  ok('反例·cs_003 写回「建议直接选择无创DNA-PLUS或羊水穿刺」⇒ audit 点名「把无创写成高龄(≥35岁)首选/并列选项」',
    audit(copy).some(s => /cs_003 preparation\[\d+\] 把无创写成高龄\(≥35岁\)首选\/并列选项/.test(s)),
    '未点名 cs_003 把无创写成高龄首选');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_003');
  if (x) x.items = x.items.map(it => it.name === '无创DNA-PLUS(扩展性筛查)' ? Object.assign({}, it, { name: '无创DNA-PLUS(≥35岁首选)' }) : it);
  ok('反例·cs_003 子项名写回「无创DNA-PLUS(≥35岁首选)」⇒ audit 点名「把无创筛查写成首选」',
    audit(copy).some(s => /cs_003 items\[\d+\] 写「无创DNA-PLUS\(≥35岁首选\)」把无创筛查写成首选/.test(s)),
    '未点名 cs_003 子项名');
}
badCase('cs_006 写回「每周增重不超过0.5kg为宜」一把尺子', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /每周(?:体重)?(?:增重|增长)|增重速率/.test(t) ? '记录近期体重变化（每周增重不超过0.5kg为宜）' : t);
});
badCase('cs_006 增重参考删掉「单胎」限定', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /单胎/.test(t) ? t.replace(/单胎[，,]?/g, '') : t);
});
badCase('cs_006 增重参考删掉肥胖档（BMI≥28.0）', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /肥胖/.test(t) ? t.replace(/、?肥胖\(BMI≥28\.0\)\s*0\.15\s*[~～]\s*0\.30\s*kg/, '') : t);
});
badCase('cs_006 把增重参考删成只剩「记录近期体重变化」', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /每周(?:体重)?(?:增重|增长)|增重速率/.test(t) ? '记录近期体重变化' : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /每周(?:体重)?(?:增重|增长)|增重速率/.test(t) ? '记录近期体重变化（每周增重不超过0.5kg为宜）' : t);
  const errs = audit(copy);
  ok('反例·cs_006 写回「每周增重不超过0.5kg」⇒ audit 点名「一把尺子套所有孕妇」+ 缺 WS/T 801—2022 分档',
    errs.some(s => /cs_006 preparation\[\d+\] 用「每周增重不超过0\.5kg」一把尺子套所有孕妇/.test(s))
    && errs.some(s => /cs_006 孕中晚期每周增重参考缺少 WS\/T 801—2022 分档/.test(s)),
    '未点名 cs_006 一把尺子');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /单胎/.test(t) ? t.replace(/单胎[，,]?/g, '') : t);
  ok('反例·cs_006 删掉「单胎」⇒ audit 点名「只适用于单胎自然妊娠」',
    audit(copy).some(s => /cs_006 孕中晚期每周增重参考未注明「单胎」/.test(s)),
    '未点名单胎限定');
}
badCase('cs_014 周窗标签写回「41周(过期妊娠)」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.week_range = '41周(过期妊娠)';
});
badCase('cs_014 preparation 写回「过期妊娠风险略增」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.preparation = x.preparation.map(t => /延期妊娠/.test(t) ? '做好心理准备，过期妊娠风险略增' : t);
});
badCase('cs_014 description 自称「过期妊娠」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.description = '已进入过期妊娠阶段，住院评估胎儿状况与宫颈条件，决定催产方式';
});
badCase('cs_011（38 周）提前写「延期妊娠」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.description = '继续每周产检，已进入延期妊娠阶段，评估宫颈条件和临产征兆';
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.week_range = '41周(过期妊娠)';
  ok('反例·cs_014 写回「41周(过期妊娠)」⇒ audit 点名「把 41 周标成过期妊娠」',
    audit(copy).some(s => /cs_014 week_range 写「41周\(过期妊娠\)」把 41 周标成过期妊娠/.test(s)),
    '未点名 cs_014 week_range 过期妊娠');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.preparation = x.preparation.map(t => /延期妊娠/.test(t) ? '做好心理准备，过期妊娠风险略增' : t);
  ok('反例·cs_014 preparation 写回「过期妊娠风险略增」⇒ audit 点名「把本条（≤41 周）称作过期妊娠」',
    audit(copy).some(s => /cs_014 preparation\[\d+\] 写「过期妊娠」把本条（≤41 周）称作过期妊娠/.test(s)),
    '未点名 cs_014 preparation 过期妊娠');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.description = '继续每周产检，已进入延期妊娠阶段，评估宫颈条件和临产征兆';
  ok('反例·cs_011 提前写「延期妊娠」⇒ audit 点名「周窗起点 38 周早于 41 周」',
    audit(copy).some(s => /cs_011 description 写「延期妊娠」但本条周窗起点 38 周早于 41 周/.test(s)),
    '未点名 cs_011 延期妊娠起点');
}
badCase('cs_001 尿常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_001 甲状腺功能标回「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.map(it => /甲状腺功能/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_001 丙肝抗体标回「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.map(it => /丙肝/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_001 乙肝 / 丙肝合回一条「乙肝五项+丙肝抗体」必检', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.filter(it => !/乙肝五项|丙肝/.test(it.name)).concat([{ name: '乙肝五项+丙肝抗体', required: true }]);
});
badCase('cs_001 删掉「地中海贫血筛查」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.filter(it => !/地中海贫血/.test(it.name));
});
badCase('cs_001 心电图标成「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.map(it => /心电图/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_001 删掉「经阴道B超确认宫内妊娠」', (d) => {
  const x = d.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.filter(it => !/B超/.test(it.name));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false })
    : (/甲状腺功能/.test(it.name) ? Object.assign({}, it, { required: true }) : it));
  const errs = audit(copy);
  ok('反例·cs_001 尿常规标回推荐 + 甲功标回必检 ⇒ audit 点名两条',
    errs.some(s => /cs_001 首次产检的「尿常规」标成推荐/.test(s))
    && errs.some(s => /cs_001 首次产检的「甲状腺功能\(TSH\/FT3\/FT4\/TPOAb\)」标成必检/.test(s)),
    '未点名 cs_001 尿常规 / 甲功分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.filter(it => !/乙肝五项|丙肝/.test(it.name)).concat([{ name: '乙肝五项+丙肝抗体', required: true }]);
  ok('反例·cs_001 乙肝丙肝合回一条必检 ⇒ audit 点名「丙型肝炎 HCV 筛查属备查项目」',
    audit(copy).some(s => /cs_001 首次产检的「乙肝五项\+丙肝抗体」标成必检（指南首次产检丙型肝炎 HCV 筛查属备查项目/.test(s)),
    '未点名 cs_001 丙肝备查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_001');
  if (x) x.items = x.items.filter(it => !/地中海贫血/.test(it.name));
  ok('反例·cs_001 删掉地中海贫血筛查 ⇒ audit 点名「缺少「地中海贫血筛查」」',
    audit(copy).some(s => /cs_001 首次产检缺少「地中海贫血筛查」/.test(s)),
    '未点名 cs_001 缺地贫筛查');
}
badCase('cs_002 NT 超声标回「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.items = x.items.map(it => /NT.*超声|颈项透明层/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_002 早期唐筛标回「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.items = x.items.map(it => /早期唐氏|PAPP-A/i.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_002 删掉常规保健的「胎心听诊」', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.items = x.items.filter(it => !/胎心听诊|胎心率/.test(it.name));
});
badCase('cs_002 删掉常规保健的「血压体重测量」', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.items = x.items.filter(it => !/血压.{0,2}体重/.test(it.name));
});
badCase('cs_002 preparation 早期唐筛删掉「空腹」', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.preparation = x.preparation.map(t => /唐筛|唐氏/.test(t) ? '早期唐筛抽血，以超声核定孕周，并记录抽血当天的体重' : t);
});
badCase('cs_002 preparation 早期唐筛写回旧版（缺孕周、体重）', (d) => {
  const x = d.find(v => v.id === 'cs_002');
  if (x) x.preparation = x.preparation.map(t => /唐筛|唐氏/.test(t) ? '早期唐筛血清学部分需空腹抽血' : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_002');
  if (x) x.items = x.items.map(it => (/NT.*超声|颈项透明层/.test(it.name) || /早期唐氏|PAPP-A/i.test(it.name)) ? Object.assign({}, it, { required: true }) : it);
  const errs = audit(copy);
  ok('反例·cs_002 NT + 早期唐筛标回必检 ⇒ audit 点名两条',
    errs.some(s => /cs_002 的「NT超声测量\(颈项透明层厚度\)」标成必检/.test(s))
    && errs.some(s => /cs_002 的「早期唐氏筛查\(血清学PAPP-A\+游离β-HCG\)」标成必检/.test(s)),
    '未点名 cs_002 NT / 早唐分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_002');
  if (x) {
    x.items = [
      { name: 'NT超声测量(颈项透明层厚度)', required: true },
      { name: '早期唐氏筛查(血清学PAPP-A+游离β-HCG)', required: true },
      { name: '血常规', required: false },
      { name: '尿常规', required: false },
      { name: '子痫前期联合筛查(可选)', required: false }
    ];
    x.preparation = ['NT超声无需空腹无需憋尿', '早期唐筛血清学部分需空腹抽血', '⚠️ 必须在14周前完成，过期颈项透明层消失无法检测', '建议提前预约，NT有时间窗限制'];
  }
  const e2 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_002（NT / 早期唐筛标成必检、缺血压体重测量与胎心听诊、早期唐筛提示缺孕周 / 体重，证明修的是真问题）',
    e2.some(s => /cs_002 的「NT超声测量\(颈项透明层厚度\)」标成必检/.test(s))
    && e2.some(s => /cs_002 的「早期唐氏筛查\(血清学PAPP-A\+游离β-HCG\)」标成必检/.test(s))
    && e2.some(s => /cs_002 缺少必检的「血压体重测量」/.test(s))
    && e2.some(s => /cs_002 缺少必检的「胎心听诊」/.test(s))
    && e2.some(s => /cs_002 preparation 早期唐筛提示未写「超声核定孕周」/.test(s))
    && e2.some(s => /cs_002 preparation 早期唐筛提示未写「抽血当天体重」/.test(s)),
    '未点名 cs_002 修复前形态');
}
{
  // 周窗口径哨兵：cs_002 的「抽血当天的体重」是孕早期母体血清学筛查的注意事项 —— 妊娠早期（未达 14 周）
  // 的体重增长推荐是 0~2.0kg，WS/T 801—2022 的每周增重推荐值只适用于妊娠中期和妊娠晚期（≥14 周），
  // 不得因此报「缺少按孕前 BMI 分层的孕中晚期每周增重参考」。
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const withBw = audit(copy);
  const x = copy.find(v => v.id === 'cs_002');
  const hasWt = !!x && Array.isArray(x.preparation) && x.preparation.some(t => typeof t === 'string' && /体重/.test(t));
  ok('口径·cs_002（11-13+6 周）preparation 的「体重」提示不触发孕中晚期每周增重表（WS/T 801—2022 每周增重值自 14 周起）',
    hasWt && !withBw.some(s => /cs_002 .*增重|cs_002 .*WS\/T 801/.test(s)),
    hasWt ? 'cs_002 体重提示被误判为缺孕中晚期增重参考' : 'cs_002 preparation 缺「抽血当天的体重」提示');
}
badCase('cs_004 血常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.map(it => it.name === '血常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_004 尿常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_004 把备查项宫颈长度测量标成「必检」', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.map(it => /宫颈长度/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_004 删掉备查项「经阴道超声测量宫颈长度」', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.filter(it => !/宫颈长度/.test(it.name));
});
badCase('cs_004 删掉系统超声（大排畸）', (d) => {
  const x = d.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.filter(it => !/系统超声|大排畸/.test(it.name));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.map(it => (it.name === '血常规' || it.name === '尿常规') ? Object.assign({}, it, { required: false }) : it);
  const errs = audit(copy);
  ok('反例·cs_004 血常规 + 尿常规标回推荐 ⇒ audit 点名两条',
    errs.some(s => /cs_004 第 3 次产检的「血常规」标成推荐或缺失/.test(s))
    && errs.some(s => /cs_004 第 3 次产检的「尿常规」标成推荐或缺失/.test(s)),
    '未点名 cs_004 血常规 / 尿常规分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_004');
  if (x) x.items = x.items.filter(it => !/宫颈长度/.test(it.name));
  ok('反例·cs_004 删掉宫颈长度测量 ⇒ audit 点名「缺少备查项「经阴道超声测量宫颈长度」」',
    audit(copy).some(s => /cs_004 第 3 次产检缺少备查项「经阴道超声测量宫颈长度」/.test(s)),
    '未点名 cs_004 缺备查项宫颈长度');
}
badCase('cs_007 删掉必检的 B 超（胎儿生长发育/羊水量/胎位/胎盘位置）', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_007 B 超标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.map(it => /B超/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_007 B 超名删掉「羊水量」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.map(it => /B超/.test(it.name) ? Object.assign({}, it, { name: 'B超(胎儿生长发育/胎位/胎盘位置)' }) : it);
});
badCase('cs_007 血常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.map(it => it.name === '血常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_007 尿常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_007 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_007 preparation 写回「胎心监护前适当进食」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.preparation = ['胎心监护前适当进食（避免低血糖导致胎动减少）', '胎心监护约20-40分钟，可带点零食和水', '自备胎动计数记录给医生参考'];
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_007 删掉 B 超 ⇒ audit 点名「缺少必检的超声检查」',
    audit(copy).some(s => /cs_007 第 5 次产检缺少必检的超声检查/.test(s)),
    '未点名 cs_007 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_007');
  if (x) x.items = x.items.map(it => /B超/.test(it.name) ? Object.assign({}, it, { name: 'B超(胎儿生长发育/胎位/胎盘位置)' }) : it);
  ok('反例·cs_007 B 超名删掉「羊水量」⇒ audit 点名「未写明指南 29~32 周必查要素：羊水量」',
    audit(copy).some(s => /cs_007 第 5 次产检的超声子项「B超\(胎儿生长发育\/胎位\/胎盘位置\)」未写明指南 29~32 周必查要素：羊水量/.test(s)),
    '未点名超声缺羊水量');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_007');
  if (x) x.preparation = ['胎心监护前适当进食（避免低血糖导致胎动减少）', '胎心监护约20-40分钟，可带点零食和水', '自备胎动计数记录给医生参考'];
  ok('反例·cs_007 preparation 写回「胎心监护」⇒ audit 点名「提到「胎心监护」但 items 没有胎心监护 / NST 子项」',
    audit(copy).some(s => /cs_007 preparation 提到「胎心监护」但 items 没有胎心监护 \/ NST 子项/.test(s)),
    '未点名 cs_007 胎心监护文案与子项不符');
}
badCase('cs_008 删掉备查项「胎心监护(NST)」', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胎心监护|NST/.test(it.name));
});
badCase('cs_008 把「胎心监护(NST)(高危孕妇)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_008 删掉备查项「肝功能+血清胆汁酸」', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胆汁酸/.test(it.name));
});
badCase('cs_008 把「肝功能+血清胆汁酸」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.map(it => /胆汁酸/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_008 删掉备查项「心电图复查」', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/心电图/.test(it.name));
});
badCase('cs_008 把「心电图复查(高危孕妇)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.map(it => /心电图/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_008 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_008 尿常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_008 preparation 删掉「皮肤瘙痒」提示', (d) => {
  const x = d.find(v => v.id === 'cs_008');
  if (x) x.preparation = x.preparation.filter(t => !/瘙痒/.test(t));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胎心监护|NST/.test(it.name));
  const e8 = audit(copy);
  ok('反例·cs_008 删掉 NST ⇒ audit 点名「缺少备查项「胎心监护(NST)」」+「提到「胎心监护」但 items 没有胎心监护 / NST 子项」',
    e8.some(s => /cs_008 缺少备查项「胎心监护\(NST\)」/.test(s))
    && e8.some(s => /cs_008 preparation 提到「胎心监护」但 items 没有胎心监护 \/ NST 子项/.test(s)),
    '未点名 cs_008 缺 NST');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_008 NST 标成必检 ⇒ audit 点名「胎心监护(NST)(高危孕妇)」标成必检',
    audit(copy).some(s => /cs_008 的「胎心监护\(NST\)\(高危孕妇\)」标成必检/.test(s)),
    '未点名 cs_008 NST 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胆汁酸/.test(it.name));
  ok('反例·cs_008 删掉胆汁酸 ⇒ audit 点名「缺少备查项「肝功能+血清胆汁酸」」',
    audit(copy).some(s => /cs_008 缺少备查项「肝功能\+血清胆汁酸」/.test(s)),
    '未点名 cs_008 缺胆汁酸');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/心电图/.test(it.name));
  ok('反例·cs_008 删掉心电图复查 ⇒ audit 点名「缺少备查项「心电图复查」」',
    audit(copy).some(s => /cs_008 缺少备查项「心电图复查」/.test(s)),
    '未点名 cs_008 缺心电图复查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_008 删掉胎位检查 ⇒ audit 点名「第 6 次产检缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_008 第 6 次产检缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_008 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) x.preparation = x.preparation.filter(t => !/瘙痒/.test(t));
  ok('反例·cs_008 删掉皮肤瘙痒提示 ⇒ audit 点名「preparation 缺少「皮肤瘙痒」提示」',
    audit(copy).some(s => /cs_008 preparation 缺少「皮肤瘙痒」提示/.test(s)),
    '未点名 cs_008 缺皮肤瘙痒提示');
}
badCase('cs_009 把「胎心监护(NST)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_009 删掉备查项「胎心监护(NST)」', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/胎心监护|NST/.test(it.name));
});
badCase('cs_009 把「心电图复查」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /心电图/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_009 删掉备查项「心电图复查」', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/心电图/.test(it.name));
});
badCase('cs_009 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_009 尿常规标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_009 GBS 筛查标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /GBS/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_009 preparation 删掉「皮肤瘙痒」提示', (d) => {
  const x = d.find(v => v.id === 'cs_009');
  if (x) x.preparation = x.preparation.filter(t => !/瘙痒/.test(t));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/胎心监护|NST/.test(it.name));
  const e9 = audit(copy);
  ok('反例·cs_009 删掉 NST ⇒ audit 点名「缺少备查项「胎心监护(NST)」」+「提到「胎心监护」但 items 没有胎心监护 / NST 子项」',
    e9.some(s => /cs_009 缺少备查项「胎心监护\(NST\)」/.test(s))
    && e9.some(s => /cs_009 preparation 提到「胎心监护」但 items 没有胎心监护 \/ NST 子项/.test(s)),
    '未点名 cs_009 缺 NST');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_009 NST 标成必检 ⇒ audit 点名「胎心监护(NST)(高危孕妇)」标成必检',
    audit(copy).some(s => /cs_009 的「胎心监护\(NST\)\(高危孕妇\)」标成必检/.test(s)),
    '未点名 cs_009 NST 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/心电图/.test(it.name));
  ok('反例·cs_009 删掉心电图复查 ⇒ audit 点名「缺少备查项「心电图复查」」',
    audit(copy).some(s => /cs_009 缺少备查项「心电图复查」/.test(s)),
    '未点名 cs_009 缺心电图复查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /心电图/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_009 心电图复查标成必检 ⇒ audit 点名「心电图复查(高危孕妇)」标成必检',
    audit(copy).some(s => /cs_009 的「心电图复查\(高危孕妇\)」标成必检/.test(s)),
    '未点名 cs_009 心电图分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_009 删掉胎位检查 ⇒ audit 点名「缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_009 缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_009 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => it.name === '尿常规' ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_009 尿常规标回推荐 ⇒ audit 点名「「尿常规」标成推荐或缺失」',
    audit(copy).some(s => /cs_009 的「尿常规」标成推荐或缺失/.test(s)),
    '未点名 cs_009 尿常规分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.items = x.items.map(it => /GBS/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_009 GBS 标回推荐 ⇒ audit 点名「缺少必检的 GBS 筛查」',
    audit(copy).some(s => /cs_009 缺少必检的 GBS 筛查/.test(s)),
    '未点名 cs_009 GBS 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) x.preparation = x.preparation.filter(t => !/瘙痒/.test(t));
  ok('反例·cs_009 删掉皮肤瘙痒提示 ⇒ audit 点名「preparation 缺少「皮肤瘙痒」提示」',
    audit(copy).some(s => /cs_009 preparation 缺少「皮肤瘙痒」提示/.test(s)),
    '未点名 cs_009 缺皮肤瘙痒提示');
}
badCase('cs_010 删掉必检的 B 超（胎儿大小/羊水量/胎盘成熟度/胎位）', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_010 B 超标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_010 B 超名删掉「胎盘成熟度」', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(胎儿大小/羊水量/胎位)' }) : it);
});
badCase('cs_010 把备查项「宫颈检查(Bishop评分)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_010 删掉备查项「宫颈检查(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
});
badCase('cs_010 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_010 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_010 删掉 B 超 ⇒ audit 点名「第 7 次产检缺少必检的超声检查」',
    audit(copy).some(s => /cs_010 第 7 次产检缺少必检的超声检查/.test(s)),
    '未点名 cs_010 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(胎儿大小/羊水量/胎位)' }) : it);
  ok('反例·cs_010 B 超名删掉「胎盘成熟度」⇒ audit 点名「未写明指南 37~41 周必查要素：胎盘成熟度」',
    audit(copy).some(s => /cs_010 第 7 次产检的超声子项「B超\(胎儿大小\/羊水量\/胎位\)」未写明指南 37~41 周必查要素：胎盘成熟度/.test(s)),
    '未点名超声缺胎盘成熟度');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_010 宫颈检查标成必检 ⇒ audit 点名「宫颈检查(Bishop评分)」标成必检',
    audit(copy).some(s => /cs_010 的「宫颈检查\(Bishop评分\)」标成必检/.test(s)),
    '未点名 cs_010 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
  ok('反例·cs_010 删掉宫颈检查 ⇒ audit 点名「缺少备查项「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_010 缺少备查项「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_010 缺宫颈检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_010 删掉胎位检查 ⇒ audit 点名「第 7 次产检缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_010 第 7 次产检缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_010 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_010 NST 标回推荐 ⇒ audit 点名「第 7 次产检缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_010 第 7 次产检缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_010 NST 分级');
}
badCase('cs_011 删掉必检的 B 超（胎儿大小/羊水量/胎盘成熟度/胎位）', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_011 B 超标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_011 B 超名写回「B超(羊水/胎盘/脐带)(如需要)」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水/胎盘/脐带)(如需要)' }) : it);
});
badCase('cs_011 把备查项「宫颈检查(Bishop评分)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_011 删掉备查项「宫颈检查(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
});
badCase('cs_011 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_011 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_011 删掉 B 超 ⇒ audit 点名「第 7 次产检（38 周）缺少必检的超声检查」',
    audit(copy).some(s => /cs_011 第 7 次产检（38 周）缺少必检的超声检查/.test(s)),
    '未点名 cs_011 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水/胎盘/脐带)(如需要)' }) : it);
  ok('反例·cs_011 B 超名写回「如需要」旧名 ⇒ audit 点名「未写明指南 37~41 周必查要素：胎儿大小、胎位」（旧名只写了羊水/胎盘/脐带，缺胎儿大小与胎位）',
    audit(copy).some(s => /cs_011 第 7 次产检（38 周）的超声子项「B超\(羊水\/胎盘\/脐带\)\(如需要\)」未写明指南 37~41 周必查要素：胎儿大小、胎位/.test(s)),
    '未点名 cs_011 超声缺要素');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_011 宫颈检查标成必检 ⇒ audit 点名「宫颈检查(Bishop评分)」标成必检',
    audit(copy).some(s => /cs_011 的「宫颈检查\(Bishop评分\)」标成必检/.test(s)),
    '未点名 cs_011 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
  ok('反例·cs_011 删掉宫颈检查 ⇒ audit 点名「缺少备查项「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_011 缺少备查项「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_011 缺宫颈检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_011 删掉胎位检查 ⇒ audit 点名「第 7 次产检（38 周）缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_011 第 7 次产检（38 周）缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_011 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_011 NST 标回推荐 ⇒ audit 点名「第 7 次产检（38 周）缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_011 第 7 次产检（38 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_011 NST 分级');
}
badCase('cs_012 删掉必检的 B 超（胎儿大小/羊水量/胎盘成熟度/胎位）', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_012 B 超标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_012 B 超名写回「B超(羊水和胎盘评估)」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水和胎盘评估)' }) : it);
});
badCase('cs_012 把备查项「宫颈检查(Bishop评分)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_012 删掉备查项「宫颈检查(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
});
badCase('cs_012 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_012 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_012 删掉 B 超 ⇒ audit 点名「第 7 次产检（39 周）缺少必检的超声检查」',
    audit(copy).some(s => /cs_012 第 7 次产检（39 周）缺少必检的超声检查/.test(s)),
    '未点名 cs_012 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水和胎盘评估)' }) : it);
  ok('反例·cs_012 B 超名写回「B超(羊水和胎盘评估)」⇒ audit 点名「未写明指南 37~41 周必查要素：胎儿大小、胎位」（旧名只写了羊水和胎盘评估，缺胎儿大小与胎位）',
    audit(copy).some(s => /cs_012 第 7 次产检（39 周）的超声子项「B超\(羊水和胎盘评估\)」未写明指南 37~41 周必查要素：胎儿大小、胎位/.test(s)),
    '未点名 cs_012 超声缺要素');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_012 宫颈检查标成必检 ⇒ audit 点名「宫颈检查(Bishop评分)」标成必检',
    audit(copy).some(s => /cs_012 的「宫颈检查\(Bishop评分\)」标成必检/.test(s)),
    '未点名 cs_012 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
  ok('反例·cs_012 删掉宫颈检查 ⇒ audit 点名「缺少备查项「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_012 缺少备查项「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_012 缺宫颈检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_012 删掉胎位检查 ⇒ audit 点名「第 7 次产检（39 周）缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_012 第 7 次产检（39 周）缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_012 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_012 NST 标回推荐 ⇒ audit 点名「第 7 次产检（39 周）缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_012 第 7 次产检（39 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_012 NST 分级');
}
badCase('cs_013 删掉必检的 B 超（胎儿大小/羊水量/胎盘成熟度/胎位）', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_013 B 超标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_013 B 超名写回「B超(羊水量/胎盘钙化程度)」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水量/胎盘钙化程度)' }) : it);
});
badCase('cs_013 把备查项「宫颈检查(Bishop评分)」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_013 删掉备查项「宫颈检查(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
});
badCase('cs_013 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_013 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_013 删掉 B 超 ⇒ audit 点名「第 7 次产检（40 周）缺少必检的超声检查」',
    audit(copy).some(s => /cs_013 第 7 次产检（40 周）缺少必检的超声检查/.test(s)),
    '未点名 cs_013 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水量/胎盘钙化程度)' }) : it);
  ok('反例·cs_013 B 超名写回「B超(羊水量/胎盘钙化程度)」⇒ audit 点名「未写明指南 37~41 周必查要素：胎儿大小、胎位」（旧名只写了羊水量和胎盘钙化程度，缺胎儿大小与胎位）',
    audit(copy).some(s => /cs_013 第 7 次产检（40 周）的超声子项「B超\(羊水量\/胎盘钙化程度\)」未写明指南 37~41 周必查要素：胎儿大小、胎位/.test(s)),
    '未点名 cs_013 超声缺要素');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_013 宫颈检查标成必检 ⇒ audit 点名「宫颈检查(Bishop评分)」标成必检',
    audit(copy).some(s => /cs_013 的「宫颈检查\(Bishop评分\)」标成必检/.test(s)),
    '未点名 cs_013 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
  ok('反例·cs_013 删掉宫颈检查 ⇒ audit 点名「缺少备查项「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_013 缺少备查项「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_013 缺宫颈检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_013 删掉胎位检查 ⇒ audit 点名「第 7 次产检（40 周）缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_013 第 7 次产检（40 周）缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_013 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_013 NST 标回推荐 ⇒ audit 点名「第 7 次产检（40 周）缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_013 第 7 次产检（40 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_013 NST 分级');
}
badCase('cs_014 删掉必检的 B 超（胎儿大小/羊水量/胎盘成熟度/胎位）', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_014 B 超名写回「B超评估羊水量」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超评估羊水量' }) : it);
});
badCase('cs_014 把必检的「宫颈检查(Bishop评分)」标成推荐', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_014 宫颈评分名写回「宫颈成熟度评分(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { name: '宫颈成熟度评分(Bishop评分)' }) : it);
});
badCase('cs_014 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_014 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_014 description 写回「通常需住院评估…讨论引产方式」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.description = '妊娠已达41周（延期妊娠），通常需住院评估胎儿状况与宫颈条件，讨论引产方式';
});
badCase('cs_014 preparation 写回「通常需住院观察」', (d) => {
  const x = d.find(v => v.id === 'cs_014');
  if (x) x.preparation = x.preparation.map(t => /住院/.test(t) ? '通常需住院观察' : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_014 删掉 B 超 ⇒ audit 点名「第 7 次产检（41 周）缺少必检的超声检查」',
    audit(copy).some(s => /cs_014 第 7 次产检（41 周）缺少必检的超声检查/.test(s)),
    '未点名 cs_014 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超评估羊水量' }) : it);
  ok('反例·cs_014 B 超名写回「B超评估羊水量」⇒ audit 点名「未写明指南 37~41 周必查要素：胎儿大小、胎盘成熟度、胎位」（旧名只写了羊水量）',
    audit(copy).some(s => /cs_014 第 7 次产检（41 周）的超声子项「B超评估羊水量」未写明指南 37~41 周必查要素：胎儿大小、胎盘成熟度、胎位/.test(s)),
    '未点名 cs_014 超声缺要素');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_014 宫颈检查标成推荐 ⇒ audit 点名「宫颈检查(Bishop评分)」标成推荐（41 周为引产评估）',
    audit(copy).some(s => /cs_014 的「宫颈检查\(Bishop评分\)」标成推荐（41 周为引产评估/.test(s)),
    '未点名 cs_014 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { name: '宫颈成熟度评分(Bishop评分)' }) : it);
  ok('反例·cs_014 宫颈评分名写回「宫颈成熟度评分(Bishop评分)」⇒ audit 点名「缺少必检的「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_014 缺少必检的「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_014 宫颈评分旧名');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_014 删掉胎位检查 ⇒ audit 点名「第 7 次产检（41 周）缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_014 第 7 次产检（41 周）缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_014 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_014 NST 标回推荐 ⇒ audit 点名「第 7 次产检（41 周）缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_014 第 7 次产检（41 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_014 NST 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.description = '妊娠已达41周（延期妊娠），通常需住院评估胎儿状况与宫颈条件，讨论引产方式';
  const e14 = audit(copy);
  ok('反例·cs_014 description 写回「讨论引产方式」⇒ audit 点名「把 41 周引产写成可讨论 / 可不引产」+「未写明「住院并引产」」',
    e14.some(s => /cs_014 description 把 41 周引产写成可讨论 \/ 可不引产/.test(s))
    && e14.some(s => /cs_014 description 未写明「住院并引产」/.test(s)),
    '未点名 cs_014 description 讨论引产');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) x.preparation = x.preparation.map(t => /住院/.test(t) ? '通常需住院观察' : t);
  const e14 = audit(copy);
  ok('反例·cs_014 preparation 写回「通常需住院观察」⇒ audit 点名「把 41 周说成只需住院观察」+「缺少「住院并引产」提示」',
    e14.some(s => /cs_014 preparation 写「通常需住院观察」把 41 周说成只需住院观察/.test(s))
    && e14.some(s => /cs_014 preparation 缺少「住院并引产」提示/.test(s)),
    '未点名 cs_014 preparation 住院观察');
}
badCase('cs_015 删掉必检的超声检查', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
});
badCase('cs_015 超声名写回「B超(羊水量与胎盘钙化)」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水量与胎盘钙化)' }) : it);
});
badCase('cs_015 删掉必检的「宫颈检查(Bishop评分)」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
});
badCase('cs_015 把必检的「宫颈检查(Bishop评分)」标成推荐', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_015 把「OCT催产素激惹试验」标成必检', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /OCT/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
});
badCase('cs_015 删掉「OCT催产素激惹试验」备查项', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/OCT|催产素激惹/.test(it.name));
});
badCase('cs_015 删掉常规保健的「胎位检查」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
});
badCase('cs_015 胎心监护(NST) 标回「推荐」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
});
badCase('cs_015 胎心监护名写回「持续电子胎心监护」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /胎心监护|NST/.test(it.name) ? Object.assign({}, it, { name: '持续电子胎心监护' }) : it);
});
badCase('cs_015 description 写回「积极催产或剖宫产终止妊娠」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.description = '已达过期妊娠（≥42周），需严密监护，积极催产或剖宫产终止妊娠';
});
badCase('cs_015 description 写回「可继续待产观察」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.description = '妊娠已达42周（过期妊娠），可继续待产观察，必要时住院终止妊娠';
});
badCase('cs_015 preparation 写回「做好剖宫产准备」', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.preparation = ['必须住院处理', '持续电子胎心监护', '胎盘功能下降风险高，密切观察胎动', '做好剖宫产准备'];
});
badCase('cs_015 preparation 删掉宫颈成熟度（Bishop 评分）提示', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.preparation = x.preparation.filter(t => !/Bishop|宫颈成熟/.test(t));
});
badCase('cs_015 preparation 删掉胎动监测提示', (d) => {
  const x = d.find(v => v.id === 'cs_015');
  if (x) x.preparation = x.preparation.filter(t => !/胎动/.test(t));
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/B超|超声/.test(it.name));
  ok('反例·cs_015 删掉 B 超 ⇒ audit 点名「过期妊娠（42 周）缺少必检的超声检查」',
    audit(copy).some(s => /cs_015 过期妊娠（42 周）缺少必检的超声检查/.test(s)),
    '未点名 cs_015 缺超声');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /B超|超声/.test(it.name) ? Object.assign({}, it, { name: 'B超(羊水量与胎盘钙化)' }) : it);
  ok('反例·cs_015 B 超名写回「B超(羊水量与胎盘钙化)」⇒ audit 点名「未写明必查要素：胎儿大小、胎位」（旧名只写了羊水量与胎盘钙化）',
    audit(copy).some(s => /cs_015 过期妊娠（42 周）的超声子项「B超\(羊水量与胎盘钙化\)」未写明必查要素：胎儿大小、胎位/.test(s)),
    '未点名 cs_015 超声缺要素');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/宫颈|Bishop/.test(it.name));
  ok('反例·cs_015 删掉宫颈检查 ⇒ audit 点名「缺少必检的「宫颈检查(Bishop评分)」」',
    audit(copy).some(s => /cs_015 缺少必检的「宫颈检查\(Bishop评分\)」/.test(s)),
    '未点名 cs_015 缺宫颈检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /宫颈|Bishop/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_015 宫颈检查标成推荐 ⇒ audit 点名「宫颈检查(Bishop评分)」标成推荐（42 周为引产评估）',
    audit(copy).some(s => /cs_015 的「宫颈检查\(Bishop评分\)」标成推荐（42 周为引产评估/.test(s)),
    '未点名 cs_015 宫颈检查分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /OCT/.test(it.name) ? Object.assign({}, it, { required: true }) : it);
  ok('反例·cs_015 OCT 标成必检 ⇒ audit 点名「OCT催产素激惹试验」标成必检（过期妊娠胎儿监护可选 NST / OCT / BPP / 改良 BPP）',
    audit(copy).some(s => /cs_015 的「OCT催产素激惹试验」标成必检（过期妊娠胎儿监护可选 NST、OCT\/CST、胎儿生物物理评分或改良 BPP/.test(s)),
    '未点名 cs_015 OCT 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/OCT|催产素激惹/.test(it.name));
  ok('反例·cs_015 删掉 OCT ⇒ audit 点名「缺少备查项「OCT催产素激惹试验」」',
    audit(copy).some(s => /cs_015 缺少备查项「OCT催产素激惹试验」/.test(s)),
    '未点名 cs_015 缺 OCT 备查项');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.filter(it => !/胎位检查/.test(it.name));
  ok('反例·cs_015 删掉胎位检查 ⇒ audit 点名「过期妊娠（42 周）缺少必检的「胎位检查」」',
    audit(copy).some(s => /cs_015 过期妊娠（42 周）缺少必检的「胎位检查」/.test(s)),
    '未点名 cs_015 缺胎位检查');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /^胎心监护\(NST\)$/.test(it.name) ? Object.assign({}, it, { required: false }) : it);
  ok('反例·cs_015 NST 标回推荐 ⇒ audit 点名「过期妊娠（42 周）缺少必检的「胎心监护(NST)」」',
    audit(copy).some(s => /cs_015 过期妊娠（42 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_015 NST 分级');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.items = x.items.map(it => /^胎心监护\(NST\)$/.test(it.name) ? Object.assign({}, it, { name: '持续电子胎心监护' }) : it);
  ok('反例·cs_015 胎心监护名写回「持续电子胎心监护」⇒ audit 点名「缺少必检的「胎心监护(NST)」」（名称与 37~41 周不统一）',
    audit(copy).some(s => /cs_015 过期妊娠（42 周）缺少必检的「胎心监护\(NST\)」/.test(s)),
    '未点名 cs_015 胎心监护旧名');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.description = '已达过期妊娠（≥42周），需严密监护，积极催产或剖宫产终止妊娠';
  const e15 = audit(copy);
  ok('反例·cs_015 description 写回「积极催产或剖宫产终止妊娠」⇒ audit 点名「未写明「住院…终止妊娠」」+「未写明引产」',
    e15.some(s => /cs_015 description 未写明「住院…终止妊娠」/.test(s))
    && e15.some(s => /cs_015 description 未写明引产/.test(s)),
    '未点名 cs_015 description 缺住院终止妊娠 / 引产');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.description = '妊娠已达42周（过期妊娠），可继续待产观察，必要时住院终止妊娠';
  ok('反例·cs_015 description 写「可继续待产观察」⇒ audit 点名「把过期妊娠写成可继续待产 / 期待治疗」',
    audit(copy).some(s => /cs_015 description 把过期妊娠写成可继续待产 \/ 期待治疗/.test(s)),
    '未点名 cs_015 description 继续待产');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.preparation = ['必须住院处理', '持续电子胎心监护', '胎盘功能下降风险高，密切观察胎动', '做好剖宫产准备'];
  const e15 = audit(copy);
  ok('反例·cs_015 preparation 写回「做好剖宫产准备」⇒ audit 点名「把剖宫产写成过期妊娠的常规准备」+「缺少「住院…终止妊娠 / 引产」提示」',
    e15.some(s => /cs_015 preparation 写「做好剖宫产准备」把剖宫产写成过期妊娠的常规准备/.test(s))
    && e15.some(s => /cs_015 preparation 缺少「住院…终止妊娠 \/ 引产」提示/.test(s)),
    '未点名 cs_015 preparation 剖宫产准备 / 缺住院终止妊娠提示');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.preparation = x.preparation.filter(t => !/Bishop|宫颈成熟/.test(t));
  ok('反例·cs_015 preparation 删掉 Bishop 提示 ⇒ audit 点名「缺少宫颈成熟度（Bishop 评分）提示」',
    audit(copy).some(s => /cs_015 preparation 缺少宫颈成熟度（Bishop 评分）提示/.test(s)),
    '未点名 cs_015 preparation 缺 Bishop 提示');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) x.preparation = x.preparation.filter(t => !/胎动/.test(t));
  ok('反例·cs_015 preparation 删掉胎动提示 ⇒ audit 点名「缺少胎动监测提示」',
    audit(copy).some(s => /cs_015 preparation 缺少胎动监测提示/.test(s)),
    '未点名 cs_015 preparation 缺胎动提示');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_015');
  if (x) {
    x.items = [
      { name: '持续电子胎心监护', required: true },
      { name: 'B超(羊水量与胎盘钙化)', required: true },
      { name: 'OCT催产素激惹试验', required: true },
      { name: '血压体重', required: true },
      { name: '尿常规', required: true },
      { name: '凝血功能与肝肾功能复查', required: true }
    ];
    x.description = '已达过期妊娠（≥42周），需严密监护，积极催产或剖宫产终止妊娠';
    x.preparation = ['必须住院处理', '持续电子胎心监护', '胎盘功能下降风险高，密切观察胎动', '做好剖宫产准备'];
  }
  const e15 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_015（超声缺胎儿大小/胎位要素 / 缺必检的胎心监护(NST) / 缺胎位检查 / 缺宫颈检查(Bishop评分) / OCT 标成必检 / 未写住院终止妊娠与引产 / 缺 Bishop 提示 / 剖宫产准备，证明修的是真问题）',
    e15.some(s => /cs_015 过期妊娠（42 周）的超声子项「B超\(羊水量与胎盘钙化\)」未写明必查要素：胎儿大小、胎位/.test(s))
    && e15.some(s => /cs_015 过期妊娠（42 周）缺少必检的「胎心监护\(NST\)」/.test(s))
    && e15.some(s => /cs_015 过期妊娠（42 周）缺少必检的「胎位检查」/.test(s))
    && e15.some(s => /cs_015 缺少必检的「宫颈检查\(Bishop评分\)」/.test(s))
    && e15.some(s => /cs_015 的「OCT催产素激惹试验」标成必检/.test(s))
    && e15.some(s => /cs_015 description 未写明「住院…终止妊娠」/.test(s))
    && e15.some(s => /cs_015 description 未写明引产/.test(s))
    && e15.some(s => /cs_015 preparation 缺少宫颈成熟度（Bishop 评分）提示/.test(s))
    && e15.some(s => /cs_015 preparation 写「做好剖宫产准备」把剖宫产写成过期妊娠的常规准备/.test(s)),
    '未点名 cs_015 修复前形态');
}
badCase('删掉 cs_010', (d) => {
  const i = d.findIndex(v => v.id === 'cs_010');
  if (i >= 0) d.splice(i, 1);
});
badCase('week_range 与 week_start 错位', (d) => { if (d[3]) d[3].week_start = 18; });
badCase('items 为空', (d) => { if (d[0]) d[0].items = []; });
badCase('周窗从 15-20 改成 25-20（start>end 且倒序）', (d) => { if (d[2]) d[2].week_start = 25; });

// 走真实文件的红检（不改仓库文件：把坏数据写到内存副本再喂同一个 audit）
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_004');
  if (x) x.description = '详细检查胎儿各器官结构发育，排查重大畸形。最佳时间22-26周';
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_004（证明修的是真问题）',
    audit(copy).some(s => /cs_004 description 写「22-26周」/.test(s)), '未点名 cs_004');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) { x.week_range = '34-36周(孕9月)'; x.week_start = 34; x.week_end = 36; }
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_009 早于 GBS 窗口（证明修的是真问题）',
    audit(copy).some(s => /cs_009 items\[0\] 写「35-37周」但本条周窗起点 34 周早于该窗口起点 35 周/.test(s)), '未点名 cs_009 GBS 窗口');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_007');
  if (x) {
    x.items = [{ name: '血常规', required: true }, { name: '尿常规', required: true }, { name: '血压体重宫高腹围', required: true }];
    x.preparation = ['胎心监护前适当进食（避免低血糖导致胎动减少）', '胎心监护约20-40分钟，可带点零食和水', '自备胎动计数记录给医生参考'];
  }
  const e7 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_007（缺超声 / 胎位检查 / 胎心监护无对应子项，证明修的是真问题）',
    e7.some(s => /cs_007 第 5 次产检缺少必检的超声检查/.test(s))
    && e7.some(s => /cs_007 第 5 次产检缺少必检的「胎位检查」/.test(s))
    && e7.some(s => /cs_007 preparation 提到「胎心监护」但 items 没有胎心监护 \/ NST 子项/.test(s)), '未点名 cs_007 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_008');
  if (x) {
    x.items = [
      { name: 'B超(胎儿大小/羊水量/胎盘成熟度/脐血流S/D比值)', required: true },
      { name: '血常规', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '骨盆测量(外测量)', required: false }
    ];
    x.preparation = ['B超无需特殊准备', '胎心监护前适当进食活动', '关注是否有规律宫缩感或下坠感'];
  }
  const e8 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_008（缺 NST 备查项 / 缺胎位检查 / 缺胆汁酸 / 缺心电图复查 / 缺皮肤瘙痒提示，证明修的是真问题）',
    e8.some(s => /cs_008 缺少备查项「胎心监护\(NST\)」/.test(s))
    && e8.some(s => /cs_008 第 6 次产检缺少必检的「胎位检查」/.test(s))
    && e8.some(s => /cs_008 缺少备查项「肝功能\+血清胆汁酸」/.test(s))
    && e8.some(s => /cs_008 缺少备查项「心电图复查」/.test(s))
    && e8.some(s => /cs_008 preparation 缺少「皮肤瘙痒」提示/.test(s)), '未点名 cs_008 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_009');
  if (x) {
    x.items = [
      { name: 'GBS筛查(35-37周)(阴道拭子)', required: true },
      { name: '血常规+凝血功能', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '胎心监护(NST)', required: true },
      { name: 'B超评估胎儿体重及入盆情况', required: true },
      { name: '骨盆测量(内/外测量)', required: true },
      { name: '心电图(ECG)', required: true }
    ];
    x.preparation = ['心电图穿宽松衣物勿佩戴金属饰品', 'GBS采样前避免阴道冲洗或用药', '与医生讨论分娩方式意向（顺产/剖宫产/无痛分娩）', '确认待产包清单是否齐全'];
  }
  const e9 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_009（胎心监护(NST) 标成必检 / 心电图(ECG) 标成必检 / 缺胎位检查 / 缺皮肤瘙痒提示，证明修的是真问题）',
    e9.some(s => /cs_009 的「胎心监护\(NST\)」标成必检/.test(s))
    && e9.some(s => /cs_009 的「心电图\(ECG\)」标成必检/.test(s))
    && e9.some(s => /cs_009 缺少必检的「胎位检查」/.test(s))
    && e9.some(s => /cs_009 preparation 缺少「皮肤瘙痒」提示/.test(s)), '未点名 cs_009 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_010');
  if (x) {
    x.items = [
      { name: '血常规', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '胎心监护(NST)', required: true },
      { name: '宫颈检查(Bishop评分)', required: true },
      { name: '分娩征兆评估(见红/破水/规律宫缩)', required: true }
    ];
  }
  const e10 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_010（缺必查超声 / 宫颈检查(Bishop评分) 标成必检 / 缺胎位检查，证明修的是真问题）',
    e10.some(s => /cs_010 第 7 次产检缺少必检的超声检查/.test(s))
    && e10.some(s => /cs_010 的「宫颈检查\(Bishop评分\)」标成必检/.test(s))
    && e10.some(s => /cs_010 第 7 次产检缺少必检的「胎位检查」/.test(s)), '未点名 cs_010 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_011');
  if (x) {
    x.items = [
      { name: '血常规', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '胎心监护(NST)', required: true },
      { name: '宫颈评分(Bishop)', required: true },
      { name: 'B超(羊水/胎盘/脐带)(如需要)', required: false }
    ];
  }
  const e11 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_011（超声标成推荐 / 宫颈评分(Bishop) 标成必检 / 缺胎位检查，证明修的是真问题）',
    e11.some(s => /cs_011 第 7 次产检（38 周）缺少必检的超声检查/.test(s))
    && e11.some(s => /cs_011 的「宫颈评分\(Bishop\)」标成必检/.test(s))
    && e11.some(s => /cs_011 第 7 次产检（38 周）缺少必检的「胎位检查」/.test(s)), '未点名 cs_011 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) {
    x.items = [
      { name: '血常规', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '胎心监护(NST)', required: true },
      { name: '宫颈检查', required: true },
      { name: 'B超(羊水和胎盘评估)', required: false }
    ];
  }
  const e12 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_012（超声标成推荐 / 宫颈检查 标成必检 / 缺胎位检查，证明修的是真问题）',
    e12.some(s => /cs_012 第 7 次产检（39 周）缺少必检的超声检查/.test(s))
    && e12.some(s => /cs_012 的「宫颈检查」标成必检/.test(s))
    && e12.some(s => /cs_012 第 7 次产检（39 周）缺少必检的「胎位检查」/.test(s)), '未点名 cs_012 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_013');
  if (x) {
    x.items = [
      { name: '血常规', required: true },
      { name: '尿常规', required: true },
      { name: '血压体重宫高腹围', required: true },
      { name: '胎心监护(NST)', required: true },
      { name: '宫颈评分(Bishop)', required: true },
      { name: 'B超(羊水量/胎盘钙化程度)', required: true }
    ];
  }
  const e13 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_013（超声缺胎儿大小/胎盘成熟度/胎位要素 / 宫颈评分(Bishop) 标成必检 / 缺胎位检查，证明修的是真问题）',
    e13.some(s => /cs_013 第 7 次产检（40 周）的超声子项「B超\(羊水量\/胎盘钙化程度\)」未写明指南 37~41 周必查要素：胎儿大小、胎位/.test(s))
    && e13.some(s => /cs_013 的「宫颈评分\(Bishop\)」标成必检/.test(s))
    && e13.some(s => /cs_013 第 7 次产检（40 周）缺少必检的「胎位检查」/.test(s)), '未点名 cs_013 修复前形态');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_014');
  if (x) {
    x.items = [
      { name: '胎心监护(NST)', required: true },
      { name: 'B超评估羊水量', required: true },
      { name: '胎盘功能评估', required: true },
      { name: '宫颈成熟度评分(Bishop评分)', required: true },
      { name: '血压体重', required: true },
      { name: '尿常规', required: true },
      { name: '凝血功能复查', required: false }
    ];
    x.description = '妊娠已达41周（延期妊娠），通常需住院评估胎儿状况与宫颈条件，讨论引产方式';
    x.preparation = ['通常需住院观察', '了解缩宫素静滴和人工破膜的过程', '做好心理准备，延期妊娠继续待产风险会逐渐增加'];
  }
  const e14 = audit(copy);
  ok('反例·真实文件形态回到修复前 ⇒ audit 必须点名 cs_014（超声缺胎儿大小/胎盘成熟度/胎位要素 / 缺必检的宫颈检查(Bishop评分) / 缺胎位检查 / 讨论引产 / 住院观察，证明修的是真问题）',
    e14.some(s => /cs_014 第 7 次产检（41 周）的超声子项「B超评估羊水量」未写明指南 37~41 周必查要素：胎儿大小、胎盘成熟度、胎位/.test(s))
    && e14.some(s => /cs_014 缺少必检的「宫颈检查\(Bishop评分\)」/.test(s))
    && e14.some(s => /cs_014 第 7 次产检（41 周）缺少必检的「胎位检查」/.test(s))
    && e14.some(s => /cs_014 description 把 41 周引产写成可讨论 \/ 可不引产/.test(s))
    && e14.some(s => /cs_014 preparation 写「通常需住院观察」把 41 周说成只需住院观察/.test(s)),
    '未点名 cs_014 修复前形态');
}

// R-FM. 数胎动计数法反例（《胎动管理专家共识（2025）》，2026-12-22）
badCase('cs_006 写回「早中晚各1小时」旧计数法', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '⚠️ 从28周起每天自数胎动（早中晚各1小时）' : t);
});
badCase('cs_007 写回「继续每天自数胎动（早中晚各1小时），产检时把胎动计数记录带给医生参考」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '继续每天自数胎动（早中晚各1小时），产检时把胎动计数记录带给医生参考' : t);
});
badCase('cs_012 写回「每天认真数胎动（早中晚各1小时）」', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '每天认真数胎动（早中晚各1小时）' : t);
});
badCase('cs_006 数胎动写回旧下限「2 小时内≥6 次」', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '⚠️ 从28周起每天自数胎动（左侧卧位连续数2小时，2 小时内≥6 次为正常下限）' : t);
});
badCase('cs_006 数胎动删掉「左侧卧位」', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? t.replace(/左侧卧位[、，]?/g, '') : t);
});
badCase('cs_007 数胎动删掉「2 小时」', (d) => {
  const x = d.find(v => v.id === 'cs_007');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '继续每天自数胎动（左侧卧位，≥10次为满意；不足10次需进一步评估，去医院做胎心监护（NST）或超声），产检时把胎动计数记录带给医生参考' : t);
});
badCase('cs_010 数胎动删掉「≥10 次」满意线', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '每天认真数胎动（左侧卧位、专心连续数2小时；胎动明显减少或不足时，及时就医做胎心监护（NST）或超声评估）' : t);
});
badCase('cs_010 数胎动删掉「不足 10 次 / 异常」的评估去向', (d) => {
  const x = d.find(v => v.id === 'cs_010');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '每天认真数胎动（左侧卧位、专心连续数2小时，≥10次为满意）' : t);
});
badCase('cs_012 数胎动删掉「左侧卧位 + 2 小时」（只写「每天认真数胎动」空话）', (d) => {
  const x = d.find(v => v.id === 'cs_012');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '每天认真数胎动（≥10次为满意，及时就医做胎心监护（NST））' : t);
});
badCase('cs_006 删掉「从28周起」', (d) => {
  const x = d.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? t.replace('从28周起', '') : t);
});
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '⚠️ 从28周起每天自数胎动（早中晚各1小时）' : t);
  ok('反例·cs_006 写回「早中晚各1小时」⇒ audit 点名「写「早中晚各1小时」仍是旧数胎动计数法」',
    audit(copy).some(s => /cs_006 写「早中晚各1小时」仍是旧数胎动计数法/.test(s)),
    '未点名 cs_006 旧计数法');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_006');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? t.replace(/左侧卧位[、，]?/g, '') : t);
  ok('反例·cs_006 数胎动删掉「左侧卧位」⇒ audit 点名「数胎动提示未写「左侧卧位」」',
    audit(copy).some(s => /cs_006 数胎动提示未写「左侧卧位」/.test(s)),
    '未点名 cs_006 左侧卧位');
}
{
  const copy = JSON.parse(JSON.stringify(Array.isArray(real) ? real : []));
  const x = copy.find(v => v.id === 'cs_012');
  if (x) x.preparation = x.preparation.map(t => /数胎动/.test(t) ? '每天认真数胎动（早中晚各1小时）' : t);
  ok('反例·cs_012 写回「早中晚各1小时」⇒ audit 点名「写「早中晚各1小时」仍是旧数胎动计数法」',
    audit(copy).some(s => /cs_012 写「早中晚各1小时」仍是旧数胎动计数法/.test(s)),
    '未点名 cs_012 旧计数法');
}

console.log('\n==== 结果：' + pass + ' 通过 / ' + fail + ' 失败 ====');console.log('\n==== 结果：' + pass + ' 通过 / ' + fail + ' 失败 ====');
process.exitCode = fail ? 1 : 0;