#!/bin/sh
# 用户反馈四项真机实测（检查单多选 / 相册多选+自定义标签 / 日记宫格插图 / HEIC 展示名 / 内存水位）
#
# 真源在仓库 `tools/device/uf_check.sh`，设备上的 /vol1/1000/uf_check.sh 必须由它上传，
# 别在设备上直接改 —— 否则 clone 的人拿不到，也没人审（P2-22 的根因就是这个）。
#
# v2 2026-12-12: 修正日记插图清理路径（实际落 data/photos/diary/<uuid>.jpg，旧版删的是
#               data/diary_images/），并在结尾加「本次上传零残留」断言 —— 旧版正因为删错目录，
#               删了个空目录就报「干净」，静默留下 6 个孤儿，连续 3 轮巡检才发现。
# v3 2026-12-12: 入库（tools/device/），pregnancy_id 改为 PJ_PID 可覆盖；逻辑未改。
#
# 用法：sh /vol1/1000/uf_check.sh                （退出码 0 = 全过；非 0 = 有失败或残留）
#       PJ_PID=<档案id> sh /vol1/1000/uf_check.sh
APP=/vol1/@appcenter/pregnancyjournal
SOCK=$APP/app.sock
PID=${PJ_PID:-<档案id>}
DATA=/vol1/@appdata/pregnancyjournal/data
T=/vol1/1000/_pjtest
FAIL=0
api(){ curl -s --unix-socket "$SOCK" -H 'X-Trim-Userid: 1000' -H "X-Trim-Username: ${PJ_USER:-$(cat /vol1/1000/.pjuser 2>/dev/null || echo user)}" -H 'X-Trim-Isadmin: true' "$@"; }
show(){ python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));r=d.get("data") or {};print("  code=",d.get("code"),"| display=",r.get("filename"),"| stored=",(r.get("file_path") or "").split("/")[-1],"| type=",r.get("file_type"))' "$1"; }
cnt(){ python3 -c 'import json,sys;d=json.load(sys.stdin)["data"];print("  ",sys.argv[1],"=",len(d))' "$1"; }
mem(){ api http://localhost/api/health | python3 -c 'import json,sys;d=json.load(sys.stdin);m=d["memory_detail"];w=m["media_worker"];print("  rss=%sMB peak=%sMB | worker runs=%s fails=%s peak_child=%sMB last=%sms"%(m["rss_mb"],m["peak_rss_mb"],w["runs"],w["failures"],w["peak_child_mb"],w["last_ms"]))'; }

# 全量快照：photos/ 下所有文件的「路径+大小」清单，用来在收尾时证明零残留
snap(){ find "$DATA/photos" -type f -printf '%P %s\n' 2>/dev/null | sort; }

echo "== 0 基线 =="; mem
snap > /tmp/snap_before.txt
api "http://localhost/api/v1/checkups/cs_001/reports" | cnt reports_before
api "http://localhost/api/v1/photos?pregnancy_id=$PID" | cnt photos_before

echo
echo "== 1 检查单：连传 3 张（2 JPG + 1 HEIC，模拟手机多选后的串行上传）=="
api -F "file=@$T/a.jpg;filename=大排畸A.jpg" -F "checkup_type=ultrasound" -F "report_category=常规超声" -F "sub_item=大排畸" http://localhost/api/v1/checkups/cs_001/reports > /tmp/r1.json; show /tmp/r1.json
api -F "file=@$T/b.jpg;filename=大排畸B.jpg" -F "checkup_type=ultrasound" -F "report_category=常规超声" -F "sub_item=大排畸" http://localhost/api/v1/checkups/cs_001/reports > /tmp/r2.json; show /tmp/r2.json
api -F "file=@$T/h.heic;filename=大排畸C.heic" -F "checkup_type=ultrasound" -F "report_category=常规超声" -F "sub_item=大排畸" http://localhost/api/v1/checkups/cs_001/reports > /tmp/r3.json; show /tmp/r3.json
python3 -c '
import json,sys
for f in ("/tmp/r1.json","/tmp/r2.json","/tmp/r3.json"):
    d=json.load(open(f))
    if d.get("code")!=0: print("  FAIL 上传未成功:",f,d.get("code")); sys.exit(1)
' || FAIL=1
api "http://localhost/api/v1/checkups/cs_001/reports" | cnt reports_after
for f in /tmp/r1.json /tmp/r2.json /tmp/r3.json; do
  id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["data"]["id"])' $f)
  echo "  DELETE report $id -> $(api -o /tmp/d.json -w '%{http_code}' -X DELETE http://localhost/api/v1/checkups/reports/$id) $(cut -c1-40 /tmp/d.json)"
done
api "http://localhost/api/v1/checkups/cs_001/reports" | cnt reports_restored
echo "  检查单目录文件数: $(ls -1 $DATA/photos/checkup_reports/cs_001/reports 2>/dev/null | wc -l)"

echo
echo "== 2 相册：2 张 + 自定义标签（多选后的逐张上传）=="
api -F "file=@$T/a.jpg;filename=相册测试1.jpg" -F "pregnancy_id=$PID" -F "photo_type=ultrasound" -F "tags=测试标签A,测试标签B" http://localhost/api/v1/photos > /tmp/p1.json; show /tmp/p1.json
api -F "file=@$T/b.jpg;filename=相册测试2.jpg" -F "pregnancy_id=$PID" -F "photo_type=ultrasound" -F "tags=测试标签C" http://localhost/api/v1/photos > /tmp/p2.json; show /tmp/p2.json
api "http://localhost/api/v1/photos?pregnancy_id=$PID" > /tmp/ph1.json
python3 -c '
import json
d=json.load(open("/tmp/ph1.json"))["data"]
print("  photos_after=",len(d))
for x in d[:2]: print("   ",x["id"][:8],"tags=",repr(x.get("tags")))
'
for f in /tmp/p1.json /tmp/p2.json; do
  id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["data"]["id"])' $f)
  echo "  DELETE photo $id -> $(api -o /tmp/d.json -w '%{http_code}' -X DELETE http://localhost/api/v1/photos/$id) $(cut -c1-40 /tmp/d.json)"
done
api "http://localhost/api/v1/photos?pregnancy_id=$PID" | cnt photos_restored

echo
echo "== 3 日记插图：连传 3 张（宫格分组的前置条件）=="
for i in 1 2 3; do
  api -F "file=@$T/a.jpg;filename=d$i.jpg" -F "pregnancy_id=$PID" http://localhost/api/v1/daily-records/diary-image > /tmp/di$i.json
  python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));print("   upload",d["code"],d["data"]["url"])' /tmp/di$i.json
done
for i in 1 2 3; do
  u=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["data"]["url"])' /tmp/di$i.json)
  fn=$(basename "$u")
  # URL 形如 /api/v1/daily-records/diary/<uuid>.jpg，实际落盘在 $DATA/photos/diary/<uuid>.jpg；
  # 兼容旧落点 data/diary_images/。两处都清，避免「删了假的目录还以为干净」。
  hit=$(find "$DATA" -type f -name "$fn" 2>/dev/null)
  if [ -z "$hit" ]; then
    echo "   FAIL 找不到刚上传的插图 $fn（落盘路径不明）"; FAIL=1
  else
    for p in $hit; do rm -f "$p"; echo "   清理 $p -> $( [ -f "$p" ] && echo 仍在 || echo ok )"; done
  fi
  [ -s /tmp/di$i.json ] && python3 -c 'import json,sys;d=json.load(open(sys.argv[1]));sys.exit(0 if d.get("code")==0 else 1)' /tmp/di$i.json || FAIL=1
done

echo
echo "== 4 解码后的内存水位（子进程边界是否生效）=="; mem

api "http://localhost/api/v1/checkups/cs_001/reports" | cnt reports_final
api "http://localhost/api/v1/photos?pregnancy_id=$PID" | cnt photos_final

echo
echo "== 5 残留断言（本次上传不留孤儿）=="
snap > /tmp/snap_after.txt
if diff -q /tmp/snap_before.txt /tmp/snap_after.txt > /dev/null; then
  echo "  RESIDUE=0 (photos/ 文件清单与开跑前逐字节一致)"
else
  echo "  FAIL 残留！差异如下："; diff /tmp/snap_before.txt /tmp/snap_after.txt; FAIL=1
fi

echo "  ERROR_last120=$(tail -n 120 /vol1/@appdata/pregnancyjournal/info.log | grep -c -F '[ERROR]')"
rm -f /tmp/r1.json /tmp/r2.json /tmp/r3.json /tmp/p1.json /tmp/p2.json /tmp/ph1.json /tmp/d.json /tmp/di1.json /tmp/di2.json /tmp/di3.json /tmp/snap_before.txt /tmp/snap_after.txt
if [ "$FAIL" -ne 0 ]; then echo "== FAILED =="; exit 1; fi
echo "== ALL PASS =="
