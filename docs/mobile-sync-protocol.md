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
| **组网（推荐）** | `http://<tailscale-ip>:7801` | 设备令牌 | 在外也能连，不经过第三方服务器 |
| 局域网 | `http://192.168.x.x:7801` | 设备令牌 | 在家 |
| 统一网关 | `https://nas/app/pregnancyjournal`（浏览器） | NAS 登录态 | 只有网页端 |

独立端口（7801）默认**不监听**：要在网页「设置 → 手机客户端 → 配对手机 App」里勾选同意后开启。
通道默认只接受**内网 / 组网来源**（loopback、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、
`100.64/10`、`fe80::/10`、`fc00::/7`），公网来源直接 403。确实需要公网直连时，
在配对页显式打开「允许公网来源」（二次确认）。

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

> 未做（明确记录）：应用层 HMAC 签名。当前信任边界是"令牌 + 加密隧道"；
> 若将来要在不受信任的公网反向代理后面跑，再加 `X-Pj-Sign = HMAC(token, method+path+body+ts+nonce)`。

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
| `duplicates` | 同上（说明是重试，服务端早就收过了） |
| `conflicts` | **不要覆盖任何一方**。把 `conflict_id` 存下来，等用户选择；此时服务器仍是旧版本 |
| `rejected` | 属于客户端 bug 或越权数据：记录日志、不要无限重试 |

### 合并语义（核心）

| 表类型 | 表 | 规则 |
|---|---|---|
| `upsert` | `daily_record`、`diary_entry`、`pregnancy`、`prenatal_checkup`、`custom_checkup`、`lab_result`、`reminder`、`habit_checkin`、`supplement_checkin`、`dose_plan`、`postpartum_record`、`pregnancy_photo` | 有 `updated_at` 才敢覆盖，且必须与服务器当前版本一致；不一致 → 冲突，不覆盖 |
| `append` | `contraction`、`contraction_session`、`fetal_movement`、`fetal_movement_session`、`dose_checkin` | 只追加，不改历史；同 id 视为重复；`dose_checkin` 另有 `plan_id + date` 唯一约束兜底 |
| 拒收 | `device`、`app_config`、`push_log`、`checkup_photo`、`checkup_report`、`checklist*` … | 越权或文件类，客户端请走各自业务接口 |

**为什么不用"最后写入者赢"（LWW）**：孕期数据里"体重 60.5 → 61"和"备注改了一句话"往往
是两个人分别改的，LWW 会静默丢掉一个人的输入，且事后无从发现。冲突落库至少留得住证据。

## 五、拉取：`GET /api/v1/sync/pull`

```http
GET /api/v1/sync/pull?since=2026-12-13%2009:00:00&limit=200&tables=daily_record,diary_entry
```

- `since` 用服务端给的 `server_time`（或上一批最后一条的 `updated_at`）。
- 服务端用 `updated_at >= since`（**含等号**）：同一秒的边界记录不会漏；重叠由客户端按 `id` 去重。
- 每张表最多 `limit` 行；响应里的 `truncated` 列出"还有更多"的表，客户端应把 `since`
  推进到该表本批最后一条的 `updated_at` 再拉。
- `skipped` 列出没有 `updated_at` 的表（如 `dose_checkin`），请走业务接口按日期查。
- 首次全量：`since=1970-01-01 00:00:00`（幂等，重复拉不会产生重复行）。

## 六、冲突处理

```
GET  /api/v1/sync/conflicts                → 未解决冲突（设备只看自己的）
POST /api/v1/sync/conflicts/:id/resolve    → { "resolution": "client" | "server" }
```

- `client`：用客户端那份覆盖服务器（会重新校验字段，仍走白名单）。
- `server`：保留服务器版本，只把冲突标记为已解决。
- 冲突里保存了客户端提交的完整 payload（`client_payload`）与服务端当时的 `server_updated_at`，
  所以"选客户端"不会丢任何一方的数据。

建议的 App 交互：同步结束若有冲突，弹一个「有 N 条记录在两台设备上都被修改」，
逐条展示"手机上的版本 / NAS 上的版本"，让用户点选；不要默认替用户选。

## 七、照片 / 附件（二进制）

二进制不进 `push`。推荐顺序（与网页端一致）：

1. `POST /api/v1/photos`（或相册接口）先落**文件**，拿到服务端文件名；
2. 再用 `push` 写 `pregnancy_photo` 行，`data.file_path` 指向该文件；
3. 弱网：先传文件、再写行；行写成功但文件失败 → 下轮重试同一 `op_id` 即可（幂等）。

> 尚未做：分块上传 / 断点续传 / `sha256` 逐字节校验。当前照片上限走服务端既有校验；
> 手机端大图建议先在本地压到 2MB 以内，避免在家用 Wi-Fi 之外上传失败。

## 八、典型时序（离线一天后联网）

1. 早上出门前 `pull(since=昨晚 server_time)` → 拿到最新基线（含每行 `updated_at`）。
2. 白天离线记录：每条都生成 `op_id` 与本地 `id`，写进本地 outbox；`base_updated_at`
   用第 1 步拿到的值（新建则不填）。
3. 晚上连上组网：`push(ops=outbox)`。
   - `applied` → 从 outbox 删除；
   - `duplicates` → 删除（重试造成）；
   - `conflicts` → 保留在 outbox 旁，标记"待用户选择"；
   - `rejected` → 移到"错误箱"，附原因。
4. 再 `pull(since=第 1 步的 server_time)` 拿回家人白天改的内容，按 `id` 合并到本地。
5. 有冲突就在设置页给个红点，等用户点。

## 九、尚未做（避免误会）

- **删除同步**：服务端删除一行后，`pull` 里不会出现"删除"记录（没有 tombstone）。
  当前约定：删除只在网页端做；App 端删除先在本地隐藏并标记，下次全量校验时消失。
  要彻底解决需要 `sync_tombstone` 表 + 删除接口，排在下一轮。
- 冲突处理 UI（目前只有接口，网页端尚未画列表）。
- 应用层 HMAC、照片分块上传。
- `checklist_item`（勾选清单）：没有 `updated_at`，暂不支持同步写入。