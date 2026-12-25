/** 孕程记 - 照片/视频管理 API。 */

import client from './client'
import { getApiBase } from '@/utils/api-base'

const MAX_UPLOAD_TIMEOUT_MS = 30 * 60 * 1000

function encodePhotoId(id: string): string {
  const raw = typeof id === 'string' ? id : String(id ?? '')
  return encodeURIComponent(raw)
}

export const photoApi = {
  /** 上传照片/视频。onProgress：上传进度百分比 + 已传/总字节回调（视频常有几十/几百 MB，界面靠它显示「在传、传到哪了」） */
  upload: (
    formData: FormData,
    onProgress?: (pct: number, loaded?: number, total?: number) => void,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ) => {
    options = options && typeof options === 'object' ? options : {}
    const rawTimeout = Number(options.timeoutMs)
    const timeout = Number.isFinite(rawTimeout) && rawTimeout > 0
      ? Math.min(MAX_UPLOAD_TIMEOUT_MS, Math.floor(rawTimeout))
      : 120000
    return client.post('/photos', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      // 大视频按体积动态放宽超时（AlbumView 传 timeoutMs，封顶 30 分钟）；其余调用保持 2 分钟
      timeout,
      // 用户点「停止上传」/ 45 秒无进度看门狗主动 abort（axios 1.x 支持 AbortSignal）
      signal: options.signal,
      onUploadProgress: (e: any) => {
        if (!onProgress || !e) return
        const loaded = Number(e.loaded) || 0
        const total = Number(e.total) || 0
        if (loaded >= 0 && total > 0) {
          const pct = Math.max(0, Math.min(100, Math.round((loaded / total) * 100)))
          onProgress(pct, loaded, total)
        }
      },
    })
  },
  list: (pregnancyId: string, params?: { photo_type?: string; gestational_week?: number }) =>
    client.get('/photos', { params: { pregnancy_id: pregnancyId, ...params } }),
  /** NAS 目录浏览（相册用：只列目录 + 图片/视频；路径白名单与 from-nas 同一判据） */
  browseNas: (path: string = '/') =>
    client.get('/photos/nas/browse', { params: { path } }),
  /** 从 NAS 导入照片/视频（服务端复制并走与上传相同的去重/HEIC/缩略图/封面/入库管线） */
  importFromNas: (payload: {
    nas_path: string
    pregnancy_id: string
    photo_type: string
    media_type?: string
    photo_date?: string
    gestational_week?: number | null
    gestational_day?: number | null
    note?: string
    tags?: string
  }) => client.post('/photos/from-nas', payload, { timeout: MAX_UPLOAD_TIMEOUT_MS }),
  get: (id: string) => client.get(`/photos/${encodePhotoId(id)}`),
  update: (id: string, data: any) => client.put(`/photos/${encodePhotoId(id)}`, data),
  delete: (id: string) => client.delete(`/photos/${encodePhotoId(id)}`),
  // 运行时推导前缀，比 import.meta.env.BASE_URL 更稳（不受入口 URL 形态影响）
  fileUrl: (id: string) => `${getApiBase()}/photos/${encodePhotoId(id)}/file`,
  thumbnailUrl: (id: string) => `${getApiBase()}/photos/${encodePhotoId(id)}/thumbnail`,
}
