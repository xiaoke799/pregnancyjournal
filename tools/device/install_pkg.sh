#!/bin/sh
# 按包重装（不改版本号）。用法：sh install_pkg.sh <备份时间戳>
# 关键纪律：旧安装用 mv 搬走（不 rm）；铺完做 md5 三对照，不一致就不打 INSTALL_OK。
set -e
TS="$1"
if [ -z "$TS" ]; then
  echo "用法: sh install_pkg.sh <YYYYmmdd-HHMMSS>"; exit 2
fi
APP=/vol1/@appcenter/pregnancyjournal
PKG=${PJ_PKG:-/vol1/1000/pregnancyjournal_v0.0.38.fpk}
WORK=${PJ_WORK:-/vol1/1000/pjfpk}
BK=/vol1/1000/pj-install-backup-$TS

echo "== 1. 解包 =="
rm -rf "$WORK"
mkdir -p "$WORK"
tar -xzf "$PKG" -C "$WORK" app.tgz
mkdir -p "$WORK/payload"
tar -xzf "$WORK/app.tgz" -C "$WORK/payload"
ls "$WORK/payload"

echo "== 2. 备份现有安装（mv，不用 rm）=="
mkdir -p "$BK"
for d in cmd config server ui; do
  if [ -d "$APP/$d" ]; then mv "$APP/$d" "$BK/"; fi
done
ls "$BK"

echo "== 3. 铺包 =="
cp -rf "$WORK/payload/." "$APP/"
chmod -R a+rX "$APP"

echo "== 4. md5 对照 =="
A=$(md5sum "$APP/ui/index.html" | cut -d' ' -f1)
B=$(md5sum "$WORK/payload/ui/index.html" | cut -d' ' -f1)
C=$(md5sum "$APP/server/node/server.js" | cut -d' ' -f1)
D=$(md5sum "$WORK/payload/server/node/server.js" | cut -d' ' -f1)
E=$(md5sum "$APP/server/node/routes/export.js" | cut -d' ' -f1)
F=$(md5sum "$WORK/payload/server/node/routes/export.js" | cut -d' ' -f1)
echo "ui/index.html      $A vs $B"
echo "server/server.js   $C vs $D"
echo "routes/export.js   $E vs $F"
echo "assets=$(ls "$APP/ui/assets" | wc -l)"
if [ "$A" = "$B" ] && [ "$C" = "$D" ] && [ "$E" = "$F" ]; then
  echo "INSTALL_OK"
else
  echo "INSTALL_MISMATCH：请从 $BK 回滚后 restart"
  exit 1
fi
