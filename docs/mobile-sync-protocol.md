# 手机端数据同步协议（v1，2026-12-13）

面向 Android / iOS 自建客户端的**数据上传与合并**约定。目标：离线可记、弱网可重试、
多台设备/家人同时改同一条时**不静默丢数据**。

> 适用版本：服务端 0.0.39 起（`routes/sync.js` + `services/sync.js`）。
> 客户端只需实现本文件里的 HTTP 契约，不需要理解服务端表结构细节。

---

## 一、链路：数据怎么从手机进到 NAS

三条路，按推荐顺序：

| 方式 | 地址 | 鉴权 | 适用 |
|---|---|---|---|
| **组网（推荐）** | `http://<tailscale-ip>:7801` | 设备令牌 + 请求签名 | 在外也能连，不经过第三方服务器 |
| 局域网 | `http://192.168.x.x:7801` | 设备令牌 + 请求签名 | 在家 |
| 统一网关 | `https://nas/app/pregnancyjournal`（浏览器） | NAS 登录态 | 只有网页端 |

独立端口（7801）默认**不监听**：要在网页「设置 → 组网与 Web 访问 → 手机客户端 → 配对手机 App」里勾选同意后开启。
通道默认只接受**内网 / 组网来源**（loopback、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、
`100.64/10`、`fe80::/10`、`fc00::/7`），公网来源直接 403。确实需要公网直连时，
在配对页显式打开「允许公网来源」（二次确认）。

### 地址从哪来（0.0.39）

用户不该去路由器后台找 IP，也不该因为路由器换了租约就重新配对。三处给地址，全部来自服务端：

| 从哪拿 | 什么时候 | 内容 |
|---|---|---|
| `POST /devices/pair` 的 `data.server` | 首次配对 | `device_port`、`discover_port`、`lan[]`、`tailnet[]` |
| `GET /sync/state` 的 `endpoints` | 每次同步 | 同上（IP 变了靠这个自愈，不用重配） |
| `GET /devices/channel` 的 `addresses` / `discover` | 网页端 | 配对页直接把"手机该填哪一行"显示出来 |

地址分类口径：`10/8`、`192.168/16`、`172.16-31/12` → `lan`；`100.64/10` → `tailnet`；其余不列出。
`lan` 里再剔掉 `169.254/16`（APIPA，没拿到 DHCP 时系统自己编的，谁都不在那个网段）；
名字里**含有**容器/虚拟网卡片段的整个跳过（`docker`、`br-`、`veth`、`cni`、`flannel`、`virbr`、
`vmnet`、`vmware`、`vboxnet`、`vEthernet`、`hyper-v`、`wsl`、`tailscale` 等）—— 那些地址手机连不上，
列出来只会让客户端多试几次、每次超时。注意是"含"不是"以…开头"：Windows 上网卡叫
`VMware Network Adapter VMnet8`、`vEthernet (WSL)`，按开头匹配会漏。清单缓存 10 秒。

另外两个字段跟着地址一起给：

- `lan[]` 已按**和这次请求同 /24 优先**排过序（多网卡、家里两个网段时，第一条就是手机走得通的那条）；
- `preferred` 是 `lan` / `tailnet` / `null`，直接告诉客户端"你这次是从哪条路来的"。

### 局域网自动发现（UDP 7802）

同一 Wi-Fi 下连 IP 都不用输：

1. App 向广播地址（或 `255.255.255.255`）发一个 UTF-8 包，内容含 `PJ`，例如 `PJ?1`；
2. 本机单播回一段 JSON：

```json
{"app":"pregnancyjournal","v":1,"hostname":"fnos","device_port":7801,
 "discover_port":7802,"lan":["http://192.168.1.131:7801"],
 "tailnet":["http://100.64.9.91:7801"],"pairing_required":true}
```

约束（都是刻意的）：

- **只在通道开启时监听**：开关关着，网络上没有任何东西可以探到这台 NAS；关闭通道立刻停 UDP。
- **只回内网/组网来源**，公网来源不回包（连错误都不给，免得变成一个探测器）。
- 响应里**没有任何秘密**：没有令牌、没有 `sign_key`、没有设备列表、没有文件路径。拿到它最多知道"这里有一台"，
  下一步照样要配对码。
- 单播回给提问者，不广播；同 IP 1 秒最多回 1 次、全局每秒最多 20 次（请求 20 字节、响应约 200 字节，
  不限速就能被伪源地址拿去做反射放大）。
- 端口用 `PJ_DISCOVER_PORT` 改，`0` = 不响应；UDP 起不来不影响设备端口，手输地址仍可配对。
- 客户端建议：先发 3~5 次（隔 250ms），拿到就停；拿不到再退回手输地址。UDP 首包丢了很正常 ——
  服务端可能刚好还没 bind。

### 什么时候走局域网（客户端策略，0.0.39）

服务端只回答"我有哪些地址、你这次从哪条路来的"，**选哪条是客户端的事**。选路规则（App 里 `Endpoints`）：

| 手机现在的网络 | 候选顺序 | 为什么 |
|---|---|---|
| Wi-Fi / 以太网 | `lan` → `tailnet` | 同一 Wi-Fi 下走内网最快，也不占组网带宽 |
| 蜂窝数据 | `tailnet` → `lan` | 在外面 `192.168.x` 根本没法路由，先试它就是每条请求白等 3 秒 |
| 还没判定出网络类型 | 按用户开关（默认局域网优先） | 宁可多试一次，也不要在家里莫名绕组网 |

三条实现细节，都是被真机问题逼出来的：

- **冷却按单条地址算，不按"局域网"整类算**：一台 NAS 可能报回好几条内网地址（多网卡、两个网段、
  漏进来一条虚拟网卡），只有一条真能连。整类冷却会把能连的那条一起压后，于是每条请求都先超时一次。
  连不上的那条冷却 60 秒，排在队尾但不是拉黑（网络会变）。
- **网络一变就清冷却**：`registerDefaultNetworkCallback` 的 `onAvailable` / `onCapabilitiesChanged`
  里清掉 —— 出门时局域网冷却了，回家不用等一分钟，也不用去点"检查连接"。
- **谁通了就记谁**：请求成功后把实际连通的那条局域网地址写回本地（`lanBase`），
  下次不必先试服务端列的第一条。地址清单本身 6 小时刷一次 `GET /sync/state`（IP 会变）。

服务端不需要为此改协议：它给的 `lan` 已排序、`preferred` 已表态，客户端照着自己网络的实际情况用。

## 二、传输安全：靠什么保证

| 风险 | 措施 |
|---|---|
| 路上被窃听 / 篡改 | 组网链路本身是 WireGuard 加密（Tailscale），不落在第三方明文服务器；局域网内可用飞牛自带 HTTPS 或后续加自签证书 |
| 别人拿到地址就能读 | 每个请求都要设备令牌（`Authorization: Bearer pj_...`），令牌库里只存 sha256，可随时撤销 |
| 令牌被塞进日志 | 令牌只认请求头，**不接受 URL query**；日志对 token 脱敏 |
| 端口被公网扫到 | 来源白名单（见上），挡在 express 之前；页面显示"已拦截 N 次" |
| 弱网重试写重 | 每条 op 带 `op_id`，服务端 30 天内回执去重（`sync_receipt`） |
| 客户端乱写字段 / 越权 | 表与列都过白名单；`device` / `app_config` / `push_log` 等表一律拒收；`updated_at` / `created_at` 由服务端定 |
| 一条请求打爆内存 | 单次 ≤ 200 条、单条 ≤ 256KB、请求体 ≤ 50MB（全局 express 限制） |
| 同网段抓到包改请求体 | 每个请求带 `X-PJ-Sign`（HMAC-SHA256），请求体摘要进签名；改一个字节就 401 |
| 抓到包原样重放 | 签名含时间戳（±5 分钟）与一次性 nonce（10 分钟内不可复用，且写进 `.sign-nonce`，进程重启也记得），重放被拒 |
| 上传时把文件内容换掉（等长替换） | 上传必须带 `X-PJ-File-Sha256`（文件字节的 sha256）：它**进签名**，服务端落盘后再算一遍比对，对不上删文件 + 400/1005 |
| 脚本换着码试配对 / 拿废令牌反复撞 | 同一来源 IP 5 分钟内 8 次认证失败 ⇒ 封 15 分钟，期间一律 `429`（见下） |
| 手机丢在别人手里，事后查不到发生过什么 | `audit-device.log`：配对 / 上传 / 撤销 / 开关 / 封禁都留痕（只记元数据，不记凭据） |
| 手机被备份、被 `adb backup` 拷走凭据 | 客户端把令牌与 `sign_key` 放进 AndroidKeyStore 加密（不可导出），并关掉 `allowBackup` |

### 认证失败限流：`429` 怎么处理（客户端必读，0.0.39）

同一来源 IP，5 分钟内累计 8 次认证类失败（缺令牌 / 令牌无效 / 签名不对 / 配对码不对），
服务端封该 IP 15 分钟。封禁期内**连正确令牌也返回 `429`** —— 这是 IP 级闸门，
不区分对错，目的就是让"继续试"变得毫无收益。

```http
HTTP/1.1 429 Too Many Requests
Retry-After: 900
{"code":429,"data":{"retry_after_s":900},"message":"认证失败次数过多，请稍后再试"}
```

客户端应当：

1. 把 `429` 与 `401` **分开处理**：`401` 是"这台设备没权了"（该提示重新配对），
   `429` 是"这个网络被暂时挡了"（**不要**因此清令牌、不要弹重新配对）。
2. 按 `retry_after_s` 退避，不要立刻重试；同一 IP 下的其他设备也会一起被挡，
   所以退避要按"这个网络"记，而不是按"这次请求"记。
3. 常见触发原因是**手机时钟偏差超 ±5 分钟**：签名永远过期 ⇒ 每次都算一次失败。
   遇到"同步一直 401/429、重配也没用"先看系统时间是不是自动同步。

### 审计日志：`<DATA_DIR>/audit-device.log`

JSONL，一行一条，`0600`，单文件超 2MB 轮转为 `.1`。

```json
{"ts":"2026-12-13T12:21:03.871Z","action":"pair","ip":"192.168.1.190","device":"sdk_gphone16k_x86_64","device_id":"1cf8..."}
{"ts":"2026-12-13T12:21:10.002Z","action":"upload","device_id":"1cf8...","bytes":184320,"upload_id":"up_...","ip":"192.168.1.190"}
```

动作：`pair` / `pair_fail` / `upload` / `revoke` / `revoke_all` / `channel_on` /
`channel_off` / `allow_public` / `guard_block`。
**不写令牌、`sign_key`、配对码**（写入前按键名过滤），只写"谁、什么时候、做了什么"。

### 请求签名怎么算（客户端必读）

配对响应里除 `token` 之外还有 `sign_key`（`sk_...`，只在这一次出现）。之后每个 `/api/v1/...`
请求都要带三个头：

```
X-PJ-Ts:    1780000000            // Unix 秒
X-PJ-Nonce: 8f3a...（≥16 字符，每次随机）
X-PJ-Sign:  hex(HMAC-SHA256(sign_key, 待签串))
```

待签串（**一字不差**，`\n` 是单个换行）：

```
${ts}\n${nonce}\n${METHOD}\n${pathWithQuery}\n${bodyDigest}
```

- `METHOD` 大写；`pathWithQuery` 含 `/api/v1` 前缀与查询串，例如 `/api/v1/sync/pull?since=...`
- `bodyDigest`：普通请求 = `sha256(原始请求体字节)` 的小写 hex（GET 无请求体时取空串的 sha256，
  即 `e3b0c442...b855`）；**multipart 上传** = `multipart:<Content-Length>:<文件 sha256>`
  （`Content-Length` 是整个请求体的大小，文件 sha256 来自 `X-PJ-File-Sha256` 头）

Node 参考：

```js
const crypto = require('crypto');
const body = JSON.stringify(payload);            // 和实际发出去的那份必须完全一致
const digest = crypto.createHash('sha256').update(Buffer.from(body, 'utf8')).digest('hex');
const ts = String(Math.floor(Date.now() / 1000));
const nonce = crypto.randomBytes(16).toString('hex');
const text = `${ts}\n${nonce}\nPOST\n/api/v1/sync/push\n${digest}`;
const sign = crypto.createHmac('sha256', signKey).update(text).digest('hex');
```

Android（`Mac.getInstance("HmacSHA256")` + `Base64`/hex 输出）、iOS（`CryptoKit.HMAC<SHA256>`）
算的是同一串，注意三件事：**body 的字节要和发出去的一致**（重新序列化会变）、
**hex 用小写**、**手机时钟要自动同步**（偏差超 5 分钟会被拒，这是刻意为了防重放）。

唯一免签的入口是 `POST /api/v1/devices/pair`（那时还没有 `sign_key`）。
`sign_key` 只在下单时下发一次，服务端不留明文副本；丢了就撤销设备重新配对。

## 三、一条 op 长什么样

```json
{
  "op_id": "6f1c1e0a-...",          // 客户端生成，重试时必须复用同一个
  "table": "daily_record",
  "id": "dr-20261213-01",           // 客户端生成的行 id（离线也能定）
  "base_updated_at": "2026-12-13 09:31:02",  // 我这次改动基于的版本；新建时省略或 null
  "data": { "pregnancy_id": "...", "record_date": "2026-12-13", "weight": 60.5 }
}
```

- `id`：客户端自己生成（UUID 即可）。不要用自增数——两台手机离线各建一条会撞。
- `base_updated_at`：**服务端上次给你的那一版**的 `updated_at`，原样回传（`YYYY-MM-DD HH:MM:SS`）。
  这是服务端判断"你有没有基于最新版改"的唯一依据。
- `data`：只放你要写的列；不认识的列会被整条拒收（避免"以为写进去了其实没有"）。

删除是同一条通道上的另一种 op（`data` 不需要给）：

```json
{
  "op_id": "0b7c...",
  "op": "delete",
  "table": "daily_record",
  "id": "dr-20261213-01",
  "base_updated_at": "2026-12-13 09:31:02"
}
```

- 服务器上这行**已经不存在** → 直接算 `applied`（弱网重发、或家人在网页上先删了，都是正常情况）。
- 存在、但版本与 `base_updated_at` 不一致 → **不删**，转成冲突等人决定（`client_payload` 是
  `{"__op":"delete"}`），否则你会删掉别人刚改过的内容。
- append 表（宫缩 / 胎动 / 打卡）没有 `updated_at`，删除不做版本比对，直接删。

## 四、提交：`POST /api/v1/sync/push`

```http
POST /api/v1/sync/push
Authorization: Bearer pj_xxxx
Content-Type: application/json

{ "ops": [ { ...op }, { ...op } ] }
```

响应：

```json
{
  "code": 0,
  "data": {
    "applied": ["op1"],
    "duplicates": ["op2"],
    "applied_rows": [{ "op_id": "op1", "table": "daily_record", "id": "dr-9",
                       "updated_at": "2026-12-13 09:33:10" }],
    "conflicts": [{ "op_id": "op3", "table": "daily_record", "id": "dr-9",
                    "conflict_id": "c-...", "base_updated_at": "2026-12-13 09:00:00",
                    "server_updated_at": "2026-12-13 09:31:02" }],
    "rejected": [{ "index": 3, "reason": "未知字段: foo" }],
    "server_time": "2026-12-13 09:33:10"
  }
}
```

客户端处理规则：

| 字段 | 客户端动作 |
|---|---|
| `applied` | 本地标记已同步，清掉本地变更标记 |
| `applied_rows` | `applied` 里每行**服务端落库后的 `updated_at`**。客户端要把它写回本地行的「基准版本」，并把同表同行、`base_updated_at` 仍等于旧 base 的 pending op 抬到新 base —— 否则 push 成功而 pull 失败时，本地基准停在上一版，用户再改同一行会被服务端判成「别人改过」（假冲突）。不返回该字段的老服务端按旧行为处理 |
| `duplicates` | 同上（说明是重试，服务端早就收过了） |
| `conflicts` | **不要覆盖任何一方**。把 `conflict_id` 存下来，等用户选择；此时服务器仍是旧版本 |
| `rejected` | 属于客户端 bug 或越权数据：记录日志、不要无限重试 |

### 合并语义（核心）

| 表类型 | 表 | 规则 |
|---|---|---|
| `upsert` | `daily_record`、`diary_entry`、`pregnancy`、`prenatal_checkup`、`custom_checkup`、`lab_result`、`reminder`、`habit_checkin`、`supplement_checkin`、`dose_plan`、`postpartum_record`、`pregnancy_photo`、`checkup_report` | 有 `updated_at` 才敢覆盖，且必须与服务器当前版本一致；不一致 → 冲突，不覆盖 |
| `append` | `contraction`、`contraction_session`、`fetal_movement`、`fetal_movement_session`、`dose_checkin` | 只追加，不改历史；同 id 视为重复；`dose_checkin` 另有 `plan_id + date` 唯一约束兜底 |
| 拒收 | `device`、`app_config`、`push_log`、`checkup_photo`、`checklist*` … | 越权或文件类，客户端请走各自业务接口 |
| 删除 | 上面所有表 | 走 `op: "delete"`；有 `updated_at` 的表要带 `base_updated_at`，不一致转冲突不删 |

**为什么不用"最后写入者赢"（LWW）**：孕期数据里"体重 60.5 → 61"和"备注改了一句话"往往
是两个人分别改的，LWW 会静默丢掉一个人的输入，且事后无从发现。冲突落库至少留得住证据。

## 五、拉取：`GET /api/v1/sync/pull`

```http
GET /api/v1/sync/pull?since=2026-12-13%2009:00:00&limit=200&tables=daily_record,diary_entry
```

- `since` 用服务端给的 `server_time`（或响应里的 `next_since`）。
- 服务端用 `updated_at >= since`（**含等号**）：同一秒的边界记录不会漏；重叠由客户端按 `id` 去重。
- 每张表最多 `limit` 行，**截断点对齐到整秒**：一页末尾那一秒里的行会一起发完（上限 2000 行/秒），
  不会把同一秒的行拆到两页 —— 因为 `updated_at` 只到秒，拆开的话下一页用「最后一条的时间戳」当
  `since` 会原样重取同一页，同一秒里的其余行永远拉不下来（第 90 轮用 450 条同秒日记真撞到）。
- 还有下一页时响应带 **`next_since`**（= 截断那一秒 +1 秒，各表与删除留痕取最早的一个）；
  客户端直接用它当下一轮的 `since`，不要再自己按「最后一行的时间戳」推算。没有下一页时为 `null`。
- `truncated` 仍然保留（列出"还有更多"的表），只作诊断用。
- `skipped` 列出没有 `updated_at` 的表（如 `dose_checkin`），请走业务接口按日期查。
- 首次全量：`since=1970-01-01 00:00:00`（幂等，重复拉不会产生重复行）。

### 两个钟：`server_time` 与 `local_time`（第 143 轮加）

`/sync/state`、`/sync/pull`、`POST /sync/push` 响应都带 `server_time`，它是 SQLite `datetime('now')`
—— **UTC**，只该用来当游标（`since`）。而 `contraction_session.start_time`、`fetal_movement_session.start_time`
这类字段是 Node `new Date().toTimeString()` 写进去的 **NAS 本机墙钟**。同一份数据里两个时区。

`/sync/state` 与 `/sync/pull` 因此各多一个 **`local_time`**（`yyyy-MM-dd HH:mm:ss`，NAS 本机墙钟）：

- 只给**手机端离线自己记会话时间**用：断网时拿不到服务端时间，就用「设备钟 + (local_time − 设备钟)」的偏移
  写 `start_time` / `session_date`，这样补传上去与在线建的会话是同一个钟（设备 GMT / NAS UTC+8 也不会差 8 小时）。
- **`since` 游标仍然只能用 `server_time` / `next_since`**，不要拿 `local_time` 当游标（差一个时区，会重复拉或漏拉）。
- 老客户端忽略该字段即可；网页端不读。

### 删除与代次（响应里多出来的两个字段）

```json
{
  "epoch": 3,
  "deletions": [{ "table": "daily_record", "id": "dr-9", "deleted_at": "2026-12-13 10:02:11" }],
  "deletions_truncated": false
}
```

- **`deletions`**：这段时间里在服务器上被删掉的行（谁删的都算 —— 网页删除、级联删除、
  手机删除都一样留痕）。客户端照单在本地删掉，**不要再把它当成"服务器漏了"而重传**。
  上限 500 条/次（同样对齐整秒，同一秒里删掉的超过 500 条一次全给，最多 2000），
  超了 `deletions_truncated=true`，用响应里的 `next_since` 拉下一批。
- **`epoch`（数据代次）**：每次**整库恢复备份**会 +1。客户端把上次的 epoch 存下来，
  发现变了就清空本地缓存、用 `since=1970-01-01 00:00:00` 全量重拉一次 ——
  恢复是"时间倒流"，旧游标跨过去之后永远补不齐（备份里没有的记录、以及恢复前才建的行）。
- 删除留痕保留 90 天；离线超过 90 天的设备不会收到那些删除，但它若把旧行推上来，
  服务器会判成冲突（行不存在 + 带 base）而不是硬插回去。

## 六、冲突处理

```
GET  /api/v1/sync/conflicts                → 未解决冲突（设备只看自己的）
POST /api/v1/sync/conflicts/:id/resolve    → { "resolution": "client" | "server" }
```

- `client`：用客户端那份覆盖服务器（会重新校验字段，仍走白名单）；若这条冲突来自手机端的
  **删除**（`client_is_delete`），`client` 就等于"按手机删掉这一行"。
- `server`：保留服务器版本，只把冲突标记为已解决（那条删除请求就此作废）。
- 列表里每条都带 `server_payload`（服务器当前那一行，行没了就是 `null`）、
  `changed_fields`（两边不一致的列名）、`table_label`（中文表名），
  用于"把两边摊开给人看"，客户端不必自己去查一遍。

**网页端已经有界面了**：设置页 →「手机客户端」→「同步冲突」（待处理数量带角标）。
在飞牛桌面里就能逐条选「用手机那份 / 保留服务器的」，不需要在手机上处理。
App 侧可以只做两件事：同步结束发现 `conflicts` 非空时提示"有 N 条待处理，可到 NAS 网页端处理"，
以及在有界面的情况下复用同一套接口。

建议的 App 交互：同步结束若有冲突，弹一个「有 N 条记录在两台设备上都被修改」，
逐条展示"手机上的版本 / NAS 上的版本"，让用户点选；不要默认替用户选。

## 七、照片 / 报告 / 日记插图（二进制）

二进制不进 `push` —— 一条 5MB 的图塞进 JSON 会打爆内存与回执。走下面三个现成接口，
传完再写引用（`GET /api/v1/sync/state` 的 `upload` 字段会把它们列出来，**App 不要硬编码路径**）：

| 用途 | 接口 | 表单字段 | 传完怎么用 |
|---|---|---|---|
| 相册照片 / 视频 | `POST /api/v1/photos` | `file`，`pregnancy_id`、`photo_type`（可选 `photo_date`、`note`、`tags`、`media_type`） | 服务端**直接入库**并返回整行（含 `id`、`file_path`、`thumbnail_path`）；App 存下这一行即可，别再 push 一条同 id 的记录 |
| 日记插图 | `POST /api/v1/daily-records/diary-image` | `file` | 返回 `data.url`，把它放进 `image_urls` 数组或正文 `<img src>` |
| 产检报告 / 检查单 | `POST /api/v1/checkups/:checkup_id/reports` | `file` + `checkup_type` / `report_category` / `sub_item` | 服务端入库并返回记录，不用再 push |

上限（以 `GET /sync/state` 的 `upload.*.max_mb` 为准，路由真实闸门为：相册照片 100MB、日记插图 5MB、检查单报告 50MB）。手机端建议先压到 2MB 内再传，出家门之后网络不稳。

**路径闸门（2026-12-13 加固，必须遵守）**

- `push` 里带文件路径的列（`pregnancy_photo.file_path` / `thumbnail_path`）只接受
  「相册/媒体目录内、且文件真实存在」的路径，客户端自造路径 → 该条整条进 `rejected`。
  理由：这类列以前是"给什么写什么"，一条指向数据库文件的记录推上来，网页端点删除照片
  的清理逻辑就会把库删掉（path-guard 早就拦了导入/恢复，手机端这条新入口当时漏了）。
- 日记的 `image_urls` 与正文 `<img src>` 只认 `/api/v1/daily-records/diary/<文件名>` 这一种形态
  （文件名必须过 `jpg/jpeg/png/webp/heic/heif` 白名单）；外链、`data:` URI、`../`、带查询串一律拒收。
- 顺序：**先传文件，再 push 引用**。先 push 后传文件会因"文件不存在"被拒（这是有意的：
  宁可让客户端重试一次，也不留一条指向空洞的记录）。

> **上传也必须签名**（设备通道）：三个接口都要带 `X-PJ-File-Sha256`（文件字节的 sha256，
> 小写 hex），并且这个值要算进 `X-PJ-Sign` 的 multipart 摘要里（见第二节）。
> 服务端落盘后会自己算一遍比对，对不上就把文件删掉回 `400 / code 1005`。
> 一次请求只传一个文件（多个文件的摘要没法用一个头表达）。

> **尚未做：分块上传 / 断点续传。现在整文件上传，弱网大图会整张重传。**
>
> ~~已做~~（0.0.39 当天补上）：见下一节「大文件：分块上传 / 断点续传」。上面这段保留是为了说明
> 原先的口径 —— 现在超过 ~2MB 的东西应该走分块，不要再整文件 POST。

### 大文件：分块上传 / 断点续传（0.0.39）

为什么要有：一次 POST 传 30MB，4G 上断在 80% 就得从头再来；切后台被系统杀掉同样全废。
分块把"重传代价"压到一块（默认 4MB）。

**四步**（全部照旧要签名；`PUT` 那一块的签名摘要就是这一块原始字节的 sha256）：

| 步骤 | 请求 | 说明 |
|---|---|---|
| 1 建会话 | `POST /api/v1/uploads`，体 `{filename, mime, size, sha256, target?}` | `size` 是整份文件字节数，`sha256` 是整份文件的 sha256。可选 `target`：`photo` / `diary_image` / `checkup_report`；带上后 init 就按该口子的真实上限（100 / 5 / 50MB）fail-fast 拒掉超限文件，避免把注定被收尾驳回的大块白传。不传或认不出时回退通用 100MB。返回 `upload_id`、`chunk_size`、`max_bytes` |
| 2 传块 | `PUT /api/v1/uploads/:id?offset=N`，`Content-Type: application/octet-stream`，体 = 这一块的原始字节 | `offset` 必须等于服务端已收字节数。对不上回 **409**，`data.offset` 就是"已经收到多少" —— 从那儿接着发，**不要从头再来**。单块 ≤8MB |
| 3 问进度 | `GET /api/v1/uploads/:id` | 切后台回来 / 换网络后先问一句，拿 `offset` 续传 |
| 4 收尾 | `POST /api/v1/uploads/:id/complete` | 服务端校验总字节数 + 整份 sha256；不符回 **400** 并**作废会话**（内容已不可能是用户那张图） |

收尾之后，**照旧调原来的上传接口**（第七节那三个），只是不再带文件体，改成带一个头：

```
POST /api/v1/photos
X-PJ-Staged-Upload: <upload_id>
Content-Type: application/json

{"pregnancy_id": "...", "photo_type": "belly"}
```

服务端把攒好的字节塞进原来那一跳的 `req.file`，**去重 / HEIC 转码 / 缩略图 / 入库全都照旧**。
业务字段仍放在原来的位置（相册是 JSON 体，报告是表单字段）。

- 一个 `upload_id` 只能消费一次（第二次 404）—— 否则一份字节能入库两条记录，去重索引会指向被搬走的路径。
- 会话绑设备：别的设备拿到 id 也用不了（还要令牌 + 签名）。会话 24 小时、暂存文件 6 小时自动清理。
- 放弃上传：`DELETE /api/v1/uploads/:id`。
- 只对设备通道开放：网关（网页端）调这些接口一律 403。
- `GET /api/v1/sync/state` 的 `upload.chunked` 会告诉客户端块大小与上限，**别硬编码**。

## 八、典型时序（离线一天后联网）

1. 早上出门前 `pull(since=昨晚 server_time)` → 拿到最新基线（含每行 `updated_at`）。
2. 白天离线记录：每条都生成 `op_id` 与本地 `id`，写进本地 outbox；`base_updated_at`
   用第 1 步拿到的值（新建则不填）。
3. 晚上连上组网：`push(ops=outbox)`。
   - `applied` → 从 outbox 删除；
   - `duplicates` → 删除（重试造成）；
   - `conflicts` → 保留在 outbox 旁，标记"待用户选择"；
   - `rejected` → 移到"错误箱"，附原因。
4. 再 `pull(since=第 1 步的 server_time)` 拿回家人白天改的内容，按 `id` 合并到本地；
   **同时照 `deletions` 把本地那些行删掉**（否则白天删过的记录晚上又被拉回来显示）；
   顺带核对 `epoch`，变了就清缓存全量重拉。
5. 有冲突就在设置页给个红点，等用户点（网页端可处理，见第六节）。

## 九、还没做的（避免误会）

- **照片分块 / 断点续传**：~~未做~~ **已做**（0.0.39，见第七节末尾）。整文件 POST 仍然支持，
  但超过 ~2MB 的东西应该走分块。
- **签名不覆盖「来源 IP」**：~~nonce 表在内存里~~ **已修**（0.0.39）：nonce 现在追加写进
  `<DATA_DIR>/.sign-nonce`，进程重启后仍按 10 分钟窗口拒重放（回归里有"真的重启一次再重发"的用例）。
  仍未覆盖的是：断电/硬关机可能丢最后几行 nonce；非对称密钥（现在是对称 HMAC 共享密钥）。
- **上传的"消费"那一跳不带文件体**：完整性由「建会话时声明的 sha256（进签名）+ 每块签名 + 收尾复核」
  保证，消费请求本身只带 `upload_id`。所以抓包者改不了文件内容，但**可以重放**这次消费 —— nonce 表挡着。
- **`updated_at` 是秒级精度**（SQLite `datetime('now')`）：同一秒里对**同一行**写两次，
  第二笔看到的服务器版本与自己的 base 相同 ⇒ 会被当成"还是那一版"直接写入。
  单机顺序操作无感；两台设备在同一秒改同一行才可能漏判一次冲突。
  App 侧规避：同一条记录改完至少隔 1 秒再改下一笔（或攒成一个 op）。
- **冲突的多方合并**：只做"二选一"（手机 / 服务器），没有字段级手工合并界面。
  真遇到"两个人都改了不同字段"，会选择整份覆盖 —— 这是有意的简化，避免做出一个没人会用的合并器。
- **可同步表**：`checklist_item`（待产清单勾选）、`checkup_report`（检查报告元数据，文件仍走上传接口）
  从 0.0.39 起已支持；`checklist` 本身仍由网页端 `ensure-defaults` 维护，客户端只改条目、不建清单。
- **局域网发现的可信边界**：UDP 应答是**明文、无签名**的。同网段的人可以伪造一个"我就是这台 NAS"的
  应答，把 App 引到他自己的服务器上。挡得住的是数据：没有配对码换不到令牌，令牌换了地址也签不出有效
  `X-PJ-Sign`（`sign_key` 只在配对的 HTTPS/内网那一跳下发过一次）。所以发现结果只用来**省输入**，
  不当作身份凭证；客户端拿到地址后仍要正常配对，配对失败就换下一个候选地址。
- **发现只覆盖同一广播域**：跨 VLAN、开了 AP 隔离（很多商场的 Wi-Fi）、或路由器拦广播时收不到。
  这时退回手输地址，或者用组网地址 —— 不影响功能。
- **Windows 上测 UDP 有坑**（仅开发机）：先往一个没人监听的端口发过包，之后服务端再绑同一端口
  （或先用 `127.0.0.1` 试占再释放）会"绑上但收不到包"。回归里已改成"先开通道再探、探测包隔 250ms 重发"，
  并注明这不是真机行为（NAS 是 Linux）。

## 十、安卓侧待办（对照当前工作区代码，2026-12-16 巡检）

> 下列条目是服务端已就绪、但 `pregnancyjournal-apk` 工作区里还没接上的部分。契约以服务端为准；
> 这里只列差距，方便逐项落地。安卓源码已入库，提交时仍须按项目纪律只点名自己的文件。

**已接（本轮核对一致）**：照片原图/缩略图、日记插图读取；检查单报告链路 —— 上传
`POST /api/v1/checkups/:id/reports`（表单 `file` + `checkup_type` / `report_category` / `sub_item`，
带 `X-PJ-File-Sha256` 进签名）、列表 `GET /checkups/:id/reports?checkup_type=`、
预览 `GET /checkups/reports/:id/download?preview=1`、原件下载 `?download=1`、
删除 `DELETE /checkups/reports/:id`，与服务端路由/字段/参数一致。

另核对一致的业务端点：
- `GET /dashboard?pregnancy_id=`：汇总提醒 / 最近产检 / 清单进度等；服务端同读 `pregnancy_id`。
- `GET /files/browse?path=`：NAS 目录浏览选文件（给「从 NAS 导入报告」挑源文件用）；
  服务端只列 `_nasRoots()` 内的卷根（`/vol1`~`/vol10`、`/home`、`/share` 及授权目录），
  仅返回目录与图片/PDF，隐藏点开头项。
- `POST /checkups/:id/reports/from-nas`：把 NAS 上已存在的源文件复制成一条报告；
  JSON 体 `nas_path` / `checkup_type` / `report_category` / `sub_item?`，
  与服务端解构字段一致；服务端仍走扩展名白名单 + PDF 文件头校验 + 路径白名单，不经过 multer。
- `POST /push/daily-push`：看板「推送消息」，手动推到所有已启用渠道；JSON 体 `{ pregnancy_id }`。
  返回 `code: 0`（全部成功，或部分失败 `data.partial_failed: true`）；没有任何已配渠道回 `1001`，
  其他推送失败回 `1002`。1001/1002 属业务提示（没配渠道 / 部分失败），客户端不应当成网络错误。

**记录类业务直连接口（不走 outbox；多为 append 表或单点状态）**：
- 宫缩：`POST /contractions/sessions`（body `pregnancy_id`；`session_date`/`start_time` 可选，服务端兜底当天）、
  `GET /contractions/sessions?pregnancy_id=&date=`、`GET /contractions/sessions/:id`、
  `PUT /contractions/sessions/:id`（结束会话，只补一次 `end_time`，重复调用不拉长时间）、
  `POST /contractions/sessions/:id/contractions`（body `action` ∈ `start/end/manual`；`manual` 必带
  `start_time`/`end_time`，`end` 不传时间服务端兜底 now）、
  `GET /contractions/sessions/:id/contractions`、`GET /contractions/sessions/:id/analysis`。
- 胎动：`POST /fetal-movements/sessions`（body `pregnancy_id`）、`GET /fetal-movements/sessions?pregnancy_id=&date=`、
  `PUT /fetal-movements/sessions/:id`（结束）、`POST /fetal-movements/sessions/:id/kicks`、
  `GET /fetal-movements/sessions/:id/kicks`。
- 用药打卡：`GET /dose-today?pregnancy_id=&date=` → `{date, items[], total, taken}`，`items` 每项带 `taken`；
  `POST /dose-checkins`（body `pregnancy_id`/`plan_id`/`date?`，按 `(plan_id, date)` 去重，重复回
  `{id, duplicated:true}` 而不是报错）；`DELETE /dose-checkins?plan_id=&date=`（没打过也不报错）。
  `dose_checkin` 是 append 表、不进增量拉取，打卡/撤销必须走这两个接口，别往 outbox 排 `delete` op。
- 产检日程：`GET /checkup-schedule?pregnancy_id=`、`GET /checkup-schedule/dates?pregnancy_id=`、
  `POST /checkup-schedule/schedule-date`（body `pregnancy_id`/`schedule_id`/`date`，upsert）、
  `PUT /checkup-schedule/:item_id/complete?pregnancy_id=`（标记完成，重复点不写两条）、
  `DELETE /checkup-schedule/:item_id/complete?pregnancy_id=`（撤销）。
- 待产清单：`GET /checklists?pregnancy_id=`（含 `items[]`）、`POST /checklists/ensure-defaults`（body `pregnancy_id`，
  重复调用无副作用）、`POST /checklists/:id/init-default`（按默认模板重建非自定义条目，body `{}`）。
  清单本身不由客户端创建/删除。
- 饮食：`GET /diet/recipes?all=true`、`GET /diet/food-safety`、`GET /diet/food-safety/search?keyword=`
  （本地数据内存过滤，无 SQL）。

**数据备份（整机级，不进 outbox、不回写 sync_row）**：
- `POST /backup`：不传 `dir` 时服务端按「共享目录/backups > BACKUPS_DIR > data/backups」自动挑落点；
  成功返回 `dir` / `total_rows` / `files.total`。备份与恢复走同一把破坏性互斥闸，已有备份/恢复
  进行中回 `1001`（提示不要重复点击）；盘空间不足回 `1001` 并带 `free_bytes`/`need_bytes`。
- `GET /export/backups`：数组，按内容时间（data.json 的 `exported_at`）倒序；字段
  `name`/`path`/`size`/`created_at`/`snapshot_at`/`rows`/`files`/`data_ok`（损坏备份 `rows`/`size` 可能为 null）。
- `GET /storage-info`：`default_backup_dir` / `disk{free_bytes,total_bytes,used_pct}` / `authorized_dirs`；
  `disk` 探不到时为 null，客户端按无水位处理。

**导出位置目录选择（选备份/导出落点，与上面 `/files/browse` 挑报告源文件不是同一组）**：
- `GET /browse-dir?path=`：返回 `data.{current, items[{name,path,isDir,canRW}],
  roots[{name,path,isRoot,canRW,type,desc}], canRW}`。`path` 空 = 根查询，只回 `roots`
  （授权目录 / 共享目录 / 存储卷 / 自选目录 / dev 工作目录），不列 `/` 下系统目录；`.` 开头
  隐藏目录被过滤。路径锚定到允许根目录内，越界回 `1001`。
- `POST /trust-dir`：body `{dir}`。服务端做真实写入测试（写 `.pj_write_test_<ts>` 再删掉），
  写得进去才记入 `trusted_dirs`；空 / 不存在 / 非目录回 `1001`，无写权限回 `1002`，文案原样
  显示；成功回 `data.{dir, trusted_dirs}`。
- `GET /permission-status?refresh=0|1&lang=zh-CN`：`data.{uid, is_admin,
  items[{path,name,semantic,source,exists,app_can_write,user_can_read,user_can_write}],
  env_count, live_count, share_dir, share_semantic, open_api, hint}`。开放 API 不可用时
  `user_can_read`/`user_can_write` 为 null（不据此画只读），`open_api.available=false`；
  整段服务端限 8s 预算，客户端超时应容错降级，不要当"无权限"。

**数据导出（先 `?check=1` 预检，再 GET 流式下载）**：
- `GET /export/csv`、`GET /export/diary-pdf`、`GET /export/album-pdf`、`GET /export/album-weekly-zip`
  （均带 `pregnancy_id=`）。预检 `check=1` 返回 `data`：csv / diary-pdf 只有 `count`；
  album-pdf 带 `count`/`over_limit`/`est_peak_mb`（超内存上限时客户端应拦，不继续下载）；
  album-weekly-zip 带 `count`/`total_files`/`weeks[]`。`count<=0` 给空态提示，不要把 `1001` 的 JSON 存成假文件。
  真下载走 `Content-Disposition` 里的 `filename*=UTF-8''…` 中文名；文件先落 `.part` 再 rename，半截不当成品。

**推送渠道状态 + 记录（手机端只读）**：
- `GET /push/channels`：数组，每条摘要 `channel`/`name`/`configured`/`webhook_url_masked`/`enabled`/
  `push_daily`/`push_checkup`/`push_reminder`/`push_dose`/`push_time`，外加 `status{success,message}`。
  **2026-12-22 起**：数组里可能多出 `custom:cp_xxxxxxxx` 的自定义出口（用户可加多条，如多个 Bark）；
  手机端按 `name` 渲染即可，未知 `channel` 不要当错误跳过。
- `GET /push/logs?filter=today|week7|all&channel=&limit=`：记录 `id`/`status`/`channel`/`push_type`/
  `push_content`/`pushed_at`；`channel` 空串 = 全部渠道；记录只保留最近 30 天，列表有 `limit` 上限兜底。
  **2026-12-22 起**每条另带 `channel_name`（自定义出口=用户起的名字、已删除=「自定义推送（已删除）」、内置=渠道名）——
  手机端显示标签优先用它，别直接显示 `custom:cp_xxxxxxxx`。
- `POST /push/test/:channel`、`POST /push/retry/:id`：原样发/重试（渠道与正文由服务端从记录取），
  返回服务端文案；失败回 `1002`，客户端把整句文案原样带回。
- **配置写不在手机端做**：`POST /{channel}/config` 挂 `requireAdmin`，而设备令牌 `is_admin` 恒为
  `false`，手机端改不了 Webhook 地址/开关/时间；App 这段只做只读状态 + 测试发送 + 重试，不画输入框。

> 鉴权现状：备份 / 导出 / 目录浏览 / 推送记录这些面走 `verifyAuth`（有已认证身份即可，设备令牌可达），
> 与已收口的恢复码面（`requireBrowserUser`）、推送配置写（`requireAdmin`）不同档。设备身份是否应挡在
> 导出/备份面之外，属待产品决策项，不在本轮改动范围。

- **429 单独处理（2026-12-17 巡检：安卓侧已落地）**。被来源限流时服务端回 **HTTP 429**，带 `Retry-After` 头与
  `data.retry_after_s`；此时**不要**清令牌、不要跳回配对页（401 才是令牌失效）。安卓现状：
  `ApiException` 带 `retryAfterSec`；`callOnce` 解析 `Retry-After` 头与 `data.retry_after_s`（取较大者）；
  `isRetryableTransport()` 把 429 纳入可重试（字节留在手机补传队列，不当「服务端明确拒收」丢掉）；
  `SyncEngine` 对 429 走独立退避分支 —— 不清令牌、按退避时长（封顶 15 分钟）排一次重试、标记为 NAS 侧临时限制。
  其余两条状态码口径不变：401 才 `invalidateToken()` 回配对；5xx 按可重试处理。
- **UDP 自动发现（2026-12-17 巡检：安卓侧已接线，真机 Not run）**。`net/Disco.kt` 向 `255.255.255.255:7802`
  发 `PJ?1`（3 次、隔 250ms、单次超时 1.5s），解析应答 `{app, hostname, device_port, discover_port, lan[], tailnet[], preferred, pairing_required}`，
  按 `preferred` 优先取局域网或组网首条回填；扫不到退回手输。应答只用来省输入，**不当身份凭证**，拿到地址后仍要正常配对。
  待补验：真机在线、同 Wi-Fi 下点「自动发现 NAS」能回填地址（广播被路由/AP 隔离拦掉时属预期，手输兜底）。
- **体积上限已从 `/sync/state` 读取（2026-12-17 巡检：安卓侧已落地）**。`Prefs.applyUploadLimits(state)` 解析
  `upload.photos.max_mb`（100）、`upload.diary_image.max_mb`（5）、`upload.checkup_report.max_mb`（50），字段缺失/非法时保留兜底默认、不覆盖成 0；
  相册上传对话框、日记插图校验、检查单报告校验均改读缓存上限，不再写死。
- **分块上传 / 断点续传：服务端已就绪，安卓客户端仍未接（台账 P3-14，阻塞待真机回归）**。服务端四步（`POST /uploads` → `PUT /uploads/:id?offset=N` →
  `GET /uploads/:id` → `POST /uploads/:id/complete`），收尾带 `X-PJ-Staged-Upload: <upload_id>`
  调原上传接口；大于 ~2MB 的文件应优先走这条。2026-12-19 核对：服务端四步路由、三原接口 `attachStaged` 接线、
  `upload.chunked` 能力位下发均已就绪；客户端现状仍是 `ApiClient.uploadFile` 整文件 multipart，未读能力位、未接续传。
  落地时需同时覆盖三处调用点（相册 `uploadPhoto`、日记插图 `uploadDiaryImage`、检查单报告）与 PendingPhotos/PendingReports/PendingDiaryImages 补传队列；
  409 按 `data.offset` 续传，块字节摘要单独算。弱网续传与收尾入库必须真机回归，不能以编译通过代替证据。