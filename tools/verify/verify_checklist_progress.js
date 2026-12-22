/**
 * 待产清单：初始化 · 勾选 · 进度 · 自定义项 · 级联删除（真后端 · 端到端）
 *
 * 【为什么需要它】`/checklists/items/:id` 与 `/checklists/ensure-defaults` 在全部套件里
 * **零引用**（2026-12-09 用 `Select-String` 在 tools/verify/*.js 里查过），
 * 而这两条正是第 9 个页面（待产清单）的**全部交互**：
 *   · 初始化三套默认清单（住院 / 产房 / 坐月子）
 *   · 逐项勾选、勾选后进度条与「必带 55 项」分母同步
 *   · 自己加一条「自定义」条目、勾上、再删掉
 *   · 删掉整套清单时条目要跟着走（不能留孤儿条目污染进度分母）
 *
 * 这些路径在真机上只被手工点过，没有任何自动化护栏 —— 真机探针（probe40）能证一次，
 * 但每次改清单都要人肉点一遍九页。本套把它们固化成断言。
 *
 * ⚠️ 三条口径必须钉死：
 *   ① `ensure-defaults` **幂等**：重复调用不得重复插条目（否则分母越点越大、进度永远上不去）
 *   ② 勾选**幂等**：同一项连点两次 true，checked 只能是 1
 *   ③ 百分比是**四舍五入**，不是截断：1/55 ⇒ 2%（截断会得 1%），1/89 ⇒ 1%
 *   ④ 默认清单必带口径与官方指南一致（G 段）：准生证→生育登记、奶粉/奶瓶/吸奶器非必带、
 *      红牛/功能饮料非必带、手套与收腹带写明提示（必带 64 → 55）
 *
 * 用法：node verify_checklist_progress.js
 */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

const env = require('./_env');
const NODE_DIR = env.SERVER_DIR;
const PORT = Number(process.env.PJ_TCP_PORT_LIST || 38561);
const T = path.join(env.TMP, 'checklist-progress');
fs.rmSync(T, { recursive: true, force: true });
fs.mkdirSync(T, { recursive: true });

const serverEnv = {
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
};

function req(method, urlPath, body) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : JSON.stringify(body);
    const headers = data ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } : {};
    const r = http.request({ host: '127.0.0.1', port: PORT, path: urlPath, method, headers }, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(d); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function killTree(pid) {
  if (!pid) return;
  try { require('child_process').execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { /* 已退出 */ }
}

let pass = 0, fail = 0;
const out = [];
function check(name, cond, extra) {
  if (cond) { pass++; out.push(`  ✔ ${name}`); }
  else { fail++; out.push(`  ✘ ${name}${extra ? '  ← ' + extra : ''}`); }
}
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

(async () => {
  const SHIM = path.join(env.VERIFY_DIR, 'tcp_shim.js');
  const child = spawn(process.execPath, ['-r', SHIM, path.join(NODE_DIR, 'server.js')], {
    cwd: NODE_DIR, env: serverEnv, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  child.stdout.on('data', (d) => (srvLog += d));
  child.stderr.on('data', (d) => (srvLog += d));
  const cleanup = () => killTree(child.pid);
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(130); });

  let ready = false;
  for (let i = 0; i < 60; i++) {
    await sleep(300);
    try { const h = await req('GET', '/app/pregnancyjournal/api/health'); if (h.json && h.json.status === 'ok') { ready = true; break; } } catch (e) { /* 等 */ }
  }
  if (!ready) { console.log('服务未就绪:\n' + srvLog.slice(-1200)); cleanup(); process.exit(2); }

  const API = '/app/pregnancyjournal/api/v1';
  const p = await req('POST', API + '/pregnancies', { last_period_date: '2026-09-01' });
  const pid = p.json && p.json.data && p.json.data.id;
  check('建孕期', !!pid, JSON.stringify(p.json && p.json.message));
  if (!pid) { cleanup(); process.exit(2); }

  const listsOf = async () => {
    const r = await req('GET', `${API}/checklists?pregnancy_id=${pid}`);
    return (r.json && r.json.data) || [];
  };
  const progress = async () => {
    const r = await req('GET', `${API}/checklists/progress?pregnancy_id=${pid}`);
    return (r.json && r.json.data) || {};
  };
  const itemsOf = async (cid) => {
    const r = await req('GET', `${API}/checklists/${cid}`);
    return (r.json && r.json.data && r.json.data.items) || [];
  };

  // ========================================================================
  console.log('\n########## A. 初始化三套默认清单（幂等）##########');
  // ========================================================================
  const e1 = await req('POST', API + '/checklists/ensure-defaults', { pregnancy_id: pid });
  check('ensure-defaults 成功', e1.json && e1.json.code === 0, JSON.stringify(e1.json && e1.json.message));

  let lists = await listsOf();
  check('生成 3 套清单', lists.length === 3, `实际 ${lists.length}`);
  const types = lists.map((l) => l.type).sort().join(',');
  check('三套类型齐（住院/产房/坐月子）', types === 'confinement,delivery_room,hospital', types);

  const totalItems = lists.reduce((s, l) => s + (l.items || []).length, 0);
  const totalMand = lists.reduce((s, l) => s + (l.items || []).filter((i) => num(i.is_mandatory) === 1).length, 0);
  check('条目总数 89', totalItems === 89, `实际 ${totalItems}`);
  check('必带项 55', totalMand === 55, `实际 ${totalMand}`);

  const orderOk = lists.every((l) => {
    const so = (l.items || []).map((i) => num(i.sort_order));
    if (!so.length) return false;
    if (so[0] !== 0) return false;
    for (let i = 1; i < so.length; i++) if (so[i] !== so[i - 1] + 1) return false;
    return true;
  });
  check('每套 sort_order 从 0 连续递增（页面按它排序）', orderOk);

  // 幂等：再调一次，条目数不能变（重复插会让分母 89 → 178，进度永远上不去）
  const e2 = await req('POST', API + '/checklists/ensure-defaults', { pregnancy_id: pid });
  lists = await listsOf();
  const totalItems2 = lists.reduce((s, l) => s + (l.items || []).length, 0);
  check('第二次 ensure-defaults 不重复插条目（幂等）', e2.json && e2.json.code === 0 && totalItems2 === totalItems,
    `再调一次后条目数 ${totalItems2}（上一次 ${totalItems}）`);

  let prog = await progress();
  check('初始进度 0/89', num(prog.checked) === 0 && num(prog.total) === 89,
    JSON.stringify({ total: prog.total, checked: prog.checked }));
  check('初始必带进度 0/55', num(prog.mandatory_checked) === 0 && num(prog.mandatory_total) === 55,
    JSON.stringify({ m_total: prog.mandatory_total, m_checked: prog.mandatory_checked }));

  // ========================================================================
  console.log('\n########## B. 勾选：幂等、取消、必带分母 ##########');
  // ========================================================================
  const mandItem = lists.flatMap((l) => l.items || []).find((i) => num(i.is_mandatory) === 1);
  const freeItem = lists.flatMap((l) => l.items || []).find((i) => num(i.is_mandatory) === 0);
  check('能取到一条必带项与一条非必带项', !!mandItem && !!freeItem);

  const on1 = await req('PUT', `${API}/checklists/items/${mandItem.id}`, { is_checked: true });
  check('勾选返回 is_checked=1', on1.json && on1.json.code === 0 && num(on1.json.data.is_checked) === 1,
    JSON.stringify(on1.json && on1.json.message));

  prog = await progress();
  check('进度 checked=1', num(prog.checked) === 1, String(prog.checked));
  check('百分比 1/89 → 1%', num(prog.percentage) === 1, String(prog.percentage));
  check('必带 checked=1 且百分比 1/55 → 2%（四舍五入，不是截断）',
    num(prog.mandatory_checked) === 1 && num(prog.mandatory_percentage) === 2,
    JSON.stringify({ checked: prog.mandatory_checked, pct: prog.mandatory_percentage }));

  // 幂等：同一项再点一次 true，不能变成 2
  await req('PUT', `${API}/checklists/items/${mandItem.id}`, { is_checked: true });
  prog = await progress();
  check('重复勾同一项不重复计数（幂等）', num(prog.checked) === 1, String(prog.checked));

  // 取消勾选
  const off = await req('PUT', `${API}/checklists/items/${mandItem.id}`, { is_checked: false });
  prog = await progress();
  check('取消勾选落库', off.json && off.json.code === 0 && num(off.json.data.is_checked) === 0);
  check('取消后进度回到 0', num(prog.checked) === 0 && num(prog.percentage) === 0,
    JSON.stringify({ checked: prog.checked, pct: prog.percentage }));

  // 勾一条非必带：总数动、必带分母不动
  await req('PUT', `${API}/checklists/items/${freeItem.id}`, { is_checked: true });
  prog = await progress();
  check('勾非必带项：checked=1 但必带仍 0', num(prog.checked) === 1 && num(prog.mandatory_checked) === 0,
    JSON.stringify({ checked: prog.checked, m_checked: prog.mandatory_checked }));
  await req('PUT', `${API}/checklists/items/${freeItem.id}`, { is_checked: false });

  // ========================================================================
  console.log('\n########## C. 自定义条目：新增 → 勾选 → 删除 ##########');
  // ========================================================================
  const hostList = lists.find((l) => l.type === 'hospital');
  const beforeItems = (await itemsOf(hostList.id)).length;
  const add = await req('POST', `${API}/checklists/${hostList.id}/items`, { name: '测试自定义项', is_custom: 1 });
  const cidItem = add.json && add.json.data;
  check('新增自定义条目成功', !!(add.json && add.json.code === 0 && cidItem),
    JSON.stringify(add.json && add.json.message));
  check('is_custom=1（页面据此显示「自定义」徽标与删除按钮）', cidItem && num(cidItem.is_custom) === 1,
    JSON.stringify(cidItem && { is_custom: cidItem.is_custom }));
  const maxOrderBefore = Math.max(...(await itemsOf(hostList.id)).map((i) => num(i.sort_order)));
  check('追加到末尾（sort_order = 原有最大值）',
    cidItem && num(cidItem.sort_order) === maxOrderBefore, `sort_order=${cidItem && cidItem.sort_order} / max=${maxOrderBefore}`);
  const afterItems = (await itemsOf(hostList.id)).length;
  check('条目数 +1', afterItems === beforeItems + 1, `${beforeItems} → ${afterItems}`);

  await req('PUT', `${API}/checklists/items/${cidItem.id}`, { is_checked: true });
  prog = await progress();
  check('自定义项勾选也计入进度（total 变 90）', num(prog.total) === 90 && num(prog.checked) === 1,
    JSON.stringify({ total: prog.total, checked: prog.checked }));

  const del = await req('DELETE', `${API}/checklists/items/${cidItem.id}`);
  check('删除自定义条目成功', del.json && del.json.code === 0, JSON.stringify(del.json && del.json.message));
  prog = await progress();
  check('删除后分母回落 89、勾选数不再算它', num(prog.total) === 89 && num(prog.checked) === 0,
    JSON.stringify({ total: prog.total, checked: prog.checked }));

  // ========================================================================
  console.log('\n########## D. 错误路径（不能 500，要给可读消息）##########');
  // ========================================================================
  const bad1 = await req('PUT', `${API}/checklists/items/${'0'.repeat(8)}-0000-0000-0000-${'0'.repeat(12)}`, { is_checked: true });
  check('勾选不存在的条目 → code 1001 条目不存在',
    bad1.status === 200 && bad1.json && bad1.json.code === 1001 && /条目不存在/.test(bad1.json.message || ''),
    JSON.stringify(bad1.json && bad1.json.message));

  const bad2 = await req('PUT', `${API}/checklists/items/${mandItem.id}`, {});
  check('不传任何字段 → 1001 没有需要更新的字段',
    bad2.json && bad2.json.code === 1001 && /没有需要更新的字段/.test(bad2.json.message || ''),
    JSON.stringify(bad2.json && bad2.json.message));

  const bad3 = await req('POST', `${API}/checklists/${hostList.id}/items`, { description: '没名字' });
  check('新增条目不传 name → 1001 name 为必填项',
    bad3.json && bad3.json.code === 1001 && /name/.test(bad3.json.message || ''),
    JSON.stringify(bad3.json && bad3.json.message));

  const bad4 = await req('POST', `${API}/checklists/not-a-real-id/items`, { name: 'x' });
  check('往不存在的清单加条目 → 1001 清单不存在',
    bad4.json && bad4.json.code === 1001 && /清单不存在/.test(bad4.json.message || ''),
    JSON.stringify(bad4.json && bad4.json.message));

  // ========================================================================
  console.log('\n########## E. 级联：删清单不能留孤儿条目 ##########');
  // ========================================================================
  const itemsBeforeDelete = (await itemsOf(hostList.id)).length;
  // 先在该套清单里留一条**具名**条目，删完整套后再直接改它 —— 条目若没被级联删掉，
  // 这条 PUT 会成功（孤儿行仍在库里、还能写），是本套唯一能"看见"孤儿行的探针。
  const orphan = await req('POST', `${API}/checklists/${hostList.id}/items`, { name: '级联探针', is_custom: 1 });
  const orphanId = orphan.json && orphan.json.data && orphan.json.data.id;
  check('放下级联探针条目', !!orphanId, JSON.stringify(orphan.json && orphan.json.message));
  const delList = await req('DELETE', `${API}/checklists/${hostList.id}`);
  check('删除整套清单成功', delList.json && delList.json.code === 0, JSON.stringify(delList.json && delList.json.message));
  const gone = await req('GET', `${API}/checklists/${hostList.id}`);
  check('删后单取该清单 → 1001 清单不存在',
    gone.status === 200 && gone.json && gone.json.code === 1001, JSON.stringify(gone.json && gone.json.message));
  const orphanPut = await req('PUT', `${API}/checklists/items/${orphanId}`, { is_checked: true });
  check('删清单后条目被级联删除（PUT 探针 → 条目不存在，不是成功）',
    orphanPut.json && orphanPut.json.code === 1001 && /条目不存在/.test(orphanPut.json.message || ''),
    JSON.stringify(orphanPut.json && orphanPut.json.message));
  prog = await progress();
  // 分母 = 90（89 默认 + 1 条级联探针）- 被删整套的条目数（删前计数 + 那条探针）
  const deletedCount = itemsBeforeDelete + 1;
  check('进度分母扣掉整套', num(prog.total) === 90 - deletedCount,
    `total=${prog.total}, 被删 ${deletedCount} 条`);
  check('剩余 2 套', (await listsOf()).length === 2);

  // ========================================================================
  console.log('\n########## E2. 前端：加载失败不能显示成「清单是空的」 ##########');
  // ========================================================================
  // 2026-12-11 P2-14：loadChecklists 只有 finally、没有 catch —— 从 onMounted/watch 调起时
  // 异常没人接（unhandled rejection），页面同时显示空清单：用户以为准备项被清掉了。
  {
    const viewSrc = fs.readFileSync(path.join(env.REPO, 'frontend/src/views/ChecklistView.vue'), 'utf-8');
    check('清单页有加载失败状态（loadError）', /const loadError = ref\(''\)/.test(viewSrc));
    check('取数有 catch（不再只有 finally）',
      /catch \(e: any\) \{[\s\S]{0,200}loadError\.value = /.test(viewSrc));
    check('后端拒绝（code!==0）也算失败', /else \{\s*\n\s*loadError\.value = res\.message/.test(viewSrc));
    check('失败在页面上有提示 + 重试', /v-if="loadError"/.test(viewSrc) && /@click="loadChecklists">重试</.test(viewSrc));
    check('重试按钮具名导入 NButton（本项目没有全局注册 naive-ui）',
      /import \{[^}]*NButton[^}]*\} from 'naive-ui'/.test(viewSrc));
  }

// ========================================================================
  console.log('\n########## E3. 清单页交互/文案/缺陷修复（P3-104）##########');
  // ========================================================================
  // 2026-12-23 打磨轮：ChecklistView.vue 25 个打磨点（交互 15 + 文案/图标/无障碍 6 + 死代码/状态 4）。
  // 全是前端源码静态断言；Red Check 对修前文件应大面积转红。
  {
    const viewRaw = fs.readFileSync(path.join(env.REPO, 'frontend/src/views/ChecklistView.vue'), 'utf-8');
    const src = viewRaw.replace(/\r\n/g, '\n');
    const iconSrc = fs.readFileSync(path.join(env.REPO, 'frontend/src/components/common/AppIcon.vue'), 'utf-8');

    // --- A. 新分类输入流 ---
    check('新分类哨兵裸值 __new__（不再把 👩 妈妈 塞进 value）',
      /<option value="__new__">新分类<\/option>/.test(src) && !/__new__:👩 妈妈/.test(src));
    check('新分类模式下输入框由 newItemCats !== "__new__" 决定（打字不切回下拉框）',
      /v-if="newItemCats\[cl\.id\] !== '__new__'"/.test(src) &&
      /@input="\(e: any\) => \{ newItemCustomCat\[cl\.id\] = e\.target\.value \}"/.test(src) &&
      !/__custom__:/.test(src));
    check('addCustomItem 取用户输入的新分类名（不拼前缀）；空名提示且不提交',
      /if \(cat === '__new__'\) \{\s*\n\s*cat = \(newItemCustomCat\[cl\.id\] \|\| ''\)\.trim\(\)\s*\n\s*if \(!cat\) \{ message\.warning\('请填写新分类名'\); return \}/.test(src));
    check('新分类模式可退回下拉选择（cancelNewCategory 按钮）',
      /@click="cancelNewCategory\(cl\)">返回选分类<\/button>/.test(src) &&
      /function cancelNewCategory\(cl: any\) \{\s*\n\s*newItemCats\[cl\.id\] = ''\s*\n\s*newItemCustomCat\[cl\.id\] = ''\s*\n\}/.test(src));

    // --- B. 添加栏激活/聚焦 / 防重复提交 ---
    check('focus 不再走 toggle（activateAddItem 只激活，不再把 activeAddChecklistId 清空）',
      /@focus="activateAddItem\(cl\)"/.test(src) &&
      /function activateAddItem\(cl: any\) \{\s*\n\s*activeAddChecklistId\.value = cl\.id/.test(src) &&
      !/function showAddItemFor/.test(src) &&
      !/if \(activeAddChecklistId\.value === cl\.id\)/.test(src));
    check('「+ 添加物品」走 focusAddItem（再次点击不收起、不清输入）',
      /<button class="quick-add-btn" @click\.stop="focusAddItem\(cl\)" @keydown\.stop/.test(src) &&
      /function focusAddItem\(cl: any\) \{\s*\n\s*activateAddItem\(cl\)/.test(src));
    check('添加条目有在途保护（addingCustom）：双击/连按回车不重复插入',
      /if \(!name \|\| addingCustom\[cl\.id\]\) return/.test(src) &&
      /addingCustom\[cl\.id\] = true/.test(src) &&
      /finally \{ addingCustom\[cl\.id\] = false \}/.test(src) &&
      /:disabled="!newItemNames\[cl\.id\]\?\.trim\(\) \|\| !!addingCustom\[cl\.id\]"/.test(src));

    // --- C. 搜索 / 筛选 / 空态 ---
    check('搜索词按 trim 后小写匹配（首尾空格不再搜不到）',
      /const query = f\.search\.trim\(\)\.toLowerCase\(\)/.test(src));
    check('筛选/搜索后组头计数与百分比按命中结果重算（visibleGroups）',
      /function visibleGroups\(checklistId: string\): Record<string, ItemGroup>/.test(src) &&
      /v-for="\(group, catName\) in visibleGroups\(cl\.id\)"/.test(src) &&
      /v-for="item in group\.items"/.test(src) &&
      !/v-for="item in filterItems\(group\.items, cl\.id\)"/.test(src));
    check('筛选无命中时显示「没有符合条件的条目」（不再只剩一排组头）',
      /\{\{ hasActiveFilter\(cl\.id\) \? '没有符合条件的条目' : '暂无条目' \}\}/.test(src));
    check('加载失败时不再同时显示「暂无清单数据」空态',
      /v-else-if="checklists\.length === 0 && !loadError"/.test(src));

    // --- D. 加载 / 切换档案 / 展开态 ---
    check('ensureDefaults code!==0 不再被吞（1004 文案留给空列表时展示）',
      /let initError = ''/.test(src) &&
      /if \(ensureRes && ensureRes\.code !== 0\) \{\s*\n\s*initError = ensureRes\.message \|\| '清单初始化失败'/.test(src) &&
      /if \(initError && checklists\.value\.length === 0\) loadError\.value = initError/.test(src));
    check('ensureDefaults 网络异常不阻断 list 只读加载',
      /\} catch \(e\) \{\s*\n\s*console\.warn\('\[Checklist\] ensureDefaults failed:', e\)\s*\n\s*\}\s*\n\s*const res: any = await checklistApi\.list/.test(src));
    check('切换/清空孕期档案时重置清单页状态（watch 处理 pid 变空）',
      /if \(pid === oldPid\) return\s*\n\s*resetChecklistState\(\)\s*\n\s*if \(pid\) loadChecklists\(\)/.test(src) &&
      /function resetChecklistState\(\) \{\s*\n\s*checklists\.value = \[\]\s*\n\s*expandedLists\.value = new Set\(\)\s*\n\s*expandedGroups\.value = \{\}/.test(src) &&
      /for \(const k of Object\.keys\(perChecklistFilter\)\) delete perChecklistFilter\[k\]/.test(src) &&
      /activeAddChecklistId\.value = null\s*\n\s*loadError\.value = ''\s*\n\s*loading\.value = false\s*\n\}/.test(src));
    check('展开态只在首次见到清单/分组时初始化（syncExpandedState + knownGroups）',
      /function syncExpandedState\(\) \{/.test(src) &&
      /if \(!initializedLists\.has\(cl\.id\)\) \{/.test(src) &&
      /if \(!knownGroups\[cl\.id\]\.has\(catName\)\) \{/.test(src) &&
      /syncExpandedState\(\)\s*\n\s*if \(initError/.test(src) &&
      !/for \(const cl of checklists\.value\) \{\s*\n\s*expandedLists\.value\.add\(cl\.id\)/.test(src));

    // --- E. 勾选 / 刷新 / 删除 ---
    check('勾选条目乐观更新 + 在途忽略 + 失败回滚（itemBusy）',
      /if \(itemBusy\[item\.id\]\) return\s*\n\s*itemBusy\[item\.id\] = true\s*\n\s*const prev = item\.is_checked === 1 \? 1 : 0\s*\n\s*const next = prev === 1 \? 0 : 1\s*\n\s*item\.is_checked = next/.test(src) &&
      /item\.is_checked = prev\s*\n\s*message\.error\('更新失败，已恢复原状态'\)\s*\n\s*\} finally \{\s*\n\s*itemBusy\[item\.id\] = false/.test(src));
    check('刷新默认清单走二次确认（useDialog.warning，说明会重置勾选/保留自定义）',
      /import \{[^}]*useDialog[^}]*\} from 'naive-ui'/.test(src) &&
      /const dialog = useDialog\(\)/.test(src) &&
      /function confirmRefreshDefaults\(\) \{[\s\S]{0,420}dialog\.warning\(\{[\s\S]{0,260}title: '刷新默认清单？'[\s\S]{0,360}onPositiveClick: \(\) => \{ refreshAllDefaults\(\) \}/.test(src) &&
      /@click="confirmRefreshDefaults"/.test(src));
    check('刷新按钮空清单时不显示；文案写明重置勾选/保留自定义（去掉旧「含必备标签」）',
      /<div class="refresh-section" v-if="checklists\.length > 0">/.test(src) &&
      /刷新默认清单（重置默认条目勾选，保留自定义物品）/.test(src) &&
      !/刷新默认清单（含必备标签）/.test(src));
    check('刷新中途失败计数并重新 loadChecklists（界面不能停在旧数据）',
      /let failed = 0/.test(src) &&
      /if \(r && r\.code !== 0\) failed\+\+/.test(src) &&
      /finally \{\s*\n\s*refreshing\.value = false[\s\S]{0,160}await loadChecklists\(\)[\s\S]{0,160}if \(failed > 0\) message\.error\(`有 \$\{failed\} 套清单刷新失败，已重新加载当前数据`\)/.test(src));
    check('删除自定义物品先二次确认（trash 图标 + confirmDeleteItem）',
      /@click\.prevent="confirmDeleteItem\(item\)"/.test(src) &&
      /<AppIcon name="trash" :size="13" \/>/.test(src) &&
      /function confirmDeleteItem\(item: any\) \{[\s\S]{0,300}title: '删除这个自定义物品？'[\s\S]{0,200}onPositiveClick: \(\) => \{ deleteItem\(item\) \}/.test(src));

    // --- F. 文案 / 图标 / 无障碍 / 死代码 ---
    check('未分类分组显示「未分类」而不是内部占位符 _none_',
      /\{\{ catName === '_none_' \? '未分类' : catName \}\}/.test(src));
    check('三张清单说明文案规范（分娩/待产及住院/产褥期，去掉「及」病句与旧词）',
      /delivery_room: '分娩时产房用品'/.test(src) &&
      /hospital: '待产及住院期间用品'/.test(src) &&
      /confinement: '产褥期（坐月子）用品'/.test(src) &&
      !/生产时产房用品/.test(src) && !/待产用品、及生产完住院用品/.test(src) && !/坐月子用品'/.test(src));
    check('卡片图标改用 AppIcon 线性图标（bed/hospital/baby/clipboard），getChecklistIcon 不再返回 emoji',
      /function getChecklistIcon\(type: string\): string \{[\s\S]{0,420}delivery_room: 'bed',[\s\S]{0,120}hospital: 'hospital',[\s\S]{0,120}confinement: 'baby',[\s\S]{0,160}return map\[type\] \|\| 'clipboard'/.test(src) &&
      /<span class="card-icon"><AppIcon :name="getChecklistIcon\(cl\.type\)" :size="18" \/><\/span>/.test(src) &&
      !/🛏️|🏥|🤱/.test(src));
    check('AppIcon 字典新增 bed / hospital / baby 三枚线性图标',
      /bed: \[\s*\n\s*'M3 20V9',\s*\n\s*'M3 14h18v6',\s*\n\s*'M21 14v-2a2 2 0 0 0-2-2h-8v4',/.test(iconSrc) &&
      /hospital: \[\s*\n\s*'M5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16',/.test(iconSrc) &&
      /baby: \[\s*\n\s*'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',/.test(iconSrc));
    check('卡片头/分组头可键盘操作（role=button + tabindex + Enter/Space + aria-expanded）',
      /class="card-header"\s*\n\s*role="button"\s*\n\s*tabindex="0"\s*\n\s*:aria-expanded="expandedLists\.has\(cl\.id\)"/.test(src) &&
      /@keydown\.enter\.prevent="toggleExpand\(cl\.id\)"/.test(src) &&
      /@keydown\.space\.prevent="toggleExpand\(cl\.id\)"/.test(src) &&
      /class="group-header"\s*\n\s*role="button"\s*\n\s*tabindex="0"/.test(src) &&
      /@keydown\.enter\.prevent="toggleGroup\(cl\.id, catName\)"/.test(src));
    check('死代码清理：searchQuery / filterStatus / 模板 ref=addInputRefs 已删',
      !/const searchQuery = ref/.test(src) && !/const filterStatus = ref/.test(src) && !/ref="addInputRefs"/.test(src));
  }

  // ========================================================================
  console.log('\n########## F. 护栏反例：断言器本身不许永远绿 ##########');
  // ========================================================================
  {
    const scratch = { pass: 0, fail: 0 };
    const fake = (cond) => { if (cond) scratch.pass++; else scratch.fail++; };
    fake(num(prog.total) === 999999);  // 故意错
    check('断言器对错误条件确实记失败（反例自检）', scratch.fail === 1 && scratch.pass === 0,
      JSON.stringify(scratch));
    fake(true);
    check('断言器对正确条件记通过', scratch.pass === 1, JSON.stringify(scratch));
  }

  // ========================================================================
  console.log('\n########## G. 默认清单业务口径（默认模板静态审计 + 反例自检）##########');
  // ========================================================================
  // 口径出处（2026-12-22 校对，只做记录不是诊断）：
  //   ① 国卫办人口发〔2021〕21号《关于完善生育登记制度的指导意见》：夫妻生育子女实行生育登记，
  //      可网上办、掌上办、一次办 → 「准生证」已不是人人必带，提示改办「生育登记」。
  //   ② 国家卫健委《促进成功母乳喂养十项措施》第 6 / 9 条（除母乳外禁止给新生儿喂任何食物或饮料，
  //      除非有医学指征；不要给母乳喂养的婴儿吸橡皮奶头）；《母乳喂养促进行动计划（2021-2025年）》：
  //      出生后前 6 个月倡导纯母乳喂养，婴幼儿配方奶仅是无法纯母乳喂养时的替代选择 → 「奶粉」「奶瓶」非必带。
  //   ③ 四川省卫健委科普：吸奶器只有发生母婴分离等客观困难时才建议使用 → 「吸奶器」非必带。
  //   ④ 《正常分娩指南》（2020）2-18 / 2-19：全麻低风险的孕妇产程中可按意愿进食饮水，
  //      饮品按孕妇需求选择 → 「红牛/功能饮料」非必带（描述提示含咖啡因）。
  //   ⑤ 上海市卫健委《束腹带是产后必备品吗?》：顺产不必需，不能瘦身 / 促恶露 / 防脱垂，长期紧绷有害
  //      → 「收腹带」不标必带，描述写清「不推荐常规使用、剖宫产遵医嘱短期用」。
  //   ⑥ 人民网健康 / 漯河市中心医院科普：不建议长期给新生儿戴手套（限制触觉发育、线头缠绕风险）
  //      → 「手套」不标必带，描述写清提示。
  {
    const loadTpl = (f) => JSON.parse(fs.readFileSync(path.join(NODE_DIR, 'data', f), 'utf-8'));
    const flat = (doc) => {
      const out = [];
      for (const g of (doc.groups || [])) for (const c of (g.categories || [])) for (const it of (c.items || [])) out.push(it);
      return out;
    };
    const tpl = {
      delivery_room: flat(loadTpl('default_checklist_delivery_room.json')),
      hospital: flat(loadTpl('default_checklist_hospital.json')),
      confinement: flat(loadTpl('default_checklist_confinement.json')),
    };

    // 纯函数口径审计：返回问题列表（空 = 合规），既能审真实数据，也能喂反例
    const auditChecklistFacts = (byType) => {
      const errs = [];
      const need = (type, name, fn, msg) => {
        const it = (byType[type] || []).find((i) => i.name === name);
        if (!it) { errs.push(`${type}/${name} 缺失`); return; }
        if (!fn(it)) errs.push(`${type}/${name} ${msg}`);
      };
      const notMand = (it) => it.mandatory !== true;
      const descHas = (kw) => (it) => typeof it.description === 'string' && it.description.includes(kw);
      for (const type of ['hospital', 'delivery_room']) {
        need(type, '准生证', notMand, '不应标必带（已改生育登记）');
        need(type, '准生证', descHas('生育登记'), '描述未写明「生育登记」');
      }
      for (const type of ['hospital', 'confinement']) {
        need(type, '奶粉', notMand, '不应标必带（倡导纯母乳喂养）');
        need(type, '奶粉', descHas('纯母乳喂养'), '描述未写明「纯母乳喂养」');
        need(type, '奶瓶', notMand, '不应标必带（纯母乳亲喂不必需）');
        need(type, '奶瓶', descHas('纯母乳'), '描述未写明纯母乳喂养口径');
        need(type, '吸奶器', notMand, '不应标必带（仅母婴分离等情况才用）');
        need(type, '吸奶器', descHas('母婴分离'), '描述未写明适用情况');
        need(type, '手套', descHas('不建议'), '描述未写明「不建议长期戴手套」');
        need(type, '手套', descHas('线头'), '描述未写明线头缠绕风险');
      }
      need('delivery_room', '红牛/功能饮料', notMand, '不应标必带（产程按意愿饮水）');
      need('delivery_room', '红牛/功能饮料', descHas('咖啡因'), '描述未写明咖啡因');
      need('confinement', '收腹带', notMand, '不应标必带');
      need('confinement', '收腹带', descHas('不推荐'), '描述未写明「不推荐常规使用」');
      need('confinement', '收腹带', descHas('遵医嘱'), '描述未写明医嘱条件');
      return errs;
    };

    const realErrs = auditChecklistFacts(tpl);
    check('真实默认清单口径审计 0 问题', realErrs.length === 0, JSON.stringify(realErrs));
    const mandTotal = Object.values(tpl).reduce((s, arr) => s + arr.filter((i) => i.mandatory === true).length, 0);
    check('默认模板必带项合计 55（共 89 项）', mandTotal === 55, `实际 ${mandTotal}`);
    const dupOk = Object.keys(tpl).every((t) => {
      const ns = tpl[t].map((i) => i.name);
      return new Set(ns).size === ns.length;
    });
    check('每套默认清单条目名不重复（_syncMandatoryFlags 按 name 认条目）', dupOk);

    // 反例：把旧口径塞回去，审计必须判红（审计器本身不许永远绿）
    const clone = () => JSON.parse(JSON.stringify(tpl));
    const cases = [
      ['准生证标回必带', (t) => { t.hospital.find((i) => i.name === '准生证').mandatory = true; }],
      ['奶粉标回必带', (t) => { t.confinement.find((i) => i.name === '奶粉').mandatory = true; }],
      ['奶瓶标回必带', (t) => { t.hospital.find((i) => i.name === '奶瓶').mandatory = true; }],
      ['吸奶器标回必带', (t) => { t.hospital.find((i) => i.name === '吸奶器').mandatory = true; }],
      ['红牛/功能饮料标回必带', (t) => { t.delivery_room.find((i) => i.name === '红牛/功能饮料').mandatory = true; }],
      ['收腹带描述缺失', (t) => { delete t.confinement.find((i) => i.name === '收腹带').description; }],
      ['手套描述缺失', (t) => { delete t.hospital.find((i) => i.name === '手套').description; }],
    ];
    for (const [label, mutate] of cases) {
      const bad = clone(); mutate(bad);
      const e = auditChecklistFacts(bad);
      check(`反例·${label} 必须判红`, e.length > 0, '审计漏报');
    }
  }

  console.log('\n【逐条结果】');
  out.forEach((l) => console.log(l));
  console.log(`\n合计: ${pass} 通过 / ${fail} 失败`);
  cleanup();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('套件异常:', e && e.stack || e);
  process.exit(2);
});
