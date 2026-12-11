#!/bin/sh
# 删除**一份**指定的数据备份（必须显式点名，绝不批量删）
#
# 为什么不用批量/白名单：老脚本 prune26.sh 是「除三个写死的名字外全删」，
# 用户今天新建一份备份，跑一次就没了。删除必须是「点名 + 白名单保护 + 打印前后」。
#
# 用法：sh prune_backups.sh <backup_目录名>
#   例：sh prune_backups.sh backup_2026-12-09T09-10-43
# 保护：2026-09 那两份用户原始备份永远拒绝删除。
B=${PJ_BACKUPS_DIR:-/vol1/@appshare/pregnancyjournal/backups}
NAME=$1
if [ -z "$NAME" ]; then
  echo "用法：sh prune_backups.sh <backup_目录名>   当前备份："
  ls -1 "$B" 2>/dev/null
  exit 2
fi
case "$NAME" in
  backup_*) : ;;
  *) echo "拒绝：只接受 backup_ 开头的目录名（收到 '$NAME'）"; exit 2 ;;
esac
# 🔴 2026-09-23 12:00 事故：上一版这里写的是 `2026-09-23T04-18-40|2026-09-23T05-47-38)`
#    —— 少了 `backup_` 前缀，于是传进来的是 `backup_2026-09-...` 时不匹配，
#    保护分支被整段跳过，当场真删了用户 2026-09-23T04-18-40 那份备份（不可恢复）。
#    所以这里必须用**带前缀的通配**（backup_2026-09-*），而不是裸时间戳精确匹配。
case "$NAME" in
  backup_2026-09-*)
    echo "拒绝：$NAME 属于 2026-09 的用户原始备份，永不删除"; exit 3 ;;
esac
if [ ! -d "$B/$NAME" ]; then echo "不存在：$B/$NAME（什么都不做）"; exit 4; fi
echo "=== 删前 ==="
ls -1 "$B"
du -sh "$B/$NAME"
df -h /vol1 | tail -1
rm -rf "$B/$NAME"
echo "=== 删后 ==="
ls -1 "$B"
du -sh "$B" 2>/dev/null
df -h /vol1 | tail -1
