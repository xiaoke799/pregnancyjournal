#!/bin/sh
# 功能面探针：对真机逐个 GET 接口取 http 状态 + JSON 里的 code。
# 账号只从环境变量来（不落盘）：PJ_USER=<账号> sh pj_probe_func.sh [额外路径...]
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER 环境变量}"

hit() {
  p=$1
  body=$(curl -s -m 25 -o /tmp/pj_probe_body -w '%{http_code}' \
    --unix-socket "$SOCK" \
    -H 'X-Trim-Userid: 1000' \
    -H "X-Trim-Username: $PJ_USER" \
    -H 'X-Trim-Isadmin: true' \
    "http://localhost$p")
  code=$(sed -n 's/.*"code":\([-0-9]\{1,\}\).*/\1/p' /tmp/pj_probe_body 2>/dev/null | head -1)
  [ -z "$code" ] && code='no-code'
  len=$(wc -c < /tmp/pj_probe_body 2>/dev/null | tr -d ' ')
  printf '%-52s http=%-4s code=%-8s bytes=%s\n' "$p" "$body" "$code" "${len:-0}"
}

PID="${PJ_PID:?PJ_PID 未设置（真机档案 id；巡检由 round_check/环境变量传入，不写进源码）}"
TODAY=$(date '+%F')

for p in \
  /api/health \
  /api/v1/pregnancies \
  /api/v1/pregnancies/active \
  /api/v1/pregnancies/active/gestational-age \
  "/api/v1/pregnancies/$PID" \
  "/api/v1/dashboard?pregnancy_id=$PID" \
  "/api/v1/dashboard/events?pregnancy_id=$PID" \
  "/api/v1/daily-records?pregnancy_id=$PID" \
  "/api/v1/daily-records/by-date/$TODAY?pregnancy_id=$PID" \
  /api/v1/diaries?pregnancy_id=$PID \
  /api/v1/daily-records/diaries?pregnancy_id=$PID \
  /api/v1/photos \
  /api/v1/checkups \
  /api/v1/checkups/custom \
  /api/v1/checkup-schedule \
  "/api/v1/checkup-schedule/dates?pregnancy_id=$PID" \
  "/api/v1/checkup-schedule/completed-weeks?pregnancy_id=$PID" \
  /api/v1/diet/recipes \
  /api/v1/diet/food-safety \
  '/api/v1/diet/food-safety/search?keyword=%E7%89%9B%E5%A5%B6' \
  "/api/v1/checklists?pregnancy_id=$PID" \
  "/api/v1/checklists/progress?pregnancy_id=$PID" \
  /api/v1/contractions/sessions \
  /api/v1/fetal-movements/sessions \
  "/api/v1/dose-plans?pregnancy_id=$PID" \
  "/api/v1/dose-today?pregnancy_id=$PID" \
  "/api/v1/reminders?pregnancy_id=$PID" \
  "/api/v1/reminders/upcoming?pregnancy_id=$PID" \
  /api/v1/app-config \
  /api/v1/app-config/paths \
  /api/v1/app-config/setup_status \
  /api/v1/app-config/storage_dir \
  /api/v1/storage-info \
  /api/v1/permission-status \
  /api/v1/logs \
  /api/v1/logs/stats \
  /api/v1/export/backups \
  /api/v1/restore-code/status \
  /api/v1/export/csv \
  "/api/v1/postpartum/summary?pregnancy_id=$PID" \
  "/api/v1/postpartum/records?pregnancy_id=$PID" \
  "/api/v1/postpartum/records/$TODAY?pregnancy_id=$PID" \
  /api/v1/push/channels \
  /api/v1/push/logs \
  /api/v1/export/download-dir \
  "$@" ; do
  hit "$p"
done
rm -f /tmp/pj_probe_body
