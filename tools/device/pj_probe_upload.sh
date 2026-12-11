#!/sh
# 上传稳定性探针：同一张 5.8MB JPEG 连传 3 次，验证内容去重、缩略图复用，然后清掉自己建的记录。
# 用法：PJ_USER=<账号> PID=<档案id> FILE=<设备上的图片路径> sh pj_probe_upload.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"
: "${FILE:?需要 FILE}"
P=$(awk '/VmRSS/{print $2}' /proc/"$(pgrep -f 'pregnancyjournal.*node.*server.js' | head -1)"/status 2>/dev/null)
echo "before_rss_kb=$P  源文件=$(wc -c < "$FILE" | tr -d ' ')B"
before_n=$(curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
  "http://localhost/api/v1/photos?pregnancy_id=$PID" | grep -o '"id":"[^"]*"' | wc -l | tr -d ' ')
echo "上传前照片条数=$before_n"

IDS=''
for i in 1 2 3; do
  t0=$(date +%s%N)
  out=$(curl -s -m 120 -X POST --unix-socket "$SOCK" \
    -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
    -F "file=@$FILE" -F "pregnancy_id=$PID" -F "photo_type=maternity" -F "note=pj-stab-test" \
    "http://localhost/api/v1/photos")
  t1=$(date +%s%N)
  ms=$(( (t1 - t0) / 1000000 ))
  id=$(printf '%s' "$out" | grep -o '"id":"[^"]*"' | head -1 | cut -d'"' -f4)
  code=$(printf '%s' "$out" | sed -n 's/.*"code":\([-0-9]\{1,\}\).*/\1/p' | head -1)
  echo "第$i 次: code=$code id=$id 耗时=${ms}ms"
  IDS="$IDS $id"
done

echo "--- 上传后照片条数 ---"
curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
  "http://localhost/api/v1/photos?pregnancy_id=$PID" | grep -o '"id":"[^"]*"' | wc -l | tr -d ' '

echo "--- 清理测试记录 ---"
for id in $IDS; do
  [ -z "$id" ] && continue
  curl -s -X DELETE --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
    "http://localhost/api/v1/photos/$id" | head -c 100
  echo
done
echo "--- 清理后照片条数（应回到 $before_n） ---"
curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
  "http://localhost/api/v1/photos?pregnancy_id=$PID" | grep -o '"id":"[^"]*"' | wc -l | tr -d ' '
sleep 2
P2=$(awk '/VmRSS/{print $2}' /proc/"$(pgrep -f 'pregnancyjournal.*node.*server.js' | head -1)"/status 2>/dev/null)
echo "after_rss_kb=$P2"
