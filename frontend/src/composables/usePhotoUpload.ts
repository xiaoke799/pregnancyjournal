/** 孕程记 - 照片/视频上传 Hook。 */

import { ref } from 'vue'
import { photoApi } from '@/api/photo'

export interface PhotoUploadOptions {
  gestationalWeek?: number
  gestationalDay?: number
  milestoneType?: string
  checkupId?: string
  note?: string
  mediaType?: string
}

function cleanText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function cleanIntInRange(value: unknown, min: number, max: number): number | null {
  const n = typeof value === 'number' ? value : NaN
  return Number.isInteger(n) && n >= min && n <= max ? n : null
}

export function usePhotoUpload() {
  const uploading = ref(false)
  const progress = ref(0)

  async function upload(
    file: File,
    pregnancyId: string,
    photoType: string,
    options: PhotoUploadOptions = {}
  ) {
    const opts: PhotoUploadOptions = options && typeof options === 'object' ? options : {}
    if (!file || typeof file !== 'object') throw new Error('请选择要上传的文件')
    const pid = cleanText(pregnancyId)
    const kind = cleanText(photoType)
    if (!pid) throw new Error('缺少孕期档案，请先创建档案')
    if (!kind) throw new Error('缺少照片类型')

    uploading.value = true
    progress.value = 0

    try {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('pregnancy_id', pid)
      formData.append('photo_type', kind)
      // 自动判断媒体类型（只认白名单 photo/video，避免脏 options 把服务端枚举写坏）
      const fileType = typeof (file as any).type === 'string' ? (file as any).type : ''
      const inferred = /^video\//i.test(fileType) ? 'video' : 'photo'
      const requested = cleanText(opts.mediaType).toLowerCase()
      formData.append('media_type', requested === 'video' || requested === 'photo' ? requested : inferred)

      const week = cleanIntInRange(opts.gestationalWeek, 0, 45)
      const day = cleanIntInRange(opts.gestationalDay, 0, 6)
      if (week != null) formData.append('gestational_week', String(week))
      if (day != null) formData.append('gestational_day', String(day))
      const milestoneType = cleanText(opts.milestoneType)
      const checkupId = cleanText(opts.checkupId)
      const note = cleanText(opts.note)
      if (milestoneType) formData.append('milestone_type', milestoneType)
      if (checkupId) formData.append('checkup_id', checkupId)
      if (note) formData.append('note', note)

      const res: any = await photoApi.upload(formData, (pct: number) => {
        const n = Number(pct)
        if (Number.isFinite(n)) progress.value = Math.max(0, Math.min(100, Math.round(n)))
      })
      progress.value = 100
      return res
    } catch (e) {
      progress.value = 0
      throw e
    } finally {
      uploading.value = false
    }
  }

  return { uploading, progress, upload }
}