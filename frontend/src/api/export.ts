import client from './client'

/**
 * 备份 / 恢复是**长任务**：要逐表读整库、逐个复制照片与检查单原件，
 * 大库轻松超过 `client.ts` 的 30s 默认超时。实测按孕周分册导出 45 张/368MB 约 250s，
 * 同一台 NAS 上的备份只会更慢。
 * 🔴 超时 ≠ 服务端失败：axios 先放弃，后端还在继续跑。用户看到「失败」会再点一次，
 *    而 /restore-latest 是整库覆盖 —— 两次并发恢复足以把数据搞乱。
 *    所以这里单独放宽，且 `client.ts` 的超时拦截器要明说「请勿重复操作」。
 * 只给这三个接口放宽，其余请求仍保持 30s（断网时不能让用户干等 10 分钟）。
 */
const LONG_TASK_TIMEOUT = 10 * 60 * 1000;   // 600s；网关 300s 读超时由服务端心跳保活顶住

/** 定时全量备份的配置（与后端 services/backup-schedule.js 的 DEFAULT_CONFIG 对齐） */
export type BackupScheduleConfig = {
  enabled: boolean
  frequency: 'daily' | 'weekly' | 'every_n_days'
  weekday: number      // 1=周一 … 7=周日（仅 frequency==='weekly' 有意义）
  every_days: number   // 2–30（仅 frequency==='every_n_days' 有意义）
  time: string         // HH:MM（本地时间）
  dir: string          // '' = 默认备份落点
  keep: number         // 只保留最近 N 份「定时备份」（1–10）
}

export const exportApi = {
  backup: (dir?: string) => client.post('/backup', { dir }, { timeout: LONG_TASK_TIMEOUT }),

  /** 定时全量备份：读配置 + 运行状态 + 下次时间 + 落点体检（target_base / same_disk …）
   *  preview=true 时只体检 dir 指定的目录（dir 为空 = 默认位置），不落盘、不改配置 ——
   *  设置页换了目录还没保存时看「是不是和数据同盘 / 在不在授权范围」用。 */
  getBackupSchedule: (dir?: string, preview = false) =>
    client.get('/backup/schedule', { params: preview ? { preview: 1, dir: dir || '' } : {} }),
  /** 保存定时备份配置（开关 / 频率 / 时间 / 目标目录 / 保留份数） */
  saveBackupSchedule: (payload: BackupScheduleConfig) => client.put('/backup/schedule', payload),
  /** 立即按当前定时配置跑一次（不看时间与开关；完整备份可能几分钟 ⇒ 同 /backup 放宽超时） */
  runBackupScheduleNow: () =>
    client.post('/backup/schedule/run-now', {}, { timeout: LONG_TASK_TIMEOUT }),
  /** ⚠️ 从指定目录恢复：前端目前只接了 restoreLatest，这一条是**预留能力**（不是死代码）。
   *  会覆盖整库 ⇒ 必须带 `restoreCode`（后端校验，没设码/码错一律 403）。 */
  restore: (dir: string, restoreCode: string) =>
    client.post('/restore', { dir, restore_code: restoreCode }, { timeout: LONG_TASK_TIMEOUT }),
  restoreLatest: (restoreCode: string) =>
    client.post('/restore-latest', { restore_code: restoreCode }, { timeout: LONG_TASK_TIMEOUT }),
  /** 备份列表（按内容时间倒序，data[0] 就是「一键恢复」会选中的那一份）。
   *  每项带真实体积 size / 行数 rows / 快照时间 snapshot_at —— 恢复前的二次确认要用它把
   *  「你要恢复到哪一份」写清楚，否则用户只看到一句「从最新备份恢复」，根本不知道是哪天的。 */
  backups: () => client.get('/export/backups'),

  /**
   * 恢复**前**的预检（只读，不动任何数据、不需要恢复码）：
   * 把「这份备份是哪天的、有多少行、距今多少天」摆出来，让二次确认有具体对象可看。
   *
   * ⚠️ 现状（2026-12-08）：`restore()`（指定目录恢复）在前端**还没有入口**，是预留能力；
   * 用户实际能点的只有 `restoreLatest()`，而它那条链路的确认面板已经用 `backups[0]`
   * 把对象摆出来了（列表与 /restore-latest 共用同一个排序键，列表第一份就是会被恢复的那份）。
   * 所以这个预检是**为将来接上 `restore()` 准备的**，不是死代码 —— 接入口时直接用它，
   * 不要另写一套「读备份元数据」的前端逻辑。
   * 🔴 预检失败**不能**当成「可以恢复」：拿不到就退回原有的页面内确认文案。
   */
  restorePreview: (dir: string) =>
    client.get('/restore/preview', { params: { dir } }),

  // ===== 恢复码（防误恢复，2026-12-07）=====
  restoreCodeStatus: () => client.get('/restore-code/status'),
  /** 设置 / 修改恢复码：已设过码时必须带 oldCode，否则 403 */
  setRestoreCode: (code: string, oldCode?: string) =>
    client.post('/restore-code', { code, old_code: oldCode || undefined }),
  /** 忘记恢复码时清空（仅管理员）：清空后回到「没设码」，必须重设才能恢复 */
  resetRestoreCode: () => client.post('/restore-code/reset'),

  browseDir: (dirPath?: string) =>
    client.get('/browse-dir', { params: { path: dirPath || '/' } }),

  /** 默认备份落点 + 用户已授权的目录（应用设置页里授权的那份） */
  storageInfo: () => client.get('/storage-info'),

  /** 文件导出的「权限体检」：运行时查授权目录（不必重启）、按当前用户判可写、转语义化路径。
   *  refresh=true 会跳过后端 8s 缓存，用户刚在应用中心授权完直接点刷新就能看到。 */
  permissionStatus: (refresh?: boolean) =>
    client.get('/permission-status', { params: refresh ? { refresh: 1 } : {} }),

  /** 确认并记住一个手动指定的导出目录（后端会先做一次真实写入测试） */
  trustDir: (dir: string) => client.post('/trust-dir', { dir }),

  // ⚠️ 2026-10-15 删除三个零调用的导出封装（exportCsv / exportDiaryPdf / exportAlbumPdf）。
  //    它们与设置页真正在用的 exportViaDownload()（先 GET 预检、再隐藏 <a> 直链下载）
  //    是**同一批接口的两套实现**：blob 封装从未被调用，留着只会让人以为改这边就生效。
  //    接口本身（/export/csv、/export/diary-pdf、/export/album-pdf）完全没动。

  /** 孕期纪念册：检查单 + 老版产检照片，按孕周分章节。
   *  ⚠️ 真正下载不走这里 —— 由视图拼出带网关前缀的直链交给隐藏 <a>，
   *  与设置页 exportViaDownload 同一套手机 WebView 友好路径。
   *  旧的资料汇编接口 /export/checkup-reports-pdf 仍保留在后端（老客户端兼容），
   *  但前端不再调用它，避免同一份数据出现两个入口。 */
  checkupKeepsakePdfCheck: () =>
    client.get('/export/checkup-keepsake-pdf', { params: { check: 1 } }),

  /** 原始文件包：把老文件原样打包，PDF 里嵌不进去的格式也能拿出来。 */
  checkupReportsZipCheck: () =>
    client.get('/export/checkup-reports-zip', { params: { check: 1 } }),

  /** 检查单合集按孕周分册：一周一册 PDF、每 4 孕周一夹，整包 ZIP。 */
  checkupWeeklyZipCheck: () =>
    client.get('/export/checkup-weekly-zip', { params: { check: 1 } }),

  getLogs: (lines?: number) =>
    client.get('/logs', { params: lines ? { lines } : {} }),

  clearLogs: () => client.delete('/logs'),
}
