#!/bin/sh
# 各表行数统计（**只读**：不写库、不删任何东西）
# 用法：sh counts.sh [数据库路径]
# 🔴 2026-12-09 审查发现：老版本 counts29.sh 末尾夹着一条写死目录名的
#    `rm -rf .../backups/backup_2026-12-09T07-00-44` —— 一个「只读统计」脚本里
#    藏着删除动作，谁拿它当只读工具跑一次就少一份备份。已拆掉，删除只允许
#    由 prune_backups.sh 显式点名执行。
DBF=${1:-/vol1/@appdata/pregnancyjournal/data/pregnancyjournal.db}
NODE_BIN=${NODE_BIN:-/var/apps/nodejs_v22/target/bin/node}
APP=${PJ_APP_DIR:-/vol1/@appcenter/pregnancyjournal}
if [ ! -f "$DBF" ]; then echo "数据库不存在: $DBF"; exit 1; fi
echo "=== 各表行数（含 push_log / app_config）==="
DBF="$DBF" APP="$APP" "$NODE_BIN" -e '
const fs = require("fs");
const init = require(process.env.APP + "/server/node/node_modules/sql.js");
init().then((SQL) => {
  const db = new SQL.Database(fs.readFileSync(process.env.DBF));
  const r = db.exec("SELECT name FROM sqlite_master WHERE type=\"table\" AND name NOT LIKE \"sqlite_%\"");
  const tables = r.length ? r[0].values.map((v) => v[0]) : [];
  let total = 0;
  for (const n of tables) {
    const c = db.exec(`SELECT COUNT(*) FROM ${n}`)[0].values[0][0];
    total += c;
    if (c) console.log("  " + n.padEnd(26) + c);
  }
  console.log("TOTAL=" + total);
  // push_log 必须按 created_at 排（UUID 主键排序没有时间意义）
  // 列名以库为准：push_type / status / created_at / channel（不是 kind/title）
  const pl = db.exec("SELECT push_type,status,created_at,channel FROM push_log ORDER BY created_at DESC LIMIT 5");
  if (pl.length) console.log("push_log 最近5行（按 created_at）:", JSON.stringify(pl[0].values));
});
'
