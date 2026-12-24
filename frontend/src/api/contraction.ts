/** 孕程记 - 宫缩计时 API。 */

import client from './client'

export const contractionApi = {
  /**
   * 建一条会话。默认由服务端按 **NAS 本机今天** + 此刻落 `session_date/start_time`；
   * 传 `opts.session_date` 就按那天建（第 193 轮「补记到昨天」靠它；以前只有今天一个选项，
   * 日期选择器选了昨天照样落在今天）。
   */
  createSession: (pregnancyId: string, opts?: { session_date?: string; start_time?: string }) =>
    client.post('/contractions/sessions', {
      pregnancy_id: pregnancyId,
      ...(opts?.session_date ? { session_date: opts.session_date } : {}),
      ...(opts?.start_time ? { start_time: opts.start_time } : {}),
    }),
  /**
   * date 传了就只取那一天的会话（记录页展示当天记了几次）。
   */
  listSessions: (pregnancyId?: string, date?: string) =>
    client.get('/contractions/sessions', { params: { pregnancy_id: pregnancyId, ...(date ? { date } : {}) } }),
  /**
   * 计时页「接回未结束会话」用：只要还没结束的那些（含昨天跨零点的），不传日期 ——
   * 参考的「今天」由服务端按 NAS 本机日期取（手机时区/时钟不准也不会差一天）。
   * 每行附 `carry_over / resumable / close_at_hms / idle_minutes`（规则在 `services/session-carry.js`）。
   */
  listOpenSessions: (pregnancyId: string) =>
    client.get('/contractions/sessions', { params: { pregnancy_id: pregnancyId, include_open: 1, open_only: 1 } }),
  getSession: (id: string) => client.get(`/contractions/sessions/${id}`),
  /** endTime 只在跨零点收尾时给：把会话收在**最后一次记录**的时刻，而不是「现在」 */
  endSession: (id: string, endTime?: string, notes?: string) =>
    client.put(`/contractions/sessions/${id}`, { ...(endTime ? { end_time: endTime } : {}), notes }),
  recordContraction: (sessionId: string, action: 'start' | 'end' | 'manual', startTime?: string, endTime?: string) =>
    client.post(`/contractions/sessions/${sessionId}/contractions`, {
      action,
      ...(action === 'manual' && startTime && endTime ? { start_time: startTime, end_time: endTime } : {}),
    }),
  listContractions: (sessionId: string) => client.get(`/contractions/sessions/${sessionId}/contractions`),
  analyze: (sessionId: string) => client.get(`/contractions/sessions/${sessionId}/analysis`),
}
