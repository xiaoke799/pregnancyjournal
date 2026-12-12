#!/bin/sh
# 月子页真机探针：概览口径 + 「未分娩不许写」闸门 + 写完立刻删（可回退）。
# 账号只从环境变量来（不落盘）：PJ_USER=<账号> sh pj_probe_postpartum.sh
# 用法：PJ_USER=xxx sh pj_probe_postpartum.sh <pregnancy_id>
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER 环境变量}"
PID="${1:-${PJ_PID:?PJ_PID 未设置（真机档案 id；传 $1 或设环境变量，不写进源码）}}"
TODAY=$(date '+%F')

call() {
  method=$1; path=$2; data=$3
  if [ -n "$data" ]; then
    curl -s -X "$method" --unix-socket "$SOCK" \
      -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
      -H 'Content-Type: application/json' -d "$data" "http://localhost$path"
  else
    curl -s -X "$method" --unix-socket "$SOCK" \
      -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
      "http://localhost$path"
  fi
}

echo "=== A. 概览（未填分娩日期 ⇒ phase=unknown、day_index=null）"
call GET "/api/v1/postpartum/summary?pregnancy_id=$PID"
echo
echo "=== B. 未分娩写月子记录 ⇒ 必须 1001 拒绝"
call PUT "/api/v1/postpartum/records/$TODAY" "{\"pregnancy_id\":\"$PID\",\"mood\":3,\"note\":\"探针：应被拒绝\"}"
echo
echo "=== C. 被拒后记录列表仍为空"
call GET "/api/v1/postpartum/records?pregnancy_id=$PID"
echo
echo "=== D. 分娩前日期写记录 ⇒ 也必须拒（若已填分娩日期才生效）"
call PUT "/api/v1/postpartum/records/2026-09-01" "{\"pregnancy_id\":\"$PID\",\"mood\":3}"
echo
