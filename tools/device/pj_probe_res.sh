#!/bin/sh
# 资源级接口探针：先取一条真实记录，再按 id 取详情/原图/缩略图。
# 用法：PJ_USER=<账号> PID=<档案id> sh pj_probe_res.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"
H1='X-Trim-Userid: 1000'
H3='X-Trim-Isadmin: true'

get() {  # get <path> -> 打印 body
  curl -s -m 25 --unix-socket "$SOCK" -H "$H1" -H "X-Trim-Username: $PJ_USER" -H "$H3" "http://localhost$1"
}
idof() {  # idof <json> -> 第一个 "id"
  # ⚠️ 不能用 sed 's/.*"id":"\([^"]*\)".*/\1/' —— `.*` 是贪婪的，会取到最后一个 id
  printf '%s' "$1" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4
}

PHOTO=$(idof "$(get "/api/v1/photos?pregnancy_id=$PID")")
CHECKUP=$(idof "$(get "/api/v1/checkups?pregnancy_id=$PID")")
DIARY=$(idof "$(get "/api/v1/diaries?pregnancy_id=$PID")")
LIST=$(idof "$(get "/api/v1/checklists?pregnancy_id=$PID")")
echo "取到 id: photo=$PHOTO checkup=$CHECKUP diary=$DIARY checklist=$LIST"

probe() {
  p=$1
  body=$(curl -s -m 25 -o /tmp/pj_res_body -w '%{http_code}' --unix-socket "$SOCK" -H "$H1" -H "X-Trim-Username: $PJ_USER" -H "$H3" "http://localhost$p")
  code=$(sed -n 's/.*"code":\([-0-9]\{1,\}\).*/\1/p' /tmp/pj_res_body 2>/dev/null | head -1)
  len=$(wc -c < /tmp/pj_res_body | tr -d ' ')
  head4=$(head -c 4 /tmp/pj_res_body | od -An -tx1 | tr -d ' \n')
  printf '%-44s http=%-4s code=%-6s bytes=%-8s head4=%s\n' "$p" "$body" "${code:-n/a}" "$len" "$head4"
}

probe "/api/v1/photos/$PHOTO"
probe "/api/v1/photos/$PHOTO/file"
probe "/api/v1/photos/$PHOTO/thumbnail"
probe "/api/v1/checkups/$CHECKUP"
probe "/api/v1/checkups/$CHECKUP/photos"
probe "/api/v1/diaries/$DIARY"
probe "/api/v1/checklists/$LIST"
probe "/api/v1/checkup-schedule?pregnancy_id=$PID"
probe "/api/v1/pregnancies/active/gestational-age"
rm -f /tmp/pj_res_body
