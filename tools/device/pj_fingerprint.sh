#!/bin/sh
# 重启前后一致性指纹：档案 / 照片 / 日记 / 产检 / 检查单 / 用药 / 提醒 / 日志错误。
# 用法：PJ_USER=<账号> PID=<档案id> [TAG=before] sh pj_fingerprint.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"
TAG=${TAG:-fp}
g() { curl -s -m 20 --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' "http://localhost$1"; }
cnt() { printf '%s' "$1" | grep -o '"id":"[^"]*"' | wc -l | tr -d ' '; }

H=$(g /api/health)
echo "[$TAG] health: $(printf '%s' "$H" | grep -o '"status":"[^"]*"' | head -1) $(printf '%s' "$H" | grep -o '"memory":"[^"]*"' | head -1) $(printf '%s' "$H" | grep -o '"uptime":[0-9]*' | head -1) $(printf '%s' "$H" | grep -o '"routes":[0-9]*' | head -1)"
A=$(g /api/v1/pregnancies/active)
echo "[$TAG] 档案: $(printf '%s' "$A" | grep -o '"id":"[^"]*"' | head -1) $(printf '%s' "$A" | grep -o '"due_date":"[^"]*"' | head -1) $(printf '%s' "$A" | grep -o '"lmp":"[^"]*"' | head -1)"
echo "[$TAG] photos=$(cnt "$(g "/api/v1/photos?pregnancy_id=$PID")") diaries=$(cnt "$(g "/api/v1/diaries?pregnancy_id=$PID")") checkups=$(cnt "$(g "/api/v1/checkups?pregnancy_id=$PID")") checklists=$(cnt "$(g "/api/v1/checklists?pregnancy_id=$PID")") doseplans=$(cnt "$(g "/api/v1/dose-plans?pregnancy_id=$PID")") reminders=$(cnt "$(g "/api/v1/reminders?pregnancy_id=$PID")") postpartum=$(cnt "$(g "/api/v1/postpartum/records?pregnancy_id=$PID")")"
echo "[$TAG] 检查单进度: $(g "/api/v1/checklists/progress?pregnancy_id=$PID" | grep -o '"total":[0-9]*\|"checked":[0-9]*' | tr '\n' ' ')"
echo "[$TAG] 盘上 photos 文件数: $(ls -1 /vol1/@appdata/pregnancyjournal/data/photos 2>/dev/null | wc -l | tr -d ' ')"
echo "[$TAG] info.log ERROR: $(grep -c -a -F '[ERROR]' /vol1/@appdata/pregnancyjournal/data/info.log 2>/dev/null || echo 0)"
