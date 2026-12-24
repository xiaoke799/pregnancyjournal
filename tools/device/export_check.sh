#!/bin/sh
# 导出链路真机实测（懒加载改造后必须重跑：pdfkit / pdf-lib / archiver 改成首次调用才 require，
# 任何一条导出路径挂掉都说明「省内存」是用功能换的）。
# 真源在仓库 tools/device/export_check.sh —— 设备上的 /vol1/1000/export_check.sh 只能由它上传，别在设备上私改。
# 用法：sh /vol1/1000/export_check.sh
#      PJ_BACKUP=0 sh /vol1/1000/export_check.sh   ← 跳过第 4 节的 POST /backup
#
# 🔴 L-113 现场（2026-12-12 17:20 轮）：本脚本第 4 节 POST /backup 造 1 份，
#    restore41.sh 第 1 步再造 1 份 → 备份 2 份顶到 4 份 / 256MB，BACKUP_POLICY 当场 RED。
#    所以备份那一节做成可关：和恢复类脚本同轮跑时传 PJ_BACKUP=0，只由恢复脚本（或专门的一轮）建备份。
APP=/vol1/@appcenter/pregnancyjournal
SOCK=$APP/app.sock
PID=${PJ_PID:-<档案id>}
OUT=/vol1/1000/_pjtest/export
FAIL=0
mkdir -p "$OUT"
api(){ curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H 'X-Trim-Username: user' -H 'X-Trim-Isadmin: true' "$@"; }
mem(){ api http://localhost/api/health | python3 -c 'import json,sys;d=json.load(sys.stdin);m=d["memory_detail"];print("  rss=%sMB peak=%sMB"%(m["rss_mb"],m["peak_rss_mb"]))'; }

# $1=名字 $2=路径 $3=期望魔数（pdf 或 zip） $4=期望字节（空=不比）
probe(){ # $1=$1
  name=$1; url=$2; magic=$3; want=$4
  code=$(api -o "$OUT/$name.bin" -w '%{http_code}' "$url")
  size=$(wc -c < "$OUT/$name.bin" 2>/dev/null || echo 0)
  head4=$(head -c 4 "$OUT/$name.bin" 2>/dev/null | od -An -c | tr -d ' \n')
  got=""
  case "$magic" in
    pdf) case "$head4" in *%P*D*F*) got=OK;; esac ;;
    zip) case "$head4" in *P*K*) got=OK;; esac ;;
  esac
  ok=OK
  [ "$code" = "200" ] || ok=FAIL
  # magic 为空表示这条不是二进制产物（CSV 对照项），不校验魔数
  if [ -n "$magic" ] && [ -z "$got" ]; then ok=FAIL; fi
  if [ -n "$want" ] && [ "$size" != "$want" ]; then ok="FAIL(size=$size want=$want)"; fi
  printf "  %-26s HTTP=%s bytes=%-9s magic=%s  → %s\n" "$name" "$code" "$size" "${head4:-none}" "$ok"
  [ "$ok" = "OK" ] || FAIL=1
}

echo "== 0 导出前内存 =="; mem
echo "== 1 PDF 导出（pdfkit / pdf-lib） =="
probe diary-pdf        "http://localhost/api/v1/export/diary-pdf?pregnancy_id=$PID" pdf ""
probe album-pdf        "http://localhost/api/v1/export/album-pdf?pregnancy_id=$PID" pdf ""
probe checkup-reports-pdf "http://localhost/api/v1/export/checkup-reports-pdf?pregnancy_id=$PID" pdf ""
probe checkup-keepsake-pdf "http://localhost/api/v1/export/checkup-keepsake-pdf?pregnancy_id=$PID" pdf ""
echo "== 2 ZIP 导出（archiver） =="
probe album-weekly-zip "http://localhost/api/v1/export/album-weekly-zip?pregnancy_id=$PID" zip ""
probe checkup-weekly-zip "http://localhost/api/v1/export/checkup-weekly-zip?pregnancy_id=$PID" zip ""
probe checkup-reports-zip "http://localhost/api/v1/export/checkup-reports-zip?pregnancy_id=$PID" zip ""
echo "== 3 CSV（不走重依赖，作对照） =="
# 🔴 2026-12-24 多角度测试：原先这里把 CSV 期望字节写死 1145，真机记录涨到 5 行 / 1748B 后
#    明明 HTTP 200 且表头+数据齐全却判 FAIL（假红）。改为结构校验：UTF-8 BOM + 首行表头
#    含「日期,体重(kg),胸围(cm)」+ 至少 1 个换行；数据增长不再算失败。
probe csv "http://localhost/api/v1/export/csv?pregnancy_id=$PID" "" ""
python3 - "$OUT/csv.bin" <<'PY'
import sys
b = open(sys.argv[1], 'rb').read()
bom = b.startswith(b'\xef\xbb\xbf')
head = '日期,体重(kg),胸围(cm)'.encode('utf-8') in b.split(b'\n', 1)[0]
lines = b.count(b'\n')
ok = bom and head and lines >= 1
print('  csv 结构校验             BOM=%s header=%s lines=%d bytes=%d  → %s' % (
    'OK' if bom else 'MISSING', 'OK' if head else 'BAD', lines, len(b), 'OK' if ok else 'FAIL'))
sys.exit(0 if ok else 1)
PY
[ $? -eq 0 ] || FAIL=1
if [ "${PJ_BACKUP:-1}" = "1" ]; then
  echo "== 4 备份（POST /backup，走 archiver） =="
  code=$(api -o "$OUT/backup.json" -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "http://localhost/api/v1/backup")
  python3 - "$code" "$OUT/backup.json" <<'PY'
import json,sys
code=sys.argv[1]
d=json.load(open(sys.argv[2]))
r=d.get("data") or {}
print("  backup                 HTTP=%s code=%s rows=%s files=%s"%(code,d.get("code"),r.get("total_rows"),len(r.get("files") or [])))
sys.exit(0 if (code=="200" and d.get("code")==0) else 1)
PY
  [ $? -eq 0 ] || FAIL=1
else
  echo "== 4 备份：SKIP（PJ_BACKUP=0，同轮已有恢复脚本建/复用备份） =="
  echo "  NB=$(ls -1d /vol1/@appshare/pregnancyjournal/backups/backup_* 2>/dev/null | wc -l)  (本脚本未新建备份)"
fi
echo "== 5 导出后内存（应看到上涨，属正常峰值） =="; mem
if [ "$FAIL" -eq 0 ]; then echo "EXPORT_ALL_PASS"; else echo "EXPORT_HAS_FAIL"; fi
exit $FAIL
