#!/bin/sh
# 装后清理：整树对照 → 删解包临时 → 安装备份只留最新 1 份。
# 用法：sh clean_tmp.sh [保留的安装备份时间戳；缺省=自动取目录名排序最后一份]
# 纪律：只碰 pjfpk 与 pj-install-backup-*；@appshare 下的用户备份只读不删。
APP=/vol1/@appcenter/pregnancyjournal
PAY=${PJ_WORK:-/vol1/1000/pjfpk}/payload
TMP=/tmp/pj_clean.$$.md5

echo "=== 全量整树对照（安装目录 vs 包内 payload，排除 node_modules）==="
python3 /vol1/1000/tree_md5.py "$APP" node_modules > "$TMP.a" 2>/dev/null
python3 /vol1/1000/tree_md5.py "$PAY" node_modules > "$TMP.b" 2>/dev/null
echo "行数: 安装 $(wc -l < "$TMP.a") / payload $(wc -l < "$TMP.b")"
tr -d '\r' < "$TMP.a" | sort > "$TMP.a2"
tr -d '\r' < "$TMP.b" | sort > "$TMP.b2"
D=$(diff "$TMP.a2" "$TMP.b2" | tee "$TMP.d" | wc -l)
echo "diff 行数: $D"
head -5 "$TMP.d" 2>/dev/null

KEEP="$1"
if [ -z "$KEEP" ]; then
  KEEP=$(ls -d /vol1/1000/pj-install-backup-* 2>/dev/null | sort | tail -1 | sed 's#.*/pj-install-backup-##')
fi
echo
echo "=== 清理前 ==="
du -sh /vol1/1000/pjfpk /vol1/1000/pj-install-backup-* /vol1/1000/pregnancyjournal_v0.0.38.fpk 2>/dev/null
echo "=== 清理：保留安装备份 $KEEP，删解包临时 ==="
[ -d "${PJ_WORK:-/vol1/1000/pjfpk}" ] && rm -rf "${PJ_WORK:-/vol1/1000/pjfpk}"
for d in /vol1/1000/pj-install-backup-*; do
  case "$d" in
    *pj-install-backup-*) : ;;
    *) continue ;;
  esac
  case "$d" in
    *"$KEEP") echo "keep $d" ;;
    *) echo "rm   $d"; rm -rf "$d" ;;
  esac
done
echo
echo "=== 清理后 ==="
du -sh /vol1/1000/pj-install-backup-* /vol1/1000/pregnancyjournal_v0.0.38.fpk /vol1/@appshare/pregnancyjournal/backups/* 2>/dev/null
df -h /vol1 | tail -1
rm -f "$TMP.a" "$TMP.a2" "$TMP.b" "$TMP.b2" "$TMP.d"
