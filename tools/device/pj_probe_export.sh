#!/bin/sh
# 导出链路探针：先轻量预检（check=1），再真跑生成，记录 http / 体积 / 文件头 / 耗时。
# 用法：PJ_USER=<账号> PID=<档案id> sh pj_probe_export.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"

one() {  # one <名> <url>
  name=$1; url=$2
  t0=$(date +%s)
  http=$(curl -s -m 240 -o "/tmp/pj_exp_$name" -w '%{http_code}' --unix-socket "$SOCK" \
    -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' "http://localhost$url")
  dt=$(( $(date +%s) - t0 ))
  bytes=$(wc -c < "/tmp/pj_exp_$name" | tr -d ' ')
  head4=$(head -c 4 "/tmp/pj_exp_$name" | od -An -c | tr -d ' \n')
  echo "$name | http=$http | bytes=$bytes | ${dt}s | head=$head4"
}

echo "===== 轻量预检 check=1 ====="
for ep in checkup-reports-pdf checkup-weekly-zip checkup-keepsake-pdf checkup-reports-zip; do
  printf '%-24s ' "$ep"
  curl -s -m 60 --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
    "http://localhost/api/v1/export/$ep?check=1" | head -c 200
  echo
done

echo "===== 真跑生成 ====="
one csv     "/api/v1/export/csv?pregnancy_id=$PID"
one diary   "/api/v1/export/diary-pdf?pregnancy_id=$PID"
one album   "/api/v1/export/album-pdf?pregnancy_id=$PID"
one albumzip "/api/v1/export/album-weekly-zip?pregnancy_id=$PID"
one ckpdf   "/api/v1/export/checkup-reports-pdf"
one ckzip   "/api/v1/export/checkup-weekly-zip"
one ckkeep  "/api/v1/export/checkup-keepsake-pdf"
one ckraw   "/api/v1/export/checkup-reports-zip"

rm -f /tmp/pj_exp_*
