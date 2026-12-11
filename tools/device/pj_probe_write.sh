#!/bin/sh
# 最近新增功能的写侧探针（全部可回退，不新增数据）：相册封面、产后拦截、错误分支。
# 用法：PJ_USER=<账号> PID=<档案id> sh pj_probe_write.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"
CT='Content-Type: application/json'

call() {  # call <METHOD> <path> [json]
  m=$1; p=$2; d=$3
  if [ -n "$d" ]; then
    curl -s -m 25 -X "$m" --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' -H "$CT" -d "$d" "http://localhost$p"
  else
    curl -s -m 25 -X "$m" --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' "http://localhost$p"
  fi
}

PHOTO=$(call GET "/api/v1/photos?pregnancy_id=$PID" | grep -o '"id":"[^"]*"' | head -1 | sed 's/"id":"//; s/"$//')
echo "照片 id = $PHOTO"
echo "--- 表里原有封面 ---"
call GET "/api/v1/photos?pregnancy_id=$PID" | grep -o '"is_cover":[^,}]*' | sort | uniq -c

echo "--- 1. 设封面 ---"
call PUT "/api/v1/photos/$PHOTO" '{"is_cover":true}'
echo
echo "--- 2. 设完后列表封面数（应为 1） ---"
call GET "/api/v1/photos?pregnancy_id=$PID" | grep -o '"is_cover":1' | wc -l | tr -d ' '
echo "--- 3. 非布尔值应被拒 ---"
call PUT "/api/v1/photos/$PHOTO" '{"is_cover":"yes"}' | head -c 160
echo
echo "--- 4. 取消封面（回退） ---"
call PUT "/api/v1/photos/$PHOTO" '{"is_cover":false}'
echo
echo "--- 5. 回退后封面数（应为原值） ---"
call GET "/api/v1/photos?pregnancy_id=$PID" | grep -o '"is_cover":1' | wc -l | tr -d ' '

TODAY=$(date '+%F')
echo "--- 6. 产后记录（未分娩，应被拦截） ---"
call PUT "/api/v1/postpartum/records/$TODAY" "{\"pregnancy_id\":\"$PID\",\"weight\":60,\"mood\":3}" | head -c 200
echo
echo "--- 7. 产后档案越界值（应被拒） ---"
call PUT "/api/v1/postpartum/profile" "{\"pregnancy_id\":\"$PID\",\"delivery_date\":\"2030-01-01\"}" | head -c 200
echo
echo "--- 8. 删除不存在的照片（错误分支） ---"
call DELETE "/api/v1/photos/00000000-0000-0000-0000-000000000000" | head -c 160
echo
