# 基础设施服务边界加固（P3-124）

> 2026-12-23 打磨轮。对象是 8 个服务端基础设施模块（此前 clean）：开放 API 客户端、局域网信息、UDP 发现、恢复码、导出写权限闸、跨卷移动、数据权限归一、进程内写队列。均为「输入边界 / 异常兜底 / 资源上限 / 回滚一致性」加固，不改变对外业务口径与既有测试契约。

## 改了什么

| 模块 | 边界问题（旧实现） | 加固 |
|---|---|---|
| `services/open-api.js` | `Number(null) === 0` 会把缺失 code 当成功；超长/循环 data 直接 `JSON.stringify`；响应体无上限；响应流 `error`/`aborted` 无兜底；错误文案可能带控制/零宽/双向/BOM；对象 msg/uid/path 被 `String()` 隐式转换；`getSharedAccessibleFolders(null)` 解构抛错；路径未限长/去重；语义映射对象键可命中原型 | 新增 `_safeText`（剔控制/C1/零宽/双向/BOM + 码点截断，默认 300）、`_sanitizeAppName`（白名单，非法回落 `pregnancyjournal`）、`_normalizeTimeout`（非法回 2500，夹 50..30000，向下取整）、`_validReqName`、`_normalizeUid`（正安全整数/规范十进制串，拒空白/前导零/0x/小数/bool/数组/对象）、`_normalizePaths`（仅绝对路径、去重、≤64 条）、`_strictCode`（安全整数/规范十进制串，拒 null/true/数组/hex/科学计数）、`_appendBody`（256KB 上限）、`_parseApiResponse`（严格 code、非 JSON/非对象兜底、msg 清洗截 300）；`call()` 前置校验请求名/请求体 64KB/可序列化；响应流 `error`/`aborted`/超限立即收尾并销毁请求；`explain` 防对象/恶意 `toString`；token 类型/控制符校验；`unavailableReason` 不回吐内部异常；ACL uid 严格、路径归一去重、`writable` 仅认 `=== true`；`convertPaths` 仅收字符串并清洗、映射用 `Object.create(null)`；`status()` 清洗 last_error/last_req |
| `services/lan-info.js` | IPv4 被 `String()`/前导零/空白/控制符绕过；`orderForSource` 对 null 调 `startsWith` 抛错；`urls(port)` 接受 true/'7801'/浮点/越界；`snapshot` 对畸形网卡项抛错，缓存对象/数组可被调用方 push 污染；主机名未清洗 | 新增 `_canonicalIPv4`（仅规范四段十进制、拒前导零/空白/控制符/非字符串/越界）、`_cleanHostname`（剔控制/零宽/双向/BOM + 码点截 64）、`_validPort`（1..65535 安全整数）、`_resetCache`；`_classify` 走规范校验；`orderForSource` 过滤非字符串/空项/含 NUL 项，非法来源不乱序；`preferredForSource` 非字符串返回 null；`urls` 非法端口返回空清单；`snapshot` 对 null/畸形网卡条目与主机名兜底，缓存命中与冷启动均返回新对象/新数组；保留虚拟网卡过滤 / 169.254 / tailscale 既有口径 |
| `services/lan-discovery.js` | 限速表 `_lastReplyByIp` 只清 60 秒过期项，换源 IP 可无限膨胀；message 回调不校 rinfo 对象/端口；`_payload` 可能回 null；send 失败/socket error/回调异常用裸 `e.message` 记日志；start 端口不校 | 新增 `_safeErr`（统一清洗控制/双向符并码点截 300，非 Error 不抛）、`_validPort`、`_validSourceIp`、`_resetRateState`，导出 `_rateOk/_lastReplyByIp`；`_rateOk` 校验 ip/now，来源表硬上限 `MAX_TRACKED_IPS=256`（满员先清过期，再按插入序淘汰最旧）；`start` 严格校验发现端口（0=disabled，非法=bad-port）与设备端口；message 回调校验 rinfo/address/port，`_payload` 空返回直接跳过，send 失败/`sock.on('error')`/异常全走 `_safeErr`；`_payload` 容错且只输出合法 hostname/ports/preferred；`status` 清洗 last_error |
| `services/restore-code.js` | `normalize` 用 `String()` 把对象/数组/布尔/Symbol/NaN 变成假恢复码（`verify({})` 会记一次失败）；失败计数 Map 对任意 uid 无限建桶；`setCode` 自身不校验；`verify` 不校哈希格式；损坏快照可能装回闸门 | `normalize` 只认字符串/有限数字，去空白小写截 64；`validate` 非标量返回「恢复码只能用字母和数字」；`_uidKey` 只认字符串/有限数字，剔控制符截 128，其余归 `anon`；失败桶上限 `MAX_TRACKED=500`（满员清过期再淘汰最旧），`lockLeft` 只读不建桶；`setCode` 先 validate，非法抛 `code:'ERESTORECODE'`；`verify` 校验 64 位 hex 哈希、空输入 false；`snapshotForRestore` 只返回有效 64 hex；`reapplyAfterRestore` 非法/损坏快照删除键；`setCodeHash` 仅收 64 位 hex；导出 `MAX_TRACKED`、`_uidKey`、`_bucketCount` |
| `services/export-write-gate.js` | `explicit` 用 truthy（字符串 `"yes"` 越权放行）；非对象 input 解构抛错；aclRow 非普通对象/数组处理不严；`nearestExisting` 非法 target 抛错、只回溯 8 层，深层未建目录会拿原路径问 ACL 误拒 | `decideWriteGate` 仅普通对象入参、`explicit === true`、aclRow 仅 null/undefined 降级、非对象/数组一律 denied、`writable === true` 才放行；`nearestExisting` 非法 target（null/对象/空串/NUL）返回 null，deps 类型容错，`MAX_WALK_DEPTH=64` 并导出 |
| `services/fs-move.js` | 非法路径直接进 `renameSync` 抛裸 TypeError/ERR_INVALID_ARG_VALUE；跨卷覆盖时中途失败会把用户已有目标文件弄没；日志错误未清洗 | `moveFileSync` 校验 src/dst 非空字符串/无 NUL/控制符，否则抛 `code:'EINVAL'`；跨卷且目标已存在先在同目录 `._.pj-bak-<pid>-<rand>` 备份（备份失败不触碰目标直接抛）；copy 失败时原本不存在→清半成品，原本存在→`renameSync(backup,dst)` 原子恢复旧内容；成功后删备份；`_errMsg` 清洗日志；`bytes` 只收非负安全整数；保留同卷原子 rename 与非 EXDEV 原样抛 |
| `services/data-perms.js` | `normalizeDataPerms(null)` 解构抛错；根 `/`、非法 marker 校验顺序晚于平台判断；版本号 `String()` 收对象、不清洗/不按码点截断；根为软链未拒；marker 软链可能被读写；遍历依赖 `Dirent` 判定，软链替换窗口 | `normalizeDataPerms` 对 null/非对象/数组返回 `{skipped:true,reason:'bad-options'}`；root 非法 `no-root`、根 `/` 在平台判断前 `refuse-root`、marker 非法 `bad-marker`；`_normalizeVersion` 只认字符串/有限数字、剔控制/零宽/双向/BOM、码点截 64、空/非标量回 `'0'`；root 为软链返回 `root-symlink`；marker 为软链不读不写，写入用 `O_NOFOLLOW`；遍历用 `lstatSync` 二次核验；log 类型兜底；保留 root 为普通文件时 `failed>0` 且 marker 写 `版本:partial` 的既有契约；导出 `_normalizeVersion/_refusedRoot/_markerIsSymlink` |
| `services/write-queue.js` | `serialize(null)` 的 `Promise.then(null)` 静默沿用上一任务结果，调用方误以为写入成功 | 非函数直接 `Promise.reject(new TypeError('serialize 需要传入函数'))`；保留 `_chain.then(fn, fn)` 串行与失败续跑语义 |

## 验证

- 新增套件 `tools/verify/verify_infra_hardening.js`：79 项（A open-api 27 / B lan-info 9 / C lan-discovery 6 / D restore-code 13 / E export-write-gate 6 / F fs-move 6 / G data-perms 7 / H write-queue 6），用临时 DATA_DIR/STORAGE_DIR、`APP_MODE=dev`，不依赖真机/NAS/真实开放 API socket。**79 通过 / 0 失败 exit 0**。
- **Red Check**：把 8 个模块改前备份以同目录临时副本 + `PJ_IH_*` 环境变量注入，结果 **19 通过 / 60 失败 exit 1**（无未捕获中止；旧实现缺新辅助函数时套件 `callOr/asyncCallOr` 兜底为断言失败）。
- **Break Check**：`tools/verify/.tmp/p3-124-break.js` 对 8 文件注入 43 处单点退化（清洗、截断、严格数值、去重、上限、限速表、计数桶、回滚、软链、队列串行等），**43/43 全部被捕获，遗漏 0，锚点异常 0**。
- 既有受影响套件：`verify_restore_code` 128/0；`probe_data_perms` 12/0；`verify_export_write_gate` 17/0；`probe_write_serialization` 49/0；`verify_sync_merge` 236/0；`probe_boundary_conditions` 229/1（唯一失败为并行在途脏文件 `routes/contraction.js` 的 COALESCE 静态断言，本轮未触碰该文件）。
- 提交前按仓库私有 index 跑 `scan_secrets --staged`、`verify_harness_discipline --staged`、`gate --staged`，结果写入提交 body。

## Not run

- `npm run build` / 全量回归 / 打包 fpk / 真机与手机 WebView 实测：阶段 A 并行在途期按纪律不构建、不打包，留待阶段 B（真机验证）统一补验。
- 真实 fnOS 开放 API socket / ACL 网关调用：本机 Windows 无 socket，套件只验证纯函数与解析边界；真机联调时再核对开放 API 导出、ACL 降级、目录转换链路。
- 新套件暂未登记进并行脏的 `tools/verify/rules.js` 与 `tools/verify/run_all_suites.js`，待收束窗口补挂。

## 兼容性说明

- 保持既有静态/行为契约：`open-api.js` 保留 `for (const one of list.slice(0, 6))` 且不出现 `for (const one of list) {`；`restore-code.js` 保留 `timingSafeEqual` 与 5 次/60 秒锁定口径；`write-queue.js` 保留 `_chain.then(fn, fn)`；`fs-move.js` 探测脚本注入 `fs.renameSync` 抛 EXDEV 的 O 段路径不新增 rename；`data-perms.js` 保持普通文件 root 的 `failed>0` + `:partial` 行为。
- 恢复码、写权限闸、数据目录权限等安全口径均为「更严格拒绝 / fail-closed 方向」，不放松任何断言。