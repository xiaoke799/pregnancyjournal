# 设备通道 / 分块上传 / 上传校验 / 配对限流 边界加固（P3-123）

> 阶段 A 打磨批次；范围限定为当时工作区 clean 的 9 个服务端文件 + 新增验证套件。
> 数据零上云、家庭共用、不做租户隔离为既定设计，本批未改动该口径。

## 改动范围（9 个文件）

| 文件 | 加固点 |
|---|---|
| `app/server/node/services/device-auth.js` | 新增并导出 `sanitizeDeviceName`（仅字符串/数字，剔除 C0/C1/DEL/零宽/双向/BOM，折叠空白，按 Unicode 码点截 40，空值回落 `未命名设备`）；`issuePairCode` 撞上仍有效旧码时重抽（最多 100 次，失败抛 500，绝不覆盖旧码）；`consumePairCode` 仅接受字符串/数字且必须 `/^\d{6}$/`，拒绝数组/对象隐式转换；`createDevice` 用净化设备名、ip 截 64；`verifyToken` 拒绝 >200 字符令牌；`touchDevice`/`revokeDevice` 校验 id 字符串并净化字段 |
| `app/server/node/services/device-sign.js` | 在既有 sign_key 检查后要求 `dev.id` 为非空字符串（否则「设备身份无效，请重新配对」）；签名归一大小写/空白后严格 `/^[0-9a-f]{64}$/`；`X-PJ-Ts` 只收规范十进制 `/^(0|[1-9]\d{0,11})$/` 且 `Number.isSafeInteger`（拒绝 `0x...`、`+`、小数、前导零、科学计数），错误文案「X-PJ-Ts 必须是 Unix 秒（纯十进制整数）」 |
| `app/server/node/services/device-guard.js` | `_ip` 将 `::ffff:a.b.c.d` 归并到 IPv4 同源、trim 并截 64、空归 `unknown`；新增 `_safeKind`（仅 `[A-Za-z0-9_.:-]`，≤32）；`fail` 在封禁期内直接返回 `{blocked:false, retryAfterMs}`，不再累计 fails 数组（与既有 `verify_device_guard` 口径一致）；审计/warn 使用 safeKind |
| `app/server/node/services/device-audit.js` | 新增 `_cleanText`（剔除控制/C1/零宽/双向/BOM，码点截断并 trim）；`record` 的 action 仅收字符串/数字并清洗截 64，空回 `unknown`；`_clean` 只保留原始标量（字符串截 200、有限 number、boolean、bigint 转字符串），对象/数组/函数/Symbol 丢弃，跳过 `__proto__/constructor/prototype`，凭据键正则扩展 `authorization|cookie|credential`；`tail(n)` 严格整数夹 1..500、非法参数默认 20，非对象 JSON 或坏行包 `{raw: 截 500}` |
| `app/server/node/services/upload-verify.js` | `sha256File` 对非字符串/空路径返回 Promise reject（code `EINVAL`）；`_collectFiles` 按路径去重、只收非空字符串 path（兼容 req.file 与 req.files 同路径）；`_dropFiles` 类型保护；校验实际文件前先要求 `X-PJ-File-Sha256` 归一后为 64 位 hex，否则删文件回 400 code 1005「缺少或非法的 X-PJ-File-Sha256（需 64 位十六进制）」 |
| `app/server/node/services/chunked-upload.js` | `capForTarget` 仅收 string 且 `hasOwnProperty`（防原型链命中）；`ID_RE` 收紧为严格 UUID；`_safeName` 剥路径/控制/C1/零宽/双向/BOM 与 `<>:"\|?*`，整段全点号回落 `upload.bin`，码点截 120 并保留扩展名；新增 `_safeExt`（仅 `/^\.[A-Za-z0-9]{1,11}$/` 且 ≤12）与 `_safeMime`（非法/含控制符回落 `application/octet-stream`）；`create` 要求 deviceId 非空字符串、净化存储名与 mime、target 仅自有键否则 null；`_getOwned` 校验 deviceId 与盘上 meta 形状（size 正安全整数、sha256 64 hex、state open/ready），坏 meta 视为会话不存在；`append` 要求 offset 为非负安全整数；`consume` 用 `_safeExt` 拼暂存名；`prune` 两个根各自独立 try；`startPruneTimer` 仅收有限正数，下限 10ms；`attachStaged` 取 header 首值、maxBytes 非法回退 `MAX_BYTES`、`opts.check` 抛错删暂存回 500 固定文案且不 next |
| `app/server/node/routes/uploads.js` | `deviceOnly` 要求 `req.state.device_id` 为非空字符串；`_fail` 仅接受 400..599 整数 status，其余归 500 固定文案，message 仅字符串，409 offset 仅有限 number；`POST /uploads` 要求请求体是普通 JSON 对象，否则 400「请求体必须是 JSON 对象（含 filename / size / sha256）」 |
| `app/server/node/routes/devices.js` | 新增 `MAX_PAIR_TRACKED=500`，`pairRateLimit` 新增 IP 且满 500 时先 `pruneRateLimit()`，仍满则淘汰 resetAt 最早的条目；7 处 catch 改为 `log.error` + 固定中文失败文案（读取设备列表失败/生成配对码失败/配对失败/撤销设备失败/读取通道状态失败/操作失败，均「请稍后重试」）；`/devices/channel` 拒绝非对象 body，`enabled`/`allow_public` 非布尔返回 400 code 1001，分支改为 `body.enabled === true`；文件尾新增测试导出 `pairRateLimit` 与 `_pairHits`（不改变路由行为） |
| `app/server/node/middleware/auth.js` | 新增 `_headerString`（数组头取首值、trim、非字符串空）与 `_cleanHeaderText`（剔除控制/零宽/双向/BOM，码点限长），uid 限 128、username 限 64；`extractDeviceToken` 兼容数组 Authorization/X-Device-Token；公开白名单改为精确 Set（`/api/health`、`/api/health/`、`/docs`、`/docs/`、`/openapi.json`、`/redoc`），去掉 `/api/health` 前缀漏洞；`verifyRequest` 调用包 try/catch，异常回 503 固定文案；`isDirectLocal` 严格四段十进制 IPv4（兼容 `::ffff:`）并校验 0..255 与 10/192.168/172.16-31 私网段，拒绝 `192.168.evil` 等伪前缀 |

## 新增验证套件

`tools/verify/verify_device_upload_hardening.js`（82 项断言，约 600 行）：

- 9 个模块加载路径均支持环境变量做 Red/Break：`PJ_DU_AUTH`、`PJ_DU_SIGN`、`PJ_DU_GUARD`、`PJ_DU_AUDIT`、`PJ_DU_CHUNK`、`PJ_DU_VERIFY`、`PJ_DU_ROUTES_DEV`、`PJ_DU_ROUTES_UP`、`PJ_DU_AUTHMW`。
- 使用临时 `DATA_DIR/STORAGE_DIR`，monkey-patch `global.setInterval` 收集并 unref DB/上传定时器，结尾清理并恢复，不调用 `process.exit`。
- 分段：A device-auth、B device-sign、C device-guard、D device-audit、E chunked-upload（含 E7b 非 UUID 36 位目录拒绝、prune 根解耦、定时器边界）、F upload-verify、G middleware/auth、H 真 HTTP（express 临时端口：配对数组码不消耗真码、真码配对、列表、channel 非布尔 400、uploads 数组 body 400、非法 id 404、`_fail` 归一 500 不透内部路径、合法建会话、pairRateLimit 第 11 次 429 与 620 来源 Map ≤500）、I 静态检查（routes/devices 无 `message: e.message`、routes/uploads `_fail` 状态校验、middleware 无旧前缀白名单）。

## 验证证据（2026-12-23）

- 正常：`node tools/verify/verify_device_upload_hardening.js` → **82 通过 / 0 失败，exit 0**（`tools/verify/.tmp/p3-122-normal-final.txt`）
- Red Check：把 9 个改前备份放到源文件同目录临时文件名（`tools/verify/.tmp/p3-122-pre-*` → `.__p3_122_old_*`，跑完删除），套件 **24 通过 / 58 失败，exit 1**（`tools/verify/.tmp/p3-122-red-run.txt`）
- Break Check：`node tools/verify/.tmp/p3-122-break.js` 对 9 个文件注入 49 处单点退化，**49/49 全部被捕获，遗漏 0，锚点异常 0，exit 0**（`tools/verify/.tmp/p3-122-break.log`）
- 既有受影响套件（改后复跑）：
  - `verify_device_sign.js` → **79 通过 / 0 失败**
  - `verify_device_guard.js` → **35 通过 / 0 失败**
  - `verify_sync_merge.js` → **236 通过 / 0 失败**

## Not run

- `npm run build`、全量回归、fpk 打包、真机与 WebView 实测：阶段 A 并行在途仍多（`db.js`、`routes/export.js`、`routes/contraction.js`、`frontend`、`pregnancyjournal-apk`、`tools/verify/rules.js`、`tools/verify/run_all_suites.js` 等均有并行脏改动），按纪律不构建不打包，阶段 B 补验。
- 新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `tools/verify/run_all_suites.js`，需收束窗口补挂。
- 真机 NAS 未访问（阶段 B 尚未启动）。