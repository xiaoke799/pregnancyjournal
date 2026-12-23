#!/bin/sh
# 本轮巡检主脚本（在 NAS 上执行，随仓库版本化）。
# 用法：sh round_check.sh [pregnancy_id] | sh round_check.sh --selftest
# ⚠️ 第 1 个参数是**档案 id**（`/api/v1/pregnancies/active` 的 `data.id`），不是进程 pid。
#    传 pid 的后果（2026-12-10 真踩过）：/dashboard 打「pregnancy not found」的 WARN、
#    CSV 只回 68B 表头，而接口 code 仍是 0 —— 看着绿、其实测的是不存在的档案。
# 判据：health ok / 22 条模板接口 code:0 / CSV 200 / 日志无新增 ERROR /
#       磁盘 可用<3GiB 或 使用率>=90% 记红灯（整数运算，不依赖 bc）/
#       每轮打印备份 rows 与库盘对账（photos+media）的 ORPHAN，孤儿只报不删。
APP=/vol1/@appcenter/pregnancyjournal
SOCK=$APP/app.sock
L=/vol1/@appdata/pregnancyjournal/info.log
BKDIR=/vol1/@appshare/pregnancyjournal/backups
api() { curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H 'X-Trim-Isadmin: true' "$@"; }

# 磁盘判红：整数运算，**不许依赖 bc**。
# 真机现场（2026-12-09）：fnOS 上没有 bc，老脚本 `echo "$AVAIL_G < 3" | bc 2>/dev/null || echo 0`
# 在 bc 缺失时永远得到 0 —— 可用 2.5G 也不会判红。这是「量具假绿」，比没有检查更危险。
# 阈值：可用 < 3 GiB（3*1024*1024 KB）或使用率 >= 90%，任一命中即红。
DISK_RED_LIMIT_KB=3145728
disk_red() { # $1=可用KB $2=使用率%  → 打印 RED / OK
  if [ "$1" -lt "$DISK_RED_LIMIT_KB" ] || [ "$2" -ge 90 ]; then echo RED; else echo OK; fi
}
if [ "$1" = "--selftest" ]; then
  self=0
  case_check() { got=$(disk_red "$2" "$3"); if [ "$got" = "$4" ]; then echo "  ok  $1"; else echo "  FAIL $1 got=$got want=$4"; self=1; fi; }
  case_check "可用 2.4G / 85% 必须红" 2516582 85 RED
  case_check "可用 3.6G / 85% 正常" 3774873 85 OK
  case_check "可用 4.0G / 91% 必须红（使用率优先）" 4194304 91 RED
  [ "$self" -eq 0 ] || exit 1
  echo "SELFTEST_OK"
  exit 0
fi

# 档案 id 不写死：优先取参数，其次从 /pregnancies/active 读，读不到才报错退出
P="$1"
if [ -z "$P" ]; then
  P=$(api http://localhost/api/v1/pregnancies/active | python3 -c 'import json,sys
try:
    d=json.load(sys.stdin).get("data") or {}
    print(d.get("id") or "")
except Exception:
    print("")')
fi
if [ -z "$P" ]; then
  echo "FAIL: 取不到 active pregnancy_id（先确认 /pregnancies/active 返回 data.id）"
  exit 2
fi

echo "=== 装机文件 md5（应与本地 app/ 同名文件一致）==="
md5sum "$APP/ui/index.html" "$APP/server/node/server.js" "$APP/server/node/routes/export.js" "$APP/server/node/middleware/auth.js"
echo "assets=$(ls "$APP/ui/assets" | wc -l)"
echo "ui_mtime=$(stat -c%y "$APP/ui/index.html" | cut -d. -f1)"

echo
echo "=== 磁盘水位 ==="
DF=$(df -h /vol1 | tail -1)
echo "$DF"
AVAIL_KB=$(df -P /vol1 | awk 'NR==2{print $4}')
AVAIL_G=$(awk -v k="$AVAIL_KB" 'BEGIN{printf "%.1f", k/1048576}')
USE_PCT=$(df -P /vol1 | awk 'NR==2{gsub("%","",$5); print $5+0}')
DISK_RED=0
if [ "$(disk_red "$AVAIL_KB" "$USE_PCT")" = "RED" ]; then
  echo "RED: 磁盘水位（可用 ${AVAIL_G}G / 使用 ${USE_PCT}%）"
  DISK_RED=1
else
  echo "OK: 磁盘水位（可用 ${AVAIL_G}G / 使用 ${USE_PCT}%）"
fi
du -sh /vol1/1000/pj-install-backup-* /vol1/@appshare/pregnancyjournal/backups/* 2>/dev/null

echo
echo "=== 备份清单（rows 读自 data.json 的 tables，不看目录 mtime）==="
# ⚠️ data.json 顶层是 version/exported_at/tables/file_manifest/_file_map，
#    **行数据在 `tables` 这一层**。第一版脚本在顶层直接 `sum(len(v) for v in d.values())`
#    ⇒ 一份 160 行的备份打印 rows=0（看起来像空备份）。这种「数错了还像证据」的列，
#    必须跟已知值对一次（12-09 11:12 那份 = 160 行）才算数。
for d in /vol1/@appshare/pregnancyjournal/backups/*/; do
  [ -d "$d" ] || continue
  n=$(basename "$d")
  if [ -f "$d/data.json" ]; then
    r=$(python3 -c 'import json,sys
try:
    d=json.load(open(sys.argv[1]))
    t=d.get("tables")
    if not isinstance(t,dict): t=d
    print(sum(len(v) for v in t.values() if isinstance(v,list)))
except Exception:
    print("BAD_JSON")' "$d/data.json" 2>/dev/null)
    ea=$(python3 -c 'import json,sys
try: print(json.load(open(sys.argv[1])).get("exported_at") or "-")
except Exception: print("-")' "$d/data.json" 2>/dev/null)
    echo "  $n rows=$r exported_at=$ea size=$(du -sh "$d" 2>/dev/null | cut -f1)"
  else
    echo "  $n NO_DATA_JSON size=$(du -sh "$d" 2>/dev/null | cut -f1)"
  fi
done

echo
echo "=== 库盘对账（photos + media + 检查单外键，只读）==="
# 老口径只扫 photos，media/ 下 390MB 孤儿连续多轮报 ORPHAN 0（假绿）。
# 这里每轮都跑，孤儿只能被看见、不能自动删：删不删由人拍板。
# ⚠️ 2026-12-10（F5）：还要看 DANGLING_REPORTS —— 检查单挂在排期条目 id 上，
#    排期删条目/改 id 后报告会静默失联（文件在、库行在、永远点不开），只数文件看不见。
NODE_BIN=/var/apps/nodejs_v22/target/bin/node
if [ -x "$NODE_BIN" ] && [ -f /vol1/1000/recon.js ]; then
  RECON_OUT=$("$NODE_BIN" /vol1/1000/recon.js 2>&1)
  echo "$RECON_OUT" | grep -E 'DISK_FILES|DANGLING|ORPHAN|^  !' | head -20
  DR=$(echo "$RECON_OUT" | grep -E '^DANGLING_REPORTS=' | sed 's/.*=//')
  case "$DR" in
    ''|*[!0-9]*) echo "RED: DANGLING_REPORTS 未产出（检查单外键没对账，不许当成 0）" ;;
    0) echo "检查单外键 DANGLING_REPORTS=0 OK" ;;
    *) echo "RED: 检查单外键悬空 $DR 条（报告挂在已不存在的产检/排期条目上）" ;;
  esac
else
  echo "SKIP: 缺 $NODE_BIN 或 /vol1/1000/recon.js（本轮未对账，不许当成 0 孤儿）"
fi

echo
echo "=== 接口抽测（模板 22 条）==="
BAD=0
IFACE_BAD=0
# 磁盘 RED 必须真计入退出码（2026-12-24 上线前测试发现：此前只打印 RED、exit 仍 0 ⇒ 假绿）
[ "$DISK_RED" -eq 0 ] || BAD=$((BAD+1))
for u in \
 "/api/v1/pregnancies/active" \
 "/api/v1/dashboard?pregnancy_id=$P" \
 "/api/v1/daily-records?pregnancy_id=$P" \
 "/api/v1/diaries?pregnancy_id=$P" \
 "/api/v1/photos?pregnancy_id=$P" \
 "/api/v1/checkups?pregnancy_id=$P" \
 "/api/v1/checkup-schedule?pregnancy_id=$P" \
 "/api/v1/diet/food-safety" \
 "/api/v1/diet/food-safety/search?keyword=%E7%89%9B%E5%A5%B6" \
 "/api/v1/checklists?pregnancy_id=$P" \
 "/api/v1/contractions/sessions?pregnancy_id=$P" \
 "/api/v1/fetal-movements/sessions?pregnancy_id=$P" \
 "/api/v1/dose-plans?pregnancy_id=$P" \
 "/api/v1/reminders?pregnancy_id=$P" \
 "/api/v1/app-config" \
 "/api/v1/app-config/paths" \
 "/api/v1/storage-info" \
 "/api/v1/permission-status" \
 "/api/v1/logs?limit=3" \
 "/api/v1/export/backups" \
 "/api/v1/restore-code/status" ; do
  body=$(api "http://localhost$u")
  code=$(printf '%s' "$body" | python3 -c 'import json,sys
try:
    print(json.load(sys.stdin).get("code"))
except Exception:
    print("NON-JSON")' 2>/dev/null)
  [ "$code" = "0" ] || { IFACE_BAD=$((IFACE_BAD+1)); BAD=$((BAD+1)); }
  printf '  %-6s %s\n' "$code" "${u%%\?*}"
done
api -o /tmp/e.csv -w '  CSV=%{http_code} %{size_download}B\n' "http://localhost/api/v1/export/csv?pregnancy_id=$P"
echo "  接口非 code:0 数量=$IFACE_BAD"

echo
echo "=== 日志 ERROR（必须 -F：'[ERROR]' 不加 -F 是字符类，会假报上万条）==="
echo "ERROR_total=$(grep -a -c -F '[ERROR]' "$L")"
echo "ERROR_last120=$(tail -n 120 "$L" | grep -a -c -F '[ERROR]')"
tail -n 120 "$L" | grep -a -F '[WARN ]' | tail -3
echo
echo "=== health ==="
api http://localhost/api/health
echo
rm -f /tmp/e.csv
echo
echo "=== 备份保留策略（用户拍板：≤3 份 且 ≤1.2G）==="
NB=$(ls -d "$BKDIR"/backup_* 2>/dev/null | wc -l | tr -d ' ')
NBYTES=$(du -sb "$BKDIR" 2>/dev/null | cut -f1)
echo "BACKUPS=$NB BYTES=$NBYTES"
if [ "${NB:-0}" -gt 3 ] || [ "${NBYTES:-0}" -gt 1288490188 ]; then
  echo "BACKUP_POLICY=RED（超限，只允许删本任务自己造的旧份）"; BAD=$((BAD+1))
else
  echo "BACKUP_POLICY=OK"
fi

echo
echo "=== 页面目验桥（7799，挂了就自愈拉起）==="
BR=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7799/api/health 2>/dev/null)
if [ "$BR" != "200" ]; then
  nohup python3 /vol1/1000/pjbridge21.py >/tmp/pjbridge.log 2>&1 &
  sleep 3
  BR=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:7799/api/health 2>/dev/null)
  echo "BRIDGE=RESTARTED($BR)"
else
  echo "BRIDGE=OK(200)"
fi
[ "$BR" = "200" ] || { echo "BRIDGE=RED（页面目验将无法进行）"; BAD=$((BAD+1)); }
[ "$BAD" -eq 0 ] || exit 1
