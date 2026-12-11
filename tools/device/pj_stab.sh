#!/bin/sh
# 稳定性探针：基线 → 顺序 → 并发 → 事后。只读接口，不改数据。
# 用法：PJ_USER=<账号> PID=<档案id> [N=每次接口次数] [P=并发] sh pj_stab.sh
SOCK=/vol1/@appcenter/pregnancyjournal/app.sock
: "${PJ_USER:?需要 PJ_USER}"
: "${PID:?需要 PID}"
N=${N:-30}
P=${P:-15}
OUT=/tmp/pj_stab_$$.txt
: > "$OUT"

PID_APP=$(pgrep -f 'pregnancyjournal.*node.*server.js' | head -1)

snap() {  # snap <标签>
  tag=$1
  h=$(curl -s -m 10 --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' http://localhost/api/health)
  rss=$(printf '%s' "$h" | sed -n 's/.*"memory":"\([^"]*\)".*/\1/p')
  st=$(printf '%s' "$h" | sed -n 's/.*"status":"\([^"]*\)".*/\1/p')
  hp=$(printf '%s' "$h" | sed -n 's/.*"pid":\([0-9]*\).*/\1/p')
  [ -n "$hp" ] && PID_APP=$hp
  fd=$(ls /proc/"$PID_APP"/fd 2>/dev/null | wc -l | tr -d ' ')
  thr=$(ls /proc/"$PID_APP"/task 2>/dev/null | wc -l | tr -d ' ')
  rss_kb=$(awk '/VmRSS/{print $2}' /proc/"$PID_APP"/status 2>/dev/null)
  echo "[$tag] status=$st rss(health)=$rss rss(proc)=${rss_kb}KB fd=$fd threads=$thr pid=$PID_APP"
}

PATHS="/api/health /api/v1/photos?pregnancy_id=$PID /api/v1/dashboard?pregnancy_id=$PID /api/v1/daily-records?pregnancy_id=$PID /api/v1/checkup-schedule?pregnancy_id=$PID /api/v1/diet/food-safety/search?keyword=%E7%89%9B%E5%A5%B6"

echo "===== 基线 ====="
snap baseline
echo "APP_PID=$PID_APP CPU 核数=$(nproc) 内存总=$(awk '/MemTotal/{print int($2/1024)}' /proc/meminfo)MB"

echo "===== 顺序基线（每接口 1 次） ====="
for p in $PATHS; do
  r=$(curl -s -m 30 -o /dev/null -w '%{http_code} %{time_total}' --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' "http://localhost$p")
  printf '%-62s %s\n' "$p" "$r"
done

echo "===== 并发压测 N=$N/接口 P=$P ====="
t0=$(date +%s)
for p in $PATHS; do
  seq 1 "$N" | xargs -P "$P" -I{} curl -s -m 30 -o /dev/null -w "%{http_code} %{time_total} $p\n" \
    --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: $PJ_USER" -H 'X-Trim-Isadmin: true' \
    "http://localhost$p" >> "$OUT"
done
t1=$(date +%s)
echo "并发总耗时 $((t1-t0))s，样本 $(wc -l < "$OUT") 条"

awk '{ n++; code[$1]++; t=$2; s+=t; if (t>mx) mx=t; a[n]=t }
END {
  for (i=1;i<=n;i++) for (j=i+1;j<=n;j++) if (a[j]<a[i]) { tt=a[i]; a[i]=a[j]; a[j]=tt }
  p50=a[int(n*0.5)+1]; p95=a[int(n*0.95)+1]; p99=a[int(n*0.99)+1];
  printf "总数=%d 平均=%.3fs P50=%.3fs P95=%.3fs P99=%.3fs 最大=%.3fs\n", n, s/n, p50, p95, p99, mx;
  for (c in code) printf "http %s: %d 次\n", c, code[c];
}' "$OUT"

echo "===== 事后 ====="
sleep 3
snap after

echo "===== 日志 ERROR 增量 ====="
grep -c -a '[ERROR]' /vol1/@appdata/pregnancyjournal/data/info.log 2>/dev/null || echo 0
rm -f "$OUT"
