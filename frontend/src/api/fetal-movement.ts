/** 孕程记 - 胎动计数 API。 */

import client from './client'

export const fetalMovementApi = {
  createSession: (pregnancyId: string) => client.post('/fetal-movements/sessions', { pregnancy_id: pregnancyId }),
  /**
   * date 传了就只取那一天的会话（记录页展示当天数了几次）。
   */
  listSessions: (pregnancyId?: string, date?: string) =>
    client.get('/fetal-movements/sessions', { params: { pregnancy_id: pregnancyId, ...(date ? { date } : {}) } }),
  /**
   * 计数页「接回未结束会话」用：只要还没结束的那些（含昨天跨零点的），不传日期 ——
   * 参考的「今天」由服务端按 NAS 本机日期取。每行附
   * `carry_over / resumable / close_at_hms / idle_minutes`（规则在 `services/session-carry.js`）。
   */
  listOpenSessions: (pregnancyId: string) =>
    client.get('/fetal-movements/sessions', { params: { pregnancy_id: pregnancyId, include_open: 1, open_only: 1 } }),
  getSession: (id: string) => client.get(`/fetal-movements/sessions/${id}`),
  /** endTime 只在跨零点收尾时给：把会话收在**最后一次胎动**的时刻，而不是「现在」 */
  endSession: (id: string, endTime?: string, notes?: string) =>
    client.put(`/fetal-movements/sessions/${id}`, { ...(endTime ? { end_time: endTime } : {}), notes }),
  recordKick: (sessionId: string) => client.post(`/fetal-movements/sessions/${sessionId}/kicks`),
  listKicks: (sessionId: string) => client.get(`/fetal-movements/sessions/${sessionId}/kicks`),
}
