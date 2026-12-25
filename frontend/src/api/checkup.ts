/** 孕程记 - 产检记录 API（含自定义产检、报告上传、NAS文件浏览）。 */

import client from './client'
import { getApiBase, encodeApiPathSegment } from '@/utils/api-base'

export const checkupApi = {
  // 标准产检
  create: (data: any) => client.post('/checkups', data),
  list: (pregnancyId: string, page = 1, pageSize = 20) =>
    client.get('/checkups', { params: { pregnancy_id: pregnancyId, page, page_size: pageSize } }),
  get: (id: string) => client.get(`/checkups/${encodeApiPathSegment(id)}`),
  update: (id: string, data: any) => client.put(`/checkups/${encodeApiPathSegment(id)}`, data),
  delete: (id: string) => client.delete(`/checkups/${encodeApiPathSegment(id)}`),
  uploadPhoto: (checkupId: string, file: File, note?: string) => {
    const formData = new FormData()
    formData.append('file', file)
    if (note) formData.append('note', note)
    return client.post(`/checkups/${encodeApiPathSegment(checkupId)}/photos`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  listPhotos: (checkupId: string) => client.get(`/checkups/${encodeApiPathSegment(checkupId)}/photos`),
  deletePhoto: (photoId: string) => client.delete(`/checkups/photos/${encodeApiPathSegment(photoId)}`),

  // 自定义产检
  createCustom: (data: { pregnancy_id: string; name: string; items?: string[]; checkup_date?: string; notes?: string }) =>
    client.post('/checkups/custom', data),
  listCustom: (pregnancyId: string) =>
    client.get('/checkups/custom', { params: { pregnancy_id: pregnancyId } }),
  updateCustom: (id: string, data: any) => client.put(`/checkups/custom/${encodeApiPathSegment(id)}`, data),
  deleteCustom: (id: string) => client.delete(`/checkups/custom/${encodeApiPathSegment(id)}`),
  markCustomComplete: (id: string) => client.put(`/checkups/custom/${encodeApiPathSegment(id)}/complete`),
  /** 取消完成自定义产检（误按兜底） */
  unmarkCustomComplete: (id: string) => client.put(`/checkups/custom/${encodeApiPathSegment(id)}/uncomplete`),

  // 产检报告附件（支持分类 + NAS上传）
  uploadReport: (checkupId: string, file: File, checkupType: string = 'standard', category: string = '其他', subItem?: string) => {
    const formData = new FormData()
    formData.append('file', file)
    formData.append('checkup_type', checkupType)
    formData.append('report_category', category)
    if (subItem) formData.append('sub_item', subItem)
    return client.post(`/checkups/${encodeApiPathSegment(checkupId)}/reports`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  /** 从 NAS 复制文件作为报告 */
  uploadReportFromNas: (checkupId: string, nasPath: string, checkupType: string = 'standard', category: string = '其他', subItem?: string) => {
    const formData = new FormData()
    formData.append('checkup_type', checkupType)
    formData.append('report_category', category)
    formData.append('nas_path', nasPath)
    if (subItem) formData.append('sub_item', subItem)
    return client.post(`/checkups/${encodeApiPathSegment(checkupId)}/reports/from-nas`, formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
  },
  listReports: (checkupId: string, checkupType: string = 'standard') =>
    client.get(`/checkups/${encodeApiPathSegment(checkupId)}/reports`, { params: { checkup_type: checkupType } }),
  /**
   * 展示用：不带下载参数。图片默认 inline；PDF 走 getReportPreviewUrl。
   * ⚠️ 必须带网关前缀（/app/pregnancyjournal），否则会打到飞牛系统 API 返回 401。
   */
  getReportFileUrl: (reportId: string) =>
    `${getApiBase()}/checkups/reports/${encodeURIComponent(reportId)}/download`,
  /** 预览用：请求 inline，PDF 交给浏览器内置阅读器，可安全放进同源 iframe。 */
  getReportPreviewUrl: (reportId: string) =>
    `${getApiBase()}/checkups/reports/${encodeURIComponent(reportId)}/download?preview=1`,
  /** 下载用：强制 attachment + RFC 5987 中文文件名。 */
  getReportDownloadUrl: (reportId: string) =>
    `${getApiBase()}/checkups/reports/${encodeURIComponent(reportId)}/download?download=1`,
  deleteReport: (reportId: string) => client.delete(`/checkups/reports/${encodeApiPathSegment(reportId)}`),
  /**
   * 记录单 OCR（2026-12-23）：NAS 本地识别报告图片里的文字（PP-OCR，不上云）。
   * 2 核 NAS 上首次识别要 10–60 秒，单请求超时放宽到 200s（后端子进程上限 180s，会先于前端超时返回）；
   * 识别结果服务端缓存（checkup_report.ocr_text），force=true 才重跑。
   */
  ocrReport: (reportId: string, force = false) =>
    // body 必须传空对象 {}：传 null 时 axios 会序列化成 JSON 字面量 `null`，
    // express.json 默认严格模式只认对象/数组，会直接 400「请求体不是合法的 JSON」（2026-12-25 真机踩到）。
    client.post(`/checkups/reports/${encodeApiPathSegment(reportId)}/ocr`, {}, {
      // 2026-12-25：PDF 多页扫描件逐页 OCR 需更长时间；后端子进程默认超时 240s，这里 260s 略大于后端
      timeout: 260000,
      params: force ? { force: 1 } : undefined,
    }),

  // 产检检查结果（文字结论 + 数值项，2026-12-23 新增；不需要改表，复用 prenatal_checkup / lab_result）
  getResult: (checkupId: string, pregnancyId: string) =>
    client.get(`/checkups/${encodeApiPathSegment(checkupId)}/result`, { params: { pregnancy_id: pregnancyId } }),
  /** 当前孕期所有产检项的检查结果摘要（产检页加载时一次取回，卡片直接显示「查看/修改」与摘要） */
  listResults: (pregnancyId: string) =>
    client.get('/checkups/results', { params: { pregnancy_id: pregnancyId } }),
  saveResult: (checkupId: string, data: { pregnancy_id: string; checkup_date?: string; result_text?: string; labs?: Array<{ name: string; value: number; unit?: string }> }) =>
    client.put(`/checkups/${encodeApiPathSegment(checkupId)}/result`, data),

  // NAS 文件浏览
  browseNasFiles: (path: string = '/') =>
    client.get('/files/browse', { params: { path } }),

  // 产检日期
  /** 获取已完成的产检周数列表 */
  getCompletedWeeks: (pregnancyId: string) =>
    client.get('/checkup-schedule/completed-weeks', { params: { pregnancy_id: pregnancyId } }),
  /** 设置产检实际完成日期 */
  setScheduleDate: (pregnancyId: string, scheduleId: string, dateStr: string) =>
    client.post('/checkup-schedule/schedule-date', {
      pregnancy_id: pregnancyId,
      schedule_id: scheduleId,
      date: dateStr,
    }),
  /** 获取所有已设置的产检日期 */
  getScheduleDates: (pregnancyId: string) =>
    client.get('/checkup-schedule/dates', { params: { pregnancy_id: pregnancyId } }),
}
