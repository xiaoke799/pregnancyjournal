#!/bin/sh
# 恢复闸门真机实测（错码应 403、对码 200、行数/文件数/关键数据不变）。
# 真源在仓库 tools/device/restore41.sh —— 设备上的 /vol1/1000/restore41.sh 只能由它上传，别在设备上私改。
# 用法：sh /vol1/1000/restore41.sh
#
# 🔴 L-113 现场（2026-12-12 17:20 轮）：export_check.sh 末尾 POST /backup 造 1 份，
#    本脚本第 1 步再造 1 份 —— 两个「只读验收」脚本合起来把备份从 2 份顶到 4 份 / 256MB，
#    round_check 当场 BACKUP_POLICY=RED、df 从 76% 掉到 79%。
#    所以第 1 步改成「有备份就复用最新的一份」，默认不再无条件新建 —— 否则每轮闭环
#    稳定 +1 份，两三轮就把 3 份上限吃掉（备份是 380MB 级别的目录，不是小文件）。
#      PJ_REUSE_BACKUP=0  强制新建（要验「新建备份」链路时才这么用；那条链路由 export_check 的备份节覆盖）
#      PJ_BK_MAX_AGE=1800 只复用 30 分钟内的备份（>0 才限龄；默认 0 = 任意龄期都复用最新一份）
#    新建出来的那份路径会打到 stdout（NEWBK=...），由调用方按 prune_backups.sh 显式回收。
APP=/vol1/@appcenter/pregnancyjournal
SOCK=$APP/app.sock
PID=${PJ_PID:-<档案id>}
ROW=7dd08729-6da9-4610-99c2-02d03477385d
DATA=/vol1/@appdata/pregnancyjournal/data
BKDIR=/vol1/@appshare/pregnancyjournal/backups
REUSE=${PJ_REUSE_BACKUP:-1}
MAX_AGE=${PJ_BK_MAX_AGE:-0}
# 恢复码不写死在脚本里（2026-12-09 用户拍板）：优先环境变量，回落到 NAS 上 600 权限的 .pjsecret
if [ -z "$RESTORE_CODE" ] && [ -f /vol1/1000/.pjsecret ]; then . /vol1/1000/.pjsecret; fi
if [ -z "$RESTORE_CODE" ]; then echo "ABORT: RESTORE_CODE 未设置（见 /vol1/1000/.pjsecret）"; exit 2; fi
api() {
  curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H 'X-Trim-Username: user' \
    -H 'X-Trim-Isadmin: true' -H 'Content-Type: application/json' "$@"
}
policy() {
  NB=$(ls -1d "$BKDIR"/backup_* 2>/dev/null | wc -l)
  NBYTES=$(du -sb "$BKDIR" 2>/dev/null | cut -f1)
  echo "  备份份数=$NB 总量=${NBYTES:-0}B（上限 3 份 / 1288490188B）"
  if [ "${NB:-0}" -gt 3 ] || [ "${NBYTES:-0}" -gt 1288490188 ]; then echo "  备份已超上限 —— 先用 prune_backups.sh 回收本轮自己造的那份"; fi
}

echo "== 0. 恢复前基线 =="
df -h /vol1 | tail -1
api "http://localhost/api/v1/pregnancies/active" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("pid", d["id"], "due", d["due_date"], "lmp", d["last_period_date"])'
api "http://localhost/api/v1/photos?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("photos", len(d), "videos", sum(1 for x in d if x.get("media_type")=="video"))'
api "http://localhost/api/v1/contractions/sessions?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("sessions", len(d), "null_end", sum(1 for x in d if not x.get("end_time")))'
api "http://localhost/api/v1/daily-records?pregnancy_id=$PID&page_size=1" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("daily_total", d.get("total"))'
echo "检查单下载(恢复前): $(api -o /tmp/pre.pdf -w '%{http_code} %{size_download}B' http://localhost/api/v1/checkups/reports/$ROW/download) md5=$(md5sum /tmp/pre.pdf | cut -d' ' -f1)"

echo
echo "== 1. 取得还原用备份（默认复用最新的一份，不再无条件新建） =="
LATEST=$(ls -1d "$BKDIR"/backup_* 2>/dev/null | sort | tail -1)
AGE=999999
if [ -n "$LATEST" ]; then AGE=$(( $(date +%s) - $(stat -c %Y "$LATEST" 2>/dev/null || echo 0) )); fi
if [ "$REUSE" = "1" ] && [ -n "$LATEST" ] && { [ "$MAX_AGE" = "0" ] || [ "$AGE" -le "$MAX_AGE" ]; }; then
  NEWBK=$LATEST
  echo "  REUSE 最新备份（${AGE}s 前）: $NEWBK  $(du -sh "$NEWBK" | cut -f1)"
else
  api -X POST http://localhost/api/v1/backup -d '{}' -o /tmp/bk.json -w 'HTTP=%{http_code}\n'
  python3 - <<'PY'
import json
d=json.load(open('/tmp/bk.json'))
print('  code=',d.get('code'),' dir=',d.get('dir') or d.get('backup_dir'),' msg=',str(d.get('message') or '')[:80])
PY
  NEWBK=$(ls -1d "$BKDIR"/backup_* 2>/dev/null | sort | tail -1)
  echo "  CREATED 新备份: $NEWBK  $(du -sh "$NEWBK" | cut -f1)"
  echo "NEWBK=$NEWBK  # 本轮自己造的，收尾请用 prune_backups.sh 显式回收"
fi
policy
df -h /vol1 | tail -1

echo
echo "== 2. 错码恢复（应 403 + 剩余次数） =="
code=$(api -o /tmp/rs_bad.json -w '%{http_code}' -X POST http://localhost/api/v1/restore -d '{"dir":"'"$NEWBK"'","restore_code":"wrong2026"}')
echo "HTTP=$code body=$(cat /tmp/rs_bad.json)"

echo
echo "== 3. 对码恢复（应 200） =="
code=$(api -o /tmp/rs_ok.json -w '%{http_code}' -X POST http://localhost/api/v1/restore -d '{"dir":"'"$NEWBK"'","restore_code":"'"$RESTORE_CODE"'"}')
echo "HTTP=$code raw=$(cat /tmp/rs_ok.json | cut -c1-300)"

echo
echo "== 4. 恢复后（不重启）检查单可用性（L-076 回归） =="
python3 - <<'PY'
import sqlite3
c=sqlite3.connect('/vol1/@appdata/pregnancyjournal/data/pregnancyjournal.db')
for r in c.execute("select id,checkup_id,file_path from checkup_report"):
    print('  row',r[0],'checkup',r[1],'->',r[2])
PY
echo "  磁盘文件: $(ls -l $DATA/photos/checkup_reports/ 2>/dev/null | tail -2 | tr '\n' ' ')"
echo "  下载(恢复后): $(api -o /tmp/post.pdf -w '%{http_code} %{size_download}B' http://localhost/api/v1/checkups/reports/$ROW/download) md5=$(md5sum /tmp/post.pdf | cut -d' ' -f1)"

echo
echo "== 5. 恢复后数据核对 =="
api "http://localhost/api/v1/pregnancies/active" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("pid", d["id"], "due", d["due_date"], "lmp", d["last_period_date"])'
api "http://localhost/api/v1/photos?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("photos", len(d), "videos", sum(1 for x in d if x.get("media_type")=="video"))'
api "http://localhost/api/v1/contractions/sessions?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("sessions", len(d), "null_end", sum(1 for x in d if not x.get("end_time")))'
api "http://localhost/api/v1/daily-records?pregnancy_id=$PID&page_size=1" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("daily_total", d.get("total"))'
api "http://localhost/api/v1/diaries?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("diaries", d.get("total"))'
api "http://localhost/api/v1/checkups?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("checkups", d.get("total"))'
api "http://localhost/api/v1/checklists?pregnancy_id=$PID" | python3 -c 'import json,sys; d=json.load(sys.stdin)["data"]; print("checklists", len(d))'
api "http://localhost/api/v1/export/csv?pregnancy_id=$PID" -o /tmp/e.csv -w 'CSV=%{http_code} %{size_download}B\n'
api "http://localhost/api/v1/export/album-pdf?pregnancy_id=$PID" -o /tmp/e.pdf -w 'albumPDF=%{http_code} %{size_download}B\n'
echo "ERROR_last120=$(tail -n 120 /vol1/@appdata/pregnancyjournal/info.log | grep -c -F '[ERROR]')"

rm -f /tmp/pre.pdf /tmp/post.pdf /tmp/rs_bad.json /tmp/rs_ok.json /tmp/e.csv /tmp/e.pdf /tmp/bk.json
echo "== done =="
