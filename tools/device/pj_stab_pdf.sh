#!/bin/sh
# 重负载稳定性：3 并发 × 2 轮 6.3MB 纪念相册 PDF，观察 RSS 是否单调上涨（泄漏）。
# 用法：PJ_USER=<账号> PID=<档案id> sh pj_stab_pdf.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"

mem() {
  curl -s -m 10 --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" \
    -H 'X-Trim-Isadmin: true' http://localhost/api/health |
    sed -n 's/.*"memory":"\([^"]*\)".*/\1/p'
}

echo "baseline=$(mem)"
for round in 1 2; do
  for i in 1 2 3; do
    curl -s -m 240 -o "/tmp/pj_pdf_${round}_$i.pdf" -w "round$round-$i http=%{http_code} bytes=%{size_download} t=%{time_total}s\n" \
      --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
      "http://localhost/api/v1/export/album-pdf?pregnancy_id=$PID" &
  done
  wait
  echo "after_round$round=$(mem)"
done
head -c 4 /tmp/pj_pdf_1_1.pdf; echo '  <- 文件头应为 %PDF'
rm -f /tmp/pj_pdf_*.pdf
echo "final=$(mem)"
