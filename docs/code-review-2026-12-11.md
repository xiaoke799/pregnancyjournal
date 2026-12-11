# 全面代码审查报告 · 2026-12-11（只读）

> 范围：`app/server/node`（后端全部）、`frontend/src`（前端全部）、`cmd/`+`app/cmd/`+`build.ps1`+`app/ui/index.cgi`（打包/启动/卸载）、`tools/verify`+`tools/ci`+`tools/device`（回归工具）。
> 方式：逐文件读取。后端核心/路由/服务、前端骨架/工具/ composable/全部视图与主体组件、全部 cmd 脚本逐行读完；回归工具层约 100 个文件按危险模式（删除/子进程/假绿）扫描 + 关键脚本精读。
> 本次为**只读审查**：未修改任何文件、未跑构建、未跑会写数据的测试。工作区 256 项未提交改动为多会话并行既有状态，未触碰。
> 说明：本项目经过长期 hardening，绝大多数"历史事故"已在代码注释中留痕并修复。下面的发现按严重度排列，**多数为中低风险或一致性问题**；未发现可导致数据丢失/越权的 P0 级新缺陷。

---

## 一、确认的缺陷（建议修复）

### F1【中】日记列表"孕周"显示错误 —— `DiaryView.vue:474-479`
```ts
function getWeekInfo(dateStr: string): string {
  const lmp = pregnancyStore.currentPregnancy?.last_period_date  // 取了 lmp
  if (!lmp) return '--'
  const age = calculateGestationalAge(dateStr)                    // 却用日记日期当 LMP 传入
  return String(age.weeks)
}
```
`calculateGestationalAge(lmp)` 的语义是"从末次月经到今天的周数"。这里取出 `lmp` 只用来判空，真正参与计算的是 `dateStr`（`entry_date`/日记日期）。结果：一篇 20 周的日记，显示的是"从该日记日期到今天"的周数（近期日记会显示 0 周，旧日记显示很大），且随"今天"变化漂移，完全不是"写这篇日记时孕几周"。
模板调用点：`DiaryView.vue:33` `孕{{ getWeekInfo(diary.entry_date || diary.record_date) }}周`。
**建议**：改为基于 lmp 计算该日期的孕周，例如 `Math.floor(dayjs(dateStr).diff(dayjs(lmp),'day')/7)`，与后端 `checkup-identity`/`MiniCalendar.getStageForDate` 的口径一致。

### F2【中】DashboardView 本地重复定义 `moodLabel`，与唯一真源 `getMoodLabel` 不一致 —— `DashboardView.vue:647-650`
```ts
function moodLabel(mood: number): string {
  const labels = ['', '很差', '不好', '一般', '不错', '很好']
  return labels[mood] || '--'
}
```
同文件 `moodEmoji` 已改用 `utils/format` 的唯一真源，但 `moodLabel` 仍本地抄了一份（且无值兜底是 `'--'`，而共享函数 `getMoodLabel` 无值返回 `''`）。`utils/format.ts` 的 `MOOD_OPTIONS` 才是真源。当前取值恰好相同，属"迟早漂移"类隐患（项目铁律 CS-03 / #34 明令禁止多处抄同一字面量）。
**建议**：改为 `getMoodLabel(mood)` 并从 `@/utils/format` 导入；兜底口径按页面需要显式传参。

### F3【低】AddRecordDialog 日记回填仍用正则黑名单净化 HTML —— `AddRecordDialog.vue:923-931`
```ts
safeHtml = safeHtml.replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
safeHtml = safeHtml.replace(/\son\w+\s*=\s*"[^"]*"/gi, '')
...
editor.value?.commands.setContent(safeHtml)
```
`DiaryView.vue:214-253` 已明确记录"黑名单必被绕过，改用 DOMPurify 白名单"的教训。此处仍用黑名单。缓解因素：净化结果喂给 TipTap 的 `setContent`（编辑器有 schema 白名单，不会保留 `on*`/`javascript:`），且列表渲染走 `DiaryView.sanitizeHtml` 的 DOMPurify 白名单，故**当前不构成可利用 XSS**。但两处净化口径不一致，属技术债。
**建议**：复用一个共享的 DOMPurify 净化函数，避免黑名单残留。

---

## 二、观察项（设计权衡 / 非缺陷，仅记录）

- **O1** `cmd/main:205-237` 的 `stop_app` 在强制残留分支用 `pkill -KILL`（SIGKILL），不触发 `server.js` 的 `flushAndExit` 优雅落盘。正常路径先发 TERM（会落盘），仅 TERM 超时才 KILL，属刻意权衡；极端情况下可能丢 ≤30s 写入。
- **O2** `server.js:21-34` 的 stdout `info.log` 封顶只在**进程启动时**执行一次；运行期无限增长靠 `cmd/main:47-79` 下次启动时兜底。长运行期间单文件可能超 5MB，但下次重启会轮转，已有真机验证，非新缺陷。
- **O3** 前端无 `router.onError` 监听（`App.vue` 用 `onErrorCaptured` + `main.ts` window error 兜底）；路由级异步组件加载失败主要靠错误边界。历史审计报告曾提此项，本次核实前端确无该监听，属低优先级。
- **O4** `daily-record.js:246` 注释写"解析失败→强制今天"，但代码 `:229-233` 实际对无法解析的日期是**拒绝写入**。注释与行为不符（行为正确，注释过时）。

---

## 三、审查中确认"已正确处理"的高风险点（抽样）

- **路径穿越/越权读**：`path-guard.js` 用 realpath 解析软链再判前缀；photo/checkup/diary 的读接口均走 `isAllowedUnder`，删除侧越界只删记录不动文件。**一致且完整**。
- **SQL 注入**：全部路由参数走 `?` 绑定；动态列名来自白名单（`TABLE_COLUMNS` / `fields` 数组）。
- **CSV 公式注入**：`csv.js` 对 `= + - @` 等前缀加单引号，负数字例外，处理正确。
- **恢复码闸门**：`restore-code.js` fail-closed + 定长比较 + 连错锁定；app-config 保留键前缀挡住哈希读改。5 条破坏性恢复接口统一走 `checkOrMessage`。
- **并发写**：`write-queue.js` 串行化 + `db.js` 的 `_writeSeq`/`_writeCount` 防覆盖 + 事务/落盘锁，机制完整。
- **升级/卸载数据抢救**：`upgrade_init`/`uninstall_init` 只复制不删、排除迁移标记与内置资源；`uninstall_callback` 的 `rm -rf` 有"非空/非根/含应用名"三重校验。
- **设备删除脚本**：`prune_backups.sh` 点名删除 + `backup_2026-09-*` 永久保护，历史误删事故已修复并留痕。

---

## 四、结论

生产代码整体质量高、防御纵深完整，历史事故均有注释与护栏留痕。**建议修复项 3 个（F1 为真 bug，F2/F3 为一致性/技术债），观察项 4 个**。未发现新增的 P0 数据丢失或越权缺陷。回归工具层体量庞大（约 3 万行）且与主会话并行迭代中，本次按危险模式扫描未见新的删除/写库风险。

> 本次未运行任何套件（只读约束）。若要验证 F1 的显示错误，可在真机写一篇当前日期的日记，观察"孕 N 周"是否随天数漂移。
