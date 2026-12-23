/** 孕程记 - 清单 API。 */

import client from './client'
import { encodeApiPathSegment } from '@/utils/api-base'

export const checklistApi = {
  list: (pregnancyId: string) => client.get('/checklists', { params: { pregnancy_id: pregnancyId } }),
  get: (id: string) => client.get(`/checklists/${encodeApiPathSegment(id)}`),
  update: (id: string, name: string) => client.put(`/checklists/${encodeApiPathSegment(id)}`, { name }),
  delete: (id: string) => client.delete(`/checklists/${encodeApiPathSegment(id)}`),
  addItem: (checklistId: string, data: any) => client.post(`/checklists/${encodeApiPathSegment(checklistId)}/items`, data),
  updateItem: (itemId: string, data: any) => client.put(`/checklists/items/${encodeApiPathSegment(itemId)}`, data),
  deleteItem: (itemId: string) => client.delete(`/checklists/items/${encodeApiPathSegment(itemId)}`),
  initDefault: (checklistId: string) => client.post(`/checklists/${encodeApiPathSegment(checklistId)}/init-default`),
  getProgress: (pregnancyId: string) => client.get('/checklists/progress', { params: { pregnancy_id: pregnancyId } }),
  ensureDefaults: (pregnancyId: string) => client.post('/checklists/ensure-defaults', { pregnancy_id: pregnancyId }),
}