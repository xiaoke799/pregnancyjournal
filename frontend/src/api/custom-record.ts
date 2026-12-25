/** 孕程记 - 自定义记录条目 API（用户自定义的记录项：名称 / 数值·文本·选项 / 单位 / 选项清单 / 图标）。 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

export const customRecordApi = {
  list: () => client.get('/custom-record-types'),
  create: (data: any) => client.post('/custom-record-types', data),
  update: (id: string, data: any) => {
    id = encodeApiPathSegment(id)
    return client.put(`/custom-record-types/${id}`, data)
  },
  remove: (id: string) => {
    id = encodeApiPathSegment(id)
    return client.delete(`/custom-record-types/${id}`)
  },
}

/** 自定义症状（症状多选里的自建标签）：定义存 app_config，取值仍走 daily_record.symptoms。 */
export const customSymptomApi = {
  list: () => client.get('/custom-symptoms'),
  create: (name: string) => client.post('/custom-symptoms', { name }),
  remove: (name: string) => {
    const seg = encodeApiPathSegment(name)
    return client.delete(`/custom-symptoms/${seg}`)
  },
}